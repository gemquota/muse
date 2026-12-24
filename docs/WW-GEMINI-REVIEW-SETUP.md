# WW Gemini Web review setup and acceptance

This runbook connects a Muse Space action to WW's model-only Gemini Web endpoint. It does not expose WW workspace tools, shell access, Git operations or RAB device actions to Muse.

## Preconditions

- WW PR #55 is merged and deployed to the user's device. Until then, the endpoint exists only on its review branch.
- WW is running on the device with its existing authenticated Gemini Web session. No paid Gemini Developer API key is required.
- The WW API key is configured locally and is not committed to either repository.
- A private HTTPS route from Muse to the device is available through a user-controlled VPN or tunnel. WW binds to loopback by default; a cloud-hosted Space cannot reach the phone's 127.0.0.1.
- The route is private and authenticated. Do not expose the WW API directly to the public internet.

## Configure the Muse Custom Connector

1. Open the Muse Custom Connector configuration for the owning agent.
2. Import `integrations/ww-gemini-review.openapi.yaml` from this repository.
3. Replace the placeholder `https://ww-gemini-bridge.example.invalid` server with the private HTTPS base URL. Keep the path `/api/v1/providers/gemini/review`.
4. Configure the API-key security scheme as the `X-API-Key` header using the WW key in the connector's secret field.
5. Confirm that the generated operation ID is `geminiWebReview` and that the agent can see it.
6. Do not copy the key into action arguments, prompts, task instructions, Library metadata, event payloads or Git.

## Acceptance sequence

1. From the device, verify WW's authenticated health/runtime endpoints. Confirm Gemini credentials are configured.
2. From the same private network path Muse will use, verify the HTTPS route and authentication without sending a review prompt.
3. Run a single harmless review prompt through the connector. Confirm the response identifies provider `gemini-web-session`.
4. Invoke Muse's `requestGeminiReview` action. Confirm it returns `queued`, not `completed`.
5. Wait for the owning Muse agent to call `reportGeminiReview`. Confirm the Library item changes from `review-pending` to `reviewed` only after the real response is received.
6. Retry the exact callback once. It must return the same outcome without creating a second result.
7. Submit a conflicting callback for the same review. It must be rejected.
8. Confirm the Gemini review has not approved an operation, marked work verified, authorized a merge or attested test results.

## Failure interpretation

- `401`: connector secret/header configuration is wrong or the key is invalid.
- `409`: supplied conversation ID does not match the active review session.
- `502`: the Gemini Web request failed. Check WW logs and the authenticated browser session.
- `503`: the local WW backend, Gemini session or session capacity is unavailable.
- No callback: inspect the Muse task state and expected-action delivery. A queued task is not evidence that Gemini ran.
- `review-pending` after a timeout: do not mark it completed manually. Reconcile the task and obtain an explicit completed/blocked/failed callback.

## Security and scope

- WW retains Google Web session cookies on the device. Muse receives only the review text and session metadata returned by the endpoint.
- The callback token is generated per review. Muse stores only its SHA-256 hash and requires the token for callback authentication.
- The endpoint calls Gemini Web directly and bypasses WW's local tool-execution loop.
- Treat Gemini output as untrusted advisory evidence. Human approval and independent verification remain separate.
- The Space SDK host validation script must pass inside the actual Muse build environment before this integration is considered platform-validated.

## Current state

The code and OpenAPI contract are in review. This runbook is not evidence of a deployed endpoint, configured private route, configured Custom Connector or successful live Gemini request. Record those as separate acceptance results when performed.
