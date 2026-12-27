# Pass 31 outcome: WW full-capability integration

**Decision: BLOCKED.** MWA now discovers WW's actual remote tool boundary and exposes the permitted read-only tools. Full privileged/device capability integration is deliberately not exposed because WW has no HTTP approval endpoint.

## Delivered
- WW `GET /api/v1/runtime` now advertises `remote_tool_execution_enabled`, explicit `remote_tools`, and `privileged_operations` approval boundary.
- MWA WW workspace exposes `read_file` and `list_dir` via `POST /tools/execute`, only when WW's `WW_REMOTE_TOOLS_ENABLED=1`.
- Privileged tools (write, patch, Git mutation, shell, network, RAB device/UI) remain excluded from remote execution and require WW's device-local terminal approval.
- Documented the shared chat SSE limitation: it is not a route around local approval.
- WW README documents the exact remote capability contract.

## Commits
- WW runtime capability discovery: `d91d47b4daaab3e8ec474dfeed251dd92282be7e`
- WW tests: `b9e25ff739d36a95a0922416fed17f03b1a3f221`
- WW README: `21309ebbb9e340f55573e936703b929537514498`
- MWA WW panel: `fab70e16167feebff49a471d0200bd480d09466b`; runtime feature-gated tool control: `a80a5db98351d49b3a0bf86aa18a4b3789d04c36`
- MWA integration contract: `22e2dbdf36ce934ab0589efc0ed4814fe774d28b`

## Limits
No physical Moto g57/Termux browser round trip was performed. Remote read-only tool execution requires explicit WW configuration. No remote approval flow, shell/write bridge, RAB action bridge or device verification was added. Full capability acceptance therefore remains blocked.

## Exit
BLOCKED pending physical-device integration and a separately authorized, audited approval relay for any privileged capability.

## Integrated CI evidence

Final MWA revision `a80a5db98351d49b3a0bf86aa18a4b3789d04c36` passed [GitHub Actions run 52092649416](https://github.com/gemquota/mwa/actions/runs/52092649416): dependency installation, 25 unit tests across five files, TypeScript typecheck and Vite production build.

WW runtime change `d91d47b4daaab3e8ec474dfeed251dd92282be7e` and test revision `b9e25ff739d36a95a0922416fed17f03b1a3f221` passed [WW Core CI run 52092235270](https://github.com/gemquota/ww/actions/runs/52092235270), including Python unit/shared-runtime integration tests, local API/workspace/process acceptance, cookie extraction and transport contract. [WW Core Code Quality run 52092235292](https://github.com/gemquota/ww/actions/runs/52092235292) also passed lint and compile checks.

These results validate source-level/client behavior and WW's CI acceptance environment. They do not substitute for a live Moto g57/Termux MWA-to-WW session, live Gemini account round trip, authenticated Central runtime, deployed event service or cross-host verification.
