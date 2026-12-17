// Keep model-specific choices out of the board format. Resolve on each
// request so changing the selected Pi model also changes these instructions.
export type Profile = "qwen4" | "generic";

export function profile(model = "", configured = process.env.PI_TASKER_PROFILE): Profile {
  if (configured === "generic" || configured === "qwen4") return configured;
  return /(?:^|[/:])qwen[-_. ]?4(?:$|[.:_ /-])/i.test(model) ? "qwen4" : "generic";
}

export function planningRule(active: Profile, continuing: boolean) {
  if (active === "qwen4") return continuing
    ? "The plan is loaded. Each step is supplied when it starts. Implement the current step in this directory. No start, no plan lookup or parent search. Check files, add tests and run them. If a file is protected, use a separate test file. Follow the latest user scope."
    : 'First call tasker only: {"action":"plan","text":"<deliverable>","brief":"<constraints and checks>","steps":["<outcome>","<outcome>"]}. Use real values. Match explicit stages, otherwise use 2–3 steps.';
  return continuing
    ? "Continue the supplied step using project files. Use the handoff as evidence to check only when relevant. No tracker searches or new plan."
    : "Start with one short tasker plan(text=goal,brief=key requirements,steps). Usually 2–3 outcomes. Combine setup and checks with implementation.";
}

// The executor gets only the current guide. Keep long-lived stories behavioral.
export function delegation(mode: "discuss" | "breakdown", qwen: boolean) {
  if (!qwen) return "";
  return [
    "A local Qwen4 coding agent will implement one step at a time, possibly without this chat. Preserve the user's goal, constraints and exclusions in the shared scope.",
    mode === "discuss" ? "For kind=steps supply guide and check per outcome. For stories keep outcome and acceptance only, defer implementation details." :
      "Supply a details array in exactly the same order as steps, one {guide,check} per step.",
    "Each guide is one line. Aim for 300–400 characters for complex behavior, fewer for simple steps. Point to a verified relative file or symbol, state input/output and edge cases that matter, preserve adjacent behavior and name what the next step can use. Label new files. Check versions and writable files. Do not invent APIs. Prefer adding regression tests over rewriting existing ones.",
    "Each check is one line. Aim for under 180 characters. Specify a focused regression scenario with an observable result and a runnable project check when known. Include end-to-end verification in the final step. No shell recipes, code dumps or repeated background.",
  ].join(" ");
}

export const workingRule = "Verify the current outcome in the project. Call tasker done(text=contract and check) once per verified step. Read its reply before acting on the next step. Respect pauses. If blocked, note(text) and stop.";
