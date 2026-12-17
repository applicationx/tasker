import type { ContextEvent, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { line, sensitive } from "./tasker.ts";

export const entry = "tasker.selection.v1";

// A branch references its own user entries. Only /tasker fresh carries
// bounded, filtered text in the new *private* Pi selection. No file reads.
type Source = { entry: string } | { carried: string };
export type Scope = { original?: Source; changes?: Source[] };

export function plain(prompt: string) {
  const clean = prompt.replace(/^\s*<skill\b[^>]*>[\s\S]*?<\/skill>\s*/i, "");
  if (!clean || sensitive(clean) || /<skill\b|<file\b|```|~~~|data:\S+;base64,|\S{90,}/i.test(clean)) return "";
  return clean.split(/\r?\n/).map(p => line(p, p.length + 1)).filter(Boolean).join("\n");
}

type Message = ContextEvent["messages"][number];

function userText(m: Message) {
  if (m.role !== "user") return "";
  if (typeof m.content === "string") return plain(m.content);
  if (!m.content.every(c => c.type === "text")) return "";
  return plain(m.content.map(c => c.type === "text" ? c.text : "").join("\n"));
}

export function link(ctx: ExtensionContext, expected: string): Source | undefined {
  const text = plain(expected);
  if (!text) return;
  const last = ctx.sessionManager.getBranch().findLast(e => e.type === "message" && e.message.role === "user");
  if (last?.type === "message" && userText(last.message) === text) return { entry: last.id };
}

function resolve(ctx: ExtensionContext, source?: Source) {
  if (!source) return "";
  if ("carried" in source) return plain(source.carried);
  const entry = ctx.sessionManager.getEntry(source.entry);
  return entry?.type === "message" ? userText(entry.message) : "";
}

export function carry(ctx: ExtensionContext, scope: Scope): Scope {
  function copy(source: Source | undefined, length: number) {
    const text = resolve(ctx, source);
    if (!text || text.length > length) return;
    return { carried: text };
  }
  return {
    original: copy(scope.original, 16000),
    changes: scope.changes?.slice(-3).flatMap(c => copy(c, 1400) || []),
  };
}

export function amended(prompt: string) {
  return /^(?:lägg |ändra |behåll |se till|glöm inte|även |förresten|uppdatera även|komplettera |include |also |add |keep |make sure |instead |use .*instead)|\b(?:i stället|istället|instead of)\b/iu.test(prompt.trim());
}

function sections(text: string) {
  const rows: string[] = [];
  for (const paragraph of text.split("\n")) {
    let rest = paragraph;
    while (rest.length > 960) {
      const cut = Math.max(rest.lastIndexOf(". ", 956) + 1, rest.lastIndexOf(" ", 956), 1);
      const n = cut < 400 ? 956 : cut;
      rows.push(rest.slice(0, n));
      rest = rest.slice(n).trim();
    }
    if (rest) rows.push(rest);
  }
  return rows;
}

function heading(text: string) {
  return /^(?:#{1,4}\s*)?(?:(?:etapp|fas|steg|phase|stage|step)\s+)?(\d{1,2})[.): -]\s*/i.exec(text)?.[1];
}

function terms(text: string) {
  return (text.toLowerCase().match(/[\p{L}\d_.-]{3,}/gu) || [])
    .filter(x => !/^(?:and|the|för|ett|att|med|som|till|och|den|det|ska|samt|this|step|etapp|stage|test|tests)$/.test(x));
}

function relevant(parts: string[], subject: string, requested: string) {
  const numbered = /(?:etapp|steg|fas|stage|step|phase)\s*#?(\d{1,2})\b/i.exec(requested)?.[1] || heading(subject);
  if (numbered) {
    const match = parts.findIndex(p => heading(p) === numbered);
    if (match >= 0) return match;
  }
  const clues = new Set(terms(subject + " " + requested));
  const scores = parts.map(p => [...new Set(terms(p))].filter(term => clues.has(term)).length);
  return scores.indexOf(Math.max(...scores));
}

export function page(ctx: ExtensionContext, scope: Scope, query: string, viewed?: Set<number>) {
  const rows = sections(resolve(ctx, scope.original));
  const n = Number(query.trim() || 1);
  if (!Number.isInteger(n) || !rows[n - 1]) return "No such original section. Available: " + rows.length;
  if (viewed?.has(n)) return "Already supplied. Use the existing requirement and inspect the implementation. Do not fetch it again.";
  if (viewed && viewed.size >= 3) return "Focus on the current step. Verify in code or state the remaining uncertainty. No more scope lookups for this request.";
  viewed?.add(n);
  return "Earlier request (reference only) " + n + "/" + rows.length + ": " + rows[n - 1];
}

/** No extra copy on normal turns. Recover one relevant passage and later
 * changes only when the corresponding user messages left the model view. */
export function reminder(ctx: ExtensionContext, scope: Scope, messages: ContextEvent["messages"], subject: string, requested: string) {
  if (!scope.original && !scope.changes?.length) return "";
  const visible = new Set(messages.filter(m => m.role === "user").map(userText));
  const original = resolve(ctx, scope.original);
  const changes = (scope.changes || []).map(c => resolve(ctx, c)).filter(t => t && !visible.has(t));
  const out: string[] = [];
  if (original.length > 440 && !visible.has(original)) {
    const rows = sections(original);
    const i = relevant(rows, subject, requested);
    const review = /(?:slutkontroll|hela .*uppdrag|full review|original request|entire request)/i.test(requested);
    const stepNumber = /(?:etapp|steg|fas|stage|step|phase)\s*#?\d{1,2}\b/i.test(requested);
    if (review && original.length <= 4200) {
      out.push("Original requirements for final verification. Earlier pause points are historical.\n" + original);
    } else {
      if (i && !heading(rows[0])) out.push("Original goal: " + line(rows[0], 300));
      out.push(`Earlier requirement ${i+1}/${rows.length} (reference only): ${rows[i]}`);
      if (rows.length > 1 && !stepNumber) out.push('Only for a missing requirement: tasker recall(id="scope", text=section number). Never enumerate.');
    }
  }
  if (changes.length) out.push("Later changes override earlier text: " + line(changes.reverse().map(t => line(t, 410)).join(" | "), 490) + " (newest first)");
  return out.join("\n");
}
