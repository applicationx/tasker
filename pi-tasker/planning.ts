import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import type { Session } from "./session.ts";
import { checkLimit, guideLimit, checked, finished, line } from "./tasker.ts";
import { excerpt } from "./context.ts";
import { versions } from "./research.ts";

export type Proposal = {
  title: string; scope: string; outside: string; decision: string; reason: string;
  kind: "steps" | "stories";
  outcomes: { title: string; check: string; guide?: string }[];
};

export type Discussion = {
  override?: string; since?: number;
  goal: string; rounds: number; inspected: boolean; answers: string[]; versions: string[]; sources: string[];
  draft?: Proposal; previous?: string; decisionId?: string; publishing?: boolean;
};

export function proposal(input: Proposal, detailed = false): Proposal {
  const guides = input.kind === "steps" && (detailed || input.outcomes.some(o => o.guide));
  if (guides && input.outcomes.some(o => !o.guide)) throw new Error("Include guide and check for each implementation step.");
  const outcomes = input.outcomes.map(o => ({
    title: checked(o.title, 140), check: checked(o.check, checkLimit),
    ...(guides ? { guide: checked(o.guide, guideLimit) } : {}),
  }));
  if (!["steps", "stories"].includes(input.kind) || !outcomes.length || outcomes.length > 12 ||
      new Set(outcomes.map(o => o.title.toLowerCase())).size !== outcomes.length) {
    throw new Error("Provide distinct, testable outcomes and choose steps or stories.");
  }
  return {
    title: checked(input.title, 120), scope: checked(input.scope, 250), outside: checked(input.outside, 145),
    decision: checked(input.decision, 135), reason: checked(input.reason, 240), kind: input.kind, outcomes,
  };
}

export function discussionRule(first: boolean) {
  return [
    "Read-only scoping conversation. Use the user’s language for chat. Write all Tasker records, documentation and UI labels in English unless explicitly requested otherwise. Inspect the repository before asking. State what is known. Ask one high-impact question at a time with a grounded recommendation, trade-offs and room for a different answer. Then stop.",
    "Ask only what code and reliable sources cannot decide. Cover the user outcome, boundaries, consequential decisions and observable acceptance. Never infer consent. No secrets.",
    first ? "Start with the most consequential open choice or confirm your interpretation. No implementation or backlog yet." :
      "When aligned call tasker_scope once to preview. Use steps for one deliverable or stories for independent user outcomes. No technical subtasks for future stories. Tell the user how to approve. Stop.",
  ].join(" ");
}

export function discussionMemory(d: Discussion) {
  return [d.goal && "Original goal " + d.goal, d.answers.length && "Recent user answers " + d.answers.join(" | "),
    d.draft && "Revise prior scope " + line(d.draft.scope + " · " + d.draft.decision, 250)].filter(Boolean).join("\n");
}

export function review(d: Discussion) {
  if (!d.draft) return "Planning · Questions remain. Nothing saved in Tasker yet.";
  const p = d.draft;
  return [
    "Draft · " + p.title, "In scope · " + p.scope, "Out of scope · " + p.outside,
    "Decision · " + p.decision, "Rationale · " + p.reason,
    ...(d.versions.length ? ["Versions · " + d.versions.join(" · ")] : []),
    d.sources.length ? "Sources reviewed · " + d.sources.join(" · ") : "No verified web sources in this discussion.",
    p.kind === "stories" ? "User stories · steps will be planned when each story starts" : "One changeset with pending steps",
    ...p.outcomes.map((o, i) => (i + 1) + ". " + o.title + (o.guide ? "\n   " + o.guide : "") + "\n   Check · " + o.check),
    "Request changes, save and approve with /tasker plan approve or cancel with /tasker plan cancel. Coding starts separately.",
  ].join("\n");
}

export function brief(p: Proposal) {
  return p.scope + " · Out of scope " + p.outside + " · Decision " + p.decision;
}

export function decisionBody(p: Proposal, d: Discussion) {
  return [
    "# Context", p.title + "\n" + p.scope,
    "# Options considered", "Out of scope for this release · " + p.outside,
    "# Decision", p.decision, "# Rationale", p.reason,
    "# Consequences", p.outcomes.map(o => "- " + o.title + " — " + o.check).join("\n"),
    ...d.versions, ...d.sources,
  ].join("\n\n") + "\n";
}

export async function planmode(s: Session, ctx: ExtensionCommandContext, args: string) {
  if (!s.enabled) throw new Error("Enable Tasker with /tasker on.");
  if (!ctx.isIdle()) throw new Error("Wait for Pi to respond.");
  const text = args.trim();
  const d = s.dialog;
  if (!d) {
    if (!text || /^(?:show|cancel|approve)(?:\s|$)/i.test(text)) {
      return ctx.ui.notify("Start with /tasker plan <goal>. Pi will investigate and ask questions before planning.", "info");
    }
    const once = /^--current(?:\s|$)/.test(text);
    const prompt = once ? text.slice(9).trim() : text;
    if (!prompt) throw new Error("/tasker plan [--current] <goal>");
    const override = once ? undefined : s.planner?.choose(ctx, "plan");
    const goal = excerpt(prompt);
    s.dialog = { goal, override, since: Date.now(), rounds: 0, inspected: false, answers: [], sources: [], versions: versions(ctx.cwd), previous: s.plan?.id };
    s.select(ctx, undefined, false);
    s.display = "list";
    s.save();
    s.draw(ctx);
    s.pi.sendUserMessage(prompt);
    return;
  }
  if (d.publishing) throw new Error("Saving the proposal.");
  if (!text || text === "show") return ctx.ui.notify(review(d), "info");
  if (text === "cancel") {
    s.dialog = undefined;
    s.save();
    s.draw(ctx);
    if (d.previous && await s.board.open()) {
      s.select(ctx, await s.board.show(d.previous));
      s.restored = true;
    }
    return ctx.ui.notify(d.decisionId ? "Discussion ended. Review the partially saved decision " + d.decisionId : "Planning ended.", "info");
  }
  if (text !== "approve") throw new Error("Reply in chat or use /tasker plan show, approve or cancel.");
  if (!d.draft || !d.inspected || !d.rounds) throw new Error("No current draft. Answer the questions first.");
  const p = proposal(d.draft);
  if (JSON.stringify(versions(ctx.cwd)) !== JSON.stringify(d.versions)) {
    throw new Error("Project versions changed. Ask Pi to check them again before approval.");
  }
  d.publishing = true;
  try {
    await s.board.open(true);
    const chosen = await s.board.scopeDecision(p.decision, decisionBody(p, d), d.decisionId);
    d.decisionId = chosen.id;
    s.save();
    const scope = brief(p);
    if (p.kind === "stories") {
      const stories = await s.board.backlog(p.outcomes.map(o => ({
        title: o.title, description: scope, criteria: [o.check],
      })), undefined, chosen.id);
      if (chosen.status === "proposed") await s.board.accept(chosen);
      s.dialog = undefined;
      s.backlog = stories;
      s.save();
      s.draw(ctx);
      ctx.ui.notify(chosen.id + " · " + stories.map(r => r.id).join(", ") + " · /tasker start " + stories[0].id, "info");
    } else {
      const plan = await s.board.plan(p.title, p.outcomes.map(o => o.title), [], undefined, undefined, scope, chosen.id,
        p.outcomes.map(o => o.check), p.outcomes.flatMap(o => o.guide ? [o.guide] : []));
      if (finished(plan)) throw new Error("This plan is already closed.");
      if (chosen.status === "proposed") await s.board.accept(chosen);
      const refreshed = await s.board.show(plan.id);
      s.dialog = undefined;
      s.select(ctx, refreshed, true, "");
      s.restored = true;
      ctx.ui.notify(chosen.id + " · " + plan.id + " · Start with /tasker run or say “proceed”.", "info");
    }
  } catch (e) {
    if (d.decisionId) throw new Error(d.decisionId + " may be only partially linked. " + (e instanceof Error ? e.message : String(e)));
    throw e;
  } finally { d.publishing = false; }
}
