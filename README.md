![Tasker — fast, local, CLI-first, and AI-ready](docs/assets/tasker-header.png)

# Tasker

[![CI](https://github.com/applicationx/tasker/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/applicationx/tasker/actions/workflows/ci.yml)
[![Test coverage](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2Fapplicationx%2Ftasker%2Fcoverage-badge%2Fcoverage.json)](https://github.com/applicationx/tasker/actions/workflows/ci.yml)

Tasker keeps tasks, decisions and project notes in local files. Plan in [Pi](https://pi.dev/), work from the CLI and follow progress on a desktop board. They all read the same files.

## Install with Pi

Paste this into Pi on a new computer.

```text
Install Tasker from https://github.com/applicationx/tasker.
Follow docs/pi-installation.md. Install the CLI, native Pi extension
and both skills. Verify the installation. Keep my existing boards,
model choices, credentials and custom files. Leave MCP unchanged.
```

[Installation guide](docs/pi-installation.md) · [CLI quickstart](docs/cli.md#quickstart) · [Other agents](docs/agents.md)

Run `/reload` in Pi, then `/tasker help`. Tasker uses Pi’s current model and thinking level by default. To use a different planner, choose an ID from `pi --list-models`.

```text
/tasker model both openai-codex/gpt-6.3-astra high
```

This example changes `plan` and `breakdown`. Coding stays on your current model. A remote planner can see project excerpts and use your subscription. [Model settings and privacy](docs/pi.md#model-routing-and-privacy)

## From a request to verified work

![Plan a request with open questions or break down a clear goal. A changeset keeps the steps, checks and decisions together.](docs/assets/tasker-flow.svg)

| What you need | In Pi |
| --- | --- |
| Clarify scope before saving a plan | `/tasker plan Add sign-in to the customer portal` |
| Split a clear request into pending steps | `/tasker breakdown Add pagination to the orders API` |
| Choose a story, changeset or single step | `/tasker run` |
| Review checks, decisions and linked commits | `/tasker summarize ORD-R1` |

[Pi commands](docs/pi.md) · [CLI walkthrough](docs/walkthrough.md) · [Qwen4 evaluation](docs/qwen4-results.md)

## See what is blocking work

Open `/tasker web` or run `tasker ui start --open`. Solid arrows show blockers. Dashed arrows show completed prerequisites. Select a linked task ID to jump to it.

[![Desktop board with active and satisfied dependencies between payment tasks](docs/assets/tasker-board.png)](docs/desktop.md)

[Desktop board](docs/desktop.md) · [Storage and Git](docs/cli.md#storage-and-git) · [Contributing](docs/development.md)
