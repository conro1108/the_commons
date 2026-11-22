// The back office, behind a 3s hold on the notice board (or ?office=<tab>): a
// tab a desk. Gary's desk: write a filing, pick what happens to it, read what
// came of it; denied or refused, write back (two appeals to Gary, a refusal
// skips him, then the committee, then one plea against them: the escalation
// is a proposal, not yet in the game). Drawing; the gazette; the squad (any
// prompt, every vendor, Jev running it one of two ways); dev pages, in dev.
// Dry runs: api/backoffice.ts runs them, live, and keeps nothing but the run.
// src/flow.ts draws how each got there. Loaded only when opened.

import { mapGround } from "./render.ts";
import { MAP_H, MAP_W, PLOTS, REGIONS, plotAt, plotById, type PlotDef } from "./world/index.ts";
import { FLOW_STYLE, SQUAD, WRITERS, card, dot, esc, pre, secs, squadView, timeline, who, type Call } from "./flow.ts";

const TABS = {
  desk: ["Gary's desk", "A filing through Gary's pipeline, as it would really go. Denied or refused, you write back."],
  drawing: ["Drawing", "Haiku plans a silhouette, draws it as a sprite, then looks it over: what happens to a written-in item."],
  gazette: ["The gazette", "Today's paper, written from the commons as it really stands and checked item by item. Not printed."],
  squad: ["The squad", "Not the game. Any prompt, put to every vendor at once with Jev running it: the models write, Jev only picks, and code decides what happens next."],
  ...(import.meta.env.DEV && { pages: ["Dev pages", "The game's pieces with no network, each with knobs on the URL. Only while running npm run dev."] }),
} as Record<string, [string, string]>;
type Tab = keyof typeof TABS;

const FLOWS = {
  life: ["File it", "Gary rules, and the committee sits if he refers it."],
  committee: ["Straight to committee", "As if Gary referred it: five councillors, Jev hears the votes, the clerk writes it up."],
} as const;
type Flow = keyof typeof FLOWS;
const MODES = {
  table: ["Round table", "They answer apart. Jev hears them all; split on substance, they go round again, each seeing the others. A writer puts the answer together; Jev checks it."],
  gauntlet: ["Gauntlet", "They answer apart, then meet in heats Jev judges. Everyone the champion beat cross-examines it; Jev rules which objections land, and it revises until none do."],
  both: ["Both at once", "The same prompt both ways at once, one above the other, to compare."],
} as const;
type Mode = keyof typeof MODES;

const PAGES: [string, string][] = [
  ["map.html", "The real map with made-up residents: every plot state, walkers, letters. ?hour=20 ?letter=1"],
  ["plot.html", "One plot up close, built on. ?plot=N ?shell=1 ?all=1 ?mini=1"],
  ["room.html", "A room: a fake shell, fittings laid out, things held in things. ?w= ?h= ?door="],
  ["library.html", "Every piece in the library at scale, slots boxed. ?group= ?only="],
  ["props.html", "The outdoor palette beside the library's fittings. ?only=bench,flag"],
  ["permit.html", "Permit cards with schedules and variations. ?use=dojo ?mine=1"],
  ["letter.html", "The letter's paper in every state, and the pound. ?here=1"],
  ["spirit.html", "The spirit's panels in every state, and a boarded-up plot. ?plot=N"],
  ["chamber.html", "The committee acted out, on kept sittings. ?n=0 ?pace="],
  ["office.html", "This back office's flow view, replaying kept runs. ?run=squad ?pace="],
  ["world.html", "The baked world. ?overlay=1 ?route=x,y,x,y"],
];

const STATUS: Record<string, string> = {
  approved: "Approved", conditional: "Approved on condition", committee: "Referred to committee", denied: "Denied", refused: "Refused",
};
const bylawName = (n: number | null) => (n === null ? "no bylaw" : n === 0 ? "the covenant" : `Bylaw ${n}`);

// --- what came of it ----------------------------------------------------------

function stamp(v: { status: string; bylaw: number | null; concern?: string | null }, count?: string) {
  const under = v.status === "denied" ? ` under ${bylawName(v.bylaw)}` : "";
  return `<span class="stamp ${v.status}">${STATUS[v.status]}${under}</span>${v.concern ? ` <span class="dim">(${esc(v.concern)})</span>` : ""}${count ? ` <span class="dim">${esc(count)}</span>` : ""}`;
}
const said = (text: string | null | undefined) => `<blockquote>${esc(text ?? "")}</blockquote>`;
const conditionOf = (w: { condition: string; wants: string | null } | null) =>
  w ? `<p><span class="k">Condition</span> ${esc(w.condition)}${w.wants ? ` <span class="dim">(met with: ${esc(w.wants)})</span>` : ""}</p>` : "";

const VOTE = (v: string | null) =>
  v === null ? "struck" : v === "approved" ? "in favour" : v === "conditional" ? "in favour, on condition" : v === "refused" ? "against, as unfit" : v === "against" ? "against, no bylaw" : v === "abstain" ? "abstains" : `against, under ${v === "covenant" ? "the covenant" : `Bylaw ${v.slice(1)}`}`;

const ruled = (r: any) => `${stamp(r.verdict)}${said(r.permit)}${conditionOf(r.written)}`;
const sat = (r: any) => !r ? `<p>No quorum: fewer than three speeches stood. It sits again tomorrow night.</p>`
  : `${stamp(r.verdict, r.verdict.count)}${said(r.minutes.finding ?? r.minutes.outcome)}${conditionOf(r.written)}
    <ul class="votes">${r.minutes.members.map((m: any) => `<li><b>${esc(m.seat)}</b> ${VOTE(m.vote)}</li>`).join("")}</ul>`;
const youSaid = (what: string, text: string, after = "") => `<p class="said-by-you"><span class="k">${what}</span> <q>${esc(text)}</q>${after}</p>`;
const filed = (intent: string, plot: number) => {
  const p = plotById(plot)!;
  return youSaid("You filed", intent, ` <span class="dim">on Plot ${p.id}, ${esc(p.name)}, ${esc(REGIONS[p.region].name)}</span>`);
};
const heard = (h: any) => `${!h.verdict ? `<span class="stamp refused">Not heard</span>` : h.verdict.status === "denied"
  ? `<span class="stamp denied">Dismissed</span> <span class="dim">still under ${bylawName(h.verdict.bylaw)}</span>`
  : `<span class="stamp approved">Allowed</span> ${stamp(h.verdict)}`}${said(h.reply)}${conditionOf(h.written)}`;

function paper(r: { items: { plot: number; other: number | null; line: string; mark: string | null }[]; drafts: { text: string; problems: string[] }[] }) {
  const items = r.items.length
    ? `<ol class="items">${r.items.map((it) => `<li><span class="k">Plot ${it.plot}${it.other !== null ? ` and ${it.other}` : ""}</span>${esc(it.line)}${it.mark ? ` <span class="dim">(leaves ${esc(it.mark)})</span>` : ""}</li>`).join("")}</ol>`
    : `<p>${r.drafts.length ? "No item stood up." : "Nothing's built yet, so there's nothing to report."}</p>`;
  return items + (r.drafts.length ? `<details><summary>The editor's drafts (${r.drafts.length})</summary>${r.drafts.map((d, n) =>
    `<h3>Draft ${n + 1}</h3>${pre(d.text)}${d.problems.length ? `<ul class="problems">${d.problems.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>` : ""}`).join("")}</details>` : "");
}

type What = Flow | "appeal" | "escalate" | "draw" | "gazette" | "squad";
function outcome(what: What, r: any): string {
  switch (what) {
    case "committee": case "escalate": return sat(r);
    case "appeal": return heard(r);
    case "draw": return r.sprite ? sprite(r.sprite) : `<p>No usable sprite after three tries.</p>`;
    case "life": return ruled(r.ruled) + (r.ruled.verdict.status === "committee" ? `<h3>The committee</h3>${sat(r.sat)}` : "");
    case "gazette": return paper(r);
    case "squad": return squadView(r);
  }
}

function sprite({ rows, palette }: { rows: string[]; palette: Record<string, string> }) {
  const c = document.createElement("canvas");
  c.width = Math.max(...rows.map((r) => r.length));
  c.height = rows.length;
  const g = c.getContext("2d")!;
  rows.forEach((r, y) => [...r].forEach((ch, x) => {
    if (ch === "." || !palette[ch]) return;
    g.fillStyle = palette[ch];
    g.fillRect(x, y, 1, 1);
  }));
  return `<img class="sprite" src="${c.toDataURL()}" width="${c.width * 8}" height="${c.height * 8}">`;
}

// --- running something ---------------------------------------------------------

class Refused extends Error {}

/** POST a run, live: each call as it starts and ends goes to onCall; resolves with the whole of it. Throws Refused if
 * there's no back office to ask, anything else if the line dropped mid-run (which is worth asking after). */
async function post(body: object, onCall: (i: number, c: Call) => void): Promise<any> {
  const res = await fetch("/api/backoffice", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, live: true }) });
  if (!res.headers.get("content-type")?.includes("ndjson")) {
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch {
      throw new Refused(text.startsWith("<") ? "No back office here: npm run dev doesn't serve /api (Vercel does). dev/office.html replays kept runs." : `${res.status}: ${text.slice(0, 200)}`);
    }
  }
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += value;
    for (let n = buf.indexOf("\n"); n >= 0; n = buf.indexOf("\n")) {
      const ev = JSON.parse(buf.slice(0, n));
      buf = buf.slice(n + 1);
      if (ev.done) return ev.done;
      onCall(ev.i, ev.call);
    }
  }
  throw new Error("The line dropped.");
}

/** A step's reply, asked after until it's been kept or the deadline passes. */
async function recover(step: string, deadline: number): Promise<any> {
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 3000));
    const res = await fetch(`/api/backoffice?step=${step}`).catch(() => null);
    if (res?.ok) return res.json();
  }
  throw new Error("The line dropped, and the reply never came.");
}

async function copy(button: HTMLElement, what: unknown) {
  await navigator.clipboard.writeText(JSON.stringify(what, null, 2));
  const was = button.textContent;
  button.textContent = "Copied";
  setTimeout(() => (button.textContent = was), 1200);
}

/** A desk's runs, each a step: what came of it, the timeline, and every call, filled in live; kept to copy out whole. */
function runner(out: HTMLElement) {
  const stages = out.querySelector<HTMLElement>(".stages")!;
  let steps: unknown[] = [];
  let session = crypto.randomUUID(); // one case, filing to last appeal, as kept in backoffice_runs
  out.querySelector(".copy-all")!.addEventListener("click", (e) => void copy(e.currentTarget as HTMLElement, { session, steps }));

  // A bar on the timeline opens its call; an answer cut short opens on a click.
  out.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    const b = t.closest<HTMLElement>(".tl-bar");
    if (b) {
      const step = b.closest(".step")!;
      step.querySelector<HTMLDetailsElement>(".talk")!.open = true;
      const c = step.querySelector<HTMLElement>(`[data-call="${b.dataset.i}"]`);
      c?.scrollIntoView({ behavior: "smooth", block: "center" });
      c?.classList.remove("flash");
      void c?.offsetWidth;
      c?.classList.add("flash");
    }
    t.closest(".clamp")?.classList.toggle("open");
  });

  return {
    reset() {
      stages.innerHTML = "";
      steps = [];
      session = crypto.randomUUID();
      out.hidden = false;
    },
    async stage(title: string, what: What, input: Record<string, unknown>, before = ""): Promise<any> {
      stages.querySelectorAll<HTMLDetailsElement>(".talk").forEach((d) => (d.open = false));
      const el = document.createElement("div");
      el.className = "step";
      el.innerHTML = `<h2>${title} <span class="took dim"></span><button class="copy" hidden>copy</button></h2>${before}
        <div class="outcome"></div><div class="tl-wrap"></div>
        <details class="talk"${what === "squad" ? "" : " open"}><summary>Every call <span class="count"></span></summary><div class="calls"></div></details>`;
      stages.append(el);
      const at = (sel: string) => el.querySelector<HTMLElement>(sel)!;
      const t = Date.now();
      const calls: Call[] = [];
      let waiting = "At the desk…";
      const show = (i: number) => {
        const old = at(".calls").querySelector(`[data-call="${i}"]`);
        if (old) old.outerHTML = card(calls[i], i);
        else at(".calls").insertAdjacentHTML("beforeend", card(calls[i], i));
      };
      const paint = () => {
        const going = calls.filter((c) => c && c.ms === undefined).length;
        at(".outcome").innerHTML = `<p class="dim">${waiting} ${Math.round((Date.now() - t) / 1000)}s${calls.length ? `, ${calls.length - going} calls done${going ? `, ${going} going` : ""}` : ""}</p>`;
        at(".tl-wrap").innerHTML = timeline(calls);
        at(".count").textContent = calls.length ? `(${calls.length})` : "";
        calls.forEach((c, i) => c.ms === undefined && show(i));
      };
      paint();
      const tick = setInterval(paint, 1000);
      el.scrollIntoView({ behavior: "smooth", block: "start" });
      const step = crypto.randomUUID();
      try {
        let body: any;
        try {
          body = await post({ what, id: 9999, session, step, ...input }, (i, c) => ((calls[i] = c), show(i)));
        } catch (e) {
          if (e instanceof Refused) throw e;
          // The line dropped (a phone puts a backgrounded tab to sleep), but the run carries on and is kept: ask after it.
          waiting = "The line dropped; waiting on the reply…";
          body = await recover(step, t + 5 * 60_000);
        }
        clearInterval(tick);
        const kept = { title, what, input, ...body };
        steps.push(kept);
        calls.splice(0, calls.length, ...(body.calls ?? []));
        at(".copy").hidden = false;
        at(".copy").addEventListener("click", () => void copy(at(".copy"), kept));
        at(".outcome").innerHTML = body.error ? `<p class="problem">${esc(body.error)}</p>` : outcome(what, body.result);
        at(".took").textContent = `${secs(body.ms)}, ${calls.length} calls${body.run ? `, run ${body.run}` : ""}`;
        at(".tl-wrap").innerHTML = timeline(calls);
        at(".count").textContent = `(${calls.length})`;
        at(".calls").innerHTML = calls.map((c, i) => card(c, i)).join("") || `<p class="dim">No models were asked.</p>`;
        return body.error ? undefined : body.result;
      } catch (e) {
        at(".outcome").innerHTML = `<p class="problem">${esc(e instanceof Error ? e.message : e)}</p>`;
      } finally {
        clearInterval(tick);
      }
    },
  };
}

// --- the panel ----------------------------------------------------------------

let panel: HTMLElement | null = null;
let pick: (tab: Tab) => void = () => {};

/** Open the back office, or close it if it's open; given a tab, open at it. Starts on the given plot. */
export function backoffice(plot: number, tab?: string) {
  if (!panel) panel = mount(plot);
  if (tab && tab in TABS) pick(tab), (panel.hidden = false);
  else panel.hidden = !panel.hidden;
}

/** The commons with every plot lit, to pick one from: hovered, it says what it is; clicked, it's the one. */
function picker(el: HTMLElement, first: number, card: HTMLElement) {
  const c = el.querySelector("canvas")!;
  const g = c.getContext("2d")!;
  let chosen = first;
  let hover: number | null = null;
  const cells = (p: PlotDef) => [...p.mask].flatMap((m, i) => (m === "#" ? [[i % p.w, Math.floor(i / p.w)]] : []));
  const edge = (p: PlotDef, x: number, y: number) =>
    [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => p.mask[(y + dy) * p.w + x + dx] !== "#" || x + dx < 0 || x + dx >= p.w);

  function paint() {
    g.drawImage(mapGround(), 0, 0);
    g.fillStyle = "#1b262266";
    g.fillRect(0, 0, MAP_W, MAP_H);
    for (const p of PLOTS) {
      const lit = p.id === chosen ? "#ffe9a8dd" : p.id === hover ? "#fffdf3aa" : "#fffdf344";
      for (const [x, y] of cells(p)) {
        g.fillStyle = (p.id === chosen || p.id === hover) && edge(p, x, y) ? "#402e3a" : lit;
        g.fillRect(p.x + x, p.y + y, 1, 1);
      }
    }
    const p = plotById(hover ?? chosen)!;
    const r = REGIONS[p.region];
    card.innerHTML = `<h3>${hover !== null && hover !== chosen ? "" : "Chosen: "}Plot ${p.id}, ${esc(p.name)} <span class="dim">on ${esc(r.name)}</span></h3>
      <p class="dim">${esc(r.blurb)}</p><ul>${p.particulars.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`;
  }
  const at = (e: MouseEvent) => {
    const b = c.getBoundingClientRect();
    return plotAt(Math.floor(((e.clientX - b.left) / b.width) * MAP_W), Math.floor(((e.clientY - b.top) / b.height) * MAP_H));
  };
  c.addEventListener("mousemove", (e) => {
    const id = at(e)?.id ?? null;
    if (id !== hover) (hover = id), paint();
  });
  c.addEventListener("mouseleave", () => ((hover = null), paint()));
  c.addEventListener("click", (e) => {
    const p = at(e);
    if (p) (chosen = p.id), paint();
  });
  paint();
  return () => chosen;
}

const radios = (name: string, options: Record<string, readonly [string, string]>, on: string) => `<div class="flows">${Object.entries(options).map(([k, [label, blurb]]) =>
  `<label class="flow"><input type="radio" name="${name}" value="${k}"${k === on ? " checked" : ""}><b>${label}</b><span>${blurb}</span></label>`).join("")}</div>`;
const out = (extra = "") => `<div class="out" hidden><button class="copy-all">Copy JSON</button><div class="stages"></div>${extra}</div>`;

const STYLE = `
  #dev { position: fixed; top: 12px; right: 12px; bottom: 12px; width: min(980px, calc(100vw - 24px)); box-sizing: border-box; container-type: inline-size;
         overflow-y: auto; z-index: 50; padding: 0 28px 48px; font-size: 14px; line-height: 1.5; }
  #dev > header { position: sticky; top: 0; z-index: 3; background: #fffdf3; margin: 0 -28px; padding: 16px 28px 0; border-bottom: 2px solid #402e3a; }
  #dev h1 { font-size: 18px; margin: 0; } #dev h1 + p { margin: 0 0 10px; }
  #dev nav { display: flex; gap: 4px; flex-wrap: wrap; margin-bottom: -2px; }
  #dev nav button { margin: 0; padding: 5px 14px; box-shadow: none; background: #f3ead0; border-bottom: 0; color: #7a6a8a; }
  #dev nav button[aria-selected="true"] { background: #fffdf3; color: #402e3a; position: relative; top: 0; padding-bottom: 7px; }
  #dev nav button:active { transform: none; }
  #dev .tab { padding-top: 18px; }
  #dev .intro { margin: 0 0 16px; color: #7a6a8a; max-width: 62ch; }
  #dev section h3, #dev .tab > h3 { margin: 16px 0 6px; }
  #dev h2 { margin-bottom: 10px; }
  #dev h3 { margin: 12px 0 4px; }
  #dev textarea, #dev input:not([type]), #dev select { font: inherit; border: 2px solid #402e3a; background: #fbf4dc; padding: 4px 8px; }
  #dev textarea { display: block; width: 100%; box-sizing: border-box; padding: 8px 10px; resize: vertical; }
  #dev .picker { display: grid; grid-template-columns: minmax(0, 1fr) 250px; gap: 14px; align-items: start; }
  @container (max-width: 640px) { #dev .picker { grid-template-columns: 1fr; } }
  #dev .picker canvas { display: block; width: 100%; image-rendering: pixelated; cursor: pointer; border: 2px solid #402e3a; }
  #dev .picker .card h3 { margin: 0; text-transform: none; letter-spacing: 0; font-size: 14px; color: inherit; }
  #dev .picker .card ul { margin: 6px 0 0; padding-left: 18px; }
  #dev .flows { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 10px; margin-bottom: 14px; }
  #dev .flow { position: relative; border: 2px solid #c9b88f; padding: 8px 12px; cursor: pointer; }
  #dev .flow:has(input:checked) { border-color: #402e3a; background: #ffe9a8; box-shadow: 2px 2px 0 #402e3a; }
  #dev .flow input { position: absolute; opacity: 0; pointer-events: none; }
  #dev .flow b { display: block; } #dev .flow span { display: block; font-size: 12px; color: #7a6a8a; line-height: 1.35; }
  #dev .knobs { display: flex; flex-wrap: wrap; gap: 8px 22px; align-items: center; margin-top: 12px; }
  #dev .chips { display: inline-flex; flex-wrap: wrap; gap: 4px; }
  #dev .chip { border: 2px solid #c9b88f; padding: 1px 8px 1px 6px; cursor: pointer; user-select: none; }
  #dev .chip:has(input:checked) { border-color: #402e3a; background: #fffaf0; }
  #dev .chip:not(:has(input:checked)) { opacity: .5; text-decoration: line-through; }
  #dev .chip input { display: none; }
  #dev .go { margin-top: 12px; padding: 8px 26px; font-size: 15px; }
  #dev .act { margin-left: 14px; cursor: pointer; } #dev .act input { vertical-align: middle; }
  #dev .dim, #dev .k { color: #8a7a98; } #dev .k { margin-right: 6px; }
  #dev blockquote { margin: 10px 0 14px; padding: 10px 14px; background: #fbf4dc; border: 1px dashed #c9b88f; white-space: pre-wrap; }
  #dev .stamp { display: inline-block; padding: 1px 8px; border: 2px solid; font-weight: bold; font-size: 12px; text-transform: uppercase; letter-spacing: .06em; }
  #dev .stamp.approved, #dev .stamp.conditional { color: #3d7a3a; }
  #dev .stamp.denied, #dev .stamp.refused { color: #b5404f; }
  #dev .stamp.committee { color: #b07a1e; }
  #dev .out { margin-top: 26px; }
  #dev .step, #dev .msg { scroll-margin-top: 150px; }
  #dev .step { margin-top: 32px; padding-top: 20px; border-top: 2px dashed #c9b88f; }
  #dev .step:first-child { margin-top: 0; padding-top: 0; border-top: 0; }
  #dev .said-by-you { margin: 0 0 12px; font-size: 15px; }
  #dev .reply { margin-top: 32px; padding: 16px 18px; border: 2px solid #402e3a; background: #fff4c9; }
  #dev .reply textarea { margin-top: 8px; background: #fffdf3; }
  #dev .closed { margin-top: 28px; font-style: italic; }
  #dev .votes { margin: 0; padding-left: 18px; }
  #dev .items li { margin-bottom: 6px; }
  #dev .copy-all { float: right; margin-top: 0; } #dev .copy { font-size: 12px; margin-left: 8px; vertical-align: middle; }
  #dev .talk > summary { font-weight: bold; }
  #dev details { margin-top: 8px; } #dev summary { cursor: pointer; color: #8a7a98; }
  #dev pre { white-space: pre-wrap; word-break: break-word; font-size: 12px; background: #fbf4dc; border: 1px dashed #c9b88f;
             padding: 8px 10px; margin: 4px 0; max-height: 360px; overflow-y: auto; }
  #dev dt { font-weight: bold; margin-top: 8px; } #dev dd { margin: 0 0 0 12px; } #dev dd ul { margin: 2px 0; padding-left: 18px; }
  #dev .sprite { image-rendering: pixelated; background: #8ec572; padding: 8px; margin: 10px 0; }
  #dev .pages { padding-left: 0; list-style: none; } #dev .pages li { margin: 6px 0; } #dev .pages a { font-weight: bold; color: #402e3a; margin-right: 8px; }
  #dev code { background: #f3ead0; padding: 0 3px; }
`;

function mount(first: number): HTMLElement {
  const style = document.createElement("style");
  style.textContent = STYLE + FLOW_STYLE;
  document.head.append(style);

  const saved = JSON.parse(localStorage.getItem("the_commons:squad") ?? "{}") as { mode?: Mode; skip?: string[]; rounds?: number; writer?: string };
  const panel = document.createElement("div");
  panel.id = "dev";
  panel.className = "paper";
  panel.hidden = true;
  const intro = (tab: Tab) => `<p class="intro">${TABS[tab][1]}</p>`;
  panel.innerHTML = `<header>
      <button class="close" aria-label="Close">×</button>
      <h1>Back office</h1>
      <p class="dim">Dry runs: nothing here is written to the commons. Every run is kept, every call with it, for <code>npm run runs</code>.</p>
      <nav>${Object.entries(TABS).map(([k, [label]]) => `<button data-tab="${k}">${label}</button>`).join("")}</nav>
    </header>
    <section class="tab" data-tab="desk">
      ${intro("desk")}
      ${radios("flow", FLOWS, "life")}
      <div class="picker"><canvas width="${MAP_W}" height="${MAP_H}"></canvas><div class="card"></div></div>
      <h3>The filing</h3>
      <textarea name="intent" rows="2" maxlength="120" placeholder="a bench, for looking at the pond with"></textarea>
      <button class="go">Run</button>
      <label class="act"><input type="checkbox" name="act"> Act out the committee</label>
      ${out(`<div class="reply" hidden>
        <h2 class="to"></h2>
        <p class="why dim"></p>
        <textarea name="plea" rows="3" placeholder="it's a very small moat, more of a puddle really"></textarea>
        <button class="send">Send</button>
      </div>`)}
      <p class="closed dim" hidden></p>
    </section>
    <section class="tab" data-tab="drawing">
      ${intro("drawing")}
      <textarea name="label" rows="1" maxlength="80" placeholder="a bird bath"></textarea>
      <button class="go">Draw it</button>
      ${out()}
    </section>
    <section class="tab" data-tab="gazette">
      ${intro("gazette")}
      <button class="go">Write today's paper</button>
      ${out()}
    </section>
    <section class="tab" data-tab="squad">
      ${intro("squad")}
      ${radios("mode", MODES, saved.mode ?? "table")}
      <textarea name="prompt" rows="4" maxlength="4000" placeholder="Is a hot dog a sandwich? Settle it."></textarea>
      <div class="knobs">
        <span><span class="k">In the squad</span><span class="chips">${SQUAD.map((m) =>
          `<label class="chip"><input type="checkbox" name="member" value="${m}"${saved.skip?.includes(m) ? "" : " checked"}>${dot(m)}${esc(who(m).name)}</label>`).join("")}</span></span>
        <label><span class="k rounds"></span><select name="rounds">${[1, 2, 3].map((n) => `<option${n === (saved.rounds ?? 2) ? " selected" : ""}>${n}</option>`).join("")}</select></label>
        <label class="writer"><span class="k">Written up by</span><select name="writer">${WRITERS.map((m) =>
          `<option value="${m}"${m === (saved.writer ?? WRITERS[0]) ? " selected" : ""}>${esc(who(m).name)}</option>`).join("")}</select></label>
      </div>
      <button class="go">Ask the squad</button>
      ${out()}
    </section>
    ${TABS.pages ? `<section class="tab" data-tab="pages">
      ${intro("pages")}
      <ul class="pages">${PAGES.map(([href, blurb]) => `<li><a href="/dev/${href}" target="_blank">${href}</a><span class="dim">${esc(blurb)}</span></li>`).join("")}</ul>
      <p>The whole app offline: <code>FAKE=1 npm run dev</code>, then <a href="/?at=12">/?at=12</a> (knobs in dev/fakenet.ts). Screenshots as a phone: <code>node scripts/shot.mjs</code>.</p>
    </section>` : ""}`;
  document.body.append(panel);

  const field = <T extends HTMLElement = HTMLInputElement>(name: string) => panel.querySelector<T>(`[name=${name}]`)!;
  const $ = (sel: string) => panel.querySelector<HTMLElement>(sel)!;
  const section = (tab: Tab) => $(`section[data-tab=${tab}]`);
  const checked = (name: string) => panel.querySelector<HTMLInputElement>(`[name=${name}]:checked`)!.value;

  // --- tabs
  let tab: Tab = "desk";
  pick = (t: Tab) => {
    tab = t;
    panel.querySelectorAll<HTMLElement>("section.tab").forEach((s) => (s.hidden = s.dataset.tab !== t));
    panel.querySelectorAll<HTMLElement>("nav button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === t)));
    localStorage.setItem("the_commons:office", t);
  };
  panel.querySelectorAll<HTMLElement>("nav button").forEach((b) => b.addEventListener("click", () => pick(b.dataset.tab!)));
  const last = localStorage.getItem("the_commons:office");
  pick(last && last in TABS ? last : "desk");

  let busy = false;

  // --- Gary's desk
  const desk = runner($("[data-tab=desk] .out"));
  const chosen = picker($(".picker"), first, $(".picker .card"));

  // The case, while it's open to appeal: what it's denied under (or that it was refused), and what's been said.
  // Denied, it's two pleas to Gary, then a third to the committee; refused, Gary won't hear it, so straight to the committee.
  let open: {
    intent: string; plot: number; bylaw: number | null; refused: boolean; exchange: { plea: string; reply: string | null }[]; finding?: string; said?: Record<string, string>;
  } | null = null;

  // A sitting that came back can be acted out in the chamber (src/chamber.ts) before you read it here.
  const act = field("act");
  act.checked = localStorage.getItem("the_commons:act") === "1";
  act.addEventListener("change", () => localStorage.setItem("the_commons:act", act.checked ? "1" : "0"));
  async function chamber(r: any, intent: string, plot: number, plea?: string) {
    if (!act.checked || !r?.minutes) return;
    const { chamber } = await import("./chamber.ts");
    await chamber({ intent, plot, minutes: r.minutes, plea, condition: () => r.written?.condition });
  }

  /** Where the case stands: open to a plea (to Gary, or against the committee), or closed. */
  function standing(why?: string) {
    const n = open?.exchange.length ?? 0;
    $(".reply").hidden = !open;
    $(".closed").hidden = !!open || !why;
    $(".closed").textContent = why ?? "";
    if (!open) return;
    $(".to").textContent = open.finding ? "Final appeal, against the committee" : open.refused ? "Appeal, to the committee" : n < 2 ? `Appeal ${n + 1} of 2, to Gary` : "Appeal, to the committee";
    $(".why").textContent = open.finding ? "The committee has ruled on appeal. One last plea, and that's final."
      : open.refused ? "Refused as unfit. Gary won't hear an appeal himself, so this goes straight to the committee."
      : n === 2 ? "Gary's dismissed it twice. This goes to the committee."
      : `Denied under ${bylawName(open.bylaw)}. Write back to make your case.${n === 1 ? " If this is dismissed too, the next goes to the committee." : ""}`;
    field<HTMLTextAreaElement>("plea").focus({ preventScroll: true });
  }

  /** Denied or refused: open to appeal. */
  const settle = (v: { status: string; bylaw: number | null } | undefined, intent: string, plot: number) => {
    const against = v?.status === "denied" || v?.status === "refused";
    open = against ? { intent, plot, bylaw: v.bylaw, refused: v.status === "refused", exchange: [] } : null;
    standing();
  };

  async function file() {
    const f = checked("flow") as Flow;
    const intent = field<HTMLTextAreaElement>("intent").value.trim();
    const plot = chosen();
    open = null;
    if (!intent) return standing("Write a filing first.");
    desk.reset();
    standing();
    const r = await desk.stage(f === "life" ? "Gary rules" : "The committee", f, { intent, plot }, filed(intent, plot));
    await chamber(f === "life" ? r?.sat : r, intent, plot);
    if (r) settle(f === "life" ? (r.sat?.verdict ?? r.ruled.verdict) : r.verdict, intent, plot);
  }

  async function send() {
    const plea = field<HTMLTextAreaElement>("plea").value.trim();
    if (busy || !open || !plea) return;
    const c = open;
    busy = true;
    field<HTMLTextAreaElement>("plea").value = "";
    $(".reply").hidden = true;
    const base = () => ({ intent: c.intent, plot: c.plot, bylaw: c.bylaw, refused: c.refused, earlier: c.exchange });
    const close = (why: string) => ((open = null), standing(why));
    const pleaded = youSaid("You wrote", plea);

    /** The committee hears it on appeal; against them, one plea more. */
    async function upstairs() {
      const sat = await desk.stage("The committee, on appeal", "escalate", base(), pleaded);
      await chamber(sat, c.intent, c.plot, c.exchange.at(-1)?.plea);
      if (sat === undefined) return close("Something went wrong at the desk.");
      if (!sat) return close("No quorum, so it'd sit again tomorrow night. The case is closed here.");
      if (sat.verdict.status !== "denied" && sat.verdict.status !== "refused") return close("Allowed on appeal. The case is closed.");
      c.finding = sat.minutes.finding ?? sat.minutes.outcome;
      c.said = Object.fromEntries(sat.minutes.members.filter((m: { speech: string | null }) => m.speech).map((m: { seat: string; speech: string }) => [m.seat, m.speech]));
      standing();
    }

    if (c.finding) {
      const sat = await desk.stage("Final appeal, to the committee", "escalate", { ...base(), against: { finding: c.finding, plea, said: c.said } }, pleaded);
      await chamber(sat, c.intent, c.plot, plea);
      close("That was final.");
    } else if (c.refused || c.exchange.length === 2) {
      c.exchange.push({ plea, reply: null });
      await upstairs();
    } else {
      const h = await desk.stage(`Appeal ${c.exchange.length + 1} to Gary`, "appeal", { ...base(), plea }, pleaded);
      if (!h) close("Something went wrong at the desk.");
      else if (!h.ok) close("Gary won't hear it. That's the end of it.");
      else if (h.verdict.status !== "denied") close("Allowed. The case is closed.");
      else {
        c.exchange.push({ plea, reply: h.reply });
        c.bylaw = h.verdict.bylaw;
        standing();
      }
    }
    busy = false;
  }

  // --- drawing, the gazette
  const drawing = runner($("[data-tab=drawing] .out"));
  async function draw() {
    const label = field<HTMLTextAreaElement>("label").value.trim();
    if (!label) return field("label").focus();
    drawing.reset();
    await drawing.stage("Drawn", "draw", { label }, youSaid("You named", label));
  }
  const gazette = runner($("[data-tab=gazette] .out"));
  async function paperRun() {
    gazette.reset();
    await gazette.stage("Today's paper", "gazette", {});
  }

  // --- the squad
  const squad = runner($("[data-tab=squad] .out"));
  const knobs = () => ({
    mode: checked("mode") as Mode,
    skip: [...panel.querySelectorAll<HTMLInputElement>("[name=member]:not(:checked)")].map((i) => i.value),
    rounds: Number(field<HTMLSelectElement>("rounds").value),
    writer: field<HTMLSelectElement>("writer").value,
  });
  const refit = () => {
    const k = knobs();
    $(".knobs .rounds").textContent = k.mode === "gauntlet" ? "Trials, at most" : k.mode === "both" ? "Rounds or trials, at most" : "Rounds, at most";
    $(".knobs .writer").hidden = k.mode === "gauntlet";
    localStorage.setItem("the_commons:squad", JSON.stringify(k));
  };
  section("squad").addEventListener("change", refit);
  refit();
  async function ask() {
    const prompt = field<HTMLTextAreaElement>("prompt").value.trim();
    const { mode, ...k } = knobs();
    if (!prompt) return field("prompt").focus();
    squad.reset();
        const asked = youSaid("You asked", prompt);
    const run = (m: "table" | "gauntlet") => squad.stage(MODES[m][0], "squad", { prompt, mode: m, ...k }, asked);
    await Promise.all(mode === "both" ? [run("table"), run("gauntlet")] : [run(mode)]);
  }

  // --- going
  const go: Record<string, () => Promise<unknown>> = { desk: file, drawing: draw, gazette: paperRun, squad: ask };
  const run = async (t: Tab) => {
    if (busy || !go[t]) return;
    busy = true;
    try { await go[t](); } finally { busy = false; }
  };
  panel.querySelectorAll<HTMLElement>("section.tab .go").forEach((b) => b.addEventListener("click", () => void run(b.closest<HTMLElement>("section")!.dataset.tab!)));
  $(".send").addEventListener("click", send);
  panel.addEventListener("keydown", (e) => {
    if (e.key === "Escape") return void (panel.hidden = true);
    if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey)) return;
    void ((e.target as HTMLElement).getAttribute("name") === "plea" ? send() : run(tab));
  });
  $(".close").addEventListener("click", () => (panel.hidden = true));
  return panel;
}
