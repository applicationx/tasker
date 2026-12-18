# Agent integrations

[Tasker](../README.md) · [Install](pi-installation.md)

## Set up an agent to run your planning (copy-paste prompt)

Paste this into Claude Code or Codex from inside the repository, or from any folder for a home-board project. Edit the three lines at the top first. The agent installs what is missing, wires up the skill and MCP server, and creates a project where tasks replace Jira issues, and `PROJECT.md`, resources, and decisions replace Confluence pages.

```text
Set up Tasker as the planning and tracking system for this work, replacing Jira and Confluence.

Project name: <My App>
Prefix: <APP>            (2-10 uppercase letters/digits)
Board: <repo | home>     (repo = .tasker committed with this repository; home = ~/tasker, outside any repo)

Steps:
1. Check `tasker --version`. If missing, follow the GitHub build in docs/pi-installation.md. Stop after the CLI build.
2. Install the version-matched skill for yourself: `tasker skill install --agent claude`
   (Codex: `--agent codex`). Add `--repo` when the board is repo, so the skill is committed with the code.
   Then read it with `tasker skill show`.
3. Register the MCP server unless it is already listed:
   Claude Code: `claude mcp add tasker -- tasker mcp`
   Codex: add `[mcp_servers.tasker]` with `command = "tasker"`, `args = ["mcp"]` to ~/.codex/config.toml.
   Claude Code only: also install the live board panel with
   `claude plugin install tasker-panel --marketplace applicationx/tasker`.
4. Create the board and project:
   repo: `tasker init --name "<My App>" --prefix <APP>`
   home: `tasker --root ~/tasker create project "<My App>" --prefix <APP>`
   Confirm with `tasker list -o json` and `tasker config show -o json`.
5. Map Jira concepts onto task types. Keep the defaults (task, story, bug, question, test_case) and add
   `tasker type add epic -p <APP> --label Epic --description "Large body of work split into stories"`.
   In the project's tasker.yaml, restrict `subtask_of` with `source_types: [story, task, bug, test_case]`
   and `target_types: [epic, story]`, then run `tasker validate -p <APP> -o json`.
   Use `--parent` for hierarchy, `--blocked-by`/`--blocks` for blockers, and `question` tasks that block
   the work needing the answer.
6. Replace Confluence: fill PROJECT.md (purpose, goals, non-goals, constraints, architecture, direction,
   open questions) from what you can learn from this repository and from me, using
   `tasker project brief set -p <APP> --file <draft.md>`. Register existing docs as referenced resources
   (`tasker create resource "<title>" -p <APP> --kind design --path docs/<file>.md`) and record
   architecture choices as decisions (`tasker create decision "<title>" -p <APP> --file <adr.md>`).
7. Add a short "Planning with Tasker" section to AGENTS.md (and CLAUDE.md if present) that says:
   work is tracked in Tasker project <APP>; start with `tasker next --as <agent> -p <APP>` or
   `tasker claim`; read `tasker brief <ID> -o markdown` before coding; record progress and decisions
   with `tasker context add`; tick `tasker acceptance check`; finish with `tasker transition <ID> done`;
   create follow-ups instead of leaving TODOs; never use Jira or Confluence for this project.
8. Ask me for the first epic or the current backlog, then create epics, stories with acceptance
   criteria, and blockers. Finish by showing `tasker list tasks -p <APP>` and `tasker validate -p <APP>`.

Do not invent requirements; put unknowns in PROJECT.md "Open questions" or as question tasks.
```

After setup, a short message such as "pick up the next APP task" is enough, because the skill and the `AGENTS.md` section carry the workflow.

## MCP server

`tasker mcp` serves Tasker to Model Context Protocol clients over stdio. The client launches it and it exits when the client closes stdin. It opens no socket and keeps no state; every tool call runs the normal CLI code path, resolving the root afresh, so a `.tasker` board in the client's working directory is the default.

Claude Code:

```sh
claude mcp add tasker -- tasker mcp
# Pin a root instead of using workspace discovery:
claude mcp add tasker -- tasker mcp --root ~/work/app/.tasker
```

Codex (`~/.codex/config.toml`):

```toml
[mcp_servers.tasker]
command = "tasker"
args = ["mcp"]
```

Cursor (`.cursor/mcp.json` in the repository; `${workspaceFolder}` pins the repository board even if Cursor starts the server elsewhere):

```json
{ "mcpServers": { "tasker": { "command": "tasker", "args": ["mcp", "--root", "${workspaceFolder}/.tasker"] } } }
```

Tools cover the agent loop: `tasker_list_boards`, `tasker_list_tasks`, `tasker_get_task`, `tasker_status`, `tasker_next`, `tasker_claim`, `tasker_create_task` (with `type`, `blocked_by`, `blocks`, `parent`), `tasker_update_task`, `tasker_transition`, `tasker_acceptance`, `tasker_context_add`, `tasker_dependency`, `tasker_relation`, `tasker_task_types`, `tasker_search`, `tasker_brief`, `tasker_validate`, `tasker_changelog`, and `tasker_init`. Every tool accepts an optional `root` that selects a board for that call only. `tasker_cli` runs any other command from an argument array. Failures come back with `isError: true` and the same structured error JSON as the CLI. Stdin belongs to the protocol, so commands that would read stdin fail; use `--file` or `--content` through `tasker_cli` instead.

## Agent skill

The binary embeds a `tasker` skill (`skills/tasker/SKILL.md`) that teaches agents the current CLI, board locations, blocking, and task types. Install it for the agent you use; it always matches the installed Tasker version:

```sh
tasker skill show                         # print it
tasker skill install --agent claude       # ~/.claude/skills/tasker/SKILL.md
tasker skill install --agent codex        # ~/.agents/skills/tasker/SKILL.md
tasker skill install --agent cursor       # ~/.cursor/skills/tasker/SKILL.md
tasker skill install --agent pi           # portable setup skill only, ~/.pi/agent/skills/tasker/
tasker skill install --agent claude --repo   # .claude/skills/tasker/SKILL.md in this repository
```

With `--repo` the skill goes under the Git top level (`.claude/skills`, `.agents/skills`, or `.cursor/skills`) so it is committed with the code. An existing different file is kept unless you pass `--force`. Agents can use the CLI with the skill, the MCP server, or both.

## Live board in Claude Code

`claude-plugins/tasker-panel` is a Claude Code mod that keeps a Tasker panel beside the chat while an agent works. It shows:

- the task the agent is on: header, type, state, assignee, an acceptance-criteria progress bar with each criterion ticked or open, `blocked_by` blockers with their states, what it `blocks`, and the latest four context entries;
- the project board grouped by workflow state, in workflow order with terminal states last. Dependency-blocked tasks are marked ⛔. Click a task to follow it; **follow agent** goes back to automatic focus;
- a status-line summary such as `DEMO-1 In Progress · AC 1/2 · blocked by 1`, which is also the fallback in a plain terminal session where no pane is docked.

Install it from this repository's marketplace. At a Claude Code terminal prompt:

```text
/plugin install tasker-panel --marketplace applicationx/tasker
```

From a shell:

```sh
claude plugin install tasker-panel --marketplace applicationx/tasker
```

In the desktop app, click **+** next to the prompt box, then **Plugins** → **Add marketplace** with `applicationx/tasker`, then **Add plugin**. To run it straight from a checkout, start Claude Code with `claude --plugin-dir claude-plugins/tasker-panel`, or list that folder in `CLAUDE_CODE_PLUGIN_DIRS`.

The panel opens by itself in the desktop app and in VS Code when the session's folder resolves a Tasker board. In a terminal session it only updates the status line until you run `/tasker-panel`.

```text
/tasker-panel                    open the panel
/tasker-panel APP-12             follow a task (or APP to follow a project)
/tasker-panel auto               follow the agent again
/tasker-panel --root ~/tasker    read a board the session's folder does not discover
/tasker-panel --bin /path/to/tasker   use a tasker other than the one on PATH
```

Agents can also call the `mcp__tasker-panel__focus` tool, with optional `task`, `project`, `root`, and `bin` fields, to open the panel on the task they just claimed.

How it picks what to show: a pinned task or project comes first. Next comes the latest `tasker claim`, `transition`, `acceptance`, `context`, `brief`, `status`, or `get task` the agent ran, through Bash, PowerShell, or a `mcp__tasker__*` tool. After that it uses the task in the workflow's `claim_state` assigned to `TASKER_ACTOR`, then any task in `claim_state`. The project is the pinned or last-used prefix, then `TASKER_PROJECT`, then the first project in the effective root.

The mod keeps Tasker's invariants. It only runs the one-shot CLI (`tasker list projects`, `get project`, `list tasks`, `get task`, and `status`, all with `-o json`) from the session's working directory. It does this after each tasker tool call and whenever a file in the project's `tasks/` folder changes. It checks for changes by listing that folder every two seconds, so manual edits and Git checkouts show up too. It starts no process that outlives a command, opens no socket, and keeps no index. What it remembers is only the current drawing and the pin, held by Claude Code for the session.

Other ways to see progress, and why the panel is the default:

| Option | Live | Cost | Notes |
| --- | --- | --- | --- |
| `tasker-panel` mod (recommended) | Yes: refreshes on tool calls and file changes | None to the conversation | Claude Code 2.1.275 or later. It is a pane in the desktop app and VS Code, and the status line in a terminal. |
| Inline visualization from the skill (`show_widget`) | No: a snapshot each time the agent draws it | Tokens on every redraw | Fine for an occasional summary in chat. It goes stale as soon as work moves on. |
| MCP Apps UI resource from `tasker mcp` | Only when a tool returns it | Would need an HTML UI in the binary | Shows inline with one tool result rather than staying beside the chat. Client support varies. |
| `tasker ui start --open` | Yes | A loopback child process you start yourself | The full board in a browser, outside the chat. |
