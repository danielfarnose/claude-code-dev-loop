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

// Size limits — not a style preference: a 1,000-line file is re-read whole by every later agent
// and a 300-line function cannot be tested on its own. They bind what a commit WRITES, never
// what was already there: old code is not refactored to meet them unless the ticket asks, so an
// old long file may take small edits (up to GROW net lines) and an old long function may be
// touched. Generated and vendored code is exempt; a test file over the limit is a NOTE (the
// contract decides where a test lives).
const GROW = 30; // ponytail: one constant; make it a squad.md line if a project needs another
const CODE_FILE = /\.(?:[cm]?[jt]sx?|go|py)$/;
const GENERATED = /(^|\/)(node_modules|vendor|dist|build|generated|components\/ui)\/|\.(gen|min|d)\.[a-z]+$|\.pb\.go$/;
const FUNC_START = /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([\w$]+)|^func\s+(?:\([^)]*\)\s*)?(\w+)\s*[(\[]|^\s*(?:export\s+)?const\s+([\w$]+)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[\w$]+)\s*(?::[^=]+)?=>\s*\{\s*$/;

export function limits(squadMd = "") {
  const n = (re, d) => Number(re.exec(squadMd)?.[1] ?? d);
  return { file: n(/Max file lines:\s*`?(\d+)/i, 500), fn: n(/Max function lines:\s*`?(\d+)/i, 100), cx: n(/Max complexity:\s*`?(\d+)/i, 10) };
}

// Functions of a JS/TS/Go source: from the declaration to the brace that closes its body,
// counting braces on lines stripped of strings and line comments. ponytail: brace count, not a
// parser — a multi-line template literal with unbalanced braces miscounts; use the project's
// lint (eslint max-lines-per-function, golangci-lint funlen) where that matters.
export function functions(text) {
  const lines = text.split("\n");
  const bare = (l) => l.replace(/(["'`])(?:\\.|(?!\1).)*\1/g, "").replace(/\/\/.*$/, "");
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const m = FUNC_START.exec(lines[i]);
    if (!m) continue;
    let depth = 0, open = false, j = i;
    for (; j < lines.length; j++) {
      for (const ch of bare(lines[j])) {
        if (ch === "{") { depth++; open = true; } else if (ch === "}") depth--;
      }
      if ((open && depth <= 0) || (!open && j - i > 15)) break; // 15 lines with no body: a signature only
    }
    if (!open || j >= lines.length) continue;
    // Cyclomatic complexity: 1 + one per branch point (if/loop/case/catch, && and ||, ternary).
    const code = lines.slice(i, j + 1).map(bare).join("\n");
    const cx = 1 + (code.match(/\b(?:if|for|while|case|catch)\b|&&|\|\||(?<!\?)\?(?![.?:])/g) ?? []).length;
    out.push({ name: m[1] ?? m[2] ?? m[3], start: i + 1, end: j + 1, cx });
  }
  return out;
}

// One changed file → its size findings. addedLines: line numbers this commit added (new side).
export function sizeFindings({ file, status, text, addedLines = [], added = 0, removed = 0 }, lim = limits()) {
  if (status === "D" || !CODE_FILE.test(file) || GENERATED.test(file)) return [];
  const tag = TEST_FILE.test(file) ? "NOTE" : "FAIL";
  const n = text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
  const out = [];
  if (n > lim.file && status === "A") out.push(`${tag} file too long: ${file} is new with ${n} lines (limit ${lim.file}) — split it by responsibility`);
  else if (n > lim.file && added - removed > GROW) out.push(`${tag} file too long: ${file} has ${n} lines (limit ${lim.file}) and this commit grows it by ${added - removed} — a new block of logic goes in its own file, imported from this one; do not refactor the old code for it`);
  else if (n > lim.file && added > removed) out.push(`NOTE old long file: ${file} has ${n} lines (limit ${lim.file}); this commit adds ${added - removed}, a small edit`);
  for (const f of functions(text)) {
    const len = f.end - f.start + 1;
    const mine = addedLines.filter((l) => l >= f.start && l <= f.end).length;
    if (!mine) continue;
    const wrote = mine * 2 >= len; // most of it is this commit's: new or rewritten
    if (len > lim.fn && wrote) out.push(`${tag} function too long: ${f.name} at ${file}:${f.start} is ${len} lines (limit ${lim.fn}) and this commit wrote ${mine} of them — split it into named functions`);
    else if (len > lim.fn) out.push(`NOTE long function touched: ${f.name} at ${file}:${f.start} is ${len} lines (limit ${lim.fn}); this commit added ${mine}`);
    if (f.cx > lim.cx && wrote) out.push(`${tag} function too complex: ${f.name} at ${file}:${f.start} has cyclomatic complexity ${f.cx} (limit ${lim.cx}) — move branches into named functions or a lookup table`);
    else if (f.cx > lim.cx) out.push(`NOTE complex function touched: ${f.name} at ${file}:${f.start} has cyclomatic complexity ${f.cx} (limit ${lim.cx}); this commit added ${mine} lines`);
  }
  return out;
}

// changed: [{status:'A'|'M'|'D'|…, file}] · added/removed: test declarations counted in the diff.
// sizes: lines from sizeFindings, already computed by the caller.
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
  const tip = range.split("..").pop() || "HEAD";
  const stat = new Map(git("diff", "--numstat", "--no-renames", range).trim().split("\n").filter(Boolean)
    .map((l) => l.split("\t")).map(([a, d, f]) => [f, { added: Number(a) || 0, removed: Number(d) || 0 }]));
  const sizes = changed.filter((c) => c.status !== "D" && CODE_FILE.test(c.file)).flatMap((c) => {
    const addedLines = [];
    for (const m of git("diff", "-U0", "--no-renames", range, "--", c.file).matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm)) {
      for (let k = 0; k < Number(m[2] ?? 1); k++) addedLines.push(Number(m[1]) + k);
    }
    return sizeFindings({ ...c, ...stat.get(c.file), text: git("show", `${tip}:${c.file}`), addedLines }, limits(squadMd));
  });
  sizes.push(...lintFindings(wt, range.split("..")[0]));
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
