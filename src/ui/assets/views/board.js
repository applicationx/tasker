import { avatar, colorIndex, el, emptyState, pageHeader, plural, svg, tint } from "../dom.js";
import { acceptanceLabel, stateColor, stateEntries, stateLabel, taskRecords, userFrom, workflowFrom } from "../model.js";
import { taskHref } from "../router.js";
import { connectCards, dependencies } from "./links.js";

// Display choices last across live refreshes without writing to project files.
let showEmpty = false;
let showLinks = true;

// The file watcher replaces the snapshot. Keep the same column and keyboard
// target visible while the agent is working, even when a card changes state.
export function preserveBoard(main) {
  const wrap = main.querySelector(".board-wrap");
  if (!wrap) return;
  const left = wrap.scrollLeft;
  const top = main.scrollTop;
  const focused = document.activeElement;
  const task = focused.closest(".task-card")?.dataset.taskId;
  return () => {
    const next = main.querySelector(".board-wrap");
    if (!next) return;
    next.scrollLeft = left;
    main.scrollTop = top;
    if (document.activeElement !== document.body) return;
    if (task) {
      const match = Array.from(next.querySelectorAll(".task-card")).find(card => card.dataset.taskId === task);
      match?.querySelector(".task-link")?.focus({ preventScroll: true });
    } else if (focused === wrap) next.focus({ preventScroll: true });
    else if (focused.matches(".board-toggle input, .link-toggle")) {
      main.querySelector(focused.matches("input") ? ".board-toggle input" : ".link-toggle")?.focus({ preventScroll: true });
    }
  };
}

export function renderBoard(ctx) {
  const states = stateEntries(ctx.snapshot);
  const records = taskRecords(ctx.snapshot);
  const workflow = workflowFrom(ctx.snapshot);
  const edges = dependencies(records);
  const incoming = new Map();
  const outgoing = new Map();
  for (const { task, dependency, blocked } of edges) {
    if (!blocked) continue;
    if (!incoming.has(task.id)) incoming.set(task.id, []);
    if (!outgoing.has(dependency)) outgoing.set(dependency, []);
    incoming.get(task.id).push(dependency);
    outgoing.get(dependency).push(task.id);
  }

  const root = el("div", { className: "board-view" });
  const board = el("div", { className: "workflow-board" });
  const cards = new Map(records.map(({ task }) => [task.id, null]));
  const columns = [];
  for (const [key, config] of states) {
    const items = records.filter(({ task }) => task.state === key);
    const list = el("ul", { className: "board-cards" });
    for (const { task } of items) {
      const card = taskCard(ctx, task, config, cards, incoming.get(task.id), outgoing.get(task.id));
      cards.set(task.id, card);
      list.append(card);
    }
    const heading = `board-state-${columns.length}`;
    const role = config.terminal && config.dependency_satisfied ? "finished" : key === workflow.claim_state ? "claimed" : "other";
    const column = tint(el("section", { className: "board-column", dataset: { role }, "aria-labelledby": heading },
      el("header", { className: "board-column-header" },
        el("h2", { id: heading, text: config.label || key }),
        el("span", { className: "board-count", text: items.length, "aria-label": plural(items.length, "task") }),
      ),
      items.length ? list : el("p", { className: "board-empty", text: "No tasks" }),
    ), stateColor(ctx.snapshot, key));
    // Keep the main steps visible on a new project. Hide unused secondary
    // workflow states by default, never hide tasks or rewrite their workflow.
    const optional = !items.length && key !== workflow.initial_state && key !== workflow.claim_state
      && !(config.terminal && config.dependency_satisfied);
    columns.push({ column, optional });
    board.append(column);
  }

  const controls = [];
  const layout = edges.length ? connectCards(board, cards, edges, ctx.signal) : null;
  const updateColumns = () => {
    let count = 0;
    for (const { column, optional } of columns) {
      column.hidden = optional && !showEmpty;
      if (!column.hidden) count++;
    }
    board.style.setProperty("--columns", String(count));
    layout?.();
  };
  if (columns.some(({ optional }) => optional)) {
    controls.push(el("label", { className: "board-toggle" },
      el("input", { type: "checkbox", checked: showEmpty,
        onchange: (event) => { showEmpty = event.target.checked; updateColumns(); } }),
      "Show empty columns",
    ));
  }
  updateColumns();
  if (edges.length) {
    const icon = svg("svg", { viewBox: "0 0 24 24", "aria-hidden": "true", class: "nav-icon" });
    icon.append(svg("path", { d: "M3 5h5v5H3z M16 14h5v5h-5z M8 7.5h2q2 0 2 2v5q0 2 2 2h2" }));
    const toggle = el("button", { className: "button link-toggle", type: "button", "aria-pressed": String(showLinks) }, icon, "Dependencies");
    board.classList.toggle("no-links", !showLinks);
    toggle.addEventListener("click", () => {
      showLinks = !showLinks;
      toggle.setAttribute("aria-pressed", String(showLinks));
      board.classList.toggle("no-links", !showLinks);
    });
    controls.push(toggle);
  }

  const header = pageHeader(null, "Board", null, controls);
  const stats = el("div", { className: "board-stats" }, plural(records.length, "task"));
  if (incoming.size) stats.append(el("span", { className: "waiting-count", text: `${incoming.size} blocked` }));
  header.querySelector("h1").after(stats);
  root.append(header);
  if (!states.length) {
    root.append(emptyState("No workflow to display", "Configure workflow states in the project file and refresh."));
    return root;
  }
  const wrap = el("div", { className: "board-wrap", tabindex: "0", role: "region",
    "aria-label": "Workflow board. Scroll horizontally to see more columns." }, board);
  root.append(wrap);
  if (edges.length) {
    root.append(el("div", { className: "graph-legend board-legend" },
      el("span", {}, el("span", { className: "legend-line unresolved" }), "Blocking"),
      el("span", {}, el("span", { className: "legend-line" }), "Satisfied"),
      el("span", { text: "Arrows point to dependent tasks." }),
    ));
  }
  return root;
}

function taskCard(ctx, task, config, cards, waiting = [], blocks = []) {
  const user = userFrom(ctx.snapshot, task.assignee);
  const done = config.terminal && config.dependency_satisfied;
  const active = !config.terminal && task.state === workflowFrom(ctx.snapshot).claim_state;
  const state = stateLabel(ctx.snapshot, task.state);
  const tags = task.tags || [];
  const labels = tags.length ? tags : [task.type?.replaceAll("_", " ") || "task"];
  const status = done ? "complete" : config.terminal ? "closed" : active ? "active" : "pending";
  const progress = (task.acceptance_criteria || []).length ? acceptanceLabel(task) : "";
  const card = el("li", {
    className: `task-card ${status}${waiting.length ? " waiting" : ""}`,
    dataset: { taskId: task.id },
  });
  const link = el("a", { className: "task-link", href: taskHref(ctx.prefix, task.id) },
    el("span", { className: "task-card-top" },
      el("span", { className: "identifier", text: task.id }),
      el("span", { className: "sr-only", text: `${state} · ${task.type || "task"}` }),
    ),
    el("span", { className: "task-card-title", text: task.header }),
    el("span", { className: "task-card-footer" },
      avatar(user, "sm"),
      el("span", { className: "sr-only", text: user ? `Assigned to ${user.name || user.id}` : "Unassigned" }),
      el("span", { className: `task-tag color-${colorIndex(labels[0])}`, text: labels[0], title: labels.join(", ") }),
      labels.length > 1 ? el("span", { className: "tag-more", title: labels.slice(1).join(", "), text: `+${labels.length - 1}` }) : null,
      progress ? el("span", { className: "task-card-ac", title: "Acceptance criteria completed", text: progress }) : null,
      el("span", { className: "task-status", title: state, "aria-hidden": "true" }),
    ),
  );
  card.append(link);

  if (waiting.length || blocks.length) {
    const refs = el("div", { className: "card-refs" });
    for (const [ids, label] of [[waiting, "Blocked by"], [blocks, "Blocks"]]) {
      if (!ids.length) continue;
      const row = el("span", { className: label === "Blocks" ? "blocks" : "blocked-by" }, label);
      for (const id of ids) {
        if (!cards.has(id)) {
          row.append(el("span", { text: id + " (missing)" }));
          continue;
        }
        row.append(el("button", { type: "button", text: id, title: `Show ${id} on board`,
          "aria-label": `${task.id} ${label.toLowerCase()} ${id}. Show ${id} on board`,
          onclick: () => {
            const target = cards.get(id);
            if (!target) return;
            target.querySelector(".task-link").focus({ preventScroll: true });
            target.scrollIntoView({ block: "nearest", inline: "center" });
          },
        }));
      }
      refs.append(row);
    }
    card.append(refs);
  }
  return card;
}
