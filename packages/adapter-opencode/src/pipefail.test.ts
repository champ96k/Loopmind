import { execFileSync, spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { pipefailEnabled, withPipefail } from "./pipefail.js";

describe("withPipefail", () => {
  it("leaves commands without a pipe alone", () => {
    expect(withPipefail({ command: "npm test" })).toBeUndefined();
  });

  it("ignores input that is not a shell command", () => {
    expect(withPipefail(undefined)).toBeUndefined();
    expect(withPipefail({ path: "a" })).toBeUndefined();
  });

  it("does not prefix twice", () => {
    const once = withPipefail({ command: "a | b" })!.command;
    expect(withPipefail({ command: once })).toBeUndefined();
  });

  it("makes a failing piped command report failure, in bash and in sh", () => {
    const command = withPipefail({ command: "(exit 3) | cat" })!.command;
    for (const shell of ["bash", "sh"]) {
      expect(spawnSync(shell, ["-c", command]).status).toBe(3);
      expect(spawnSync(shell, ["-c", "(exit 3) | cat"]).status).toBe(0);
    }
  });

  it("still runs the command where the shell has no pipefail", () => {
    const command = withPipefail({ command: "echo hi | cat" })!.command;
    expect(execFileSync("sh", ["-c", command]).toString().trim()).toBe("hi");
  });

  it("can be switched off", () => {
    expect(pipefailEnabled({ LOOPMIND_PIPEFAIL: "0" })).toBe(false);
    expect(pipefailEnabled({})).toBe(true);
  });
});
