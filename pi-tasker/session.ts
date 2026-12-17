import { watch, type FSWatcher } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Board, current, finished, type Plan, type Story } from "./tasker.ts";
import { Checkpoint } from "./checkpoint.ts";
import { widget, type Display } from "./widget.ts";
import { handoff, type Mode } from "./context.ts";

export const entry = "tasker.selection.v1";

type Selection = { key: string; project: string; path: string; plan?: string; focus?: string; display: Display; enabled: boolean };

export class Session {
  readonly board: Board;
  readonly pi: ExtensionAPI;
  plan?: Plan;
  backlog?: Story[];
  display: Display = "list";
  enabled = true;
  working = false;
  recovered = false;
  reminded = false;
  stale = false;
  restored = false;
  mode: Mode = "off";
  request?: { mode: Mode; story?: string; scope?: string };
  focus = "";
  pendingFocus = "";
  memory = "";
  hasHandoff = false;
  workObserved = false;
  offered?: { id: string; revision: number };
  story?: Story;
  checkpoint = new Checkpoint();
  input = 0;
  output = 0;
  started = 0;
  private generation = 0;
  private watchers: FSWatcher[] = [];
  private pending?: ReturnType<typeof setTimeout>;
  private disposed = false;

  constructor(pi: ExtensionAPI, ctx: ExtensionContext) {
    this.pi = pi;
    this.board = new Board(ctx.cwd);
  }

  pointer(): Selection {
    return { key: this.board.key, project: this.board.prefix, path: this.board.path, plan: this.plan?.id,
      focus: this.plan ? this.focus : undefined, display: this.display, enabled: this.enabled };
  }

  focusOf(ctx: ExtensionContext, id: string) {
    if (this.plan?.id === id) return this.focus;
    const saved = ctx.sessionManager.getBranch().findLast(item => {
      if (item.type !== "custom" || item.customType !== entry) return false;
      const pin = item.data as Selection;
      return pin?.key === this.board.key && pin.path === this.board.path && pin.project === this.board.prefix && pin.plan === id;
    });
    return saved?.type === "custom" ? (saved.data as Selection).focus || "" : "";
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
    if (pin.plan && this.enabled && await this.board.open() && pin.project === this.board.prefix && pin.path === this.board.path) {
      this.select(ctx, await this.board.show(pin.plan), false);
      this.restored = true;
    }
  }

  draw(ctx: ExtensionContext) {
    if (this.disposed) return;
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
      this.focus = plan ? focus ?? this.focusOf(ctx, plan.id) : "";
      this.workObserved = false;
    }
    this.plan = plan;
    this.backlog = undefined;
    this.stale = false;
    if (this.hasHandoff && stepChanged && plan && !changed) {
      this.memory = handoff(plan, this.story, this.focus);
    }
    if (changed || stepChanged) {
      this.checkpoint = new Checkpoint(current(plan)?.progress);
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
    this.draw(ctx);
    const plan = this.plan;
    const step = current(plan);
    if (!plan || !step || finished(plan) || (!this.checkpoint.edited && !(this.checkpoint.checked && this.checkpoint.failed))) return;
    const checkpoint = this.checkpoint;
    const note = checkpoint.summary("Unfinished. Inspect the diff and verify before continuing", false);
    if (step.progress !== note) {
      const next = await this.board.progress(plan, step.id, note, false);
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
