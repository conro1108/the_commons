// How a back office run got where it did, drawn: who each model is (name,
// vendor, colour), the swimlane timeline of every call (a lane a model, a bar a
// call, live ones still growing), the call cards (what it was given, what came
// back, Jev's picks with their odds), and the squad's two orchestrations as
// flows (the round table's rounds; the gauntlet's heats and trials). HTML
// strings only; src/backoffice.ts mounts them. Look at it offline: dev/office.html.

// Mirrors Call in api/gary.ts.
export interface Call { step: string; model: string; sent: any; got?: any; reasoning?: string; t?: number; ms?: number; error?: string }

export const MODELS: Record<string, { name: string; vendor: string; colour: string }> = {
  "typesafe-ai/jev": { name: "Jev", vendor: "Typesafe", colour: "#b07a1e" },
  "anthropic/claude-haiku-5.5": { name: "Haiku", vendor: "Anthropic", colour: "#c8693a" },
  "anthropic/claude-sonnet-5.5": { name: "Sonnet", vendor: "Anthropic", colour: "#8c3d22" },
  "zai/glm-5.3-flash": { name: "GLM", vendor: "Z.ai", colour: "#3a6ca6" },
  "deepseek/deepseek-v4.1-flash": { name: "DeepSeek", vendor: "DeepSeek", colour: "#5a4eae" },
  "openai/gpt-6-luna": { name: "GPT Luna", vendor: "OpenAI", colour: "#2b8768" },
  "alibaba/qwen3.8-flash": { name: "Qwen", vendor: "Alibaba", colour: "#ad4589" },
};
/** The squad as api/backoffice.ts has it (COMMITTEE's models in api/gary.ts), to leave some out; the writers it allows. */
export const SQUAD = ["anthropic/claude-haiku-5.5", "zai/glm-5.3-flash", "deepseek/deepseek-v4.1-flash", "openai/gpt-6-luna", "alibaba/qwen3.8-flash"];
export const WRITERS = ["anthropic/claude-sonnet-5.5", ...SQUAD];

const JEV = "typesafe-ai/jev";
export const who = (model: string) => MODELS[model] ?? { name: model.split("/").pop()!, vendor: model.split("/")[0], colour: "#7a6a8a" };
export const esc = (s: unknown) => String(s).replace(/[&<>"]/g, (c) => `&${{ "&": "amp", "<": "lt", ">": "gt", '"': "quot" }[c]};`);
export const pct = (p: number) => `${Math.round(p * 100)}%`;
export const secs = (ms?: number) => (ms === undefined ? "" : `${(ms / 1000).toFixed(1)}s`);
export const pre = (v: unknown) => `<pre>${esc(typeof v === "string" ? v : JSON.stringify(v, null, 2))}</pre>`;
export const dot = (model: string) => `<i class="dot" style="background:${who(model).colour}"></i>`;
export const named = (model: string) => `${dot(model)}<b>${esc(who(model).name)}</b>`;
/** A probability as a little bar, red past the line when that's bad. */
export const bar = (p: number, bad = false) => `<span class="pbar${bad && p > 0.5 ? " bad" : ""}"><i style="width:${Math.round(p * 100)}%"></i></span>`;
const odds = (p: number, bad = false) => `<span class="odds">${bar(p, bad)}${pct(p)}</span>`;

/** Just enough markdown to read an answer: code, bold, italics, headings. The rest keeps its lines. */
export function md(s: unknown): string {
  return String(s ?? "").split(/```[^\n]*\n?/).map((part, k) => k % 2
    ? `<pre class="code">${esc(part.replace(/\n$/, ""))}</pre>`
    : esc(part)
      .replace(/`([^`\n]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>")
      .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s.,;:!?)]|$)/g, "$1<i>$2</i>")
      .replace(/^#{1,6}\s+(.*)$/gm, "<b>$1</b>"),
  ).join("");
}

// --- the timeline ---------------------------------------------------------------

const STEPS = [1, 2, 5, 10, 15, 20, 30, 60, 120, 300, 600];

/** Every call on a lane by model, laid against the clock; overlapping calls stack. Old runs, with no start times, are laid end to end. */
export function timeline(calls: (Call | undefined)[], now = Date.now()): string {
  const all = calls.flatMap((c, i) => (c ? [{ c, i }] : []));
  if (!all.length) return "";
  const timed = all.every(({ c }) => c.t !== undefined);
  let cursor = 0;
  const spans = all.map(({ c, i }) => {
    const t0 = timed ? c.t! : cursor;
    if (!timed) cursor += c.ms ?? 0;
    return { c, i, t0, t1: c.ms !== undefined ? t0 + c.ms : Math.max(now, t0 + 1) };
  });
  const start = Math.min(...spans.map((s) => s.t0));
  const span = Math.max(1000, Math.max(...spans.map((s) => s.t1)) - start);
  const x = (t: number) => ((t - start) / span) * 100;

  const lanes = new Map<string, (typeof spans[number] & { row: number })[]>();
  for (const s of spans) {
    const lane = lanes.get(s.c.model) ?? [];
    const ends: number[] = [];
    for (const o of lane) ends[o.row] = Math.max(ends[o.row] ?? 0, o.t1);
    let row = ends.findIndex((e) => e <= s.t0);
    if (row < 0) row = ends.length;
    lane.push({ ...s, row });
    lanes.set(s.c.model, lane);
  }
  // Jev's lane on top: he's who runs it.
  const order = [...lanes].sort(([a], [b]) => Number(b === JEV) - Number(a === JEV));
  const step = (STEPS.find((s) => span / 1000 / s <= 8) ?? 1200) * 1000;
  const ticks = Array.from({ length: Math.floor(span / step) + 1 }, (_, k) => k * step);

  return `<div class="tl">
    <div class="tl-axis">${ticks.map((t) => `<span style="left:${(t / span) * 100}%">${t / 1000}s</span>`).join("")}</div>
    <div class="tl-grid">${ticks.map((t) => `<i style="left:${(t / span) * 100}%"></i>`).join("")}</div>
    ${order.map(([model, lane]) => `<div class="tl-lane" style="--rows:${Math.max(...lane.map((s) => s.row)) + 1}">
      <div class="tl-name">${named(model)}<small>${esc(who(model).vendor)}</small></div>
      <div class="tl-track">${lane.map((s) => `<button class="tl-bar${s.c.ms === undefined ? " live" : ""}${s.c.error ? " err" : ""}" data-i="${s.i}"
        style="left:${x(s.t0)}%;width:${Math.max(0.4, x(s.t1) - x(s.t0))}%;--r:${s.row};background-color:${who(model).colour}"
        title="${esc(s.c.step)} · ${s.c.ms === undefined ? "still going" : secs(s.c.ms)}">${esc(s.c.step)}</button>`).join("")}</div>
    </div>`).join("")}
  </div>`;
}

// --- a call ---------------------------------------------------------------------

/** Jev's picks: each choice with its odds and runners-up, each yes/no with its odds. */
function picks(got: Record<string, any>) {
  return `<div class="picks">${Object.entries(got).map(([k, a]) => {
    if (a?.type === "boolean") return `<span class="k">${esc(k)}</span><span>${a.probability > 0.5 ? "<b>yes</b>" : "no"}</span>${odds(a.probability)}`;
    if (a?.type === "score") return `<span class="k">${esc(k)}</span><span><b>${esc(a.score)}</b></span><span></span>`;
    const p = a?.probabilities?.[a.choice];
    const rest = Object.entries((a?.probabilities ?? {}) as Record<string, number>)
      .filter(([c, q]) => c !== a.choice && q >= 0.05).sort((x, y) => y[1] - x[1]).map(([c, q]) => `${esc(c)} ${pct(q)}`);
    return `<span class="k">${esc(k)}</span><span><b>${esc(a?.choice)}</b></span><span>${p !== undefined ? odds(p) : ""}${rest.length ? ` <span class="dim">${rest.join(", ")}</span>` : ""}</span>`;
  }).join("")}</div>`;
}

function questions(qs: Record<string, any>) {
  return `<dl>${Object.entries(qs).map(([k, q]) => `<dt>${esc(k)} <span class="dim">${esc(q.type)}</span></dt>
    <dd>${esc(q.instructions)}${q.criteria ? `<ul>${Object.entries(q.criteria).map(([c, d]) => `<li><b>${esc(c)}</b> ${c === d || d === null ? "" : esc(d)}</li>`).join("")}</ul>` : ""}</dd>`).join("")}</dl>`;
}

/** One call: who, what came back (or that it's still going), its reasoning, and what it was given. */
export function card(c: Call, i: number, now = Date.now()): string {
  const m = who(c.model);
  const writes = typeof c.sent?.system === "string";
  const body = c.error ? `<p class="problem">${esc(c.error)}</p>`
    : c.ms === undefined ? `<p class="dim thinking">Thinking… ${c.t ? secs(now - c.t) : ""}</p>`
    : c.got === undefined ? `<p class="dim">No answer.</p>`
    : writes ? `<div class="said md">${md(c.got)}</div>` : picks(c.got);
  const given = writes
    ? `<h3>System</h3>${pre(c.sent.system)}<h3>Prompt</h3>${pre(c.sent.prompt)}`
    : `<h3>State</h3>${pre(c.sent?.state)}<h3>Questions</h3>${questions(c.sent?.questions ?? {})}`;
  return `<div class="msg ${writes ? "writes" : "asks"}" data-call="${i}" style="--c:${m.colour}">
    <div class="who"><span>${named(c.model)} <span class="dim">${esc(m.vendor)} · ${esc(c.step)}</span></span><span class="dim">${secs(c.ms)}</span></div>
    ${body}
    ${c.reasoning ? `<details><summary>Its reasoning</summary>${pre(c.reasoning)}</details>` : ""}
    <details><summary>What it was given</summary>${given}</details>
  </div>`;
}

// --- the squad ------------------------------------------------------------------

type Answer = { model: string; text: string | null; error?: string; letter?: string; sound?: number; agrees?: number };
type Checked = { text: string; checks: Record<string, number>; problems: string[] };

const node = (title: string, body: string, kind = "") => `<div class="node ${kind}"><h4>${title}</h4>${body}</div>`;
const checks = (c: Checked) => `<span class="checks">${Object.entries(c.checks).map(([k, p]) =>
  `<span class="${p > 0.5 ? "fails" : ""}">${esc(k)} ${odds(p, true)}</span>`).join("")}</span>`;

function answer(a: Answer, o: { picked?: boolean; odds?: number; out?: boolean } = {}) {
  const meta = [
    a.sound !== undefined && `<span>sound</span>${odds(a.sound)}`,
    a.agrees !== undefined && `<span>with most</span>${odds(a.agrees)}`,
    o.odds !== undefined && `<span>best</span>${odds(o.odds)}`,
  ].filter(Boolean).join("");
  const struck = !a.text || (a.sound !== undefined && a.sound <= 0.5);
  return `<div class="ans${o.picked ? " picked" : ""}${struck ? " struck" : ""}${o.out ? " out" : ""}" style="--c:${who(a.model).colour}">
    <div class="ans-head">${named(a.model)}${a.letter ? ` <span class="dim">answer ${a.letter}</span>` : ""}${o.picked ? `<span class="crown">${o.out === false ? "champion" : "Jev's pick"}</span>` : ""}</div>
    ${meta ? `<div class="ans-meta">${meta}</div>` : ""}
    ${a.text ? `<div class="md clamp" title="Click to read it all">${md(a.text)}</div>` : `<p class="problem">${esc(a.error ?? "No answer.")}</p>`}
  </div>`;
}

function readIt(r: any) {
  const kinds = Object.entries(r.kinds as Record<string, number>).filter(([, p]) => p >= 0.05).sort((a, b) => b[1] - a[1]);
  return node(`${named("typesafe-ai/jev")} reads the prompt`, `<div class="line">
    <span>${kinds.map(([k, p], n) => (n ? `<span class="dim">${esc(k)} ${pct(p)}</span>` : `a <b>${esc(k)}</b> prompt ${odds(p)}`)).join(" ")}</span>
    <span>think hard? <b>${r.hard > 0.5 ? "yes" : "no"}</b> ${odds(r.hard)}</span>
    <span>→ everyone on <b>${esc(r.effort)}</b> effort</span></div>`, "jev");
}

function table(r: any) {
  const rounds = (r.rounds as any[]).map((round, n, all) => {
    const next = n < all.length - 1;
    const verdict = round.split === null
      ? `<p class="then">A ${esc(r.kind)} prompt, where variety's no fault: no second round. → written up</p>`
      : `<p class="then">${named("typesafe-ai/jev")} split on substance? <b>${round.split > 0.5 ? "yes" : "no"}</b> ${odds(round.split)}
         → ${next ? `round ${n + 2}, each shown the others` : round.split > 0.5 ? "out of rounds, written up as it stands" : "written up"}</p>`;
    return node(n ? `Round ${n + 1}: again, having seen the others` : "Round 1: everyone answers, apart",
      `<div class="grid">${round.answers.map((a: Answer) => answer(a, { picked: a.model === round.best, odds: round.odds[a.model] })).join("")}</div>${verdict}`);
  });
  const drafts = (r.drafts as Checked[]).map((d, n) => `<div class="draft${d.problems.length ? " sent-back" : ""}">
    <div class="line"><b>Draft ${n + 1}</b> ${checks(d)} <span>→ ${d.problems.length ? (n < r.drafts.length - 1 ? "sent back" : "stands, flagged") : "passes"}</span></div>
    ${d.problems.length ? `<ul class="problems">${d.problems.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>` : ""}
    ${n < r.drafts.length - 1 ? `<details><summary>Read it</summary><div class="md">${md(d.text)}</div></details>` : ""}
  </div>`).join("");
  return [...rounds, node(`${named(r.writer)} writes it up; ${named("typesafe-ai/jev")} checks it`, drafts)];
}

function bracket(r: any) {
  const entrant = (m: string, h: any) => `<div class="ent${h.winner === m ? " win" : ""}">${named(m)}${h.b ? odds(h.odds[m] ?? 0) : ""}</div>`;
  return `<div class="bracket">${(r.heats as any[][]).map((heat, n, all) => `<div class="heat">
      <h5>${n === all.length - 1 ? "Final" : `Heat ${n + 1}`}</h5>
      ${heat.map((h) => `<div class="match">${entrant(h.a, h)}${h.b ? entrant(h.b, h) : `<div class="ent bye">bye</div>`}</div>`).join("")}
    </div>`).join("")}
    <div class="heat"><h5>Champion</h5><div class="match"><div class="ent win champ">${named(r.champion)}</div></div></div>
  </div>`;
}

function gauntlet(r: any) {
  const trials = (r.trials as any[]).map((t, n) => {
    const objs = (t.objections as any[]).map((o) => {
      const nothing = o.text && !o.letter;
      const tags = [
        o.lands !== undefined && `<span>lands?</span>${odds(o.lands)}`,
        o.met !== undefined && `<span>met?</span>${odds(o.met)}`,
      ].filter(Boolean).join("");
      return `<div class="obj${o.lands > 0.5 ? " lands" : ""}${nothing || !o.text ? " quiet" : ""}" style="--c:${who(o.model).colour}">
        <div class="ans-head">${named(o.model)}${o.letter ? ` <span class="dim">objection ${o.letter}</span>` : ""}</div>
        ${tags ? `<div class="ans-meta">${tags}</div>` : ""}
        ${o.text ? `<div class="md">${md(o.text)}</div>` : `<p class="problem">${esc(o.error ?? "No answer.")}</p>`}
      </div>`;
    }).join("");
    const landed = t.objections.filter((o: any) => o.lands > 0.5).length;
    const after = t.revised === undefined
      ? `<p class="then">${t.error ? `${named(r.champion)} couldn't answer them <span class="problem">(${esc(t.error)})</span> → it stands as it was`
          : landed ? "" : `${named("typesafe-ai/jev")} finds no objection lands → it stands`}</p>`
      : `<p class="then">${named(r.champion)} answers the ${landed} that landed; ${named("typesafe-ai/jev")}: worse than before? <b>${t.worse > 0.5 ? "yes" : "no"}</b> ${odds(t.worse, true)}
          → keeps the ${t.kept === "after" ? "revision" : "original"}</p>
         <details><summary>The revision</summary><div class="md">${md(t.revised)}</div></details>`;
    return node(`Trial ${n + 1}: everyone it beat cross-examines it`,
      `<details><summary>What they were examining</summary><div class="md">${md(t.answer)}</div></details><div class="grid">${objs}</div>${after}`);
  });
  return [
    node("Opening answers, apart", `<div class="grid">${(r.opening as Answer[]).map((a) => answer(a, { picked: a.model === r.champion, out: a.model === r.champion ? false : undefined })).join("")}</div>`),
    node(`Heats: ${named("typesafe-ai/jev")} judges them two at a time`, bracket(r)),
    ...trials,
    node(`${named("typesafe-ai/jev")} takes a last look`, `<div class="line">${checks(r.final)}</div>`),
  ];
}

/** A squad run: the answer, then how it got there. */
export function squadView(r: any): string {
  const f = r.final as Checked;
  return `<div class="final${f.problems.length ? " doubted" : ""}">
      <div class="line"><h3>The answer</h3>${f.problems.length ? `<span class="problem">Jev has doubts: ${esc(f.problems.length)} check${f.problems.length > 1 ? "s" : ""} failed</span>` : `<span class="dim">passed Jev's checks</span>`}</div>
      <div class="md">${md(f.text)}</div>
    </div>
    <h3 class="how">How it got there: ${r.mode === "gauntlet" ? "the gauntlet" : "the round table"}</h3>
    <div class="spine">${[readIt(r), ...(r.mode === "gauntlet" ? gauntlet(r) : table(r))].join("")}</div>`;
}

export const FLOW_STYLE = `
  #dev .dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 5px; vertical-align: 0; flex: none; }
  #dev .pbar { display: inline-block; width: 38px; height: 7px; margin: 0 4px 0 2px; background: #eadfbe; vertical-align: 1px; }
  #dev .pbar i { display: block; height: 100%; background: #402e3a; }
  #dev .pbar.bad i { background: #b5404f; }
  #dev .odds { white-space: nowrap; font-size: 12px; color: #7a6a8a; }
  #dev .md { white-space: pre-wrap; overflow-wrap: anywhere; }
  #dev .md code { background: #f3ead0; padding: 0 3px; font-size: 13px; }
  #dev .md pre.code { white-space: pre; overflow-x: auto; max-height: none; margin: 4px 0; }

  #dev .tl { position: relative; margin: 14px 0 6px; padding-top: 18px; font-size: 11px; --name: 108px; --rh: 20px; }
  #dev .tl-axis, #dev .tl-grid { position: absolute; left: var(--name); right: 0; top: 0; }
  #dev .tl-grid { bottom: 0; pointer-events: none; }
  #dev .tl-axis span { position: absolute; transform: translateX(-50%); color: #8a7a98; }
  #dev .tl-axis span:first-child { transform: none; }
  #dev .tl-grid i { position: absolute; top: 16px; bottom: 0; border-left: 1px dashed #e2d6b4; }
  #dev .tl-lane { display: grid; grid-template-columns: var(--name) 1fr; align-items: start; border-top: 1px solid #efe5c8; }
  #dev .tl-name { padding: 3px 6px 3px 0; line-height: 14px; white-space: nowrap; overflow: hidden; }
  #dev .tl-name small { display: block; color: #8a7a98; padding-left: 14px; }
  #dev .tl-track { position: relative; height: calc(var(--rows) * var(--rh) + 4px); min-height: 34px; }
  #dev .tl-bar { position: absolute; top: calc(3px + var(--rh) * var(--r)); height: 17px; margin: 0; padding: 0 4px; border: 0; box-shadow: none;
                 color: #fffdf3; font-family: inherit; font-size: 11px; font-weight: 600; line-height: 17px; text-align: left; white-space: nowrap; overflow: hidden;
                 text-overflow: ellipsis; min-width: 7px; cursor: pointer; border-radius: 2px; }
  #dev .tl-bar:hover { outline: 2px solid #402e3a; z-index: 1; }
  #dev .tl-bar.err { outline: 2px solid #b5404f; }
  #dev .tl-bar.live { background-image: repeating-linear-gradient(-45deg, #fff4 0 6px, transparent 6px 12px); background-size: 17px 17px; animation: tl-go .6s linear infinite; }
  @keyframes tl-go { to { background-position: 17px 0; } }

  #dev .msg { margin: 12px 0; padding: 10px 14px; border-left: 4px solid var(--c); background: #fffaf0; }
  #dev .msg.flash { animation: flash 1.2s ease-out; }
  @keyframes flash { from { background: #ffe9a8; } }
  #dev .msg .who { display: flex; justify-content: space-between; gap: 12px; margin-bottom: 6px; }
  #dev .msg .said { margin: 0; }
  #dev .picks { display: grid; grid-template-columns: max-content max-content 1fr; gap: 1px 12px; align-items: baseline; }
  #dev .thinking { animation: breathe 1.4s ease-in-out infinite; }
  @keyframes breathe { 50% { opacity: .45; } }

  #dev .final { padding: 14px 18px; border: 2px solid #402e3a; background: #fff4c9; box-shadow: 3px 3px 0 #402e3a; }
  #dev .final.doubted { background: #fbe7e3; }
  #dev .final h3 { margin: 0; }
  #dev .line { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 14px; }
  #dev h3.how { margin: 26px 0 12px; }
  #dev .spine { border-left: 3px solid #c9b88f; margin-left: 7px; padding-left: 20px; }
  #dev .node { position: relative; margin: 0 0 22px; }
  #dev .node::before { content: ""; position: absolute; left: -30px; top: 2px; width: 11px; height: 11px; border-radius: 50%;
                       background: #fffdf3; border: 3px solid #402e3a; }
  #dev .node.jev::before { background: #b07a1e; }
  #dev .node h4 { margin: 0 0 8px; font-size: 14px; }
  #dev .then { margin: 8px 0 0; }
  #dev .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(165px, 1fr)); gap: 8px; }
  #dev .ans, #dev .obj { border: 2px solid #e2d6b4; border-top: 4px solid var(--c); background: #fffaf0; padding: 6px 9px; font-size: 13px; min-width: 0; }
  #dev .ans.picked { border-color: #402e3a; border-top-color: var(--c); box-shadow: 2px 2px 0 #402e3a; }
  #dev .ans.struck, #dev .obj.quiet { opacity: .55; }
  #dev .obj.lands { border-color: #b5404f; border-top-color: var(--c); }
  #dev .ans-head { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
  #dev .crown { margin-left: auto; font-size: 10px; font-weight: bold; text-transform: uppercase; letter-spacing: .06em; background: #402e3a; color: #ffe9a8; padding: 0 5px; }
  #dev .ans-meta { display: grid; grid-template-columns: max-content 1fr; gap: 0 6px; align-items: center; font-size: 12px; color: #7a6a8a; margin: 2px 0 4px; }
  #dev .clamp { max-height: 9.5em; overflow: hidden; cursor: pointer; -webkit-mask-image: linear-gradient(#000 70%, transparent); mask-image: linear-gradient(#000 70%, transparent); }
  #dev .clamp.open { max-height: none; -webkit-mask-image: none; mask-image: none; }
  #dev .draft { padding: 6px 10px; border-left: 3px solid #3d7a3a; background: #fffaf0; margin-bottom: 8px; }
  #dev .draft.sent-back { border-color: #b5404f; }
  #dev .checks { display: inline-flex; flex-wrap: wrap; gap: 0 10px; font-size: 12px; color: #7a6a8a; }
  #dev .checks .fails { color: #b5404f; font-weight: bold; }
  #dev .problems { margin: 4px 0; padding-left: 18px; color: #b5404f; font-size: 13px; }
  #dev .bracket { display: flex; gap: 0; align-items: stretch; overflow-x: auto; }
  #dev .heat { display: flex; flex-direction: column; justify-content: space-around; gap: 10px; min-width: 150px; padding-right: 22px; position: relative; }
  #dev .heat:not(:last-child)::after { content: "›"; position: absolute; right: 6px; top: 50%; transform: translateY(-50%); color: #c9b88f; font-size: 22px; }
  #dev .heat h5 { margin: 0; font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: #8a7a98; }
  #dev .match { border: 2px solid #e2d6b4; background: #fffaf0; }
  #dev .ent { display: flex; align-items: center; gap: 2px; padding: 3px 7px; font-size: 13px; color: #8a7a98; }
  #dev .ent b { font-weight: normal; }
  #dev .ent .odds { margin-left: auto; }
  #dev .ent + .ent { border-top: 1px dashed #e2d6b4; }
  #dev .ent.win { color: #402e3a; background: #fff4c9; }
  #dev .ent.win b { font-weight: bold; }
  #dev .ent.champ { padding: 8px 10px; }
  #dev .ent.bye { font-style: italic; }
`;
