# Tasker in Pi

[Tasker](../README.md) · [Install](pi-installation.md)

The binary embeds a native [Pi extension](https://docs.pi.dev/latest/extensions), a small [setup skill](../skills/pi/tasker/SKILL.md) and a [version-aware research skill](../skills/pi/programmer-researcher/SKILL.md). The extension uses the local CLI. The web UI and MCP server are optional. A trusted Pi project and Pi 1.10 or later are required. No separate npm installation or background process is needed.

Follow [Install with Pi](../README.md#install-with-pi) to build the public release. The installer targets `~/.pi/agent`, honors `PI_CODING_AGENT_DIR` and accepts an absolute `PI_TASKER_BIN` for an existing executable. The Rust command `tasker pi install` also supports `--agent-dir`. Existing custom files are kept. Review differences and back up your changes before opting in to `tasker pi install --force`. Use `--extension-only` to keep a customized skill.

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
