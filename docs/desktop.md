# Desktop board

[Tasker](../README.md) · [Install](pi-installation.md)

![Tasker board with a payment workflow and dependency arrows](assets/tasker-board.png)

The **Board** maps colors to your configured workflow. A solid violet arrow points from a blocking task to the task waiting for it. A dashed teal arrow marks a satisfied dependency. Hover or focus a card to trace its connections. Select an ID under **Blocks** or **Blocked by** to jump to the other card. **Dependencies** toggles the lines. **Show empty columns** reveals unused optional states. Open a card to change its state or check its acceptance criteria.

Avatars are drawn locally from project user IDs. The board updates from the same files as the CLI. Use **Changesets** to review earlier plans, stories, facts and decisions.

The Web UI is opt-in and scoped to the canonical projects root, so it can provide a project picker without changing project files or adding an index:

```sh
tasker ui start --open
tasker ui status -o json
tasker ui restart
tasker ui stop
```

`start` binds only `127.0.0.1` on a random OS-assigned port and always reports the URL. It is idempotent when the same verified root instance is already running. `status` and `stop` verify both the instance lock and a nonce-protected loopback handshake rather than trusting a PID file. A verified child from an older Tasker version remains visible to `status` with a warning and can be stopped or replaced by `start`/`restart` through its authenticated endpoint; Tasker never kills the recorded PID. `--open` is optional; browser-launch failure is reported as a warning while the server remains available.

The child serves only embedded offline assets and an allowlisted same-origin API. It makes no outbound requests, maintains no authoritative cache or index, and rescans filesystem records on every read. HTTP ingress uses fixed workers and a bounded queue, strict request-line/header/body limits, and socket deadlines. Change streams have their own fixed cap, so they cannot consume ordinary API or lifecycle capacity. Assets and API responses use `no-store`, preventing stale UI/API pairs if an OS-assigned port is later reused.

Native recursive filesystem notifications are debounced invalidation hints only; late-created projects and referenced files are covered, and every project hint uses its configured prefix. UI quick edits require an existing Tasker actor and exact `if_revision`; task content/state/assignment/acceptance/context and existing managed, non-archived research are editable. Successful quick edits preserve unrelated dirty forms and show a stale-data notice instead of forcing a refresh. Referenced resources, decisions, workflow, dependencies, relations, history, and `PROJECT.md` remain read-only. Normal Tasker commands neither auto-start nor require the UI.
