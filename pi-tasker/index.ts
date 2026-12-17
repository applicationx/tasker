import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { command, commands } from "./commands.ts";
import { excerpt, focusedMessages, followThrough, handoff, instructions, intent, projectDecisions, requestedStory, status, storyBrief, toolFor, tracker, type Mode } from "./context.ts";
import { Session } from "./session.ts";
import { current, finished, line } from "./tasker.ts";
import { registerTool } from "./tool.ts";

function report(ctx: ExtensionContext, e: unknown) {
  if (ctx.hasUI) ctx.ui.notify("Tasker · " + line(e instanceof Error ? e.message : String(e), 230), "warning");
}

export default function tasker(pi: ExtensionAPI) {
  if (process.env.PI_TASKER === "0") return;
  let session: Session | undefined;
  const permitted = (ctx: ExtensionContext) => ctx.isProjectTrusted() &&
    !process.argv.includes("--no-tools");

  function activate(mode: Mode) {
    const tools = pi.getActiveTools();
    const name = toolFor(mode);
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
      session = new Session(pi, ctx);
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
    return focusedMessages(event.messages, s.enabled ? s.memory : "");
  });
  pi.on("session_shutdown", (_event, ctx) => {
    session?.dispose(ctx);
    session = undefined;
  });

  pi.on("before_agent_start", async (event, ctx) => {
    const s = session;
    if (s) { s.memory = ""; s.hasHandoff = false; }
    if (!s?.enabled || event.messageType !== "user" || !permitted(ctx)) {
      activate("off");
      return;
    }
    const selected = s.request ? undefined : requestedStory(event.prompt);
    const forced = s.request || (selected ? { mode: "plan" as const, story: selected } : undefined);
    s.pendingFocus = excerpt(s.request?.scope ?? event.prompt);
    s.request = undefined;
    s.recovered = s.reminded = false;
    const ongoing = Boolean(s.plan && !finished(s.plan));
    s.mode = forced?.mode || intent(event.prompt, ongoing);
    if (s.mode === "off" || !activate(s.mode)) { s.mode = "off"; activate("off"); return; }
    try {
      s.story = undefined;
      let memory = "";
      if (forced?.story && !await s.board.open()) throw new Error("Hittade inte projektet för denna story.");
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
        s.story = s.plan.stories.length ? await s.board.story(s.plan.stories[0]) : undefined;
        s.hasHandoff = true;
        // A scope change belongs to this plan. A plain "continue" must never
        // overwrite the original request in the local selection.
        if (!forced && s.pendingFocus && /^(?:lägg |ändra |behåll |se till|glöm inte|även |komplettera |include |also |add |keep |make sure |instead )/i.test(s.pendingFocus)) {
          const base = s.focus || s.plan.brief || s.plan.title;
          s.focus = line(base, 260) + " · Update: " + line(s.pendingFocus, 162);
          s.save();
        }
        memory = s.restored ? handoff(s.plan, s.story, s.focus) :
          ["Goal " + line(s.plan.title, 90), status(s.plan), projectDecisions(s.plan.decisions, s.plan.title)].filter(Boolean).join("\n");
        s.restored = false;
      } else if (await s.board.open()) {
        if (forced?.story) {
          s.story = await s.board.story(forced.story);
          memory = storyBrief(s.story, await s.board.relevant(s.story));
        } else if (s.mode === "plan" || s.mode === "stories") {
          memory = projectDecisions(await s.board.relevant(), event.prompt);
        }
      }
      if ((s.mode === "plan" || s.mode === "stories") && s.plan) s.select(ctx);
      s.memory = memory;
      return { systemPrompt: event.systemPrompt + "\n" + instructions(s.mode, forced?.story) };
    } catch (e) {
      s.mode = "off";
      activate("off");
      report(ctx, e);
      if (forced?.story) return { systemPrompt: event.systemPrompt + "\nStory could not be loaded. Stop and report this to the user." };
    }
  });

  pi.on("agent_start", (_event, ctx) => {
    const s = session;
    if (!s || !["plan", "continue"].includes(s.mode) || !s.enabled) return;
    s.working = true;
    s.started = Date.now();
    s.input = s.output = 0;
    s.draw(ctx);
  });
  pi.on("tool_call", event => {
    const s = session;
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
  pi.on("tool_result", (event, ctx) => {
    const s = session;
    if (s?.working && current(s.plan) && !tracker(event.toolName)) {
      if (!event.isError) s.workObserved = true;
      s.checkpoint.observe(ctx.cwd, event.toolName, event.input, event.isError);
    }
  });
  pi.on("turn_end", (event, ctx) => {
    const s = session;
    if (s?.working && s.plan && finished(s.plan)) activate("off");
    if (s?.working && current(s.plan) && event.message.role === "assistant") {
      s.input += event.message.usage.input;
      s.output += event.message.usage.output;
    }
    if (s?.working && s.enabled && !ctx.hasPendingMessages()) return followThrough(event, s);
  });
  pi.on("agent_end", async (_event, ctx) => {
    if (!session?.working) return;
    try { await session.settle(ctx); } catch (e) { report(ctx, e); }
  });

  pi.registerCommand("tasker", {
    description: "Changesets, user stories, fakta och beslut · /tasker help",
    getArgumentCompletions: prefix => commands.filter(c => c.startsWith(prefix)).map(value => ({ value, label: value })),
    async handler(args, ctx) {
      if (!session || !permitted(ctx)) return ctx.ui.notify("Tasker kräver ett betrott Pi-projekt med verktyg aktiverade.", "warning");
      try { await command(session, ctx, args); } catch (e) { report(ctx, e); }
    },
  });
}
