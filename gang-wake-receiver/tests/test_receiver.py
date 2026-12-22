import json
import os
import shutil
import ssl
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from gang_wake.receiver import (  # noqa: E402
    CommandExecutor,
    FileReporter,
    FileTaskSource,
    GitHubTaskSource,
    InboxExecutor,
    ReceiverConfig,
    ReceiverService,
    Store,
    TaskDocument,
    TaskNotFound,
    TaskSourceUnavailable,
    ValidationError,
    WebhookReporter,
    create_server,
    muse_report_payload,
    validate_wake_payload,
)

TOKEN = "test-token-that-is-long-enough-1234567890"


def wake_payload(task_id="task-1", run_id="123"):
    return {
        "type": "muse.task.queued",
        "task_id": task_id,
        "source": "github",
        "repository": "gemquota/muse",
        "event": "repository_dispatch",
        "run_id": run_id,
    }


def idempotency(task_id="task-1"):
    return f"muse:gemquota/muse:{task_id}"


class FakeReporter:
    def __init__(self, failures=0):
        self.payloads = []
        self.failures = failures

    def report(self, payload):
        if self.failures:
            self.failures -= 1
            raise RuntimeError("report unavailable")
        self.payloads.append(dict(payload))


class FakeSource:
    def __init__(self, documents=None, error=None):
        self.documents = documents or {}
        self.error = error
        self.calls = 0

    def fetch(self, event):
        self.calls += 1
        if self.error:
            raise self.error
        if event.task_id not in self.documents:
            raise TaskNotFound("missing")
        return self.documents[event.task_id]


def document(task_id="task-1", **overrides):
    raw = {
        "task_id": task_id,
        "title": "Do the thing",
        "instructions": "Do the thing and verify it.",
        "context": {"why": "test"},
        "constraints": {"idempotent": False, "timeoutSeconds": 5, "verify": "fresh-read"},
        "node_id": 42,
        "work_key": f"wake:{task_id}",
        "external_key": f"wake:{task_id}",
        "reporting_identity": "gang",
        "priority": "high",
        "tags": ["wake"],
        "idempotent": False,
        "timeout_seconds": 5,
    }
    raw.update(overrides)
    return TaskDocument.from_json(raw, task_id, source_ref="test")


class ReceiverTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.store = Store(self.root / "receiver.sqlite3")
        self.reporter = FakeReporter()
        self.source = FakeSource({"task-1": document()})
        self.executor = InboxExecutor(self.root / "inbox")
        self.service = self.make_service()

    def tearDown(self):
        self.store.close()
        self.tmp.cleanup()

    def make_service(self, source=None, executor=None, reporter=None, **config_overrides):
        config = ReceiverConfig(
            db_path=self.root / "receiver.sqlite3",
            tokens=(TOKEN,),
            report_retry_base_seconds=0.01,
            **config_overrides,
        )
        return ReceiverService(
            config,
            self.store,
            source or self.source,
            executor or self.executor,
            reporter or self.reporter,
        )

    def accept(self, task_id="task-1", run_id="123"):
        return self.service.accept(wake_payload(task_id, run_id), idempotency(task_id))

    def test_validation_rejects_malformed_payloads_and_keys(self):
        cases = [
            ({**wake_payload(), "extra": True}, idempotency()),
            ({**wake_payload(), "type": "wrong"}, idempotency()),
            ({**wake_payload(), "task_id": "../escape"}, "muse:gemquota/muse:../escape"),
            ({**wake_payload(), "repository": "evil/repo"}, "muse:evil/repo:task-1"),
            ({**wake_payload(), "event": "schedule"}, idempotency()),
            (wake_payload(), None),
            (wake_payload(), "muse:gemquota/muse:other"),
        ]
        for payload, key in cases:
            with self.subTest(payload=payload, key=key):
                with self.assertRaises(ValidationError):
                    validate_wake_payload(payload, key, ("gemquota/muse",))

    def test_authentication_is_bearer_and_constant_shape(self):
        self.assertTrue(self.service.authenticate(f"Bearer {TOKEN}"))
        self.assertFalse(self.service.authenticate(None))
        self.assertFalse(self.service.authenticate("Bearer wrong"))
        self.assertFalse(self.service.authenticate(TOKEN))

    def test_acceptance_is_queued_not_completed_and_deduplicated(self):
        task, duplicate = self.accept()
        self.assertFalse(duplicate)
        self.assertEqual(task["state"], "queued")
        again, duplicate = self.accept()
        self.assertTrue(duplicate)
        self.assertEqual(again["state"], "queued")
        self.assertEqual(len(self.store.list_tasks()), 1)
        with self.assertRaises(ValidationError):
            self.service.accept(wake_payload(run_id="999"), idempotency())

    def test_inbox_dispatch_claim_progress_and_completion(self):
        self.accept()
        accepted = self.service.process_next()
        self.assertEqual(accepted["state"], "accepted")
        self.assertTrue((self.root / "inbox" / "task-1.json").exists())
        duplicate, is_duplicate = self.accept()
        self.assertTrue(is_duplicate)
        self.assertEqual(duplicate["state"], "accepted")

        claimed = self.service.claim_next("gang:test")
        self.assertEqual(claimed["state"], "running")
        self.assertEqual(claimed["task"]["instructions"], "Do the thing and verify it.")
        self.assertFalse((self.root / "inbox" / "task-1.json").exists())
        self.assertIsNone(self.service.claim_next("gang:other"))

        progress = self.service.report_from_worker(
            "task-1", "running", "Halfway", "checkpoint", 50
        )
        self.assertEqual(progress["progress"], 50)
        unverified = self.service.report_from_worker(
            "task-1", "completed", "Executor done", "executor output", 100
        )
        self.assertEqual(unverified["state"], "running")
        self.assertEqual(unverified["progress"], 99)
        self.assertEqual(unverified["executor_status"], "succeeded")
        self.assertEqual(unverified["verification_status"], "pending")
        completed = self.service.report_from_worker(
            "task-1",
            "completed",
            "Done",
            "executor output",
            100,
            executor_status="succeeded",
            verification_status="verified",
            verification_evidence="fresh read verified output",
        )
        self.assertEqual(completed["state"], "completed")
        self.assertEqual(completed["progress"], 100)
        self.assertEqual(completed["verification_status"], "verified")
        states = [item["state"] for item in self.reporter.payloads]
        self.assertEqual(
            states,
            ["queued", "accepted", "running", "running", "running", "completed"],
        )

        payload = muse_report_payload(completed, "pr1")
        self.assertEqual(payload["status"], "done")
        self.assertEqual(payload["workKey"], "wake:task-1")
        self.assertEqual(payload["nodeId"], 42)
        self.assertEqual(payload["evidence"], "executor output")
        self.assertEqual(payload["taskId"], "task-1")
        self.assertEqual(payload["executorStatus"], "succeeded")
        self.assertEqual(payload["verificationStatus"], "verified")
        self.assertEqual(payload["verificationEvidence"], "fresh read verified output")
        self.assertEqual(payload["dispatchStatus"], "sent")
        live = muse_report_payload(completed, "live")
        self.assertNotIn("evidence", live)
        self.assertNotIn("progress", live)

    def test_missing_task_is_blocked_not_failed_or_completed(self):
        self.service = self.make_service(source=FakeSource())
        self.accept()
        task = self.service.process_next()
        self.assertEqual(task["state"], "blocked")
        self.assertIn("could not be retrieved", task["detail"])

    def test_transient_retrieval_retries_then_blocks(self):
        source = FakeSource(error=TaskSourceUnavailable("github 503"))
        self.service = self.make_service(source=source, max_retrieval_attempts=2)
        self.accept()
        first = self.service.process_next()
        self.assertEqual(first["state"], "queued")
        self.assertEqual(first["retrieval_attempts"], 1)
        # Make retry due without sleeping.
        self.store.transition(
            "task-1",
            "queued",
            "retry due",
            expected_states={"queued"},
            next_attempt_at=0,
        )
        second = self.service.process_next()
        self.assertEqual(second["state"], "blocked")
        self.assertEqual(source.calls, 2)

    def test_file_task_source_and_invalid_document(self):
        queue = self.root / "gang-queue"
        queue.mkdir()
        (queue / "task-1.json").write_text(json.dumps(document().to_json()), encoding="utf-8")
        event = validate_wake_payload(wake_payload(), idempotency(), ("gemquota/muse",))
        fetched = FileTaskSource(queue).fetch(event)
        self.assertEqual(fetched.title, "Do the thing")
        (queue / "task-1.json").write_text('{"task_id":"task-1"}', encoding="utf-8")
        with self.assertRaises(ValidationError):
            FileTaskSource(queue).fetch(event)

    def test_github_task_source_uses_queue_path_and_bearer(self):
        seen = {}

        class Response:
            status = 200

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def read(self, limit):
                return json.dumps(document().to_json()).encode()

        def opener(request, timeout):
            seen["url"] = request.full_url
            seen["authorization"] = request.headers.get("Authorization")
            seen["timeout"] = timeout
            return Response()

        event = validate_wake_payload(wake_payload(), idempotency(), ("gemquota/muse",))
        fetched = GitHubTaskSource(token="secret", opener=opener).fetch(event)
        self.assertEqual(fetched.task_id, "task-1")
        self.assertIn("/repos/gemquota/muse/contents/gang-queue/task-1.json", seen["url"])
        self.assertEqual(seen["authorization"], "Bearer secret")

    def test_command_executor_progress_and_completion(self):
        script = self.root / "executor.py"
        script.write_text(
            "import json,sys\n"
            "payload=json.load(sys.stdin)\n"
            "print(json.dumps({'state':'running','detail':'working','progress':25,'evidence':'started'}))\n"
            "print(json.dumps({'state':'completed','detail':'done','evidence':payload['task_id'],'verification_status':'verified','verification_evidence':'independent check passed'}))\n",
            encoding="utf-8",
        )
        self.service = self.make_service(executor=CommandExecutor([sys.executable, str(script)]))
        self.accept()
        task = self.service.process_next()
        self.assertEqual(task["state"], "completed")
        self.assertEqual(task["attempts"], 1)
        self.assertIn("running", [item["state"] for item in self.reporter.payloads])

    def test_command_executor_blocked_failed_and_unverified_success(self):
        outcomes = [
            ("blocked", "print(json.dumps({'state':'blocked','detail':'needs Dayne','evidence':'choice'}))"),
            ("failed", "raise SystemExit(7)"),
            ("failed", "print('looks done')"),
        ]
        for index, (expected, body) in enumerate(outcomes):
            task_id = f"task-{index}"
            self.source.documents[task_id] = document(task_id)
            script = self.root / f"executor-{index}.py"
            script.write_text("import json,sys\njson.load(sys.stdin)\n" + body + "\n", encoding="utf-8")
            self.service = self.make_service(executor=CommandExecutor([sys.executable, str(script)]))
            self.accept(task_id)
            task = self.service.process_task(task_id)
            self.assertEqual(task["state"], expected)

    def test_command_timeout_blocks_non_idempotent_and_requeues_idempotent(self):
        script = self.root / "slow.py"
        script.write_text("import time; time.sleep(2)\n", encoding="utf-8")
        self.source.documents["task-1"] = document(timeout_seconds=1, idempotent=False)
        self.service = self.make_service(executor=CommandExecutor([sys.executable, str(script)]))
        self.accept()
        self.assertEqual(self.service.process_next()["state"], "blocked")

        self.source.documents["task-2"] = document("task-2", timeout_seconds=1, idempotent=True)
        self.accept("task-2")
        self.assertEqual(self.service.process_task("task-2")["state"], "queued")

    def test_reporting_outbox_retries_without_losing_transition(self):
        reporter = FakeReporter(failures=1)
        self.service = self.make_service(reporter=reporter)
        task, _ = self.accept()
        self.assertEqual(task["pending_reports"], 1)
        time.sleep(0.02)
        self.assertEqual(self.service.flush_reports(), 1)
        self.assertEqual(self.store.get_task("task-1")["pending_reports"], 0)
        self.assertEqual(reporter.payloads[0]["state"], "queued")

    def test_webhook_reporter_sends_transition_idempotency_key(self):
        seen = {}

        class Response:
            status = 204

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def read(self, limit):
                return b""

        def opener(request, timeout):
            seen["headers"] = dict(request.header_items())
            seen["body"] = json.loads(request.data.decode())
            return Response()

        reporter = WebhookReporter("https://example.invalid/report", token="secret", opener=opener)
        reporter.report({"transition_id": "abc", "state": "completed"})
        self.assertEqual(seen["headers"]["Idempotency-key"], "abc")
        self.assertEqual(seen["headers"]["Authorization"], "Bearer secret")
        self.assertEqual(seen["body"]["state"], "completed")

    def test_recovery_distinguishes_unknown_outcome_from_idempotent_retry(self):
        self.accept()
        self.service.process_next()
        claimed = self.service.claim_next("gang:test")
        self.assertEqual(claimed["state"], "running")
        # Expire lease directly to simulate process interruption.
        with self.store._lock:
            self.store._conn.execute(
                "UPDATE tasks SET lease_expires_at=0 WHERE task_id='task-1'"
            )
            self.store._conn.commit()
        recovered = self.service.recover()
        self.assertEqual(recovered[0]["state"], "blocked")
        self.assertIn("outcome is unknown", recovered[0]["detail"])

        self.source.documents["task-2"] = document("task-2", idempotent=True)
        self.accept("task-2")
        self.service.process_task("task-2")
        self.service.claim_next("gang:test")
        with self.store._lock:
            self.store._conn.execute(
                "UPDATE tasks SET lease_expires_at=0 WHERE task_id='task-2'"
            )
            self.store._conn.commit()
        recovered = self.service.recover()
        self.assertEqual(recovered[0]["state"], "queued")
        self.assertEqual(self.store.get_task("task-2")["state"], "accepted")
        self.assertTrue((self.root / "inbox" / "task-2.json").exists())

    def test_concurrent_claims_have_one_winner(self):
        self.accept()
        self.service.process_next()
        results = []
        threads = [
            threading.Thread(target=lambda i=i: results.append(self.service.claim_next(f"gang:{i}")))
            for i in range(8)
        ]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        self.assertEqual(sum(result is not None for result in results), 1)

    def request(self, server, path, payload=None, headers=None, method=None):
        url = f"http://127.0.0.1:{server.server_address[1]}{path}"
        data = None if payload is None else json.dumps(payload).encode()
        request = urllib.request.Request(url, data=data, method=method or ("POST" if data else "GET"))
        for key, value in (headers or {}).items():
            request.add_header(key, value)
        try:
            with urllib.request.urlopen(request, timeout=5) as response:
                return response.status, json.loads(response.read().decode())
        except urllib.error.HTTPError as exc:
            return exc.code, json.loads(exc.read().decode())

    def test_http_auth_malformed_duplicate_and_status(self):
        server = create_server(self.service, "127.0.0.1", 0)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            status, _ = self.request(server, "/v1/wake", wake_payload(), {"Content-Type": "application/json"})
            self.assertEqual(status, 401)

            headers = {
                "Authorization": f"Bearer {TOKEN}",
                "Content-Type": "application/json",
                "Idempotency-Key": idempotency(),
            }
            status, body = self.request(server, "/v1/wake", wake_payload(), headers)
            self.assertEqual(status, 202)
            self.assertEqual(body["state"], "queued")
            self.assertFalse(body["duplicate"])

            status, body = self.request(server, "/v1/wake", wake_payload(), headers)
            self.assertEqual(status, 200)
            self.assertTrue(body["duplicate"])

            bad_headers = {**headers, "Idempotency-Key": idempotency("bad")}
            status, _ = self.request(
                server, "/v1/wake", {**wake_payload("bad"), "event": "schedule"}, bad_headers
            )
            self.assertEqual(status, 400)

            status, body = self.request(
                server, "/v1/tasks/task-1", headers={"Authorization": f"Bearer {TOKEN}"}
            )
            self.assertEqual(status, 200)
            self.assertEqual(body["state"], "queued")
        finally:
            server.shutdown()
            server.server_close()

    @unittest.skipUnless(shutil.which("openssl"), "openssl unavailable")
    def test_https_endpoint_with_tls(self):
        cert = self.root / "cert.pem"
        key = self.root / "key.pem"
        subprocess.run(
            [
                "openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
                "-keyout", str(key), "-out", str(cert), "-days", "1",
                "-subj", "/CN=localhost",
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        server = create_server(self.service, "127.0.0.1", 0, tls_cert=cert, tls_key=key)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            context = ssl._create_unverified_context()
            request = urllib.request.Request(
                f"https://127.0.0.1:{server.server_address[1]}/healthz"
            )
            with urllib.request.urlopen(request, timeout=5, context=context) as response:
                body = json.loads(response.read().decode())
            self.assertTrue(body["ok"])
            self.assertTrue(body["tls"])
        finally:
            server.shutdown()
            server.server_close()

    def test_plain_http_non_loopback_refused(self):
        with self.assertRaises(ValidationError):
            create_server(self.service, "0.0.0.0", 0)

    def test_file_reporter_is_append_only_evidence(self):
        path = self.root / "reports.jsonl"
        reporter = FileReporter(path)
        reporter.report({"state": "queued"})
        reporter.report({"state": "completed"})
        lines = path.read_text(encoding="utf-8").splitlines()
        self.assertEqual([json.loads(line)["state"] for line in lines], ["queued", "completed"])


if __name__ == "__main__":
    unittest.main()
