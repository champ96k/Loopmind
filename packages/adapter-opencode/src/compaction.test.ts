import { describe, expect, it } from "vitest";
import { shouldCompact } from "./compaction.js";

const assistant = (read: number) => ({ type: "assistant", tokens: { input: 1000, cache: { read, write: 0 } } });

describe("shouldCompact", () => {
  it("compacts a conversation that has grown large", () => {
    expect(shouldCompact([{ type: "user" }, assistant(6_000), assistant(40_000), assistant(60_000)])).toBe(true);
  });

  it("leaves a small conversation alone", () => {
    expect(shouldCompact([assistant(6_000), assistant(45_000)])).toBe(false);
    expect(shouldCompact([{ type: "user" }])).toBe(false);
  });

  it("does not compact again when a session starts large but has barely grown", () => {
    expect(shouldCompact([assistant(70_000), assistant(80_000)])).toBe(false);
  });
});
