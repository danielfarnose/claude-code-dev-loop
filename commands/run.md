---
description: Fires the squad loop with routing (which agents run), serial worktree, recoverable BOARD, multi-ticket queue and learnings. The ONLY trigger of the loop.
argument-hint: <task> [--wf] [--video] [--route R0..R6|--full] | resume | status
---

Run the **squad development loop** on:

$ARGUMENTS

You (LEAD) orchestrate; the agents do NOT call each other. Every agent reads `.claude/squad.md` of the
current project (Step 0). Caveman mode. Non-blocking permissions (acceptEdits) — subagents do not
show prompts.

## BOARD — state + visual board (ONLY you write it)

`<tickets-path>/BOARD.md` **inside the run's worktree** (tickets path from `squad.md §Paths`).
BOARD and tickets travel with the code and get merged together at closing. If it doesn't exist, create it:

```md
# Board — <project>

## Active run
- Task: <original description>
- Route: <R0..R6> · agents: <the ones that run> · reason: <one line>
- Worktree: <absolute path> · Base: <branch it merges into>
- Phase: planning | implementing | patrol | idle
- Current ticket: <slug> · Iteration: 1/3   ← in pipeline there are two: `<slug-N> (qa) · <slug-N+1> (dev)`
- Next step: <exactly what comes next>
- Flows: <IDs + flow doc/HTML paths, or n/a with reason>
- HTML review: pending | approved | n/a · Revision: <artifact hash> · Decision: <human response>
- WF: off | requested · Request: <user instruction> · Ticket: <final review slug, or n/a>
- Flow review: pending | passed | blocked | n/a · Commit: <tested SHA> · Evidence: <persistent paths>
- PM review: pending | approved | changes-requested | n/a · Commit: <reviewed SHA> · Decision: <human response>
- Trello evidence: pending | uploaded | blocked | n/a · Commit: <reviewed SHA> · Cards: <links + filenames in ticket Notes>
- Handover: n/a | <absolute path of the handover note> (§Resilience, context ≥250k or ≥40%)

## Tickets
| Ticket | Title | Theme | Prio | Status | Iter | Commit | Notes |
|--------|-------|-------|------|--------|------|--------|-------|
```

Ticket states: `ready → in_progress → qa → done | blocked`. Update it on EVERY transition
(agent launched, verdict, commit) — it is what makes `resume` possible. The agents do NOT touch it.
When moving to `done`/`blocked` stamp `Iter` (e.g. `2/3`) and the cause of the REJECTEDs in Notes —
that's the rejection metric, for free.

**`Theme` = the color labels in Trello, and the FIRST value is the ticket's type — mandatory.**
Exactly one of `security` · `logic` · `bug` · `feature` · `cleanup` · `copy`, copied from the
ticket's `Type:` line (the sync gives these fixed colors: security red, bug orange, logic yellow,
feature green, cleanup sky, copy purple — same color on every board and every project). After it,
optionally, one or two area words in the operator's language (`project screen` · `publish` ·
`artwork`), comma-separated. Reuse the area words already in the BOARD before inventing a new one
(each distinct name creates one more label and the board stops being scannable at a glance).
Without the column the sync still works, but the cards end up with no label: the operator asked on
2026-08-02 for a security tag «so people know», and on 2026-08-19 made the type tag mandatory on
every card, next to the project tag.

**How the Notes are written (a human reads them, and that human is NOT a dev).** The cell is split on
` · ` and the sync spreads it across three levels, so write it with that in mind — often it's the
ONLY thing anyone will read about the run a month from now:

1. **The 1st note is the HEADLINE** and goes loose at the top of the card: what changed for the
   product's user, in plain English. No test counts, no hashes, no CLI flags.
2. **A note starting with `Example:`** is promoted, right under the headline. Add it whenever the
   ticket is hard to understand without seeing the concrete case — the operator asked for it
   explicitly. It's one of his use cases, not a test case: *«Example: you change the palette from the
   Project screen; that used to leave 13 tests red, now nothing happens»*.
3. **The rest is the detail** and comes out as bullets: verdict, gate, what the @qa tested, cause of
   the REJECTEDs. The sync cuts at 8 bullets and 40 lines (and warns that it trimmed) — the full
   technical detail lives in the repo's ticket, not on the card.

- Bad: `**APPROVED · full gate** · api 312 (=), web 88 (=) · exact diff (+69/-0) · sha256 of the PDF fixture verified`
- Good: `Customers can now download their invoice as a PDF from the portal · Example: you open an invoice and hit «Download PDF» — before, the button didn't exist · APPROVED, full gate (api 312, web 88) · bounded diff: +69 lines and one new endpoint`

Same rule for the row's `Title`: it should be understandable without opening the ticket. File names,
flags and counts go in the following notes, not in the first one.

**Trello mirror — push on EVERY BOARD write** (if `squad.md §Paths` declares a board):

```
node ${CLAUDE_PLUGIN_ROOT}/scripts/trello-sync.mjs <BOARD.md> <board-id>
```

One-way push, idempotent and cheap (it only touches the cards that changed). It also reads each
ticket's `## Test contract` (`<tickets-path>/<slug>.md`, next to the BOARD) and mirrors it as the
card's **"Tests" checklist** — one item per `T-NN`, checked when the ticket line is `[x]` — so the
operator sees on the same card what will be tested and what is already green, without opening
the repo. Run it as soon as you save the BOARD: when registering the tickets, when launching each agent, on every verdict and at
closing. That way the operator sees the cards move from list to list live instead of all appearing at
the end. The agents do NOT touch Trello — the one dragging the cards is you, writing the BOARD. If the
sync fails, do NOT stop the run: report the error in one line and continue (the BOARD is the truth,
Trello is the mirror).

**Board page — regenerate it on EVERY BOARD write** (always, Trello or not; local and free):

```
node ${CLAUDE_PLUGIN_ROOT}/scripts/board-html.mjs <BOARD.md>
```

It writes `BOARD.html` next to the BOARD: one self-contained page for the operator with the run's
phases (the live one marked), every ticket with its state, and each ticket's tests (`T-NN`, ✓/○)
read from its `## Test contract` — same parser as the Trello sync, so both always agree. See
«Talking to the operator» below for when you open it. Same rule on failure: one line, continue.

## Talking to the operator — simple language + the board page

Operator rule 2026-11-29: the operator is not a dev and finds it hard to follow what the squad does.
**Everything you tell the HUMAN** — the review checkpoint, every verdict you relay, a block, the
closing report, a deploy report (`/squad:deploy`) — follows these rules. Lead ↔ agent traffic stays
caveman.

**Language: the operator's own (the one they write to you in), with the ASD-STE100 writing rules
applied to it.** ASD-STE100 (Simplified Technical English) is defined for English; carry its rules
into the operator's language:

- One idea per sentence. Short sentences: at most 20 words for a step, 25 for a description.
- Active voice — who does what: «QA rejected the ticket», not «the ticket was rejected».
- Simple, common verbs. One word = one meaning, and the same word for the same thing every time
  (say «ticket» → never switch to «task» for the same thing).
- Steps: one action per step, as an instruction, in order.
- No jargon, no unexplained abbreviations. No file names, hashes, flags or test ids in the main
  sentence — they go after it, or in the BOARD. A needed technical word is explained once, plainly.
- Result first, then the reason. Numbers as digits, with their unit.

Bad: «dp-14 REJECTED iter 2: T-03 red, reducer regression; fixed in 14ae8603, re-QA sonnet OK.»
Good (in Spanish): «El ticket "Escenas en un renglón" quedó aprobado en la segunda vuelta. En la
primera, la QA encontró un error: al volver atrás, una escena salía dos veces. El developer lo
arregló.»

**Open every message with one line of «where we are».** Operator rule 2026-12-11: the operator
loses the thread — a message that starts on a detail leaves them not knowing what it is about. So
the first line of every message to the human says, in this order: the goal of the run (the
`Task:` of the active run, in a few words) · the ticket by its TITLE · the step it is on and how
far the queue is. Then the news. Example (in Spanish): «Objetivo: reels que nunca salgan negros.
Ticket 2 de 4, "El reel nunca sale negro": está en QA.»

**A code is never the name of a thing.** The first time a message names a ticket, a test, a
criterion or a route, say what it is in words and put the code after it, in parentheses:
«el test que comprueba que el reel no sale negro (T-02)», not «T-02». The operator did not read
the ticket; the title is the only name they know.

**Every such report comes with the board page.** Regenerate `BOARD.html` right before checkpoint 1b,
before a block report and before the closing report; open it for the operator (`open <path>` on
macOS, or the host's preview pane) and give its path. The page is what lets them see the workflow,
the tickets and the tests at a glance; the message is the short story of what changed.

**Visual evidence — upload it to the card on EVERY verdict** (the BOARD carries text, not images):

```
node ${CLAUDE_PLUGIN_ROOT}/scripts/trello-attach.mjs <board-id> <ticket-slug> <file...>
```

The @qa's screenshots (and the @developer's) live in an ephemeral scratchpad and their path dies with
the session: if they aren't uploaded, the evidence is lost and the card keeps the claim without the
proof. Run this with the paths the agent reported, right after the verdict's `trello-sync` — on
APPROVED as well as on REJECTED (the photo of the defect is the most useful one). Idempotent: it skips
what's already attached by name, so re-running it is free. Same criterion as the sync on a failure:
one line of error and you continue.

Completed-flow evidence has an additional local retention requirement: follow
`docs/flow-review.md` before reusing or cleaning a review worktree. A failed Trello upload must
not lose the report/video the human needs to review.
**Requested WF delivery:** attach the workflow video + HTML prototype + report to the final
`Kind: flow-review` ticket's Trello card using the uploader above. Follow `docs/flow-review.md`;
the card's BOARD Notes explain the journey, outcome and logic findings. No repeated flow-video
upload on implementation tickets. A failed upload leaves the final ticket pending for closing.

## /squad:run <task>

0. **Run worktree (you run it).** The loop is **serial**: one run = one worktree = one branch
   `squad/<run-id>`, and the next one branches off the base branch already merged.

   ```
   bash ${CLAUDE_PLUGIN_ROOT}/scripts/worktree.sh new <repo> RUN-<YYYYMMDD>-<NN>
   ```

   It prints the path to stdout — **it is the working path for the whole run**. If it fails on the cap
   (there's already a live run) → STOP: either `/squad:run resume`, or close the previous one. The main
   repo may be dirty: the worktree comes off what is *committed*, so it isn't affected (the script
   warns anyway, because dirtiness can indeed block the closing merge).
   BOARD: Active run = task, `Worktree:`, `Base:`, phase `planning`.
   **Linters, once per run:** `node ${CLAUDE_PLUGIN_ROOT}/scripts/lint-gate.mjs --check <worktree>`.
   `FAIL linter missing` → STOP and give the operator the install command it prints: every commit of
   the run would be refused. `NOTE no linter` → tell the operator in one line and carry on.

0b. **Routing — decide which agents run, BEFORE launching any.** Extract the signals from the
   task, **print them**, and apply the table **in strict order: the first one that matches wins**.

   | # | Route | When | Agents |
   |---|-------|------|--------|
   | 1 | `R5_NEW_PROJECT` | the repo has no `.claude/squad.md`, or it's a new product | skill `inspect-project` → pm → **product checkpoint** → architect → **checkpoint** → developer → qa |
   | 2 | `R6_HIGH_RISK` | payments · auth/permissions · tenant isolation · migration · data deletion · secrets (**closed list**, the same one as `Risk: high`) | (pm → **product checkpoint**, if it's also ambiguous) → architect → **checkpoint** → developer → qa (**opus**) → @security |
   | 3 | `R4_PM_ARCHITECT` | ambiguous **AND** structural | pm → **product checkpoint** → architect → developer → qa |
   | 4 | `R3_ARCHITECTURE` | new module · changes a contract or the data model · external integration · new dependency · background jobs · deploy/infra | architect → developer → qa |
   | 5 | `R2_PRODUCT_CLARIFICATION` | it isn't clear WHAT should happen; there are several business readings; the developer would have to invent behavior | pm → **product checkpoint** → architect → developer → qa |
   | 5b | `R2_DESIGN` | new screen/component or visual redesign **and** the project has no `DESIGN.md` answering the look and feel | pm (+ design brief) → **product checkpoint** → architect → developer → qa |
   | 6 | `R0_TRIVIAL` | copy · typo · doc · small style · mechanical change — **and** it doesn't touch a forbidden zone | developer (you run the gate) |
   | 7 | `R1_STANDARD` | fallback: clear requirement over a pattern that already exists | architect → developer → qa |

   Print exactly this and save it in the BOARD's `Route:`:

   ```
   Signals: new_project:no · risk:no · ambiguous:no · architecture:yes · new_ui:no · trivial:no
   Route: R3_ARCHITECTURE · agents: architect → developer → qa · reason: new external integration
   ```

   - **Torn between two routes → the more expensive one.** Never R0 if it touches a forbidden zone of `squad.md`.
   - **Human override:** `--route R1` forces the route; `--full` = R4. Note it in the BOARD
     (`Route: R1_STANDARD (forced)`).
   - **`Route:` lives in the BOARD** → `resume` does not re-route.
   - **R2/R4/R5 start with @pm — two calls, with the human in between: the product checkpoint.**
     If `§PM` says "no pm" → drop to R1/R3 and say so.
     1. @pm in **discovery** mode → it writes the spec at the path from `squad.md §PM` with the
        `Intent` block, the Facts/Decisions/Assumptions buckets and `## Open decisions`
        **unanswered** — each with *why it matters* and the @pm's *recommendation* (`R2_DESIGN`, and
        `R5` when it involves UI, add the design questions — references/tone/audience/brand — to
        the same list). Ask the human with AskUserQuestion: one question per decision, max 4 per
        call (chain calls if there are more), the @pm's recommendation as the FIRST option, "why it
        matters" in the description. Concrete options, never a wall of prose.
     2. Show the human the `## Intent` block **as the @pm wrote it** (≤15 lines) and ask: "is this
        what you want to achieve?". Yes → @pm in **specification** mode: it folds the answers in
        and writes the `AC-NN Given/When/Then`. No → back to @pm discovery with the correction and
        repeat. **Only then does the @architect see the spec** — it receives the spec, never the
        raw task.

     This checkpoint is what stops the squad from building the right code for the wrong intent, or
     a generic SaaS look; skipping it because "the task seemed clear" is the failure mode it exists
     for. BOARD `Next step:` says which of the two calls is pending; `resume` also reads the spec:
     no `AC-` lines → discovery isn't closed.
0c. **Flow scope — every route.** Read `${CLAUDE_PLUGIN_ROOT}/docs/flow-review.md` when the
   change affects UI or a user flow. Apply it independently of routing, `DESIGN.md`, `--video`
   or the presence of a PM role. Hand its absolute path to the architect/developer/QA as needed.
   The architect maps every affected entry point and prepares the flow doc + clickable HTML
   alongside the tickets; on R0 you do it. Record the flow IDs/paths and HTML review in BOARD.
   Purely internal work records `Flows: n/a — <reason>` and `HTML review: n/a`.
   With an approved mockup, the flow doc carries the **screen inventory** (guide §1 «Mockup
   contract»): capture the real screen today and the mockup's same state FIRST and hand both
   picture paths to the architect — it has no browser and an inventory read from code misses
   what is on screen. Ask for the inventory explicitly, and send back a flow doc that lists what the
   mockup adds but not what today's screen must stop showing. Hand every role the project's
   **real state** (`squad.md §Flows`) so UI closes are mounted the way the operator opens the app.
   **Design critique, scoped (when `impeccable` is installed):** a task that changes a screen gets
   `/impeccable critique <the component or section it touches>` BEFORE the architect — never the
   whole app, and once per screen per run, not per ticket (it runs two subagents; a whole-app or
   per-ticket critique is the biggest avoidable token line of a UI run). Hand its priority issues
   to the architect, who turns the ones in scope into `Design:` lines / acceptance criteria. Skip
   it for a small UI fix (copy, a colour, one control), when the operator already approved a
   mockup for that screen **that went through its own critique** (next paragraph), or when
   `.impeccable/critique/` has a snapshot of the same target that the code has not changed since.
   Note `Design critique: <score> | skipped — <reason>` in BOARD.
   **Every screen mockup gets its own critique (operator rule 2026-11-28, when `impeccable` is
   installed):** for any HTML screen mockup — the @architect's or yours — YOU run
   `/impeccable critique <mockup path>` before checkpoint 1b (the architect cannot launch it).
   Fix its P0/P1 in the mockup before showing it; the score goes to the checkpoint. The mockup is this run's own code: register it in
   BOARD and in the ticket as `Mock: <path> · author: <architect|lead> · run <RUN-…> · critique:
   <score>`, and never silence the design hook on it as "only a prototype" — only a measured false
   positive is silenced (`docs/flow-review.md` «Design critique of every mockup»).
   For any code change, also read `${CLAUDE_PLUGIN_ROOT}/docs/flow-explainer.md` and include it
   in the relevant role tasks now: reuse the architect's trace, update source refs in development,
   and check them in existing QA. Its closing explanation is separate from this planning HTML
   and applies to internal code too; it adds no approval or WF requirement.
0d. **WF is opt-in, in both Claude and Codex.** Default `WF: off`. An explicit request such as
   "prueba con WF", "test with WF", or `--wf` sets `WF: requested`; record the instruction.
   Merely mentioning a workflow, changing UI, `--full`, or `--video` does not enable it.
   When off, do not add a final WF ticket or extra flow-video/product-review gate; record
   `Flow review`, `PM review`, and completed-flow `Trello evidence` as `n/a`.
   When requested, use `docs/flow-review.md` to append exactly one final review ticket for the
   requested flow set. It may review an existing flow without feature tickets. Missing browser/
   auth setup becomes an implementation ticket before it. A late request adds/reuses that same
   final ticket; resume preserves the setting and never duplicates it.
   **Check the WF environment NOW, not at step 3b.** The WF ticket runs last, with every
   dependency already `done`, so a missing browser or QA session surfaces after the whole chain
   is built — the worst possible moment, and it has cost a full day. The moment `WF: requested`
   is recorded, run the project's WF setup check (Supabase-backed apps: `sbauth <project>
   doctor`, which covers SQL access, the anon key, the Email provider, the QA user and the
   browser) and act on the result here: fix what you can, turn what only the operator can do
   into a setup ticket ordered BEFORE the implementation tickets, and checkpoint if it needs a
   decision. Never start the chain knowing the last step cannot run.
1. @architect (task or pm spec) → 1..N ordered tickets (big task = split with dependencies).
   Register them all in the BOARD as `ready`, in order. Phase `implementing`.
   **Every ticket carries a `## Test contract`** (`T-NN` name · behaviour · kind · path, plus
   `Run:` and `Blocking:`) that the architect reviewed for coverage before delivering. A ticket
   without one goes back to the @architect — it is the hand-off the developer builds from and
   the list the @qa runs by name; a contract hands the developer the cases up front instead of
   letting it rediscover them, which is where most "forgotten requirement" REJECTEDs come from.
   **R0 skips this step**: you write the micro-ticket yourself, in the same tickets path.
   With `WF: requested`, the architect (lead on R0) adds the final ticket using
   `templates/ticket.md`: `Kind: flow-review`, `Type: logic`, `QA: video`, `Flow:` and
   `Depends on:` all implementation/setup/repair tickets in this run. It explains the full
   journey, expected result, entry-point/logic checks and attachments in plain language.
   Keep it LAST, after independent tickets and chains; never give it a `Chain:` field or send
   it to @developer. It goes directly to independent @qa in step 3b, even on R0.
   **Chains (deferred QA) — the default grouping.** The architect groups tickets by area (same
   screen/module/SQL object) or real dependency into chains of 3-5, marked
   `Chain: <name> · N/M · gate: deferred|closing|full` (it lives in the ticket, so `resume`
   respects it). Intermediates get the cheap-diff QA; the closing ticket gets the full gate +
   opus ONCE over the whole range. Each ticket keeps its own tests. No `Chain:` = lone ticket,
   normal per-ticket flow. Ask the @architect for the grouping explicitly when launching it; if it
   comes back with 5 unrelated singles, send it back — measured 2026-09-16: 2083 tests × 5 full
   gates × opus per run was the biggest token line, and the operator asked for one heavy gate
   per group.
   **Order:** lone implementation tickets first, then chains, then the optional final WF ticket.
   Inside a chain, `Requires: NN` (real code dependency) forces serial developers; without it
   the developers pipeline as usual.
   **QA evidence (lives in the ticket, not in your memory — that's how `resume` respects it):**
   - Default: every ticket carries `QA: screenshots` (the normal gate's evidence).
   - With `--video`: tell the architect that every ticket touching UI carries `QA: video`.
   - The task asks for video on one specific ticket ("X with video") → the architect marks only that one.
   - `--wf` / "prueba con WF" requests one final flow-review ticket with video at step 3b.
     Link involved tickets to the flow doc; `--wf` alone does not request per-ticket video.
1b. **Review checkpoint — BEFORE touching code.** Push to Trello and show the operator the queue
   in a compact table (`# · ticket · what it does in one line · chain/gate · tests` — `tests` is
   the contract's count, e.g. `5`, plus the `AC-NN` each ticket covers when the run has a spec), plus the
   `Route:` line, the hard data the architect verified and the gate's baseline. Ask "do I start or do I
   adjust scope/order?" and **wait for their answer**. For user flows, open the clickable HTML
   and entry-point decisions in this same checkpoint, and record the approved HTML revision in
   BOARD. Under the table print the inventory line — `Mock: <rev> · added N · removed N · moved N
   · unchanged N · uncovered: <rows or none>` — so the human sees what disappears, not only what
   arrives; an uncovered row goes back to the @architect before the yes. Next to each mockup show
   its critique score with P0/P1 already fixed (step 0c); a mockup with open P0/P1 or no critique
   while `impeccable` is installed is not shown yet. This approves the
   intended behavior; when WF is requested, the human also reviews the real result at step 3b.
   Changing the scope here is free; after 9
   commits it isn't. If they ask for adjustments → go back to the @architect with them and repeat this checkpoint.
   **R0 skips the ticket-queue checkpoint**, but user-visible changes still need the HTML
   preview/approval from `docs/flow-review.md`; reuse an unchanged approved preview. In `R5`/`R6`
   and for user-flow changes it is **mandatory**: without an explicit yes, no feature code gets written.
2. For each **implementation ticket** in the queue, in order — max **3 iterations**, always
   show "Iteration X/3". Reserve the final `Kind: flow-review` ticket for step 3b; it is never
   the developer's N+1 in the pipeline below.
   **Hand each agent the worktree path** (BOARD's `Worktree:`): that's where they read, edit,
   commit and run the gate. No agent works in the main repo.
   **Hand @developer and @qa the absolute path of `${CLAUDE_PLUGIN_ROOT}/scripts/ticket-check.mjs`
   too**: the mechanical part of the review (contract tests present by name, test files outside
   the contract, forbidden zones, the `Run:` line) is a script, so the @qa's turns go to logic
   and copy. On R0, where you run the gate, run it yourself.

   **Engine: every role runs on Claude through the Agent tool**, on the model in its frontmatter
   (overrides: `Risk: high` and chain closings below, and the ladder in §Resilience). Note in the
   BOARD the model that ran each verdict (`engine: sonnet`, `engine: opus high`…) — without that
   you can't compare quality later.

   **OpenRouter for @developer and @qa — opt-in, off by default.** Only when
   `~/.claude/squad.env` (or the shell) has `OPENROUTER_ENABLED=1`; otherwise skip this block. It
   exists to compare another vendor's cost and quality on attempt 1. Within a session you can't mix
   backends per subagent, so these two run as a separate process:

   ```
   bash ${CLAUDE_PLUGIN_ROOT}/scripts/agent-or.sh --check     # ONCE per run, BEFORE the first agent
   # then, with the prompt (the SAME one you'd give the Agent tool) in a scratchpad file:
   bash ${CLAUDE_PLUGIN_ROOT}/scripts/agent-or.sh developer <prompt-file> <worktree>   # run_in_background
   bash ${CLAUDE_PLUGIN_ROOT}/scripts/agent-or.sh qa        <prompt-file> <worktree-review>
   ```

   **With it enabled, the `--check` is not optional: run it once at the start and, if it exits 78, don't
   even try** — note the reason in the BOARD and start straight on Claude. It costs a second and avoids what happened
   on 2026-08-08: two agents launched in parallel died after 2 minutes because of an account with no
   credit, with the diagnosis arriving after the run instead of before.

   Model: `openai/gpt-5.6-sol` (override: `OPENROUTER_MODEL` in `~/.claude/squad.env`). The process's stdout is
   the agent's output (the @qa's verdict included). Rules:
   - **ENGINE failure → go back to Claude (the Agent tool), same prompt, without consuming an
     iteration.** An engine failure is: exit ≠ 0 (**78 = the engine is not usable**: missing
     `OPENROUTER_API_KEY`, or the key doesn't infer, or the account has no credit for an agent
     turn), timeout, output with no new commit (developer, verify with `git log`) or with no
     `APPROVED`/`REJECTED` (qa).
   - **A REJECTED from the @qa is NOT an engine failure** — it's the normal loop: the next iteration
     follows the ladder in §Resilience, on Claude.
   - The `ANTHROPIC_*` env lives ONLY inside the script's process — never export it in your
     session (it would redirect you entirely to OpenRouter).
   - @architect, @pm and @security never use it.
   - Note it in the BOARD as `engine: or/<model>`; a run that went back to Claude, as
     `engine: fallback opus high`.

   a. BOARD: → `in_progress`. @developer (ticket path) → writes the contract's `T-NN` tests first,
      implements + runs the gate from `squad.md` + commits ONLY what belongs to the ticket, and
      ticks `[x]` in the ticket each `T-NN` that went green (push the BOARD afterwards: the
      ticks become the card's checklist). If its report carries `Assumption:`
      lines (product behavior the ticket didn't cover), copy them into the BOARD's Notes and show
      them with the verdict — the human reviews assumptions, they don't answer questionnaires mid-run.
   a2. **dev‖qa pipeline — it's the default, not an optional optimization.** The @qa doesn't need the
      run's worktree: it needs **the commit**. Freeze it and launch both agents **in the same
      message**, so they run in parallel:

      ```
      bash ${CLAUDE_PLUGIN_ROOT}/scripts/worktree.sh review <repo> <run-id> <developer-hash>
      ```

      It prints to stdout a *detached* worktree at that commit, already bootstrapped (the gate runs
      there). It's disposable: reused on every verdict, `clean` takes it away, and **it doesn't consume
      the serial cap** — the run is still one.
      - @qa → that review path **plus** the absolute path of the ticket in the run's worktree (the
        tickets are only committed at closing, so they aren't in the frozen tree).
      - @developer of ticket **N+1** → the run's worktree path, as always.

      **Serial (don't parallelize) if:** N+1 declares `Requires: N` —its code leans on the
      previous one— · the route is `R0_TRIVIAL` (there's no @qa and you run the gate: serial is
      faster) · there's no other ticket left in the queue. **Those three, and no others.** Being in
      the same `Chain:` is NOT a reason: a chain groups the heavy QA, it does not serialize devs.
      **Two tickets stepping on the same files is NOT a reason to serialize the @qa.** That
      clash is between *developers*, and the developers already go one at a time. The @qa reviews the
      *frozen* worktree of the commit: nobody touches it while it reviews. If the @architect warns that
      the tickets share files, that changes the order of the tickets — not the pipeline.
      **Only one @qa in flight.** If the developer delivers N+1 and N's verdict hasn't
      arrived yet, wait for that verdict before launching N+1's @qa — two reviews at once can't
      be reconciled in the BOARD.
   b0. **Ticket with a `Mock:` line → look before the QA.** Read the mockup picture and the
      developer's capture of the same state (one Read each). A visible difference that no
      human-approved `keep` explains → back to the developer as REJECTED (iteration +1), no QA.
      Never upload a capture to the tracker or launch the QA on a mockup ticket without having
      looked at it yourself (`docs/flow-review.md` «Picture against picture»).
   b. BOARD: → `qa`. **In `R0_TRIVIAL` there is no @qa: YOU run the gate.** After the developer's
      commit, run the command from `squad.md §Verification` over the worktree yourself. Green →
      `done`. Red → go back to the developer with the real output (counts as an iteration). That way
      nobody grades themselves and a typo doesn't pay for three agents.
      For the rest of the routes, read the ticket before launching: `Risk: high` → launch the @qa with
      model override `opus` in the call. The mode comes from the ticket's `Chain:` field:
      - **No `Chain:` or `gate: full`** → normal QA: reviews `git show HEAD` + runs the SAME
        gate + the ticket's evidence (`QA: video` → command from `squad.md §Verification`).
      - **`gate: deferred`** (chain intermediate) → cheap-diff QA: ONLY `git show HEAD` against the
        ticket's criteria + forbidden zones + honest copy. NO gate, no evidence (the
        developer already ran the gate green; the heavy one arrives with the closing).
      - **`gate: closing`** (last of the chain) → chain QA, with `opus` override: hand it the
        explicit range `<base>..HEAD` (base = commit of the FIRST ticket of the chain in the BOARD,
        with `^`; drift → git is the truth: count the M ticket commits PLUS the
        `fix(<chain>):` that sit on top, in `git log --oneline`) + the paths of ALL the tickets.
        It runs the full gate + the evidence + the criteria of the whole chain over
        `git diff <base>..HEAD`.
      **A ticket that writes or changes a Claude skill, subagent, command or plugin manifest in the
      project** (operator rule 2026-11-28): it follows the current official Claude Code docs
      (frontmatter, `model`/`effort` values, description, `SKILL.md` under 500 lines), and the
      developer and the @qa run `claude plugin validate --strict <its directory>` — not exit 0 is a
      REJECTED reason. Add `/skill-doctor` (in-session) when the change adds always-on cost.
   c. REJECTED → go back to the developer with the reasons. A test the @qa asks for (a
      regression, a missing case) or a `Missing test:` the developer reported → add it to the
      ticket's `## Test contract` as a new `T-NN`, plain sentence first, BEFORE relaunching the
      developer: it writes only what the contract lists. **Launch a NEW @developer, don't resume the
      previous one with `SendMessage`.** Resuming a finished agent reloads its entire transcript and
      costs as much as a new one — measured twice: a two-string fix cost 228k tokens (more than a
      complete developer, 115k), and an amendment over the code the agent itself had just
      written —the case where the context IS used— cost **333k, more than its original commit
      (250k)**. Hand the new one the ticket, `git show <hash>` and the @qa's reasons, which is all
      it needs.
      **Small fix → you make it, no developer** (operator rule 2026-10-06: a developer for a
      two-line fix cost 342k tokens and ~12 minutes). Only when all three hold: the fix is ~10
      lines or less · the @qa already gave the cause with file and line, so you open that file
      and nothing else · a short re-QA follows (the fix commit's diff + the gate) — you never
      approve your own fix. Commit it as `fix(<ticket>): …` by explicit path, note
      `engine: lead fix` in the BOARD, iteration +1 as usual. If any of the three is missing, or
      the fix grows while you write it, stop and launch the new developer.
      **If the developer is in flight with N+1, do NOT interrupt it:** note the REJECTED in the
      BOARD and dispatch it when it delivers. Its commit will no longer be HEAD, so the amendment goes in
      ONE new commit `fix(<ticket>): …` — the same rule that already governs the rejection of a chain
      closing.
      A failed ticket escalates the model of the next agent (opus + effort high, then fable —
      see §Resilience). On iteration ≥2 hand it ALL the reasons
      from the previous rounds (the @qa marks them `(new)`/`(recurring)`; recurring = oscillation
      → note it in the BOARD's Notes). Amendment: `git commit --amend` ONLY while its commit is still
      HEAD; with commits on top (rejection of a `gate: closing`) → ONE new commit
      `fix(<chain>): …` that attacks all the reasons together, against the iterations of the closing
      ticket — never rebase. Iteration +1. After 3 REJECTEDs → BOARD `blocked` + STOP and report
      (in a chain: which reason came from which ticket). **If the blocked one has `Chain:`** → mark
      ALL the remaining tickets of that chain as `blocked` with the note `chain broken at <NN>`
      (so `resume` doesn't go on with a closing over a rotten base), and report explicitly that the
      chain's `done · gate deferred` ones ended up WITHOUT the heavy gate.
      **`REJECTED (design):`** (the defect is in the TICKET, not in the code) → go back to the
      @architect to fix the ticket and only then to the developer. It consumes an iteration all the same.
   The @qa's verdict lists `T-NN PASS|FAIL` and its `(beyond contract)` findings: copy a one-line
      summary into the BOARD Notes (`contract 5/5 · 1 beyond`), and on a REJECTED say which side
      it came from — a `T-NN FAIL` is a forgotten-by-developer case, a `(beyond contract)` one is a
      case the architect's contract missed. That split is what tells you whether the contracts are
      working.
   d. APPROVED → skill `recording-learnings` (task gotchas + causes of the intermediate REJECTEDs;
      "learnings: 0" is valid). BOARD: → `done` + hash + Iter. Ticket with
      `gate: deferred` → `done` with the note `gate deferred → <closing-ticket>` (honest about what was
      verified). Next ticket.
3. Implementation queue empty → keep BOARD active until the closing checks finish.
   **Interactive explanation:** for code changes, follow
   `${CLAUDE_PLUGIN_ROOT}/docs/flow-explainer.md`. Reuse/update the affected flow's map: the
   architect verifies callers/consumers, developer updates final source refs, and QA checks
   accuracy during the existing code review (lead handles R0). Show Qué hace / Código y agentes;
   provide Tutor when requested for the active project's language. This is documentation, not
   another gate, approved prototype or implicit WF/video request. Prepare/update refs before
   final QA, and retain the map with the flow docs at closing.
3b. **Final WF ticket — only with `WF: requested`.** With all its dependencies `done`, move
   the final `Kind: flow-review` ticket `ready → qa`. Follow `docs/flow-review.md`: freeze the
   final commit, invoke independent @qa in **Flow close** mode with the final ticket plus all
   flow docs/implementation tickets. Run essential + requested/affected journeys with video;
   review coherence and business logic as well as test results. This includes R0.
   A product failure creates a repair ticket BEFORE the final WF ticket and goes through step 2
   (max 3 flow-fix rounds). Reopen the same final ticket and invalidate affected evidence; never
   create another WF ticket. Environment/auth/missing-evidence problems block that ticket with
   their cause. A flawed product rule goes back to the architect/human, not a weaker test.
   Preserve and show the HTML report/video; attach the video, approved HTML and report to the
   final ticket's Trello card. Record the verdict, logic findings, card link and filenames in
   that ticket and BOARD. QA approval alone leaves it in `qa` until the human's `PM review`
   and required attachment delivery are complete. Only then mark the final ticket `done`.
   While awaiting the human, keep the worktree and `Next step` pointing at PM review. Never
   interpret ticket approval, silence, or missing video as product acceptance.
   With `WF: off`, skip this step; normal per-ticket verification still applies.
3c. If any `done` ticket carries `Risk: high`, call @security over the final affected range
   after flow repairs. Reuse an audit only for unchanged code; any resulting fixes go through
   the relevant gates again, reopening the same final WF ticket when requested. Do not merge
   unresolved blocking findings.
4. **Closing — return the work to the base branch.** Only with **all tickets `done`**, required
   `Flow review: passed` and `PM review: approved` (or both explicitly `n/a`), and requested
   `Trello evidence: uploaded` for the reviewed version (or `n/a` when no board/delivery is configured,
   or an explicit human waiver):
   a. Preserve flow evidence first. Set BOARD phase `idle` (the verified queue is complete);
      `Next step: merge + clean` stays explicit until close. In the worktree, commit BOARD + tickets + flow docs/HTML by
      explicit path: `git add <BOARD.md> <tickets> <flow-artifacts>` +
      `git commit -m "chore(run): board and tickets for RUN-…"`. By explicit path, never `-A`
      (the bootstrap symlinks show up as untracked by design). Never `git add` an ignored path:
      it exits 1 and breaks the `&&` chain. BOARD.html, screenshots and videos go in only if the
      project tracks them — check each with `git check-ignore -q <path> || git add <path>`.
      Include the affected flow's explanation JSON/standalone HTML by explicit path and link it
      in BOARD Notes. Keep an inline fragment in the host's permitted durable location when
      Visualize is available; reuse the same source evidence for both renderings.
   b. `bash ${CLAUDE_PLUGIN_ROOT}/scripts/worktree.sh merge <repo> <run-id> <base>` — it's `--ff-only`. If
      it refuses (the base moved), follow its instruction: `git rebase <base>` in the worktree →
      **re-run the gate and step 3b on the new version** → merge again. Never merge without ff: it would put code into the base that
      the gate did not verify.
   c. `bash ${CLAUDE_PLUGIN_ROOT}/scripts/worktree.sh clean <repo> <run-id>` → deletes worktree and branch.
   **Any ticket `blocked` → do NOT merge.** BOARD `blocked`, the worktree stays alive for
   inspection, and report it explicitly. The serial cap prevents starting another run until it's resolved:
   that's on purpose.
5. An active worktree with `Next step: merge + clean` is still a pending close even if its
   queue is idle; no active worktree after merge + clean means close completed. Report: route used, done/blocked tickets,
   commits, iterations (**and the first-pass rate: tickets APPROVED at `Iter 1/3` over tickets
   done** — the one number the test contract is meant to move; with the REJECTED split by
   `T-NN` vs `(beyond contract)`), learnings, flow/PM verdicts, persistent report/video links, Trello delivery
   status and card links, Google OAuth
   coverage where applicable, and whether it merged or not. Written for the operator («Talking to
   the operator»), with the board page opened.
6. **Deploy is not part of closing.** Never deploy on your own. If the operator asks for it (or
   says yes when you offer it), run `/squad:deploy` (`commands/deploy.md`): update → deploy →
   secure → harden → optimize, with the project's commands from `squad.md §Deploy`.
   Show the interactive affected-flow map using Visualize when available, or link/open its
   standalone HTML. Pure status/resume queries do not regenerate an already accurate map.

## /squad:run resume

1. `bash ${CLAUDE_PLUGIN_ROOT}/scripts/worktree.sh list <repo>` → the live run. **The BOARD that counts is that
   worktree's**; the main repo's is the one from the last run already merged.
2. Read the BOARD (Active run + table) — and the `Handover:` note if there is one: its agents in
   flight, run rules, operator decisions and verdicts that arrived after the hand-off are as binding as
   the BOARD — and continue EXACTLY from there — don't repeat finished phases, and
   **respect the `Route:` already written: don't re-route**.
3. If the BOARD contradicts `git log` (a commit made but not noted, a done not marked), git is the truth:
   reconcile the BOARD first and continue.
   Also reconcile flow/HTML/PM review with the current code and artifact revisions. Missing
   fields in an older BOARD mean assess applicability and fill them, not implicit approval.
   Preserve `WF: off|requested` from BOARD unless the user explicitly updates the request.
   A late WF request follows step 0d and reuses/adds one final ticket. For an older BOARD
   without the field, only an explicit user WF request enables it; an existing `Flow:` alone
   does not. When off, fill the extra review/delivery fields as `n/a`. Reuse the recorded
   final ticket. All implementation tickets done with a pending final WF ticket, flow/PM
   review or WF attachment delivery resumes step 3b, not merge.
   If only upload is pending, reuse the retained evidence and retry delivery, not the tests.
4. No active worktree and no run in the BOARD → say so and stop.

## /squad:run status

`worktree.sh list` + BOARD summarized: route, active run, count by status, blocked ones with their reason, and
whether work was left unmerged. Do NOT modify anything.

## Resilience

- Subagent fails on model quota (fable) → retry the SAME call with `model: opus` +
  `effort: high` (in the call; do NOT edit the agent's frontmatter). First quota failure in the
  run → the REST of the run uses `opus` + `high` directly in the calls to fable agents, and note
  "fable exhausted → opus high" in the BOARD's Active run (so `resume` doesn't trip again).
  A host whose Agent call has no `effort` field → `opus` alone, and say so in the BOARD.
- **A ticket fails → escalate the model of the NEXT agent that touches it.** "Fails" = a
  REJECTED (any kind, incl. `REJECTED (design)`), a partial delivery from the developer, or an
  engine failure. Ladder (operator rule 2026-11-28; it voids the 2026-11-27 "no fable"), override
  in the Agent call, never the frontmatter: attempt 1 → the agent's own model and effort; 1st
  failure → the next agent runs with `model: opus` + `effort: high`; fails again → the following
  agent runs with `model: fable`. A ticket that looks hard from the start may be launched on
  `opus` + `high` or on `fable` at once — write why in the BOARD. Never kill an agent in flight to
  relaunch it on a better model: escalate the next one. Note model and effort in the BOARD Notes
  (`engine: … opus high` / `… fable`). The quota rule above still applies: fable exhausted → stay
  on `opus` + `high`. This overrides "cheap QA on sonnet": cheap models are for tickets that are
  going well.
  **Second failure at the same gate → attack the premise first.** Two fixes that died the same
  way usually share an assumption. Tell the next agent to state that assumption in one sentence
  and drop it BEFORE proposing a third fix; a third patch on the same premise is not an attempt.
- **The lead's context is the run's biggest cost — read only what a decision needs.** The whole
  context is re-read on every turn, and the largest thing that enters it is the lead's own file
  reads (measured over 17 runs, 2026-11-27 → 12-09: 315k tokens per turn on average; product code
  first, then tickets, BOARD and `squad.md`).
  - Product code: read it for an R0 change, for a small fix you make yourself (step 2c) or to
    settle a claim two agents disagree on. To
    understand an area, ask the @architect (or an Explore agent) and keep its conclusion, not the files.
  - Tickets: build checkpoint 1b from the queue table the @architect returns. Open a ticket to
    change it, or when a verdict points at one of its lines.
  - BOARD: you wrote it. Re-read the `Active run` block and this run's rows, not the file.
  - `squad.md` and the project's docs: by section (Grep `^#`, Read with offset/limit), as the agents do.
- **Lead context ≥ ~250k tokens, or ≥ ~40% of the window if that comes first → hand the run to a
  new session; don't keep going here** (operator rule 2026-10-22; the absolute number added
  2026-12-11: on a 1M window 40% is 400k, and a session starts at ~120k before any work). A long
  run (many tickets, dozens of verdicts) fills the lead's context and it starts
  forgetting rules and decisions. Subagents don't count (they have their own context): it's for the
  lead. Check it at every verdict. Crossed → stop launching and:
  1. BOARD up to date: Active run, the exact `Next step:`, and every agent in flight with its
     ticket, commit/review SHA and what it was given.
  2. Handover note — in the host's shared notes folder for the session if it offers one, else in the
     run's worktree, uncommitted — and its absolute path in BOARD `Handover:`. It has: status per
     ticket; agents IN FLIGHT with «don't relaunch without looking at `git log`/`git status` of the
     run first»; the run's live rules; operator decisions; pending decisions; closing steps. It's a
     handover, not a summary: the next lead must be able to continue with BOARD + note alone.
  3. Pass the run to a new session: in Claude Desktop `hand_off_to_session` (brief = «`/squad:run
     resume`, read BOARD + note at <path>»); without it, tell the operator to open one with
     `/squad:run resume`.
  4. The old session only appends the verdicts that still arrive to the note (section «verdicts in
     flight»): no new launches, no BOARD edits — the BOARD belongs to the new lead now.
- No task after the command and no active run in the BOARD: ask me for the task in one line.
- The run's worktree **is not deleted on a failure**: it's the one that makes `resume` possible. It's only
  cleaned after a successful merge, or by hand with `worktree.sh clean … --force`.

## Routing reference cases (check them when you touch the table)

| Task | Expected route |
|------|----------------|
| "Change the Submit button text to Get my estimate" | `R0_TRIVIAL` |
| "Add a reminder 24h before the visit" *(the project already has scheduler and email)* | `R1_STANDARD` |
| "Add a reminder 24h before the visit" *(there's no scheduler: it has to be created)* | `R3_ARCHITECTURE` |
| "I want the client to be able to approve the estimate" *(sign? confirm? pay?)* | `R4_PM_ARCHITECT` |
| "Improve the onboarding, we're losing people" *(what to change isn't defined)* | `R2_PRODUCT_CLARIFICATION` |
| "Migrate the pricing table and delete the old columns" | `R6_HIGH_RISK` |
| "Kick off the advertising platform" *(repo with no `squad.md`)* | `R5_NEW_PROJECT` |

If a real task falls into the wrong route, **the table** gets adjusted, not the case's outcome.
