import { isAbsolute, relative, resolve } from "node:path";
import { line } from "./tasker.ts";

// Observe a small allow-list. Never persist shell text, tool output, diffs or absolute paths.
function checkKind(command: string) {
  if (/[|;&\x60\n\r<>]/.test(command)) return;
  const cmd = command.trim().replace(/^mise(?:\.exe)?\s+(?:exec|x)\s+--\s+/, "");
  const test = /^(?:(?:\.\/)?mvnw?(?:\.cmd)?\b.*\b(?:test|verify)|cargo\s+(?:test|nextest)|node\s+--test|(?:pnpm|npm|yarn|bun|mise)\s+(?:run\s+)?test|(?:python\w* -m )?(?:pytest|unittest)|go test|(?:npx )?(?:vitest|jest))\b/;
  if (test.test(cmd)) return "tests";
  if (/^(?:cargo (?:check|clippy|build)|(?:pnpm|npm|yarn|bun|mise)\s+(?:run\s+)?(?:lint|check|build)|node --check|(?:npx )?tsc)\b/.test(cmd)) return "build/check";
}

export class Checkpoint {
  files = new Set<string>();
  checks = new Map<string, boolean>();
  edited = false;
  checked = false;

  constructor(previous?: string) {
    // Restore only the structured observations at the end of our own notes.
    for (const part of previous?.split(" · ").slice(1) || []) {
      if (part === "tests failed") this.checks.set("tests", false);
      if (part === "build/check failed") this.checks.set("build/check", false);
    }
  }

  get failed() { return [...this.checks.values()].includes(false); }

  observe(cwd: string, name: string, input: Record<string, unknown>, error: boolean) {
    if ((name === "edit" || name === "write") && !error) {
      this.edited = true;
      // Invalidate prior success on a new edit. A known failure still needs a successful rerun.
      for (const [kind, ok] of this.checks) if (ok) this.checks.delete(kind);
      if (typeof input.path !== "string") return;
      const path = relative(cwd, resolve(cwd, input.path)).replaceAll("\\", "/");
      if (isAbsolute(path) || path.startsWith("..") || /(?:\.env|credential|secret|passwd|token|keychain|(?:^|\/)\.)/i.test(path)) return;
      if (/^[\p{L}\d_. /-]{1,140}$/u.test(path)) this.files.add(path);
    } else if (name === "bash" && typeof input.command === "string") {
      const kind = checkKind(input.command);
      if (kind) { this.checked = true; this.checks.set(kind, !error); }
    }
  }

  summary(text: string, done: boolean) {
    if (done && (text.trim().length < 12 || /^(?:done|complete|klar|fixed|success)[.! ]*$/i.test(text.trim()))) {
      throw new Error("Provide a short verified outcome and the contract or next step. Do not copy logs.");
    }
    if (done && this.failed) {
      throw new Error("An observed check failed. Fix and rerun it or leave a note with the blocker.");
    }
    const files = [...this.files].filter(path => !text.includes(path)).slice(-3).map(path => line(path, 42));
    const checks = [...this.checks].map(([kind, ok]) => kind + (ok ? " OK" : " failed"));
    const pending = this.edited && !this.checks.size ? "no automated check observed" : "";
    return [line(text, 200), files.length && files.join(", "), ...checks, pending].filter(Boolean).join(" · ");
  }
}
