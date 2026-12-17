import type { ExtensionAPI, ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Type, type Static } from "typebox";
import { current, finished, line, type Plan } from "./tasker.ts";
import { normalizeInput, status, storyBrief, toolFor } from "./context.ts";
import type { Session } from "./session.ts";

const common = {
  text: Type.Optional(Type.String({ description: "Short goal, result, fact with source, query or decision title." })),
  id: Type.Optional(Type.String()),
  reason: Type.Optional(Type.String({ description: "Rationale for decision." })),
};
const params = Type.Object({
  ...common, action: Type.String({ enum: ["plan", "done", "note", "add", "start", "fact", "decision", "recall"] }),
  brief: Type.Optional(Type.String({ description: "Plan constraints and acceptance, one line." })),
  steps: Type.Optional(Type.Array(Type.String(), { maxItems: 24 })),
  after: Type.Optional(Type.Array(Type.String(), { description: "Step dependencies e.g. 2:1.", maxItems: 60 })),
});
const backlog = Type.Object({
  ...common, action: Type.String({ enum: ["stories", "story", "decision", "fact", "recall"] }),
  stories: Type.Optional(Type.Array(Type.Object({
    title: Type.String(), description: Type.Optional(Type.String()), criteria: Type.Optional(Type.Array(Type.String())),
  }), { maxItems: 30 })),
});
const memory = Type.Object({
  ...common, action: Type.String({ enum: ["story", "history", "recall", "status", "fact", "decision"] }),
});
type Input = Static<typeof params> & Static<typeof backlog>;
const definitions = [
  { name: "tasker", parameters: params,
    description: "plan(text,brief,steps) starts work. done(text) records evidence on the current step and advances. note(text) for blockers. add(text) if missing. decision proposes." },
  { name: "tasker_stories", parameters: backlog,
    description: "Create stories first. Use decision(text,reason,id=returned story ID) to propose a choice." },
  { name: "tasker_memory", parameters: memory,
    description: "Local records. recall(text=query or id=decision), history(id=story), story(id), decision(text,reason) proposes. No secrets." },
];

function matchesStep(plan: Plan, id: string) {
  const step = current(plan);
  if (!step) return false;
  const [prefix, number] = step.id.split("-");
  // Small models sometimes return the visible short form or a plan-relative ordinal.
  return [step.id, number, "#" + number, prefix + ":" + number, plan.id + ":" + (plan.items.indexOf(step) + 1)].includes(id);
}

function overview(plan: Plan) {
  return [status(plan), ...plan.items.slice(0, 10).map(s =>
    `${s.id} ${s.state} ${line(s.header, 80)}${s.blocked_by.length ? " waits for " + s.blocked_by.join(",") : ""}`)].join("\n");
}

async function act(s: Session, ctx: ExtensionToolContext, p: Input, signal?: AbortSignal): Promise<string> {
  const b = s.board;
  const text = p.text || "";
  const id = p.id?.toUpperCase();
  if (s.mode === "stories" && !["stories", "story", "decision", "fact", "recall", "history"].includes(p.action)) {
    throw new Error("Backlog planning only. Use stories, then wait for a choice.");
  }
  if (s.mode === "memory" && !["story", "history", "recall", "status", "fact", "decision"].includes(p.action)) {
    throw new Error("Look up records only. Use /tasker resume or /tasker start to work.");
  }
  const working = s.mode === "plan" || s.mode === "continue";
  if (working && (["stories", "history", "status"].includes(p.action) ||
      (p.action === "story" && !s.plan?.stories.includes(id || "")) ||
      (p.action === "decision" && id && !s.plan?.stories.includes(id)))) {
    throw new Error("Use only the supplied step. Verify the deliverable in project files.");
  }
  if (working && s.plan && finished(s.plan) && ["done", "note", "recall", "start"].includes(p.action)) return status(s.plan);
  if (p.action === "plan" && s.plan) return "Plan already selected. " + status(s.plan);
  if (!await b.open(["plan", "stories", "decision", "fact"].includes(p.action))) return "No Tasker project yet.";
  if (s.story && s.mode === "plan" && !s.plan && p.action !== "plan") {
    return "Story selected. No plan yet. Call tasker action=plan with text=goal and steps. " +
      storyBrief(s.story, await b.relevant(s.story));
  }
  switch (p.action) {
    case "plan": {
      if (!p.steps?.length || !text) throw new Error("Use text for the goal and steps for task titles.");
      const parent = s.story?.id;
      if (id && !parent) throw new Error("Use a standalone plan without id. Only the user selects a story.");
      if (s.story && id && s.story.id !== id) throw new Error("Use the selected story.");
      const plan = await b.plan(text, p.steps, p.after || [], parent, signal, p.brief);
      s.select(ctx, plan, true, s.pendingFocus);
      s.select(ctx, await b.start(plan, undefined, signal));
      return status(s.plan!);
    }
    case "stories": {
      if (!p.stories?.length) return (await b.stories(12)).map(t => t.id + " " + line(t.header, 80)).join("\n") || "No stories. Supply stories with titles and criteria.";
      const batch = await b.backlog(p.stories, signal);
      s.select(ctx);
      s.backlog = batch;
      s.draw(ctx);
      return "Backlog (created or matched, no implementation): " + batch.map(t => t.id).join(", ");
    }
    case "story": {
      if (!id) return (await b.stories(15)).map(t => `${t.id} ${t.state} ${line(t.header, 75)}`).join("\n") || "No stories.";
      const story = await b.story(id);
      return storyBrief(story, await b.relevant(story));
    }
    case "decision": {
      const story = id ? await b.story(id) : s.story ? await b.story(s.story.id) : undefined;
      const decision = await b.propose(text, p.reason || "", story ? undefined : s.plan, story, signal);
      await s.refresh(ctx);
      return `${decision.id} ${decision.status}. Only the user may accept it.`;
    }
    case "fact": {
      const fact = await b.fact(text, s.plan, signal);
      await s.refresh(ctx);
      return `Fact ${fact.id} saved.`;
    }
    case "recall": {
      if (working && id && s.story?.id === id) {
        const first = Math.max(0, Number.parseInt(text, 10) - 1 || 0);
        const open = s.story.acceptance_criteria.filter(c => !c.completed);
        return open.slice(first, first + 5).map((c, i) => (first + i + 1) + ". " + line(c.text, 220)).join("\n") ||
          "No more open criteria.";
      }
      if (id?.includes("-D")) {
        if (working && !s.plan?.decisions.some(d => d.id === id)) return "Decision outside this changeset.";
        const d = await b.decision(id);
        return `${d.id} ${d.status} ${line(d.title)} · ${line(d.content || "", 750)}`;
      }
      if (working && !text.trim()) {
        return s.plan ? status(s.plan) : "Provide a specific fact query.";
      }
      const [facts, decisions] = await Promise.all([b.facts(text, 4), b.decisions(text, 4)]);
      const matches = [...facts, ...decisions];
      return matches.filter(r => !working || (r.status === "active" && (!r.tags?.some(t => t.startsWith("cs-")) ||
        s.plan?.references.some(f => f.id === r.id))) || s.plan?.decisions.some(d => d.id === r.id)).map(r => `${r.id} ${r.status} ${line(r.title, 112)}`).join("\n") || "No matches.";
    }
    case "history":
      return (await b.history(id, 8)).map(r => `${r.id} ${r.done}/${r.total} ${line(r.title, 80)}`).join("\n") || "No plans.";
  }
  const plan = s.plan;
  if (!plan) throw new Error("Use plan to start work or history and resume for existing work.");
  if (s.stale || p.action === "status") {
    await s.refresh(ctx);
    return overview(s.plan!);
  }
  if (p.action === "start") s.select(ctx, await b.start(plan, id, signal));
  if (p.action === "add") s.select(ctx, await b.add(plan, text, signal));
  if (p.action === "done" || p.action === "note") {
    const step = current(plan);
    // An omitted ID may only mean the exact step shown for this request.
    // A concurrent edit or two batched calls cannot advance a different task.
    const offered = step && s.offered?.id === step.id && s.offered.revision === step.revision;
    if (!step || (id ? !matchesStep(plan, id) : !offered)) {
      throw new Error("Step not changed. Use the current id. " + status(plan));
    }
    const done = p.action === "done";
    if (done && !s.workObserved && !step.progress) {
      throw new Error("Inspect or verify the actual work first. The plan itself is not evidence.");
    }
    const note = s.checkpoint.summary(text, done);
    s.select(ctx, await b.progress(plan, step.id, note, done, signal));
    if (!done) { s.checkpoint.edited = false; s.checkpoint.checked = false; }
  }
  const next = s.plan!;
  const step = current(next);
  // A fresh dependency from another session can matter. Do not echo this turn's own report.
  const other = step && next.items.findLast(item => item.id !== id && step.dependencies?.includes(item.id) && item.progress);
  const last = p.action === "done" && step && next.done + next.closed + 1 === next.total;
  const reminder = last ? "\nFinal step. Verify the whole request: " + line(next.brief || next.title, 245) : "";
  return status(next) + reminder + (other && !finished(next) ? `\n${other.id}: ${line(other.progress!, 180)}` : "");
}

export function registerTool(pi: ExtensionAPI, session: () => Session | undefined) {
  for (const definition of definitions) pi.registerTool({
    ...definition,
    label: "Tasker",
    defaultActive: false,
    executionMode: "sequential",
    prepareArguments: raw => normalizeInput(raw) as Input,
    async execute(_callId, p, signal, _update, ctx) {
      const s = session();
      if (!s?.enabled || definition.name !== toolFor(s.mode) || !ctx.isProjectTrusted() || ctx.cwd !== s.board.cwd) throw new Error("Tasker unavailable here.");
      const reply = await act(s, ctx, p, signal);
      return { content: [{ type: "text", text: reply.slice(0, 1400) }], details: undefined };
    },
    renderCall(p, theme) {
      return new Text(theme.fg("accent", "Tasker") + " " + line([p.action, p.id, p.text].filter(Boolean).join(" "), 110), 0, 0);
    },
    renderResult(result, options, theme) {
      const text = result.content.map(c => c.type === "text" ? c.text : "").join(" ");
      return new Text(theme.fg("dim", options.expanded ? text : line(text)), 0, 0);
    },
  });
}
