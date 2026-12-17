import { byContent, byId, head, outstanding, type Match } from "./git.ts";
import { pages } from "./run-tree.ts";
import { checkLimit, guideLimit, current, finished, line, sensitive, type Board, type Decision, type Plan, type Step, type Story } from "./tasker.ts";

// Summaries are rendered directly to the user on request. No model or remote
// service is involved. Keep commit bodies, paths outside the step and diffs out.
export async function summarize(b: Board, value: string) {
  const id = value.trim().toUpperCase();
  const plans: Plan[] = [];
  let story: Story | undefined;
  let single: string | undefined;
  if (/-R[1-9]\d*$/.test(id)) plans.push(await b.show(id));
  else {
    const task = await b.task(id);
    if (task.type === "story") {
      story = task;
      for (const p of await pages(offset => b.history(id, 100, offset))) plans.push(await b.show(p.id));
    } else {
      single = id;
      const refs = new Set(task.context_refs.filter(r => r.kind === "resource" && r.role === "implements").map(r => r.id));
      for (const p of await pages(offset => b.history(undefined, 100, offset))) {
        if (refs.has(p.id)) plans.push(await b.show(p.id));
      }
      if (!plans.length) throw new Error("Det här steget saknar ett changeset. Välj ett changeset eller en story.");
    }
  }
  const lines: string[] = [];
  const targets = new Set([id]);
  const steps = new Map<string, Step>();
  const decisions = new Map<string, Decision>();
  if (story) {
    lines.push(story.id + "  " + line(story.header) + " · " + line(story.state) + " · " + plans.length + " changesets");
    if (story.description) lines.push(line(story.description, 650));
    for (const c of story.acceptance_criteria) lines.push((c.completed ? "  ✓ " : "  □ ") + line(c.text, 220));
    for (const d of await b.relevant(story)) if (d.scope === "linked") decisions.set(d.id, d);
    if (!plans.length) lines.push("Ännu inte nedbruten i steg.");
  }
  for (const p of plans) {
    if (!single) targets.add(p.id);
    lines.push("", `${p.id}  ${line(p.title)} · ${p.done}/${p.total} klara` +
      (p.status === "archived" ? " · arkiverat" : finished(p) ? " · avslutat" : p.active ? " · pågår" : " · väntande"));
    if (p.brief) lines.push(line(p.brief, 600));
    if (!story && p.stories.length) lines.push("Story · " + p.stories.join(", "));
    for (const t of p.items) {
      if (single && t.id !== single) continue;
      steps.set(t.id, t);
      targets.add(t.id);
      const state = p.workflow.states[t.state];
      const symbol = state?.terminal ? state.dependency_satisfied ? "✓" : "×" :
        t.blocked_by.length ? "◇" : t.state === p.workflow.claim_state ? "●" : "□";
      const wait = t.blocked_by.length ? " · väntar på " + t.blocked_by.join(", ") : "";
      const who = t.assignee && !state?.terminal ? " · " + line(t.assignee, 45) : "";
      lines.push(`${symbol} ${t.id}  ${line(t.header)}${wait}${who}`);
      if (t.guide) lines.push("   Genomförande · " + line(t.guide, guideLimit));
      if (t.expectation) lines.push("   Kontroll · " + line(t.expectation, checkLimit));
      if (t.progress) lines.push("   " + line(t.progress, 420));
    }
    const next = current(p) || p.items.find(t => !p.workflow.states[t.state]?.terminal && !t.blocked_by.length);
    if (next && !single && !finished(p)) lines.push("Aktuellt · " + next.id + "  " + line(next.header));
    for (const d of p.decisions) if (d.scope === "linked") decisions.set(d.id, d);
    for (const r of p.references) lines.push("Fakta · " + r.id + "  " + line(r.title, 160));
  }
  for (const d of decisions.values()) lines.push("Beslut · " + d.id + " · " + d.status + " · " + line(d.title));
  const result = await commits(b.key, [...targets], [...steps.values()]);
  return [...lines, "", ...result].join("\n").trim();
}

async function commits(root: string, ids: string[], steps: Step[]) {
  const tip = await head(root);
  const links = new Map<string, Match>();
  const lines: string[] = [];
  const remember = (m: Match) => {
    const key = m.hash + "-" + m.target;
    if (!links.has(key)) links.set(key, m);
  };
  let partial = false;
  if (tip && tip !== "unborn") {
    const direct = await byId(root, ids, tip);
    if (!direct) partial = true;
    direct?.forEach(remember);
  }
  for (const step of steps) {
    const record = step.git;
    if (!record) continue;
    if (tip) {
      const [matches, pending] = await Promise.all([byContent(root, step.id, record, tip), outstanding(root, record, tip)]);
      if (!matches || !pending) partial = true;
      matches?.filter(m => m.kind === "content").forEach(remember);
      if (pending?.length) lines.push(step.id + " · annan version eller saknas i HEAD · " + pending.join(", "));
      if (!record.commits.length) matches?.filter(m => m.kind === "possible").forEach(remember);
    }
    for (const hash of record.commits) remember({ hash, target: step.id, kind: "saved", subject: "" });
  }
  const labels = { id: "ID i commit", content: "filinnehåll matchar", saved: "sparad vid steg", possible: "möjlig filträff" };
  const out = ["Git" + (tip ? tip === "unborn" ? " · ännu inga commits" : " · lokal historik" : " · lokal historik saknas eller är avstängd")];
  const matches = [...links.values()];
  if (!matches.length && tip && tip !== "unborn") out.push("Inga kopplade commits i granskad historik.");
  for (const m of matches) {
    const title = m.subject && !sensitive(m.subject) ? "  " + line(m.subject, 105) : "";
    out.push(`${m.kind === "possible" ? "?" : "·"} ${m.hash.slice(0, 12)}  ${m.target} · ${labels[m.kind]}${title}`);
  }
  if (partial) out.push("Delar av Git-historiken kunde inte läsas.");
  return [...out, ...lines];
}
