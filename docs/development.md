# Developing Tasker

[Tasker](../README.md) · [Install](pi-installation.md)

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

See [AGENTS.md](../AGENTS.md) for repository rules.
