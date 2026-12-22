"""Local producer -> receiver contract test.

The producer fixture mirrors Muse queueGangTask/getWorkItemByKey output.
No network, GitHub dispatch, secrets, hook, or live Space is involved.
"""

import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from gang_wake.receiver import (  # noqa: E402
    FileTaskSource,
    InboxExecutor,
    ReceiverConfig,
    ReceiverService,
    Store,
    TaskDocument,
    ValidationError,
    muse_report_payload,
)


class FakeReporter:
    def __init__(self):
        self.payloads = []

    def report(self, payload):
        self.payloads.append(dict(payload))


def producer_output():
    task_id = "gang-integration-1"
    task_document = {
        "task_id": task_id,
        "title": "Harmless integration task",
        "instructions": "Edit the test artifact, then independently verify the result.",
        "context": {"space_slug": "test-space", "why": "local contract test"},
        "constraints": {
            "idempotent": True,
            "timeoutSeconds": 600,
            "verification": "fresh artifact read",
        },
        "node_id": 123,
        "work_key": f"wake:{task_id}",
        "external_key": f"wake:{task_id}",
        "reporting_identity": "gang",
        "priority": "normal",
        "tags": ["gang-wake", "integration"],
        "idempotent": True,
        "timeout_seconds": 600,
        "metadata": {
            "source": "gang-wake",
            "dispatch_status": "pending",
            "executor_status": "not_started",
            "verification_status": "unverified",
        },
    }
    return {
        "dispatchStatus": "pending",
        "taskDocument": task_document,
        "queuePath": f"gang-queue/{task_id}.json",
        "idempotencyKey": f"muse:gemquota/muse:{task_id}",
        "githubDispatch": {
            "event_type": "muse_work_queued",
            "client_payload": {"task_id": task_id},
        },
        "wakePayload": {
            "type": "muse.task.queued",
            "task_id": task_id,
            "source": "github",
            "repository": "gemquota/muse",
            "event": "repository_dispatch",
            "run_id": "<github-run-id>",
        },
    }


class IntegrationContractTests(unittest.TestCase):
    def test_producer_payload_receiver_claim_progress_verified_completion(self):
        producer = producer_output()
        task_id = producer["taskDocument"]["task_id"]

        # getWorkItemByKey envelope is accepted as an authoritative document.
        envelope_doc = TaskDocument.from_json(
            {"found": True, "taskDocument": producer["taskDocument"]}, task_id
        )
        self.assertEqual(envelope_doc.external_key, f"wake:{task_id}")
        self.assertEqual(envelope_doc.reporting_identity, "gang")
        self.assertTrue(envelope_doc.idempotent)
        self.assertEqual(envelope_doc.timeout_seconds, 600)

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            queue = root / "gang-queue"
            queue.mkdir()
            (queue / f"{task_id}.json").write_text(
                json.dumps(producer["taskDocument"]), encoding="utf-8"
            )
            store = Store(root / "receiver.sqlite3")
            reporter = FakeReporter()
            service = ReceiverService(
                ReceiverConfig(
                    db_path=root / "receiver.sqlite3",
                    tokens=("test-token-that-is-long-enough-1234567890",),
                ),
                store,
                FileTaskSource(queue),
                InboxExecutor(root / "inbox"),
                reporter,
            )
            try:
                wake = {**producer["wakePayload"], "run_id": "987654"}
                task, duplicate = service.accept(wake, producer["idempotencyKey"])
                self.assertFalse(duplicate)
                self.assertEqual(task["state"], "queued")

                duplicate_task, duplicate = service.accept(
                    wake, producer["idempotencyKey"]
                )
                self.assertTrue(duplicate)
                self.assertEqual(duplicate_task["state"], "queued")
                self.assertEqual(len(store.list_tasks()), 1)

                accepted = service.process_next()
                self.assertEqual(accepted["state"], "accepted")
                self.assertEqual(accepted["executor_status"], "not_started")
                self.assertEqual(accepted["task"]["constraints"]["verification"], "fresh artifact read")

                claimed = service.claim_next("gang:integration-test")
                self.assertEqual(claimed["state"], "running")
                self.assertEqual(
                    claimed["task"]["instructions"],
                    producer["taskDocument"]["instructions"],
                )

                progress = service.report_from_worker(
                    task_id, "running", "Editing test artifact", "started", 50
                )
                progress_payload = muse_report_payload(progress, "pr1")
                self.assertEqual(progress_payload["status"], "working")
                self.assertEqual(progress_payload["taskId"], task_id)
                self.assertEqual(progress_payload["workKey"], f"wake:{task_id}")
                self.assertEqual(progress_payload["executorStatus"], "running")
                self.assertEqual(progress_payload["verificationStatus"], "pending")

                executor_done = service.report_from_worker(
                    task_id,
                    "completed",
                    "Executor returned success",
                    "edit call returned ok",
                    100,
                )
                self.assertEqual(executor_done["state"], "running")
                self.assertEqual(executor_done["progress"], 99)
                self.assertEqual(executor_done["executor_status"], "succeeded")
                self.assertEqual(executor_done["verification_status"], "pending")
                pending_payload = muse_report_payload(executor_done, "pr1")
                self.assertEqual(pending_payload["status"], "working")
                self.assertEqual(pending_payload["progress"], 99)

                completed = service.report_from_worker(
                    task_id,
                    "completed",
                    "Verified complete",
                    "edit call returned ok",
                    100,
                    executor_status="succeeded",
                    verification_status="verified",
                    verification_evidence="fresh artifact read showed the requested change",
                )
                self.assertEqual(completed["state"], "completed")
                self.assertEqual(completed["progress"], 100)
                completed_payload = muse_report_payload(completed, "pr1")
                self.assertEqual(completed_payload["status"], "done")
                self.assertEqual(completed_payload["verificationStatus"], "verified")
                self.assertIn(
                    "fresh artifact read", completed_payload["verificationEvidence"]
                )
                self.assertEqual(
                    [item["state"] for item in reporter.payloads],
                    [
                        "queued",
                        "accepted",
                        "running",
                        "running",
                        "running",
                        "completed",
                    ],
                )
            finally:
                store.close()

    def test_authoritative_identity_mismatch_rejected(self):
        producer = producer_output()
        doc = {**producer["taskDocument"], "external_key": "wake:different"}
        with self.assertRaises(ValidationError):
            TaskDocument.from_json(doc, doc["task_id"])


if __name__ == "__main__":
    unittest.main()
