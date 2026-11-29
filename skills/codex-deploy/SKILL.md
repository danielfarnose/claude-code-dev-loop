---
name: codex-deploy
description: Runs the operator's five-step deploy routine (update, deploy, secure, harden, optimize) with the commands declared in the project's .claude/squad.md §Deploy, and reports each step in simple language. Use when the user invokes $squad:codex-deploy or asks Codex to deploy a squad project.
---

# Deploy with the operator's routine

Resolve `PLUGIN_ROOT` as the absolute path two directories above this skill directory. Read
`PLUGIN_ROOT/commands/deploy.md` completely and follow it; `${CLAUDE_PLUGIN_ROOT}` means this
`PLUGIN_ROOT`, and `$ARGUMENTS` means the user's arguments (`--dry-run`). The report rules it
points to live in `PLUGIN_ROOT/commands/run.md` («Talking to the operator»). Run server commands
only within the current Codex sandbox and approval policy; never broaden permissions to deploy.
