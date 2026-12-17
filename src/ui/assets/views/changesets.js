import { el, emptyState, pageHeader, sectionHeading, segmented, timeElement, plural } from "../dom.js";
import { decisionsFrom, normalizeResource, resourcesFrom, stateConfig, taskRecords, workflowFrom } from "../model.js";
import { decisionHref, projectHref, resourceHref, taskHref } from "../router.js";
import { statusBadge } from "./shared.js";

function groups(snapshot) {
  const resources = resourcesFrom(snapshot).sort((a, b) => b.id.localeCompare(a.id, "en", { numeric: true }));
  const has = (record, tag) => record.tags?.includes(tag);
  const plans = new Map(resources.filter(r => r.kind === "plan" && has(r, "changeset"))
    .map(r => [r.id, { ...r, items: [], facts: [], stories: new Set(), decisions: new Set(), done: 0, active: 0, blocked: 0 }]));
  const facts = resources.filter(r => r.kind === "reference" && r.status === "active" && has(r, "fact"));
  for (const fact of facts) {
    for (const tag of fact.tags) {
      if (tag.startsWith("cs-")) plans.get(tag.slice(3).toUpperCase())?.facts.push(fact);
    }
  }
  const workflow = workflowFrom(snapshot);
  const records = taskRecords(snapshot);
  const stories = new Map(records.filter(r => r.task.type === "story")
    .map(({ task }) => [task.id, { ...task, plans: new Set() }]));
  const decisions = new Map(decisionsFrom(snapshot).map(d => [d.id, d]));
  for (const { task, status } of records) {
    const config = stateConfig(snapshot, task.state);
    const done = config.terminal && config.dependency_satisfied;
    const active = !config.terminal && task.state === workflow.claim_state;
    const blocked = status.unresolved_dependencies || [];
    for (const link of task.context_refs || []) {
      const plan = plans.get(link.id);
      if (!plan || link.kind !== "resource" || link.role !== "implements") continue;
      plan.items.push({ task, done, active, blocked });
      for (const ref of task.context_refs) {
        if (ref.kind === "decision") plan.decisions.add(ref.id);
      }
      for (const relation of task.relations || []) {
        const story = stories.get(relation.target);
        if (!story || relation.type !== "subtask_of") continue;
        plan.stories.add(story);
        story.plans.add(plan);
        for (const ref of story.context_refs || []) {
          if (ref.kind === "decision") plan.decisions.add(ref.id);
        }
      }
      if (done) plan.done++;
      if (active) plan.active++;
      if (!config.terminal && blocked.length) plan.blocked++;
    }
  }
  return { plans, stories, facts, decisions };
}

function searchable(rows, label, listClass) {
  const empty = el("p", { className: "cs-empty", text: "No matches", hidden: true });
  const input = el("input", { type: "search", placeholder: label, "aria-label": label });
  input.addEventListener("input", () => {
    const terms = input.value.toLocaleLowerCase().trim().split(/\s+/);
    for (const row of rows) {
      const text = row.textContent.toLocaleLowerCase();
      row.hidden = !terms.every(term => text.includes(term));
    }
    empty.hidden = rows.some(row => !row.hidden);
  });
  return el("div", { className: "cs-search" }, input, empty, el("ul", { className: listClass }, rows));
}

function factsList(ctx, facts, all = false) {
  const rows = facts.map(fact => el("li", {},
    el("a", { className: "cs-fact", href: resourceHref(ctx.prefix, fact.id) },
      el("span", { className: "cs-id", text: fact.id }),
      el("span", { text: fact.title }), timeElement(fact.created_at)),
  ));
  if (all) return rows.length ? searchable(rows, "Search facts", "cs-rows card")
    : emptyState("No facts yet", "Capture a verified project fact in Pi with /tasker fact followed by the fact.");
  return el("ul", { className: "cs-rows card" }, rows);
}

function storyList(ctx, stories) {
  if (!stories.size) return emptyState("No user stories yet", "Ask Pi to plan user stories or create a task of type story.");
  const rows = [...stories.values()].map(story => {
    const criteria = story.acceptance_criteria || [];
    const decisions = story.context_refs?.filter(ref => ref.kind === "decision") || [];
    return el("li", { className: "cs-story" },
      el("a", { className: "cs-head", href: taskHref(ctx.prefix, story.id) },
        el("span", { className: "cs-id", text: story.id }), story.header),
      statusBadge(ctx.snapshot, story.state),
      el("div", { className: "cs-meta" },
        criteria.length ? `${criteria.filter(c => c.completed).length}/${criteria.length} acceptance criteria` : null,
        decisions.map(ref => el("a", { href: decisionHref(ctx.prefix, ref.id), text: ref.id })),
        story.plans.size ? [...story.plans].map(plan => el("a", {
          href: projectHref(ctx.prefix, "changesets/" + encodeURIComponent(plan.id)), text: `${plan.title} · ${plan.done}/${plan.items.length}`,
        })) : "No changesets yet",
      ),
    );
  });
  return searchable(rows, "Find a story", "cs-rows card");
}

function decisionList(ctx, decisions, selected) {
  const relevant = new Set(selected);
  for (const id of relevant) {
    const next = decisions.get(id)?.superseded_by;
    if (next) relevant.add(next);
  }
  const rows = [...decisions.values()].filter(d => relevant.has(d.id) || (d.scope === "project" && d.status === "accepted"));
  if (!rows.length) return null;
  return [
    sectionHeading("Decisions", `${rows.length} linked or project-wide`),
    el("ul", { className: "cs-rows card" }, rows.map(d => el("li", {},
      el("a", { className: "cs-fact", href: decisionHref(ctx.prefix, d.id) },
        el("span", { className: "cs-id", text: d.id }),
        el("span", { text: d.title }),
        el("span", { className: "cs-meta", text: d.status })),
    ))),
  ];
}

function planDetails(ctx, plan, decisions) {
  const total = plan.items.length;
  const rows = plan.items.map(({ task, done, active, blocked }) => {
    const progress = task.context?.findLast(entry => entry.kind === "progress");
    const [proof, evidence] = (progress?.message || "").split(/\r?\nGit-Base: /);
    const commits = [...(evidence || "").matchAll(/^Git-Commit: ([a-f0-9]{40}(?:[a-f0-9]{24})?)$/gm)].map(m => m[1].slice(0, 12));
    const symbol = !done && !active && blocked.length ? "−" : "";
    return el("li", {},
      el("a", { className: `cs-step${done ? " is-done" : active ? " is-active" : blocked.length ? " is-blocked" : ""}`, href: taskHref(ctx.prefix, task.id) },
        el("span", { className: "cs-symbol", "aria-hidden": "true", text: symbol }),
        el("span", { className: "cs-copy" },
          el("span", { className: "cs-head" }, el("span", { className: "cs-id", text: task.id }), task.header),
          active && task.description ? el("span", { className: "cs-proof", text: task.description }) : null,
          (task.acceptance_criteria || []).map(check => el("span", { className: "cs-proof", text: (check.completed ? "✓ " : "□ ") + check.text })),
          blocked.length ? el("span", { className: "cs-block", text: `Waiting for ${blocked.join(", ")}` }) : null,
          proof ? el("span", { className: "cs-proof", text: proof }) : null,
          commits.length ? el("span", { className: "cs-proof", text: "Git · " + commits.join(" · ") }) : null,
        ),
        statusBadge(ctx.snapshot, task.state),
      ),
    );
  });
  return el("article", { className: "cs-detail" },
    el("div", { className: "cs-title" },
      el("div", {},
        el("div", { className: "cs-meta" },
          el("a", { href: resourceHref(ctx.prefix, plan.id), text: plan.id }),
          timeElement(plan.created_at), plan.status === "archived" ? "Archived" : null,
          [...plan.stories].map(story => el("a", { href: taskHref(ctx.prefix, story.id), text: story.id + " · " + story.header }))),
        el("h2", { text: plan.title })),
      el("strong", { text: `${plan.done}/${total}` })),
    plan.brief ? el("p", { className: "cs-brief", text: plan.brief }) : null,
    el("progress", { "aria-label": "Completed tasks", max: Math.max(total, 1), value: plan.done }),
    el("div", { className: "cs-meta" }, `${plan.done} done · ${plan.active} in progress · ${plan.blocked} waiting on dependencies`),
    sectionHeading("Tasks"),
    rows.length ? el("ol", { className: "cs-rows card" }, rows)
      : emptyState("No linked tasks", `Add an implements reference to ${plan.id} to include a task.`),
    decisionList(ctx, decisions, plan.decisions),
    sectionHeading("Facts", `${plan.facts.length} linked`),
    plan.facts.length ? factsList(ctx, plan.facts)
      : el("p", { className: "cs-empty", text: "No facts saved for this changeset." }),
  );
}

export async function renderChangesets(ctx) {
  const { plans, stories, facts, decisions } = groups(ctx.snapshot);
  const base = projectHref(ctx.prefix, "changesets");
  const view = ctx.route.query.get("view") || "plans";
  const root = el("div", {}, pageHeader(null, "Changesets", "Review a plan, its tasks and the evidence recorded along the way.", [
    segmented("Changeset view", [
      { value: "plans", label: `Plans · ${plans.size}` },
      { value: "stories", label: `Stories · ${stories.size}` },
      { value: "facts", label: `Facts · ${facts.length}` },
    ], view, value => ctx.app.router.navigate(value === "plans" ? base : base + "?view=" + value)),
    el("a", { className: "button ghost", href: projectHref(ctx.prefix, "knowledge?kind=decisions"), text: "Decisions" }),
  ]));
  if (view === "stories") {
    root.append(storyList(ctx, stories));
    return root;
  }
  if (view === "facts") {
    root.append(factsList(ctx, facts, true));
    return root;
  }
  if (!plans.size) {
    root.append(emptyState("No changesets yet", "Create a plan from Pi or run tasker changeset create with one or more --step options."));
    return root;
  }
  const selected = ctx.route.entityId ? plans.get(ctx.route.entityId) : plans.values().next().value;
  // Read only the open plan. Historical documents stay out of the snapshot.
  if (selected && !selected.source_path) {
    const data = await ctx.api.resource(ctx.prefix, selected.id, { signal: ctx.signal });
    const text = (normalizeResource(data).content || "").trim();
    const [heading, ...lines] = text.split(/\r?\n/);
    const brief = heading === "# " + selected.title ? lines.join(" ").trim() : text;
    selected.brief = brief.length > 600 ? brief.slice(0, 599) + "…" : brief;
  }
  const rows = [...plans.values()].map(plan => el("li", {},
    el("a", {
      className: "cs-choice", href: base + "/" + encodeURIComponent(plan.id),
      "aria-current": plan === selected ? "page" : null,
    },
    el("span", { className: "cs-meta" }, el("span", { className: "cs-id", text: plan.id }),
      plan.status === "archived" ? "Archived" : timeElement(plan.created_at)),
    el("strong", { text: plan.title }),
    el("span", { className: "cs-count", text: `${plan.done}/${plan.items.length} done · ${plural(plan.facts.length, "fact")}` })),
  ));
  root.append(el("div", { className: "cs-layout" },
    el("nav", { "aria-label": "Changeset history" }, searchable(rows, "Find a plan", "cs-options")),
    selected ? planDetails(ctx, selected, decisions) : emptyState("Changeset not found", "Select another plan from the history."),
  ));
  return root;
}
