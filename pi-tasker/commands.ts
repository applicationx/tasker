import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { checkLimit, guideLimit, available, current, finished, line, type Plan } from "./tasker.ts";
import { carry, entry } from "./scope.ts";
import { summarize } from "./summary.ts";
import { planmode } from "./planning.ts";
import type { Session } from "./session.ts";

const options = {
  plan: "Utred målet med frågor före godkännande",
  breakdown: "Undersök och spara väntande steg",
  implement: "Planera och börja koda direkt",
  run: "Välj story, changeset eller ett steg i trädet",
  stories: "Välj en story eller skapa backlogg",
  start: "Starta en story med ID",
  show: "Visa steg, kontroller och beslut",
  history: "Välj ett tidigare changeset",
  summarize: "Sammanfatta changeset, story eller steg med Git och kontroller",
  resume: "Välj ett changeset med ID",
  fresh: "Öppna ny session med överlämning",
  facts: "Sök fakta",
  fact: "Spara en uppgift med källa",
  decisions: "Läs beslut",
  decide: "Föreslå beslut och ange skäl",
  accept: "Granska och godkänn ett beslut",
  compact: "Minimera listan",
  hide: "Dölj listan",
  model: "Visa eller välj modell och tänknivå för planering och kodning",
  web: "Öppna Tasker i webbläsaren",
  off: "Pausa Tasker i sessionen",
  on: "Aktivera Tasker i sessionen",
  help: "Visa kommandon",
};
const planning = {
  "plan show": "Granska utkastet",
  "plan approve": "Spara utkast och godkänn beslut utan att starta kodning",
  "plan cancel": "Avbryt planläget",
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
  "Planera",
  "  /tasker plan <mål>  ·  undersök och ställ följdfrågor",
  "  /tasker plan show  ·  visa förslaget",
  "  /tasker plan approve  ·  spara och godkänn beslutet",
  "  /tasker plan cancel  ·  avbryt planläget",
  "  /tasker breakdown <uppdrag>  ·  spara väntande steg",
  "  /tasker stories [mål]  ·  välj en story eller skapa backlogg",
  "Arbeta",
  "  /tasker implement <uppdrag>  ·  planera och börja koda",
  "  /tasker run  ·  välj i trädet   /tasker run <plan-id>  ·  kör direkt",
  "  /tasker start <story-id> [avgränsning]  ·  starta eller fortsätt",
  "  /tasker history [story-id]  ·  /tasker resume <plan-id>",
  "  /tasker fresh [plan-id]  ·  ny session med överlämning",
  "  /tasker summarize [id]  ·  arbete, kontroller, beslut och commits",
  "Fakta och beslut",
  "  /tasker fact <uppgift med källa>  ·  /tasker facts [sökord]",
  "  /tasker decide <beslut> | <skäl>  ·  /tasker decisions [sökord]",
  "  /tasker accept <besluts-id>  ·  granska och godkänn",
  "Visa",
  "  /tasker show  ·  /tasker compact  ·  /tasker hide  ·  /tasker web",
  "  /tasker model  ·  visa modeller och tänknivå",
  "  /tasker model plan|breakdown|both|code <provider/id|current> [high]",
  "  /tasker model code reset  ·  använd Pi:s val vid kodning",
  "  /tasker off  ·  /tasker on  ·  /tasker help",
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
  if (s.dialog) throw new Error("Avsluta planläget med /tasker plan approve eller /tasker plan cancel först.");
  if (op === "model") return s.planner.configure(ctx, value);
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
  if ((op === "implement" || op === "stories" || op === "breakdown") && value) {
    if (!ctx.isIdle()) throw new Error("Vänta tills Pi är klar med nuvarande steg.");
    const selected = op === "stories" ? {} : route(op === "breakdown" ? "breakdown" : "code");
    s.request = { mode: op === "implement" ? "plan" : op, ...selected };
    s.pi.sendUserMessage(op === "stories" ? "Planera user stories i backloggen. " + value : value);
    return;
  }
  if (op === "implement" || op === "breakdown") return ctx.ui.notify(help, "info");
  if (!await b.open(["fact", "decide"].includes(op))) {
    return ctx.ui.notify("Inget projekt ännu. Använd /tasker plan <uppdrag> eller /tasker stories <mål>.", "info");
  }
  if (op === "summarize") {
    const id = value || s.plan?.id;
    if (!id) {
      const row = await paged(ctx, "Sammanfatta changeset · " + b.prefix,
        offset => b.history(undefined, 26, offset), r => r.id + " · " + line(r.title));
      if (!row) return;
      return ctx.ui.notify(await summarize(b, row.id), "info");
    }
    return ctx.ui.notify(await summarize(b, id), "info");
  }
  if (op === "run") {
    if (!ctx.isIdle()) throw new Error("Vänta tills Pi är klar med nuvarande steg.");
    const choice = value ? { plan: value } : await s.pick(ctx);
    if (!choice) return;
    if ("story" in choice) return command(s, ctx, (once ? "start --current " : "start ") + choice.story);
    const plan = await b.show(choice.plan);
    if (finished(plan)) throw new Error("Planen är redan avslutad.");
    const next = available(plan, choice.step);
    if (!next || (choice.revision !== undefined && next.revision !== choice.revision)) {
      throw new Error("Steget är ändrat, tilldelat eller blockerat. Kontrollera /tasker run igen.");
    }
    const selected = route("code");
    s.select(ctx, plan);
    s.restored = true;
    s.request = { mode: "continue", only: choice.step, revision: choice.revision, ...selected };
    s.pi.sendUserMessage(choice.step
      ? "Genomför och verifiera endast " + choice.step + " i " + plan.id + ". Stanna efter det steget."
      : "Genomför det valda uppdraget i den här projektmappen. Planen är laddad. Börja med det aktuella steget, verifiera det och anropa tasker done. Då får du nästa steg. Fortsätt tills hela uppdraget är verifierat.");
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
    if (!ctx.isIdle()) throw new Error("Vänta tills Pi är klar med nuvarande steg.");
    const story = rest[0] ? await b.story(rest[0]) :
      await paged(ctx, "Starta eller fortsätt en story", offset => b.stories(26, offset),
        t => `${t.id} · ${line(t.state)} · ${line(t.header)}`);
    if (!story) return;
    const selected = route("code");
    const plans = await b.history(story.id);
    const ongoing = plans.find(p => !finished(p));
    if (ongoing && !rest[1]) {
      s.select(ctx, await b.show(ongoing.id));
      s.restored = true;
      s.request = { mode: "continue", story: story.id, ...selected };
      s.pi.sendUserMessage(`Fortsätt med ${story.id} i ${ongoing.id}.`);
    } else {
      s.request = { mode: "plan", story: story.id, scope: rest.slice(1).join(" "), ...selected };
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
      const selected = s.selectionOf(ctx, plan.id);
      const pointer = { ...s.pointer(), plan: plan.id, focus: selected?.focus,
        scope: carry(ctx, selected?.scope || {}), display: "list" };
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
