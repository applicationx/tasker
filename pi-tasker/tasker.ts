import { execFile } from "node:child_process";
import { evidenceLines, parseProgress, type Evidence } from "./git.ts";
import { createHash } from "node:crypto";
import { existsSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, normalize, resolve } from "node:path";
import { promisify } from "node:util";

export const guideLimit = 600;
export const checkLimit = 260;
export type RecordRef = { tags?: string[]; id: string; title: string; revision: number; status: string };
export type Decision = RecordRef & {
  scope: "linked" | "project"; superseded_by?: string; content?: string;
};
type State = { terminal: boolean; dependency_satisfied: boolean; label: string };
export type Workflow = {
  initial_state: string; claim_state: string; states: Record<string, State>; transitions: Record<string, string[]>;
};
type Project = { prefix: string; path: string; name: string };
type Task = {
  id: string; type: string; header: string; state: string; revision: number; assignee?: string;
  description: string; acceptance_criteria: { completed: boolean; text: string }[];
  context_refs: { kind: string; id: string; role?: string }[]; context: { kind: string; message: string }[];
};
export type Story = Task;
export type StoryInput = { title: string; description?: string; criteria?: string[] };
export type Step = Pick<Task, "id" | "header" | "state" | "revision" | "assignee"> & {
  dependencies: string[]; blocked_by: string[]; remaining: number; progress?: string; expectation?: string | null; guide?: string | null; git?: Evidence;
};
export type Summary = {
  id: string; status: string; title: string; total: number; done: number; active: number;
  closed: number; facts: number; stories: string[];
};
export type Plan = Summary & {
  actor?: string; brief?: string; workflow: Workflow; items: Step[]; references: RecordRef[]; decisions: Decision[];
};

const run = promisify(execFile);
const exe = process.platform === "win32" ? "tasker.exe" : "tasker";
const local = join(process.env.CARGO_INSTALL_ROOT || process.env.CARGO_HOME || join(homedir(), ".cargo"), "bin", exe);
const actor = "pi-agent";
const controls = /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g;

export function line(s: string, length = 140): string {
  const clean = s.replace(controls, " ").replace(/\s+/g, " ").trim();
  return clean.length <= length ? clean : clean.slice(0, length - 1) + "…";
}

export function sensitive(text: string) {
  return /(?:password|passwd|secret|api[-_ ]?key|token|lösenord)\s*[:=]\s*\S|bearer\s+\S+|-----BEGIN [\w ]*PRIVATE KEY|(?:gh[pousr]_|github_pat_|sk-)[a-zA-Z0-9_-]{16,}|:\/\/[^/\s:]+:[^/\s]+@/i.test(text);
}

export function checked(s: string | undefined, length = 140): string {
  const text = s?.trim();
  if (!text || text.length > length || text.match(controls)) {
    throw new Error(`Provide one line of 1–${length} characters.`);
  }
  if (sensitive(text)) {
    throw new Error("Possible secret. Save only a non-sensitive reference.");
  }
  return text;
}

function canonical(p: string) {
  const path = normalize(realpathSync.native(p)).replace(/^\\\\\?\\/, "");
  return process.platform === "win32" ? path.toLowerCase() : path;
}

export function workspace(cwd: string) {
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    if (existsSync(join(dir, ".git")) || existsSync(join(dir, ".tasker"))) return canonical(dir);
    if (dir === dirname(dir)) return canonical(cwd);
  }
}

function digest(key: string) {
  return createHash("sha256").update(key).digest("hex").slice(0, 8).toUpperCase();
}

// Keep the main checkout's existing identity. A linked checkout has a .git
// file. Let Git resolve its common directory, including relative gitdirs.
// A submodule has its own gitdir and must not share the parent board.
export async function sharedWorkspace(key: string) {
  const marker = join(key, ".git");
  if (!existsSync(marker) || !statSync(marker).isFile()) return key;
  const { stdout } = await run("git", ["-C", key, "rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"],
    { windowsHide: true, timeout: 5000, encoding: "utf8" });
  const [own, common] = stdout.trim().split(/\r?\n/).map(canonical);
  if (!common || own === common) return key;
  return basename(common) === ".git" ? dirname(common) : common;
}

function sameTitle(a: string, b: string) {
  return a.toLowerCase().trim() === b.toLowerCase().trim();
}

function active(plan: Plan, step: Step) {
  return step.state === plan.workflow.claim_state && !plan.workflow.states[step.state]?.terminal;
}

export function current(plan?: Plan) {
  return plan?.items.find(s => active(plan, s) && s.assignee === (plan.actor || actor));
}

export function finished(plan: Summary) {
  return plan.status === "archived" || plan.total === plan.done + plan.closed;
}

// Use the very same eligibility check for menu choices and claims.
export function available(plan: Plan, id?: string): Step | undefined {
  if (finished(plan)) return;
  const pinned = current(plan);
  if (pinned) return !id || pinned.id === id ? pinned : undefined;
  if (plan.items.some(t => active(plan, t))) return;
  return plan.items.find(s => (!id || s.id === id) && !s.blocked_by.length &&
    !plan.workflow.states[s.state]?.terminal && (!s.assignee || s.assignee === (plan.actor || actor)) &&
    plan.workflow.transitions[s.state]?.includes(plan.workflow.claim_state));
}

/** All I/O goes through one-shot Tasker commands. No shell, transcript copy or second store. */
export class Board {
  readonly cwd: string;
  readonly key: string;
  readonly bin: string;
  root = "";
  prefix = "";
  path = "";
  private desired?: string;
  private identity = actor;
  private projectKey = "";

  constructor(cwd: string) {
    this.cwd = cwd;
    this.key = workspace(cwd);
    const bin = process.env.PI_TASKER_BIN;
    if (bin && !isAbsolute(bin)) throw new Error("PI_TASKER_BIN must be an absolute executable path.");
    this.bin = bin || (existsSync(local) ? local : exe);
  }

  private async invoke<T>(args: string[], signal?: AbortSignal): Promise<T> {
    try {
      const pending = run(this.bin, ["-o", "json", ...args], {
        cwd: this.cwd, windowsHide: true, timeout: 15000, signal, encoding: "utf8", maxBuffer: 8 * 1024 * 1024,
      });
      // Several Tasker knowledge commands accept an optional body over stdin.
      // No input here. Close the pipe so an interactive Pi session never hangs.
      pending.child.stdin?.end();
      const { stdout } = await pending;
      return JSON.parse(stdout) as T;
    } catch (e) {
      const err = e as Error & { stderr?: string; code?: string };
      let message = err.code === "ENOENT" ? "Install Tasker and set PI_TASKER_BIN." : "Check tasker changeset --help and the selected project.";
      try { message = JSON.parse(err.stderr || "{}").error?.message || message; } catch { /* never echo raw process args */ }
      throw new Error(signal?.aborted ? "Tasker interrupted. Refresh before retrying." : line(message, 220));
    }
  }

  /** Resolve one project in the effective root. Never fall through to a registered namesake. */
  async open(write = false): Promise<boolean> {
    if (this.path) return true;
    if (!this.root) {
      const config = await this.invoke<{ projects_root: string; root_source: string }>(["config", "show"]);
      // Only a global/shared root needs a common identity. A versioned
      // .tasker board belongs to the checkout and travels with its files.
      this.projectKey = config.root_source === "workspace" ? this.key : await sharedWorkspace(this.key);
      if (this.projectKey !== this.key) this.identity = actor + "-" + digest(this.key).toLowerCase();
      this.root = resolve(this.cwd, config.projects_root);
      const scoped = process.env.TASKER_PROJECT?.trim();
      const hash = digest(this.projectKey);
      this.desired = scoped || (config.root_source === "workspace" ? undefined : "P" + hash);
      this.prefix = "P" + hash;
    }
    const projects = () => this.invoke<Project[]>(["--root", this.root, "list", "projects"]);
    const rows = await projects();
    const localProject = rows.find(row => {
      const rel = canonical(this.cwd);
      const path = canonical(row.path);
      return rel === path || rel.startsWith(path + (process.platform === "win32" ? "\\" : "/"));
    });
    let row = this.desired ? rows.find(r => sameTitle(r.prefix, this.desired!) ||
      r.name === this.desired || r.path === this.desired) : undefined;
    if (!process.env.TASKER_PROJECT) {
      row = localProject || row || (!this.desired && rows.length === 1 ? rows[0] : undefined);
      if (!row && !this.desired && rows.length > 1) throw new Error("Select one board project with TASKER_PROJECT.");
    } else if (!row) {
      throw new Error("TASKER_PROJECT is missing from this board. Check TASKER_ROOT and the project prefix.");
    }
    if (!row && !write) return false;
    if (!row) {
      const name = "Pi " + line(basename(this.projectKey) || "workspace", 46) + " " + this.prefix;
      try {
        row = await this.invoke<Project>(["--root", this.root, "create", "project", name, "--prefix", this.prefix, "--actor", this.identity]);
      } catch (e) {
        row = (await projects()).find(p => p.prefix === this.prefix);
        if (!row) throw e;
      }
    }
    this.path = canonical(row.path);
    this.prefix = row.prefix;
    return true;
  }

  private call<T>(args: string[], signal?: AbortSignal) {
    if (!this.path) throw new Error("No board selected.");
    return this.invoke<T>(["--root", this.root, "-p", this.path, "--actor", this.identity, ...args], signal);
  }

  id(id: string, marker = "") {
    const upper = id.trim().toUpperCase();
    if (!new RegExp(`^${this.prefix}-${marker}[1-9][0-9]*$`).test(upper)) throw new Error("Select an ID from the current project.");
    return upper;
  }

  web() {
    return this.invoke<{ url?: string }>(["--root", this.root, "ui", "start", "--open"]);
  }

  history(story?: string, limit = 100, offset = 0) {
    return this.call<Summary[]>(["changeset", "list", ...(story ? ["--story", this.id(story)] : []),
      "--limit", String(limit), "--offset", String(offset)]);
  }

  async show(id: string) {
    const plan = await this.call<Plan>(["changeset", "show", this.id(id, "R")]);
    for (const step of plan.items) {
      if (!step.progress) continue;
      const { proof, git } = parseProgress(step.progress);
      step.progress = proof;
      step.git = git;
    }
    return { ...plan, actor: this.identity };
  }

  async workflow() {
    return (await this.call<{ workflow: Workflow }>(["get", "project", this.path])).workflow;
  }

  task(id: string) {
    return this.call<Task>(["get", "task", this.id(id)]);
  }

  async story(id: string) {
    const story = await this.task(id);
    if (story.type !== "story") throw new Error("Choose a user story.");
    return story;
  }

  stories(limit = 100, offset = 0) {
    return this.call<Story[]>(["list", "tasks", "--type", "story", "--full", "--limit", String(limit), "--offset", String(offset)]);
  }

  async backlog(input: StoryInput[], signal?: AbortSignal, decision?: string) {
    const batch = input.map(s => ({
      title: checked(s.title), description: s.description ? checked(s.description, 650) : "",
      criteria: s.criteria?.map(c => checked(c, 220)) || [],
    }));
    const rows: Story[] = [];
    let page: Story[];
    do {
      page = await this.stories(100, rows.length);
      rows.push(...page);
    } while (page.length === 100);
    if (decision) {
      this.id(decision, "D");
      for (const story of batch) {
        const match = rows.find(r => sameTitle(r.header, story.title));
        if (match && (!match.context_refs.some(r => r.id === decision) || match.description !== story.description ||
            JSON.stringify(match.acceptance_criteria.map(c => c.text)) !== JSON.stringify(story.criteria))) {
          throw new Error("Existing story " + match.id + " has a different scope. Choose a distinct title.");
        }
      }
    }
    const created: Story[] = [];
    for (const story of batch) {
      const existing = rows.find(r => sameTitle(r.header, story.title));
      if (existing) { created.push(existing); continue; }
      const result = await this.call<Story>(["create", "task", "--type", "story",
        ...(decision ? ["--context-ref=" + decision + ":constrained_by"] : []),
        ...story.criteria.map(c => "--acceptance-criterion=" + c),
        "--description=" + story.description, "--", story.title], signal);
      rows.push(result);
      created.push(result);
    }
    return created;
  }

  async plan(title: string, steps: string[], after: string[], parent?: string, signal?: AbortSignal, brief?: string, decision?: string, expectations: string[] = [], guides: string[] = []) {
    const name = checked(title);
    const labels = steps.map(s => checked(s));
    if (!labels.length || new Set(labels).size !== labels.length) throw new Error("Provide distinct steps.");
    const args = ["changeset", "create", ...labels.map(s => "--step=" + s), ...after.map(e => "--after=" + e)];
    const checks = expectations.map(text => checked(text, checkLimit));
    if (checks.length && checks.length !== labels.length) throw new Error("Provide an expectation for every step.");
    args.push(...checks.map(text => "--expect=" + text));
    const details = guides.map(text => checked(text, guideLimit));
    if (details.length && details.length !== labels.length) throw new Error("Provide a guide for every step.");
    args.push(...details.map(text => "--guide=" + text));
    if (brief) args.push("--brief=" + checked(brief, 600));
    if (decision) args.push("--decision=" + this.id(decision, "D"));
    const prior = (await this.history(parent)).find(p => !finished(p) && sameTitle(p.title, name) &&
      (parent ? p.stories.includes(parent) : !p.stories.length));
    if (prior) {
      const match = await this.show(prior.id);
      if (match.items.some(t => active(match, t) && t.assignee !== this.identity)) {
        throw new Error("Another worker owns the active step. Choose a separate scope.");
      }
      if (match.items.length === labels.length && match.items.every((t, i) => sameTitle(t.header, labels[i]) &&
          (t.expectation || "") === (checks[i] || "") && (t.guide || "") === (details[i] || "")) &&
          (match.brief || "") === (brief || "") && (!decision || match.decisions.some(d => d.id === decision))) return match;
      throw new Error("An open changeset has this title with a different scope. Use a more specific title or ask to resume it.");
    }
    if (after.some(edge => {
      const match = /^(\d+):(\d+)$/.exec(edge);
      return !match || Number(match[1]) > labels.length || Number(match[2]) < 1 || Number(match[2]) >= Number(match[1]);
    })) throw new Error("Use after=[\"2:1\"] for a dependency on an earlier step.");
    if (parent) {
      let story = await this.story(parent);
      const workflow = await this.workflow();
      if (workflow.states[story.state]?.terminal) throw new Error("Story closed. Reopen it explicitly first.");
      if (story.state !== workflow.claim_state || story.assignee !== this.identity) {
        story = await this.call<Story>(["claim", story.id, "--as", this.identity, "--if-revision", String(story.revision)], signal);
      }
      args.push("--story", story.id, "--if-revision", String(story.revision));
    }
    const plan = await this.call<{ id: string }>([...args, "--", name], signal);
    return this.show(plan.id);
  }

  async start(plan: Plan, id?: string, signal?: AbortSignal) {
    if (finished(plan)) return plan;
    const pinned = current(plan);
    if (pinned && (!id || id === pinned.id)) return plan;
    if (pinned) throw new Error("Finish the current task before starting another.");
    const next = available(plan, id);
    if (!next) {
      if (id) throw new Error("Task unavailable, assigned or blocked.");
      return plan;
    }
    await this.call(["claim", next.id, "--as", this.identity, "--if-revision", String(next.revision)], signal);
    return this.show(plan.id);
  }

  async progress(plan: Plan, id: string, proof: string, complete: boolean, signal?: AbortSignal,
    options: { only?: boolean; checked?: boolean; git?: Evidence } = {}) {
    const step = current(plan);
    if (!step || step.id !== this.id(id) || finished(plan)) throw new Error("Use the current task ID. Refresh status.");
    const states = plan.workflow.states;
    const targets = plan.workflow.transitions[step.state]?.filter(s => states[s]?.terminal && states[s].dependency_satisfied) || [];
    const tick = complete && !!step.expectation && step.remaining === 1;
    if (tick && !options.checked) {
      throw new Error("Verify the expected step result with a test or build before done. If manual verification is required, leave a note and stop.");
    }
    if (complete && ((step.remaining && !tick) || step.blocked_by.length || targets.length !== 1)) {
      throw new Error("Check acceptance, dependencies or ambiguous workflow. No automatic transition.");
    }
    const note = checked(proof, 420) + evidenceLines(options.git ?? step.git);
    const result = await this.call<Task>(["context", "add", step.id, "--kind", "progress",
      "--if-revision", String(step.revision), "--", note], signal);
    if (!complete) return this.show(plan.id);
    const verified = tick ? await this.call<Task>(["acceptance", "check", step.id, "AC-1",
      "--if-revision", String(result.revision)], signal) : result;
    await this.call(["transition", step.id, targets[0], "--if-revision", String(verified.revision)], signal);
    const next = await this.show(plan.id);
    return options.only ? next : this.start(next, undefined, signal);
  }

  async add(plan: Plan, title: string, signal?: AbortSignal) {
    const label = checked(title);
    if (plan.status === "archived") throw new Error("Select an active changeset.");
    if (!plan.items.some(s => sameTitle(s.header, label))) {
      const links = plan.stories.flatMap(id => ["--parent", id]);
      if (links.length > 2) throw new Error("Choose one story using the CLI.");
      const decisions = plan.decisions.filter(d => d.scope === "linked" && d.status === "accepted");
      await this.call(["create", "task", "--context-ref", plan.id + ":implements", ...links,
        ...decisions.flatMap(d => ["--context-ref", d.id + ":constrained_by"]), "--", label], signal);
    }
    return this.start(await this.show(plan.id), undefined, signal);
  }

  facts(query = "", limit = 30) {
    return this.call<RecordRef[]>(["changeset", "facts", "--limit", String(limit), ...(query ? ["--", query] : [])]);
  }

  async fact(text: string, plan?: Plan, signal?: AbortSignal) {
    const title = checked(text, 155);
    const existing = (await this.facts(title)).find(f => sameTitle(f.title, title));
    if (existing && (!plan || plan.references.some(r => r.id === existing.id))) return existing;
    const tags = plan ? ["--tag", "cs-" + plan.id.toLowerCase()] : [];
    return this.call<RecordRef>(["create", "resource", "--kind", "reference", "--tag", "fact",
      "--status", "active", "--exclude-from-project-brief", ...tags, "--", title], signal);
  }

  decisions(query = "", limit = 100) {
    return this.call<Decision[]>(query
      ? ["search", "decisions", "--limit", String(limit), "--", query]
      : ["list", "decisions", "--limit", String(limit)]);
  }

  async relevant(story?: Story) {
    const all = await this.decisions("", 10000);
    const ids = new Set(story?.context_refs.filter(r => r.kind === "decision").map(r => r.id));
    const byId = new Map(all.map(d => [d.id, d]));
    for (const id of ids) {
      const replacement = byId.get(id)?.superseded_by;
      if (replacement) ids.add(replacement);
    }
    return all.filter(d => ids.has(d.id) || (d.scope === "project" && d.status === "accepted"));
  }

  decision(id: string) {
    return this.call<Decision>(["get", "decision", this.id(id, "D")]);
  }

  // Only the explicit /tasker plan approve handler calls this path. A retry can
  // finish linking the exact same proposal, never accept an edited decision.
  async scopeDecision(title: string, body: string, id?: string) {
    const name = checked(title);
    if (sensitive(body) || body.length > 9600 || /[\0\x1b]/.test(body)) throw new Error("Unsafe or excessive scope.");
    if (!id) return this.call<Decision>(["create", "decision", "--scope", "linked", "--content", body, "--", name]);
    const prior = await this.decision(id);
    if (prior.scope !== "linked" || prior.title !== name || prior.content?.trim() !== body.trim() ||
        !["proposed", "accepted"].includes(prior.status)) throw new Error("Decision changed. Check " + id + " before continuing.");
    return prior;
  }

  async propose(title: string, reason: string, plan?: Plan, story?: Story, signal?: AbortSignal) {
    const choice = checked(title, 520);
    const name = line(choice.split(/(?<=[.!?])\s+/)[0], 135);
    const why = checked(reason, 450);
    const parent = story || (plan?.stories[0] ? await this.story(plan.stories[0]) : undefined);
    const targets = parent ? [parent] : plan?.items || [];
    const scope = targets.length ? "linked" : "project";
    const context = line(parent?.header || plan?.title || this.prefix);
    const body = [
      "# Context", context, "# Options considered", "No alternatives recorded.",
      "# Decision", choice, "# Rationale", why, "# Consequences", "No further consequences recorded.",
    ].join("\n\n") + "\n";
    const prior = (plan?.decisions || await this.relevant(parent)).find(d =>
      d.scope === scope && sameTitle(d.title, name) && ["proposed", "accepted"].includes(d.status));
    if (prior) return prior;
    const result = await this.call<Decision>(["create", "decision", "--scope", scope, "--content", body, "--", name], signal);
    try {
      for (const task of targets) {
        await this.call(["context-ref", "add", task.id, result.id, "--role", "constrained_by",
          "--if-revision", String(task.revision)], signal);
      }
    } catch {
      throw new Error(`${result.id} saved but not fully linked. Check context-ref before retrying.`);
    }
    return result;
  }

  // Only called by a user slash command. The model can propose, never approve via this tool.
  async accept(decision: Decision) {
    return this.invoke<Decision>(["--root", this.root, "-p", this.path, "decision", "accept", decision.id,
      "--if-revision", String(decision.revision)]);
  }
}
