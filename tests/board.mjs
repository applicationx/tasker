import test from "node:test";
import assert from "node:assert/strict";
import { connector, dependencies } from "../src/ui/assets/views/links.js";
import { stateEntries, stateColor } from "../src/ui/assets/model.js";

test("the board distinguishes a missing prerequisite from a completed one and ignores relations", () => {
  const task = { id: "Q-1", dependencies: ["Q-2", "Q-3"], relations: [{ target: "Q-9" }] };
  const links = dependencies([{ task, status: { dependency_blocked: true, unresolved_dependencies: ["Q-2"] } }]);
  assert.deepEqual(links, [
    { task, dependency: "Q-2", blocked: true },
    { task, dependency: "Q-3", blocked: false },
  ]);
});

test("task connectors attach to facing sides, route long edges via the gutter and loop outside one lane", () => {
  const left = { left: 18, right: 232, column: 0, y: 120 };
  const middle = { left: 288, right: 502, column: 1, y: 431 };
  const right = { left: 558, right: 772, column: 2, y: 312 };
  assert.match(connector(left, middle, 52), /^M232 120 C.+ 288 431$/);
  assert.match(connector(middle, left, 52), /^M288 431 C.+ 232 120$/);
  assert.match(connector(right, left, 52), /^M558 312 Q.+ 52 H.+ 232 120$/);
  assert.match(connector(left, right, 52), /^M232 120 Q.+ 52 H.+ 558 312$/);
  assert.match(connector(left, { ...left, y: 310 }, 52), /^M232 120 C257 120 257 310 232 310$/);
});

test("custom workflow names and non-satisfying terminal states keep their own semantics", () => {
  const snapshot = { workflow: {
    initial_state: "idea", claim_state: "making",
    states: { idea: {}, making: {}, dropped: { terminal: true }, live: { terminal: true, dependency_satisfied: true } },
    transitions: { idea: ["making", "dropped"], making: ["live"] },
  } };
  assert.deepEqual(stateEntries(snapshot).map(([name]) => stateColor(snapshot, name)),
    ["var(--neutral-state)", "var(--violet)", "var(--dim-state)", "var(--ok)"]);
});
