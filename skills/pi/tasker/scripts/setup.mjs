// Run from a trusted checkout or the standalone skill. Never use a shell
// or put credentials on argv. A public build needs no private registry.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const home = homedir();
const windows = process.platform === "win32";
const mise = windows ? "mise.exe" : "mise";
const repository = "https://github.com/applicationx/tasker";
const index = "sparse+https://nexus.appx-labs.com/repository/cargo-group/";
const version = "0.1.1";
const args = new Set(process.argv.slice(2));
const agent = resolve(process.env.PI_CODING_AGENT_DIR || join(home, ".pi", "agent"));
const cargo = process.env.CARGO_INSTALL_ROOT || process.env.CARGO_HOME || join(home, ".cargo");
const binary = process.env.PI_TASKER_BIN || join(cargo, "bin", windows ? "tasker.exe" : "tasker");
const env = { ...process.env };
delete env.CARGO_REGISTRIES_APPX_TOKEN;
delete env.CARGO_REGISTRIES_APPX_HOSTED_TOKEN;

function run(exe, argv, options = {}) {
  const result = spawnSync(exe, argv, {
    cwd: home, windowsHide: true, env, stdio: ["ignore", "pipe", "inherit"], encoding: "utf8", ...options,
  });
  if (result.error || result.status !== 0) throw new Error(`${exe} failed (${result.error?.code || result.status}).`);
  return result.stdout || "";
}

function supported() {
  if (!existsSync(binary)) return false;
  const info = run(binary, ["--version"]).trim();
  if (!/^tasker \d+\.\d+\.\d+/.test(info)) throw new Error("Unrecognized tasker binary.");
  const parts = info.split(" ")[1].split(".").map(Number);
  const required = version.split(".").map(Number);
  for (const [i, minimum] of required.entries()) {
    if (parts[i] !== minimum) return parts[i] > minimum;
  }
  return true;
}

function install() {
  if (args.has("--check")) throw new Error("Missing Tasker " + version + " or newer. Run setup.mjs without --check to build from GitHub, or use --source in the Tasker checkout.");
  if (process.env.PI_TASKER_BIN) throw new Error("Update the selected PI_TASKER_BIN or unset it before installing.");
  const cargoEnv = { ...env };
  let source;
  if (args.has("--source")) {
    // Resolve from this script, never from an arbitrary project opened in Pi.
    const root = fileURLToPath(new URL("../../../../", import.meta.url));
    if (!existsSync(join(root, "Cargo.toml")) || !existsSync(join(root, "pi-tasker", "index.ts"))) {
      throw new Error("--source needs a trusted Tasker checkout. Omit it to use the GitHub release.");
    }
    source = ["--path", root];
    console.log("Building Tasker from the local checkout", root);
  } else if (args.has("--nexus")) {
    cargoEnv.CARGO_REGISTRIES_APPX_INDEX = index;
    // Leave the user's credential providers alone unless supplied a process token.
    if (process.env.CARGO_REGISTRIES_APPX_TOKEN) {
      cargoEnv.CARGO_REGISTRIES_APPX_TOKEN = process.env.CARGO_REGISTRIES_APPX_TOKEN;
      cargoEnv.CARGO_REGISTRIES_APPX_CREDENTIAL_PROVIDER = "cargo:token";
    }
    source = ["--registry", "appx"];
    console.log("Installing Tasker", version, "from the private AppX Cargo group.");
  } else {
    source = ["--git", repository, "--tag", "v" + version];
    console.log("Building the public Tasker release", "v" + version, "from", repository);
  }
  run(mise, ["exec", "rust@stable", "--", "cargo", "install", "--locked", ...source,
    "--version", "=" + version, "tasker"], { env: cargoEnv });
  if (!supported()) throw new Error("Check Cargo install.root and PI_TASKER_BIN.");
}

function mcp() {
  // Pi owns mcp.json. Never replace a server selected by the user.
  const path = join(agent, "mcp.json");
  const existing = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")).mcpServers?.tasker : undefined;
  if (existing) {
    if (existing.command !== binary || existing.args?.length !== 1 || existing.args[0] !== "mcp" || existing.enabled === false) {
      throw new Error("An existing Tasker MCP entry differs or is disabled. Review it in /mcp.");
    }
  } else {
    if (args.has("--check")) throw new Error("Tasker MCP has not been configured.");
    run(mise, ["exec", "--", "pi", "mcp", "add", "tasker", "--exposure", "deferred", "--", binary, "mcp"],
      { env: { ...env, PI_CODING_AGENT_DIR: agent } });
  }
  const probe = run(binary, ["mcp"], {
    stdio: ["pipe", "pipe", "inherit"],
    input: '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"tasker-setup","version":"1"}}}\n' +
      '{"jsonrpc":"2.0","method":"notifications/initialized"}\n{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}\n',
    timeout: 15000,
  });
  if (!probe.trim().split("\n").some(l => JSON.parse(l).result?.tools?.length)) throw new Error("Tasker MCP probe failed.");
  console.log("Tasker MCP stdio tools available. Check /mcp after reloading.");
}

const flags = ["--check", "--mcp", "--source", "--nexus", "--extension-only"];
if ([...args].some(arg => !flags.includes(arg))) throw new Error("Expected " + flags.join(", "));
if (args.has("--source") && args.has("--nexus")) throw new Error("Choose one install source.");
if (!isAbsolute(binary)) throw new Error("Use an absolute executable path.");
if (!supported()) install();
run(binary, ["changeset", "--help"]);
const verify = ["pi", "install", "--agent-dir", agent, "-o", "json"];
if (args.has("--extension-only")) verify.push("--extension-only");
if (!args.has("--check")) {
  const result = JSON.parse(run(binary, verify));
  console.log(result.written ? "Installed Tasker for Pi." : "Tasker for Pi already current.");
}
run(binary, [...verify, "--check"]);
if (args.has("--mcp")) mcp();
console.log(run(binary, ["--version"]).trim(), binary, "·", agent, "· run /reload and /tasker help");
