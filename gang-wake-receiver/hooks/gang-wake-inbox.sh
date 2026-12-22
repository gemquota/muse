#!/usr/bin/env bash
set -euo pipefail
source "$HATCH_HOOK_RUNTIME"

# Local inbox detector only. This does not poll Muse's work queue and does not
# consume files; the Gang worker claims through the receiver CLI so duplicate
# wakes cannot create duplicate execution.
INBOX_DIR="${GANG_WAKE_INBOX_DIR:-$HOME/workspace/gang-wake-receiver/state/inbox}"

if [[ ! -d "$INBOX_DIR" ]]; then
  silent "gang wake inbox does not exist yet" '{}'
fi

mapfile -t files < <(find "$INBOX_DIR" -maxdepth 1 -type f -name '*.json' -printf '%f\n' | sort)
if [[ ${#files[@]} -eq 0 ]]; then
  silent "gang wake inbox empty" '{}'
fi

task_ids_json="$(printf '%s\n' "${files[@]}" | sed 's/\.json$//' | jq -R . | jq -sc .)"
payload="$(jq -cn --argjson task_ids "$task_ids_json" '{task_ids:$task_ids}')"
wake "Gang wake inbox has accepted task(s)" "$payload"
