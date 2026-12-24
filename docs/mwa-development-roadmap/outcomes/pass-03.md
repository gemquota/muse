# Pass 3 outcome: Muse Space to MWA feature parity specification

**Status: PASS — Space-source parity mapping complete; native Muse parity remains explicitly unverified.**  
**Date:** 2026-12-25  
**Source:** `gemquota/muse` at `fcb2813ec46ec180d22ed8ec9006afe00ec2424b`  
**Target:** `gemquota/mwa`, confirmed empty before the Pass 5 shell commits.

## Result

The parity matrix now maps every observed Space surface, its source evidence, the intended MWA implementation class and the current status. The mapping distinguishes browser-native behaviour, shared data/contract behaviour, host-delegated operations, MWA-only extensions and accepted limitations. No native Android parity is claimed because the native application source/runtime was not available.

## Capability groups mapped

- Navigation and home: 16 original Space sections.
- Unified content: seven content kinds (Space, Chat, Idea, Goal, Connector, Library, Feed topic), nested folders, global search, ordering, pinning, archive and tile/drawer customisation.
- Conversation: main chat, side chats, thread history, branching, peer chat, channels, delivery/sync and main-chat handoff.
- Work: hierarchical tasks, stable task/work/external keys, dispatch, executor reporting, evidence, independent verification, priority and cancellation semantics.
- Knowledge/resources: Library, feed topics/items, ideas, goals/milestones and agent-pushed file snapshots.
- Integration: connector catalogue, proposal/approval/lease/execute/verify lifecycle, durable inbox/outbox and inventory sync.
- MWA extensions: agent registry, cross-system orchestration, activity/evidence views, administration and MCP ecosystem management.

## Porting decisions

1. Browser-native UI is implemented in MWA rather than embedded as a Muse-hosted Space.
2. Space domain IDs, schema semantics and lifecycle invariants are compatibility requirements.
3. Muse-host action macros are replaced by typed MWA API clients; the private `@hatch/space-sdk` is not a browser dependency.
4. Android-only and host-only operations are delegated through authenticated adapters.
5. Connector lifecycle source is not treated as proof of provider API adapters.
6. File snapshots are not described as live filesystem access.
7. Executor success is not completion; independent verification remains mandatory.
8. Native-only functions such as Android intents, background execution, notifications, voice/camera integration and OS file/share access remain unverified pending native audit.

## Evidence and limitations

The source baseline was inspected at client entry/shell, section and chat surfaces, files/work UI, shared model and server action/schema/integration modules. The MWA target repository was rechecked and had no commits/tree before initial shell work. The detailed traceability table is in [FEATURE-PARITY-MATRIX.md](../FEATURE-PARITY-MATRIX.md), with port rules in [PORTING-AND-COMPATIBILITY.md](../PORTING-AND-COMPATIBILITY.md).

No automated native app tests or cross-runtime end-to-end tests were possible. Pass 3 is complete as a source-grounded specification, not as proof of implemented feature parity.
