#!/usr/bin/env node
// Mechanical checks of a ticket's commit, so the @qa spends its turns on logic and copy instead
// of counting by eye. It answers only what a program can answer:
//   - does every T-NN of the `## Test contract` exist, by name, at the contract's path?
//   - did the commit touch a test file the contract does not list? (`Tests: +N −M`)
//   - did it touch a forbidden zone of `.claude/squad.md`, or a file the ticket never names?
//   - did it WRITE a file or a function over the size limit? (500 / 100 lines unless
//     `.claude/squad.md` says `Max file lines: N` / `Max function lines: N`), or a function
//     with cyclomatic complexity over 10 (`Max complexity: N`)? Code that was
//     already long is left alone: only new files, new functions and real growth count.
//   - does a new file or import break the hexagonal layers the project declares (layers.mjs)?
//   - does the linter find errors in the lines it wrote (lint-gate.mjs), or did it change the
//     linter's config without the ticket naming that file?
//   - with --run: is the contract's `Run:` line green?
// It judges nothing else. A FAIL here is a blocking reason on its own; a NOTE is for the reviewer.
//
// Usage: node ticket-check.mjs <worktree> <ticket.md> [<git range>] [--run]
//   range defaults to HEAD~1..HEAD (the developer's commit); a chain close passes <base>..HEAD.
// Exit: 0 no FAIL · 1 at least one FAIL · 64 usage.
import { readFileSync, existsSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { LINT_CONFIG, lintFindings } from "./lint-gate.mjs";

const TEST_FILE = /(\.test\.|\.spec\.|_test\.go$|(^|\/)__tests__\/|(^|\/)tests?\/)/;
const TEST_DECL = /^\s*(?:(?:it|test)(?:\.each\b[^(]*)?\s*\(|func Test\w*\s*\(|def test_\w+\s*\()/;
const ticks = (s) => [...s.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
const section = (md, re) => md.split(re)[1]?.split(/^## /m)[0] ?? "";

// One entry per `- [ ] T-NN …` line: its test name and test path, as far as the line gives them.
// Real tickets vary («mismo nombre», `(rewrites `old`)`, a path with a line number), so anything
// the line does not state comes back null and is reported as a NOTE, never guessed.
export function parseContract(md) {
  const body = section(md, /^## Test contract\s*$/m);
  const tests = [...body.matchAll(/^- \[([ xX])\] (T-\d+)\b(.*)$/gm)].map((m) => {
    const [head, ...rest] = m[3].split(" · ");
    const after = rest.join(" · ");
    // The path is its own ` · ` field, with or without backticks; else any backticked test path.
    const clean = (p) => p.trim().replace(/^`|`$/g, "").replace(/:\d+(-\d+)?$/, "");
    const paths = [...ticks(after), ...rest].map(clean).filter((p) => !/\s/.test(p) && TEST_FILE.test(p));
    const names = ticks(after.split(" — ")[0]).filter((n) => !TEST_FILE.test(n));
    const old = /\((?:rewrites|replaces|extends)\s+`?([\w.$-]+)/.exec(head)?.[1];
    return { id: m[2], checked: m[1] !== " ", name: names[0] ?? (/mismo nombre|same name/i.test(after) ? old : null) ?? null, path: paths.at(-1) ?? null };
  });
  const run = /^- Run:\s*`([^`]+)`/m.exec(body)?.[1] ?? null;
  return { tests, run };
}

// Backticked path-like tokens of the «Forbidden zones» section (any language heading that
// carries «Forbidden zones» or «Zonas prohibidas»). `dir/` matches by prefix, `*` is a glob.
export function forbiddenZones(squadMd) {
  const body = section(squadMd, /^## .*(?:Forbidden zones|Zonas prohibidas).*$/im);
  return ticks(body).filter((t) => !/\s/.test(t) && /[/*]/.test(t));
}

export function inZone(file, zone) {
  if (zone.includes("*")) {
    const re = zone.split("*").map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*");
    return new RegExp(`^${re}$`).test(file);
  }
  return file === zone || file.startsWith(zone.endsWith("/") ? zone : `${zone}/`);
}

// changed: [{status:'A'|'M'|'D'|…, file}] · added/removed: test declarations counted in the diff.
// sizes: lines from lintFindings, already computed by the caller.
export function check({ ticketMd, squadMd = "", changed, added = 0, removed = 0, sizes = [], exists, has }) {
  const { tests, run } = parseContract(ticketMd);
  const out = [];
  if (!tests.length) out.push("FAIL contract: the ticket has no T-NN lines under `## Test contract`");
  for (const t of tests) {
    if (!t.path) out.push(`NOTE ${t.id}: no test path on its line — check it by hand`);
    else if (!exists(t.path)) out.push(`FAIL ${t.id}: missing — ${t.path} does not exist`);
    else if (!t.name) out.push(`NOTE ${t.id}: no test name on its line — ${t.path} exists`);
    else if (!has(t.path, t.name)) out.push(`FAIL ${t.id}: missing — \`${t.name}\` is not in ${t.path}`);
    else out.push(`ok   ${t.id}: \`${t.name}\` in ${t.path}${t.checked ? "" : " (not ticked)"}`);
  }
  const listed = new Set(tests.map((t) => t.path).filter(Boolean));
  // A T-NN without a path could live in any file: then an unlisted test file is only a note.
  const sure = tests.length > 0 && tests.every((t) => t.path);
  for (const { status, file } of changed.filter((c) => TEST_FILE.test(c.file))) {
    if (listed.has(file)) continue;
    if (status === "D") out.push(`NOTE test file deleted: ${file} — must be under the ticket's Remove:`);
    else if (sure) out.push(`FAIL outside contract: ${file} is a test file no T-NN lists`);
    else out.push(`NOTE test file no T-NN lists: ${file} — some T-NN has no path, check by hand`);
  }
  out.push(`Tests: +${added} −${removed}`);
  const zones = forbiddenZones(squadMd);
  for (const { file } of changed) {
    const named = ticketMd.includes(file);
    const zone = zones.find((z) => inZone(file, z));
    if (LINT_CONFIG.test(file) && !named) out.push(`FAIL linter config changed: ${file} and the ticket does not name it`);
    // The ticket may open a zone on purpose: a sibling file in a zone it already names is a note.
    if (zone && !named && ticketMd.includes(zone.split("*")[0])) out.push(`NOTE forbidden zone the ticket works in: ${file} (${zone}) — not named itself`);
    else if (zone && !named) out.push(`FAIL forbidden zone: ${file} (${zone}) and the ticket does not name it`);
    else if (zone) out.push(`NOTE forbidden zone named by the ticket: ${file}`);
    else if (!named && !ticketMd.includes(file.split("/").pop())) out.push(`NOTE not named in the ticket: ${file}`);
  }
  out.push(...sizes);
  return { out, run, failed: out.some((l) => l.startsWith("FAIL")) };
}

function main(argv) {
  const args = argv.filter((a) => a !== "--run");
  const [wt, ticket, range = "HEAD~1..HEAD"] = args;
  if (!wt || !ticket) {
    console.error("usage: ticket-check.mjs <worktree> <ticket.md> [<git range>] [--run]");
    process.exit(64);
  }
  const git = (...a) => execFileSync("git", ["-C", wt, ...a], { encoding: "utf8", maxBuffer: 64 << 20 });
  const changed = git("diff", "--name-status", "--no-renames", range).trim().split("\n").filter(Boolean)
    .map((l) => ({ status: l[0], file: l.slice(1).trim() }));
  let added = 0, removed = 0;
  const testFiles = changed.map((c) => c.file).filter((f) => TEST_FILE.test(f));
  if (testFiles.length) {
    for (const l of git("diff", "-U0", "--no-renames", range, "--", ...testFiles).split("\n")) {
      if (/^[+-]{3} /.test(l)) continue;
      if (l[0] === "+" && TEST_DECL.test(l.slice(1))) added++;
      if (l[0] === "-" && TEST_DECL.test(l.slice(1))) removed++;
    }
  }
  const read = (p) => readFileSync(p, "utf8");
  const squad = resolve(wt, ".claude/squad.md");
  const squadMd = existsSync(squad) ? read(squad) : "";
  const sizes = lintFindings(wt, range.split("..")[0]); // size, layers and linter
  const r = check({
    ticketMd: read(ticket), squadMd, changed, added, removed, sizes,
    exists: (p) => existsSync(resolve(wt, p)), has: (p, name) => read(resolve(wt, p)).includes(name),
  });
  console.log(r.out.join("\n"));
  let failed = r.failed;
  if (argv.includes("--run")) {
    if (!r.run) console.log("NOTE Run: the contract has no `Run:` command in backticks");
    else {
      // The contract's own command, written by the @architect and run by the @qa anyway.
      const p = spawnSync(r.run, { cwd: wt, shell: true, encoding: "utf8", maxBuffer: 64 << 20 });
      const tail = `${p.stdout ?? ""}${p.stderr ?? ""}`.trim().split("\n").slice(-15).join("\n");
      console.log(`${p.status === 0 ? "ok  " : "FAIL"} Run: exit ${p.status} — ${r.run}\n${tail}`);
      failed ||= p.status !== 0;
    }
  }
  process.exit(failed ? 1 : 0);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
