---
id: codex
title: Codex
---

# Codex

Codex connects through **hooks** in `.codex/hooks.json`.

:::caution Not yet tested live
This integration follows Codex's public hook documentation and is tested with sample payloads. It has not been run against a live Codex session. After your first session, run `loopmind report` and confirm tasks appear. Please report any difference you find.
:::

## Connect

```bash
cd your-project
loopmind install codex
```

## You must trust the hooks

Codex runs a new or changed hook only after you review and trust it. After installing, open **`/hooks`** inside Codex and trust the Loopmind entries. Until then they are skipped, and nothing is recorded.

## What gets installed

One hook per event in `.codex/hooks.json`, each marked `LOOPMIND_HOOK=1`:

`SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PostModelRequest`, `Stop`, `SessionEnd`.

- `PostModelRequest` carries token counts. Only completed requests are counted; failed retries are ignored.
- `PostToolUse` can add context for the model. Loopmind uses this to hand over a memory mid-run.
- `apply_patch` is recorded as the edit tool; the files named in the patch are noted.

## Verification caveat

Codex documents that `PostToolUse` fires for shell commands even when they exit non-zero, but it does not document the shape of the shell result. Loopmind reads an exit code from the response when one is present. If it is absent, the exit status stays **unknown**, and an unknown status never counts as verified. In that case tasks will not become memories. If you see no memories after real work, this is the likely cause; please report the shell response shape you observe.

## Notes

`loopmind notes` writes `AGENTS.md`, which Codex reads.
