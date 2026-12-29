import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OpencodeAdapter, parseJsonc } from "./index.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "oc-config-"));
  vi.spyOn(process, "cwd").mockReturnValue(dir);
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

describe("OpenCode config handling", () => {
  it("reads JSON with comments and trailing commas, and leaves strings that look like comments alone", () => {
    expect(parseJsonc('{\n // a\n "url": "http://x//y", /* b */ "n": [1, 2,],\n}')).toEqual({ url: "http://x//y", n: [1, 2] });
  });

  it("connects a project that has a commented opencode.jsonc, keeping its settings and a copy of the original", async () => {
    const original = '{\n  // my model\n  "model": "x/y",\n}\n';
    writeFileSync(join(dir, "opencode.jsonc"), original);
    const adapter = new OpencodeAdapter();
    expect(await adapter.detect()).toBe(true);
    await adapter.install();
    const after = JSON.parse(readFileSync(join(dir, "opencode.jsonc"), "utf8"));
    expect(after.model).toBe("x/y");
    expect(after.plugins).toHaveLength(1);
    expect(readFileSync(join(dir, "opencode.jsonc.loopmind-backup"), "utf8")).toBe(original);
    expect((await adapter.validateInstallation()).installed).toBe(true);
    await adapter.uninstall();
    expect(JSON.parse(readFileSync(join(dir, "opencode.jsonc"), "utf8")).plugins).toEqual([]);
  });

  it("uses opencode.json when that is the file the project has, and detects a .opencode folder", async () => {
    writeFileSync(join(dir, "opencode.json"), "{}");
    await new OpencodeAdapter().install();
    expect(existsSync(join(dir, "opencode.jsonc"))).toBe(false);
    expect(JSON.parse(readFileSync(join(dir, "opencode.json"), "utf8")).plugins).toHaveLength(1);
    rmSync(join(dir, "opencode.json"));
    expect(await new OpencodeAdapter().detect()).toBe(false);
    mkdirSync(join(dir, ".opencode"));
    expect(await new OpencodeAdapter().detect()).toBe(true);
  });

  it("refuses to overwrite a config it cannot read", async () => {
    writeFileSync(join(dir, "opencode.jsonc"), "{ not json at all");
    await expect(new OpencodeAdapter().install()).rejects.toThrow(/left it alone/);
    expect(readFileSync(join(dir, "opencode.jsonc"), "utf8")).toBe("{ not json at all");
    expect((await new OpencodeAdapter().validateInstallation()).installed).toBe(false);
  });
});
