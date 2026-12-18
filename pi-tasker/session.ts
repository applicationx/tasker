import { watch, type FSWatcher } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Board, current, finished, line, type Plan, type Story } from "./tasker.ts";
import type { Planner } from "./models.ts";
import type { Discussion } from "./planning.ts";
import { DocumentVersions } from "./research.ts";
import { GitCapture } from "./git.ts";
import { Checkpoint } from "./checkpoint.ts";
import { RunTree } from "./run-tree.ts";
import { chooseRun, widget, type Display } from "./widget.ts";
import { amended, entry, link, type Scope } from "./scope.ts";
import { handoff, type Mode } from "./context.ts";

type Selection = { key: string; project: string; path: string; plan?: string; focus?: string; scope?: Scope; dialog?: Discussion; display: Display; enabled: boolean };

export class Session {
  readonly board: Board;
  readonly pi: ExtensionAPI;
  readonly planner: Planner;
  plan?: Plan;
  dialog?: Discussion;
  backlog?: Story[];
  display: Display = "list";
  enabled = true;
  working = false;
  recovered = false;
  reminded = false;
  verifiedStep?: string;
  stale = false;
  restored = false;
  mode: Mode = "off";
  request?: { mode: Mode; override?: string; story?: string; scope?: string; only?: string; revision?: number };
  only?: string;
  readonly viewed = new Set<number>();
  readonly docs = new DocumentVersions();
  focus = "";
  pendingFocus = "";
  requested = "";
  scope: Scope = {};
  memory = "";
  hasHandoff = false;
  workObserved = false;
  inspected = false;
  offered?: { id: string; revision: number };
  story?: Story;
  checkpoint = new Checkpoint();
  git?: GitCapture;
  input = 0;
  output = 0;
  started = 0;
  private generation = 0;
  private watchers: FSWatcher[] = [];
  private pending?: ReturnType<typeof setTimeout>;
  private disposed = false;

  constructor(pi: ExtensionAPI, ctx: ExtensionContext, planner: Planner) {
    this.planner = planner;
    this.pi = pi;
    this.board = new Board(ctx.cwd);
  }

  async pick(ctx: ExtensionContext) {
    if (!ctx.hasUI) throw new Error("Specify a changeset ID with /tasker run <id>.");
    return chooseRun(ctx, await RunTree.load(this.board, this.plan?.id), this.board.prefix);
  }

  pointer(): Selection {
    return { key: this.board.key, project: this.board.prefix, path: this.board.path, plan: this.plan?.id,
      focus: this.plan ? this.focus : undefined, scope: this.plan ? this.scope : undefined,
      dialog: this.dialog ? { ...this.dialog, publishing: undefined } : undefined,
      display: this.display, enabled: this.enabled };
  }

  selectionOf(ctx: ExtensionContext, id: string) {
    if (this.plan?.id === id) return this.pointer();
    const saved = ctx.sessionManager.getBranch().findLast(item => {
      if (item.type !== "custom" || item.customType !== entry) return false;
      const pin = item.data as Selection;
      return pin?.key === this.board.key && pin.path === this.board.path && pin.project === this.board.prefix && pin.plan === id;
    });
    return saved?.type === "custom" ? saved.data as Selection : undefined;
  }

  save() {
    this.pi.appendEntry(entry, this.pointer());
  }

  async restore(ctx: ExtensionContext) {
    const saved = ctx.sessionManager.getBranch().findLast(item => item.type === "custom" && item.customType === entry);
    const pin = saved?.type === "custom" ? saved.data as Selection : undefined;
    if (!pin || pin.key !== this.board.key) return;
    this.display = pin.display;
    this.enabled = pin.enabled;
    if (pin.dialog && this.enabled) {
      if (pin.path && (!await this.board.open() || this.board.prefix !== pin.project || this.board.path !== pin.path)) {
        throw new Error("This plan belongs to a different Tasker project. Check your working directory.");
      }
      this.dialog = { ...pin.dialog, publishing: false };
      if (this.dialog.override && this.planner.choose(ctx, "plan") !== this.dialog.override) {
        this.dialog.override = undefined;
        if (ctx.hasUI) ctx.ui.notify("Model selection changed. Continue with the selected Pi model or start a new plan.", "info");
      }
      this.draw(ctx);
      return;
    }
    if (pin.plan && this.enabled && await this.board.open() && pin.project === this.board.prefix && pin.path === this.board.path) {
      this.select(ctx, await this.board.show(pin.plan), false);
      this.restored = true;
    }
  }

  draw(ctx: ExtensionContext) {
    if (this.disposed) return;
    if (this.dialog && ctx.hasUI) {
      const d = this.dialog;
      const label = d.draft ? (d.draft.kind === "stories" ? "user stories" : "steps") : "";
      const title = d.draft ? "Draft · " + d.draft.outcomes.length + " " + label : "Exploring";
      ctx.ui.setWidget("tasker", [
        "◌ Planning · " + (d.override ? d.override + " · " : "") + title + " · " + line(d.draft?.title || d.goal || "No code changes", 92),
        d.draft ? "  /tasker plan show · /tasker plan approve · /tasker plan cancel" : "  Reply in chat · /tasker plan cancel",
      ], { placement: "aboveEditor" });
      return;
    }
    widget(ctx, () => ({
      plan: this.plan, stories: this.backlog, display: this.enabled ? this.display : "hidden",
      running: this.working, stale: this.stale, input: this.input, output: this.output,
      elapsed: Math.max(0, Math.floor((Date.now() - this.started) / 1000)),
    }));
  }

  select(ctx: ExtensionContext, plan?: Plan, save = true, focus?: string) {
    if (this.disposed) return;
    const changed = this.plan?.id !== plan?.id;
    const stepChanged = current(this.plan)?.id !== current(plan)?.id;
    this.generation++;
    if (changed) {
      const saved = plan && focus === undefined ? this.selectionOf(ctx, plan.id) : undefined;
      this.focus = focus ?? saved?.focus ?? "";
      this.scope = plan && focus !== undefined ? { original: link(ctx, this.requested) } : saved?.scope ?? {};
    }
    this.plan = plan;
    this.backlog = undefined;
    this.stale = false;
    if (this.hasHandoff && stepChanged && plan && !changed) {
      this.memory = handoff(plan, this.story, this.focus);
    }
    if (changed || stepChanged) {
      this.workObserved = false;
      this.verifiedStep = undefined;
      const selected = current(plan);
      this.checkpoint = new Checkpoint(selected?.progress);
      this.git = selected && new GitCapture(this.board.key, this.board.cwd, selected.git);
      this.started = Date.now();
      this.input = this.output = 0;
    }
    if (changed && save) this.save();
    if (ctx.hasUI && plan && !this.watchers.length) this.observe(ctx);
    if (!plan) this.stopWatching();
    this.draw(ctx);
  }

  async refresh(ctx: ExtensionContext) {
    const generation = ++this.generation;
    if (!this.plan) return;
    try {
      const plan = await this.board.show(this.plan.id);
      if (this.generation === generation) this.select(ctx, plan, false);
    } catch (error) {
      if (this.generation === generation) {
        this.stale = true;
        this.draw(ctx);
        throw error;
      }
    }
  }

  private observe(ctx: ExtensionContext) {
    // Listen only while a plan is pinned. Refresh the view after CLI / Web UI edits.
    const changed = () => {
      if (this.pending) clearTimeout(this.pending);
      this.pending = setTimeout(() => {
        if (!this.disposed) this.refresh(ctx).catch(() => { /* stale indicator */ });
      }, 240);
      this.pending.unref();
    };
    for (const dir of ["tasks", "resources", "decisions", "tasker.yaml"]) {
      try {
        const observer = watch(join(this.board.path, dir), { persistent: false }, changed);
        observer.on("error", () => observer.close());
        this.watchers.push(observer);
      } catch { /* /tasker show also supports filesystems without notifications */ }
    }
  }

  private stopWatching() {
    this.watchers.splice(0).forEach(w => w.close());
    if (this.pending) clearTimeout(this.pending);
  }

  async settle(ctx: ExtensionContext) {
    this.working = false;
    if (this.dialog && this.mode === "discuss") {
      this.dialog.rounds++;
      this.save();
      this.requested = "";
      this.draw(ctx);
      return;
    }
    if (this.plan && this.mode === "continue" && amended(this.requested)) {
      const change = link(ctx, this.requested);
      if (change) {
        this.scope.changes = [...(this.scope.changes || []), change].slice(-3);
        this.save();
      }
    }
    this.requested = "";
    this.draw(ctx);
    const plan = this.plan;
    const step = current(plan);
    const committed = !!this.git?.observed.size;
    if (!plan || !step || finished(plan) || (!committed && !this.checkpoint.edited && !(this.checkpoint.checked && this.checkpoint.failed))) return;
    const checkpoint = this.checkpoint;
    const note = checkpoint.summary("Unfinished. Inspect the diff and verify before continuing", false);
    if (step.progress !== note || checkpoint.edited || committed) {
      const git = await this.git?.checkpoint(step.id, checkpoint.files);
      const next = await this.board.progress(plan, step.id, note, false, undefined, {git});
      this.select(ctx, next, false);
    }
    this.checkpoint = new Checkpoint(note);
  }

  dispose(ctx: ExtensionContext) {
    this.generation++;
    this.disposed = true;
    this.stopWatching();
    if (ctx.hasUI) ctx.ui.setWidget("tasker", undefined);
  }
}
