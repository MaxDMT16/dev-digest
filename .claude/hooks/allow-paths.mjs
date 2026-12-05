#!/usr/bin/env node
// PreToolUse hook for Write/Edit: allow the edit only if the target file matches one of the
// globs given as arguments (repo-relative, e.g. "docs/plans/*.md"). Used in an agent's frontmatter
// `hooks:` to turn a prompt-level write scope into an enforced one.
// Exit 0 = allow, exit 2 + stderr = block (stderr is shown to the agent). Fails closed.
// `*` matches within one path segment, `**` across segments.
import { relative, resolve, isAbsolute } from "node:path";

const globs = process.argv.slice(2);

function globToRegExp(glob) {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*") {
      if (glob[i + 1] === "*") {
        re += ".*";
        i++;
        if (glob[i + 1] === "/") i++;
      } else re += "[^/]*";
    } else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

function block(msg) {
  process.stderr.write(`allow-paths: ${msg}\n`);
  process.exit(2);
}

let raw = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => (raw += d));
process.stdin.on("end", () => {
  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    block("could not parse hook input; edit refused.");
  }
  if (globs.length === 0) block("no allowed globs configured; edit refused.");
  const file = input?.tool_input?.file_path ?? input?.tool_input?.notebook_path;
  if (typeof file !== "string" || file === "") block("tool input has no file_path; edit refused.");

  const root = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
  const abs = isAbsolute(file) ? file : resolve(input.cwd || root, file);
  const rel = relative(root, abs).split("\\").join("/");
  if (rel.startsWith("..") || isAbsolute(rel)) block(`${file} is outside the project; allowed: ${globs.join(", ")}.`);
  if (globs.some((g) => globToRegExp(g).test(rel))) process.exit(0);
  block(`${rel} is outside this agent's write scope. Allowed: ${globs.join(", ")}.`);
});
