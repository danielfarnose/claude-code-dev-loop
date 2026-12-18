#!/usr/bin/env node
// Lint gate for the code a commit WRITES: golangci-lint for Go, the project's own Biome or ESLint
// for TypeScript/JavaScript. It finds out which one applies from the changed files, so a repo with
// both gets both. Errors on lines that were already there do not count (same rule as the size
// limits in ticket-check.mjs): old code is not cleaned up unless the ticket asks.
//
// With the linter go the size limits (code-size.mjs) and, where the project declares them, the
// hexagonal layers (layers.mjs).
//
// Two doors, same check:
//   - hooks/hooks.json (Claude Code and Codex) runs `--hook` before every shell command and refuses
//     a `git commit` on a squad/* branch. Other branches and other repos are never touched.
//   - ticket-check.mjs runs it again over the commit, so the @qa rejects what the hook did not see.
//
// Usage: lint-gate.mjs <worktree> [<base>]   lint what changed since base (default HEAD)
//        lint-gate.mjs --check <repo>        are the linters this repo needs installed?
//        lint-gate.mjs --hook                PreToolUse JSON on stdin
// Exit: 0 clean · 1 at least one FAIL · 2 commit refused (--hook) · 64 usage.
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { dirname, join, relative, resolve } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { limits, sizeFindings } from "./code-size.mjs";
import { architecture, layerFindings } from "./layers.mjs";

const JS = /\.[cm]?[jt]sx?$/;
const SKIP = /(^|\/)(node_modules|vendor|testdata|dist|build|\.next)\/|\.d\.ts$/;
const BIOME = ["biome.json", "biome.jsonc"];
const ESLINT = [..."js mjs cjs ts mts cts".split(" ").map((e) => `eslint.config.${e}`),
  ".eslintrc", ...["js", "cjs", "json", "yml", "yaml"].map((e) => `.eslintrc.${e}`)];
export const LINT_CONFIG = /(^|\/)(biome\.jsonc?|eslint\.config\.\w+|\.eslintrc(\.\w+)?|\.eslintignore|\.golangci\.\w+)$/;
const GO_INSTALL = "brew install golangci-lint (or https://golangci-lint.run/docs/welcome/install/)";

const git = (root, ...a) => execFileSync("git", ["-C", root, ...a], { encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "pipe"] });
const zlist = (s) => s.split("\0").filter(Boolean);

// Nearest folder from the file up to the repo root where `pick(dir)` finds something.
function nearest(root, file, pick) {
  for (let dir = dirname(resolve(root, file)); ; dir = dirname(dir)) {
    const hit = pick(dir);
    if (hit) return { dir, hit };
    if (dir === root || dir === dirname(dir)) return null;
  }
}
const firstOf = (names) => (dir) => names.find((n) => existsSync(join(dir, n)));

// The linter of one file: { tool, dir } — dir is the Go module or the folder of the lint config.
function linterFor(root, file) {
  if (file.endsWith(".py")) return null; // size limits only
  if (file.endsWith(".go")) {
    const mod = nearest(root, file, firstOf(["go.mod"]));
    return mod && { tool: "golangci-lint", dir: mod.dir };
  }
  const cfg = nearest(root, file, firstOf([...BIOME, ...ESLINT]));
  if (!cfg) return { tool: "none", dir: root };
  return { tool: BIOME.includes(cfg.hit) ? "biome" : "eslint", dir: cfg.dir };
}

function binary(root, { tool, dir }) {
  if (tool === "golangci-lint") return spawnSync(tool, ["version"]).error ? null : tool;
  const bin = nearest(root, relative(root, join(dir, "x")), (d) => {
    const p = join(d, "node_modules/.bin", tool);
    return existsSync(p) && p;
  });
  return bin?.hit ?? null;
}

function group(root, files) {
  const out = new Map();
  for (const file of files) {
    const l = linterFor(root, file);
    if (!l) continue;
    const key = `${l.tool}:${l.dir}`;
    if (!out.has(key)) out.set(key, { ...l, files: [] });
    out.get(key).files.push(file);
  }
  return [...out.values()];
}

// Lines each file gained since base. A file git does not track yet is new from top to bottom.
function addedLines(root, base) {
  const lines = new Map();
  const want = (f) => (JS.test(f) || /\.(go|py)$/.test(f)) && !SKIP.test(f) && existsSync(join(root, f)) && lstatSync(join(root, f)).isFile();
  for (const file of zlist(git(root, "diff", "-z", "--name-only", "--no-renames", "--diff-filter=d", base)).filter(want)) {
    const set = new Set();
    for (const m of git(root, "diff", "--no-ext-diff", "--no-color", "-U0", "--no-renames", base, "--", file).matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm)) {
      for (let k = 0; k < Number(m[2] ?? 1); k++) set.add(Number(m[1]) + k);
    }
    lines.set(file, set);
  }
  for (const file of zlist(git(root, "ls-files", "-z", "--others", "--exclude-standard")).filter(want)) {
    lines.set(file, new Set(readFileSync(join(root, file), "utf8").split("\n").map((_, i) => i + 1)));
  }
  return lines;
}

// ---- one runner per tool: → { issues: [{ file, line, rule, text }] }, { report: "output" } or { crash: "output" }
const run = (bin, args, cwd) => spawnSync(bin, args, { cwd, encoding: "utf8", maxBuffer: 64 << 20 });
const tail = (p) => `${p.stdout ?? ""}${p.stderr ?? ""}${p.error ?? ""}`.trim().split("\n").slice(-15).join("\n");

const RUNNERS = {
  // golangci-lint limits itself to the new lines; without a .golangci file its default linters apply.
  "golangci-lint"(bin, g, root, base) {
    const pkgs = [...new Set(g.files.map((f) => `./${relative(g.dir, dirname(join(root, f)))}`))];
    const p = run(bin, ["run", `--new-from-rev=${base}`, "--allow-parallel-runners", ...pkgs], g.dir);
    if (p.status === 0) return { issues: [] };
    return p.status === 1 ? { report: tail(p) } : { crash: tail(p) };
  },
  eslint(bin, g, root) {
    const p = run(bin, ["-f", "json", ...g.files.map((f) => relative(g.dir, join(root, f)))], g.dir);
    let files;
    try { files = JSON.parse(p.stdout); } catch { return { crash: tail(p) }; }
    return { issues: files.flatMap((r) => r.messages.filter((m) => m.severity === 2).map((m) => (
      { file: relative(root, r.filePath), line: m.line, rule: m.ruleId ?? "parse", text: m.message.split("\n")[0], always: m.fatal }))) };
  },
  biome(bin, g, root) {
    const p = run(bin, ["lint", "--reporter=github", "--max-diagnostics=none", "--no-errors-on-unmatched", ...g.files.map((f) => relative(g.dir, join(root, f)))], g.dir);
    const issues = [...`${p.stdout}`.matchAll(/^::error title=([^,]*),file=([^,]*),line=(\d+)[^:]*::(.*)$/gm)].map((m) => (
      { file: relative(root, resolve(g.dir, m[2])), line: Number(m[3]), rule: m[1], text: m[4], always: m[1] === "parse" }));
    return p.status !== 0 && !issues.length ? { crash: tail(p) } : { issues };
  },
};

// Does this start of a line end inside a quoted string?
function inString(start) {
  let quote = null;
  for (const ch of start.replace(/\\./g, "")) {
    if (quote === null && /["'`]/.test(ch)) quote = ch;
    else if (ch === quote) quote = null;
  }
  return quote !== null;
}

// A silenced error is not a fixed one. Without the rule and the reason it fails; with both it is a
// note, and the @qa decides whether the reason holds.
export function suppression(line) {
  const m = /(?:\/\/|\/\*)\s*(eslint-disable\S*|biome-ignore\S*|nolint\S*|@ts-ignore|@ts-nocheck)(.*)/.exec(line);
  if (!m || inString(line.slice(0, m.index))) return null;
  const [, word, rest] = m;
  const why = rest.replace(/\*\/.*$/, "");
  const ok = word.startsWith("eslint") ? /^\s+[\w@/-]+.*\s--\s+\S/.test(why)
    : word.startsWith("biome") ? /^\s+lint\/\w+\/\w+[^:]*:\s*\S/.test(why)
    : word.startsWith("nolint") ? /^nolint:\w/.test(word) && /\/\/\s*\S/.test(why)
    : false; // the two @ts- ones: @ts-expect-error exists and fails when it is not needed
  return { ok, text: m[0].trim() };
}

const show = (root, base, file) => { try { return git(root, "show", `${base}:${file}`); } catch { return null; } };

function goModule(root, file) {
  if (!file.endsWith(".go")) return undefined;
  const mod = nearest(root, file, firstOf(["go.mod"]));
  return mod ? /^module\s+(\S+)/m.exec(readFileSync(join(mod.dir, "go.mod"), "utf8"))?.[1] ?? "" : "";
}

// Size and layers of what changed. The rules come from squad.md as it was BEFORE the commit: a
// commit does not get to relax its own limits.
function shapeFindings(root, base, added) {
  const contract = join(root, ".claude/squad.md");
  const squadMd = show(root, base, ".claude/squad.md") ?? (existsSync(contract) ? readFileSync(contract, "utf8") : "");
  const lim = limits(squadMd), arch = architecture(squadMd);
  return [...added].flatMap(([file, lines]) => {
    const text = readFileSync(join(root, file), "utf8");
    const before = show(root, base, file);
    const count = (t) => t.split("\n").length;
    const size = { file, status: before === null ? "A" : "M", text, before: before ?? "", addedLines: [...lines],
      added: lines.size, removed: lines.size - count(text) + count(before ?? "") };
    return [...sizeFindings(size, lim),
      ...layerFindings({ repo: root, file, text, lines, isNew: before === null, goModule: goModule(root, file) }, arch)];
  });
}

function silenced(root, added) {
  return [...added].flatMap(([file, lines]) => readFileSync(join(root, file), "utf8").split("\n").flatMap((l, i) => {
    const s = lines.has(i + 1) && suppression(l);
    if (!s) return [];
    const where = `lint silenced: ${file}:${i + 1} \`${s.text}\``;
    return s.ok ? [`NOTE ${where} — does the reason hold?`] : [`FAIL ${where} — fix the error; if it is a false positive, name the rule and the reason`];
  }));
}

function linterFindings(root, base, added, g) {
  if (g.tool === "none") return [`NOTE no linter: no Biome or ESLint config covers ${g.files.join(", ")}`];
  const at = relative(root, g.dir) || ".";
  const bin = binary(root, g);
  if (!bin) return [`FAIL linter missing: ${missing(g, at)}`];
  const r = RUNNERS[g.tool](bin, g, root, base);
  if (r.crash !== undefined) return [`FAIL ${g.tool} could not run in ${at}:\n${r.crash}`];
  if (r.report) return [`FAIL ${g.tool} in ${at}:\n${r.report}`];
  return r.issues.filter((i) => i.always || added.get(i.file)?.has(i.line))
    .map((i) => `FAIL ${g.tool}: ${i.file}:${i.line} ${i.rule} — ${i.text}`);
}

export function lintFindings(where, base = "HEAD") {
  const root = realpathSync(git(where, "rev-parse", "--show-toplevel").trim());
  const added = addedLines(root, base);
  return [...shapeFindings(root, base, added), ...silenced(root, added),
    ...group(root, added.keys()).flatMap((g) => linterFindings(root, base, added, g))];
}

const missing = (g, at) => g.tool === "golangci-lint" ? `${at} is a Go module and golangci-lint is not installed — ${GO_INSTALL}`
  : `${at} is configured for ${g.tool} and it is not in node_modules — install the project's dependencies`;

// The folder a `git commit` runs in, or null when the command is not a commit. ponytail: reads
// `cd X &&` and `git -C X`, not shell; a path in a variable is not resolved and the commit passes
// here — ticket-check.mjs lints that same commit afterwards.
export function commitDir(command, cwd) {
  const word = `(?:"[^"]*"|'[^']*'|[^\\s;&|]+)`;
  const m = new RegExp(`\\bgit((?:\\s+(?:-[cC]\\s+${word}|--?[\\w-]+(?:=${word})?))*)\\s+commit\\b`).exec(command);
  if (!m) return null;
  const path = (s) => s.replace(/^(["'])(.*)\1$/, "$2").replace(/^(~|\$HOME|\$\{HOME\})(?=\/|$)/, homedir());
  let dir = cwd;
  for (const c of command.slice(0, m.index).matchAll(new RegExp(`(?:^|[;&|(\\n])\\s*cd\\s+(${word})`, "g"))) dir = resolve(dir, path(c[1]));
  for (const c of m[1].matchAll(new RegExp(`-C\\s+(${word})`, "g"))) dir = resolve(dir, path(c[1]));
  return dir;
}

function hook() {
  const { tool_input: input, cwd } = JSON.parse(readFileSync(0, "utf8"));
  const command = input?.command;
  if (typeof command !== "string") return 0;
  const dir = commitDir(command, cwd ?? process.cwd());
  if (!dir || !existsSync(dir)) return 0;
  let branch;
  try { branch = git(dir, "symbolic-ref", "--short", "HEAD").trim(); } catch { return 0; } // not a repo, or detached
  if (!branch.startsWith("squad/")) return 0;
  let fails;
  try { fails = lintFindings(dir, /\s--amend\b/.test(command) ? "HEAD~1" : "HEAD").filter((l) => l.startsWith("FAIL")); }
  catch (e) { fails = [`FAIL lint gate crashed: ${e.message}`]; }
  if (!fails.length) return 0;
  console.error(`squad lint gate: commit refused. Fix the code — do not silence the rule or change the linter config.\n${fails.join("\n")}`);
  return 2;
}

function checkTools(where) {
  const root = realpathSync(git(where, "rev-parse", "--show-toplevel").trim());
  const files = zlist(git(root, "ls-files", "-z")).filter((f) => (JS.test(f) || f.endsWith(".go")) && !SKIP.test(f) && !LINT_CONFIG.test(f));
  let bad = 0;
  for (const g of group(root, files)) {
    const at = relative(root, g.dir) || ".";
    if (g.tool === "none") {
      const dirs = [...new Set(g.files.map((f) => f.includes("/") ? f.split("/")[0] : "."))];
      console.log(`NOTE no linter: ${g.files.length} JS/TS files in ${dirs.join(", ")} have no Biome or ESLint config`);
    }
    else if (binary(root, g)) console.log(`ok   ${g.tool} in ${at}`);
    else { bad = 1; console.log(`FAIL linter missing: ${missing(g, at)}`); }
  }
  return bad;
}

function main([a, b]) {
  if (a === "--hook") return hook();
  if (a === "--check" && b) return checkTools(b);
  if (!a || a.startsWith("--")) { console.error("usage: lint-gate.mjs <worktree> [<base>] | --check <repo> | --hook"); return 64; }
  const out = lintFindings(a, b);
  console.log(out.join("\n") || "ok   lint");
  return out.some((l) => l.startsWith("FAIL")) ? 1 : 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
