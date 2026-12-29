---
id: configuration
title: Configuration
---

# Configuration

Loopmind needs no configuration to work. Everything below is optional.

## Policy file

Create `loopmind.policy.yaml` in the project root to control what is captured:

```yaml
version: 1
capture:
  prompts: true
  tool_arguments: allowlisted   # allowlisted | none
  tool_outputs: local_only      # local_only | none
  environment_variables: false
exclude:
  - ".env"
  - ".env.*"
  - "secrets/**"
  - "credentials/**"
  - "*.pem"
  - "*.key"
sharing:
  procedures: opt_in            # opt_in | never | local_only
  raw_traces: never
  file_paths: local_only
```

| Key | Effect |
| --- | --- |
| `capture.prompts` | `false` stops recording prompt text. Without prompts, tasks cannot be named or matched. |
| `capture.tool_arguments` | `none` records no tool arguments, so no file or command is stored and memories cannot be built. |
| `capture.tool_outputs` | `none` drops tool results (exit codes are lost, so nothing can be verified). |
| `capture.environment_variables` | Never captured by default. |
| `exclude` | Glob patterns. A tool call on a matching file is not recorded at all. |
| `sharing.*` | Reserved for team sharing, which is not built. Nothing is ever uploaded today. |

If the file is missing, unreadable or invalid, the **conservative defaults above are used**. A broken file never widens capture.

## Environment variables

Set these in the environment that starts your agent.

| Variable | Values | Effect |
| --- | --- | --- |
| `LOOPMIND_INJECT` | `midrun` (default), `prompt`, `off` | How memories are handed to the agent. See [Injection modes](/docs/guides/injection). |
| `LOOPMIND_PIPEFAIL` | `0` | Turns off the OpenCode plugin's `pipefail` wrapping of piped commands. |
| `LOOPMIND_ONNX` | `1` | Use the semantic model for this process. Normally set with `loopmind semantic on`. |

## Project state

`.loopmind/state.json` holds `initialized`, `paused` and the semantic setting. Use the commands (`pause`, `resume`, `semantic`) rather than editing it.
