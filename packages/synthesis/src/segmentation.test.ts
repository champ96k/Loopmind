import { describe, expect, it } from "vitest";
import type { AgentEvent } from "@loopmind/event-protocol";
import { segmentIntoTaskEpisodes } from "./segmentation.js";

function event(overrides: Partial<AgentEvent> & Pick<AgentEvent, "eventId" | "sessionId" | "eventType">): AgentEvent {
  return {
    schemaVersion: 1,
    provider: "opencode",
    projectId: "",
    repoRoot: "/x",
    timestamp: "2026-12-27T00:00:00.000Z",
    payload: {},
    capturePolicyVersion: 1,
    ...overrides,
  };
}

describe("segmentIntoTaskEpisodes", () => {
  it("splits on session boundaries", () => {
    const events = [
      event({ eventId: "e1", sessionId: "s1", eventType: "session_start" }),
      event({ eventId: "e2", sessionId: "s1", eventType: "tool_call" }),
      event({ eventId: "e3", sessionId: "s2", eventType: "session_start" }),
      event({ eventId: "e4", sessionId: "s2", eventType: "tool_call" }),
    ];

    const episodes = segmentIntoTaskEpisodes(events);
    expect(episodes).toHaveLength(2);
    expect(episodes[0]?.events.map((e) => e.eventId)).toEqual(["e1", "e2"]);
    expect(episodes[1]?.events.map((e) => e.eventId)).toEqual(["e3", "e4"]);
  });

  it("opens a new episode at a prompt that follows activity", () => {
    const events = [
      event({ eventId: "e1", sessionId: "s1", eventType: "session_start" }),
      event({ eventId: "e2", sessionId: "s1", eventType: "prompt" }),
      event({ eventId: "e3", sessionId: "s1", eventType: "tool_call" }),
      event({ eventId: "e4", sessionId: "s1", eventType: "prompt" }),
      event({ eventId: "e5", sessionId: "s1", eventType: "tool_call" }),
    ];

    const episodes = segmentIntoTaskEpisodes(events);
    expect(episodes).toHaveLength(2);
    expect(episodes[0]?.events.map((e) => e.eventId)).toEqual(["e1", "e2", "e3"]);
    expect(episodes[1]?.events.map((e) => e.eventId)).toEqual(["e4", "e5"]);
  });

  it("collapses consecutive prompts with no intervening activity into one episode", () => {
    const events = [
      event({ eventId: "e1", sessionId: "s1", eventType: "session_start" }),
      event({ eventId: "e2", sessionId: "s1", eventType: "prompt" }),
      event({ eventId: "e3", sessionId: "s1", eventType: "prompt" }),
      event({ eventId: "e4", sessionId: "s1", eventType: "tool_call" }),
    ];

    const episodes = segmentIntoTaskEpisodes(events);
    expect(episodes).toHaveLength(1);
    expect(episodes[0]?.events.map((e) => e.eventId)).toEqual(["e1", "e2", "e3", "e4"]);
  });

  it("merges a verification-only follow-up prompt back into the episode that touched its files", () => {
    const events = [
      event({ eventId: "e1", sessionId: "s1", eventType: "session_start" }),
      event({ eventId: "e2", sessionId: "s1", eventType: "prompt" }),
      event({ eventId: "e3", sessionId: "s1", eventType: "tool_call", payload: { file: "src/a.ts" } }),
      event({ eventId: "e4", sessionId: "s1", eventType: "prompt" }),
      event({ eventId: "e5", sessionId: "s1", eventType: "tool_call", toolName: "shell" }),
    ];

    const episodes = segmentIntoTaskEpisodes(events);
    expect(episodes).toHaveLength(1);
    expect(episodes[0]?.events.map((e) => e.eventId)).toEqual(["e1", "e2", "e3", "e4", "e5"]);
  });

  it("does not merge a follow-up prompt that touches a new, different file", () => {
    const events = [
      event({ eventId: "e1", sessionId: "s1", eventType: "session_start" }),
      event({ eventId: "e2", sessionId: "s1", eventType: "prompt" }),
      event({ eventId: "e3", sessionId: "s1", eventType: "tool_call", payload: { file: "src/a.ts" } }),
      event({ eventId: "e4", sessionId: "s1", eventType: "prompt" }),
      event({ eventId: "e5", sessionId: "s1", eventType: "tool_call", payload: { file: "src/b.ts" } }),
    ];

    const episodes = segmentIntoTaskEpisodes(events);
    expect(episodes).toHaveLength(2);
    expect(episodes[1]?.events.map((e) => e.eventId)).toEqual(["e4", "e5"]);
  });

  it("keeps a full task statement as its own episode even when it edits the same files", () => {
    const task = "Add a function isShort(video) to core.js that returns true when the duration is under sixty seconds";
    const events = [
      event({ eventId: "e1", sessionId: "s1", eventType: "session_start" }),
      event({ eventId: "e2", sessionId: "s1", eventType: "prompt", payload: { text: "fix the cache key bug" } }),
      event({ eventId: "e3", sessionId: "s1", eventType: "tool_call", payload: { file: "core.js" } }),
      event({ eventId: "e4", sessionId: "s1", eventType: "prompt", payload: { text: task } }),
      event({ eventId: "e5", sessionId: "s1", eventType: "tool_call", payload: { file: "core.js" } }),
    ];
    expect(segmentIntoTaskEpisodes(events)).toHaveLength(2);
  });

  it("does not fold a chat prompt that touched nothing into the previous task", () => {
    const events = [
      event({ eventId: "e1", sessionId: "s1", eventType: "session_start" }),
      event({ eventId: "e2", sessionId: "s1", eventType: "prompt", payload: { text: "fix the bug" } }),
      event({ eventId: "e3", sessionId: "s1", eventType: "tool_call", payload: { file: "core.js" } }),
      event({ eventId: "e4", sessionId: "s1", eventType: "prompt", payload: { text: "hello" } }),
      event({ eventId: "e5", sessionId: "s1", eventType: "session_checkpoint" }),
    ];
    const episodes = segmentIntoTaskEpisodes(events);
    expect(episodes[0]?.events.map((e) => e.eventId)).toEqual(["e1", "e2", "e3"]);
  });

  it("does not merge across a session boundary even with matching files", () => {
    const events = [
      event({ eventId: "e1", sessionId: "s1", eventType: "session_start" }),
      event({ eventId: "e2", sessionId: "s1", eventType: "tool_call", payload: { file: "src/a.ts" } }),
      event({ eventId: "e3", sessionId: "s2", eventType: "session_start" }),
      event({ eventId: "e4", sessionId: "s2", eventType: "tool_call" }),
    ];

    const episodes = segmentIntoTaskEpisodes(events);
    expect(episodes).toHaveLength(2);
  });

  it("keeps 'continue' with the task it continues, even when it touches new files", () => {
    const at = (eventId: string, eventType: AgentEvent["eventType"], payload: Record<string, unknown>): AgentEvent => ({
      schemaVersion: 1,
      provider: "opencode",
      sessionId: "s1",
      projectId: "",
      repoRoot: "/x",
      timestamp: "2026-12-29T00:00:00.000Z",
      capturePolicyVersion: 1,
      eventId,
      eventType,
      payload,
    });
    const episodes = segmentIntoTaskEpisodes([
      at("p1", "prompt", { text: "fix the security issues" }),
      at("t1", "tool_call", { file: "a.ts" }),
      at("p2", "prompt", { text: "Continue." }),
      at("t2", "tool_call", { file: "b.ts" }),
      at("p3", "prompt", { text: "fix the trademark name" }),
      at("r3", "recall", { procedureId: "p" }),
    ]);
    expect(episodes.map((e) => [e.promptEventId, e.events.length])).toEqual([
      ["p1", 4],
      ["p3", 2],
    ]);
  });
});
