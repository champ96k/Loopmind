---
id: backup
title: Backup and recovery
---

# Backup and recovery

```bash
loopmind backup            # copy memories and trace to a timestamped folder
loopmind restore           # put the latest backup back
loopmind restore <folder>  # put a specific one back
loopmind recover           # check the database; rebuild from the trace if damaged
```

## Backup

Saves a copy of `procedures.db`, the trace and a few small state files into `.loopmind/backups/<timestamp>/`.

## Restore

Replaces the current memories and trace with a backup. The current files are renamed with a `before-restore-<timestamp>` suffix first, not deleted.

## Recover

Runs SQLite's integrity check. If the database is damaged, it is set aside and rebuilt from the trace, which is the source of truth. Runs and memories are recovered; **pins and rejections are not**, because they are stored only in the database. `loopmind doctor` also reports integrity.

## Synthesize from scratch

```bash
loopmind synthesize --rebuild
```

Re-derives all runs and memories from the trace using the current rules, for example after upgrading Loopmind.

## If Loopmind is stopped

The agent works normally. Hooks and the plugin never fail the agent, and `loopmind pause` stops recording on purpose.
