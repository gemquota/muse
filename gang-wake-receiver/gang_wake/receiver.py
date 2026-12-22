#!/usr/bin/env python3
"""Authenticated, idempotent wake receiver for Gang.

Design constraints from the actual Muse runtime inspected on 2026-12-23:

* There is no documented generic public webhook that starts a Gang agent turn.
* A Space action can call ``ctx.agent.spawnTask`` when invoked through the
  authenticated Space runtime, but GitHub Actions cannot safely invoke that
  private action endpoint as a public webhook.
* Hooks can wake a worker when a local condition changes. The inbox executor
  therefore writes a durable local wake file for a hook bridge. That bridge is
  a local-file detector, not a periodic poll of Muse's work queue.
* A host-provided wake command can replace the inbox executor without changing
  authentication, deduplication, task retrieval, state, or reporting.

The HTTP layer only accepts and queues a signal. ``queued`` and ``accepted``
are deliberately distinct from ``running`` and ``completed``.
"""

from __future__ import annotations

import argparse
import hashlib
import hmac
import ipaddress
import json
import os
import re
import shlex
import signal
import sqlite3
import ssl
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from dataclasses import asdict, dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable, Iterable, Mapping, Protocol, Sequence

TASK_ID_RE = re.compile(r"^[A-Za-z0-9._:-]{1,200}$")
REPOSITORY_RE = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")
RUN_ID_RE = re.compile(r"^[A-Za-z0-9._:-]{1,64}$")
IDEMPOTENCY_RE = re.compile(r"^muse:[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+:[A-Za-z0-9._:-]{1,200}$")
TERMINAL_STATES = {"blocked", "failed", "completed"}
ACTIVE_STATES = {"queued", "accepted", "running"}
ALL_STATES = ACTIVE_STATES | TERMINAL_STATES
MUSE_STATUS = {
    "queued": "queued",
    "accepted": "queued",
    "running": "working",
    "blocked": "blocked",
    "failed": "failed",
    "completed": "done",
}


class ReceiverError(Exception):
    """Base class for expected receiver failures."""


class ValidationError(ReceiverError):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


class TaskNotFound(ReceiverError):
    pass


class TaskSourceUnavailable(ReceiverError):
    pass


class ExecutorUnavailable(ReceiverError):
    pass


def utc_now() -> float:
    return time.time()


def iso_now(ts: float | None = None) -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(utc_now() if ts is None else ts))


def canonical_json(value: Any) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def sha256_text(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def bounded_text(value: Any, limit: int) -> str:
    text = "" if value is None else str(value)
    return text[:limit]


@dataclass(frozen=True)
class WakeEvent:
    task_id: str
    repository: str
    event: str
    run_id: str
    idempotency_key: str
    payload: Mapping[str, Any]
    payload_hash: str

    @classmethod
    def from_payload(cls, payload: Mapping[str, Any], idempotency_key: str) -> "WakeEvent":
        return cls(
            task_id=str(payload["task_id"]),
            repository=str(payload["repository"]),
            event=str(payload["event"]),
            run_id=str(payload["run_id"]),
            idempotency_key=idempotency_key,
            payload=dict(payload),
            payload_hash=sha256_text(canonical_json(dict(payload))),
        )


def validate_wake_payload(
    payload: Any,
    idempotency_key: str | None,
    allowed_repositories: Iterable[str],
) -> WakeEvent:
    if not isinstance(payload, dict):
        raise ValidationError("JSON body must be an object")
    allowed_fields = {"type", "task_id", "source", "repository", "event", "run_id"}
    unknown = sorted(set(payload) - allowed_fields)
    if unknown:
        raise ValidationError(f"Unknown field(s): {', '.join(unknown)}")
    missing = sorted(allowed_fields - set(payload))
    if missing:
        raise ValidationError(f"Missing field(s): {', '.join(missing)}")
    if payload["type"] != "muse.task.queued":
        raise ValidationError("type must be muse.task.queued")
    if payload["source"] != "github":
        raise ValidationError("source must be github")

    task_id = payload["task_id"]
    if not isinstance(task_id, str) or not TASK_ID_RE.fullmatch(task_id) or task_id in {".", ".."}:
        raise ValidationError("task_id is malformed")
    repository = payload["repository"]
    if not isinstance(repository, str) or not REPOSITORY_RE.fullmatch(repository):
        raise ValidationError("repository is malformed")
    allowed = {item.strip() for item in allowed_repositories if item.strip()}
    if allowed and repository not in allowed:
        raise ValidationError("repository is not allowed", status=403)
    event = payload["event"]
    if event not in {"repository_dispatch", "push"}:
        raise ValidationError("event must be repository_dispatch or push")
    run_id = payload["run_id"]
    if isinstance(run_id, int):
        run_id = str(run_id)
        payload = {**payload, "run_id": run_id}
    if not isinstance(run_id, str) or not RUN_ID_RE.fullmatch(run_id):
        raise ValidationError("run_id is malformed")
    if not idempotency_key:
        raise ValidationError("Idempotency-Key header is required")
    if not IDEMPOTENCY_RE.fullmatch(idempotency_key):
        raise ValidationError("Idempotency-Key is malformed")
    expected_key = f"muse:{repository}:{task_id}"
    if not hmac.compare_digest(idempotency_key, expected_key):
        raise ValidationError("Idempotency-Key does not match repository and task_id", status=409)
    return WakeEvent.from_payload(payload, idempotency_key)


@dataclass(frozen=True)
class TaskDocument:
    task_id: str
    title: str
    instructions: str
    context: Any = ""
    constraints: Mapping[str, Any] = field(default_factory=dict)
    node_id: int | None = None
    work_key: str | None = None
    external_key: str | None = None
    reporting_identity: str = "gang"
    priority: str = "normal"
    tags: tuple[str, ...] = ()
    idempotent: bool = False
    timeout_seconds: int = 3600
    metadata: Mapping[str, Any] = field(default_factory=dict)
    source_ref: str = ""

    @classmethod
    def from_json(cls, raw: Any, expected_task_id: str, source_ref: str = "") -> "TaskDocument":
        if not isinstance(raw, dict):
            raise ValidationError("Task document must be a JSON object")
        # Accept Muse getWorkItemByKey's response envelope as well as the
        # bare gang-queue document.
        if isinstance(raw.get("taskDocument"), dict):
            raw = raw["taskDocument"]
        elif isinstance(raw.get("task_document"), dict):
            raw = raw["task_document"]
        task_id = raw.get("task_id", raw.get("taskId", expected_task_id))
        if task_id != expected_task_id:
            raise ValidationError("Task document task_id does not match wake task_id", status=409)
        title = raw.get("title")
        instructions = raw.get("instructions")
        if not isinstance(title, str) or not title.strip() or len(title) > 200:
            raise ValidationError("Task document title must be 1-200 characters")
        if not isinstance(instructions, str) or not instructions.strip() or len(instructions) > 100_000:
            raise ValidationError("Task document instructions must be 1-100000 characters")
        node_id = raw.get("node_id", raw.get("nodeId"))
        if node_id is not None and (not isinstance(node_id, int) or isinstance(node_id, bool)):
            raise ValidationError("Task document node_id must be an integer or null")
        work_key = raw.get("work_key", raw.get("workKey", expected_task_id))
        if not isinstance(work_key, str) or not work_key.strip() or len(work_key) > 200:
            raise ValidationError("Task document work_key must be 1-200 characters")
        external_key = raw.get("external_key", raw.get("externalKey", work_key))
        if external_key is not None and (
            not isinstance(external_key, str) or not external_key.strip() or len(external_key) > 200
        ):
            raise ValidationError("Task document external_key must be 1-200 characters or null")
        if external_key is not None and external_key.strip() != work_key.strip():
            raise ValidationError("Task document external_key must match work_key", status=409)
        reporting_identity = raw.get(
            "reporting_identity", raw.get("reportingIdentity", "gang")
        )
        if (
            not isinstance(reporting_identity, str)
            or not reporting_identity.strip()
            or len(reporting_identity) > 200
        ):
            raise ValidationError("Task document reporting_identity must be 1-200 characters")
        priority = raw.get("priority", "normal")
        if priority not in {"low", "normal", "high", "urgent"}:
            raise ValidationError("Task document priority is invalid")
        tags_raw = raw.get("tags", [])
        if not isinstance(tags_raw, list) or len(tags_raw) > 20 or any(
            not isinstance(tag, str) or not tag.strip() or len(tag) > 40 for tag in tags_raw
        ):
            raise ValidationError("Task document tags are invalid")
        constraints = raw.get("constraints", {})
        if not isinstance(constraints, dict):
            raise ValidationError("Task document constraints must be an object")
        if len(canonical_json(constraints)) > 100_000:
            raise ValidationError("Task document constraints are too large")
        timeout = raw.get(
            "timeout_seconds",
            raw.get(
                "timeoutSeconds",
                constraints.get("timeout_seconds", constraints.get("timeoutSeconds", 3600)),
            ),
        )
        if not isinstance(timeout, int) or isinstance(timeout, bool) or not 1 <= timeout <= 86_400:
            raise ValidationError("Task document timeout_seconds must be 1-86400")
        metadata = raw.get("metadata", {})
        if not isinstance(metadata, dict):
            raise ValidationError("Task document metadata must be an object")
        context = raw.get("context", "")
        if len(canonical_json(context)) > 100_000:
            raise ValidationError("Task document context is too large")
        return cls(
            task_id=expected_task_id,
            title=title.strip(),
            instructions=instructions,
            context=context,
            constraints=dict(constraints),
            node_id=node_id,
            work_key=work_key.strip(),
            external_key=external_key.strip() if isinstance(external_key, str) else None,
            reporting_identity=reporting_identity.strip(),
            priority=priority,
            tags=tuple(tag.strip() for tag in tags_raw),
            idempotent=bool(raw.get("idempotent", constraints.get("idempotent", False))),
            timeout_seconds=timeout,
            metadata=dict(metadata),
            source_ref=source_ref,
        )

    def to_json(self) -> dict[str, Any]:
        data = asdict(self)
        data["tags"] = list(self.tags)
        return data

    @classmethod
    def from_stored(cls, raw: Mapping[str, Any]) -> "TaskDocument":
        return cls.from_json(dict(raw), str(raw["task_id"]), str(raw.get("source_ref", "")))


class TaskSource(Protocol):
    def fetch(self, event: WakeEvent) -> TaskDocument:
        ...


class FileTaskSource:
    """Read ``<task-dir>/<task_id>.json``.

    This matches the PR's ``gang-queue/*.json`` producer shape when task-dir is
    a checked-out ``gang-queue`` directory.
    """

    def __init__(self, task_dir: str | Path):
        self.task_dir = Path(task_dir).expanduser()

    def fetch(self, event: WakeEvent) -> TaskDocument:
        if "/" in event.task_id or event.task_id in {".", ".."}:
            raise ValidationError("task_id cannot be used as a queue filename")
        path = self.task_dir / f"{event.task_id}.json"
        try:
            raw_bytes = path.read_bytes()
        except FileNotFoundError as exc:
            raise TaskNotFound(f"Task document not found: {path.name}") from exc
        except OSError as exc:
            raise TaskSourceUnavailable(f"Task document could not be read: {exc}") from exc
        if len(raw_bytes) > 262_144:
            raise ValidationError("Task document exceeds 256 KiB")
        try:
            raw = json.loads(raw_bytes.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise ValidationError(f"Task document is not valid JSON: {exc}") from exc
        return TaskDocument.from_json(raw, event.task_id, source_ref=str(path))


class GitHubTaskSource:
    """Fetch ``gang-queue/<task_id>.json`` through GitHub's contents API."""

    def __init__(
        self,
        token: str = "",
        ref: str = "main",
        timeout_seconds: float = 15,
        opener: Callable[..., Any] = urllib.request.urlopen,
    ):
        self.token = token
        self.ref = ref
        self.timeout_seconds = timeout_seconds
        self.opener = opener

    def fetch(self, event: WakeEvent) -> TaskDocument:
        owner, repo = event.repository.split("/", 1)
        path = f"gang-queue/{event.task_id}.json"
        url = (
            "https://api.github.com/repos/"
            f"{urllib.parse.quote(owner)}/{urllib.parse.quote(repo)}/contents/"
            f"{urllib.parse.quote(path, safe='/')}?ref={urllib.parse.quote(self.ref)}"
        )
        headers = {
            "Accept": "application/vnd.github.raw+json",
            "User-Agent": "gang-wake-receiver/1.0",
            "X-GitHub-Api-Version": "2022-11-28",
        }
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        request = urllib.request.Request(url, headers=headers, method="GET")
        try:
            with self.opener(request, timeout=self.timeout_seconds) as response:
                raw_bytes = response.read(262_145)
        except urllib.error.HTTPError as exc:
            if exc.code == 404:
                raise TaskNotFound(f"Task document not found in {event.repository}:{path}") from exc
            if exc.code in {429, 500, 502, 503, 504}:
                raise TaskSourceUnavailable(f"GitHub task retrieval returned HTTP {exc.code}") from exc
            raise TaskSourceUnavailable(f"GitHub task retrieval failed with HTTP {exc.code}") from exc
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise TaskSourceUnavailable(f"GitHub task retrieval failed: {exc}") from exc
        if len(raw_bytes) > 262_144:
            raise ValidationError("Task document exceeds 256 KiB")
        try:
            raw = json.loads(raw_bytes.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise ValidationError(f"Task document is not valid JSON: {exc}") from exc
        return TaskDocument.from_json(raw, event.task_id, source_ref=f"github:{event.repository}@{self.ref}:{path}")


class Store:
    """Durable SQLite state for events, tasks, transitions, and report outbox."""

    def __init__(self, path: str | Path):
        self.path = Path(path).expanduser()
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(self.path, timeout=30, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        with self._lock:
            self._conn.execute("PRAGMA journal_mode=WAL")
            self._conn.execute("PRAGMA synchronous=FULL")
            self._conn.execute("PRAGMA busy_timeout=30000")
            self._conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS events (
                    idempotency_key TEXT PRIMARY KEY,
                    task_id TEXT NOT NULL,
                    repository TEXT NOT NULL,
                    event TEXT NOT NULL,
                    run_id TEXT NOT NULL,
                    payload_hash TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    received_at REAL NOT NULL,
                    duplicate_count INTEGER NOT NULL DEFAULT 0
                );
                CREATE TABLE IF NOT EXISTS tasks (
                    task_id TEXT PRIMARY KEY,
                    idempotency_key TEXT NOT NULL UNIQUE,
                    repository TEXT NOT NULL,
                    event TEXT NOT NULL,
                    run_id TEXT NOT NULL,
                    state TEXT NOT NULL,
                    title TEXT NOT NULL DEFAULT '',
                    detail TEXT NOT NULL DEFAULT '',
                    progress INTEGER NOT NULL DEFAULT 0,
                    attempts INTEGER NOT NULL DEFAULT 0,
                    retrieval_attempts INTEGER NOT NULL DEFAULT 0,
                    next_attempt_at REAL NOT NULL DEFAULT 0,
                    worker_id TEXT,
                    lease_expires_at REAL,
                    task_json TEXT,
                    executor_status TEXT NOT NULL DEFAULT 'not_started',
                    verification_status TEXT NOT NULL DEFAULT 'unverified',
                    verification_evidence TEXT NOT NULL DEFAULT '',
                    evidence_json TEXT NOT NULL DEFAULT '[]',
                    last_error TEXT NOT NULL DEFAULT '',
                    created_at REAL NOT NULL,
                    updated_at REAL NOT NULL
                );
                CREATE TABLE IF NOT EXISTS transitions (
                    id TEXT PRIMARY KEY,
                    task_id TEXT NOT NULL,
                    from_state TEXT,
                    to_state TEXT NOT NULL,
                    detail TEXT NOT NULL DEFAULT '',
                    evidence TEXT NOT NULL DEFAULT '',
                    progress INTEGER NOT NULL DEFAULT 0,
                    created_at REAL NOT NULL
                );
                CREATE TABLE IF NOT EXISTS report_outbox (
                    transition_id TEXT PRIMARY KEY,
                    task_id TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    attempts INTEGER NOT NULL DEFAULT 0,
                    next_attempt_at REAL NOT NULL DEFAULT 0,
                    delivered_at REAL,
                    last_error TEXT NOT NULL DEFAULT ''
                );
                CREATE INDEX IF NOT EXISTS idx_tasks_state_next
                    ON tasks(state, next_attempt_at, created_at);
                CREATE INDEX IF NOT EXISTS idx_outbox_pending
                    ON report_outbox(delivered_at, next_attempt_at);
                """
            )
            columns = {
                row[1] for row in self._conn.execute("PRAGMA table_info(tasks)").fetchall()
            }
            for name, definition in (
                ("executor_status", "TEXT NOT NULL DEFAULT 'not_started'"),
                ("verification_status", "TEXT NOT NULL DEFAULT 'unverified'"),
                ("verification_evidence", "TEXT NOT NULL DEFAULT ''"),
            ):
                if name not in columns:
                    self._conn.execute(f"ALTER TABLE tasks ADD COLUMN {name} {definition}")
            self._conn.commit()
        try:
            os.chmod(self.path, 0o600)
        except OSError:
            pass

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    def accept_event(self, event: WakeEvent) -> tuple[dict[str, Any], bool]:
        """Insert event+task atomically. Returns (task, duplicate)."""
        now = utc_now()
        with self._lock:
            try:
                self._conn.execute("BEGIN IMMEDIATE")
                existing_event = self._conn.execute(
                    "SELECT * FROM events WHERE idempotency_key=?", (event.idempotency_key,)
                ).fetchone()
                if existing_event:
                    if existing_event["payload_hash"] != event.payload_hash:
                        self._conn.rollback()
                        raise ValidationError(
                            "Idempotency-Key was already used with a different payload", status=409
                        )
                    self._conn.execute(
                        "UPDATE events SET duplicate_count=duplicate_count+1 WHERE idempotency_key=?",
                        (event.idempotency_key,),
                    )
                    task = self._task_row(event.task_id)
                    self._conn.commit()
                    return self._task_dict(task), True

                existing_task = self._conn.execute(
                    "SELECT * FROM tasks WHERE task_id=?", (event.task_id,)
                ).fetchone()
                self._conn.execute(
                    """
                    INSERT INTO events(
                        idempotency_key, task_id, repository, event, run_id,
                        payload_hash, payload_json, received_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        event.idempotency_key,
                        event.task_id,
                        event.repository,
                        event.event,
                        event.run_id,
                        event.payload_hash,
                        canonical_json(dict(event.payload)),
                        now,
                    ),
                )
                if existing_task:
                    # A different key for the same stable task is still the same
                    # work. Record the event for evidence, but never create a
                    # second execution.
                    self._conn.commit()
                    return self._task_dict(existing_task), True

                self._conn.execute(
                    """
                    INSERT INTO tasks(
                        task_id, idempotency_key, repository, event, run_id, state,
                        detail, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, 'queued', ?, ?, ?)
                    """,
                    (
                        event.task_id,
                        event.idempotency_key,
                        event.repository,
                        event.event,
                        event.run_id,
                        "Wake signal accepted and queued; task has not started.",
                        now,
                        now,
                    ),
                )
                self._insert_transition_locked(
                    event.task_id,
                    None,
                    "queued",
                    "Wake signal accepted and queued; task has not started.",
                    f"github run {event.run_id}",
                    0,
                    now,
                )
                task = self._task_row(event.task_id)
                self._conn.commit()
                return self._task_dict(task), False
            except Exception:
                if self._conn.in_transaction:
                    self._conn.rollback()
                raise

    def _task_row(self, task_id: str) -> sqlite3.Row:
        row = self._conn.execute("SELECT * FROM tasks WHERE task_id=?", (task_id,)).fetchone()
        if row is None:
            raise TaskNotFound(f"Unknown task: {task_id}")
        return row

    def get_task(self, task_id: str) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute("SELECT * FROM tasks WHERE task_id=?", (task_id,)).fetchone()
            return None if row is None else self._task_dict(row)

    def list_tasks(self, limit: int = 100) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM tasks ORDER BY created_at DESC LIMIT ?", (max(1, min(limit, 1000)),)
            ).fetchall()
            return [self._task_dict(row) for row in rows]

    def _task_dict(self, row: sqlite3.Row) -> dict[str, Any]:
        pending_reports = self._conn.execute(
            "SELECT COUNT(*) FROM report_outbox WHERE task_id=? AND delivered_at IS NULL",
            (row["task_id"],),
        ).fetchone()[0]
        task_doc = json.loads(row["task_json"]) if row["task_json"] else None
        return {
            "task_id": row["task_id"],
            "idempotency_key": row["idempotency_key"],
            "repository": row["repository"],
            "event": row["event"],
            "run_id": row["run_id"],
            "state": row["state"],
            "title": row["title"],
            "detail": row["detail"],
            "progress": row["progress"],
            "attempts": row["attempts"],
            "retrieval_attempts": row["retrieval_attempts"],
            "next_attempt_at": row["next_attempt_at"],
            "worker_id": row["worker_id"],
            "lease_expires_at": row["lease_expires_at"],
            "task": task_doc,
            "executor_status": row["executor_status"],
            "verification_status": row["verification_status"],
            "verification_evidence": row["verification_evidence"],
            "evidence": json.loads(row["evidence_json"] or "[]"),
            "last_error": row["last_error"],
            "pending_reports": pending_reports,
            "created_at": iso_now(row["created_at"]),
            "updated_at": iso_now(row["updated_at"]),
        }

    def _insert_transition_locked(
        self,
        task_id: str,
        from_state: str | None,
        to_state: str,
        detail: str,
        evidence: str,
        progress: int,
        now: float,
    ) -> str:
        transition_id = str(uuid.uuid4())
        self._conn.execute(
            """
            INSERT INTO transitions(id, task_id, from_state, to_state, detail, evidence, progress, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (transition_id, task_id, from_state, to_state, detail, evidence, progress, now),
        )
        task = self._task_row(task_id)
        payload = {
            "transition_id": transition_id,
            "task_id": task_id,
            "from_state": from_state,
            "state": to_state,
            "title": task["title"] or task_id,
            "detail": detail,
            "evidence": evidence,
            "executor_status": task["executor_status"],
            "verification_status": task["verification_status"],
            "verification_evidence": task["verification_evidence"],
            "progress": progress,
            "repository": task["repository"],
            "run_id": task["run_id"],
            "at": iso_now(now),
        }
        self._conn.execute(
            "INSERT INTO report_outbox(transition_id, task_id, payload_json) VALUES (?, ?, ?)",
            (transition_id, task_id, canonical_json(payload)),
        )
        return transition_id

    def transition(
        self,
        task_id: str,
        to_state: str,
        detail: str = "",
        evidence: str = "",
        progress: int | None = None,
        *,
        expected_states: Iterable[str] | None = None,
        worker_id: str | None = None,
        lease_seconds: float | None = None,
        next_attempt_at: float | None = None,
        last_error: str | None = None,
        increment_attempt: bool = False,
        increment_retrieval_attempt: bool = False,
        task_document: TaskDocument | None = None,
        executor_status: str | None = None,
        verification_status: str | None = None,
        verification_evidence: str | None = None,
    ) -> dict[str, Any]:
        if to_state not in ALL_STATES:
            raise ValidationError(f"Invalid state: {to_state}")
        now = utc_now()
        with self._lock:
            try:
                self._conn.execute("BEGIN IMMEDIATE")
                row = self._task_row(task_id)
                if expected_states is not None and row["state"] not in set(expected_states):
                    raise ValidationError(
                        f"Task {task_id} is {row['state']}, not one of {sorted(set(expected_states))}",
                        status=409,
                    )
                new_progress = row["progress"] if progress is None else max(0, min(100, int(progress)))
                if to_state == "completed":
                    new_progress = 100
                evidence_list = json.loads(row["evidence_json"] or "[]")
                if evidence:
                    evidence_list.append({"at": iso_now(now), "state": to_state, "evidence": bounded_text(evidence, 4000)})
                    evidence_list = evidence_list[-50:]
                lease_expires = None
                if to_state == "running":
                    lease_expires = now + (lease_seconds or 3600)
                elif to_state == "accepted":
                    lease_expires = row["lease_expires_at"]
                self._conn.execute(
                    """
                    UPDATE tasks SET
                        state=?, detail=?, progress=?, attempts=attempts+?,
                        retrieval_attempts=retrieval_attempts+?, next_attempt_at=?,
                        worker_id=?, lease_expires_at=?, task_json=COALESCE(?, task_json),
                        executor_status=COALESCE(?, executor_status),
                        verification_status=COALESCE(?, verification_status),
                        verification_evidence=COALESCE(?, verification_evidence),
                        title=CASE WHEN ? != '' THEN ? ELSE title END,
                        evidence_json=?, last_error=?, updated_at=?
                    WHERE task_id=?
                    """,
                    (
                        to_state,
                        bounded_text(detail or row["detail"], 4000),
                        new_progress,
                        1 if increment_attempt else 0,
                        1 if increment_retrieval_attempt else 0,
                        row["next_attempt_at"] if next_attempt_at is None else next_attempt_at,
                        worker_id if worker_id is not None else row["worker_id"],
                        lease_expires,
                        canonical_json(task_document.to_json()) if task_document else None,
                        executor_status,
                        verification_status,
                        bounded_text(verification_evidence, 4000)
                        if verification_evidence is not None
                        else None,
                        task_document.title if task_document else "",
                        task_document.title if task_document else "",
                        canonical_json(evidence_list),
                        row["last_error"] if last_error is None else bounded_text(last_error, 4000),
                        now,
                        task_id,
                    ),
                )
                self._insert_transition_locked(
                    task_id,
                    row["state"],
                    to_state,
                    bounded_text(detail or row["detail"], 4000),
                    bounded_text(evidence, 4000),
                    new_progress,
                    now,
                )
                task = self._task_row(task_id)
                self._conn.commit()
                return self._task_dict(task)
            except Exception:
                if self._conn.in_transaction:
                    self._conn.rollback()
                raise

    def next_queued(self) -> dict[str, Any] | None:
        now = utc_now()
        with self._lock:
            row = self._conn.execute(
                """
                SELECT * FROM tasks
                WHERE state='queued' AND next_attempt_at<=?
                ORDER BY created_at ASC LIMIT 1
                """,
                (now,),
            ).fetchone()
            return None if row is None else self._task_dict(row)

    def claim_accepted(self, worker_id: str, lease_seconds: float) -> dict[str, Any] | None:
        """Atomically claim the oldest accepted inbox task for Gang execution."""
        now = utc_now()
        with self._lock:
            try:
                self._conn.execute("BEGIN IMMEDIATE")
                row = self._conn.execute(
                    "SELECT * FROM tasks WHERE state='accepted' ORDER BY created_at ASC LIMIT 1"
                ).fetchone()
                if row is None:
                    self._conn.commit()
                    return None
                self._conn.execute(
                    """
                    UPDATE tasks SET state='running', detail=?, attempts=attempts+1,
                        worker_id=?, lease_expires_at=?, executor_status='running',
                        verification_status='pending', updated_at=?
                    WHERE task_id=? AND state='accepted'
                    """,
                    (
                        "Gang worker claimed the task and is executing it.",
                        worker_id,
                        now + lease_seconds,
                        now,
                        row["task_id"],
                    ),
                )
                if self._conn.total_changes == 0:
                    self._conn.rollback()
                    return None
                self._insert_transition_locked(
                    row["task_id"],
                    "accepted",
                    "running",
                    "Gang worker claimed the task and is executing it.",
                    f"worker {worker_id}",
                    row["progress"],
                    now,
                )
                task = self._task_row(row["task_id"])
                self._conn.commit()
                return self._task_dict(task)
            except Exception:
                if self._conn.in_transaction:
                    self._conn.rollback()
                raise

    def recover_expired(self, max_attempts: int) -> list[dict[str, Any]]:
        """Recover interrupted running tasks without blindly repeating effects."""
        now = utc_now()
        recovered: list[dict[str, Any]] = []
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM tasks WHERE state='running' AND lease_expires_at IS NOT NULL AND lease_expires_at<?",
                (now,),
            ).fetchall()
        for row in rows:
            task_doc = json.loads(row["task_json"]) if row["task_json"] else {}
            idempotent = bool(task_doc.get("idempotent", False))
            if idempotent and row["attempts"] < max_attempts:
                recovered.append(
                    self.transition(
                        row["task_id"],
                        "queued",
                        "Execution lease expired; task declares itself idempotent, so it was requeued.",
                        "interrupted execution recovered for retry",
                        progress=0,
                        expected_states={"running"},
                        next_attempt_at=now,
                        last_error="execution lease expired",
                        executor_status="unknown",
                        verification_status="pending",
                    )
                )
            else:
                recovered.append(
                    self.transition(
                        row["task_id"],
                        "blocked",
                        "Execution lease expired and the outcome is unknown; not retried automatically because duplicate side effects are possible.",
                        "interrupted execution requires operator reconciliation",
                        expected_states={"running"},
                        last_error="execution lease expired; outcome unknown",
                        executor_status="unknown",
                        verification_status="pending",
                    )
                )
        return recovered

    def pending_reports(self, limit: int = 50) -> list[dict[str, Any]]:
        now = utc_now()
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT * FROM report_outbox
                WHERE delivered_at IS NULL AND next_attempt_at<=?
                ORDER BY next_attempt_at ASC LIMIT ?
                """,
                (now, limit),
            ).fetchall()
            return [
                {
                    "transition_id": row["transition_id"],
                    "task_id": row["task_id"],
                    "payload": json.loads(row["payload_json"]),
                    "attempts": row["attempts"],
                }
                for row in rows
            ]

    def mark_report_delivered(self, transition_id: str) -> None:
        with self._lock:
            self._conn.execute(
                "UPDATE report_outbox SET delivered_at=?, last_error='' WHERE transition_id=?",
                (utc_now(), transition_id),
            )
            self._conn.commit()

    def mark_report_failed(self, transition_id: str, error: str, retry_delay: float) -> None:
        with self._lock:
            self._conn.execute(
                """
                UPDATE report_outbox
                SET attempts=attempts+1, next_attempt_at=?, last_error=?
                WHERE transition_id=?
                """,
                (utc_now() + retry_delay, bounded_text(error, 1000), transition_id),
            )
            self._conn.commit()


class Reporter(Protocol):
    def report(self, payload: Mapping[str, Any]) -> None:
        ...


class FileReporter:
    """Append-only local evidence log. This is always safe to enable."""

    def __init__(self, path: str | Path):
        self.path = Path(path).expanduser()
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()

    def report(self, payload: Mapping[str, Any]) -> None:
        line = canonical_json(dict(payload)) + "\n"
        with self._lock:
            with self.path.open("a", encoding="utf-8") as handle:
                handle.write(line)
                handle.flush()
                os.fsync(handle.fileno())
        try:
            os.chmod(self.path, 0o600)
        except OSError:
            pass


class WebhookReporter:
    """POST each transition to a configured reporting endpoint.

    Muse's existing ``reportWork`` interface is a Space action invoked by the
    Gang agent, not a public HTTP endpoint. This reporter is therefore for a
    future/host-provided reporting bridge; the inbox worker also mirrors state
    through ``artifact.invoke_action`` as instructed in hooks/prompt.md.
    """

    def __init__(
        self,
        url: str,
        token: str = "",
        timeout_seconds: float = 10,
        opener: Callable[..., Any] = urllib.request.urlopen,
    ):
        parsed = urllib.parse.urlparse(url)
        if parsed.scheme != "https" and parsed.hostname not in {"127.0.0.1", "localhost", "::1"}:
            raise ValidationError("Reporting webhook must use HTTPS unless it is loopback")
        self.url = url
        self.token = token
        self.timeout_seconds = timeout_seconds
        self.opener = opener

    def report(self, payload: Mapping[str, Any]) -> None:
        body = canonical_json(dict(payload)).encode("utf-8")
        headers = {
            "Content-Type": "application/json",
            "Idempotency-Key": str(payload["transition_id"]),
            "User-Agent": "gang-wake-receiver/1.0",
        }
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        request = urllib.request.Request(self.url, data=body, headers=headers, method="POST")
        try:
            with self.opener(request, timeout=self.timeout_seconds) as response:
                status = int(getattr(response, "status", 200))
                response.read(4096)
        except urllib.error.HTTPError as exc:
            raise ReceiverError(f"Reporting webhook returned HTTP {exc.code}") from exc
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise ReceiverError(f"Reporting webhook failed: {exc}") from exc
        if not 200 <= status < 300:
            raise ReceiverError(f"Reporting webhook returned HTTP {status}")


class CompositeReporter:
    def __init__(self, reporters: Sequence[Reporter]):
        self.reporters = list(reporters)

    def report(self, payload: Mapping[str, Any]) -> None:
        errors: list[str] = []
        for reporter in self.reporters:
            try:
                reporter.report(payload)
            except Exception as exc:  # keep trying independent evidence sinks
                errors.append(str(exc))
        if errors:
            raise ReceiverError("; ".join(errors))


@dataclass(frozen=True)
class ExecutionResult:
    state: str
    detail: str
    evidence: str = ""
    progress: int | None = None
    executor_status: str | None = None
    verification_status: str | None = None
    verification_evidence: str = ""


class Executor(Protocol):
    mode: str

    def dispatch(self, service: "ReceiverService", task: Mapping[str, Any], document: TaskDocument) -> ExecutionResult:
        ...


class NullExecutor:
    mode = "none"

    def dispatch(self, service: "ReceiverService", task: Mapping[str, Any], document: TaskDocument) -> ExecutionResult:
        raise ExecutorUnavailable("No Gang executor is configured")


class InboxExecutor:
    """Write a durable wake file for the supported hook bridge.

    The file contains only the task reference. Full instructions stay in the
    receiver database until the Gang worker claims the task, so a directory
    listing does not spray private instructions.
    """

    mode = "inbox"

    def __init__(self, inbox_dir: str | Path):
        self.inbox_dir = Path(inbox_dir).expanduser()
        self.inbox_dir.mkdir(parents=True, exist_ok=True)

    def dispatch(self, service: "ReceiverService", task: Mapping[str, Any], document: TaskDocument) -> ExecutionResult:
        payload = {
            "task_id": document.task_id,
            "work_key": document.work_key,
            "title": document.title,
            "repository": task["repository"],
            "run_id": task["run_id"],
            "state": "accepted",
            "queued_at": task["created_at"],
            "claim_command": "python3 -m gang_wake.receiver claim-next",
        }
        path = self.inbox_dir / f"{document.task_id}.json"
        temporary = self.inbox_dir / f".{document.task_id}.{uuid.uuid4().hex}.tmp"
        temporary.write_text(canonical_json(payload) + "\n", encoding="utf-8")
        os.chmod(temporary, 0o600)
        os.replace(temporary, path)
        return ExecutionResult(
            state="accepted",
            detail="Task retrieved and accepted into Gang's local wake inbox; execution has not started yet.",
            evidence=f"wake inbox file {path.name}",
            progress=0,
        )

    def remove(self, task_id: str) -> None:
        try:
            (self.inbox_dir / f"{task_id}.json").unlink()
        except FileNotFoundError:
            pass


class CommandExecutor:
    """Run a host-provided Gang wake/execution command without a shell.

    The command receives one JSON object on stdin. It may emit JSON lines for
    progress and must finish with a JSON object containing state/detail/
    evidence, or exit non-zero. This adapter is the seam for a future
    documented host wake API; no such command is assumed to exist today.
    """

    mode = "command"

    def __init__(self, argv: Sequence[str], timeout_cap_seconds: int = 86_400):
        if not argv:
            raise ValidationError("Executor command must not be empty")
        self.argv = list(argv)
        self.timeout_cap_seconds = timeout_cap_seconds

    def dispatch(self, service: "ReceiverService", task: Mapping[str, Any], document: TaskDocument) -> ExecutionResult:
        payload = {
            "task_id": document.task_id,
            "attempt": int(task["attempts"]) + 1,
            "event": {
                "repository": task["repository"],
                "event": task["event"],
                "run_id": task["run_id"],
                "idempotency_key": task["idempotency_key"],
            },
            "task": document.to_json(),
        }
        timeout = min(document.timeout_seconds, self.timeout_cap_seconds)
        try:
            completed = subprocess.run(
                self.argv,
                input=canonical_json(payload),
                text=True,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                timeout=timeout,
                check=False,
            )
        except subprocess.TimeoutExpired as exc:
            return ExecutionResult(
                state="timeout",
                detail=f"Executor timed out after {timeout} seconds; outcome is unknown.",
                evidence=bounded_text((exc.stderr or b"").decode("utf-8", "replace") if isinstance(exc.stderr, bytes) else (exc.stderr or ""), 1000),
            )
        except OSError as exc:
            raise ExecutorUnavailable(f"Executor command could not start: {exc}") from exc

        stdout = bounded_text(completed.stdout, 262_144)
        stderr = bounded_text(completed.stderr, 4000)
        final: dict[str, Any] | None = None
        for line in stdout.splitlines():
            line = line.strip()
            if not line.startswith("{"):
                continue
            try:
                item = json.loads(line)
            except json.JSONDecodeError:
                continue
            if not isinstance(item, dict):
                continue
            if item.get("state") == "running":
                service.record_progress(
                    document.task_id,
                    bounded_text(item.get("detail", "Executor reported progress."), 4000),
                    bounded_text(item.get("evidence", ""), 4000),
                    item.get("progress") if isinstance(item.get("progress"), int) else None,
                )
            elif item.get("state") in TERMINAL_STATES:
                final = item
        if final is not None:
            state = str(final["state"])
            verification_status = final.get(
                "verification_status", final.get("verificationStatus")
            )
            verification_evidence = bounded_text(
                final.get(
                    "verification_evidence", final.get("verificationEvidence", "")
                ),
                4000,
            )
            if state == "completed" and not (
                verification_status == "verified" and verification_evidence.strip()
            ):
                return ExecutionResult(
                    state="verification_pending",
                    detail=(
                        bounded_text(final.get("detail", "Executor finished."), 3500)
                        + " Executor success recorded; independent verification is still required."
                    ),
                    evidence=bounded_text(final.get("evidence", stderr), 4000),
                    progress=99,
                    executor_status="succeeded",
                    verification_status="pending",
                    verification_evidence=verification_evidence,
                )
            return ExecutionResult(
                state=state,
                detail=bounded_text(final.get("detail", "Executor finished."), 4000),
                evidence=bounded_text(final.get("evidence", stderr), 4000),
                progress=final.get("progress") if isinstance(final.get("progress"), int) else None,
                executor_status=(
                    "succeeded" if state == "completed" else state
                ),
                verification_status=(
                    verification_status
                    if verification_status in {"unverified", "pending", "verified", "failed"}
                    else "pending" if state == "completed" else "unverified"
                ),
                verification_evidence=verification_evidence,
            )
        if completed.returncode == 0:
            return ExecutionResult(
                state="failed",
                detail="Executor exited successfully without a terminal JSON result; completion was not verified.",
                evidence=stderr or bounded_text(stdout, 1000),
            )
        return ExecutionResult(
            state="failed",
            detail=f"Executor exited with status {completed.returncode}.",
            evidence=stderr or bounded_text(stdout, 1000),
        )


@dataclass
class ReceiverConfig:
    db_path: Path
    tokens: tuple[str, ...]
    allowed_repositories: tuple[str, ...] = ("gemquota/muse",)
    max_attempts: int = 3
    max_retrieval_attempts: int = 5
    lease_seconds: float = 3600
    report_retry_base_seconds: float = 5


class ReceiverService:
    def __init__(
        self,
        config: ReceiverConfig,
        store: Store,
        task_source: TaskSource,
        executor: Executor,
        reporter: Reporter,
    ):
        self.config = config
        self.store = store
        self.task_source = task_source
        self.executor = executor
        self.reporter = reporter
        self._stop = threading.Event()
        self._worker_thread: threading.Thread | None = None

    def accept(self, payload: Any, idempotency_key: str | None) -> tuple[dict[str, Any], bool]:
        event = validate_wake_payload(payload, idempotency_key, self.config.allowed_repositories)
        task, duplicate = self.store.accept_event(event)
        self.flush_reports()
        return task, duplicate

    def authenticate(self, authorization: str | None) -> bool:
        if not authorization or not authorization.startswith("Bearer "):
            return False
        supplied = authorization[7:].strip()
        if not supplied:
            return False
        supplied_digest = hashlib.sha256(supplied.encode("utf-8")).digest()
        matched = False
        for token in self.config.tokens:
            expected_digest = hashlib.sha256(token.encode("utf-8")).digest()
            matched = hmac.compare_digest(supplied_digest, expected_digest) or matched
        return matched

    def flush_reports(self) -> int:
        delivered = 0
        for item in self.store.pending_reports():
            try:
                self.reporter.report(item["payload"])
            except Exception as exc:
                delay = min(3600, self.config.report_retry_base_seconds * (2 ** min(item["attempts"], 10)))
                self.store.mark_report_failed(item["transition_id"], str(exc), delay)
            else:
                self.store.mark_report_delivered(item["transition_id"])
                delivered += 1
        return delivered

    def _transition_and_report(self, *args: Any, **kwargs: Any) -> dict[str, Any]:
        task = self.store.transition(*args, **kwargs)
        self.flush_reports()
        refreshed = self.store.get_task(task["task_id"])
        return refreshed or task

    def record_progress(
        self, task_id: str, detail: str, evidence: str = "", progress: int | None = None
    ) -> dict[str, Any]:
        return self._transition_and_report(
            task_id,
            "running",
            detail,
            evidence,
            None if progress is None else min(99, progress),
            expected_states={"running"},
            executor_status="running",
            verification_status="pending",
        )

    def process_next(self) -> dict[str, Any] | None:
        queued = self.store.next_queued()
        if queued is None:
            self.flush_reports()
            return None
        return self.process_task(queued["task_id"])

    def process_task(self, task_id: str) -> dict[str, Any]:
        task = self.store.get_task(task_id)
        if task is None:
            raise TaskNotFound(f"Unknown task: {task_id}")
        if task["state"] != "queued":
            return task
        event = WakeEvent(
            task_id=task["task_id"],
            repository=task["repository"],
            event=task["event"],
            run_id=task["run_id"],
            idempotency_key=task["idempotency_key"],
            payload={
                "type": "muse.task.queued",
                "task_id": task["task_id"],
                "source": "github",
                "repository": task["repository"],
                "event": task["event"],
                "run_id": task["run_id"],
            },
            payload_hash="",
        )
        try:
            document = self.task_source.fetch(event)
        except TaskNotFound as exc:
            return self._transition_and_report(
                task_id,
                "blocked",
                "Wake signal was accepted, but the referenced task could not be retrieved from the configured Muse work queue.",
                str(exc),
                expected_states={"queued"},
                increment_retrieval_attempt=True,
                last_error=str(exc),
            )
        except TaskSourceUnavailable as exc:
            attempts = int(task["retrieval_attempts"]) + 1
            if attempts >= self.config.max_retrieval_attempts:
                return self._transition_and_report(
                    task_id,
                    "blocked",
                    "Task retrieval kept failing; operator intervention is required.",
                    str(exc),
                    expected_states={"queued"},
                    increment_retrieval_attempt=True,
                    last_error=str(exc),
                )
            delay = min(900, 5 * (2 ** (attempts - 1)))
            return self._transition_and_report(
                task_id,
                "queued",
                f"Task retrieval is temporarily unavailable; retry {attempts + 1} is scheduled.",
                str(exc),
                expected_states={"queued"},
                increment_retrieval_attempt=True,
                next_attempt_at=utc_now() + delay,
                last_error=str(exc),
            )
        except ValidationError as exc:
            return self._transition_and_report(
                task_id,
                "failed",
                "Referenced task document is invalid and was not executed.",
                str(exc),
                expected_states={"queued"},
                increment_retrieval_attempt=True,
                last_error=str(exc),
            )

        if isinstance(self.executor, InboxExecutor):
            try:
                result = self.executor.dispatch(self, task, document)
            except Exception as exc:
                return self._transition_and_report(
                    task_id,
                    "blocked",
                    "Task was retrieved, but Gang's wake inbox could not accept it.",
                    str(exc),
                    expected_states={"queued"},
                    task_document=document,
                    last_error=str(exc),
                )
            return self._transition_and_report(
                task_id,
                "accepted",
                result.detail,
                result.evidence,
                result.progress,
                expected_states={"queued"},
                task_document=document,
                last_error="",
                executor_status="not_started",
                verification_status="unverified",
            )

        if isinstance(self.executor, NullExecutor):
            return self._transition_and_report(
                task_id,
                "blocked",
                "Task was retrieved, but no supported Gang executor/wake bridge is configured.",
                "executor mode: none",
                expected_states={"queued"},
                task_document=document,
                last_error="no executor configured",
            )

        running = self._transition_and_report(
            task_id,
            "running",
            "Task retrieved; Gang execution started.",
            document.source_ref,
            0,
            expected_states={"queued"},
            worker_id=f"command:{os.getpid()}",
            lease_seconds=max(self.config.lease_seconds, document.timeout_seconds + 60),
            increment_attempt=True,
            task_document=document,
            last_error="",
            executor_status="running",
            verification_status="pending",
        )
        try:
            result = self.executor.dispatch(self, running, document)
        except ExecutorUnavailable as exc:
            return self._transition_and_report(
                task_id,
                "blocked",
                "Gang execution could not start because the configured executor is unavailable.",
                str(exc),
                expected_states={"running"},
                last_error=str(exc),
            )
        except Exception as exc:
            return self._transition_and_report(
                task_id,
                "failed",
                "Gang execution failed inside the receiver executor adapter.",
                f"{type(exc).__name__}: {exc}",
                expected_states={"running"},
                last_error=str(exc),
            )

        if result.state == "timeout":
            if document.idempotent and int(running["attempts"]) < self.config.max_attempts:
                return self._transition_and_report(
                    task_id,
                    "queued",
                    "Executor timed out; task declares itself idempotent, so a bounded retry was queued.",
                    result.evidence or result.detail,
                    0,
                    expected_states={"running"},
                    next_attempt_at=utc_now() + min(900, 30 * int(running["attempts"])),
                    last_error=result.detail,
                    executor_status="unknown",
                    verification_status="pending",
                )
            return self._transition_and_report(
                task_id,
                "blocked",
                result.detail,
                result.evidence,
                expected_states={"running"},
                last_error=result.detail,
                executor_status="unknown",
                verification_status="pending",
            )
        if result.state == "verification_pending":
            return self._transition_and_report(
                task_id,
                "running",
                result.detail,
                result.evidence,
                99,
                expected_states={"running"},
                last_error="independent verification pending",
                executor_status="succeeded",
                verification_status="pending",
                verification_evidence=result.verification_evidence,
            )
        if result.state not in TERMINAL_STATES:
            return self._transition_and_report(
                task_id,
                "failed",
                f"Executor returned invalid terminal state: {result.state}",
                result.evidence,
                expected_states={"running"},
                last_error="invalid executor result",
            )
        return self._transition_and_report(
            task_id,
            result.state,
            result.detail,
            result.evidence,
            result.progress,
            expected_states={"running"},
            last_error="" if result.state == "completed" else result.detail,
            executor_status=result.executor_status or result.state,
            verification_status=result.verification_status or (
                "verified" if result.state == "completed" else "unverified"
            ),
            verification_evidence=result.verification_evidence,
        )

    def claim_next(self, worker_id: str) -> dict[str, Any] | None:
        task = self.store.claim_accepted(worker_id, self.config.lease_seconds)
        if task is None:
            return None
        if isinstance(self.executor, InboxExecutor):
            self.executor.remove(task["task_id"])
        self.flush_reports()
        return self.store.get_task(task["task_id"]) or task

    def report_from_worker(
        self,
        task_id: str,
        state: str,
        detail: str,
        evidence: str = "",
        progress: int | None = None,
        *,
        executor_status: str | None = None,
        verification_status: str | None = None,
        verification_evidence: str = "",
    ) -> dict[str, Any]:
        if state not in {"running", "blocked", "failed", "completed"}:
            raise ValidationError("Worker report state must be running, blocked, failed, or completed")
        if executor_status is not None and executor_status not in {
            "not_started", "running", "succeeded", "blocked", "failed", "unknown"
        }:
            raise ValidationError("executor_status is invalid")
        if verification_status is not None and verification_status not in {
            "unverified", "pending", "verified", "failed"
        }:
            raise ValidationError("verification_status is invalid")
        if state == "completed" and not (
            verification_status == "verified" and verification_evidence.strip()
        ):
            # Executor success alone is not completion. Preserve the report,
            # cap progress, and keep the task running pending verification.
            return self._transition_and_report(
                task_id,
                "running",
                detail.rstrip() + " Executor success recorded; independent verification is still required.",
                evidence,
                99,
                expected_states={"running"},
                last_error="independent verification pending",
                executor_status="succeeded",
                verification_status="pending",
                verification_evidence=verification_evidence,
            )
        effective_executor = executor_status or {
            "running": "running",
            "blocked": "blocked",
            "failed": "failed",
            "completed": "succeeded",
        }[state]
        effective_verification = verification_status or (
            "verified" if state == "completed" else "pending" if state == "running" else "unverified"
        )
        return self._transition_and_report(
            task_id,
            state,
            detail,
            evidence,
            100 if state == "completed" else None if progress is None else min(99, progress) if state == "running" else progress,
            expected_states={"running"},
            last_error="" if state in {"running", "completed"} else detail,
            executor_status=effective_executor,
            verification_status=effective_verification,
            verification_evidence=verification_evidence,
        )

    def recover(self) -> list[dict[str, Any]]:
        recovered = self.store.recover_expired(self.config.max_attempts)
        for task in recovered:
            if task["state"] == "queued" and isinstance(self.executor, InboxExecutor) and task.get("task"):
                document = TaskDocument.from_stored(task["task"])
                result = self.executor.dispatch(self, task, document)
                self._transition_and_report(
                    task["task_id"],
                    "accepted",
                    result.detail,
                    result.evidence,
                    0,
                    expected_states={"queued"},
                )
        self.flush_reports()
        return recovered

    def start_worker(self) -> None:
        if self._worker_thread and self._worker_thread.is_alive():
            return
        self.recover()

        def run() -> None:
            while not self._stop.is_set():
                try:
                    processed = self.process_next()
                    self.recover()
                    if processed is None:
                        self._stop.wait(0.25)
                except Exception as exc:
                    print(f"gang-wake worker error: {type(exc).__name__}: {exc}", file=sys.stderr, flush=True)
                    self._stop.wait(1)

        self._worker_thread = threading.Thread(target=run, name="gang-wake-worker", daemon=True)
        self._worker_thread.start()

    def stop_worker(self) -> None:
        self._stop.set()
        if self._worker_thread:
            self._worker_thread.join(timeout=5)


def muse_report_payload(task: Mapping[str, Any], target: str = "pr1") -> dict[str, Any]:
    """Build exact ``reportWork`` arguments for live Muse or current Muse.

    ``pr1`` is retained as the historical target name; it now emits the
    authoritative-task reporting fields added after PR #1. ``live`` emits only
    the older live schema and therefore cannot carry verification fields.
    """
    document = task.get("task") or {}
    payload: dict[str, Any] = {
        "workKey": document.get("work_key") or task["task_id"],
        "title": bounded_text(document.get("title") or task.get("title") or task["task_id"], 200),
        "status": MUSE_STATUS[str(task["state"])],
        "detail": bounded_text(task.get("detail", ""), 4000),
        "source": "gang-wake",
    }
    if document.get("node_id") is not None:
        payload["nodeId"] = document["node_id"]
    if target == "pr1":
        evidence_items = task.get("evidence") or []
        evidence = evidence_items[-1].get("evidence", "") if evidence_items else ""
        payload.update(
            {
                "taskId": task["task_id"],
                "priority": document.get("priority", "normal"),
                "progress": int(task.get("progress", 0)),
                "parentKey": None,
                "tags": list(document.get("tags", []))[:20],
                "evidence": bounded_text(evidence, 4000),
                "executorStatus": task.get("executor_status", "not_started"),
                "verificationStatus": task.get("verification_status", "unverified"),
                "verificationEvidence": bounded_text(
                    task.get("verification_evidence", ""), 4000
                ),
                "dispatchStatus": "sent",
            }
        )
    elif target != "live":
        raise ValidationError("target must be live or pr1")
    return payload


class RateLimiter:
    def __init__(self, limit_per_minute: int = 60):
        self.limit = limit_per_minute
        self._hits: dict[str, list[float]] = {}
        self._lock = threading.Lock()

    def allow(self, key: str) -> bool:
        now = utc_now()
        with self._lock:
            hits = [ts for ts in self._hits.get(key, []) if now - ts < 60]
            if len(hits) >= self.limit:
                self._hits[key] = hits
                return False
            hits.append(now)
            self._hits[key] = hits
            return True


def public_task(task: Mapping[str, Any], duplicate: bool | None = None) -> dict[str, Any]:
    result = {
        "task_id": task["task_id"],
        "state": task["state"],
        "accepted": task["state"] in ACTIVE_STATES | TERMINAL_STATES,
        "detail": task["detail"],
        "progress": task["progress"],
        "attempts": task["attempts"],
        "executor_status": task.get("executor_status", "not_started"),
        "verification_status": task.get("verification_status", "unverified"),
        "pending_reports": task["pending_reports"],
        "updated_at": task["updated_at"],
    }
    if duplicate is not None:
        result["duplicate"] = duplicate
    return result


def create_server(
    service: ReceiverService,
    host: str,
    port: int,
    *,
    tls_cert: str | Path | None = None,
    tls_key: str | Path | None = None,
    allow_plain_http_behind_proxy: bool = False,
    trust_proxy: bool = False,
    rate_limit_per_minute: int = 60,
) -> ThreadingHTTPServer:
    if bool(tls_cert) != bool(tls_key):
        raise ValidationError("TLS certificate and key must be supplied together")
    try:
        ip = ipaddress.ip_address(host)
        is_loopback = ip.is_loopback
    except ValueError:
        is_loopback = host in {"localhost"}
    if not tls_cert and not is_loopback and not allow_plain_http_behind_proxy:
        raise ValidationError(
            "Refusing plain HTTP on a non-loopback interface; supply TLS or terminate HTTPS at a trusted reverse proxy"
        )
    limiter = RateLimiter(rate_limit_per_minute)

    class Handler(BaseHTTPRequestHandler):
        server_version = "GangWakeReceiver/1.0"
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: Any) -> None:
            # Never log headers or bodies: they may contain bearer tokens or
            # private task references beyond the minimum operational record.
            print(f"{self.client_address[0]} {self.command} {self.path}", file=sys.stderr, flush=True)

        def _client_key(self) -> str:
            if trust_proxy:
                forwarded = self.headers.get("X-Forwarded-For", "").split(",")[0].strip()
                if forwarded:
                    return forwarded
            return self.client_address[0]

        def _send_json(self, status: int, payload: Mapping[str, Any]) -> None:
            body = canonical_json(dict(payload)).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            self.wfile.write(body)

        def _require_auth(self) -> bool:
            if service.authenticate(self.headers.get("Authorization")):
                return True
            self._send_json(401, {"error": "unauthorized"})
            return False

        def do_GET(self) -> None:  # noqa: N802 - BaseHTTPRequestHandler API
            if not limiter.allow(self._client_key()):
                self._send_json(429, {"error": "rate_limited"})
                return
            parsed = urllib.parse.urlparse(self.path)
            if parsed.path == "/healthz":
                self._send_json(
                    200,
                    {
                        "ok": True,
                        "service": "gang-wake-receiver",
                        "executor": service.executor.mode,
                        "tls": bool(tls_cert),
                    },
                )
                return
            if parsed.path.startswith("/v1/tasks/"):
                if not self._require_auth():
                    return
                task_id = urllib.parse.unquote(parsed.path.removeprefix("/v1/tasks/"))
                if not TASK_ID_RE.fullmatch(task_id):
                    self._send_json(400, {"error": "malformed task_id"})
                    return
                task = service.store.get_task(task_id)
                if task is None:
                    self._send_json(404, {"error": "task_not_found"})
                    return
                self._send_json(200, public_task(task))
                return
            self._send_json(404, {"error": "not_found"})

        def do_POST(self) -> None:  # noqa: N802 - BaseHTTPRequestHandler API
            if not limiter.allow(self._client_key()):
                self._send_json(429, {"error": "rate_limited"})
                return
            parsed = urllib.parse.urlparse(self.path)
            if parsed.path != "/v1/wake":
                self._send_json(404, {"error": "not_found"})
                return
            if not self._require_auth():
                return
            content_type = self.headers.get("Content-Type", "").split(";", 1)[0].strip().lower()
            if content_type != "application/json":
                self._send_json(415, {"error": "content_type_must_be_application_json"})
                return
            try:
                content_length = int(self.headers.get("Content-Length", ""))
            except ValueError:
                self._send_json(411, {"error": "content_length_required"})
                return
            if content_length < 0 or content_length > 16_384:
                self._send_json(413, {"error": "body_too_large"})
                return
            raw = self.rfile.read(content_length)
            try:
                payload = json.loads(raw.decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError):
                self._send_json(400, {"error": "malformed_json"})
                return
            try:
                task, duplicate = service.accept(payload, self.headers.get("Idempotency-Key"))
            except ValidationError as exc:
                self._send_json(exc.status, {"error": str(exc)})
                return
            except Exception as exc:
                print(f"gang-wake accept error: {type(exc).__name__}: {exc}", file=sys.stderr, flush=True)
                self._send_json(500, {"error": "internal_error"})
                return
            self._send_json(200 if duplicate else 202, public_task(task, duplicate=duplicate))

    server = ThreadingHTTPServer((host, port), Handler)
    server.daemon_threads = True
    if tls_cert and tls_key:
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.minimum_version = ssl.TLSVersion.TLSv1_2
        context.load_cert_chain(certfile=str(tls_cert), keyfile=str(tls_key))
        server.socket = context.wrap_socket(server.socket, server_side=True)
    return server


def _read_secret(env_name: str, file_env_name: str) -> str:
    file_path = os.environ.get(file_env_name, "").strip()
    if file_path:
        return Path(file_path).expanduser().read_text(encoding="utf-8").strip()
    return os.environ.get(env_name, "").strip()


def build_service_from_args(args: argparse.Namespace) -> ReceiverService:
    token = _read_secret("GANG_WAKE_TOKEN", "GANG_WAKE_TOKEN_FILE")
    previous_token = _read_secret("GANG_WAKE_PREVIOUS_TOKEN", "GANG_WAKE_PREVIOUS_TOKEN_FILE")
    tokens = tuple(item for item in (token, previous_token) if item)
    if args.command == "serve" and (not tokens or any(len(item) < 32 for item in tokens)):
        raise ValidationError("GANG_WAKE_TOKEN must be set and at least 32 characters")
    if not tokens:
        tokens = ("local-cli-only-token-not-for-http-000000",)

    state_dir = Path(args.state_dir).expanduser()
    state_dir.mkdir(parents=True, exist_ok=True)
    store = Store(state_dir / "receiver.sqlite3")

    if args.task_source == "github":
        task_source: TaskSource = GitHubTaskSource(
            token=_read_secret("GITHUB_TOKEN", "GITHUB_TOKEN_FILE"),
            ref=args.github_ref,
        )
    elif args.task_source == "file":
        task_source = FileTaskSource(args.task_dir)
    else:
        raise ValidationError(f"Unknown task source: {args.task_source}")

    if args.executor == "inbox":
        executor: Executor = InboxExecutor(args.inbox_dir)
    elif args.executor == "command":
        if not args.executor_command:
            raise ValidationError("--executor-command is required for command executor")
        executor = CommandExecutor(shlex.split(args.executor_command))
    elif args.executor == "none":
        if args.command == "serve" and not args.allow_queue_only:
            raise ValidationError("Refusing to serve with executor=none unless --allow-queue-only is explicit")
        executor = NullExecutor()
    else:
        raise ValidationError(f"Unknown executor: {args.executor}")

    reporters: list[Reporter] = [FileReporter(state_dir / "reports.jsonl")]
    if args.report_webhook_url:
        reporters.append(
            WebhookReporter(
                args.report_webhook_url,
                token=_read_secret("GANG_REPORT_TOKEN", "GANG_REPORT_TOKEN_FILE"),
            )
        )
    config = ReceiverConfig(
        db_path=state_dir / "receiver.sqlite3",
        tokens=tokens,
        allowed_repositories=tuple(
            item.strip() for item in args.allowed_repositories.split(",") if item.strip()
        ),
        max_attempts=args.max_attempts,
        max_retrieval_attempts=args.max_retrieval_attempts,
        lease_seconds=args.lease_seconds,
    )
    return ReceiverService(config, store, task_source, executor, CompositeReporter(reporters))


def add_common_args(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--state-dir", default=os.environ.get("GANG_WAKE_STATE_DIR", "~/workspace/gang-wake-receiver/state"))
    parser.add_argument("--allowed-repositories", default=os.environ.get("GANG_WAKE_ALLOWED_REPOSITORIES", "gemquota/muse"))
    parser.add_argument("--task-source", choices=["github", "file"], default=os.environ.get("GANG_WAKE_TASK_SOURCE", "github"))
    parser.add_argument("--task-dir", default=os.environ.get("GANG_WAKE_TASK_DIR", "~/workspace/gang-wake-receiver/gang-queue"))
    parser.add_argument("--github-ref", default=os.environ.get("GANG_WAKE_GITHUB_REF", "main"))
    parser.add_argument("--executor", choices=["inbox", "command", "none"], default=os.environ.get("GANG_WAKE_EXECUTOR", "inbox"))
    parser.add_argument("--inbox-dir", default=os.environ.get("GANG_WAKE_INBOX_DIR", "~/workspace/gang-wake-receiver/state/inbox"))
    parser.add_argument("--executor-command", default=os.environ.get("GANG_WAKE_EXECUTOR_COMMAND", ""))
    parser.add_argument("--report-webhook-url", default=os.environ.get("GANG_REPORT_WEBHOOK_URL", ""))
    parser.add_argument("--max-attempts", type=int, default=3)
    parser.add_argument("--max-retrieval-attempts", type=int, default=5)
    parser.add_argument("--lease-seconds", type=float, default=3600)


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="gang-wake", description="Gang wake receiver")
    subparsers = parser.add_subparsers(dest="command", required=True)

    serve = subparsers.add_parser("serve", help="Run the HTTPS wake endpoint")
    add_common_args(serve)
    serve.add_argument("--host", default=os.environ.get("GANG_WAKE_HOST", "127.0.0.1"))
    serve.add_argument("--port", type=int, default=int(os.environ.get("GANG_WAKE_PORT", "8765")))
    serve.add_argument("--tls-cert", default=os.environ.get("GANG_WAKE_TLS_CERT", ""))
    serve.add_argument("--tls-key", default=os.environ.get("GANG_WAKE_TLS_KEY", ""))
    serve.add_argument("--allow-plain-http-behind-proxy", action="store_true")
    serve.add_argument("--trust-proxy", action="store_true")
    serve.add_argument("--allow-queue-only", action="store_true")
    serve.add_argument("--rate-limit-per-minute", type=int, default=60)

    status = subparsers.add_parser("status", help="Show one task or recent tasks")
    add_common_args(status)
    status.add_argument("task_id", nargs="?")

    claim = subparsers.add_parser("claim-next", help="Claim the oldest accepted inbox task")
    add_common_args(claim)
    claim.add_argument("--worker-id", default=f"gang:{os.getpid()}")

    report = subparsers.add_parser("report", help="Report progress or a terminal state")
    add_common_args(report)
    report.add_argument("task_id")
    report.add_argument("--state", required=True, choices=["running", "blocked", "failed", "completed"])
    report.add_argument("--detail", required=True)
    report.add_argument("--evidence", default="")
    report.add_argument("--progress", type=int)
    report.add_argument(
        "--executor-status",
        choices=["not_started", "running", "succeeded", "blocked", "failed", "unknown"],
    )
    report.add_argument(
        "--verification-status",
        choices=["unverified", "pending", "verified", "failed"],
    )
    report.add_argument("--verification-evidence", default="")

    payload = subparsers.add_parser("report-payload", help="Print exact Muse reportWork arguments")
    add_common_args(payload)
    payload.add_argument("task_id")
    payload.add_argument("--target", choices=["live", "pr1"], default="pr1")

    recover = subparsers.add_parser("recover", help="Recover expired running leases")
    add_common_args(recover)

    requeue = subparsers.add_parser("requeue", help="Explicitly requeue a blocked/failed task")
    add_common_args(requeue)
    requeue.add_argument("task_id")
    requeue.add_argument("--reason", required=True)

    validate = subparsers.add_parser("validate-config", help="Validate configuration without serving")
    add_common_args(validate)

    args = parser.parse_args(argv)
    try:
        service = build_service_from_args(args)
        if args.command == "serve":
            server = create_server(
                service,
                args.host,
                args.port,
                tls_cert=args.tls_cert or None,
                tls_key=args.tls_key or None,
                allow_plain_http_behind_proxy=args.allow_plain_http_behind_proxy,
                trust_proxy=args.trust_proxy,
                rate_limit_per_minute=args.rate_limit_per_minute,
            )
            service.start_worker()
            scheme = "https" if args.tls_cert else "http"
            print(f"gang-wake listening on {scheme}://{args.host}:{args.port}/v1/wake", flush=True)

            def stop(signum: int, frame: Any) -> None:
                threading.Thread(target=server.shutdown, daemon=True).start()

            signal.signal(signal.SIGTERM, stop)
            signal.signal(signal.SIGINT, stop)
            try:
                server.serve_forever(poll_interval=0.25)
            finally:
                service.stop_worker()
                server.server_close()
            return 0
        if args.command == "status":
            if args.task_id:
                task = service.store.get_task(args.task_id)
                if task is None:
                    print(canonical_json({"error": "task_not_found", "task_id": args.task_id}))
                    return 1
                print(json.dumps(task, indent=2, sort_keys=True))
            else:
                print(json.dumps(service.store.list_tasks(), indent=2, sort_keys=True))
            return 0
        if args.command == "claim-next":
            task = service.claim_next(args.worker_id)
            print(json.dumps(task, indent=2, sort_keys=True))
            return 0 if task else 3
        if args.command == "report":
            task = service.report_from_worker(
                args.task_id,
                args.state,
                args.detail,
                args.evidence,
                args.progress,
                executor_status=args.executor_status,
                verification_status=args.verification_status,
                verification_evidence=args.verification_evidence,
            )
            print(json.dumps(public_task(task), indent=2, sort_keys=True))
            return 0
        if args.command == "report-payload":
            task = service.store.get_task(args.task_id)
            if task is None:
                print(canonical_json({"error": "task_not_found", "task_id": args.task_id}))
                return 1
            print(json.dumps(muse_report_payload(task, args.target), indent=2, sort_keys=True))
            return 0
        if args.command == "recover":
            print(json.dumps(service.recover(), indent=2, sort_keys=True))
            return 0
        if args.command == "requeue":
            task = service._transition_and_report(
                args.task_id,
                "queued",
                f"Operator explicitly requeued the task: {args.reason}",
                "manual requeue",
                0,
                expected_states={"blocked", "failed"},
                next_attempt_at=utc_now(),
                last_error="",
                executor_status="not_started",
                verification_status="unverified",
                verification_evidence="",
            )
            print(json.dumps(public_task(task), indent=2, sort_keys=True))
            return 0
        if args.command == "validate-config":
            print(
                canonical_json(
                    {
                        "ok": True,
                        "executor": service.executor.mode,
                        "task_source": args.task_source,
                        "allowed_repositories": service.config.allowed_repositories,
                        "state_dir": args.state_dir,
                    }
                )
            )
            return 0
    except ValidationError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
