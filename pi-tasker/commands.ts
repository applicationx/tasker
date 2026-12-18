import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { checkLimit, guideLimit, available, current, finished, line, type Plan } from "./tasker.ts";
import { carry, entry } from "./scope.ts";
import { summarize } from "./summary.ts";
import { planmode } from "./planning.ts";
import type { Session } from "./session.ts";

const options = {
  plan: "Explore the goal and clarify scope before approval",
  breakdown: "Investigate and save pending steps",
  implement: "Plan and start coding",
  run: "Choose a story, changeset or step",
  stories: "Choose a story or build a backlog",
  start: "Start a story by ID",
  show: "Show steps, checks and decisions",
  history: "Choose an earlier changeset",
  summarize: "Summarize work, commits and checks",
  resume: "Select a changeset by ID",
  fresh: "Open a new session with a handoff",
  facts: "Search facts",
  fact: "Save a fact with its source",
  decisions: "Read decisions",
  decide: "Propose a decision and explain why",
  accept: "Review and approve a decision",
  compact: "Collapse the task list",
  hide: "Hide the task list",
  model: "View or change models and thinking levels",
  web: "Open Tasker in a browser",
  off: "Pause Tasker for this session",
  on: "Enable Tasker for this session",
  help: "Show commands",
};
const planning = {
  "plan show": "Review the draft",
  "plan approve": "Save the draft and approve the decision without starting implementation",
  "plan cancel": "Cancel planning",
};
const commands = Object.keys(options);
const promptCommands = ["plan", "breakdown", "implement", "start", "resume", "fact", "decide", "accept"];

export function completions(prefix: string, dialog?: Session["dialog"]) {
  const values = dialog ? { ...planning, help: options.help } : options;
  const matches = Object.entries(values)
    .filter(([name]) => name.startsWith(prefix.toLowerCase()) && (name !== "plan approve" || dialog?.draft))
    .map(([value, description]) => ({ value, label: value, description }));
  return matches.length ? matches : null;
}

const help = [
  "Planning",
  "  /tasker plan <goal>  ·  investigate and ask follow-up questions",
  "  /tasker plan show  ·  review the draft",
  "  /tasker plan approve  ·  save and approve the decision",
  "  /tasker plan cancel  ·  cancel planning",
  "  /tasker breakdown <goal>  ·  save pending steps",
  "  /tasker stories [goal]  ·  select a story or build a backlog",
  "Implementation",
  "  /tasker implement <goal>  ·  plan and start coding",
  "  /tasker run  ·  browse the tree   /tasker run <plan-id>  ·  start directly",
  "  /tasker start <story-id> [scope]  ·  start or resume",
  "  /tasker history [story-id]  ·  /tasker resume <plan-id>",
  "  /tasker fresh [plan-id]  ·  new session with a handoff",
  "  /tasker summarize [id]  ·  work, checks, decisions and commits",
  "Facts and decisions",
  "  /tasker fact <fact with source>  ·  /tasker facts [query]",
  "  /tasker decide <decision> | <reason>  ·  /tasker decisions [query]",
  "  /tasker accept <decision-id>  ·  review and approve",
  "Display",
  "  /tasker show  ·  /tasker compact  ·  /tasker hide  ·  /tasker web",
  "  /tasker model  ·  show models and thinking levels",
  "  /tasker model plan|breakdown|both|code <provider/id|current> [high]",
  "  /tasker model code reset  ·  use Pi's coding model",
  "  /tasker off  ·  /tasker on  ·  /tasker help",
].join("\n");

async function select<T>(ctx: ExtensionCommandContext, title: string, rows: T[], render: (row: T) => string) {
  if (!rows.length) { ctx.ui.notify("No matches.", "info"); return; }
  const labels = rows.map(render);
  const label = await ctx.ui.select(title, labels);
  return label === undefined ? undefined : rows[labels.indexOf(label)];
}

async function paged<T>(ctx: ExtensionCommandContext, title: string, read: (offset: number) => Promise<T[]>, render: (row: T) => string) {
  let offset = 0;
  while (true) {
    const rows = await read(offset);
    const labels = rows.slice(0, 25).map(render);
    if (!rows.length) { ctx.ui.notify("No matches.", "info"); return; }
    if (rows.length > 25) labels.push("Next page →");
    if (offset > 0) labels.push("← Previous page");
    const selected = await ctx.ui.select(title, labels);
    if (!selected) return;
    if (selected === "Next page →") offset += 25;
    else if (selected === "← Previous page") offset -= 25;
    else return rows[labels.indexOf(selected)];
  }
}

function inspect(ctx: ExtensionCommandContext, plan: Plan) {
  ctx.ui.notify([
    plan.id + " · " + line(plan.title),
    ...(plan.brief ? [line(plan.brief, 600)] : []),
    ...plan.items.map(t => `${t.id}  ${line(t.state)}  ${line(t.header)}${t.blocked_by.length ? " ← " + t.blocked_by.join(", ") : ""}${t.guide ? "\n  " + line(t.guide, guideLimit) : ""}${t.expectation ? "\n  " + line(t.expectation, checkLimit) : ""}`),
    ...plan.decisions.map(d => `${d.id}  ${d.status}  ${line(d.title)}`),
    ...plan.references.map(f => `${f.id}  ${line(f.title)}`),
  ].join("\n"), "info");
}

export async function command(s: Session, ctx: ExtensionCommandContext, args: string) {
  const [first, ...rest] = args.trim().split(/\s+/);
  let op = first;
  let value = args.trim().slice(op.length).trim();
  const once = ["breakdown", "implement", "run", "start"].includes(op) && rest[0] === "--current";
  if (once) {
    value = value.slice("--current".length).trim();
    rest.shift();
  }
  const route = (role: "breakdown" | "code") => {
    const override = !once && s.planner?.choose(ctx, role);
    return override ? { override } : {};
  };
  const b = s.board;
  if (!op) {
    const rows = completions("", s.dialog) || [];
    const selection = await select(ctx, "Tasker", rows, row => row.value + "  ·  " + row.description);
    if (!selection) return;
    if (promptCommands.includes(selection.value)) return ctx.ui.setEditorText("/tasker " + selection.value + " ");
    return command(s, ctx, selection.value);
  }
  if (op === "help" || !commands.includes(op)) return ctx.ui.notify(help, "info");
  if (op === "plan") return planmode(s, ctx, value);
  if (s.dialog) throw new Error("Finish planning with /tasker plan approve or /tasker plan cancel first.");
  if (op === "model") return s.planner.configure(ctx, value);
  if (op === "off" || op === "on") {
    s.enabled = op === "on";
    s.save();
    s.draw(ctx);
    return ctx.ui.notify(s.enabled ? "Tasker enabled" : "Tasker paused for this session", "info");
  }
  if (!s.enabled) throw new Error("Enable Tasker with /tasker on.");
  if (op === "compact" || op === "hide") {
    s.display = op === "hide" ? "hidden" : "compact";
    s.save();
    return s.draw(ctx);
  }
  if ((op === "implement" || op === "stories" || op === "breakdown") && value) {
    if (!ctx.isIdle()) throw new Error("Wait for Pi to finish the current step.");
    const selected = op === "stories" ? {} : route(op === "breakdown" ? "breakdown" : "code");
    s.request = { mode: op === "implement" ? "plan" : op, ...selected };
    s.pi.sendUserMessage(op === "stories" ? "Plan user stories for the backlog. " + value : value);
    return;
  }
  if (op === "implement" || op === "breakdown") return ctx.ui.notify(help, "info");
  if (!await b.open(["fact", "decide"].includes(op))) {
    return ctx.ui.notify("No project yet. Use /tasker plan <goal> or /tasker stories <goal>.", "info");
  }
  if (op === "summarize") {
    const id = value || s.plan?.id;
    if (!id) {
      const row = await paged(ctx, "Summarize changeset · " + b.prefix,
        offset => b.history(undefined, 26, offset), r => r.id + " · " + line(r.title));
      if (!row) return;
      return ctx.ui.notify(await summarize(b, row.id), "info");
    }
    return ctx.ui.notify(await summarize(b, id), "info");
  }
  if (op === "run") {
    if (!ctx.isIdle()) throw new Error("Wait for Pi to finish the current step.");
    const choice = value ? { plan: value } : await s.pick(ctx);
    if (!choice) return;
    if ("story" in choice) return command(s, ctx, (once ? "start --current " : "start ") + choice.story);
    const plan = await b.show(choice.plan);
    if (finished(plan)) throw new Error("This plan is already closed.");
    const next = available(plan, choice.step);
    if (!next || (choice.revision !== undefined && next.revision !== choice.revision)) {
      throw new Error("The step changed, was assigned or is blocked. Check /tasker run again.");
    }
    const selected = route("code");
    s.select(ctx, plan);
    s.restored = true;
    s.request = { mode: "continue", only: choice.step, revision: choice.revision, ...selected };
    s.pi.sendUserMessage(choice.step
      ? "Implement and verify only " + choice.step + " in " + plan.id + ". Stop after that step."
      : "Complete the selected assignment in this project. The plan is loaded. Begin with the current step, verify it and call tasker done to get the next step. Continue until the entire assignment is verified.");
    return;
  }
  if (op === "web") {
    const { url } = await b.web();
    return ctx.ui.notify((url || "") + "  " + b.prefix + " → Changesets", "info");
  }
  if (op === "show") {
    s.display = "list";
    s.save();
    await s.refresh(ctx);
    s.draw(ctx);
    if (s.plan) return inspect(ctx, s.plan);
    op = "history";
  }
  if (op === "stories" || op === "start") {
    if (!ctx.isIdle()) throw new Error("Wait for Pi to finish the current step.");
    const story = rest[0] ? await b.story(rest[0]) :
      await paged(ctx, "Start or resume a story", offset => b.stories(26, offset),
        t => `${t.id} · ${line(t.state)} · ${line(t.header)}`);
    if (!story) return;
    const selected = route("code");
    const plans = await b.history(story.id);
    const ongoing = plans.find(p => !finished(p));
    if (ongoing && !rest[1]) {
      s.select(ctx, await b.show(ongoing.id));
      s.restored = true;
      s.request = { mode: "continue", story: story.id, ...selected };
      s.pi.sendUserMessage(`Continue with ${story.id} in ${ongoing.id}.`);
    } else {
      s.request = { mode: "plan", story: story.id, scope: rest.slice(1).join(" "), ...selected };
      s.pi.sendUserMessage(`Start story ${story.id}. Use the attached story to create the plan first with tasker (action=plan). Implement and verify in the current project. ${rest.slice(1).join(" ")}`.trim());
    }
    return;
  }
  if (op === "history" || op === "resume" || op === "fresh") {
    if (!ctx.isIdle()) throw new Error("Wait for the current step to be saved.");
    const id = op === "history" ? undefined : value || (op === "fresh" ? s.plan?.id : undefined);
    const chosen = id || (await paged(ctx, "Open changeset · " + b.prefix,
      offset => b.history(value || undefined, 26, offset), r => `${r.id} · ${r.done}/${r.total} · ${line(r.title)}`))?.id;
    if (!chosen) return;
    const plan = await b.show(chosen);
    if (op === "fresh") {
      const selected = s.selectionOf(ctx, plan.id);
      const pointer = { ...s.pointer(), plan: plan.id, focus: selected?.focus,
        scope: carry(ctx, selected?.scope || {}), display: "list" };
      await ctx.newSession({
        parentSession: ctx.sessionManager.getSessionFile(),
        setup: async manager => { manager.appendCustomEntry(entry, pointer); },
        withSession: async next => {
          if (!finished(plan)) next.ui.setEditorText("Continue with " + (current(plan)?.id || plan.id));
          next.ui.notify(`${plan.id} loaded. Review the next step before sending.`, "info");
        },
      });
      return;
    }
    s.display = "list";
    s.select(ctx, plan);
    s.restored = true;
    return ctx.ui.notify(plan.id + " · " + line(plan.title), "info");
  }
  if (op === "facts") {
    const facts = await b.facts(value, 100);
    return ctx.ui.notify(facts.map(f => `${f.id}  ${line(f.title, 180)}`).join("\n") || "No facts.", "info");
  }
  if (op === "decisions") {
    const selected = await select(ctx, "Decisions · " + b.prefix, (await b.decisions(value)).reverse(),
      d => `${d.id}  ${d.status}  ${line(d.title)}`);
    if (selected) {
      const d = await b.decision(selected.id);
      ctx.ui.notify(`${d.id} · ${d.status}\n${line(d.content || d.title, 2000)}`, "info");
    }
    return;
  }
  if (op === "fact") {
    const fact = await b.fact(value, s.plan);
    ctx.ui.notify(fact.id + " saved", "info");
  }
  if (op === "decide" || op === "accept") {
    const [title, reason] = value.split("|").map(t => t.trim());
    if (op === "decide" && (!title || !reason)) throw new Error("/tasker decide <decision> | <reason>");
    const decision = op === "accept" ? await b.decision(value) : await b.propose(title, reason, s.plan);
    if (decision.status !== "proposed") return ctx.ui.notify(decision.id + " · " + decision.status, "info");
    const yes = await ctx.ui.confirm("Approve " + decision.id + " · " + decision.scope + "?", line(decision.content || decision.title, 1600));
    if (yes) await b.accept(decision);
    ctx.ui.notify(decision.id + (yes ? " approved" : " remains a proposal"), "info");
  }
  await s.refresh(ctx);
}
