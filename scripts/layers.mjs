// Hexagonal layers, for projects whose `.claude/squad.md` says so:
//   - Architecture: hexagonal in `src/modules`, `api/internal`
//   - Inner layers may use: `zod`
// Inside those folders every new code file lives in one of four layers, and imports point inwards:
//   presentation → application → domain ← implementation
// Outside them nothing is checked: that is where main.go or the framework's routes wire things up.
// Only imports on added lines count, so old code is never sent to be refactored.
import { existsSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, join, relative, resolve } from "node:path";

const NAMES = {
  domain: "domain", dominio: "domain",
  application: "application", aplicacion: "application",
  presentation: "presentation", presentacion: "presentation",
  implementation: "implementation", implementacion: "implementation", infrastructure: "implementation", infraestructura: "implementation",
};
const MAY = {
  domain: ["domain"],
  application: ["domain", "application"],
  presentation: ["domain", "application", "presentation"],
  implementation: ["domain", "application", "implementation"],
};
const FIX = {
  domain: "the domain knows nothing outside itself",
  application: "declare an interface (port) here or in domain and implement it in implementation",
  presentation: "call a use case from application; the implementation is injected where the app starts",
  implementation: "it implements ports; presentation calls in, never the other way",
};
const IO = /^(?:fs|http|https|http2|net|tls|dgram|child_process|sqlite)(?:\/|$)/;
const GO_IO = /^(?:net|net\/(?:http|smtp|rpc)(?:\/.*)?|database\/.*|os|os\/exec)$/;
const TEST = /(\.test\.|\.spec\.|_test\.go$|(^|\/)(__tests__|tests?)\/)/;

const ticks = (s = "") => [...s.matchAll(/`([^`]+)`/g)].map((m) => m[1].replace(/^\.\/|\/+$/g, ""));
export function architecture(squadMd = "") {
  const md = squadMd.replace(/<!--[\s\S]*?-->/g, "");
  const line = (re) => ticks(re.exec(md)?.[1]);
  return { roots: line(/^[-*\s]*Architecture:[*\s]*hexagonal\b(.*)$/im), uses: line(/^[-*\s]*Inner layers may use:(.*)$/im) };
}

const layerOf = (path) => path.split("/").map((s) => NAMES[s]).find(Boolean) ?? null;
const inside = (root, path) => root === "." || path.startsWith(`${root}/`);

// [{ line, spec }] of a source file, whatever the import spans.
export function imports(file, text) {
  const at = (i) => text.slice(0, i).split("\n").length;
  if (!file.endsWith(".go")) {
    return [...text.matchAll(/(?:^|[;\s}])(?:from|import|require)\s*\(?\s*(["'])([^"'\n]+)\1/g)]
      .map((m) => ({ line: at(m.index + m[0].length), spec: m[2] }));
  }
  return [...text.matchAll(/^import\s*(?:\(([\s\S]*?)^\)|[^\n"(]*"[^"\n]+")/gm)].flatMap((b) =>
    [...b[0].matchAll(/"([^"\n]+)"/g)].map((m) => ({ line: at(b.index + m.index), spec: m[1] })));
}

// What an import reaches: own code (with its path), something that does I/O, a package, or plain stdlib.
function goTarget(spec, goModule) {
  if (spec === goModule || spec.startsWith(`${goModule}/`)) return { own: spec.slice(goModule.length + 1) };
  return GO_IO.test(spec) ? { io: true } : { pkg: spec.split("/")[0].includes(".") };
}
function jsTarget(repo, file, spec) {
  if (spec.startsWith(".")) return { own: relative(repo, resolve(repo, dirname(file), spec)) };
  if (/^(?:[@~]\/|#)/.test(spec)) return { own: spec.replace(/^(?:[@~]\/|#)/, "") };
  const bare = spec.replace(/^node:/, "");
  if (bare !== spec || builtinModules.includes(bare)) return { io: IO.test(bare) };
  return !spec.startsWith("@") && existsSync(join(repo, spec.split("/")[0])) ? { own: spec } : { pkg: true };
}

const allowed = (uses, spec) => uses.some((u) => spec === u || spec.startsWith(`${u}/`));

function problem(layer, t, spec, uses) {
  const inner = layer === "domain" || layer === "application";
  const to = t.own === undefined ? null : layerOf(t.own);
  if (to) return MAY[layer].includes(to) ? null : `imports ${to}`;
  if (!inner) return null;
  if (t.own !== undefined) return "imports code outside the layers";
  if (allowed(uses, spec)) return null;
  if (t.io) return "does I/O through";
  return t.pkg ? "imports the package" : null;
}

// One changed file → its findings. lines: line numbers the commit added. goModule: its go.mod name.
export function layerFindings({ repo, file, text, lines, isNew, goModule }, { roots, uses }) {
  const root = roots.find((r) => inside(r, file));
  if (root === undefined || TEST.test(file)) return [];
  const layer = layerOf(dirname(root === "." ? file : file.slice(root.length + 1)));
  if (!layer) return isNew ? [`FAIL outside the layers: ${file} is new in ${root} — put it under domain, application, presentation or implementation`] : [];
  return imports(file, text).filter((i) => lines.has(i.line)).flatMap(({ line, spec }) => {
    const to = goModule === undefined ? jsTarget(repo, file, spec) : goTarget(spec, goModule);
    const what = problem(layer, to, spec, uses);
    return what ? [`FAIL layer broken: ${file}:${line} ${layer} ${what} "${spec}" — ${FIX[layer]}`] : [];
  });
}
