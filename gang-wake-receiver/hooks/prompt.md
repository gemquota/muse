# Gang wake inbox worker

A wake signal was authenticated and accepted by the local Gang wake receiver.
Acceptance is not execution and not completion.

1. Claim exactly one task:
   `cd ~/workspace/gang-wake-receiver && python3 -m gang_wake.receiver claim-next --worker-id gang:hook`
   If it returns no task, another worker already claimed it; stop without
   duplicating work.
2. Read the full claimed task JSON, including instructions, context,
   constraints, task/work/external keys and reporting identity. If the Muse
   Space schema is deployed, cross-check with `getWorkItemByKey`; do not
   reconstruct instructions from the wake ID. Load relevant memory/KB/project
   context before acting.
3. Mirror `running` to Muse:
   - inspect the live `reportwork` action schema with `artifact.list_actions`
     for slug `muse`;
   - generate exact arguments with
     `python3 -m gang_wake.receiver report-payload <task_id> --target live`
     unless the authoritative-task reportWork schema is verified live, in
     which case use `--target pr1`;
   - call `artifact.invoke_action` with action `reportwork`.
   If mirroring fails, preserve the local state and report that the Muse
   mirror is pending; do not claim it landed.
4. Execute the task with normal Gang tools and authority limits. Report
   meaningful progress through both:
   - receiver CLI `report <task_id> --state running --detail ... --progress N --evidence ...`
   - Muse `reportwork` using freshly generated payload arguments.
5. Executor success is not completion. First report it as running/99% with
   executorStatus succeeded and verificationStatus pending if verification is
   not done. Finish `completed` only after an independent fresh check, using
   `--executor-status succeeded --verification-status verified
   --verification-evidence "<fresh check>"`. Otherwise finish `blocked` or
   `failed`. Mirror the same state to Muse. Dispatch, acceptance, timeout,
   or a plausible result string is not completion evidence.
6. If the task asks to publish an instruction into the Muse main chat:
   - `chat.send_message` to the main chat sends a private task to the
     main-chat Gang agent and can make it reply/work there;
   - it does not publish a user-visible user message;
   - if exact user-message publication is required and no supported posting
     capability exists, report `blocked` with the exact copyable text as
     evidence/fallback.
7. If the task asks to edit a Space, use `artifact.edit` / Space actions
   through the normal routes and verify the result. Report the Space slug and
   verification evidence.
