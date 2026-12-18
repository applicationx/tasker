import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { matchesKey, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { RunTree, actionLabel, type RunChoice } from "./run-tree.ts";
import { current, finished, line, type Plan, type Story } from "./tasker.ts";

export type Display = "list" | "compact" | "hidden";
export type Frame = {
  plan?: Plan; stories?: Story[]; display: Display; running: boolean;
  elapsed: number; input: number; output: number; stale?: boolean;
};

function short(id: string) { return "#" + id.split("-").pop(); }
function time(s: number) {
  return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
}
function tokens(n: number) {
  return n > 999 ? (n / 1000).toFixed(1) + "k" : String(n);
}

export function lines(frame: Frame, width: number, height: number, theme: Theme) {
  const { plan, stories, display, running } = frame;
  if (display === "hidden" || width < 4) return [];
  const fit = (s: string) => truncateToWidth(s, width, "…");
  const limit = Math.max(1, Math.min(9, Math.floor(height / 3) - 2));
  if (!plan) {
    if (!stories?.length) return [];
    const result = [fit(theme.fg("accent", `● ${stories.length} user stories · /tasker stories`))];
    if (display === "compact") return result;
    for (const story of stories.slice(0, limit)) {
      result.push(fit(theme.fg("dim", `  ${story.id}  `) + line(story.header)));
    }
    if (stories.length > limit) result.push(theme.fg("dim", fit(`  … ${stories.length - limit} more`)));
    return result;
  }

  const step = current(plan);
  const title = theme.fg("accent", theme.bold(`● ${plan.id}  ${plan.done}/${plan.total} done`));
  const open = plan.total - plan.active - plan.done - plan.closed;
  const counts = [plan.active && `${plan.active} in progress`, open && `${open} open`, plan.closed && `${plan.closed} cancelled`,
    plan.facts && `${plan.facts} ${plan.facts === 1 ? "fact" : "facts"}`, plan.decisions.length && `${plan.decisions.length} ${plan.decisions.length === 1 ? "decision" : "decisions"}`].filter(Boolean).join(" · ");
  const warning = frame.stale ? theme.fg("warning", " Refresh failed · ") : "";
  const summary = fit(warning + title + (display === "compact" && step
    ? "  " + line(step.header)
    : "  " + line(plan.title, Math.max(12, Math.floor(width * 0.45))) + (counts ? theme.fg("dim", " · " + counts) : "")));
  if (display === "compact" || (finished(plan) && !running && plan.total > 3)) return [summary];
  const result = [summary];
  const focus = step ? plan.items.indexOf(step) : plan.items.findIndex(t => !plan.workflow.states[t.state]?.terminal);
  const from = Math.max(0, Math.min(plan.total - limit, focus < 0 ? plan.total - limit : focus - Math.floor(limit / 3)));
  for (const item of plan.items.slice(from, from + limit)) {
    const state = plan.workflow.states[item.state];
    const label = short(item.id) + " " + line(item.header);
    let row: string;
    if (state?.terminal) {
      row = state.dependency_satisfied
        ? theme.fg("success", "✓ ") + theme.fg("dim", theme.strikethrough(label))
        : theme.fg("dim", "× " + label + " · " + line(state.label));
    } else if (item.state === plan.workflow.claim_state) {
      const live = running && item === step;
      const symbol = live ? (frame.elapsed % 2 ? "✳ " : "✽ ") : "◼ ";
      const usage = frame.input || frame.output ? ` · ↑${tokens(frame.input)} ↓${tokens(frame.output)}` : "";
      row = theme.fg("accent", symbol + label) + (live ? theme.fg("dim", `  (${time(frame.elapsed)}${usage})`) : "");
    } else {
      const note = item.blocked_by.length ? "waiting for " + item.blocked_by.map(short).join(", ")
        : item.state !== plan.workflow.initial_state ? line(state?.label || item.state) : "";
      row = "□ " + label + (note ? theme.fg("dim", " › " + note) : "");
    }
    result.push(fit("  " + row));
  }
  if (plan.total > limit) result.push(fit(theme.fg("dim", `  … ${plan.total - limit} more · /tasker show`)));
  return result;
}

export function widget(ctx: ExtensionContext, get: () => Frame) {
  if (!ctx.hasUI) return;
  if (get().display === "hidden" || (!get().plan && !get().stories?.length)) {
    ctx.ui.setWidget("tasker", undefined);
    return;
  }
  ctx.ui.setWidget("tasker", (tui, theme) => {
    const timer = get().running && current(get().plan) ? setInterval(() => tui.requestRender(), 1000) : undefined;
    timer?.unref();
    return {
      render: (width: number) => lines(get(), width, process.stdout.rows || 30, theme),
      invalidate() {},
      dispose() { if (timer) clearInterval(timer); },
    };
  }, { placement: "aboveEditor" });
}

export async function chooseRun(ctx: ExtensionContext, tree: RunTree, prefix: string): Promise<RunChoice | undefined> {
  if (!tree.roots.length) {
    ctx.ui.notify("No open work. See /tasker history or create a plan with /tasker plan <goal>.", "info");
    return;
  }
  if (!process.stdout.isTTY) {
    // RPC clients can implement select and confirm without a custom Pi TUI.
    for (;;) {
      const rows = tree.rows;
      const labels = rows.map(r => "  ".repeat(r.depth) + (r.branch ? r.expanded ? "▾ " : "▸ " : "  ") + r.title + " · " + r.label);
      const picked = await ctx.ui.select("Tasker · " + prefix + " · Choose work", labels);
      if (picked === undefined) return;
      tree.index = labels.indexOf(picked);
      const choice = tree.selected?.action;
      if (choice && (!tree.selected.branch || tree.selected.expanded)) {
        return await ctx.ui.confirm(actionLabel(choice), tree.selected.title) ? choice : undefined;
      }
      await tree.key("enter");
      if (tree.message) ctx.ui.notify(tree.message, "info");
    }
  }
  return ctx.ui.custom<RunChoice | undefined>((tui, theme, _keys, done) => {
    let closed = false;
    function close(choice?: RunChoice) {
      if (closed) return;
      closed = true;
      done(choice);
    }
    return {
      invalidate() {},
      dispose() { closed = true; },
      handleInput(data: string) {
        if (matchesKey(data, "escape") || matchesKey(data, "ctrl+c")) return close();
        const key = (["up", "down", "left", "right", "enter"] as const).find(k => matchesKey(data, k));
        if (!key || tree.busy || closed) return;
        tree.key(key).then(choice => {
          if (choice) close(choice);
          else if (!closed) tui.requestRender();
        });
        tui.requestRender();
      },
      render(width: number) {
        const inner = Math.max(1, width - 4);
        const dim = (txt: string) => theme.fg("dim", txt);
        const frame = (txt: string) => {
          const content = truncateToWidth(txt, inner, "…");
          return dim("│ ") + content + " ".repeat(Math.max(0, inner - visibleWidth(content))) + dim(" │");
        };
        const border = (a: string, b: string) => dim(a + "─".repeat(inner + 2) + b);
        const rows = tree.rows;
        const row = rows[tree.index];
        const max = Math.min(16, Math.max(1, Math.floor(tui.terminal.rows * .86) - 10));
        const first = Math.max(0, Math.min(tree.index - Math.floor(max / 2), rows.length - max));
        const body = rows.slice(first, first + max).map((r, i) => {
          const active = tree.index === first + i;
          const prefix = (active ? "› " : "  ") + "  ".repeat(r.depth) + (r.branch ? (r.expanded ? "▾ " : "▸ ") : "· ");
          const label = truncateToWidth(r.label, Math.floor(inner / 3), "…");
          const title = truncateToWidth(prefix + r.title, Math.max(1, inner - visibleWidth(label) - 2), "…");
          const gap = " ".repeat(Math.max(1, inner - visibleWidth(title) - visibleWidth(label)));
          return frame((active ? theme.fg("accent", theme.bold(title)) : title) + gap + theme.fg(r.style || "dim", label));
        });
        const tip = row.action ? actionLabel(row.action) : row.branch ? "Show steps" : "Cannot start";
        const detail = tree.message || (tree.busy ? "Loading steps…" : row.note || row.title);
        const prompt = tree.pending ? theme.fg("warning", "Enter again · " + actionLabel(tree.pending) + "   Esc · cancel")
          : theme.fg("accent", "Enter · " + tip);
        return [
          border("╭", "╮"),
          frame(theme.bold("Tasker · " + prefix + "   ") + dim("Open work   " + (tree.index + 1) + "/" + rows.length)),
          frame(""), ...body, border("├", "┤"),
          ...wrapTextWithAnsi(detail, inner).slice(0, 2).map(t => frame(dim(t))),
          frame(prompt), frame(dim("↑↓ select    → expand    ← back    Esc cancel")), border("╰", "╯"),
        ].map(t => truncateToWidth(t, width, ""));
      },
    };
  }, { overlay: true, overlayOptions: { width: "90%", maxHeight: "92%", anchor: "center" } });
}
