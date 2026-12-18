![Tasker — fast, local, CLI-first, and AI-ready](docs/assets/tasker-header.png)

# Tasker

[![CI](https://github.com/applicationx/tasker/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/applicationx/tasker/actions/workflows/ci.yml)
[![Test coverage](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2Fapplicationx%2Ftasker%2Fcoverage-badge%2Fcoverage.json)](https://github.com/applicationx/tasker/actions/workflows/ci.yml)

Tasker is a small, local-first task manager for coding agents and humans. Normal CLI commands are synchronous, offline, and require no daemon, server, database, account, network request, or prerequisite process. Every project is a self-contained directory whose readable YAML/JSON files work naturally with Git and manual editing. An optional, explicitly launched local Web UI runs as one transient numeric-loopback child and never becomes required by CLI workflows.

## Install with Pi

[Installation, updates and troubleshooting](docs/pi-installation.md) · [Qwen4 evaluation](docs/qwen4-results.md)

Give [Pi](https://pi.dev/) this prompt on a new computer. The public installation compiles Tasker from source with the committed Cargo lockfile. Anyone with access to this repository can use it without an AppX account.

```text
Install Tasker for Pi from https://github.com/applicationx/tasker.
Read the README and skills/pi/tasker/SKILL.md. Use the public source
instructions for this release. Install the CLI, web UI, Pi extension and
both skills. Use the native extension with the CLI. Leave MCP unchanged. Verify
the installation and tell me how to reload Pi. Keep my existing boards,
model choices, credentials and any customized files.
```

With Pi 1.10+, Git, mise, Node 24, Rust stable and a native linker installed, the corresponding commands are

```sh
git clone --depth 1 --branch v0.1.3 https://github.com/applicationx/tasker.git
mise exec -- node tasker/skills/pi/tasker/scripts/setup.mjs --source
mise exec -- node tasker/skills/pi/tasker/scripts/setup.mjs --check
```

Run these commands from the parent directory. If already in a trusted clone, drop the `tasker/` prefix. Without mise, run `cargo install --locked --path .` from the clone, then `tasker pi install` and `tasker pi install --check`. Put Cargo's bin directory on PATH. The CLI includes the offline web UI and MCP executable. The native extension calls the CLI directly. To register the optional MCP server with deferred tools, add `--mcp` to both setup commands.

In Pi, run `/reload` in a trusted project, then `/tasker help`. Start with `/tasker plan <goal>` or `/tasker breakdown <goal>`, then `/tasker run`. Use `/tasker web` to open the [local board](#optional-local-web-ui).

### Choose the planner, coder and thinking level

Tasker starts with your current Pi model and thinking level. No subscription or external planner is required. Run `/tasker model` to inspect the effective settings. Pick IDs from `pi --list-models` on **this computer**. These are examples for installations that have those providers.

```text
/tasker model both openai-codex/gpt-6.3-astra high
/tasker model code strata/qwen4-35b-a3b-ud-iq4_xs high
```

`both` covers `plan` and `breakdown`. Set either separately if wanted. Skip the second line to keep coding with Pi's selection. To adjust just the effort for coding, use `/tasker model code current medium`. To return to Pi defaults use `/tasker model code reset` for coding or `/tasker model reset` for all roles. Use only levels your model supports.

An external model can receive your request, project instructions, code and tool output. Provider charges or subscription limits apply. For Codex, use `/login openai-codex` in Pi. [Read about routing, privacy and per-command overrides](#model-routing-and-privacy).

## Install

### mise (recommended)

```sh
mise install
mise run check
mise run build
mise run install
```

The installed command is `tasker`. To run from the repository without installing, use `mise exec -- cargo run -- ...`.

### Cargo

```sh
cargo install --path . --locked
```

Tasker uses Rust 2024. `Cargo.lock` is committed because this is an application.

### Install from AppX Nexus

Released versions are published to the private Nexus cargo registry. Nexus requires authentication for both reading and publishing. One-time machine setup, adding the registries to the user cargo config (`~/.cargo/config.toml`, or `%USERPROFILE%\.cargo\config.toml` on Windows; merge with an existing file). Pick the credential provider for your OS: `cargo:wincred` on Windows, `cargo:macos-keychain` on macOS, `cargo:libsecret` on a Linux desktop. Defining the registries here, not only in this repository, lets `cargo login` and `cargo install` run from any directory:

```toml
[registry]
global-credential-providers = ["cargo:wincred", "cargo:token"]

[registries.appx]
index = "sparse+https://nexus.appx-labs.com/repository/cargo-group/"

[registries.appx-hosted]
index = "sparse+https://nexus.appx-labs.com/repository/cargo-hosted/"
```

When writing the file from Windows PowerShell 5.1, use `Set-Content -Encoding Ascii`; that version has no `utf8NoBOM` encoding.

Store the Nexus token once per registry. Nexus expects HTTP Basic credentials, and the token comes from the `nexus - appx` item in the 1Password `programming` vault. macOS and Linux (bash/zsh):

```sh
TOKEN="Basic $(printf '%s:%s' "$(op read 'op://programming/nexus - appx/username')" "$(op read 'op://programming/nexus - appx/password')" | base64 | tr -d '\n')"
printf '%s\n' "$TOKEN" | cargo login --registry appx
printf '%s\n' "$TOKEN" | cargo login --registry appx-hosted
unset TOKEN
```

Windows PowerShell:

```powershell
$u = op read 'op://programming/nexus - appx/username'; $p = op read 'op://programming/nexus - appx/password'; $t = 'Basic ' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("${u}:${p}")); $t | cargo login --registry appx; $t | cargo login --registry appx-hosted; Remove-Variable u,p,t
```

Headless Linux and CI without a keyring: use `cargo:token` and set `CARGO_REGISTRIES_APPX_TOKEN` / `CARGO_REGISTRIES_APPX_HOSTED_TOKEN` to the `Basic ...` value from a secret store instead of running `cargo login`.

Then check, install, or upgrade. Nexus has no search API, so `cargo search` returns 404; use `cargo info` instead:

```sh
cargo info tasker --registry appx
cargo install tasker --registry appx --locked
```

To publish a release from a clean checkout, bump `version` in `Cargo.toml` and run `mise run publish`. That runs `mise run check`, then `cargo publish --locked --registry appx-hosted`. `mise run package` builds the exact crate without uploading it.

## Set up an agent to run your planning (copy-paste prompt)

Paste this into Claude Code or Codex from inside the repository, or from any folder for a home-board project. Edit the three lines at the top first. The agent installs what is missing, wires up the skill and MCP server, and creates a project where tasks replace Jira issues, and `PROJECT.md`, resources, and decisions replace Confluence pages.

```text
Set up Tasker as the planning and tracking system for this work, replacing Jira and Confluence.

Project name: <My App>
Prefix: <APP>            (2-10 uppercase letters/digits)
Board: <repo | home>     (repo = .tasker committed with this repository; home = ~/tasker, outside any repo)

Steps:
1. Make sure `tasker --version` works. If not, install it with
   `cargo install tasker --registry appx --locked` (the appx-nexus-cargo skill covers Nexus login),
   or `cargo install --git https://github.com/applicationx/tasker --locked`.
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

## Project root configuration

Tasker discovers project folders directly below `projects_root`. The root is selected in this order:

1. the global `--root PATH` flag (one command), or `tasker mcp --root PATH`
2. `TASKER_ROOT`
3. the nearest `.tasker` folder at or above the current directory (a real directory, not a symlink; the home directory's own `.tasker` is ignored)
4. the global configuration file in the OS-specific application config directory (`projects_root`)
5. `~/tasker`

`tasker config show` reports which one applied as `root_source` (`flag`, `env`, `workspace`, `config`, or `default`). Entries 4 and 5 form the *home board*: the place for projects you do not want inside a code repository. A `.tasker` board is optional.

```sh
# Inside a repository that has .tasker, put a project on the home board instead:
tasker --root ~/tasker create project "Side Notes" --prefix NOTE
# ...and keep using it from the repository by prefix:
tasker create task "Write up findings" -p NOTE
```

When a project selector (`-p NOTE`, or the prefix of a task ID such as `NOTE-4`) is not found in the effective root, Tasker looks in the home board and then in registered boards. The first tier with a match wins; two matches in one tier fail with `project_ambiguous` and list the candidates. Setting `TASKER_ROOT` disables this lookup, so it stays an isolation switch.

### Boards committed with the code

A `.tasker` folder lets each repository keep its task board next to its source, so task state travels across machines and through commits, branches, and reviews like normal code:

```sh
cd ~/work/app
tasker init --name "App" --prefix APP   # creates ~/work/app/.tasker at the Git top level
git add .tasker && git commit -m "Add Tasker board"
```

`tasker init` creates `.tasker/` at the nearest ancestor containing `.git` (or the current directory, or `--path`), writes a `.tasker/.gitignore` that excludes only the transient `.tasker-root.lock` and `.tasker-transactions/`, registers the board, and optionally creates the first project. Repeating it is a no-op. A plain Git repository never selects a root by itself, so repositories without a board keep using the global root. To move an older repository-local `tasker/` folder, run `git mv tasker .tasker`.

### Listing every board

Every board created by `tasker init`, or by `create project` inside a `.tasker` folder, is remembered in `registry.toml` in the configuration directory. The registry is only a list of paths: project files remain authoritative and missing entries are reported as warnings, never errors.

```sh
tasker list -o json            # current root first, then every registered board
tasker list --stats -o json    # include task counts by state
tasker root list -o json
tasker root add ~/work/other/.tasker
tasker root remove ~/work/retired/.tasker
```

`tasker list` also shows the home board when it exists and differs from the current root. `tasker list projects` still lists only the effective root.

```sh
tasker config show
tasker config get projects-root
tasker config set projects-root ~/Development/tasker-projects
```

`~` is expanded. Other overrides are `TASKER_PROJECT`, `TASKER_ACTOR`, `TASKER_OUTPUT`, and `TASKER_CONFIG_DIR` (the directory holding `config.toml` and `registry.toml`). Do not run `config set` merely to develop Tasker; tests use isolated `TASKER_ROOT` and `TASKER_CONFIG_DIR` directories.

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

## Live task list in Pi

The binary embeds a native [Pi extension](https://docs.pi.dev/latest/extensions), a small [setup skill](skills/pi/tasker/SKILL.md) and a [version-aware research skill](skills/pi/programmer-researcher/SKILL.md). The extension uses the local CLI. The web UI and MCP server are optional. A trusted Pi project and Pi 1.10 or later are required. No separate npm installation or background process is needed.

Follow [Install with Pi](#install-with-pi) to build the public release. The installer targets `~/.pi/agent`, honors `PI_CODING_AGENT_DIR` and accepts an absolute `PI_TASKER_BIN` for an existing executable. The Rust command `tasker pi install` also supports `--agent-dir`. Existing custom files are kept. Review differences and back up your changes before opting in to `tasker pi install --force`. Use `--extension-only` to keep a customized skill.

If you already copied `skills/pi/tasker` including `scripts/setup.mjs` to a new computer, run the following from the skill folder. A missing CLI is compiled from the pinned GitHub tag. On macOS check `xcode-select -p` for a native linker. For an enrolled AppX host, explicitly add `--nexus` to use the private [Nexus registry](#install-from-appx-nexus) instead.

```sh
mise exec -- node scripts/setup.mjs
mise exec -- node scripts/setup.mjs --check
```

Add `--mcp` for deferred stdio tools through [Pi MCP](https://docs.pi.dev/latest/mcp). The installer tests the server and preserves differing entries. Setup leaves boards, sessions, credentials and model choices on their original host.

### Planning and working

For significant implementation requests in English or Swedish, Pi can plan a deliverable and show the steps above the editor. Small questions do not need a tracker. Prompt recognition is heuristic. Use `/tasker` for the menu or `/tasker help` for all commands. Every Tasker command starts with `/tasker`. Type `/tasker plan ` in an active discussion for the applicable actions.

| Pi command | Purpose |
| --- | --- |
| `/tasker plan <goal>` | Inspect, ask follow-up questions and preview the scope. Answer in the chat. |
| `/tasker plan show`, `/tasker plan approve`, `/tasker plan cancel` | Review the draft, explicitly approve the decision and save the plan, or discard the draft. |
| `/tasker breakdown <goal>` | Inspect the repository, save a proposed changeset and stop. All new steps stay in the backlog. |
| `/tasker run` | Open the project tree. Choose a story, a whole changeset or one ready step. Confirm the selection to run it. |
| `/tasker run ORD-R1` | Start or continue that changeset directly. In the same session, `proceed` also starts a selected plan. |
| `/tasker summarize [ID]` | Show local progress, checks, decisions and Git evidence for a changeset, story or linked step. Defaults to the selected plan. |
| `/tasker implement <goal>` | Plan and implement one deliverable. Store a short brief with constraints and acceptance checks. |
| `/tasker stories <goal>` | Draft stories and criteria for the backlog, without implementing them. |
| `/tasker stories` or `/tasker start ORD-1` | Pick a story. Resume its open changeset or decompose it on demand. |
| `/tasker start ORD-1 <scope>` | Start a separate deliverable under that story. |
| `/tasker history [ORD-1]`, `/tasker resume ORD-R1` | Review or select older changesets. Send a continuation to work on the selected one. |
| `/tasker show`, `/tasker compact`, `/tasker hide` | Inspect the plan, minimize the widget or hide it. |
| `/tasker fresh [ORD-R1]` | Open a clean Pi session with a selection and a proposed continuation in the editor. Review and send it. |
| `/tasker fact <text and source>`, `/tasker facts [query]` | Save or search concise, verifiable information. |
| `/tasker decide <choice> \| <reason>`, `/tasker decisions [query]`, `/tasker accept ORD-D1` | Propose, inspect and explicitly approve decisions. |
| `/tasker web` | Open the local UI and choose Changesets in the project. |
| `/tasker model` | Inspect the planner for each command and the selected coding model. |
| `/tasker off`, `/tasker on` | Pause or resume tracking in this session. Set `PI_TASKER=0` before launching Pi to disable the extension entirely. |

#### Model routing and privacy

A new installation uses the model selected in Pi for every request. To delegate only explicit planning to another model, use a physical provider/model ID from `pi --list-models`. For a ChatGPT subscription, sign in with `/login openai-codex` first. Check model availability on your own account. [Pi subscriptions](https://docs.pi.dev/latest/subscriptions) explains providers. Model use counts against the relevant plan.

```text
/tasker model both openai-codex/gpt-6.3-astra high
/tasker model
/tasker model breakdown reset
/tasker model plan openai-codex/gpt-6.3-astra high
/tasker model code current medium
/tasker model code reset
/tasker model reset
```

Use `plan`, `breakdown`, `both` (the two planning commands) or `code`. An explicit override defaults to `high` when no level is given. `current` picks the model selected when the command starts. Accepted levels depend on Pi's model metadata. Possible values are `off`, `minimal`, `low`, `medium`, `high`, `xhigh` and `max`. Tasker stores these names in `tasker-models.json` in your Pi agent directory, outside the project. Changing or resetting a setting leaves Pi defaults intact. Check `/tasker model` before working in another project.

Explicit `plan` messages and replies during the active discussion use the same planner. `breakdown` delegates a single planning run. Pi's [virtual model routing](https://docs.pi.dev/latest/virtual-models) keeps tool follow-ups on the planner, routes direct work such as compaction to the original model and restores the previous model and thinking level when the run settles, including after an error or cancellation. Approval, history, summaries and the selection tree run locally. The coding override applies only to explicit `/tasker run`, `/tasker start`, `/tasker implement` and choosing a story to start. Ordinary messages, automatic tracking and creating backlog stories use Pi's selection. Use `--current` immediately after `plan`, `breakdown`, `run`, `start` or `implement` to bypass that override once. For example, `/tasker run --current ORD-R1`. A planning discussion keeps this choice for follow-up replies. Tasker requires Codex OAuth when delegating to `openai-codex`.

If a different coding model is selected, Tasker starts its request at the explicit command and passes the relevant handoff. Changing only effort on the same coding model preserves the normal conversation. The active coding model has the usual development tools. Choose a trusted provider and check the scope before starting.

Delegation sends the planning request, related conversation, Pi system and project instructions, selected Tasker records and read tool results to the chosen provider. The Tasker context filter excludes earlier conversation from the planner. On return it omits the planner’s tool calls and results from subsequent model requests, retaining the user messages, questions and visible answers. It leaves the original Pi transcript and earlier coding work in place. Switching models can still lose the prompt cache and ordinary Pi compaction can run on a long session. Other extensions may add content. Read-only mode restricts model tools and checks ordinary file arguments. It cannot isolate arbitrary extensions or guarantee that tool outputs contain no secrets. Use a local model for sensitive work.

When handing off to Qwen4, the planner supplies a compact shared scope and one guide and observable check per implementation step. A guide anchors the work to real paths, interfaces, edge cases and constraints. Only the active step's guide enters the handoff. The project keeps the guide as a normal task description. Stories retain acceptance criteria until implementation is scheduled. Recheck the code before acting on older guidance.

For an uncertain request like `/tasker plan Implementera OAuth2-login`, Pi looks at the current code, dependencies and applicable decisions. It asks about meaningful choices such as the identity provider, session ownership and login scope. It can inspect files, use selected read-only LSP and CodeGraph tools and consult existing web readers. A Pi session holds the discussion. No plan, story, decision or code is written to the project during discussion. A new answer invalidates the preview. Use `/tasker plan show` to check scope, exclusions, decision, rationale, versions, any references and observable outcomes. A tool call cannot approve this proposal.

Approval saves a linked decision and either a waiting changeset with one check per step or independent stories with acceptance criteria. No implementation starts. Use `/tasker run` or `/tasker start <story-id>` when ready. A story is broken down against the code at that time. In the tree use ↑ and ↓ to move, → to expand and ← to collapse or return to the parent. Enter opens a collapsed group or selects a runnable item. Confirm with Enter or leave with Esc. Choosing an individual step never claims the next one. A blocked or assigned step stays visible. Completed changesets are available through `/tasker history`. An interrupted multi-record approval can leave a proposed decision and some links. Review the ID before retrying the same command. The installer does not require a separate planning extension.

The version check reads selected Maven, Gradle, npm, npm lockfile and Cargo declarations in common module locations. It can read the standard Spring Boot BOM from the local Maven cache to identify the default Spring Security version. Verify overrides and the resolved dependency before relying on any hint. In trusted projects, explicit Next.js, Spring Boot and Spring Security versions in official search hits or links are compared locally. A different major triggers a warning. A newer minor can add APIs, so verify availability of the specific method before using it. Patches alone do not add a warning. Version-sensitive security advisories and bug fixes still need exact checks. Unversioned pages, unknown products and ambiguous versions need separate review. If detected versions change before approval, Pi asks for a new review. A recorded URL indicates a page that the reader returned. Check that the release matches. `/skill:programmer-researcher` can be used separately. No additional search provider is installed.

Use one changeset per independently deliverable result. Storage, HTTP behavior and tests usually belong to the same one. A story may span several changesets. Finishing the steps does not accept a story, tick its criteria or commit any code. A changeset is an ordinary plan resource tagged `changeset`, connected to tasks via `implements` and optionally to a story via `subtask_of`. Facts are active references tagged `fact`. Decisions follow their actual status, including replacements.

```sh
# Existing ORD project. Use the actual IDs printed by these commands.
tasker create task "List orders" --type story -p ORD --acceptance-criterion "Newest order first"
tasker changeset create "Orders API" --story ORD-1 --brief "Newest first. Preserve existing pagination." --step "Read model and tests" --step "HTTP contract and verification" --after 2:1
tasker changeset list -p ORD
tasker changeset list --story ORD-1
tasker changeset show ORD-R1 -o json
tasker changeset facts -p ORD
```

`--after 2:1` makes step 2 wait for step 1. Optional `--guide` arguments set each task description. Optional `--expect` arguments give each step its own acceptance criterion. Provide one per step in the same order. For these tagged `plan-check` steps only, Pi can check the original single criterion when the agent reports completion with a successful observed test or build. Check the actual result against the criterion. A green command alone cannot prove the user outcome. Additional criteria or manual checks need separate verification. Story criteria always remain independent. Plan creation allocates the resource and steps together under the existing project lock. Use `--if-revision` for a story already read by a caller and `--decision` to link an additional decision. `changeset list` includes historical and archived plans. `show` includes the brief, latest progress per step, dependencies, relevant decisions and linked facts.

### Local summaries and Git

`/tasker summarize ORD-R1` shows a changeset. Supply a story ID to include all its changesets, or a step ID to focus on that step. This works during development and after completion. The extension renders the report directly in Pi. It sends no prompt to the model. The same workflow works in a folder without Git.

- In a Git checkout Pi captures the current HEAD when the step becomes active. At a progress checkpoint it records a base, any verified commit IDs (including a direct Git commit whose returned hash agrees with HEAD) and fingerprints of up to 16 observed text files as optional Git trailers in the existing progress note. Tasker neither stages nor commits code. It installs no Git hooks.
- A local summary checks the current branch for explicit Tasker IDs in commit messages and the recorded file versions in later commits. This also handles a commit made after a step was completed. If creating a commit at the user's request, an optional `Tasker: ORD-R1, ORD-2` trailer can express intent when edits span multiple steps. No hash entry is required.
- An ID reference is explicit. A matching file version indicates identical content, including common Git line-ending conversions. Neither demonstrates exclusive authorship. A file path alone is only a possible match. Missing or different HEAD content can also mean the file was changed again. Stored IDs remain readable when history is unavailable.
- The extension limits the search to recent matching history (up to 200 file changes per step and 250 matching commit messages per batch). External tools, renames, generated files, secrets, binary files, large files, hidden paths, unusual encodings, shallow clones and rewritten history can limit coverage. Git is local and optional. To skip collection and lookups launch Pi with `PI_TASKER_GIT=0`. No source contents, commit messages, remote URLs or diffs are copied to Tasker. Git metadata is omitted from routine handoffs.

### Project and context boundaries

Tasker resolves `TASKER_ROOT`, an existing workspace `.tasker`, the configured root or the default in that order. With multiple projects, set `TASKER_PROJECT` explicitly to the desired prefix. Without an explicit selection the extension uses the containing project, a single workspace project or an isolated prefix derived from the canonical workspace path. In a shared root it creates that last project only at the first write. Linked Git worktrees resolve the main checkout through Git's common directory. They share the global project and history but have separate Pi selections and worker identities. An active step owned by another checkout stays assigned there. Use an explicit `TASKER_PROJECT` to connect a previously named board. For a portable shared board run `tasker init --name Orders --prefix ORD` in the repository and version the board deliberately. In that case each worktree has its own files until you merge the branches. Avoid allocating new IDs concurrently on diverging copies of that board. Use a single shared root for simultaneous work. The CLI default is `~/tasker` when no configuration or workspace board is present. To choose another global directory use `tasker config set projects-root <path>`. This does not move existing projects.

- During `/tasker breakdown`, the agent can inspect project files, perform selected read-only LSP and CodeGraph queries and save one plan. A successful inspection is required before saving. Shell, write, edit and other tools are unavailable until the analysis turn ends. This restriction applies to Pi tool calls. Other software, such as a language server, can still create local caches. Tasker writes its own board and Pi keeps the session. Use `/tasker run` once the scope is clear.
- At most one Tasker schema is selected for discussion, implementation, breakdown, story planning or lookups. The widget reads local state. No status polling prompts, autonomous session resets or per-step summary requests are scheduled. For local Strata Qwen4, an implementation that starts without a plan can receive one planning reminder on an existing tool turn. An empty normal stop can trigger one recovery request. Aborts, errors, queued input and visible answers are left alone.
- Use the existing conversation during implementation. A completion records a short contract plus observed file paths and recognized checks. A successful observed check can add one reminder for that step on an existing tool turn. Direct test commands work best. Shell pipelines and edits outside Pi may be invisible. A failed observed check blocks completion until resolved. An interrupted edited step can be checkpointed at agent end. A process killed before that event may lose this last note.
- During a fresh continuation Tasker selects the goal, current step, criteria, accepted decisions, relevant progress and facts within 1,200 characters for typical plans. Long shared scopes and detailed per-step guidance raise this limit to at most 2,020 characters. It references the original request in the local Pi branch. When missing from model context, one relevant passage (up to 960 characters) and recent changes (up to 490 characters) can be supplied separately. The active tool can retrieve up to three distinct extra sections per request. A final review of the entire request can restore the full text if absent and under 4,200 characters. Stage numbers take precedence over keyword matching. Selection is heuristic. The board contains authored summaries and references.
- `/tasker fresh` starts with a private Pi selection. It can carry filtered plain text from the original message up to 16,000 characters, a short excerpt and up to three recent scope changes of at most 1,400 characters each. Embedded files, fenced code and likely credentials are skipped. Filtering cannot detect every secret. This private context is not synced to a different machine. Store durable cross-machine requirements as story acceptance criteria and linked decisions.
- The active model selects the prompt on each request. Qwen4 gets an explicit tool example and a short handoff rule. Set `PI_TASKER_PROFILE=generic` or `PI_TASKER_PROFILE=qwen4` before Pi starts to override detection. This does not change model parameters. User messages and other tools stay intact when older paired tracker calls are removed from the model view. For Strata with the Qwen4 profile, excess planning-only `reasoning_content` is omitted from that view. Session history is unchanged.
- The model can propose decisions via Tasker. User approval is a separate command. This is a workflow boundary. Pi retains its own shell permissions. Avoid secrets in prompts and shared boards, and verify decisions against the current requirements.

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

## Quickstart

```sh
export TASKER_ROOT="$HOME/tasker"
export TASKER_ACTOR="jonas"

tasker create project "Example App" --prefix APP
tasker list projects -o json

tasker create task "Implement storage" -p APP --tag backend
tasker create task "Build CLI" -p APP --description "Expose storage operations" --tag cli \
  --acceptance-criterion "JSON output is valid" \
  --acceptance-criterion "CLI integration tests pass"
tasker list tasks -p APP
tasker get task APP-1 -o json
tasker update task APP-1 --header "Implement atomic storage" --description-file notes.md
tasker transition APP-1 in_progress
tasker status APP-1 -o json
```

A project selector (`-p`, `--project`) accepts a prefix, project folder, exact project name, or path. Task-specific commands infer the project from an ID such as `APP-1`; commands also use `TASKER_PROJECT` or the nearest ancestor containing `tasker.yaml`.

Run `tasker --help` for an agent-oriented command map and `tasker <command> --help` for flags and examples.

## Optional local Web UI

![Tasker board with a payment workflow and dependency arrows](docs/assets/tasker-board.png)

The **Board** maps colors to your configured workflow. A solid violet arrow points from a blocking task to the task waiting for it. A dashed teal arrow marks a satisfied dependency. Hover or focus a card to trace its connections. Select an ID under **Blocks** or **Blocked by** to jump to the other card, including on mobile. **Dependencies** toggles the lines. **Show empty columns** reveals unused optional states. Open a card to change its state or check its acceptance criteria.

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

## Tutorial: manual agent workflow with the CLI

The native Pi extension manages this flow automatically. Use this tutorial for agents working with the CLI directly.

```text
discover -> identify -> inspect -> claim -> implement -> report -> verify -> complete
```

The filesystem is authoritative. This CLI workflow has no service prerequisite, account to authenticate, or cache to synchronize; the optional `tasker ui` process is independent.

### 1. Verify Tasker and inspect effective configuration

Start every unfamiliar session with non-mutating discovery:

```sh
tasker --version
tasker config show -o json
tasker list projects -o json
```

If `tasker` is not installed but the agent is inside this repository, bootstrap it with mise:

```sh
mise trust
mise install
mise run check
mise run install
```

If the repository is not available and network installation is explicitly allowed:

```sh
cargo install --git https://github.com/applicationx/tasker.git --locked
```

Ensure Cargo's binary directory (normally `~/.cargo/bin`) is on `PATH`, then rerun `tasker --version`. Do not install or access the network when the user has not authorized it.

Configuration precedence is:

```text
--root -> TASKER_ROOT -> .tasker folder at/above the current directory -> global projects-root -> ~/tasker
TASKER_OUTPUT -> global default-output -> human
```

If the user has provided a projects directory and it is not already effective, configure it once:

```sh
tasker config set projects-root ~/Development/projects
tasker config show -o json
```

For temporary or isolated work, prefer an environment override instead of changing global configuration:

```sh
export TASKER_ROOT=/tmp/tasker-projects
```

PowerShell equivalent:

```powershell
$env:TASKER_ROOT = "C:\Development\projects"
tasker config show -o json
```

Do not create or select a project merely because only one seems plausible. Resolve the project in this order:

1. explicit project or task ID supplied by the user;
2. `TASKER_PROJECT`;
3. nearest ancestor containing `tasker.yaml`;
4. `tasker list projects -o json`, then choose only when unambiguous or ask the user.

Inspect the selected project's workflow, relation types, and editable configuration path:

```sh
tasker get project APP -o json --pretty
```

If `tasker.yaml` is manually changed, immediately run:

```sh
tasker validate -p APP -o json
```

### 2. Establish the agent identity

Choose a stable project-local identity and reuse it across sessions. `ensure user` is idempotent:

```sh
tasker ensure user "Pi Backend" -p APP --kind agent -o json
export TASKER_ACTOR=pi-backend
export TASKER_PROJECT=APP
```

PowerShell:

```powershell
tasker ensure user "Pi Backend" -p APP --kind agent -o json
$env:TASKER_ACTOR = "pi-backend"
$env:TASKER_PROJECT = "APP"
```

`TASKER_ACTOR` controls attribution. It is not authentication. Setting `TASKER_PROJECT` is optional when commands contain a task ID or run inside the project directory.

### 3. Find work without racing another agent

Previewing work is useful for inspection:

```sh
tasker next -p APP --as pi-backend -o json
tasker list tasks -p APP --ready -o json
```

The user must already exist for `next --as`, which is why the identity was ensured first. `next` is non-mutating and broader than claim selection.

When ready to take work, avoid a `list -> choose -> claim` race. Claim atomically:

```sh
tasker claim next -p APP --as pi-backend -o json
```

Or claim a known task:

```sh
tasker claim APP-12 --as pi-backend -o json
```

A claim runs under the project lock, checks ownership and dependencies, assigns the task, and transitions it to the configured `claim_state`. If another agent wins, handle the structured conflict and request work again.

### 4. Read the complete task contract before coding

After claiming, inspect all information needed to execute correctly:

```sh
tasker get task APP-12 -o json --pretty
tasker status APP-12 -o json
tasker acceptance list APP-12 -o json
tasker dependency check APP-12 -o json
tasker dependency list APP-12 --recursive -o json
tasker relation list APP-12 --direction both -o json
tasker context list APP-12 -o json
```

Interpret the fields as follows:

- `header`: short identity of the work;
- `description`: what must be implemented;
- `acceptance_criteria`: measurable checks that determine completion;
- `context`: curated background, progress, and decisions from agents;
- `dependencies`: blocking prerequisite tasks;
- `relations`: non-blocking structural links;
- `revision`: optimistic concurrency guard for future mutations.

Do not begin dependency-blocked work unless the user explicitly directs it. Use `status` rather than reproducing workflow rules yourself.

### 5. Report useful progress and decisions

Task context is the durable handoff narrative. Add concise entries while working:

```sh
tasker context add APP-12 \
  "Implemented parser and added malformed-input tests" \
  --kind progress --actor pi-backend

tasker context add APP-12 \
  "Use recursive descent because the grammar is small and fixed" \
  --kind decision --actor pi-backend

tasker context add APP-12 \
  "The upstream format permits comments before the root element" \
  --kind context --actor pi-backend
```

Use the kinds consistently:

- `progress`: concrete work performed and verification completed;
- `decision`: a choice plus enough rationale for the next agent;
- `context`: discovered constraints or background that affects future work.

Do not use context as a raw terminal log. Record outcomes, file areas, tests, risks, and decisions that another agent needs.

### 6. Use revisions for stale-write protection

Read the current task revision:

```sh
tasker get task APP-12 -o json
```

Then guard mutations made from that snapshot:

```sh
tasker update task APP-12 \
  --description-file implementation.md \
  --if-revision 4 \
  --actor pi-backend
```

If Tasker returns `revision_conflict`, reload the task, reconcile concurrent changes, and retry with the new revision. Do not blindly overwrite another agent's work.

### 7. Verify and check acceptance criteria

Acceptance criteria are not a to-do guess; check one only after implementation or test evidence verifies it:

```sh
tasker acceptance list APP-12
tasker acceptance check APP-12 AC-1 --actor pi-backend
tasker acceptance check APP-12 AC-2 --actor pi-backend
tasker status APP-12 -o json
```

If later evidence invalidates a checkpoint, reopen it:

```sh
tasker acceptance uncheck APP-12 AC-2 --actor pi-backend
```

A task with acceptance criteria cannot enter a dependency-satisfying state such as the default `done` until all criteria are checked.

### 8. Complete, block, or hand off the task

When implementation and verification are complete:

```sh
tasker context add APP-12 \
  "Completed implementation; cargo test and clippy pass" \
  --kind progress --actor pi-backend

tasker transition APP-12 done --actor pi-backend -o json
```

If work cannot proceed, report why and use an allowed blocked transition shown by `status`:

```sh
tasker context add APP-12 \
  "Blocked: upstream schema decision is still unresolved" \
  --kind progress --actor pi-backend

tasker transition APP-12 blocked --actor pi-backend -o json
```

For a handoff without changing state, leave a context entry and deliberately choose one assignment operation:

```sh
# Hand directly to a known reviewer
tasker assign APP-12 pi-reviewer --actor pi-backend

# Or release it for another agent to claim
tasker unassign APP-12 --actor pi-backend
```

### 9. Create follow-up work with an explicit contract

Create discovered work rather than hiding it in prose:

```sh
tasker create task "Handle legacy configuration syntax" -p APP \
  --description "Add parsing and migration support for the legacy syntax." \
  --tag parser \
  --acceptance-criterion "Legacy fixtures parse successfully" \
  --acceptance-criterion "Migrated output validates against the current schema" \
  --actor pi-backend -o json
```

Use the returned task ID. Assuming Tasker returned `APP-13`, connect it to existing work:

```sh
tasker dependency add APP-13 APP-12 --actor pi-backend
tasker relation add APP-13 subtask_of APP-3 --actor pi-backend
```

Remember: `APP-13 depends on APP-12` means the first task waits for the second. Generic relations provide structure but do not affect readiness.

### 10. Validate and inspect audit history

Before ending a larger Tasker management session:

```sh
tasker validate -p APP -o json
tasker changelog --task APP-12 --limit 20 -o json
tasker context list APP-12 -o json
```

The changelog is the immutable machine audit trail. Task context is the curated narrative for future humans and agents.

### Copy-paste Pi bootstrap checklist

An unfamiliar Pi agent can use this checklist, replacing `APP` and `pi-agent`:

```sh
tasker --version
tasker config show -o json
tasker list projects -o json
tasker get project APP -o json --pretty
tasker ensure user "pi-agent" -p APP --kind agent -o json
export TASKER_ACTOR=pi-agent
export TASKER_PROJECT=APP
tasker validate -p APP -o json
tasker next -p APP --as pi-agent -o json
tasker claim next -p APP --as pi-agent -o json
# Read the claimed ID from JSON, then:
tasker get task APP-12 -o json --pretty
tasker status APP-12 -o json
tasker acceptance list APP-12 -o json
tasker dependency check APP-12 -o json
tasker context list APP-12 -o json
```

If any command is unclear, use the complete help hierarchy without external documentation:

```sh
tasker --help
tasker claim --help
tasker acceptance --help
tasker context --help
tasker dependency --help
tasker relation --help
tasker search --help
```

## Workflow

Each project has a human-editable `tasker.yaml`. Its workflow defines:

- `initial_state`, used by new tasks;
- `claim_state`, used by claims;
- state labels, terminal status, and whether a state satisfies dependents;
- permitted transitions.

The default states are `backlog`, `ready`, `in_progress`, `blocked`, `done`, and `cancelled`. Tasker never bypasses configured transitions. Edit YAML to customize the workflow, then run `tasker validate -p APP`.

Task content updates are deliberately restricted to `header`, `description`, `tags`, and `type`. The description states what should be done. Measurable completion checkpoints are managed through dedicated `acceptance` commands, while append-only agent reports and decisions use `context`. Use dedicated `assign`, `unassign`, `transition`, `dependency`, and `relation` commands for other protected domain fields. Mutating task commands support `--if-revision N` for optimistic concurrency.

## Users, assignment, and actors

Users are project-local attribution records, not security identities.

```sh
tasker create user "Pi Backend" -p APP --kind agent
tasker ensure user "Pi Backend" -p APP --kind agent
tasker list users -p APP
tasker get user "Pi Backend" -p APP
tasker update user pi-backend -p APP --name "Pi Backend Agent"
tasker assign APP-1 "Pi Backend"
tasker unassign APP-1
```

Names are case-insensitively unique. `ensure user` is idempotent. Assignment and claims automatically create unknown users. Mutation actors resolve from `--actor`, `TASKER_ACTOR`, command-specific `--as`, then the OS username.

## Task types

Every task has a `type`. Types are configured per project in `tasker.yaml`; new projects get `task` (the default), `story`, `bug`, `question`, and `test_case`:

```yaml
default_task_type: task
task_types:
  question:
    label: Question
    description: An open question; make it block the tasks that need the answer
  test_case:
    label: Test case
```

```sh
tasker type list -p APP -o json
tasker type add spike -p APP --label "Spike" --description "Time-boxed investigation"
tasker create task "Which cache?" -p APP --type question --blocks APP-12
tasker update task APP-7 --type story
tasker list tasks -p APP --type question --type bug -o json
```

Projects created before task types have the single implicit type `task`, and task files without `type` read as `task`. Remove or rename a type by editing `tasker.yaml`; `tasker validate` reports tasks whose type no longer exists.

## Dependencies: blocked_by and blocks

```sh
tasker dependency add APP-2 APP-1       # APP-2 blocked_by APP-1 (APP-1 blocks APP-2)
tasker relation add APP-2 blocked_by APP-1   # same edge
tasker relation add APP-1 blocks APP-2       # same edge, written from the blocker
tasker create task "Decide API" -p APP --type question --blocks APP-2
tasker create task "Ship it" -p APP --blocked-by APP-1 --blocked-by APP-2
tasker dependency list APP-2
tasker dependency list APP-2 --recursive
tasker dependency list APP-1 --reverse  # what APP-1 blocks
tasker dependency check APP-2 -o json
tasker status APP-2 -o json             # blocked_by with states, blocks
tasker dependency remove APP-2 APP-1
```

A dependency is stored once, on the blocked task. It is satisfied only when its target state has `dependency_satisfied: true` (by default, `done` does and `cancelled` does not). While any blocker is unsatisfied, the task cannot be claimed, transitioned into `claim_state`, or transitioned into a dependency-satisfying state; those attempts fail with `dependencies_unsatisfied`. Other transitions, such as to `blocked` or `cancelled`, stay available. Self-dependencies and direct or transitive cycles are rejected atomically, including for `create task --blocked-by/--blocks`.

## Acceptance criteria and task context

Acceptance criteria are separate measurable checkpoints with monotonic `AC-N` IDs that are never reused, plus completion attribution:

```sh
tasker acceptance add APP-1 "A seeded run is deterministic"
tasker acceptance list APP-1
tasker acceptance check APP-1 AC-1 --actor pi-backend
tasker acceptance uncheck APP-1 AC-1 --actor pi-backend
tasker acceptance remove APP-1 AC-1
```

If a task has acceptance criteria, all must be checked before transitioning into a dependency-satisfying state such as the default `done`. `tasker status` reports total, completed, and remaining criteria.

Agents append durable, human-readable context without rewriting earlier reports:

```sh
tasker context add APP-1 "Implemented board initialization" --kind progress
tasker context add APP-1 "Use a seeded seven-bag generator" --kind decision
tasker context add APP-1 "The renderer consumes immutable snapshots" --kind context
tasker context list APP-1
tasker context list APP-1 --kind decision
```

Context entry kinds are `context`, `progress`, and `decision`. Entries receive stable `CTX-N` IDs, timestamp, and actor. The global changelog remains the machine audit trail; task context is the curated development narrative agents report back to the task.

## Relations

Generic relations do not affect readiness:

```sh
tasker relation add APP-3 subtask_of APP-2
tasker relation add APP-3 relates_to APP-1
tasker relation list APP-2 --direction incoming
tasker relation remove APP-3 relates_to APP-1
```

`subtask_of` is acyclic and derives the inverse label `parent_of`; `relates_to` is symmetric. Relation types, inverse labels, symmetry, and acyclicity are configured in `tasker.yaml`. Inverses are derived rather than duplicated into a second task file. `create task --parent APP-2` adds `subtask_of` at creation.

A relation type can restrict the task types it connects. An empty or missing list allows any type:

```yaml
relations:
  subtask_of:
    inverse_label: parent_of
    symmetric: false
    acyclic: true
    source_types: [test_case, task]
    target_types: [story]
```

Violations fail with `relation_type_mismatch`, including when `update task --type` would break an existing relation. `blocked_by` and `blocks` are reserved for dependencies and cannot be configured as relation types; `relation list` shows them as derived rows.

## Agent claiming

Claims run under the exclusive project lock and serialize ownership/dependency checks, assignment, transition, revision increment, task write, and the `task.claimed` event with respect to other writers. Resolving an unknown claimant or actor may create its user and `user.created` event before a later eligibility check fails; task state itself is never partly claimed.

```sh
# Query without mutation; --as must already identify a user
tasker ensure user "Pi Backend" -p APP --kind agent -o json
tasker next -p APP --as pi-backend -o json

# Claim a known task or choose the lowest numeric actionable ID
tasker claim APP-1 --as pi-backend -o json
tasker claim next -p APP --as pi-backend -o json
```

Terminal tasks, tasks with unresolved dependencies, tasks owned by another user, and tasks unable to transition to `claim_state` are ignored by `claim next`. `next` is broader and is not an exact dry-run of `claim next`. Competing agents are serialized by `.tasker.lock`; they cannot both claim the same task.

## JSON and YAML

Use `-o human|json|yaml` globally. JSON is compact unless `--pretty` is supplied. Machine-mode stdout contains only result data; errors on stderr are structured in the selected format and process exit codes distinguish input, not-found, conflict, validation, cycle, project, and I/O failures.

Structured creation reads stdin or `--file`:

```sh
printf '%s' '{"header":"Implement search","description":"Scan task files","tags":["CLI"],"acceptance_criteria":["Header matches are found","Description matches are found"]}' \
  | tasker create task -i json -p APP -o json

tasker create task -i yaml --file new-task.yaml -p APP -o yaml
printf '%s' '{"header":"New header","tags":["backend"]}' \
  | tasker update task APP-1 -i json -o json
```

Update input is a patch. Protected or unknown fields are rejected rather than ignored. Tasker-managed files are pretty printed with trailing newlines and deterministic tag, dependency, and relation ordering.

## Search and status

Task search scans `tasks/*.json` directly, so manual edits and Git checkouts are visible immediately:

```sh
tasker search tasks authentication -p APP
tasker search tasks websocket -p APP --state backlog --state ready
tasker search tasks -p APP --tag backend --assignee pi-backend -o json
tasker search tasks -p APP --ready --limit 20 --full
tasker search tasks -p APP --dependency-blocked
```

Text matching is case-insensitive substring matching across task content, acceptance criteria, and context; whitespace-separated terms use AND semantics. Repeated states use OR, repeated tags use AND. Compact results are limited to 50 by default. `tasker status APP-1` returns unresolved dependencies, acceptance completion, allowed transitions, and claimability.

## Project knowledge and agent briefs

Tasker keeps six related concepts distinct:

1. **`PROJECT.md`** records project purpose, goals, constraints, architecture, and direction.
2. **Resources** catalog supporting Markdown, either managed by Tasker or referenced live from a safe project-relative path.
3. **Decisions** record proposed and settled product/architecture choices with rationale and consequences.
4. **Task `context_refs`** explicitly link execution work to relevant resources and decisions.
5. **Task context** is the append-only curated execution narrative: background, progress, and task-level choices.
6. **The changelog** is the immutable machine audit trail of mutations.

`tasker brief` assembles those authoritative sources for an agent; it is a generated view, not a seventh stored source.

### Copy-paste planning-to-execution workflow

```sh
# Establish project direction and reusable planning knowledge.
tasker project brief show -p APP -o markdown
tasker create resource "Requirements" -p APP --kind requirement --status active --file requirements.md
tasker create resource "Architecture" -p APP --kind design --path docs/architecture.md
tasker create decision "Keep files authoritative" -p APP -o json
tasker decision accept APP-D1

# Turn the plan into linked execution work and inspect the assembled contract.
tasker create task "Implement requirements" -p APP \
  --description "Implement the accepted filesystem-backed plan." \
  --from APP-R1 --context-ref APP-D1:constrained_by \
  --acceptance-criterion "Focused tests pass" -o json
tasker brief APP-1 -o markdown
tasker claim APP-1 --as pi-agent -o json

# Report, verify, complete, and audit.
tasker context add APP-1 "Implemented the planned vertical slice" --kind progress --actor pi-agent
tasker acceptance check APP-1 AC-1 --actor pi-agent
tasker transition APP-1 done --actor pi-agent -o json
tasker changelog --task APP-1 -o json
tasker validate -p APP -o json
```

Every new project has a root `PROJECT.md` with Purpose, Goals, Non-goals, Constraints, Architecture, Current direction, and Open questions sections. It has no frontmatter, so humans and agents can edit it directly. Legacy projects initialize it explicitly:

```sh
tasker project brief show -p APP -o markdown
tasker project brief path -p APP -o json
tasker project brief init -p APP
tasker project brief set -p APP --file updated-project.md
```

Resources receive monotonic project-prefixed IDs (`APP-R1`) and use exactly these kinds: `brief`, `requirement`, `design`, `research`, `plan`, and `reference`. Status is `draft`, `active`, or `archived`. A managed record owns its body; a referenced record has `source_path` and reopens that current project file for every get, search, validation, and brief:

```sh
tasker create resource "CLI design" -p APP --kind design --status active --file cli-design.md
tasker create resource "Existing architecture" -p APP --kind design --path docs/architecture.md
tasker list resources -p APP
tasker get resource APP-R2 -o json
tasker update resource APP-R1 --tag cli --include-in-project-brief --if-revision 1
tasker archive resource APP-R1
tasker search resources "atomic output" -p APP --full -o json
```

A resource file has typed frontmatter followed by a catalog body. `source_path` is absent for managed resources and present for referenced resources:

```markdown
---
id: APP-R1
title: CLI design
kind: design
status: active
tags:
- cli
include_in_project_brief: true
created_at: 2026-08-09T18:30:00.000Z
updated_at: 2026-08-09T18:30:00.000Z
created_by: pi-agent
updated_by: pi-agent
revision: 1
---
# CLI design

Commands emit deterministic output.
```

Referenced paths are stored with `/` separators. Absolute, rooted, drive/UNC, NUL, parent-component, missing, non-file, escaping-symlink, non-UTF-8, and over-1-MiB sources are rejected. Tasker reads through a capability rooted at the project and never changes the referenced source.

Decisions receive IDs such as `APP-D1`, default to `proposed` and project scope, and require these ATX headings in order: Context, Options considered, Decision, Rationale, and Consequences. Scope is `project` or `linked`; status is `proposed`, `accepted`, `rejected`, or `superseded`:

```sh
tasker create decision "Keep filesystem authority" -p APP
# Or supply a completed five-section body:
tasker create decision "Keep filesystem authority" -p APP --scope project --file decision.md
tasker decision accept APP-D1
tasker decision reject APP-D2
tasker decision supersede APP-D1 --with APP-D3 --if-revision 2 --with-if-revision 2
tasker search decisions filesystem -p APP --full -o json
```

Decision metadata records `id`, `title`, `status`, `scope`, canonical `tags`, creation/update attribution, nullable `decided_at`/`decided_by`, `supersedes`, nullable `superseded_by`, and `revision`. Its body follows this contract:

```markdown
# Context

Why a choice is needed.

# Options considered

## Option one

Trade-offs.

# Decision

The chosen direction.

# Rationale

Why it is preferred.

# Consequences

Resulting constraints and work.
```

Only proposed decisions permit title, body, or scope changes. Settled decisions permit tags only. Supersession requires two accepted decisions and updates the predecessor status/backlink and replacement `supersedes` list as one recoverable batch under `.tasker.lock`. Before/after images are transient under `.tasker-transactions`; the immutable event containing `transaction_id` is the commit marker. A later mutation rolls an uncommitted batch back or completes a committed batch, and refuses to overwrite unexpected manual edits. `validate` only reports pending artifacts; it never recovers them.

Tasks store authoritative links in `context_refs`, separate from append-only task narrative context. Kinds are `resource` and `decision`; roles are `implements`, `informed_by`, `constrained_by`, and `verifies`:

```sh
tasker create task "Implement search" -p APP \
  --context-ref APP-R1:implements --from APP-D1
tasker context-ref add APP-1 APP-D1 --role constrained_by
tasker context-ref list APP-1 -o json
tasker context-ref reverse APP-D1 -o json
```

Generate a deterministic current snapshot without an index:

```sh
tasker brief -p APP -o markdown
tasker brief APP-1 --max-bytes 50000 -o json --pretty
```

Project briefs and task briefs have one stable structured shape. Inclusion priority is project/task identity; task description and acceptance criteria; linked accepted decisions; linked active resources; dependency state and relations; task context; accepted project decisions; `PROJECT.md`; linked historical decisions; requested archived resources; then proposed decisions and summaries. Archived resource metadata is excluded unless `--include-archived` is explicit. The byte cap applies to the exact final JSON, YAML, human, or Markdown bytes including its newline. Complete lower-priority bodies are omitted before metadata, linked accepted-decision and non-archived-resource metadata is retained, every omission is recorded under `truncation.omitted`, human/Markdown output displays a truncation notice, and an impossibly small limit returns `brief_limit_too_small` rather than malformed output.

Knowledge mutations support JSON/YAML structured input with `-i` and `--input-file`; `--file` always means Markdown body on these commands, and direct flags override structured fields. Markdown frontmatter rejects unknown fields. Metadata-only updates preserve body bytes, filenames do not change when titles do, no-op updates preserve revision and emit no event, and archived IDs are never reused.

## Changelog

Every successful state-changing mutation adds one immutable file to the project-wide changelog. No-op operations add no task event. Resolving a new actor may add `user.created` even if the requested domain operation later fails:

```sh
tasker changelog -p APP --limit 20
tasker changelog --task APP-1
tasker changelog -p APP --actor pi-backend --action task.transitioned
tasker search changelog "APP-1 done" -p APP
```

Events snapshot actor ID/name and meaningful changed values. Knowledge actions are exactly `project.brief.created`, `project.brief.updated`, `resource.created`, `resource.updated`, `resource.archived`, `decision.created`, `decision.updated`, `decision.accepted`, `decision.rejected`, `decision.superseded`, `task.context_ref.added`, and `task.context_ref.removed`. Their changes contain IDs, paths, revisions, SHA-256 hashes, byte counts, and transaction IDs—not complete Markdown bodies or referenced source content. Current files, not events, remain authoritative.

## Storage and Git

```text
example-app/
├── tasker.yaml                    # human-editable workflow and relations
├── meta.json                      # next task/resource/decision numbers
├── PROJECT.md                     # project purpose and direction
├── .tasker.lock                   # stable lock target
├── resources/APP-R1-cli-design.md # managed/referenced resource frontmatter + catalog body
├── decisions/APP-D1-storage.md    # decision frontmatter + required sections
├── tasks/APP-1.json               # one authoritative task, including context_refs
├── users/pi-backend.json          # one file per local identity
└── changelog/<time>_<uuid>.json
```

Mutable managed files use same-directory atomic replacement. Changelog files are immutable and independently created. Normal updates therefore produce focused Git diffs: one task file changes and one event file is added. There is no hidden database or search index. Project directories can be copied, cloned, branched, merged, inspected, and manually edited.

Do not commit the lock's transient state as meaningful content; the stable empty `.tasker.lock` path itself is harmless. Task IDs are never reused, though a crash may leave a numeric gap.

## Validation

```sh
tasker validate -p APP -o json
```

Validation always returns `{ "valid", "errors", "warnings" }`. It checks typed schemas; task/user/resource/decision filenames and IDs; workflow and graph invariants; acceptance, narrative context, and `context_refs`; canonical frontmatter tags/timestamps/revisions; safe live sources; decision sections, lifecycle attribution, and bidirectional acyclic supersession; all three allocators; transaction artifacts; and changelog schema versions. Errors exit 5. A legacy project missing `PROJECT.md`, `resources/`, or `decisions/` remains valid and receives `project_knowledge_not_initialized` with an initialization suggestion; warnings exit 0 and validation performs no repair or initialization.

Knowledge frontmatter is YAML bounded by exact `---` lines and rejects unknown fields. IDs must match each filename's leading ID (`APP-R1[-slug].md` or `APP-D1[-slug].md`). Existing schema-v1 `meta.json` files default new counters to 1, and existing task files default `context_refs` to an empty array. Once a new counter or task link is persisted, older Tasker binaries with strict unknown-field handling may reject that file; this is the documented downgrade boundary.

## Complete agent flow

```sh
tasker list projects -o json
tasker ensure user "Pi Backend" -p APP --kind agent -o json
tasker next -p APP --as pi-backend -o json
tasker claim next -p APP --as pi-backend -o json
tasker get task APP-7 -o json
tasker dependency check APP-7 -o json
tasker acceptance list APP-7 -o json
tasker context add APP-7 "Implemented the first vertical slice" --kind progress --actor pi-backend
tasker context add APP-7 "Selected atomic file replacement" --kind decision --actor pi-backend
tasker acceptance check APP-7 AC-1 --actor pi-backend
tasker create task "Follow-up validation" -p APP --tag testing -o json
tasker dependency add APP-8 APP-7
tasker relation add APP-8 subtask_of APP-3
tasker transition APP-7 done --actor pi-backend -o json
tasker changelog --task APP-7 -o json
tasker validate -p APP -o json
```

## Development

```sh
mise run fmt
mise run clippy
mise run test
mise run test-pi   # Node 24+ and the local debug CLI in a temporary board
mise run check
mise run build
```

Coverage uses `cargo-llvm-cov` and is required to remain at or above 85% line coverage:

```sh
mise exec -- cargo install cargo-llvm-cov --locked
mise run coverage
```

CI runs the same threshold check and updates the coverage badge after successful pushes to `main`.

See [AGENTS.md](AGENTS.md) for repository rules.
