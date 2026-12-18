// Size and complexity limits for the code a commit writes. Used by lint-gate.mjs.
const TEST_FILE = /(\.test\.|\.spec\.|_test\.go$|(^|\/)__tests__\/|(^|\/)tests?\/)/;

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
// Class and object methods, and arrows whose parameters take several lines.
const METHOD = /^\s+(?:(?:public|private|protected|static|override|async|get|set)\s+)*[*#]?(?!(?:if|for|while|switch|catch|function|return|with)\b)([\w$]+)\s*(?:<[^>]*>)?\([^;]*\)\s*(?::[^=;]+)?\{\s*$/;
const LONG_ARROW = /^\s*(?:export\s+)?const\s+([\w$]+)[^=]*=\s*(?:async\s*)?\(\{?\s*$/;

function startName(lines, i) {
  const m = FUNC_START.exec(lines[i]) ?? METHOD.exec(lines[i]);
  if (m) return m[1] ?? m[2] ?? m[3];
  const arrow = LONG_ARROW.exec(lines[i]);
  const close = arrow && lines.slice(i + 1, i + 40).find((l) => /^\s*(?:\)|\}[^(]*\))/.test(l));
  return close?.includes("=>") ? arrow[1] : null;
}

export function limits(squadMd = "") {
  const n = (re, d) => Number(re.exec(squadMd)?.[1] ?? d);
  return { file: n(/Max file lines:\s*`?(\d+)/i, 500), fn: n(/Max function lines:\s*`?(\d+)/i, 100), cx: n(/Max complexity:\s*`?(\d+)/i, 10) };
}

// Functions of a JS/TS/Go source: from the declaration to the brace that closes its body,
// counting braces on lines stripped of strings and line comments. ponytail: brace count, not a
// parser — a multi-line template literal with unbalanced braces miscounts; use the project's
// lint (eslint max-lines-per-function, golangci-lint funlen) where that matters.
const bare = (l) => l.replace(/(["'`])(?:\\.|(?!\1).)*\1/g, "").replace(/\/\/.*$/, "");

// Index of the line that closes the body opened at line i, or -1 (a signature with no body).
function bodyEnd(lines, i) {
  let depth = 0, open = false;
  for (let j = i; j < lines.length; j++) {
    const braces = bare(lines[j]).match(/[{}]/g) ?? [];
    open ||= braces.includes("{");
    for (const b of braces) depth += b === "{" ? 1 : -1;
    if (open && depth <= 0) return j;
    if (!open && j - i > 40) return -1;
  }
  return -1;
}

// Cyclomatic complexity: 1 + one per branch point (if/loop/case/catch, && and ||, ternary).
const BRANCH = /\b(?:if|for|while|case|catch)\b|&&|\|\||(?<!\?)\?(?![.?:])/g;

export function functions(text) {
  const lines = text.split("\n");
  return lines.flatMap((_, i) => {
    const name = startName(lines, i);
    const end = name ? bodyEnd(lines, i) : -1;
    if (end < 0) return [];
    const code = lines.slice(i, end + 1).map(bare).join("\n");
    const cx = 1 + (code.match(BRANCH) ?? []).length;
    return [{ name, start: i + 1, end: end + 1, cx }];
  });
}

// One changed file → its size findings. addedLines: line numbers this commit added (new side).
// before: the file as it was, to tell a function that was already over from one this commit pushed over.
export function sizeFindings(change, lim = limits()) {
  const { file, status, text, before = "", addedLines = [] } = change;
  if (status === "D" || !CODE_FILE.test(file) || GENERATED.test(file)) return [];
  const tag = TEST_FILE.test(file) ? "NOTE" : "FAIL";
  const old = functions(before);
  return [...fileFindings(change, lim, tag), ...functions(text).flatMap((f) => {
    const mine = addedLines.filter((l) => l >= f.start && l <= f.end).length;
    return mine ? functionFindings({ f, file, mine, tag, was: old.filter((o) => o.name === f.name) }, lim) : [];
  })];
}

function fileFindings({ file, status, text, added = 0, removed = 0 }, lim, tag) {
  const n = text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
  const grown = added - removed;
  if (n <= lim.file) return [];
  if (status === "A") return [`${tag} file too long: ${file} is new with ${n} lines (limit ${lim.file}) — split it by responsibility`];
  if (grown > GROW) return [`${tag} file too long: ${file} has ${n} lines (limit ${lim.file}) and this commit grows it by ${grown} — a new block of logic goes in its own file, imported from this one; do not refactor the old code for it`];
  return grown > 0 ? [`NOTE old long file: ${file} has ${n} lines (limit ${lim.file}); this commit adds ${grown}, a small edit`] : [];
}

const size = (f) => f.end - f.start + 1;

function functionFindings({ f, file, mine, tag, was }, lim) {
  const at = `${f.name} at ${file}:${f.start}`, len = size(f), out = [];
  const wrote = mine * 2 >= len; // most of it is this commit's: new or rewritten
  const crossed = (measure, max) => was.length > 0 && was.every((o) => measure(o) <= max); // it was under before
  if (len > lim.fn) {
    if (wrote) out.push(`${tag} function too long: ${at} is ${len} lines (limit ${lim.fn}) and this commit wrote ${mine} of them — split it into named functions`);
    else if (crossed(size, lim.fn)) out.push(`${tag} function too long: ${at} grew to ${len} lines in this commit (limit ${lim.fn}) — move the new part into a named function`);
    else out.push(`NOTE long function touched: ${at} is ${len} lines (limit ${lim.fn}); this commit added ${mine}`);
  }
  if (f.cx > lim.cx) {
    const ours = wrote || crossed((o) => o.cx, lim.cx);
    out.push(ours ? `${tag} function too complex: ${at} has cyclomatic complexity ${f.cx} (limit ${lim.cx}) — move branches into named functions or a lookup table`
      : `NOTE complex function touched: ${at} has cyclomatic complexity ${f.cx} (limit ${lim.cx}); this commit added ${mine} lines`);
  }
  return out;
}
