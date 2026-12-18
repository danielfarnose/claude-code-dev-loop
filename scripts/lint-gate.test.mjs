// node --test scripts/lint-gate.test.mjs — throwaway repos, stub linters, nothing real touched.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { architecture, imports } from "./layers.mjs";
import { commitDir, lintFindings, suppression } from "./lint-gate.mjs";

const SCRIPT = fileURLToPath(new URL("./lint-gate.mjs", import.meta.url));
const NODE = dirname(process.execPath);
const put = (root, file, text, exec) => {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
  if (exec) chmodSync(join(root, file), 0o755);
};
function repo(files, branch = "squad/RUN-1") {
  const root = mkdtempSync(join(tmpdir(), "lint-gate-"));
  const git = (...a) => execFileSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe" });
  git("init", "-q", "-b", branch);
  put(root, ".gitignore", "node_modules\nbin\n");
  for (const [f, t] of Object.entries(files)) put(root, f, t);
  git("add", "."); git("commit", "-qm", "base");
  return root;
}
const hook = (root, command, path = `${join(root, "bin")}:${process.env.PATH}`) => spawnSync(process.execPath, [SCRIPT, "--hook"],
  { input: JSON.stringify({ cwd: root, tool_name: "Bash", tool_input: { command } }), encoding: "utf8", env: { ...process.env, PATH: path } });

// ESLint stub: one error on every line that says BAD.
const ESLINT = `#!/usr/bin/env node
const fs = require("fs");
console.log(JSON.stringify(process.argv.slice(4).map((f) => ({ filePath: require("path").resolve(f), messages:
  fs.readFileSync(f, "utf8").split("\\n").flatMap((l, i) => l.includes("BAD") ? [{ severity: 2, line: i + 1, ruleId: "no-bad", message: "bad" }] : []) }))));
`;

test("finds the folder a commit runs in, and ignores what is not a commit", () => {
  assert.equal(commitDir("git add a && git commit -m x", "/w"), "/w");
  assert.equal(commitDir('cd "/a b/c" && git add x && git commit -m x', "/w"), "/a b/c");
  assert.equal(commitDir("git -C /r -c user.name=x commit --amend", "/w"), "/r");
  assert.equal(commitDir("cd sub; rtk git --no-pager commit -m x", "/w"), "/w/sub");
  assert.equal(commitDir("git log --oneline | grep commit", "/w"), null);
  assert.equal(commitDir("git status", "/w"), null);
});

test("silencing a rule needs its name and a reason", () => {
  const ok = (l) => suppression(l)?.ok;
  assert.equal(ok("// eslint-disable-next-line"), false);
  assert.equal(ok("// eslint-disable-next-line no-console"), false);
  assert.equal(ok("// eslint-disable-next-line no-console -- CLI output"), true);
  assert.equal(ok("// biome-ignore lint/suspicious/noExplicitAny: third-party type"), true);
  assert.equal(ok("x() //nolint"), false);
  assert.equal(ok("x() //nolint:errcheck // close on a read-only file"), true);
  assert.equal(ok("// @ts-ignore"), false);
  assert.equal(suppression("const a = 1; // plain comment"), null);
  assert.equal(suppression('const s = "// eslint-disable";'), null); // text, not a directive
  assert.equal(ok('const s = "a"; // eslint-disable-line'), false);
});

test("TypeScript: new errors refuse the commit, old ones and other branches do not", () => {
  const files = { "web/eslint.config.mjs": "export default []\n", "web/a.ts": "BAD old\nok\n" };
  for (const [branch, status] of [["squad/RUN-1", 2], ["main", 0]]) {
    const root = repo(files, branch);
    put(root, "web/node_modules/.bin/eslint", ESLINT, true);
    put(root, "web/a.ts", "BAD old\nok\nfine\n");
    assert.equal(hook(root, "git commit -am x").status, 0);
    put(root, "web/new file.ts", "ok\nBAD new\n"); // untracked: `git add … && git commit` in one command
    const r = hook(root, "git add . && git commit -m x");
    assert.equal(r.status, status, r.stderr);
    if (status) { assert.match(r.stderr, /web\/new file\.ts:2 no-bad/); assert.doesNotMatch(r.stderr, /a\.ts/); }
    assert.equal(hook(root, "git status").status, 0);
  }
});

test("Go: golangci-lint runs in the module, on the changed packages; missing means refused", () => {
  const root = repo({ "api/go.mod": "module x\n", "api/in/a.go": "package in\n" });
  put(root, "api/in/a.go", "package in\n\nvar x = 1\n");
  const bare = hook(root, "git commit -am x", `${NODE}:/usr/bin:/bin`);
  assert.equal(bare.status, 2);
  assert.match(bare.stderr, /golangci-lint is not installed/);
  put(root, "bin/golangci-lint", '#!/bin/sh\n[ "$1" = version ] && exit 0\necho "$(basename "$PWD") $*"\nexit 1\n', true);
  assert.match(hook(root, "git commit -am x").stderr, /api run --new-from-rev=HEAD --allow-parallel-runners \.\/in/);
  put(root, "bin/golangci-lint", "#!/bin/sh\nexit 0\n", true);
  assert.equal(hook(root, "git commit -am x").status, 0);
});

test("no linter configured is a note; a linter that cannot run is a failure", () => {
  const none = repo({ "a.ts": "x\n" });
  put(none, "a.ts", "y\n");
  assert.match(lintFindings(none)[0], /^NOTE no linter/);
  const broken = repo({ "a.ts": "x\n", "biome.json": "{}\n" });
  put(broken, "node_modules/.bin/biome", "#!/bin/sh\necho boom; exit 1\n", true);
  put(broken, "a.ts", "y\n");
  assert.match(lintFindings(broken)[0], /^FAIL biome could not run in \.:\nboom/);
});

const ARCH = "## Quality bar\n<!-- e.g. Architecture: hexagonal in `nope` -->\n- Architecture: hexagonal in `src/modules/`, `api/internal`\n- Inner layers may use: `zod`\n";

test("layers are read from squad.md, never from its comments; imports keep their line", () => {
  assert.deepEqual(architecture(ARCH), { roots: ["src/modules", "api/internal"], uses: ["zod"] });
  assert.deepEqual(architecture("<!-- Architecture: hexagonal in `src` -->").roots, []);
  assert.deepEqual(imports("a.ts", 'import {\n  a,\n} from "./x";\nimport "y";\nconst z = await import("z");\n'),
    [{ line: 3, spec: "./x" }, { line: 4, spec: "y" }, { line: 5, spec: "z" }]);
  assert.deepEqual(imports("a.go", 'package a\n\nimport "fmt"\nimport (\n\t"os"\n\n\tx "a.b/c"\n)\nvar s = "no"\n'),
    [{ line: 3, spec: "fmt" }, { line: 5, spec: "os" }, { line: 7, spec: "a.b/c" }]);
});

test("hexagonal: imports point inwards, in TypeScript and in Go", () => {
  const root = repo({ ".claude/squad.md": ARCH, "api/go.mod": "module acme.dev/api\n", "src/modules/old.ts": "x\n" });
  const ts = (f, spec) => put(root, `src/modules/billing/${f}`, `import { x } from "${spec}";\n`);
  ts("domain/ok.ts", "../../users/domain/user"); ts("domain/zod.ts", "zod"); ts("domain/path.ts", "node:path");
  ts("application/ok.ts", "@/modules/billing/domain/ok");
  ts("presentation/ok.tsx", "../application/ok"); ts("presentation/react.tsx", "react");
  ts("implementation/ok.ts", "../application/ok"); ts("implementation/pg.ts", "pg");
  ts("domain/a.test.ts", "vitest"); put(root, "app/main.ts", 'import "../src/modules/billing/implementation/pg";\n');
  put(root, "src/modules/old.ts", "x\ny\n"); // an old file outside the layers may still be edited
  const fails = () => lintFindings(root).filter((l) => l.startsWith("FAIL") && !l.includes("golangci"));
  assert.deepEqual(fails(), []);
  ts("domain/b1.ts", "../application/ok"); ts("domain/b2.ts", "pg"); ts("domain/b3.ts", "node:fs"); ts("domain/b4.ts", "@/lib/db");
  ts("application/b5.ts", "../implementation/pg"); ts("presentation/b6.ts", "../implementation/pg"); ts("implementation/b7.ts", "../presentation/ok");
  ts("utils/b8.ts", "x");
  put(root, "api/internal/dominio/b9.go", 'package dominio\n\nimport (\n\t"strings"\n\t"database/sql"\n\t"acme.dev/api/internal/infraestructura"\n)\n');
  const bad = fails();
  for (const n of [1, 2, 3, 4, 5, 6, 7, 8]) assert.equal(bad.filter((l) => l.includes(`/b${n}.ts`)).length, 1, `b${n}`);
  assert.equal(bad.filter((l) => /b9\.go:(5|6) domain/.test(l)).length, 2);
  assert.equal(bad.length, 10);
});

test("the hook holds the size limit, and a commit cannot relax its own rules", () => {
  const root = repo({ ".claude/squad.md": "- Max function lines: 5\n" });
  put(root, ".claude/squad.md", "- Max function lines: 500\n");
  put(root, "a.ts", `function f() {\n${"  x();\n".repeat(9)}}\n`);
  const r = hook(root, "git add . && git commit -m x");
  assert.equal(r.status, 2);
  assert.match(r.stderr, /function too long: f at a\.ts:1 is 11 lines \(limit 5\)/);
});
