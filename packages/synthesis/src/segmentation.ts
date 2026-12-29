// Splits a trace into task episodes using session and prompt boundaries.
import type { AgentEvent } from "@loopmind/event-protocol";

export interface TaskEpisode {
  sessionId: string;
  /** Index of the prompt event that opened this episode, if any. */
  promptEventId?: string;
  events: AgentEvent[];
}

/** The prompt that opened the episode. Later ones are follow-ups such as "now run the tests". */
export function episodePrompt(episode: TaskEpisode): string | undefined {
  const prompt =
    episode.events.find((e) => e.eventId === episode.promptEventId) ?? episode.events.find((e) => e.eventType === "prompt");
  return typeof prompt?.payload.text === "string" ? prompt.payload.text.trim() : undefined;
}

// Prompts that only tell the agent to carry on. They do not name a new task.
const CARRY_ON_PATTERN = /^(yes|ok|okay|sure|continue|proceed|go on|go ahead|do it|try again|retry)( (please|now|proceed|continue))?[\s.!]*$/i;

function carriesOn(event: AgentEvent): boolean {
  return typeof event.payload.text === "string" && CARRY_ON_PATTERN.test(event.payload.text.trim());
}

/**
 * Splits events into episodes at session boundaries and at every prompt
 * event. Splitting on every prompt is deliberately conservative: without
 * reliable goal-shift detection, treating each prompt as a possible new
 * task avoids silently merging unrelated work into one procedure. A
 * prompt immediately followed by more prompts before any tool activity
 * collapses into the later prompt's episode, since no actions were taken
 * for the earlier one.
 */
export function segmentIntoTaskEpisodes(events: AgentEvent[]): TaskEpisode[] {
  const episodes: TaskEpisode[] = [];
  let current: TaskEpisode | null = null;

  for (const event of events) {
    if (event.eventType === "session_start" || (current !== null && event.sessionId !== current.sessionId)) {
      current = { sessionId: event.sessionId, events: [] };
      episodes.push(current);
    }

    if (current === null) {
      current = { sessionId: event.sessionId, events: [] };
      episodes.push(current);
    }

    if (event.eventType === "prompt" && !(carriesOn(event) && current.promptEventId !== undefined)) {
      const hasActivity = current.events.some((e) => e.eventType === "tool_call" || e.eventType === "tool_result");
      if (!hasActivity && current.promptEventId !== undefined) {
        // No actions taken since the last prompt: this prompt replaces it
        // rather than opening a separate empty episode.
        current.promptEventId = event.eventId;
        current.events.push(event);
        continue;
      }
      if (hasActivity) {
        current = { sessionId: event.sessionId, promptEventId: event.eventId, events: [event] };
        episodes.push(current);
        continue;
      }
      current.promptEventId = event.eventId;
    }

    current.events.push(event);
  }

  return mergeFollowUps(episodes.filter((episode) => episode.events.length > 0));
}

function filesTouchedBy(episode: TaskEpisode): Set<string> {
  const files = new Set<string>();
  for (const event of episode.events) {
    const file = event.payload.file;
    if (typeof file === "string") files.add(file);
  }
  return files;
}

/**
 * Merges an episode into its predecessor (same session) when it touches no
 * files beyond what the predecessor already touched. A prompt like "now run
 * the tests to confirm" opens a new episode under the prompt-boundary rule
 * above, but it is about the same change, not a new one — splitting it off
 * would strand the predecessor's edits without their own verification.
 * Never merges across a session boundary or into an episode that touched
 * no files at all (nothing to confirm "about" yet).
 */
function mergeFollowUps(episodes: TaskEpisode[]): TaskEpisode[] {
  const merged: TaskEpisode[] = [];

  for (const episode of episodes) {
    const previous = merged[merged.length - 1];
    const episodeFiles = filesTouchedBy(episode);
    const previousFiles = previous ? filesTouchedBy(previous) : new Set<string>();

    const isFollowUp =
      previous !== undefined &&
      previous.sessionId === episode.sessionId &&
      previousFiles.size > 0 &&
      // A prompt that was given its own memory was recognized as a task of its own.
      !episode.events.some((e) => e.eventType === "recall") &&
      [...episodeFiles].every((file) => previousFiles.has(file));

    if (isFollowUp && previous) {
      previous.events.push(...episode.events);
      continue;
    }

    merged.push(episode);
  }

  return merged;
}
