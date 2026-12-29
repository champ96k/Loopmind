import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fingerprint, isOverviewPrompt, reportFrom, reportNote, saveReport } from "./overview.js";

describe("isOverviewPrompt", () => {
  it.each(["check current progress", "check progress and analysis this project", "give me a project overview"])(
    "accepts %s",
    (prompt) => expect(isOverviewPrompt(prompt)).toBe(true),
  );

  it.each(["check the login progress bar", "fix the status page", "review auth.ts", "check this", "hello"])(
    "rejects %s",
    (prompt) => expect(isOverviewPrompt(prompt)).toBe(false),
  );
});

describe("reportFrom", () => {
  const tool = { type: "tool" };
  const answer = { type: "text", text: "x".repeat(400) };

  it("takes the final answer of a turn that explored the project", () => {
    const messages = [{ type: "user" }, { type: "assistant", content: [tool, tool, tool] }, { type: "assistant", content: [answer] }];
    expect(reportFrom(messages)).toBe(answer.text);
  });

  it("ignores an answer given without exploring, or a short one", () => {
    const earlier = [{ type: "user" }, { type: "assistant", content: [tool, tool, tool] }];
    expect(reportFrom([...earlier, { type: "user" }, { type: "assistant", content: [answer] }])).toBeUndefined();
    expect(reportFrom([...earlier, { type: "assistant", content: [{ type: "text", text: "Done." }] }])).toBeUndefined();
  });
});

describe("saved report", () => {
  let dir: string;
  const git = (...args: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args]);
  const write = (file: string, text: string) => writeFileSync(join(dir, file), text);

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "loopmind-overview-test-"));
    git("init", "-q");
    write("a.ts", "1");
    git("add", ".");
    git("commit", "-qm", "init");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("is reused until the code changes, ignoring Loopmind's own files", async () => {
    const state = (await fingerprint(dir))!;
    await saveReport(dir, state, "Report. token=abcdefgh");
    mkdirSync(join(dir, ".loopmind/traces"), { recursive: true });
    write(".loopmind/traces/current.jsonl", "{}");
    expect(await fingerprint(dir)).toBe(state);
    expect(await reportNote(dir, state)).toContain("Report. token=[REDACTED]");

    write("a.ts", "22");
    const edited = (await fingerprint(dir))!;
    expect(edited).not.toBe(state);
    expect(await reportNote(dir, edited)).toBeUndefined();

    write("a.ts", "333");
    expect(await fingerprint(dir)).not.toBe(edited);
  });

  it("notices a new file and a new commit", async () => {
    const clean = await fingerprint(dir);
    write("b.ts", "1");
    const added = await fingerprint(dir);
    expect(added).not.toBe(clean);
    git("add", ".");
    git("commit", "-qm", "b");
    expect([clean, added]).not.toContain(await fingerprint(dir));
  });

  it("has no fingerprint outside git, and shortens a long report", async () => {
    const outside = mkdtempSync(join(tmpdir(), "loopmind-nogit-"));
    expect(await fingerprint(outside)).toBeUndefined();
    rmSync(outside, { recursive: true, force: true });

    await saveReport(dir, "s", "line of the report\n".repeat(1000));
    const note = (await reportNote(dir, "s"))!;
    expect(note.length).toBeLessThan(6300);
    expect(note).toContain("(report shortened)");
  });
});
