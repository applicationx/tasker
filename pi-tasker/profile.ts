// Keep model-specific choices out of the board format. Resolve on each
// request so changing the selected Pi model also changes these instructions.
export type Profile = "qwen4" | "generic";

export function profile(model = "", configured = process.env.PI_TASKER_PROFILE): Profile {
  if (configured === "generic" || configured === "qwen4") return configured;
  return /(?:^|[/:])qwen[-_. ]?4(?:$|[.:_ /-])/i.test(model) ? "qwen4" : "generic";
}

export function planningRule(active: Profile, continuing: boolean) {
  if (active === "qwen4") return continuing
    ? "Continue the selected plan. Follow the latest user scope. Do not start a new plan. Check the current files."
    : 'First call tasker only: {"action":"plan","text":"<deliverable>","brief":"<constraints and checks>","steps":["<outcome>","<outcome>"]}. Use real values. Match explicit stages, otherwise use 2–3 steps.';
  return continuing
    ? "Continue the supplied step using project files. Use the handoff as evidence to check only when relevant. No tracker searches or new plan."
    : "Start with one short tasker plan(text=goal,brief=key requirements,steps). Usually 2–3 outcomes. Combine setup and checks with implementation.";
}

export const workingRule = "Verify the current outcome in the project. Call tasker done(text=contract and check) once per verified step. Read its reply before acting on the next step. Respect pauses. If blocked, note(text) and stop.";
