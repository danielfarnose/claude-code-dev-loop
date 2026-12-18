// node --test scripts/ticket-check.test.mjs   (native runner, no deps)
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseContract, forbiddenZones, inZone, check } from "./ticket-check.mjs";
import { limits, functions, sizeFindings } from "./code-size.mjs";

const ticket = `# [Reel] x
## Test contract
- Verify: AC-01 test T-01
- [x] T-01 Each photo lands in its scene · \`photos_in_place\` — \`buildSpec\` with 3 photos · unit · \`producer/fotos.test.mjs\` · AC-01
- [ ] T-02 (rewrites \`old_case\` — it only counted extras) The post waits · mismo nombre — table · unit · \`producer/fotos.test.mjs:40-60\`
- [x] T-03 (replaces TestOld) Reading does not grow · \`TestReading\` — reads the table · unit · jobsd/prompt_test.go · AC-02, AC-03
- Remove: none
- Run: \`cd producer && npm test -- fotos.test.mjs\`
- Blocking: any T-NN red

## Technical notes
- Files: \`producer/produce.mjs:1898\`, \`jobsd/prompt.go\`
`;
const squad = "## Zonas prohibidas (bloqueante para el @qa)\n`marketing/` · `brands/` · agentes (`.claude/agents/*.md`). Regla `dura` aparte.\n\n## §Skills\n`other/`\n";
const world = { exists: (p) => p !== "gone.test.mjs", has: (_p, n) => n !== "absent" };
const run = (changed, over = {}) => check({ ticketMd: ticket, squadMd: squad, changed, ...world, ...over });

test("the contract yields name, path and Run, tolerating the shapes real tickets use", () => {
  const { tests, run } = parseContract(ticket);
  assert.deepEqual(tests.map((t) => [t.id, t.checked, t.name, t.path]), [
    ["T-01", true, "photos_in_place", "producer/fotos.test.mjs"],
    ["T-02", false, "old_case", "producer/fotos.test.mjs"], // «mismo nombre» → the rewritten test, line range dropped
    ["T-03", true, "TestReading", "jobsd/prompt_test.go"],
  ]);
  assert.equal(run, "cd producer && npm test -- fotos.test.mjs");
});

test("forbidden zones are the path-like tokens of that section only", () => {
  assert.deepEqual(forbiddenZones(squad), ["marketing/", "brands/", ".claude/agents/*.md"]);
  assert.ok(inZone("brands/midas/x.md", "brands/"));
  assert.ok(!inZone("brandsx/a", "brands/"));
  assert.ok(inZone(".claude/agents/creator.md", ".claude/agents/*.md"));
  assert.ok(!inZone(".claude/agents/sub/creator.md", ".claude/agents/*.md"));
});

test("a clean commit has no FAIL and reports the count", () => {
  const r = run([{ status: "M", file: "producer/produce.mjs" }, { status: "M", file: "producer/fotos.test.mjs" }], { added: 2, removed: 1 });
  assert.equal(r.failed, false);
  assert.ok(r.out.includes("Tests: +2 −1"));
  assert.ok(r.out.some((l) => /^ok {3}T-02.*not ticked/.test(l)));
});

test("a missing test, a test outside the contract and an unnamed forbidden file each fail", () => {
  const missing = run([], { has: () => false });
  assert.ok(missing.out.some((l) => /^FAIL T-01: missing — `photos_in_place`/.test(l)));
  const r = run([
    { status: "A", file: "producer/extra.test.mjs" },
    { status: "D", file: "producer/dead.test.mjs" },
    { status: "M", file: "brands/midas/brand.md" },
    { status: "M", file: "jobsd/main.go" },
  ]);
  assert.equal(r.failed, true);
  assert.ok(r.out.includes("FAIL outside contract: producer/extra.test.mjs is a test file no T-NN lists"));
  assert.ok(r.out.some((l) => /^NOTE test file deleted: producer\/dead\.test\.mjs/.test(l)));
  assert.ok(r.out.some((l) => /^FAIL forbidden zone: brands\/midas\/brand\.md/.test(l)));
  assert.ok(r.out.includes("NOTE not named in the ticket: jobsd/main.go"));
});

test("a T-NN without a path turns an unlisted test file into a note", () => {
  const loose = ticket.replace("- Remove: none", "- [ ] T-09 Something else · unit\n- Remove: none");
  const r = check({ ticketMd: loose, squadMd: squad, changed: [{ status: "A", file: "producer/extra.test.mjs" }], ...world });
  assert.equal(r.failed, false);
  assert.ok(r.out.some((l) => /^NOTE T-09: no test path/.test(l)));
  assert.ok(r.out.some((l) => /^NOTE test file no T-NN lists: producer\/extra\.test\.mjs/.test(l)));
});

test("a forbidden file the ticket names is a note, and a ticket without T-NN fails", () => {
  const named = check({ ticketMd: `${ticket}- Files: \`brands/midas/brand.md\`\n`, squadMd: squad, changed: [{ status: "M", file: "brands/midas/brand.md" }], ...world });
  assert.equal(named.failed, false);
  assert.ok(named.out.includes("NOTE forbidden zone named by the ticket: brands/midas/brand.md"));
  const sibling = check({ ticketMd: `${ticket}- Files: \`brands/midas/brand.md\`\n`, squadMd: squad, changed: [{ status: "M", file: "brands/midas/README.md" }], ...world });
  assert.equal(sibling.failed, false);
  assert.ok(sibling.out.some((l) => /^NOTE forbidden zone the ticket works in: brands\/midas\/README\.md/.test(l)));
  assert.equal(check({ ticketMd: "# x\n", changed: [], ...world }).failed, true);
});

const body = (n) => Array.from({ length: n }, (_, i) => `  x += ${i}; // } not a brace`).join("\n");
const src = `export function small({ a,\n  b }) {\n  return "{" + a + b;\n}\n\nexport async function big(x) {\n${body(120)}\n  return x;\n}\n\nfunc (s *Srv) Handle(w http.ResponseWriter) {\n${body(3)}\n}\n\nexport const arrow = async (q) => {\n${body(2)}\n};\n`;

test("functions are found by name with their real span, braces in strings and comments ignored", () => {
  const f = Object.fromEntries(functions(src).map((x) => [x.name, x.end - x.start + 1]));
  assert.deepEqual(f, { small: 4, big: 123, Handle: 5, arrow: 4 });
});

test("complexity counts branch points, not optional chaining, nullish or typed optionals", () => {
  const cx = (code) => functions(`function f(a?: string) {\n${code}\n}\n`)[0].cx;
  assert.equal(cx("  return a?.b ?? 1;"), 1);
  assert.equal(cx("  if (a && b || c) { for (const x of y) { z = x ? 1 : 2; } }\n  // if (never) && ||\n  return \"if && ? :\";"), 6);
  assert.equal(cx("  switch (a) { case 1: break; case 2: break; default: }\n  try { g(); } catch (e) { while (h()) {} }"), 5);
  const branchy = `function tangled(a) {\n${Array.from({ length: 20 }, (_, i) => `  if (a === ${i}) return ${i};`).join("\n")}\n}\n`;
  const all = Array.from({ length: 22 }, (_, i) => i + 1);
  assert.match(sizeFindings({ file: "src/c.ts", status: "A", text: branchy, addedLines: all })[0], /^FAIL function too complex: tangled at src\/c\.ts:1 has cyclomatic complexity 21 \(limit 10\)/);
  assert.match(sizeFindings({ file: "src/c.ts", status: "M", text: branchy, addedLines: [3] })[0], /^NOTE complex function touched: tangled/); // old tangle, small edit
});

test("limits default to 500 and 100 and the project contract can change them", () => {
  assert.deepEqual(limits(""), { file: 500, fn: 100, cx: 10 });
  assert.deepEqual(limits("## Quality bar\n- Max file lines: 300 · Max function lines: `60` · Max complexity: 8\n"), { file: 300, fn: 60, cx: 8 });
});

test("new code is held to the limits; code that was already long takes small edits", () => {
  const long = `${body(600)}\n`;
  assert.match(sizeFindings({ file: "src/a.ts", status: "A", text: long })[0], /^FAIL file too long: src\/a\.ts is new with 600 lines/);
  assert.match(sizeFindings({ file: "src/a.ts", status: "M", text: long, added: 80, removed: 5 })[0], /^FAIL file too long:.*grows it by 75/);
  assert.match(sizeFindings({ file: "src/a.ts", status: "M", text: long, added: 30, removed: 5 })[0], /^NOTE old long file:.*adds 25, a small edit/); // legacy takes small edits
  assert.deepEqual(sizeFindings({ file: "src/a.ts", status: "M", text: long, added: 5, removed: 30 }), []); // shrinking an old one is fine
  const wrote = sizeFindings({ file: "src/b.ts", status: "M", text: src, addedLines: Array.from({ length: 100 }, (_, i) => i + 7) });
  assert.match(wrote[0], /^FAIL function too long: big at src\/b\.ts:6 is 123 lines \(limit 100\) and this commit wrote 100/);
  const touched = sizeFindings({ file: "src/b.ts", status: "M", text: src, addedLines: [10, 11] });
  assert.match(touched[0], /^NOTE long function touched: big/); // three lines inside an old one do not fail
});

test("generated code is exempt, a long test file is a note, and a size FAIL fails the check", () => {
  const long = `${body(600)}\n`;
  assert.deepEqual(sizeFindings({ file: "web/components/ui/table.tsx", status: "A", text: long }), []);
  assert.deepEqual(sizeFindings({ file: "docs/a.md", status: "A", text: long }), []);
  const t = sizeFindings({ file: "src/a.test.ts", status: "A", text: long });
  assert.match(t[0], /^NOTE file too long/);
  assert.equal(run([], { sizes: sizeFindings({ file: "src/a.ts", status: "A", text: long }) }).failed, true);
});

test("methods and arrows with long parameter lists are measured too", () => {
  const src = `class A {\n  private async save(a: string): Promise<void> {\n${body(120)}\n  }\n  get(): number {\n    if (x) {\n    }\n    return 1;\n  }\n}\nexport const View = ({\n  a,\n}: Props) => {\n${body(110)}\n};\nconst sum = (\n  a + b\n);\n`;
  assert.deepEqual(functions(src).map((f) => [f.name, f.end - f.start + 1]), [["save", 122], ["get", 5], ["View", 114]]);
});

test("a function this commit pushes over the limit fails; one already over does not", () => {
  const fn = (n) => `function f() {\n${body(n)}\n}\n`;
  const edit = (from, to) => sizeFindings({ file: "a.ts", status: "M", text: fn(to), before: fn(from), addedLines: Array.from({ length: to - from }, (_, i) => i + 5) })[0];
  assert.match(edit(90, 110), /^FAIL function too long: f at a\.ts:1 grew to 112 lines/);
  assert.match(edit(110, 115), /^NOTE long function touched/);
});
