import { describe, expect, it } from "vitest";
import { closestCommand, createTheme, renderHelp, renderRows, VERSION } from "./ui.js";

const NAMES = ["init", "install", "uninstall", "status", "pause", "resume", "trace show", "procedure list", "procedure show"];

describe("closestCommand", () => {
  it.each([
    [["status."], "status"],
    [["STATUS"], "status"],
    [["instal"], "install"],
    [["trace", "shw"], "trace show"],
    [["procedure"], "procedure list"],
    [["procedure", "shwo", "some-id"], "procedure show"],
  ])("suggests a match for %j", (args, expected) => {
    expect(closestCommand(args, NAMES)).toBe(expected);
  });

  it("suggests nothing when no command is close", () => {
    expect(closestCommand(["banana"], NAMES)).toBeUndefined();
  });
});

describe("createTheme", () => {
  it("colours only on a terminal without NO_COLOR", () => {
    expect(createTheme({ isTTY: true }, {}).good("x")).toBe("\x1b[38;5;78mx\x1b[39m");
    expect(createTheme({ isTTY: true }, { NO_COLOR: "1" }).good("x")).toBe("x");
    expect(createTheme({ isTTY: false }, {}).good("x")).toBe("x");
  });
});

describe("rendering", () => {
  const plain = createTheme({ isTTY: false }, {});

  it("groups help and includes the version", () => {
    const help = renderHelp(plain, [
      { name: "status", group: "View", description: "Show state" },
      { name: "init", group: "Setup", description: "Set up" },
    ]);
    expect(help).toContain(`Loopmind v${VERSION}`);
    expect(help.indexOf("init")).toBeLessThan(help.indexOf("status"));
  });

  it("aligns status rows", () => {
    const lines = renderRows(plain, [
      { label: "Project", symbol: "●", value: "/x" },
      { label: "Next", symbol: "→", value: "y" },
    ]).split("\n");
    expect(lines[0]?.indexOf("●")).toBe(lines[1]?.indexOf("→"));
  });
});
