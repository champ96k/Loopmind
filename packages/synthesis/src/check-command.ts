// Decides whether a shell command runs a check, and whether exit 0 proves that check passed.

// \b fails to close after "verify"/"check"/"test" when the next character is
// "_" (e.g. "verify_widget.js"), since "_" counts as a word character to \b.
// (?=[^a-z]|$) accepts any non-letter (including "_") or end-of-string instead.
const CHECK_PATTERN =
  /\b(test|verify|check|vitest|jest|mocha|build|tsc|lint|eslint|typecheck|flutter analyze|flutter test|dart analyze|dart test)(?=[^a-z]|$)/i;

// Commands that can name a check or its file without running it.
const NOT_A_CHECK_PATTERN =
  /^(for|case|cat|ls|head|tail|less|more|bat|wc|stat|file|grep|egrep|fgrep|rg|ag|find|fd|tree|sed|awk|diff|echo|printf|cd|cp|mv|rm|mkdir|touch|chmod|git|test|\[|which|(npm|pnpm|yarn|bun) (install|i|add|remove|uninstall))(\s|$)/;

interface Segment {
  text: string;
  /** Shell operator that follows this segment: ";", "&", "&&", "||", "|", or "" at the end. */
  operator: string;
}

/** Splits a command line at shell operators, ignoring operators inside quotes. */
export function splitCommand(command: string): Segment[] {
  const segments: Segment[] = [];
  let text = "";
  let quote = "";
  const push = (operator: string) => {
    if (text.trim() !== "") segments.push({ text: text.trim(), operator });
    text = "";
  };

  for (let i = 0; i < command.length; i++) {
    const char = command[i]!;
    const next = command[i + 1] ?? "";
    if (char === "\\" && quote !== "'") {
      text += char + next;
      i++;
    } else if (quote !== "") {
      if (char === quote) quote = "";
      text += char;
    } else if (char === "'" || char === '"') {
      quote = char;
      text += char;
    } else if ((char === "&" || char === "|") && next === char) {
      push(char + next);
      i++;
    } else if (char === "&" && (text.endsWith(">") || next === ">")) {
      text += char; // Redirection such as 2>&1 or &>file.
    } else if (char === "\n" || char === ";") {
      push(";");
    } else if (char === "&" || char === "|") {
      push(char);
    } else {
      text += char;
    }
  }
  push("");
  return segments;
}

function runsCheck(segment: string): boolean {
  const command = segment
    .replace(/^([\s({!]+|(do|then|else|elif|if|while|until)\s+)+/, "")
    .replace(/^(\w+=("[^"]*"|'[^']*'|\S*)\s+)+/, "");
  return !NOT_A_CHECK_PATTERN.test(command) && CHECK_PATTERN.test(command);
}

export interface CheckCommand {
  /** True when any part of the command runs a check. */
  runsCheck: boolean;
  /** The checks that must have passed if the whole command exited 0. */
  provenByExitZero: string[];
}

/**
 * Exit 0 proves a check only when nothing after it can hide a failure. A
 * later statement (`;`), a pipe, `|| fallback`, `&` or a leading `!` all
 * can; `&&` cannot. With `pipefail`, a pipe cannot hide a failure either.
 */
export function analyzeCheckCommand(command: string, options: { pipefail?: boolean } = {}): CheckCommand {
  const segments = splitCommand(command);
  const provenByExitZero: string[] = [];

  for (let i = segments.length - 1; i >= 0; i--) {
    const { text, operator } = segments[i]!;
    const isLast = i === segments.length - 1;
    if (operator === "||" || operator === "&" || (operator === ";" && !isLast)) break;
    // Under `set -o pipefail` a pipeline exits non-zero if any stage failed, so the left side of a pipe is proven too.
    if (operator === "|" && !options.pipefail) continue;
    if (runsCheck(text) && !text.startsWith("!")) provenByExitZero.push(text);
  }

  // With `a || b`, exit 0 can come from `a` alone, so nothing in that statement is certain.
  // Earlier statements do not matter: only the last one sets the exit code.
  let lastStatement = segments.length - 1;
  while (lastStatement > 0 && ![";", "&"].includes(segments[lastStatement - 1]!.operator)) lastStatement--;
  const proven = segments.slice(lastStatement).some((s) => s.operator === "||") ? [] : provenByExitZero;
  return { runsCheck: segments.some((s) => runsCheck(s.text)), provenByExitZero: proven };
}
