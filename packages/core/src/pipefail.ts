/**
 * A piped check (`npm test | tail -15`) reports the exit code of `tail`, so a failing test run looks like a pass,
 * and Loopmind cannot tell whether the work was verified. Prefixing `pipefail` makes the pipeline report the
 * first failure. The guard keeps shells that lack the option (dash) working unchanged.
 */
const PREFIX = "(set -o pipefail) 2>/dev/null && set -o pipefail; ";

export function pipefailEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.LOOPMIND_PIPEFAIL !== "0";
}

/** Returns the command with pipefail enabled, or undefined when the input is not a plain shell command. */
export function withPipefail(input: unknown): { command: string } | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  const command = (input as { command?: unknown }).command;
  if (typeof command !== "string" || !command.includes("|") || command.startsWith(PREFIX)) return undefined;
  return { command: PREFIX + command };
}
