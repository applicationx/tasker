import type { ExtensionAPI, ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Type, type Static } from "typebox";
import { checkLimit, guideLimit, current, finished, line, type Plan } from "./tasker.ts";
import { normalizeInput, status, storyBrief, toolFor } from "./context.ts";
import { proposal, review, type Proposal } from "./planning.ts";
import { page } from "./scope.ts";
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
const guide = Type.String({ maxLength: guideLimit, description: "File or symbol, contract, constraints and edge cases for this step." });
const check = Type.String({ maxLength: checkLimit, description: "Focused test with expected result." });
const preview = Type.Object({
  title: Type.String({ maxLength: 120 }), scope: Type.String({ maxLength: 250 }),
  outside: Type.String({ maxLength: 145, description: "Explicit exclusions." }),
  decision: Type.String({ maxLength: 135, description: "Only the agreed choice." }),
  reason: Type.String({ maxLength: 240 }),
  kind: Type.String({ enum: ["steps", "stories"] }),
  outcomes: Type.Array(Type.Object({
    title: Type.String({ maxLength: 140 }), check, guide: Type.Optional(guide),
  }), {minItems: 1, maxItems: 12}),
}, {additionalProperties: false});
const breakdown = Type.Object({
  text: Type.String({ description: "Deliverable title." }),
  brief: Type.String({ description: "One line, constraints and acceptance checks. Max 600 characters." }),
  steps: Type.Array(Type.String({maxLength: 140}), {minItems: 1, maxItems: 24}),
  after: params.properties.after,
  details: Type.Optional(Type.Array(Type.Object({ guide, check }), { maxItems: 24 })),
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
type Input = Static<typeof params> & Static<typeof backlog> & Pick<Static<typeof breakdown>, "details">;
const definitions = [
  { name: "tasker_scope", parameters: preview, description: "Preview agreed scope for the user. Creates no records. No implementation." },
  { name: "tasker_breakdown", parameters: breakdown, description: "Save one proposed changeset after inspecting the project. Implementation waits for the user." },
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
  if (s.mode === "breakdown" && (!s.inspected || p.action !== "plan")) {
    throw new Error("Inspect the project using read, ls or grep before proposing steps.");
  }
  if (s.only && (current(s.plan)?.id !== s.only || ["start", "add", "plan"].includes(p.action))) {
    throw new Error("Only the selected step may be worked on. Do not advance to other steps.");
  }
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
  if (s.mode === "breakdown" && s.plan) return "Plan already saved. Summarize and stop.";
  if (p.action === "plan" && s.plan) return "Plan already selected. " + status(s.plan);
  if (!await b.open(["plan", "stories", "decision", "fact"].includes(p.action))) return "No Tasker project yet.";
  if (s.story && s.mode === "plan" && !s.plan && p.action !== "plan") {
    return "Story selected. No plan yet. Call tasker action=plan with text=goal and steps. " +
      storyBrief(s.story, await b.relevant(s.story));
  }
  switch (p.action) {
    case "plan": {
      if (!p.steps?.length || !text) throw new Error("Use text for the goal and steps for task titles.");
      if (s.story && !s.inspected) throw new Error("Read the current project files before planning this story.");
      const parent = s.story?.id;
      if (id && !parent) throw new Error("Use a standalone plan without id. Only the user selects a story.");
      if (s.story && id && s.story.id !== id) throw new Error("Use the selected story.");
      const details = s.mode === "breakdown" ? p.details : undefined;
      if ((details || (s.mode === "breakdown" && s.planner.forQwen)) && details?.length !== p.steps.length) {
        throw new Error("Supply details with one {guide,check} per step in order.");
      }
      const plan = await b.plan(text, p.steps, p.after || [], parent, signal, p.brief, undefined,
        details?.map(o => o.check), details?.map(o => o.guide));
      s.select(ctx, plan, true, s.pendingFocus);
      if (s.mode === "breakdown") return plan.id + " saved with " + plan.total + " pending steps. Show the plan and stop. User can run /tasker run " + plan.id;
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
      if (working && id === "SCOPE" && s.plan) {
        if (s.scope.original) return page(ctx, s.scope, text, s.viewed);
        if (s.viewed.has(0)) return "No further private prompt. Work from the current step or ask one concrete question.";
        s.viewed.add(0);
        return "Complete shared brief: " + line(s.plan.brief || s.plan.title, 600) +
          "\nThe next step arrives after done. Do not search for a board or previous chat.";
      }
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
    s.select(ctx, await b.progress(plan, step.id, note, done, signal, {
      only: Boolean(s.only), checked: !!s.checkpoint.checks.size && !s.checkpoint.failed,
      git: await s.git?.checkpoint(step.id, s.checkpoint.files),
    }));
    if (s.only && done) return s.only + " recorded. Stop here. No further work.";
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
  for (const definition of definitions) pi.registerTool<typeof definitions[number]["parameters"]>({
    ...definition,
    label: "Tasker",
    defaultActive: false,
    executionMode: "sequential",
    prepareArguments: raw => normalizeInput(raw) as Input,
    async execute(_callId, p, signal, _update, ctx) {
      const s = session();
      if (!s?.enabled || definition.name !== toolFor(s.mode) || !ctx.isProjectTrusted() || ctx.cwd !== s.board.cwd) throw new Error("Tasker unavailable here.");
      if (s.mode === "discuss") {
        const d = s.dialog;
        if (!d || !d.rounds || !d.inspected || d.decisionId) throw new Error("Inspect the project and ask the user first.");
        if (d.draft) throw new Error("A preview is ready. Stop and wait for the user.");
        d.draft = proposal(p as Proposal, s.planner.forQwen);
        s.draw(ctx);
        const summary = review(d);
        if (ctx.hasUI) ctx.ui.notify(summary, "info");
        const message = s.planner.running && ctx.hasUI
          ? "Preview shown to user. Wait for /tasker plan approve or further instructions. No implementation."
          : summary;
        return { content: [{ type: "text", text: message }], details: undefined };
      }
      const input = s.mode === "breakdown" ? { ...p, action: "plan" } : p;
      const reply = await act(s, ctx, input as Input, signal);
      return { content: [{ type: "text", text: reply.slice(0, 1400) }], details: undefined };
    },
    renderCall(p, theme) {
      const label = "action" in p ? [p.action, p.id, p.text] : ["plan", "title" in p ? p.title : p.text];
      return new Text(theme.fg("accent", "Tasker") + " " + line(label.filter(Boolean).join(" "), 110), 0, 0);
    },
    renderResult(result, options, theme) {
      const text = result.content.map(c => c.type === "text" ? c.text : "").join(" ");
      return new Text(theme.fg("dim", options.expanded ? text : line(text)), 0, 0);
    },
  });
}
