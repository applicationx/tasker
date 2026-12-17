// Bootstrap on a trusted host. No shell, package checkout, global config edits or token on argv.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";

const home = homedir();
const windows = process.platform === "win32";
const mise = windows ? "mise.exe" : "mise";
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
  return parts[0] > 0 || parts[1] > 1 || (parts[1] === 1 && parts[2] >= 1);
}

function install() {
  if (args.has("--check")) throw new Error("Missing Tasker " + version + " or newer. Run setup.mjs without --check to install from AppX Nexus.");
  if (process.env.PI_TASKER_BIN) throw new Error("Update the selected PI_TASKER_BIN or unset it before installing.");
  const cargoEnv = { ...env, CARGO_REGISTRIES_APPX_INDEX: index };
  if (process.env.CARGO_REGISTRIES_APPX_TOKEN) {
    cargoEnv.CARGO_REGISTRIES_APPX_TOKEN = process.env.CARGO_REGISTRIES_APPX_TOKEN;
    cargoEnv.CARGO_REGISTRIES_APPX_CREDENTIAL_PROVIDER = "cargo:token";
  } else if (!cargoEnv.CARGO_REGISTRIES_APPX_CREDENTIAL_PROVIDER) {
    cargoEnv.CARGO_REGISTRIES_APPX_CREDENTIAL_PROVIDER = windows ? "cargo:wincred" :
      process.platform === "darwin" ? "cargo:macos-keychain" : "cargo:libsecret";
  }
  console.log("Installing Tasker", version, "from the AppX Nexus Cargo group using mise.");
  run(mise, ["exec", "rust@stable", "--", "cargo", "install", "--locked", "--registry", "appx",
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

if ([...args].some(arg => !["--check", "--mcp"].includes(arg))) throw new Error("Expected --check or --mcp.");
if (!isAbsolute(binary)) throw new Error("Use an absolute executable path.");
if (!supported()) install();
run(binary, ["changeset", "--help"]);
const verify = ["pi", "install", "--agent-dir", agent, "--extension-only", "-o", "json"];
if (!args.has("--check")) {
  const result = JSON.parse(run(binary, verify));
  console.log(result.written ? "Installed Pi extension." : "Pi extension already current.");
}
run(binary, [...verify, "--check"]);
if (args.has("--mcp")) mcp();
console.log(run(binary, ["--version"]).trim(), binary, "·", agent, "· run /reload and /tasker help");
