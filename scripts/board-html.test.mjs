// node --test scripts/board-html.test.mjs   (native runner, no deps)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { parseRun, inRun, currentStep, render } from "./board-html.mjs";

const examples = resolve(dirname(fileURLToPath(import.meta.url)), "../examples");
const board = (rows, run = "- Task: x\n- Phase: implementing\n- Next step: dev on dp-01") =>
  `# Board — demo\n\n## Active run\n${run}\n\n## Active run (archivo RUN-1 — cerrado)\n- Task: old one mentions zz-09\n\n## Tickets\n| Ticket | Title | Theme | Prio | Status | Iter | Commit | Notes |\n|---|---|---|---|---|---|---|---|\n${rows}\n`;

test("only the live Active run is read; archived runs are skipped", () => {
  const r = parseRun(board(""));
  assert.equal(r.phase, "implementing");
  assert.doesNotMatch(r.text, /zz-09/);
});

test("a ticket belongs to the run when the run names its short id, not a longer one", () => {
  assert.ok(inRun("dp-01-rehacer", "cadena dp-01→dp-14"));
  assert.ok(inRun("dp-14-escenas", "cadena dp-01→dp-14"));
  assert.ok(!inRun("dp-1-x", "solo dp-10 y dp-11"));
  assert.ok(!inRun("dp-01-x", "solo dp-010"));
  assert.ok(inRun("01-hooks-presets", "ticket 01-hooks-presets en curso")); // no short id → full slug
});

test("the live step comes from the ticket states", () => {
  const run = (phase, next = "") => ({ phase, next });
  const t = (...s) => s.map((status) => ({ status }));
  assert.equal(currentStep(run("planning"), []), "plan");
  assert.equal(currentStep(run("planning"), t("ready")), "ok");
  assert.equal(currentStep(run("implementing"), t("done", "in_progress")), "build");
  assert.equal(currentStep(run("implementing"), t("done", "qa")), "check");
  assert.equal(currentStep(run("idle", "merge + clean"), t("done")), "close");
  assert.equal(currentStep(run("idle", "cerrado; beta sin desplegar"), t("done")), "deploy");
});

test("the page escapes ticket text and filters to the run", () => {
  const html = render(
    board("| dp-01-a | <img src=x onerror=alert(1)> | bug | P1 | qa | 1/3 | — | Headline here · Example: you tap it |\n| zz-09-b | Other | bug | P2 | done | 1/3 | — | Other |"),
    "/nonexistent"
  );
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /&lt;img src=x/);
  assert.match(html, /<b>Ejemplo:<\/b> you tap it/);
  assert.match(html, /Esta corrida \(1\)/);
  assert.match(html, /Todos \(2\)/);
  assert.match(html, /data-step="check" class="now"/);
  // the inline script must at least parse
  new Function(html.match(/<script>([\s\S]*)<\/script>/)[1]);
});

test("the example BOARD renders each ticket's test contract with its state", () => {
  const html = render(readFileSync(resolve(examples, "BOARD.md"), "utf8"), examples);
  assert.match(html, /class="pass"><span aria-hidden="true">✓<\/span> T-01/);
  assert.match(html, /tests<\/span>/);
});
