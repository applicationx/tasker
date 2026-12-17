import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { current, finished, line, type Plan } from "./tasker.ts";
import { entry, type Session } from "./session.ts";

const actions = [
  ["show", "Visa alla steg"], ["history", "Öppna ett changeset"], ["fresh", "Ny Pi-session med samma plan"],
  ["stories", "Välj en user story"], ["decisions", "Läs beslut"], ["facts", "Sök fakta"],
  ["compact", "Minimera listan"], ["hide", "Dölj listan"], ["web", "Öppna Tasker i webbläsaren"],
  ["help", "Visa kommandon"],
];

export const commands = ["plan", "stories", "start", "history", "resume", "show", "fresh", "facts", "fact",
  "decisions", "decide", "accept", "compact", "hide", "web", "off", "on", "help"];

const help = [
  "/tasker plan <uppdrag>  ·  ett nytt changeset",
  "/tasker stories [mål]  ·  visa eller planera backloggen",
  "/tasker start <story-id> [avgränsning]  ·  starta eller fortsätt",
  "/tasker history [story-id]  ·  /tasker resume <plan-id>",
  "/tasker fresh [plan-id]  ·  ny session med överlämning",
  "/tasker fact <uppgift med källa>  ·  /tasker facts [sökord]",
  "/tasker decide <beslut> | <skäl>  ·  /tasker decisions [sökord]  ·  /tasker accept <id>",
  "/tasker show · compact · hide · web · off · on",
].join("\n");

async function select<T>(ctx: ExtensionCommandContext, title: string, rows: T[], render: (row: T) => string) {
  if (!rows.length) { ctx.ui.notify("Inga träffar.", "info"); return; }
  const labels = rows.map(render);
  const label = await ctx.ui.select(title, labels);
  return label === undefined ? undefined : rows[labels.indexOf(label)];
}

async function paged<T>(ctx: ExtensionCommandContext, title: string, read: (offset: number) => Promise<T[]>, render: (row: T) => string) {
  let offset = 0;
  while (true) {
    const rows = await read(offset);
    const labels = rows.slice(0, 25).map(render);
    if (!rows.length) { ctx.ui.notify("Inga träffar.", "info"); return; }
    if (rows.length > 25) labels.push("Nästa sida →");
    if (offset > 0) labels.push("← Föregående sida");
    const selected = await ctx.ui.select(title, labels);
    if (!selected) return;
    if (selected === "Nästa sida →") offset += 25;
    else if (selected === "← Föregående sida") offset -= 25;
    else return rows[labels.indexOf(selected)];
  }
}

function inspect(ctx: ExtensionCommandContext, plan: Plan) {
  ctx.ui.notify([
    plan.id + " · " + line(plan.title),
    ...(plan.brief ? [line(plan.brief, 600)] : []),
    ...plan.items.map(t => `${t.id}  ${line(t.state)}  ${line(t.header)}${t.blocked_by.length ? " ← " + t.blocked_by.join(", ") : ""}`),
    ...plan.decisions.map(d => `${d.id}  ${d.status}  ${line(d.title)}`),
    ...plan.references.map(f => `${f.id}  ${line(f.title)}`),
  ].join("\n"), "info");
}

export async function command(s: Session, ctx: ExtensionCommandContext, args: string) {
  let [op, ...rest] = args.trim().split(/\s+/);
  const value = rest.join(" ");
  const b = s.board;
  if (!op) {
    const selection = await select(ctx, "Tasker", actions, row => row[1]);
    if (!selection) return;
    op = selection[0];
  }
  if (op === "help" || !commands.includes(op)) return ctx.ui.notify(help, "info");
  if (op === "off" || op === "on") {
    s.enabled = op === "on";
    s.save();
    s.draw(ctx);
    return ctx.ui.notify(s.enabled ? "Tasker aktiverat" : "Tasker pausat i sessionen", "info");
  }
  if (!s.enabled) throw new Error("Aktivera med /tasker on.");
  if (op === "compact" || op === "hide") {
    s.display = op === "hide" ? "hidden" : "compact";
    s.save();
    return s.draw(ctx);
  }
  if ((op === "plan" || op === "stories") && value) {
    if (!ctx.isIdle()) throw new Error("Vänta tills Pi är klar med nuvarande steg.");
    s.request = { mode: op };
    s.pi.sendUserMessage(op === "plan" ? value : "Planera user stories i backloggen. " + value);
    return;
  }
  if (op === "plan") return ctx.ui.notify(help, "info");
  if (!await b.open(["fact", "decide"].includes(op))) {
    return ctx.ui.notify("Inget projekt ännu. Använd /tasker plan <uppdrag> eller /tasker stories <mål>.", "info");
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
    if (!ctx.isIdle()) throw new Error("Vänta tills Pi är klar med nuvarande steg.");
    const story = rest[0] ? await b.story(rest[0]) :
      await paged(ctx, "Starta eller fortsätt en story", offset => b.stories(26, offset),
        t => `${t.id} · ${line(t.state)} · ${line(t.header)}`);
    if (!story) return;
    const plans = await b.history(story.id);
    const ongoing = plans.find(p => !finished(p));
    if (ongoing && !rest[1]) {
      s.select(ctx, await b.show(ongoing.id));
      s.restored = true;
      s.request = { mode: "continue", story: story.id };
      s.pi.sendUserMessage(`Fortsätt med ${story.id} i ${ongoing.id}.`);
    } else {
      s.request = { mode: "plan", story: story.id, scope: rest.slice(1).join(" ") };
      s.pi.sendUserMessage(`Börja med story ${story.id}. Använd den bifogade storyn och skapa först planen med verktyget tasker (action=plan). Implementera och verifiera i den aktuella projektmappen. ${rest.slice(1).join(" ")}`.trim());
    }
    return;
  }
  if (op === "history" || op === "resume" || op === "fresh") {
    if (!ctx.isIdle()) throw new Error("Vänta tills aktuellt steg har sparats.");
    const id = op === "history" ? undefined : value || (op === "fresh" ? s.plan?.id : undefined);
    const chosen = id || (await paged(ctx, "Öppna changeset · " + b.prefix,
      offset => b.history(value || undefined, 26, offset), r => `${r.id} · ${r.done}/${r.total} · ${line(r.title)}`))?.id;
    if (!chosen) return;
    const plan = await b.show(chosen);
    if (op === "fresh") {
      const pointer = { ...s.pointer(), plan: plan.id, focus: s.focusOf(ctx, plan.id), display: "list" };
      await ctx.newSession({
        parentSession: ctx.sessionManager.getSessionFile(),
        setup: async manager => { manager.appendCustomEntry(entry, pointer); },
        withSession: async next => {
          if (!finished(plan)) next.ui.setEditorText("Fortsätt med " + (current(plan)?.id || plan.id));
          next.ui.notify(`${plan.id} laddat. Granska nästa steg innan du skickar.`, "info");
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
    return ctx.ui.notify(facts.map(f => `${f.id}  ${line(f.title, 180)}`).join("\n") || "Inga fakta.", "info");
  }
  if (op === "decisions") {
    const selected = await select(ctx, "Beslut · " + b.prefix, (await b.decisions(value)).reverse(),
      d => `${d.id}  ${d.status}  ${line(d.title)}`);
    if (selected) {
      const d = await b.decision(selected.id);
      ctx.ui.notify(`${d.id} · ${d.status}\n${line(d.content || d.title, 2000)}`, "info");
    }
    return;
  }
  if (op === "fact") {
    const fact = await b.fact(value, s.plan);
    ctx.ui.notify(fact.id + " sparad", "info");
  }
  if (op === "decide" || op === "accept") {
    const [title, reason] = value.split("|").map(t => t.trim());
    if (op === "decide" && (!title || !reason)) throw new Error("/tasker decide <beslut> | <skäl>");
    const decision = op === "accept" ? await b.decision(value) : await b.propose(title, reason, s.plan);
    if (decision.status !== "proposed") return ctx.ui.notify(decision.id + " · " + decision.status, "info");
    const yes = await ctx.ui.confirm("Godkänn " + decision.id + " · " + decision.scope + "?", line(decision.content || decision.title, 1600));
    if (yes) await b.accept(decision);
    ctx.ui.notify(decision.id + (yes ? " godkänt" : " kvar som förslag"), "info");
  }
  await s.refresh(ctx);
}
