# Gang wake receiver

Authenticated, idempotent receiver for the event-driven wake signal in
`gemquota/muse`. This directory is the separately reviewable receiver
component; inclusion in the repo is not deployment.

The GitHub workflow sends:

```http
POST /v1/wake
Authorization: Bearer <GANG_WAKE_TOKEN>
Idempotency-Key: muse:gemquota/muse:<task_id>
Content-Type: application/json

{
  "type": "muse.task.queued",
  "task_id": "<task_id>",
  "source": "github",
  "repository": "gemquota/muse",
  "event": "repository_dispatch",
  "run_id": "<github_run_id>"
}
```

A `202` response means only that the signal was authenticated, durably stored,
and queued. It does **not** mean Gang started or completed the task. A duplicate
returns `200` with `duplicate: true` and the task's current state; it never
creates a second execution.

## Runtime capability audit (2026-12-23)

Inspected before implementation:

- `gemquota/muse` PR #1 at `4ccd2104ba13d87e10849a4d60d2db4b69e4ec75`,
  including `.github/workflows/wake-gang.yml`,
  `.github/scripts/wake-gang.mjs`, `README.md`, `server/src/actions.ts`, and
  `server/src/schema.ts`.
- Live Muse Space actions at audit time. The live Space did **not** yet
  expose PR #1's `handoffToMainChat`, `reportMainChatHandoff`, or
  `manageWorkItem`; its `reportWork` was the older schema without
  priority/progress/evidence/tags or `cancelled`. PR #1 later merged to repo
  main (`5ab3f10`); live deployment must still be verified separately.
- Muse runtime docs for scheduling/hooks/services and Spaces.
- The Space SDK: `ctx.agent.spawnTask` is a real event-driven way for a Space
  action to start Gang, with `expectsAction` and `dedupeKey`.
- The VM: Python 3.12, Node 24, Bun 1.4, guest systemd running, no documented
  public ingress or generic webhook-to-agent API, and only private/CGNAT-style
  interface addresses visible from inside.

Consequences:

1. There is no supported generic public webhook that directly starts a Gang
   turn. Inventing one would be false.
2. GitHub Actions cannot safely call Muse's private Space action endpoint as
   a public webhook. Space actions run behind the authenticated Space runtime;
   a published/shared copy has separate data and Cloudflare `spawnTask` is
   unavailable.
3. The closest supported equivalent in the current runtime is:
   HTTPS receiver → durable task state → local wake inbox → Muse hook wakes a
   Gang worker → worker claims the task and executes with normal tools.
4. The hook is a local inbox-file detector. It does not poll Muse's work queue
   and is not heartbeat work. If even local-file polling is unacceptable, the
   remaining host requirement is a documented push wake API or authenticated
   Space-action ingress from Meta.
5. A future host-provided wake command can replace the inbox executor through
   `--executor command` without changing the HTTP/state/reporting contract.

Nothing in this package has been deployed, exposed publicly, or given a real
secret. The hook has not been created or enabled.

## Architecture

```text
GitHub Actions
  | HTTPS POST, bearer token, stable idempotency key
  v
Reverse proxy / tunnel / direct TLS
  |
  v
Gang wake receiver (loopback by default)
  | authenticate, validate, allowlist repository, rate-limit
  | SQLite transaction: event + queued task + transition + report outbox
  v
Task retrieval
  | GitHub contents API: gang-queue/<task_id>.json
  | or local file queue
  v
Executor adapter
  |-- inbox: write wake file, state=accepted, hook wakes Gang worker
  |-- command: run host-provided argv, state=running, parse terminal JSON
  `-- none: state=blocked unless queue-only was explicitly allowed
  |
  v
Gang worker claim -> running -> progress -> blocked | failed | completed
  |
  +-- local append-only reports.jsonl + SQLite evidence/transitions
  +-- optional reporting webhook with transition idempotency key
  `-- Muse reportWork mirror by the Gang worker (see hooks/prompt.md)
```

## States

Receiver states are intentionally distinct:

- `queued`: wake accepted durably; task retrieval/execution has not started.
- `accepted`: task retrieved and placed in Gang's wake inbox; execution has
  not started.
- `running`: exactly one Gang worker or command executor claimed it.
- `blocked`: missing/invalid queue item, unavailable executor, timeout or
  interruption with unknown outcome, or a real capability/decision blocker.
- `failed`: invalid task document or executor reported/returned failure.
- `completed`: independently verified completion. Executor success without
  `verification_status: "verified"` and separate verification evidence stays
  `running` at 99% with `executor_status: "succeeded"` and
  `verification_status: "pending"`.

Muse `reportWork` mapping:

| Receiver | Muse |
|---|---|
| queued | queued |
| accepted | queued, with detail saying accepted/not started |
| running | working |
| blocked | blocked |
| failed | failed |
| completed | done |

Generate exact arguments with:

```bash
python3 -m gang_wake.receiver report-payload <task_id> --target pr1
python3 -m gang_wake.receiver report-payload <task_id> --target live
```

Use `--target live` until the authoritative-task reporting schema is actually
deployed to the Muse Space. `--target pr1` is the historical name for the
current repo schema and includes taskId, executorStatus, verificationStatus,
verificationEvidence and dispatchStatus. The worker must inspect
`artifact.list_actions` for `reportwork` before mirroring, because live and
repo schemas may differ.

## Task document contract

The wake payload intentionally contains no instructions. The referenced task
must exist at `gang-queue/<task_id>.json` in the allowlisted repository, or in
the configured local file queue.

```json
{
  "task_id": "example-task",
  "title": "Example task",
  "instructions": "Full instructions for Gang.",
  "context": {"relevant": "context"},
  "constraints": {"idempotent": false, "timeoutSeconds": 3600, "verification": "fresh read"},
  "node_id": 123,
  "work_key": "wake:example-task",
  "external_key": "wake:example-task",
  "reporting_identity": "gang",
  "priority": "high",
  "tags": ["wake"],
  "idempotent": false,
  "timeout_seconds": 3600,
  "metadata": {"source": "gang-wake", "dispatch_status": "pending"}
}
```

Required: `task_id`, `title`, `instructions`.
Optional: `context`, `constraints`, `node_id`, `work_key`, `external_key`
(must match `work_key`), `reporting_identity`, `priority`, `tags`,
`idempotent`, `timeout_seconds`, `metadata`. Muse `getWorkItemByKey`
response envelopes (`{found, work, taskDocument}`) are also accepted.

Set `idempotent: true` only when repeating the whole task after a timeout or
interruption cannot duplicate harmful side effects. Non-idempotent interrupted
work becomes `blocked` for reconciliation instead of being retried blindly.

### Muse authoritative task contract

Repo Muse now provides the retrieval/producer contract this receiver needs:

- `queueGangTask` creates the authoritative queued record with full
  instructions, structured context/constraints, taskId, workKey/externalKey
  and reporting identity. It returns the exact queue document, GitHub
  dispatch payload, receiver wake payload and idempotency key, with
  `dispatchStatus: "pending"` because the Space action does not send GitHub
  dispatch itself.
- `getWorkItemByKey({workKey|externalKey|taskId})` returns the full work item
  and receiver task document.
- `reportGangTaskDispatch` records pending/sent/failed dispatch without
  claiming Gang accepted or executed anything.
- `reportWork` preserves the authoritative fields and accepts executor and
  verification state separately. `done` requires verified status plus
  verification evidence; otherwise it records working/99%/pending.

The receiver still retrieves `gang-queue/<task_id>.json` by default because
GitHub Actions cannot call the private Space action as a public webhook. The
queue document must be generated from the authoritative Muse record, not
reconstructed from the wake ID.

## Security

- Bearer token required for `POST /v1/wake` and `GET /v1/tasks/<id>`.
- Token comparison uses SHA-256 digests and `hmac.compare_digest`.
- Optional previous token supports rotation.
- Repository allowlist defaults to `gemquota/muse`.
- Exact JSON field set, event allowlist, task/run ID validation, 16 KiB body
  cap, JSON content-type requirement, and per-client rate limiting.
- `Idempotency-Key` must equal `muse:<repository>:<task_id>`, matching PR #1.
  Reusing a key with a different payload returns `409`.
- Plain HTTP on a non-loopback interface is refused. Use direct TLS or bind
  loopback behind an HTTPS reverse proxy/tunnel.
- Logs contain method/path/client only, never headers or bodies.
- SQLite and report files are created with owner-only permissions where the
  filesystem supports it.
- Executor commands are argv arrays executed without a shell.

## Local verification

```bash
cd gang-wake-receiver
python3 -m unittest discover -s tests -v
```

Tests cover authentication, malformed payloads, repository/event/key
validation, deduplication and key conflicts, file/GitHub task retrieval,
missing/transient task retrieval, inbox claim/progress, executor success
pending verification, verified completion, command executor
progress/blocked/failed/unverified success/timeout, interrupted lease
recovery, concurrent claims, report outbox retry, webhook reporting, HTTP,
HTTPS with a generated test certificate, refusal of public plain HTTP, and a
local producer-payload → receiver → claim → progress → verified-completion
integration contract. No network/secrets/live Space are used.

## Deployment — requires Dayne approval

Do not deploy or expose this receiver, create the hook, or set real secrets
without explicit approval. The steps below are the deployment contract once
approved.

### 1. Choose the public HTTPS route

The VM has no documented public ingress. Pick one host-level route:

- a domain + reverse proxy/tunnel that forwards HTTPS to
  `127.0.0.1:8765` on the Gang VM;
- a Meta-provided authenticated webhook/wake endpoint, if one becomes
  available;
- direct TLS on a publicly reachable host that also has access to Gang's
  inbox/state.

The resulting GitHub secret is:

```text
GANG_WAKE_URL=https://<approved-host>/v1/wake
```

No real endpoint URL exists yet. Do not put a guessed URL in GitHub secrets.

The proxy must preserve `Authorization`, `Idempotency-Key`, and
`Content-Type`, enforce a small request-body limit, and avoid logging the
Authorization header. Example Caddy configuration is in
`deploy/Caddyfile.example`.

### 2. Create secrets

Generate a token locally; do not paste it into chat:

```bash
openssl rand -base64 48
```

Store the same value as:

- GitHub Actions secret `GANG_WAKE_TOKEN` in `gemquota/muse`;
- receiver `GANG_WAKE_TOKEN` in an owner-only environment/credential file.

Optional:

- `GANG_WAKE_PREVIOUS_TOKEN` during rotation;
- `GITHUB_TOKEN` with read-only Contents access if the queue repository is
  private (not needed for the currently public repo);
- `GANG_REPORT_TOKEN` if a reporting webhook bridge is deployed.

See `deploy/env.example`. Never commit a filled env file.

### 3. Run the receiver

Manual foreground run:

```bash
cd /path/to/muse/gang-wake-receiver
set -a
. /home/hatch/.config/gang-wake-receiver/env
set +a
python3 -m gang_wake.receiver serve \
  --host 127.0.0.1 \
  --port 8765 \
  --task-source github \
  --executor inbox
```

For direct TLS instead of a proxy:

```bash
python3 -m gang_wake.receiver serve \
  --host 0.0.0.0 \
  --port 8443 \
  --tls-cert /path/to/fullchain.pem \
  --tls-key /path/to/privkey.pem \
  --task-source github \
  --executor inbox
```

A systemd template is in `deploy/gang-wake-receiver.service`. It is not
installed. Before installing, verify the service user, home/state paths,
credential file permissions, and whether the unit survives VM replacement.
Persistent program/state must live in an approved durable install path; a unit
copied only into ephemeral system paths is not sufficient recovery proof.

### 4. Create the Gang wake hook

After approval, create a Muse hook using:

- script: `hooks/gang-wake-inbox.sh`
- prompt: `hooks/prompt.md`
- poll interval: 5 seconds
- delivery: main chat

Dry-run it before enabling. The script only wakes when an inbox JSON file
exists; it does not consume the file. The worker claims through the receiver
CLI, which atomically transitions `accepted -> running` and removes the inbox
file. Duplicate hook wakes therefore cannot create duplicate execution.

### 5. Configure GitHub

In `gemquota/muse`, set Actions secrets:

```text
GANG_WAKE_URL=https://<approved-host>/v1/wake
GANG_WAKE_TOKEN=<same token as receiver>
```

Then either:

- dispatch `repository_dispatch` with
  `event_type: "muse_work_queued"` and
  `client_payload: {"task_id":"<task_id>"}`; or
- commit `gang-queue/<task_id>.json` to `main`.

The task document must exist before or with the wake. A wake for a missing
document becomes `blocked`, with evidence, rather than being executed from the
ID alone.

### 6. End-to-end acceptance test

1. Commit a harmless idempotent task document.
2. Dispatch the wake event.
3. Verify GitHub workflow success means only HTTP acceptance.
4. Verify receiver state transitions `queued -> accepted -> running ->
   completed` in order.
5. Verify Muse `reportWork` mirrors each meaningful transition.
6. Replay the same event and verify `duplicate: true` and no second claim.
7. Send a wrong-token request and verify `401` with no task created.
8. Interrupt a non-idempotent running task and verify it becomes `blocked`,
   not silently retried.

## Operations and recovery

Inspect state:

```bash
python3 -m gang_wake.receiver status
python3 -m gang_wake.receiver status <task_id>
curl -H "Authorization: Bearer $GANG_WAKE_TOKEN" \
  https://<approved-host>/v1/tasks/<task_id>
```

Claim/report manually:

```bash
python3 -m gang_wake.receiver claim-next --worker-id gang:manual
python3 -m gang_wake.receiver report <task_id> \
  --state running --detail "Working" --progress 50 --evidence "checkpoint"
python3 -m gang_wake.receiver report <task_id> \
  --state completed --detail "Done" --evidence "executor result" \
  --executor-status succeeded --verification-status verified \
  --verification-evidence "fresh independent check proving the outcome"
```

Recover expired leases:

```bash
python3 -m gang_wake.receiver recover
```

Explicitly requeue a blocked/failed task after reconciling side effects:

```bash
python3 -m gang_wake.receiver requeue <task_id> --reason "operator verified safe to retry"
```

Report delivery is an outbox. A transition is preserved locally even if the
reporting webhook is down; `pending_reports` shows undelivered reports and the
worker retries with bounded exponential backoff. Local completion with a
pending Muse mirror must be reported as exactly that, not as fully mirrored.

Back up `state/receiver.sqlite3`, `state/reports.jsonl`, and any unclaimed
`state/inbox/*.json` together. Restoring only the inbox without SQLite can
replay work; restoring only SQLite without the inbox can strand `accepted`
tasks until recovery/requeue rewrites the wake file.

## Main-chat and Space-edit capability

Verified from current tool contracts and live Space inspection:

- Gang can edit Muse Spaces through `artifact.edit`; the Muse Space is
  `editable: true`, and its actions can be invoked through
  `artifact.invoke_action`. Agent-mode `ctx.agent.spawnTask` tasks also carry
  full Space-editing privileges.
- Gang can send a private task to the main-chat agent with
  `chat.send_message`; that agent replies/works in the main chat. That is not
  the same as publishing an instruction as a user-visible user message.
- No documented tool posts an arbitrary exact instruction into the main chat
  as Dayne. PR #1 correctly treats that as blocked unless a real supported
  posting capability appears.
- Usable fallback: send the main-chat agent a private task to execute/report
  there, or return the exact instruction as copyable text and report
  `blocked` for user-message publication. Never claim the private task was a
  user-visible main-chat post.

## Remaining host-level configuration

- Approved public HTTPS hostname/route to the receiver.
- Real `GANG_WAKE_URL` and `GANG_WAKE_TOKEN` secrets.
- Receiver process supervision that survives VM replacement.
- Hook creation/enablement after dry-run.
- Live Muse Space deployment of the authoritative-task schema/actions and
  verification that `linkChatDirect` survives the repo pull/merge.
- An authorized producer that publishes `gang-queue/*.json` or sends GitHub
  `repository_dispatch`, then reports dispatch state honestly.
- A documented Meta push wake API if local inbox-file detection is not
  acceptable.
