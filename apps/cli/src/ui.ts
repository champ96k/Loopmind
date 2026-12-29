// Terminal presentation for the CLI: colours, logo, help, status rows and command suggestions.
import { readFileSync } from "node:fs";
import type { WriteStream } from "node:tty";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
export const VERSION = version;

const TAGLINE = "Every run makes your agents better.";

export interface Theme {
  accent: (text: string) => string;
  bold: (text: string) => string;
  dim: (text: string) => string;
  good: (text: string) => string;
  warn: (text: string) => string;
  bad: (text: string) => string;
}

/** Colours are used only on a terminal, and never when NO_COLOR is set (https://no-color.org). */
export function createTheme(stream: Pick<WriteStream, "isTTY">, env: NodeJS.ProcessEnv = process.env): Theme {
  const enabled = stream.isTTY === true && !env.NO_COLOR;
  const style = (open: string, close: number) => (text: string) =>
    enabled ? `\x1b[${open}m${text}\x1b[${close}m` : text;
  return {
    accent: style("38;5;141", 39),
    bold: style("1", 22),
    dim: style("38;5;245", 39),
    good: style("38;5;78", 39),
    warn: style("38;5;221", 39),
    bad: style("38;5;203", 39),
  };
}

export function renderLogo(t: Theme): string {
  return [
    `  ${t.accent("╭──╮ ╭──╮")}`,
    `  ${t.accent("│   ╳   │")}   ${t.bold("Loopmind")} ${t.accent(`v${VERSION}`)}`,
    `  ${t.accent("╰──╯ ╰──╯")}   ${t.dim(TAGLINE)}`,
  ].join("\n");
}

export interface CommandHelp {
  name: string;
  args?: string;
  group: "Setup" | "Capture" | "Memory" | "View";
  description: string;
}

const GROUPS = ["Setup", "Capture", "Memory", "View"] as const;

export function renderHelp(t: Theme, commands: CommandHelp[]): string {
  const usage = (c: CommandHelp) => (c.args ? `${c.name} ${c.args}` : c.name);
  const options = [
    ["--help", "Show this help"],
    ["--version", "Show the version"],
  ] as const;
  const width = Math.max(...commands.map((c) => usage(c).length)) + 3;
  const row = (name: string, args: string, description: string) =>
    `    ${t.accent(name)}${t.dim(args.padEnd(width - name.length))}${description}`;

  return [
    renderLogo(t),
    "",
    `  ${t.bold("Usage")}  ${t.accent("loopmind")} ${t.dim("<command>")}`,
    ...GROUPS.flatMap((group) => [
      "",
      `  ${t.bold(group)}`,
      ...commands.filter((c) => c.group === group).map((c) => row(c.name, c.args ? ` ${c.args}` : "", c.description)),
    ]),
    "",
    `  ${t.bold("Options")}`,
    ...options.map(([left, right]) => row(left, "", right)),
  ].join("\n");
}

export interface StatusRow {
  label: string;
  /** Already coloured, e.g. theme.good("✓"). */
  symbol: string;
  value: string;
}

export function renderRows(t: Theme, rows: StatusRow[]): string {
  const width = Math.max(...rows.map((r) => r.label.length)) + 3;
  return rows.map((r) => `  ${t.dim(r.label.padEnd(width))}${r.symbol} ${r.value}`).join("\n");
}

function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      const substitution = previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1);
      current.push(Math.min(previous[j]! + 1, current[j - 1]! + 1, substitution));
    }
    previous = current;
  }
  return previous[b.length]!;
}

/** Finds the command closest to what was typed, or undefined when nothing is reasonably close. */
export function closestCommand(args: string[], names: string[]): string | undefined {
  let best: { name: string; distance: number } | undefined;
  for (const name of names) {
    const typed = args.slice(0, name.split(" ").length).join(" ").toLowerCase();
    // "procedure" on its own is an incomplete "procedure list", not a typo.
    const distance = name.startsWith(`${typed} `) ? 0 : editDistance(typed, name);
    if (distance <= Math.max(1, Math.floor(name.length / 3)) && (!best || distance < best.distance)) {
      best = { name, distance };
    }
  }
  return best?.name;
}
