// Optional local Git evidence. Never stage, fetch or create a commit.
// Existing progress entries can carry these short trailers, so old clients
// can still read a board. File contents and commit messages are never saved.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { lstat, readFile, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const maxFiles = 16;
const safePath = (name: string) => /^[\p{L}\d_. /-]{1,180}$/u.test(name) &&
  !isAbsolute(name) && !/(?:^|\/)\.|credential|secret|passwd|password|token|keychain/i.test(name) &&
  !name.includes("//") && name.trim() === name;

type Files = Map<string, string[]>;
export type Evidence = { base: string; files: Files; commits: string[] };
export type Match = { hash: string; subject: string; kind: "id" | "content" | "possible" | "saved"; target: string };

export function parseProgress(note = "") {
  const [proof, ...trailers] = note.split(/\r?\n/);
  const base = trailers[0]?.match(/^Git-Base: (\w+)$/)?.[1];
  if (!base || (!oid.test(base) && base !== "unborn")) return { proof: note };
  const git: Evidence = { base, files: new Map(), commits: [] };
  for (const row of trailers.slice(1)) {
    const [, hash] = row.match(/^Git-Commit: (\w+)$/) || [];
    if (hash && oid.test(hash) && git.commits.length < 20) git.commits.push(hash);
    const [, ids, name] = row.match(/^Git-File: ([0-9a-f,]+) (.+)$/) || [];
    if (!ids || !name || git.files.size >= maxFiles || !safePath(name)) continue;
    const values = ids.split(",");
    if (values.length <= 2 && values.every(v => oid.test(v))) git.files.set(name, values);
  }
  return { proof, git };
}

export function evidenceLines(git?: Evidence) {
  if (!git) return "";
  return "\n" + [
    "Git-Base: " + git.base,
    ...git.commits.slice(0, 20).map(hash => "Git-Commit: " + hash),
    ...[...git.files].slice(0, maxFiles).map(([name, hashes]) => "Git-File: " + hashes.join(",") + " " + name),
  ].join("\n");
}

async function git(root: string, args: string[]) {
  if (process.env.PI_TASKER_GIT === "0" || !existsSync(join(root, ".git"))) return;
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_NO_LAZY_FETCH: "1", GIT_OPTIONAL_LOCKS: "0", GIT_NO_REPLACE_OBJECTS: "1" };
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE"]) delete (env as NodeJS.ProcessEnv)[key];
  try {
    const result = await run("git", ["--no-pager", "-c", "core.fsmonitor=false", "-c", "log.showSignature=false", ...args],
      { cwd: root, env, windowsHide: true, timeout: 3500, maxBuffer: 3 * 1024 * 1024, encoding: "utf8" });
    return result.stdout;
  } catch { return; }
}

export async function head(root: string) {
  const value = (await git(root, ["rev-parse", "--verify", "HEAD^{commit}"]))?.trim();
  if (value && oid.test(value)) return value;
  if (await git(root, ["symbolic-ref", "-q", "HEAD"])) return "unborn";
}

async function fingerprint(root: string, name: string, algorithm: string) {
  if (!safePath(name)) return;
  try {
    const file = join(root, name);
    const stat = await lstat(file);
    if (!stat.isFile() || stat.size > 2_000_000) return;
    const location = relative(root, await realpath(file));
    if (isAbsolute(location) || location.startsWith("..")) return;
    const raw = await readFile(file);
    if (raw.includes(0)) return;
    const hash = (data: Buffer) => createHash(algorithm).update("blob " + data.length + "\0").update(data).digest("hex");
    const result = [hash(raw)];
    const text = raw.toString("utf8");
    // Match Git's common line-ending normalization without invoking clean filters.
    if (text.includes("\r\n") && !text.includes("\uFFFD")) result.push(hash(Buffer.from(text.replaceAll("\r\n", "\n"))));
    return result;
  } catch { return; }
}

export async function byContent(root: string, target: string, entry: Evidence, tip: string): Promise<Match[] | undefined> {
  const { base, files } = entry;
  if (!files.size || base === tip || tip === "unborn") return [];
  if (!oid.test(tip) || (base !== "unborn" && !oid.test(base))) return;
  const range = base === "unborn" ? tip : base + ".." + tip;
  const log = await git(root, ["log", "--raw", "--no-abbrev", "--no-renames", "--no-textconv", "--no-ext-diff",
    "-z", "--format=%x00G%H%x00%s%x00", "-n", "200", range, "--", ...[...files.keys()].map(p => ":(literal)" + p)]);
  if (log === undefined) return;
  const fields = log.split("\0");
  const matches: Match[] = [];
  let row: Match | undefined;
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i].trimStart();
    if (field.startsWith("G") && oid.test(field.slice(1))) {
      row = { hash: field.slice(1), subject: fields[++i] || "", target, kind: "possible" };
      matches.push(row);
    } else if (row && field.startsWith(":")) {
      const after = field.split(" ")[3];
      const path = fields[++i];
      if (files.get(path)?.includes(after)) row.kind = "content";
    }
  }
  // An unrelated subsequent edit of a file is not another hit for this step.
  const verified = matches.filter(m => m.kind === "content");
  return verified.length ? verified : matches.slice(-2);
}

export async function byId(root: string, ids: string[], tip: string): Promise<Match[] | undefined> {
  if (!oid.test(tip) || !ids.length) return [];
  const selected = new Set(ids);
  if (ids.some(id => !/^[A-Z][A-Z0-9]{1,9}-R?[1-9]\d*$/.test(id))) return;
  const out: Match[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const args = ids.slice(i, i + 100).map(id => "--grep=" + id);
    const log = await git(root, ["log", "-z", "--format=%H%x00%s%x00%B", "-n", "250", "--fixed-strings", "-i", ...args, tip, "--"]);
    if (log === undefined) return;
    const fields = log.split("\0");
    for (let n = 0; n + 2 < fields.length; n += 3) {
      const hash = fields[n];
      if (!oid.test(hash)) continue;
      const mentions = fields[n + 2].toUpperCase().match(/(?<![A-Z0-9_-])[A-Z][A-Z0-9]{1,9}-R?[1-9]\d*(?![A-Z0-9_-])/g) || [];
      for (const target of new Set(mentions)) {
        if (selected.has(target)) out.push({ hash, subject: fields[n + 1], kind: "id", target });
      }
    }
  }
  return out;
}

// Start this promise when the actual step is selected, before the next provider turn.
export class GitCapture {
  root: string;
  cwd: string;
  base: Promise<string | undefined>;
  previous?: Evidence;
  readonly observed = new Set<string>();

  constructor(root: string, cwd: string, previous?: Evidence) {
    this.root = root;
    this.cwd = cwd;
    this.previous = previous;
    this.base = previous ? Promise.resolve(previous.base) : head(root);
  }

  // A commit made by Pi can include work outside write/edit. Git's own
  // result and HEAD must agree. Never derive attribution from timing alone.
  async observe(command: unknown, output: { type: string; text?: string }[]) {
    if (typeof command !== "string" || !/^\s*git(?:\.exe)?\s+commit(?:\s|$)/i.test(command) ||
        /[|;&\x60\n\r<>]/.test(command)) return;
    const text = output.find(part => part.type === "text")?.text || "";
    const match = /^\[[^\]\r\n]+ ([0-9a-f]{7,64})\] /m.exec(text);
    if (!match) return;
    const tip = await head(this.root);
    if (tip && tip !== await this.base && tip.startsWith(match[1])) this.observed.add(tip);
  }

  async checkpoint(id: string, files: Set<string>): Promise<Evidence | undefined> {
    const base = await this.base;
    if (!base) return;
    const tip = await head(this.root);
    if (!tip) return this.previous;
    const evidence = { base, files: new Map(this.previous?.files), commits: [...new Set([...this.observed, ...this.previous?.commits || []])] };
    const algorithm = (tip === "unborn" ? base : tip).length === 64 ? "sha256" : "sha1";
    for (const path of [...files].slice(-maxFiles)) {
      const name = relative(this.root, resolve(this.cwd, path)).replaceAll("\\", "/");
      const hashes = await fingerprint(this.root, name, algorithm);
      if (hashes) evidence.files.set(name, hashes);
    }
    if (base !== tip && tip !== "unborn") {
      const [explicit, changed] = await Promise.all([byId(this.root, [id], tip), byContent(this.root, id, evidence, tip)]);
      const hits = [...explicit || [], ...changed || []].filter(m => m.kind !== "possible").map(m => m.hash);
      evidence.commits = [...new Set([...hits, ...evidence.commits])].slice(0, 20);
    }
    if (!evidence.commits.length && !evidence.files.size) return;
    this.previous = evidence;
    this.observed.clear();
    return evidence;
  }
}

// Report only the paths observed for this step. Never attribute all dirty
// files in the checkout to whichever step happens to be selected.
export async function outstanding(root: string, entry: Evidence, tip: string) {
  const paths = [...entry.files.keys()];
  if (!paths.length || tip === "unborn") return paths;
  if (!oid.test(tip)) return;
  const list = await git(root, ["ls-tree", "-r", "-z", tip, "--", ...paths.map(p => ":(literal)" + p)]);
  if (list === undefined) return;
  const remaining = new Set(paths);
  for (const field of list.split("\0")) {
    const [, hash, path] = field.match(/^\d+ blob (\w+)\t(.+)$/) || [];
    if (path && entry.files.get(path)?.includes(hash)) remaining.delete(path);
  }
  return [...remaining];
}
