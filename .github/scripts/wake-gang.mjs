#!/usr/bin/env node
/**
 * Wake Gang after a Muse work-queue GitHub event.
 *
 * Required GitHub Actions secrets:
 *   GANG_WAKE_URL   HTTPS endpoint exposed by Gang's runtime
 *   GANG_WAKE_TOKEN Bearer credential accepted by that endpoint
 *
 * The task body stays in Muse/GitHub. This signal contains only its stable ID,
 * so repository events do not spray private instructions into action logs.
 */
import { readFile } from "node:fs/promises";

const required = (name) => {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
};

const wakeUrl = new URL(required("GANG_WAKE_URL"));
if (wakeUrl.protocol !== "https:") {
  throw new Error("GANG_WAKE_URL must use HTTPS");
}
const token = required("GANG_WAKE_TOKEN");
const eventName = required("GITHUB_EVENT_NAME");
const repository = required("GITHUB_REPOSITORY");
const delivery = process.env.GITHUB_RUN_ID ?? "unknown-run";
const event = JSON.parse(await readFile(required("GITHUB_EVENT_PATH"), "utf8"));

let taskIds = [];
if (eventName === "repository_dispatch") {
  const id = event.client_payload?.task_id;
  if (typeof id === "string" && id.trim()) taskIds = [id.trim()];
} else if (eventName === "push") {
  const changed = [
    ...(event.commits ?? []).flatMap((commit) => [
      ...(commit.added ?? []),
      ...(commit.modified ?? []),
    ]),
  ];
  taskIds = [...new Set(changed
    .filter((path) => /^gang-queue\/[A-Za-z0-9._-]+\.json$/.test(path))
    .map((path) => path.slice("gang-queue/".length, -".json".length)))];
}

if (taskIds.length === 0) {
  console.log("No valid Gang task ID in this event; nothing to wake.");
  process.exit(0);
}

for (const taskId of taskIds) {
  if (!/^[A-Za-z0-9._:-]{1,200}$/.test(taskId)) {
    throw new Error(`Rejected malformed task ID: ${taskId}`);
  }

  const body = {
    type: "muse.task.queued",
    task_id: taskId,
    source: "github",
    repository,
    event: eventName,
    run_id: delivery,
  };

  let response;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      response = await fetch(wakeUrl, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          "idempotency-key": `muse:${repository}:${taskId}`,
          "x-muse-event": eventName,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
      if (response.ok || (response.status >= 400 && response.status < 500 && response.status !== 429)) break;
      if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
    } catch (error) {
      if (attempt === 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
    }
  }

  if (!response?.ok) {
    const detail = response ? (await response.text()).slice(0, 500) : "No response";
    throw new Error(`Gang wake failed for ${taskId}: HTTP ${response?.status ?? "network error"} ${detail}`);
  }
  console.log(`Wake accepted for task ${taskId} (HTTP ${response.status}). Acceptance is not task completion.`);
}
