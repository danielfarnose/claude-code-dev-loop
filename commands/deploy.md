---
description: Operator's deploy routine — update, deploy, secure, harden, optimize — with the project's own commands from .claude/squad.md §Deploy. Reports every step to the operator in simple language.
argument-hint: "[--dry-run]"
---

Deploy the current project:

$ARGUMENTS

Caveman mode for you; the REPORT to the human follows «Talking to the operator» in
`${CLAUDE_PLUGIN_ROOT}/commands/run.md`. **Operator rule 2026-11-29:** every deploy — by the squad,
by the lead, at the end of a run or on its own — runs these five steps **in this order** and reports
each one: **update → deploy → secure → harden → optimize**. Skipping a step needs the operator's
explicit «skip <step>».

The plugin does not know the project. Every concrete command, host and URL comes from
`.claude/squad.md §Deploy` (template: `${CLAUDE_PLUGIN_ROOT}/templates/squad.md §Deploy`). No
§Deploy, or a step's line missing → STOP and show the operator the template lines to fill. Never
guess a server, a script or a URL. A line written `n/a — <reason>` skips that check and the report
says so.

**Preconditions.** (1) The operator said yes to THIS deploy — a deploy is outward-facing, and a yes
for an earlier deploy does not carry over. (2) What gets deployed is the base branch's commit that
the gate verified: a run with `Next step: merge + clean` still pending is not closed yet → close it
first. (3) `--dry-run`: print, step by step, the exact §Deploy commands that would run; run nothing
on the server.

## 1 · Update (actualiza)

- **Live work first.** Run §Deploy `Live jobs:`. Any job running → STOP, report what is running
  and wait. Recreating the containers kills it (and can charge the user's generation twice). Never
  kill a job to deploy.
- Run §Deploy `Update:` (the server goes to the verified commit, e.g. `git pull --ff-only`). Not a
  fast-forward → STOP: the server has local changes. Report them; never reset or stash them.
- Check: the server's commit == the verified commit (`git rev-parse` on both). Report both hashes.

## 2 · Deploy (despliega)

- Run §Deploy `Deploy:` — the project's script (build while the old version still serves → up →
  wait for healthy). One retry at most, and only for an error that says it is transient.
- Check: the health check says healthy; with §Deploy `Version check:`, the served commit == the
  verified commit. Failed → §Deploy `Rollback:`, then report. Never leave the site down to debug.

## 3 · Secure (asegura)

- Run §Deploy `Smoke:` — it must pass.
- Audit the public URL: `bash ${CLAUDE_PLUGIN_ROOT}/scripts/launch-audit.sh <§Deploy URL>` (http →
  https, security headers: HSTS, CSP, X-Content-Type-Options, frame protection, Referrer-Policy,
  Permissions-Policy). Plus `curl -sf <URL><§Deploy Health>` over https answers 200.
- A ❌ here means the deploy is NOT done. Fix it through the loop (a ticket) or roll back; never
  report «deployed» with a red smoke.

## 4 · Harden (endurece)

Cleanup that prevents the next incident, and doors left open:

- Run §Deploy `Clean:` (e.g. the Docker build cache that otherwise fills the disk), then report the
  free disk (`df -h`) against §Deploy `Disk alert:`. Over it → say so first.
- Secret files: every path in §Deploy `Secrets files:` has mode `600` and the expected owner.
  Wrong → fix the mode and report it. Never print a secret's content.
- Ports / firewall: run §Deploy `Ports check:` and compare with `Allowed:`. Anything extra → report.
- **What only the operator can close** (cloud firewall rules, temporary IP rules, DNS, key rotation,
  provider dashboards): list it apart, each with the exact place to click. Never mark it closed
  yourself.

## 5 · Optimize (optimiza — the page must be fast)

- Measure the public URL: TTFB 3 times, take the median
  (`curl -s -o /dev/null -w '%{time_starttransfer}' <URL>`), plus §Deploy `Speed:` if declared
  (e.g. LCP from PageSpeed Insights mobile / Lighthouse).
- Compare with the last row of §Deploy `Speed log:`; append today's row
  (`date · commit · TTFB · <Speed metric>`). In the repo → commit it by explicit path. Slower by
  more than 20 % → say it first and name the likely cause from the deployed diff.
- Propose **one** next step to make the page faster: the biggest measured cost first. It is a
  proposal; it becomes a ticket only with the operator's yes.

## Report

One block per step, in this order: `✅ / ⚠️ / ❌ · <step> · <one simple sentence> · <the number>`
(hashes, seconds, % disk). Then «What only you can do» in the operator's language (the operator-only list from step 4),
then the speed proposal. Regenerate and link the board page (`scripts/board-html.mjs`) when the
deploy closes a run.
