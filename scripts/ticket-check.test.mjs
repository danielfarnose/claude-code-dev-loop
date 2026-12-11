// node --test scripts/ticket-check.test.mjs   (native runner, no deps)
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseContract, forbiddenZones, inZone, check } from "./ticket-check.mjs";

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
