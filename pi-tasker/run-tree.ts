import { available, current, finished, line, type Board, type Plan, type Story, type Summary, type Workflow } from "./tasker.ts";

export type RunChoice = { story: string } | { plan: string; step?: string; revision?: number };
export type Row = {
  key: string; depth: number; title: string; note: string; label: string;
  style?: "success" | "warning" | "accent" | "dim";
  branch?: boolean; expanded?: boolean; action?: RunChoice;
};

export async function pages<T>(read: (offset: number) => Promise<T[]>) {
  const result: T[] = [];
  for (;;) {
    const next = await read(result.length);
    result.push(...next);
    if (next.length < 100) return result;
  }
}

function children(plan: Plan, key: string): Row[] {
  const pinned = current(plan);
  return plan.items.map(step => {
    const state = plan.workflow.states[step.state];
    const canRun = available(plan, step.id);
    const active = step.state === plan.workflow.claim_state;
    const label = state?.terminal ? state.dependency_satisfied ? "✓ klar" : "avslutad"
      : step.blocked_by.length ? "väntar" : active ? "pågår" : canRun ? "redo" : "ej valbar";
    const why = step.blocked_by.length ? "Väntar på " + step.blocked_by.join(", ")
      : !canRun && !state?.terminal && pinned ? "Slutför " + pinned.id + " först"
      : step.assignee ? "Tilldelad " + line(step.assignee, 40)
      : !canRun && !state?.terminal ? "Kontrollera status och pågående arbete" : "";
    return {
      key: key + "/" + step.id, depth: 2, title: step.id + "  " + line(step.header), label,
      style: state?.terminal ? state.dependency_satisfied ? "success" : "dim" : active ? "accent" : !canRun ? "warning" : undefined,
      note: [why, step.expectation && line(step.expectation, 200), step.progress && line(step.progress, 160)].filter(Boolean).join(" · "),
      action: canRun ? { plan: plan.id, step: step.id, revision: step.revision } : undefined,
    };
  });
}

// Read one project. Expanding a changeset loads its steps once per popup.
// Nothing is claimed until the user confirms and the command rechecks the board.
export class RunTree {
  readonly roots: Row[] = [];
  readonly branches = new Map<string, Row[]>();
  readonly open = new Set<string>();
  index = 0;
  pending?: RunChoice;
  message = "";
  busy = false;

  constructor(plans: Summary[], stories: Story[], workflow: Workflow, privateBoard: Pick<Board, "show">) {
    this.board = privateBoard;
    const groups = new Map<string, Summary[]>();
    for (const plan of plans) {
      for (const id of plan.stories.length ? plan.stories : [""]) {
        const list = groups.get(id) || [];
        list.push(plan);
        groups.set(id, list);
      }
    }
    const group = (id: string, story?: Story) => {
      const prior = groups.get(id) || [];
      const open = prior.filter(p => !finished(p));
      if (!open.length && (!story || prior.length || workflow.states[story.state]?.terminal)) return;
      const title = story ? story.id + "  " + line(story.header) : "Fristående changesets";
      this.roots.push({
        key: id, depth: 0, title, branch: !!open.length,
        label: open.length ? open.length + (open.length === 1 ? " öppet" : " öppna") : "oplanerad",
        note: story ? line(story.acceptance_criteria.find(c => !c.completed)?.text || story.description || "", 200)
          : "Arbete som inte hör till en story",
        action: open.length ? undefined : { story: id },
      });
      this.branches.set(id, open.map(p => ({
        key: id + "/" + p.id, depth: 1, title: p.id + "  " + line(p.title),
        label: (p.active ? "● " : "") + p.done + "/" + p.total, style: p.active ? "accent" : undefined,
        note: "Öppna för att se stegen", branch: true,
      })));
    };
    group("");
    for (const story of stories) group(story.id, story);
    this.focus(plans.find(p => p.active && !finished(p))?.id);
  }

  private board: Pick<Board, "show">;

  static async load(b: Board, selected?: string) {
    const [plans, stories, workflow] = await Promise.all([
      pages(offset => b.history(undefined, 100, offset)), pages(offset => b.stories(100, offset)), b.workflow(),
    ]);
    const tree = new RunTree(plans, stories, workflow, b);
    if (selected) tree.focus(selected);
    if (tree.selected?.depth === 1) await tree.expand();
    return tree;
  }

  private focus(plan?: string) {
    if (!plan) return;
    const parent = this.roots.find(r => this.branches.get(r.key)?.some(c => c.key === r.key + "/" + plan));
    if (!parent) return;
    this.open.clear();
    this.open.add(parent.key);
    this.index = this.rows.findIndex(r => r.key === parent.key + "/" + plan);
  }

  get rows(): Row[] {
    const visit = (nodes: Row[]): Row[] => nodes.flatMap(row => {
      row.expanded = this.open.has(row.key);
      return row.expanded ? [row, ...visit(this.branches.get(row.key) || [])] : [row];
    });
    return visit(this.roots);
  }
  get selected() { return this.rows[this.index]; }

  async expand() {
    const row = this.selected;
    if (!row?.branch || this.busy) return;
    if (!this.branches.has(row.key)) {
      this.busy = true;
      try {
        const plan = await this.board.show(row.key.split("/")[1]);
        const next = available(plan);
        this.branches.set(row.key, children(plan, row.key));
        row.note = next ? "Nästa steg · " + next.id + "  " + line(next.header) :
          finished(plan) ? "Avslutat" : "Inget valbart steg. Kontrollera beroenden och ansvarig.";
        row.action = next ? { plan: plan.id } : undefined;
      } catch (e) {
        this.message = line(e instanceof Error ? e.message : String(e), 180);
        return;
      } finally { this.busy = false; }
    }
    this.open.add(row.key);
  }

  async key(name: string): Promise<RunChoice | undefined> {
    if (this.busy) return;
    this.message = "";
    const rows = this.rows;
    const row = rows[this.index];
    if (!row) return;
    if (name === "enter" && this.pending) return this.pending;
    this.pending = undefined;
    if (name === "up" || name === "down") {
      this.index = Math.min(rows.length - 1, Math.max(0, this.index + (name === "up" ? -1 : 1)));
    } else if (name === "left") {
      if (row.expanded) this.open.delete(row.key);
      else if (row.depth) this.index = rows.findIndex(r => r.key === row.key.slice(0, row.key.lastIndexOf("/")));
    } else if (name === "right") {
      if (!row.expanded) await this.expand();
      else if (rows[this.index + 1]?.depth > row.depth) this.index++;
    } else if (name === "enter") {
      if (row.branch && !row.expanded) await this.expand();
      else if (row.action) this.pending = row.action;
      else if (!row.depth && row.expanded) this.open.delete(row.key);
      else this.message = row.note || "Det här steget kan inte startas.";
    }
  }
}

export function actionLabel(choice: RunChoice) {
  if ("story" in choice) return "Planera och starta story " + choice.story;
  return choice.step ? "Kör bara steg " + choice.step : "Kör hela " + choice.plan;
}
