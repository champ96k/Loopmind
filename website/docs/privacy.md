---
id: privacy
title: Privacy and security
---

# Privacy and security

## Everything stays local

Loopmind has **no account, no server and no network calls of its own**. Traces and memories are files under `.loopmind/` in your project. Nothing is uploaded, and there is no telemetry.

The only network access is optional and one-time: `loopmind semantic on` downloads an embedding model (about 25 MB) from a public model host. After that it runs offline.

## What is recorded

| Recorded | Not recorded |
| --- | --- |
| Your prompts (can be turned off) | Environment variables |
| Tool names and allow-listed arguments (commands, file paths, edit text) | Files matching the `exclude` list |
| Tool results (status and exit code) kept locally | Anything sent to the agent's provider by Loopmind: Loopmind adds nothing of its own |
| Token usage | |

## Redaction

Before an event is written, Loopmind redacts:

- AWS access key IDs,
- bearer tokens,
- PEM private key blocks,
- `key=value` or `key: value` assignments for names such as `api_key`, `secret`, `token`, `password` (the value is replaced, the name is kept).

Redaction is pattern based. It will not catch every possible secret, so keep secrets out of prompts and commands where you can.

## Excluded files

By default, tool calls on `.env`, `.env.*`, `secrets/**`, `credentials/**`, `*.pem` and `*.key` are not recorded at all. Add your own patterns in [`loopmind.policy.yaml`](/docs/reference/configuration).

## What the agent sees

A memory note given to your agent contains the task text, a file name, a short code change and a check command from **your own earlier sessions in this project**. It is sent to your agent's model provider as part of the prompt, exactly like any other context. Review notes with `loopmind notes --print` and remove anything you do not want with `loopmind procedure reject <id>`.

## Never blocks, never approves

Loopmind's hooks cannot block an action, and they do not approve anything on your behalf. On Claude Code, permission prompts are untouched.

## Pausing and deleting

```bash
loopmind pause        # stop recording
rm -rf .loopmind      # delete everything Loopmind stored for the project
```

## Team sharing

Sharing is not built. The policy file reserves `sharing` settings with the safest defaults (`raw_traces: never`). Nothing is shared today.
