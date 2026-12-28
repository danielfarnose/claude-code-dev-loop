// OpenRouter is opt-in: a key alone must never move a role off Claude.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./agent-or.sh", import.meta.url));
const run = (enabled) => spawnSync("bash", [script, "developer", script, ".", "--dry-run"], {
  encoding: "utf8",
  env: { PATH: process.env.PATH, HOME: "/nonexistent", OPENROUTER_API_KEY: "test", OPENROUTER_ENABLED: enabled },
});

test("a key without OPENROUTER_ENABLED=1 stays on Claude (exit 78)", () => {
  const r = run("0");
  assert.equal(r.status, 78);
  assert.match(r.stderr, /OpenRouter is off/);
});

test("OPENROUTER_ENABLED=1 with a key resolves the OpenRouter command", () => {
  const r = run("1");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /openrouter\.ai/);
});
