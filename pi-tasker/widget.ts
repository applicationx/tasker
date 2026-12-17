import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";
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
    if (stories.length > limit) result.push(theme.fg("dim", fit(`  … ${stories.length - limit} till`)));
    return result;
  }

  const step = current(plan);
  const title = theme.fg("accent", theme.bold(`● ${plan.id}  ${plan.done}/${plan.total} klara`));
  const open = plan.total - plan.active - plan.done - plan.closed;
  const counts = [plan.active && `${plan.active} pågår`, open && `${open} ${open === 1 ? "öppen" : "öppna"}`, plan.closed && `${plan.closed} avbrutna`,
    plan.facts && `${plan.facts} fakta`, plan.decisions.length && `${plan.decisions.length} beslut`].filter(Boolean).join(" · ");
  const warning = frame.stale ? theme.fg("warning", " Uppdatering misslyckades · ") : "";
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
      const note = item.blocked_by.length ? "väntar på " + item.blocked_by.map(short).join(", ")
        : item.state !== plan.workflow.initial_state ? line(state?.label || item.state) : "";
      row = "□ " + label + (note ? theme.fg("dim", " › " + note) : "");
    }
    result.push(fit("  " + row));
  }
  if (plan.total > limit) result.push(fit(theme.fg("dim", `  … ${plan.total - limit} fler · /tasker show`)));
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
