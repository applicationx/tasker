import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { Planner, projectRead } from "./models.ts";
import { command, completions } from "./commands.ts";
import { excerpt, focusedMessages, followThrough, handoff, inspection, instructions, intent, projectDecisions, requestedStory, startRequested, status, storyBrief, toolFor, tracker, type Mode } from "./context.ts";
import { discussionMemory, discussionRule } from "./planning.ts";
import { evidence, research, versions } from "./research.ts";
import { delegation, profile } from "./profile.ts";
import { reminder } from "./scope.ts";
import { Session } from "./session.ts";
import { current, finished, line } from "./tasker.ts";
import { registerTool } from "./tool.ts";

function report(ctx: ExtensionContext, e: unknown) {
  if (ctx.hasUI) ctx.ui.notify("Tasker · " + line(e instanceof Error ? e.message : String(e), 230), "warning");
}

export default function tasker(pi: ExtensionAPI) {
  if (process.env.PI_TASKER === "0") return;
  let session: Session | undefined;
  const planner = new Planner(pi, getAgentDir(), getSupportedThinkingLevels);
  const permitted = (ctx: ExtensionContext) => ctx.isProjectTrusted() &&
    !process.argv.includes("--no-tools");

  let beforeAnalysis: string[] | undefined;
  function restoreTools() {
    if (!beforeAnalysis) return;
    const tools = beforeAnalysis;
    beforeAnalysis = undefined;
    pi.setActiveTools(tools);
  }

  function discoveryTool(name: string) {
    return inspection(name) || name === "web_search" || name === "web_read";
  }

  function activate(mode: Mode) {
    const tools = pi.getActiveTools();
    const name = toolFor(mode);
    if (mode === "discuss") {
      beforeAnalysis = tools.filter(t => !tracker(t));
      const allow = tools.filter(discoveryTool);
      if (session?.dialog?.rounds && !session.dialog.decisionId) allow.push("tasker_scope");
      pi.setActiveTools(allow);
      return true;
    }
    if (mode === "breakdown") {
      beforeAnalysis = tools.filter(t => !tracker(t));
      pi.setActiveTools([...tools.filter(inspection), "tasker_breakdown"]);
      return pi.getActiveTools().includes("tasker_breakdown");
    }
    const prior = tools.filter(tracker);
    if (prior.length !== (name ? 1 : 0) || prior[0] !== name) {
      const keep = tools.filter(t => !tracker(t));
      pi.setActiveTools(name ? [...keep, name] : keep);
    }
    return name && pi.getActiveTools().includes(name);
  }

  async function restore(ctx: ExtensionContext) {
    session?.dispose(ctx);
    session = undefined;
    if (!permitted(ctx)) return;
    try {
      await planner.recover(ctx);
      session = new Session(pi, ctx, planner);
      await session.restore(ctx);
    } catch (e) { report(ctx, e); }
  }

  registerTool(pi, () => session);
  pi.on("session_start", (_event, ctx) => restore(ctx));
  pi.on("session_tree", (_event, ctx) => restore(ctx));
  pi.on("session_compact", () => {
    if (!session) return;
    session.restored = true;
    if (session.plan && session.working) {
      session.hasHandoff = true;
      session.memory = handoff(session.plan, session.story, session.focus);
    }
  });
  pi.on("context", (event, ctx) => {
    const s = session;
    if (!s || !permitted(ctx)) return;
    const step = current(s.plan);
    s.offered = step && { id: step.id, revision: step.revision };
    const source = s.working && s.enabled && s.plan
      ? reminder(ctx, s.scope, event.messages, step?.header || s.plan.title, s.requested) : "";
    const messages = s.enabled ? planner.window(event.messages) : event.messages;
    if (planner.running && !messages.length) {
      ctx.abort();
      return { messages: [] };
    }
    return focusedMessages(messages, s.enabled ? [s.memory, source].filter(Boolean).join("\n") : "") ??
      (messages !== event.messages ? { messages } : undefined);
  });
  pi.on("session_shutdown", async (_event, ctx) => {
    if (planner.running) await planner.restore(ctx);
    session?.dispose(ctx);
    session = undefined;
  });

  pi.on("before_agent_start", async (event, ctx) => {
    const s = session;
    restoreTools();
    if (s) { s.memory = ""; s.only = undefined; s.hasHandoff = false; s.inspected = false; s.mode = "off"; }
    if (!s?.enabled || (event.messageType !== "user" && !s.dialog) || !permitted(ctx)) {
      activate("off");
      return;
    }
    const planning = !!s.dialog || s.request?.mode === "breakdown";
    const override = s.dialog?.override ?? s.request?.override;
    try {
      if (override && event.messageType === "user") {
        await planner.start(ctx, override, s.dialog?.since ?? Date.now(), planning ? "planning" : "coding");
      } else if (planning) planner.prepare(ctx, false);
    } catch (e) {
      ctx.abort();
      report(ctx, e);
      s.request = undefined;
      return;
    }
    if (s.dialog) {
      const d = s.dialog;
      s.mode = "discuss";
      activate("discuss");
      if (d.decisionId) return { systemPrompt: event.systemPrompt + "\nPartially saved. Tell the user to review /tasker plan show and retry approval or cancel. Stop." };
      s.memory = discussionMemory(d);
      const now = versions(ctx.cwd);
      if (now.join("|") !== d.versions.join("|")) {
        d.versions = now;
        d.sources = [];
        d.inspected = false;
        s.memory += "\nProject versions changed. Check the code and references again.";
      }
      if (d.rounds && event.messageType === "user") {
        const answer = excerpt(event.prompt);
        if (answer) d.answers = [...d.answers, line(answer, 240)].slice(-3);
        if (d.draft) {
          d.draft = undefined;
          s.save();
          s.draw(ctx);
        }
      }
      if (!d.rounds) {
        try {
          if (await s.board.open()) {
            const notes = projectDecisions(await s.board.relevant(), d.goal);
            if (notes) s.memory += "\n" + notes;
          }
        } catch (e) { report(ctx, e); }
      }
      const web = pi.getActiveTools().includes("web_read") && pi.getActiveTools().includes("web_search");
      return { systemPrompt: [event.systemPrompt, discussionRule(!d.rounds), delegation("discuss", planner.forQwen), research(d.versions, web)].filter(Boolean).join("\n") };
    }
    if (event.messageType !== "user") return;
    const selected = s.request ? undefined : requestedStory(event.prompt);
    const forced = s.request || (selected ? { mode: "plan" as const, story: selected } : undefined);
    s.viewed.clear();
    s.only = s.request?.only;
    const revision = s.request?.revision;
    s.requested = s.request?.scope ?? event.prompt;
    s.pendingFocus = excerpt(s.requested);
    s.request = undefined;
    s.recovered = s.reminded = false;
    s.verifiedStep = undefined;
    const ongoing = Boolean(s.plan && !finished(s.plan));
    const review = Boolean(s.plan && /^(?:slutför|verifiera|kontrollera|review|verify|finish)\b.*(?:ursprung|hela|slutkontroll|original|whole)/i.test(event.prompt));
    const run = ongoing && (startRequested(event.prompt) || forced?.mode === "continue");
    s.mode = forced?.mode || (run || (review && !/utan tasker|without tasker/i.test(event.prompt)) ? "continue" : intent(event.prompt, ongoing));
    if (s.mode === "breakdown") {
      s.select(ctx);
      s.display = "list";
      if (!activate(s.mode)) return { systemPrompt: event.systemPrompt + "\nRead only. Explain that Tasker is unavailable. Stop." };
    } else if (s.mode === "off" || !activate(s.mode)) { s.mode = "off"; activate("off"); return; }
    try {
      s.story = undefined;
      let memory = "";
      if (forced?.story && !await s.board.open()) throw new Error("Could not find the project for this story.");
      if (selected && s.mode === "plan") {
        const open = (await s.board.history(selected)).find(p => !finished(p));
        if (open) {
          s.select(ctx, await s.board.show(open.id));
          s.restored = true;
          s.mode = "continue";
        }
      }
      if (s.mode === "continue" && s.plan) {
        await s.refresh(ctx);
        if (s.only && s.plan.items.find(t => t.id === s.only)?.revision !== revision) throw new Error("The step changed. Choose again.");
        if (run && !s.plan.active && !finished(s.plan)) {
          s.select(ctx, await s.board.start(s.plan, s.only));
          s.restored = true;
        }
        if (run && (!current(s.plan) || (s.only && current(s.plan)?.id !== s.only))) throw new Error("This step is no longer available.");
        s.story = s.plan.stories.length ? await s.board.story(s.plan.stories[0]) : undefined;
        s.hasHandoff = true;
        memory = s.restored ? handoff(s.plan, s.story, s.focus) :
          ["Goal " + line(s.plan.title, 90), status(s.plan), projectDecisions(s.plan.decisions, s.plan.title)].filter(Boolean).join("\n");
        s.restored = false;
      } else if (await s.board.open()) {
        if (forced?.story) {
          s.story = await s.board.story(forced.story);
          memory = storyBrief(s.story, await s.board.relevant(s.story));
        } else if (s.mode === "plan" || s.mode === "stories" || s.mode === "breakdown") {
          memory = projectDecisions(await s.board.relevant(), event.prompt);
        }
      }
      if ((s.mode === "plan" || s.mode === "stories") && s.plan) s.select(ctx);
      s.memory = memory;
      const check = s.mode === "plan" && (s.story || /spring boot|oauth|openid|\b(?:react|next[.]?js|angular|vue|svelte|vite|rust|jdk|typescript)\b|upgrade|uppgradera/i.test(event.prompt));
      const web = pi.getActiveTools().includes("web_read") && pi.getActiveTools().includes("web_search");
      return { systemPrompt: [event.systemPrompt, "Use the user’s language in chat. Write Tasker records, documentation and UI labels in English unless explicitly requested otherwise.", instructions(s.mode, forced?.story, profile(planner.modelId ?? ctx.model?.id), s.only),
        s.mode === "breakdown" ? delegation("breakdown", planner.forQwen) : "",
        check ? research(versions(ctx.cwd), web) : "",
        s.plan && /\b(?:commit|checka in)\b/i.test(event.prompt) ? "Only if the user requests a Git commit, include the applicable Tasker ID in a Tasker: trailer." : ""].filter(Boolean).join("\n") };
    } catch (e) {
      report(ctx, e);
      if (s.mode === "breakdown" || run) {
        if (!beforeAnalysis) beforeAnalysis = pi.getActiveTools().filter(t => !tracker(t));
        pi.setActiveTools([]);
        return { systemPrompt: event.systemPrompt + "\nTasker failed to access or claim this plan. Explain the blocker and stop." };
      }
      s.mode = "off";
      activate("off");
      if (forced?.story) return { systemPrompt: event.systemPrompt + "\nStory could not be loaded. Stop and report this to the user." };
    }
  });

  pi.on("agent_start", (_event, ctx) => {
    const s = session;
    if (!s || !["plan", "continue", "breakdown", "discuss"].includes(s.mode) || !s.enabled) return;
    s.working = true;
    s.started = Date.now();
    s.input = s.output = 0;
    s.draw(ctx);
  });
  pi.on("tool_call", event => {
    const s = session;
    if (s && planner.planning && inspection(event.toolName) && !projectRead(s.board.key, s.board.cwd, event.input)) {
      return { block: true, reason: "Planning can inspect ordinary files inside the current project only." };
    }
    if (s?.dialog) {
      if (discoveryTool(event.toolName) || (event.toolName === "tasker_scope" && s.dialog?.rounds)) return;
      return { block: true, reason: "Read-only discussion. Inspect and ask the user before previewing scope." };
    }
    if (beforeAnalysis && (!s || s.mode !== "breakdown" ||
        (!inspection(event.toolName) && event.toolName !== "tasker_breakdown"))) {
      return { block: true, reason: "Planning only. No shell, edits or execution. Read the relevant code and save a proposed plan." };
    }
    if (s?.working && s.only && current(s.plan)?.id !== s.only) {
      return { block: true, reason: "Selected step is no longer active. Stop now." };
    }
    if (!s?.working || tracker(event.toolName)) return;
    if (s.plan?.active && !current(s.plan) && ["write", "edit", "bash"].includes(event.toolName)) {
      return { block: true, reason: status(s.plan) };
    }
    if (!s.story || s.mode !== "plan" || s.plan) return;
    // The chosen story is already available. Start with one reproducible plan
    // before invoking a shell or creating files for that story.
    if (["bash", "edit", "write"].includes(event.toolName)) {
      return { block: true, reason: `Plan ${s.story.id} first. Call tasker with action=plan, text=goal and steps. The story is attached.` };
    }
  });
  pi.on("tool_result", async (event, ctx) => {
    const s = session;
    if (s?.working && !event.isError && inspection(event.toolName)) {
      s.inspected = true;
      if (s.dialog) s.dialog.inspected = true;
    }
    if (s?.enabled && !event.isError && (event.toolName === "web_read" || event.toolName === "web_search") &&
        event.content.length === 1 && event.content[0].type === "text" && permitted(ctx)) {
      const result = s.docs.inspect(event.toolName, event.content[0].text, s.dialog?.versions || versions(ctx.cwd));
      if (s.working && s.dialog && event.toolName === "web_read") {
        const url = evidence(event.content);
        if (url) {
          const note = result?.warning ? url + " (" + result.warning + ")" : url;
          s.dialog.sources = [...new Set([...s.dialog.sources, note])].slice(-3);
        }
      }
      if (result) return {content: [{type: "text" as const, text: result.text}]};
    }
    if (s?.working && current(s.plan) && !tracker(event.toolName)) {
      if (!event.isError) s.workObserved = true;
      if (!event.isError && event.toolName === "bash") await s.git?.observe(event.input.command, event.content);
      s.checkpoint.observe(ctx.cwd, event.toolName, event.input, event.isError);
    }
  });
  pi.on("turn_end", (event, ctx) => {
    const s = session;
    if (s?.working && s.only && current(s.plan)?.id !== s.only) {
      s.memory = "The selected step is no longer active. Report the result and stop.";
      if (!beforeAnalysis) beforeAnalysis = pi.getActiveTools().filter(t => !tracker(t));
      pi.setActiveTools([]);
    } else if (s?.working && s.plan && finished(s.plan)) activate("off");
    if (s?.working && current(s.plan) && event.message.role === "assistant") {
      s.input += event.message.usage.input;
      s.output += event.message.usage.output;
    }
    if (s?.working && s.enabled && !ctx.hasPendingMessages()) return followThrough(event, s);
  });
  pi.on("agent_settled", async (_event, ctx) => {
    try { await planner.restore(ctx); } catch (e) { report(ctx, e); }
    restoreTools();
    if (!session?.working) return;
    try { await session.settle(ctx); } catch (e) { report(ctx, e); }
  });

  pi.registerCommand("tasker", {
    description: "Plan, break down and track work · /tasker help",
    getArgumentCompletions: prefix => completions(prefix, session?.dialog),
    async handler(args, ctx) {
      if (!session || !permitted(ctx)) return ctx.ui.notify("Tasker requires a trusted Pi project with tools enabled.", "warning");
      try { await command(session, ctx, args); } catch (e) { report(ctx, e); }
    },
  });
}
