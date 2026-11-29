#!/usr/bin/env node
// BOARD.md → ONE self-contained HTML page the operator opens with a double click (no server, no
// deps): where the run is (its phases), every ticket with its state, and every ticket's tests
// (T-NN) with their state. It reuses trello-sync's parser, so the page, the Trello mirror and the
// BOARD always say the same thing. The text is written for a non-dev, in simple Spanish
// (ASD-STE100 rules applied to Spanish: short sentences, one idea each, active voice).
// Usage: node board-html.mjs <BOARD.md> [out.html]   (default: BOARD.html next to the BOARD)
// ponytail: labels are Spanish only (the operator's language); add a dictionary when an operator
// in another language uses it.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseTickets, readContract } from "./trello-sync.mjs";

export const STEPS = [
  { id: "plan", name: "Planear", who: "El arquitecto", what: "El arquitecto lee el código. Escribe los tickets. Cada ticket dice qué tests va a tener." },
  { id: "ok", name: "Tu sí", who: "Vos", what: "Vos leés la lista de tickets. Decís «sí» o pedís cambios. Sin tu «sí», nadie escribe código." },
  { id: "build", name: "Construir", who: "El developer", what: "El developer escribe primero el test. Después escribe el código. El test tiene que pasar." },
  { id: "check", name: "Revisar", who: "La QA", what: "La QA corre los tests y mira las pantallas. Dice APROBADO o RECHAZADO. Si rechaza, el developer corrige. Hay 3 vueltas como máximo." },
  { id: "close", name: "Cerrar", who: "El lead", what: "El lead pone el trabajo en main. Después borra la copia de trabajo." },
  { id: "deploy", name: "Desplegar", who: "El lead", what: "El lead sube main al servidor solo con tu permiso. Hace 5 pasos: actualiza, despliega, asegura, endurece y optimiza." },
];
const STATUS = [
  ["in_progress", "En trabajo"],
  ["qa", "En revisión"],
  ["blocked", "Bloqueado"],
  ["ready", "Listo para empezar"],
  ["done", "Terminado"],
];

// Only the live `## Active run` (archived ones carry a suffix in the heading and are skipped).
export function parseRun(md) {
  const text = md.split(/^## Active run\s*$/m)[1]?.split(/^## /m)[0] ?? "";
  const field = (k) => text.match(new RegExp(`^- ${k}:\\s*(.+)$`, "mi"))?.[1].trim() ?? "";
  return { text, task: field("Task"), route: field("Route"), phase: field("Phase"), next: field("Next step") };
}

// A ticket belongs to the live run when the run's text names its short id (`dp-01` of
// `dp-01-rehacer-…`) or its full slug. ponytail: text match; a `Run:` column would be exact.
export function inRun(slug, runText) {
  const id = slug.match(/^[a-z0-9]+-\d+[a-z]?/i)?.[0] ?? slug;
  return new RegExp(`(^|[^a-z0-9-])${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9]|-\\d)`, "im").test(runText);
}

// Which phase is live, read from the ticket states (the truth) and the Phase line.
export function currentStep(run, tickets) {
  if (!tickets.length) return "plan";
  const s = new Set(tickets.map((t) => t.status));
  if (/^planning/i.test(run.phase)) return "ok";
  if (s.has("qa") || s.has("blocked")) return "check";
  if (s.has("in_progress")) return "build";
  if (s.has("ready")) return s.has("done") ? "build" : "ok";
  return /merge \+ clean/i.test(run.next) ? "close" : "deploy";
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const plain = (s) => s.replace(/\*\*|`/g, "").trim();

function notesOf(desc) {
  const parts = desc.split("\n\n");
  const headline = parts[0] === "_No notes yet._" ? "" : plain(parts[0]);
  const example = parts.find((p) => p.startsWith("> "))?.replace(/^> \*\*Example:\*\*\s*/, "") ?? "";
  const iter = desc.match(/iteration (\S+)/)?.[1] ?? "";
  return { headline, example: plain(example), iter };
}

function ticketHtml(t) {
  const { headline, example, iter } = notesOf(t.desc);
  const green = t.tests.filter((x) => x.checked).length;
  const tests = t.tests.length
    ? `<ul class="tests">${t.tests
        .map((x) => `<li class="${x.checked ? "pass" : "todo"}"><span aria-hidden="true">${x.checked ? "✓" : "○"}</span> ${esc(x.name)} <em>${x.checked ? "pasa" : "falta"}</em></li>`)
        .join("")}</ul>`
    : `<p class="muted">Este ticket no tiene lista de tests.</p>`;
  const badge = t.tests.length ? `<span class="badge ${green === t.tests.length ? "ok" : ""}">${green}/${t.tests.length} tests</span>` : "";
  return `<details class="ticket" data-run="${t.run ? 1 : 0}" data-status="${t.status}">
<summary><span class="dot ${t.status}" aria-hidden="true"></span><span class="t">${esc(t.title || t.slug)}</span>${badge}</summary>
${headline ? `<p>${esc(headline)}</p>` : ""}${example ? `<p class="ex"><b>Ejemplo:</b> ${esc(example)}</p>` : ""}
<h4>Tests</h4>${tests}
<p class="muted small">${esc(t.slug)}${iter ? ` · vueltas: ${esc(iter)}` : ""}</p></details>`;
}

export function render(md, dir) {
  const { tickets, project } = parseTickets(md);
  const run = parseRun(md);
  for (const t of tickets) {
    t.tests = readContract(dir, t.slug);
    t.run = run.text ? inRun(t.slug, run.text) : false;
  }
  const mine = tickets.filter((t) => t.run);
  const step = currentStep(run, mine);
  const count = (list) => {
    const done = list.filter((t) => t.status === "done").length;
    const tests = list.flatMap((t) => t.tests);
    const ok = tests.filter((x) => x.checked).length;
    return `${list.length} tickets. ${done} terminados. ${ok} de ${tests.length} tests pasan.`;
  };
  const groups = STATUS.map(([s, label]) => {
    const list = tickets.filter((t) => t.status === s);
    return list.length
      ? `<section class="group" data-status="${s}"><h3><span class="dot ${s}" aria-hidden="true"></span>${label} <span class="n"></span></h3>${list.map(ticketHtml).join("\n")}</section>`
      : "";
  }).join("\n");
  const stepIdx = STEPS.findIndex((s) => s.id === step);
  const steps = STEPS.map(
    (s, i) => `<li><button type="button" data-step="${s.id}" class="${i < stepIdx ? "past" : i === stepIdx ? "now" : ""}" aria-pressed="${i === stepIdx}">
<span class="num">${i + 1}</span><span>${s.name}</span>${i === stepIdx ? '<span class="here">Estás acá</span>' : ""}</button></li>`
  ).join("");
  const explain = STEPS.map((s) => `<div class="explain" data-for="${s.id}" ${s.id === step ? "" : "hidden"}><b>${s.who}.</b> ${esc(s.what)}</div>`).join("");
  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Squad — ${esc(project ?? "tablero")}</title>
<style>
:root{--bg:#fafaf9;--fg:#1c1917;--mut:#78716c;--card:#fff;--line:#e7e5e4;--acc:#2563eb;--ok:#16a34a}
@media (prefers-color-scheme:dark){:root{--bg:#1c1917;--fg:#f5f5f4;--mut:#a8a29e;--card:#292524;--line:#44403c;--acc:#60a5fa;--ok:#4ade80}}
*{box-sizing:border-box}body{margin:0;font:16px/1.5 system-ui,-apple-system,sans-serif;background:var(--bg);color:var(--fg)}
main{max-width:860px;margin:auto;padding:20px 16px 60px}h1{font-size:1.5rem;margin:0 0 4px}h2{font-size:1.1rem;margin:28px 0 10px}
.muted{color:var(--mut)}.small{font-size:.85rem}
ol.steps{list-style:none;padding:0;margin:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(118px,1fr));gap:8px}
ol.steps button{width:100%;min-height:64px;border:2px solid var(--line);background:var(--card);color:var(--fg);border-radius:12px;padding:8px;font:inherit;cursor:pointer;display:flex;flex-direction:column;align-items:center;gap:2px}
ol.steps button.past{border-color:var(--ok)}ol.steps button.now{border-color:var(--acc);box-shadow:0 0 0 3px color-mix(in srgb,var(--acc) 25%,transparent)}
ol.steps button[aria-pressed=true]{background:color-mix(in srgb,var(--acc) 10%,var(--card))}
.num{font-weight:700;font-size:1.1rem}.here{font-size:.75rem;color:var(--acc);font-weight:600}
.explain{margin-top:10px;padding:12px 14px;background:var(--card);border:1px solid var(--line);border-radius:12px}
.bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:8px 0 12px}
.bar button{font:inherit;border:1px solid var(--line);background:var(--card);color:var(--fg);border-radius:999px;padding:6px 14px;cursor:pointer}
.bar button[aria-pressed=true]{background:var(--acc);border-color:var(--acc);color:#fff}
.bar input{flex:1;min-width:180px;font:inherit;padding:7px 12px;border-radius:999px;border:1px solid var(--line);background:var(--card);color:var(--fg)}
.group h3{font-size:1rem;margin:18px 0 6px;display:flex;align-items:center;gap:8px}.n{color:var(--mut);font-weight:400}
.ticket{background:var(--card);border:1px solid var(--line);border-radius:12px;margin:6px 0;padding:0 14px}
.ticket summary{cursor:pointer;display:flex;align-items:center;gap:10px;padding:12px 0;list-style:none}.ticket summary::-webkit-details-marker{display:none}
.ticket .t{flex:1}.ticket[open] summary{border-bottom:1px solid var(--line)}
.badge{font-size:.8rem;border:1px solid var(--line);border-radius:999px;padding:2px 8px;white-space:nowrap;color:var(--mut)}.badge.ok{color:var(--ok);border-color:var(--ok)}
.dot{width:12px;height:12px;border-radius:50%;flex:none;background:var(--mut)}
.dot.done{background:var(--ok)}.dot.in_progress{background:#f59e0b}.dot.qa{background:#8b5cf6}.dot.blocked{background:#dc2626}.dot.ready{background:#94a3b8}
.ex{background:color-mix(in srgb,var(--acc) 8%,transparent);border-left:3px solid var(--acc);padding:6px 10px;border-radius:6px}
h4{margin:12px 0 4px;font-size:.9rem}ul.tests{list-style:none;padding:0;margin:0}ul.tests li{padding:5px 0;border-top:1px dashed var(--line);font-size:.92rem}
li.pass span{color:var(--ok);font-weight:700}li.todo span{color:var(--mut)}ul.tests em{font-style:normal;font-size:.75rem;color:var(--mut);margin-left:4px}
[hidden]{display:none!important}
</style></head><body><main>
<h1>${esc(project ?? "Tablero")}</h1>
<p class="muted">${run.task ? `Trabajo actual: ${esc(run.task.length > 220 ? run.task.slice(0, 220) + "…" : run.task)}` : "No hay una corrida activa."}</p>
<h2>¿En qué paso estamos?</h2>
<ol class="steps">${steps}</ol>${explain}
<p class="muted small">Tocá un paso para leer qué pasa en él.</p>
<h2>Tickets y tests</h2>
<div class="bar" role="group" aria-label="Qué tickets mostrar">
<button type="button" data-filter="run" aria-pressed="${mine.length ? "true" : "false"}"${mine.length ? "" : " hidden"}>Esta corrida (${mine.length})</button>
<button type="button" data-filter="all" aria-pressed="${mine.length ? "false" : "true"}">Todos (${tickets.length})</button>
<input type="search" placeholder="Buscar un ticket o un test" aria-label="Buscar">
</div>
<p id="sum" data-run="${esc(count(mine))}" data-all="${esc(count(tickets))}"></p>
<p class="muted small">Tocá un ticket para ver qué cambia y sus tests. ✓ = el test pasa. ○ = el test falta.</p>
${groups}
<p class="muted small">Hecho desde BOARD.md. No lo edites a mano: se vuelve a generar.</p>
</main>
<script>
const $=(q)=>[...document.querySelectorAll(q)];let only=${mine.length ? "true" : "false"};
function show(){const q=document.querySelector('.bar input').value.toLowerCase();
for(const t of $('.ticket'))t.hidden=(only&&t.dataset.run!=='1')||(q&&!t.textContent.toLowerCase().includes(q));
for(const g of $('.group')){const n=g.querySelectorAll('.ticket:not([hidden])').length;g.hidden=!n;g.querySelector('.n').textContent='('+n+')';}
const s=document.getElementById('sum');s.textContent=only?'Esta corrida: '+s.dataset.run:'Todo el tablero: '+s.dataset.all;}
for(const b of $('[data-filter]'))b.onclick=()=>{only=b.dataset.filter==='run';for(const x of $('[data-filter]'))x.setAttribute('aria-pressed',x===b);show();};
document.querySelector('.bar input').oninput=show;
for(const b of $('[data-step]'))b.onclick=()=>{for(const x of $('[data-step]'))x.setAttribute('aria-pressed',x===b);for(const e of $('.explain'))e.hidden=e.dataset.for!==b.dataset.step;};
show();
</script></body></html>
`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [file, out] = process.argv.slice(2);
  if (!file) {
    console.error("usage: node board-html.mjs <BOARD.md> [out.html]");
    process.exit(2);
  }
  const dir = dirname(resolve(file));
  const dest = out ?? resolve(dir, "BOARD.html");
  writeFileSync(dest, render(readFileSync(file, "utf8"), dir));
  console.log(`board html: ${dest}`);
}
