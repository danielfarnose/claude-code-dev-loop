# Squad — <PROJECT>

Shared knowledge contract for squad roles in Claude Code and Codex (@pm · @architect · @developer ·
@qa). The PROCESS lives in the `squad` plugin; what is specific to THIS project lives here. The
`.claude/` path is retained so both hosts use one versioned contract. Fill in ALL sections — roles
STOP if what they need is missing.

## Product and end user
<!-- What the product is and WHO uses it. The architect and the pm prioritize/design with this
person in mind. E.g. "mobile SaaS for contractors" / "local operator dashboard". -->

## Real stack
<!-- REAL frameworks and versions, per subproject if there are several. What NOT to use (forbidden tech). -->

## Quality bar
<!-- What makes a task "done" and what is blocking. E.g. "mobile-first, iPhone Safari P0"
or "local operator desktop, NOT mobile-first". Be explicit about what does NOT apply.
Architecture and code-shape rules the project wants on EVERY change go here too, each with the
lint that checks it, wired into the §Verification gate — e.g. "logic inside, world outside
(hexagonal): business code imports no database, HTTP or provider client — `npm run lint:deps`" ·
"functions under 100 lines — eslint max-lines-per-function / golangci-lint funlen".
Size limits for NEW code are checked by the plugin on every commit (500 lines per file, 100 per
function, cyclomatic complexity 10 per function; old long files take small edits, nobody
refactors them unasked). To change them write `Max file lines: N`, `Max function lines: N`
and/or `Max complexity: N` here.
Hexagonal architecture: write the two lines below OUTSIDE this comment, with the real folders. Every
new file there must live in domain, application, presentation or implementation, and imports must
point inwards (presentation → application → domain ← implementation). Leave out the folder that wires
the app (main.go, Next's `app/`). Without the first line nothing is checked.
  - Architecture: hexagonal in `src/modules`, `api/internal`
  - Inner layers may use: `zod`          (packages allowed in domain and application; optional)
A rule with a lint holds on every commit (the plugin runs the project's linter on the new lines of each commit:
golangci-lint for Go, Biome or ESLint for TypeScript — turn the rules on in the linter's config); a rule in prose holds only when the reviewer remembers it. -->

## Required reading before working
<!-- Docs the agents read after squad.md: architecture, per-domain rules, knowledge base. -->

## §Navigation — code graph (codebase-memory-mcp) · graphify (optional)
<!-- EXACT name of the indexed project, e.g. `Project: Users-<user>-code-<repo>`. With this the
agents go straight into the graph (trace_path, get_code_snippet, search_graph) without paying for
list_projects. If the repo isn't indexed: run index_repository(repo_path=<repo>, mode="fast")
once and note the name here. After big changes, re-index or the graph lies.
Graphify (optional): if the repo has `graphify-out/` (built once with /graphify .), agents use it —
@developer runs `graphify query "<q>" --budget 1500`, @architect reads GRAPH_REPORT.md. It also
covers docs/configs, which the code graph does not see. Refresh after big merges (`/graphify
--update`) or it lies. Without graphify-out/ nothing changes — agents detect it by presence. -->

## Paths
- **Tickets:** `<path>/` — <!-- where @architect writes and @qa reads. The tickets live in
  THIS repo, always. Queue format/order if there is one. -->
- **Board:** `<tickets-path>/BOARD.md` — loop state + ticket queue. Written ONLY by the
  lead (/squad and /patrol); the agents don't touch it. If it doesn't exist, the loop creates it.
- **Trello (optional):** `Trello: board <id>` — one-way visual mirror of the BOARD (`/board` or the
  close of /squad sync it; editing Trello by hand does not persist). Without this line, no sync.
- Code: <!-- main folders -->

## §PM
<!-- Backlog, specs and roadmap paths + prioritization context. If this project doesn't use pm,
write literally: "No pm — <where the backlog lives and who curates it>". -->

## §Knowledge
<!-- Path of the project's knowledge base (default: `.claude/knowledge/`). Written by the skill
`recording-learnings` at the close of every approved ticket; read by @architect in its Step 0.
If this section is missing, the agents use the default and carry on. -->

## §Verification — @qa and @developer gate
<!-- THE exact command (or skill) that decides green/red. It is the SAME truth for developer and qa.
Add conditional extra checks: "if it touches runtime → startup smoke", "if it touches UI → ...".
`Lab:` ONE command that mounts the test app for an agent — its own sandbox directory, free ports,
seeded state — when the project needs more than the gate to exercise a change. Without it every
agent works the setup out again (measured 2026-08-03: 270 and 179 tool calls per agent).
Ticket video: actual project command/config; Playwright records via `use.video`, not a
`--video` CLI flag. Opt-in final WF verification and video are declared below. -->

## §Flows — HTML, automatic login and video
<!-- Flow docs + clickable HTML path (default: <tickets-path>/flows/).
HTML planning applies to user-facing changes. Final WF tests/video run ONLY on an explicit
"prueba con WF" / --wf request: one final Kind: flow-review ticket, never one per task.
Exact existing commands: start test app · seed/auth setup · essential flows · affected flows.
Test app URL + isolated database/auth target (never infer safety from a localhost app alone).
Default web runner: existing tests, otherwise local Playwright. Supabase: local CLI stack;
fixed synthetic users, automatic normal user sessions, real RLS; no manual email/password loop.
Hosted Supabase (production edge functions, staging): QA user via the plugin's `sbauth`;
write here the exact lines: `QA_ACCESS_TOKEN=$(sbauth <project> token)` + any one-time gating
step (e.g. `sbauth <project> rpc accept_terms '{"version":"..."}'`), user id, never the password.
Record actual auth setup path and fixture roles; secret VALUES never go in this file.
Approved mockups: where they live (path), and that the flow doc's screen inventory is the contract.
Real state: the persisted file/rows the app restores on open (e.g. `brands/<x>/studio.json`,
a seeded user with history) + the exact copy command QA uses to mount screens with it.
HTML report + video paths, retained under <main-repo>/.squad-artifacts/<run-id>/<commit>/
(Git-ignored) before worktree cleanup. The requested WF ticket needs successful-flow video,
entry-point checks and a review of incoherent behavior/business-logic errors.
With Trello configured above, attach video + approved HTML + report to that final ticket's card
and record delivery in BOARD; reuse the board + ticket slug mapping and existing credentials.
Unknown setup stays unknown; ticket the missing setup. See the plugin's docs/flow-review.md.
Google OAuth coverage is separate from authenticated app flows. No UI: n/a + reason. -->

## Forbidden zones (blocking for @qa)
<!-- Folders/files the dev squad NEVER touches + hard product rules. Write each one as a
backticked path (`dir/` matches everything under it, `path/*.md` is a glob): the plugin's
scripts/ticket-check.mjs reads them from this section and fails a commit that touches one the
ticket does not name. -->

## §Security
<!-- The project's THREAT MODEL, read by @security (which STOPS if this section is missing — it
never guesses a threat model). Name what would actually hurt here, not generic advice:
- Who must not see what (multi-tenant isolation, roles, data that leaks pricing or margins).
- AI entry points where untrusted text reaches a model (chat, webhooks, imported documents).
- What can destroy data (migrations, bulk deletes, restore paths).
- Public routes and what they are allowed to return.
If the project genuinely has none of this (a local single-user tool), say so literally:
"Single user, local only — no tenant isolation" so the auditor scopes itself instead of stopping. -->

## §Skills by task type
<!-- Mandatory extra skills depending on the task (e.g. design skills if it touches UI). "None extra" if
only the agents' own apply (ponytail, TDD) + the design ones (impeccable → motion-design, and
gsap-* if the project uses GSAP) that @developer applies on UI tasks when they're installed.
Default design route on a task that changes a screen: lead runs a SCOPED `impeccable critique`
(the component/section touched) → developer `adapt` (every viewport declared below) → `polish`
before reporting. Declare here the viewports that must hold (e.g. `390 · 1280`).
To disable that default in this project, say so explicitly here. -->

## §Deploy
<!-- Read by /squad:deploy ($squad:codex-deploy). Operator rule 2026-11-29: every deploy runs
update → deploy → secure → harden → optimize, in that order. Without this section the squad does
NOT deploy. Exact commands, one per line; `n/a — <reason>` when a check does not apply here.
- URL: <public https URL> · Health: <path, e.g. /api/health>
- Server: <how to reach it, e.g. `ssh <alias>`> · Base: <branch that gets deployed, e.g. main>
- Live jobs: <command that lists work in progress; empty output = safe to recreate>
- Update: <puts the server on the verified commit, e.g. `ssh x 'cd /srv/app && git pull --ff-only'`>
- Deploy: <the project's script: build while the old version serves → up → healthy>
- Version check: <command that prints the served commit> (optional)
- Smoke: <the project's smoke script>
- Rollback: <how to go back to the previous version>
- Clean: <e.g. `docker builder prune -f --filter until=72h`> · Disk alert: <e.g. 80%>
- Secrets files: <server paths that must be mode 600, e.g. /srv/app/.env>
- Ports check: <command, e.g. `ss -tlnp`> · Allowed: <e.g. 22 from the operator's IP, 80, 443>
- Operator-only: <what only the operator can close: cloud firewall, DNS, key rotation — and where>
- Speed: <extra measure beyond TTFB, e.g. PageSpeed mobile LCP> · Speed log: <file, e.g. docs/deploy-speed.md>
-->

## Git / close
<!-- Branch policy, what gets committed/pushed on close, what never gets uploaded.
NOTE: `/squad:run` (Claude) and `$squad:codex-run` (Codex) run every task in an isolated worktree (branch `squad/<run-id>`) and merge it with
`--ff-only` into the branch that was active at start. It's serial: one run at a time. So "straight to
main" is still true — the worktree is a loop detail, not a branch policy of the
project. Declare the real base branch here (`main`, `master`) if it isn't obvious. -->
