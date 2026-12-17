import { svg } from "../dom.js";

// Edges point from the prerequisite to the task that needs it. A relation
// (e.g. subtask_of) must never look like a workflow dependency.
export function dependencies(records) {
  return records.flatMap(({ task, status }) => (task.dependencies || []).map((dependency) => ({
    task,
    dependency,
    blocked: Array.isArray(status?.unresolved_dependencies)
      ? status.unresolved_dependencies.includes(dependency)
      : Boolean(status?.dependency_blocked),
  })));
}

// All coordinates are relative to the scrollable board. Neighbours connect
// directly. For a longer hop, stay in the gutters and the clear row above
// the cards so a connector never crosses an intervening task.
export function connector(from, to, top) {
  const dx = to.column - from.column;
  const dir = Math.sign(dx) || 1;
  const x = dir === 1 ? from.right : from.left;
  const end = dx > 0 ? to.left : to.right;
  const y = from.y;
  const target = to.y;
  if (!dx) {
    return `M${x} ${y} C${x+25} ${y} ${end+25} ${target} ${end} ${target}`;
  }
  if (Math.abs(dx) === 1) {
    const bend = (end - x) * 0.62;
    return `M${x} ${y} C${x+bend} ${y} ${end-bend} ${target} ${end} ${target}`;
  }
  const a = x + dir * 22;
  const b = end - dir * 22;
  const r = dir * 11;
  return `M${x} ${y} Q${a} ${y} ${a} ${y-20} V${top+11} Q${a} ${top} ${a+r} ${top}` +
    ` H${b-r} Q${b} ${top} ${b} ${top+11} V${target-20} Q${b} ${target} ${end} ${target}`;
}

export function linkLayer() {
  const layer = svg("svg", { class: "link-layer", "aria-hidden": "true", focusable: "false" });
  const defs = svg("defs");
  for (const kind of ["blocking", "satisfied"]) {
    const marker = svg("marker", {
      id: `tip-${kind}`, class: kind, markerWidth: 9, markerHeight: 10, refX: 8, refY: 5,
      markerUnits: "userSpaceOnUse", orient: "auto",
    });
    marker.append(svg("path", { d: "M0 1 8 5 0 9 2 5Z", fill: "currentColor" }));
    defs.append(marker);
  }
  layer.append(defs);
  return layer;
}

export function drawLink(edge) {
  const kind = edge.blocked ? "blocking" : "satisfied";
  const group = svg("g", { class: kind, "data-from": edge.dependency, "data-to": edge.task.id });
  const line = svg("path", { fill: "none", stroke: "currentColor", "marker-end": `url(#tip-${kind})` });
  const dot = svg("circle", { r: 3, fill: "currentColor" });
  group.append(line, dot);
  return {
    group,
    update(path, x, y) {
      line.setAttribute("d", path);
      dot.setAttribute("cx", x);
      dot.setAttribute("cy", y);
    },
  };
}

export function connectCards(board, cards, edges, signal) {
  const layer = linkLayer();
  board.append(layer);
  const links = [];
  const neighbours = new Map();
  for (const edge of edges) {
    const a = cards.get(edge.dependency);
    const b = cards.get(edge.task.id);
    if (!a || !b) continue;
    const link = drawLink(edge);
    for (const [source, other] of [[a, b], [b, a]]) {
      if (!neighbours.has(source)) neighbours.set(source, []);
      neighbours.get(source).push({ other, link });
    }
    links.push({ a, b, link });
    layer.append(link.group);
  }

  const layout = () => {
    if (!board.isConnected || signal.aborted) return;
    const origin = board.getBoundingClientRect();
    const boxes = new Map();
    let top = Infinity;
    for (const [column, lane] of Array.from(board.querySelectorAll(".board-column:not([hidden])")).entries()) {
      for (const card of lane.querySelectorAll(".task-card")) {
        const rect = card.getBoundingClientRect();
        top = Math.min(top, rect.top - origin.top);
        boxes.set(card, {
          column, left: rect.left - origin.left, right: rect.right - origin.left,
          y: rect.top - origin.top + rect.height / 2,
        });
      }
    }
    // Separate incoming arrows and outgoing dots sharing a card edge.
    for (const [card, list] of neighbours) {
      const box = boxes.get(card);
      if (!box) continue;
      const left = [], right = [];
      for (const entry of list) {
        const other = boxes.get(entry.other);
        if (other) (other.column < box.column ? left : right).push(entry);
      }
      box.ports = new Map();
      for (const side of [left, right]) {
        side.sort((a, b) => boxes.get(a.other).y - boxes.get(b.other).y);
        const step = Math.min(15, 64 / Math.max(1, side.length - 1));
        side.forEach(({ link }, i) => box.ports.set(link, box.y + (i - (side.length - 1) / 2) * step));
      }
    }
    let track = 0;
    for (const { a, b, link } of links) {
      const source = boxes.get(a);
      const target = boxes.get(b);
      if (!source || !target) continue;
      const from = { ...source, y: source.ports.get(link) };
      const to = { ...target, y: target.ports.get(link) };
      const rail = top - 10 + (Math.abs(to.column - from.column) > 1 ? [0, -5, 5][track++ % 3] : 0);
      link.update(connector(from, to, rail), to.column < from.column ? from.left : from.right, from.y);
    }
  };

  let current;
  function trace(card) {
    if (card === current) return;
    for (const { other, link } of neighbours.get(current) || []) {
      other.classList.remove("related");
      link.group.classList.remove("traced");
    }
    current = card;
    board.classList.toggle("tracing", neighbours.has(card));
    for (const { other, link } of neighbours.get(card) || []) {
      other.classList.add("related");
      link.group.classList.add("traced");
    }
  }

  for (const card of cards.values()) {
    card.addEventListener("pointerenter", () => trace(card));
    card.addEventListener("pointerleave", () => trace(board.querySelector(".task-card:focus-within")));
    card.addEventListener("focusin", () => trace(card));
    card.addEventListener("focusout", (event) => trace(event.relatedTarget?.closest?.(".task-card")));
  }
  const observer = new ResizeObserver(layout);
  observer.observe(board);
  for (const card of cards.values()) observer.observe(card);
  signal.addEventListener("abort", () => observer.disconnect(), { once: true });
  return layout;
}
