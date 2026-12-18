# Install Tasker for Pi

The native Pi extension displays your task list, registers `/tasker` and calls the local Tasker CLI. The CLI contains the desktop web interface and the optional MCP server. The `tasker` skill helps with installation and repair. The `programmer-researcher` skill helps check version-specific technical guidance.

## Install from a repository link

Give Pi the [installation prompt in the README](../README.md#install-with-pi). Anyone can build the tagged source from GitHub with Cargo. The public route requires no private registry credentials. GitHub and the public package registries must be reachable for the first build.

### Check the machine

Use Git, Pi 1.10 or later, Node 24, stable Rust and a native linker. The commands below use mise. On macOS, check `xcode-select -p` and install the Command Line Tools if needed. On Windows, use the MSVC C++ build tools and Windows SDK. On Linux, install the compiler and linker for your distribution.

```sh
git --version
mise --version
mise exec -- pi --version
mise exec -- node --version
mise exec rust@stable -- cargo --version
```

### Build the public release

Add Cargo's bin directory (usually `~/.cargo/bin`) to PATH. From a trusted directory, build the tagged release and install the native extension and both skills. The first command alone installs the CLI, including the web UI.

```sh
mise exec rust@stable -- cargo install --locked --git https://github.com/applicationx/tasker --tag v0.1.4 --version =0.1.4 tasker
tasker pi install
tasker pi install --check
```

The [portable skill](../skills/pi/tasker/SKILL.md) runs this same GitHub build automatically when a compatible CLI is missing. Keep its `scripts/` directory with it.

### Verify the integration

In a trusted project with tools enabled, restart Pi or run `/reload`. Check `/tasker help` and `/tasker model`. You can inspect the commands before connecting a model. Use `/tasker web` inside a Tasker project to open the desktop board. The web server binds to loopback and starts only on request. Stop it with `tasker ui stop` from the same board root.

**Optional MCP.** From the installed skill directory (`~/.pi/agent/skills/tasker` by default), run `mise exec -- node scripts/setup.mjs --mcp` if you want Pi to register the stdio server with deferred tools. Run `mise exec -- pi mcp list` to check the connection. The native task list works independently. An existing disabled or different MCP entry requires manual review in `/mcp`.

## Choose models and thinking levels

New profiles inherit Pi's current model and thinking level. Use `pi --list-models` to find your local IDs. The examples below assume the corresponding providers are available. For a Codex subscription, sign in through `/login openai-codex` first. Planning with a remote provider can send project instructions, source excerpts and tool results to that provider and consume quota.

| Goal | Pi command |
| --- | --- |
| Inspect the active configuration | `/tasker model` |
| Use a dedicated planner for both planning commands | `/tasker model both openai-codex/gpt-6.3-astra high` |
| Change only the breakdown role | `/tasker model breakdown current medium` |
| Pin a coding model | `/tasker model code strata/qwen4-35b-a3b-ud-iq4_xs high` |
| Change coding effort while following Pi's model | `/tasker model code current medium` |
| Follow Pi's coding model and effort again | `/tasker model code reset` |
| Reset all roles | `/tasker model reset` |

Use a thinking level supported by the selected model. The coding override applies to explicit implementation commands. Ordinary prompts use Pi's current selection. Use `/tasker plan --current <goal>` to plan once with the current model. [Model routing and privacy](pi.md#model-routing-and-privacy) covers the context boundary.

## Try a project

1. Start with `/tasker plan Add a sign-in flow`. Answer the questions, then inspect `/tasker plan show`. Approve with `/tasker plan approve` or discard with `/tasker plan cancel`.
2. For a well-defined request, use `/tasker breakdown Add pagination to the orders endpoint`. The steps stay pending until you start work.
3. Use `/tasker run` to choose a story, changeset or single step. Start a story when you are ready to break it down against the current code.
4. Review the work with `/tasker summarize <id>`. Look up facts with `/tasker facts` and decisions with `/tasker decisions`. Use `/tasker fresh <plan-id>` at a session boundary and review the prepared message before sending it.

## Update or repair

The installer reuses a compatible executable. Check `tasker --version` and `tasker pi install --check` first. A custom `PI_TASKER_BIN` must be an absolute path. Check `PI_CODING_AGENT_DIR` when more than one profile exists.

If installed files differ, back up your profile and review local edits. To update the CLI, repeat the GitHub build above. To replace managed extension and skill files, run `tasker pi install --force` only after reviewing the differences. Then verify and reload. Keep credentials and model choices local to each computer. Copying a skill does not transfer your boards, sign-ins or model endpoints.
