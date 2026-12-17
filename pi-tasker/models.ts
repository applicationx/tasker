import type { ContextEvent, ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve as absolute } from "node:path";
import { randomUUID } from "node:crypto";
import { profile } from "./profile.ts";

type Kind = "plan" | "breakdown";
type Settings = Partial<Record<Kind, string>>;
type Level = ReturnType<ExtensionAPI["getThinkingLevel"]>;
type Route = { model: NonNullable<ExtensionContext["model"]>; thinkingLevel: Level };
const levels: Level[] = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
const provider = "tasker";
const id = "planning";
const marker = "tasker.return-model";
const usage = "/tasker model [both|plan|breakdown] provider/id [high]  ·  /tasker model reset";

function parse(value: string) {
  const match = /^([a-z0-9._-]+)\/([a-z0-9._:/+-]+):([a-z]+)$/i.exec(value);
  if (!match || !levels.includes(match[3] as Level)) throw new Error(usage);
  return { provider: match[1], id: match[2], thinkingLevel: match[3] as Level };
}

function resolve(ctx: ExtensionContext, value: string): Route {
  const choice = parse(value);
  const model = ctx.modelRegistry.find(choice.provider, choice.id);
  if (!model || model.api === "pi-virtual" || !ctx.modelRegistry.hasConfiguredAuth(model)) {
    throw new Error("Planeringsmodellen saknas eller kräver inloggning. Kontrollera /model och /login eller använd --current.");
  }
  if (model.provider === "openai-codex" && !ctx.modelRegistry.isUsingOAuth(model)) {
    throw new Error("För abonnemanget krävs /login openai-codex. Ingen automatisk övergång till API-debitering.");
  }
  if (model.thinkingLevelMap?.[choice.thinkingLevel] === null || (!model.reasoning && choice.thinkingLevel !== "off")) {
    throw new Error("Modellen stöder inte den valda resonemangsnivån.");
  }
  return { model, thinkingLevel: choice.thinkingLevel };
}

// Guard direct file arguments on delegated reads. This is not a sandbox for
// other extensions, system instructions, indirect reads or tool results.
export function projectRead(root: string, cwd: string, input: Record<string, unknown>) {
  for (const key of ["path", "file", "filePath", "directory"]) {
    if (typeof input[key] !== "string") continue;
    const value = input[key].replace(/^@/, "");
    if (value.startsWith("~") || /^(?:file|https?):/i.test(value)) return false;
    try {
      const file = realpathSync.native(absolute(cwd, value));
      const rel = relative(realpathSync.native(root), file).replaceAll("\\", "/");
      if (isAbsolute(rel) || /^(?:\.\.\/|\.\.$|\/)/.test(rel)) return false;
      if (/(?:^|\/)(?:\.git|\.ssh|\.aws|\.env(?:\..*)?|\.npmrc|\.netrc|id_rsa|auth\.json|credentials(?:\..*)?)($|\/)|\.(?:key|p12|pfx|pem)$/i.test(rel)) return false;
    } catch { return false; }
  }
  return ![input.glob, input.pattern].some(p => typeof p === "string" && /(?:^|[\\/])\.\.[\\/]/.test(p));
}

// Keep routing policy in the user's Pi profile, outside projects and shared boards.
export class Planner {
  private readonly dir: string;
  private readonly file: string;
  private readonly pi: ExtensionAPI;
  private active?: { previous: Route; target: Route; since: number };
  private readonly plannerCalls = new Set<string>();

  constructor(pi: ExtensionAPI, dir: string) {
    this.pi = pi;
    this.dir = dir;
    this.file = join(dir, "tasker-models.json");
  }

  private read(): Settings {
    try {
      const value = JSON.parse(readFileSync(this.file, "utf8").replace(/^\uFEFF/, ""));
      if (!value || Array.isArray(value) || typeof value !== "object") throw new Error();
      for (const [k, v] of Object.entries(value)) {
        if ((k !== "plan" && k !== "breakdown") || typeof v !== "string") throw new Error();
        parse(v);
      }
      return value;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return {};
      throw new Error("Kontrollera tasker-models.json i Pi-profilen eller använd /tasker model reset.");
    }
  }

  choose(ctx: ExtensionContext, kind: Kind) {
    const value = this.read()[kind];
    if (value) resolve(ctx, value);
    return value;
  }

  configure(ctx: ExtensionContext, args: string) {
    if (!ctx.isIdle()) throw new Error("Vänta tills Pi är klar.");
    const [kind, name, level, extra] = args.trim().split(/\s+/);
    const cfg = kind === "reset" ? {} as Settings : this.read();
    if (kind && kind !== "show") {
      if (extra || (kind === "reset" ? name : !["plan", "breakdown", "both"].includes(kind) || !name)) throw new Error(usage);
      if (kind !== "reset") {
        const value = name === "reset" ? undefined : name + ":" + (level || "high");
        if (value) resolve(ctx, value);
        else if (level) throw new Error(usage);
        for (const key of ["plan", "breakdown"] as const) {
          if (kind === "both" || kind === key) cfg[key] = value;
        }
      }
      mkdirSync(this.dir, { recursive: true });
      const tmp = this.file + "." + randomUUID();
      writeFileSync(tmp, JSON.stringify(cfg, null, 2) + "\n", { flag: "wx", mode: 0o600 });
      renameSync(tmp, this.file);
    } else if (name) throw new Error(usage);
    ctx.ui.notify(["Planering · " + (cfg.plan || "vald Pi-modell"), "Nedbrytning · " + (cfg.breakdown || "vald Pi-modell"),
      "Kodning · " + (ctx.model ? ctx.model.provider + "/" + ctx.model.id : "vald Pi-modell"),
      usage, "En gång med aktuell modell · /tasker plan --current <mål> eller /tasker breakdown --current <mål>"].join("\n"), "info");
  }

  get running() { return !!this.active; }
  get forQwen() { return !!this.active && profile(this.active.previous.model.id) === "qwen4"; }

  // Register only for this run. Compactions and other direct calls must never
  // send the unrelated conversation to a separately configured planner.
  async start(ctx: ExtensionContext, value: string, since: number) {
    const previous = ctx.model;
    if (!previous || this.active || previous.provider === provider) throw new Error("Välj kodmodell med /model först.");
    const target = resolve(ctx, value);
    if (ctx.modelRegistry.find(provider, id)) throw new Error("Modellnamnet tasker/planning används redan.");
    const base = { model: previous, thinkingLevel: this.pi.getThinkingLevel() };
    const state = { previous: base, target, since };
    this.active = state;
    try {
      this.pi.registerVirtualModel({
        provider, id, name: "Tasker · " + target.model.id, thinkingLevels: levels,
        contextWindow: target.model.contextWindow, maxTokens: target.model.maxTokens,
        route: request => {
          if (this.active !== state) throw new Error("Planeringen är avslutad.");
          if (request.reason === "direct") return base;
          return target;
        },
      });
      const router = ctx.modelRegistry.find(provider, id);
      if (router?.api !== "pi-virtual") throw new Error("Pi saknar stöd för tillfällig modellstyrning.");
      this.pi.appendEntry(marker, { provider: previous.provider, id: previous.id, level: base.thinkingLevel });
      if (!await this.pi.setModel(router)) throw new Error("Pi kunde inte växla till planeringsmodellen.");
      this.pi.setThinkingLevel(target.thinkingLevel);
      if (ctx.hasUI) ctx.ui.notify("Tasker · " + value + " → " + previous.id, "info");
    } catch (e) {
      await this.restore(ctx);
      throw e;
    }
  }

  // Model changes are native Pi branch entries. Rebuild only after planning
  // or branch replacement. Match the timestamp as providers can reuse call IDs.
  private indexCalls(ctx: ExtensionContext) {
    this.plannerCalls.clear();
    let planning = false;
    for (const e of ctx.sessionManager.getBranch()) {
      if (e.type === "model_change") planning = e.provider === provider && e.modelId === id;
      if (!planning || e.type !== "message") continue;
      const m = e.message;
      if (m.role === "assistant") {
        for (const block of m.content) {
          if (block.type === "toolCall") this.plannerCalls.add(m.timestamp + "/" + block.id);
        }
      } else if (m.role === "toolResult") this.plannerCalls.add(m.timestamp + "/" + m.toolCallId);
    }
  }

  window(messages: ContextEvent["messages"]) {
    if (this.active) {
      const since = this.active.since;
      const start = messages.findIndex(m => m.role === "user" && m.timestamp >= since);
      return start < 0 ? [] : messages.slice(start);
    }
    if (!this.plannerCalls.size) return messages;

    // Project the planner's conversation for a different worker. Retain all
    // user messages, questions and visible answers. Do not edit the transcript.
    const kept: ContextEvent["messages"] = [];
    let changed = false;
    for (const m of messages) {
      if (m.role === "toolResult" && this.plannerCalls.has(m.timestamp + "/" + m.toolCallId)) {
        changed = true;
        continue;
      }
      if (m.role === "assistant" && m.content.some(c => c.type === "toolCall" && this.plannerCalls.has(m.timestamp + "/" + c.id))) {
        changed = true;
        const text = m.content.filter(c => c.type === "text" && c.text.trim());
        if (text.length) kept.push({ ...m, content: text });
        continue;
      }
      kept.push(m);
    }
    return changed ? kept : messages;
  }

  async restore(ctx: ExtensionContext) {
    const state = this.active;
    if (!state) return;
    this.active = undefined;
    try {
      if (ctx.model?.provider === provider && ctx.model.id === id) {
        if (!await this.pi.setModel(state.previous.model)) throw new Error("Välj kodmodell med /model innan du fortsätter.");
        this.pi.setThinkingLevel(state.previous.thinkingLevel);
      }
    } finally {
      this.pi.unregisterVirtualModel(provider, id);
      this.indexCalls(ctx);
    }
  }

  // Recover a saved branch even if Pi exited between switching and settling.
  async recover(ctx: ExtensionContext) {
    this.indexCalls(ctx);
    const branch = ctx.sessionManager.getBranch();
    const last = branch.findLast(e => e.type === "model_change");
    if (last?.type !== "model_change" || last.provider !== provider || last.modelId !== id) return;
    const source = branch.findLast(e => e.type === "custom" && e.customType === marker);
    const saved = source?.type === "custom" ? source.data as { provider: string; id: string; level: Level } : undefined;
    const original = saved && ctx.modelRegistry.find(saved.provider, saved.id);
    if (!original || !saved || !await this.pi.setModel(original)) throw new Error("Välj kodmodell med /model innan du fortsätter.");
    this.pi.setThinkingLevel(saved.level);
  }
}
