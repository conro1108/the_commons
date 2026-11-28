// Gary's back office (src/backoffice.ts): dry runs of his pipeline, nothing
// written but the run itself (backoffice_runs, read by scripts/runs.mjs), each
// with the transcript of every model call it made. Also the squad (below),
// which isn't the game at all. Open to anyone who finds the door (a 3s hold on
// the notice board); deliberately, for now. Asked { live: true }, a run comes
// back as it happens: a line of JSON per call as it starts and as it ends,
// then { done } with what a plain POST would have answered.

import * as gary from "./gary.js";

type Body = {
  what: string; session?: string; step?: string; live?: boolean; id?: number; plot?: number; intent?: string; label?: string;
  bylaw?: number | null; refused?: boolean; plea?: string; earlier?: { plea: string; reply: string | null }[]; against?: { finding: string; plea: string; said?: Record<string, string> };
  prompt?: string; mode?: "table" | "gauntlet"; skip?: string[]; rounds?: number; writer?: string;
};
type Out = { result?: unknown; error?: string; calls: gary.Call[]; ms: number; run?: number };

export async function POST(req: Request): Promise<Response> {
  const body = (await req.json().catch(() => undefined)) as Body | undefined;
  const calls: gary.Call[] = [];
  const done = desk(body, calls);
  if (!body?.live) {
    const out = await done;
    return Response.json(out, { status: out.error ? 500 : 200 });
  }
  const enc = new TextEncoder();
  return new Response(new ReadableStream({
    async start(line) {
      // A dropped line (the tab asleep) mustn't stop the run: it's kept, and asked after with GET.
      const send = (o: unknown) => { try { line.enqueue(enc.encode(JSON.stringify(o) + "\n")); } catch { /* gone */ } };
      const sent = new Map<gary.Call, "on" | "off">();
      const flush = () => calls.forEach((c, i) => {
        const now = c.ms === undefined ? "on" : "off";
        if (sent.get(c) !== now) sent.set(c, now), send({ i, call: c });
      });
      const tick = setInterval(flush, 250);
      const out = await done;
      clearInterval(tick);
      flush();
      send({ done: out });
      try { line.close(); } catch { /* gone */ }
    },
  }), { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" } });
}

/** One run, kept under its session. */
async function desk(body: Body | undefined, calls: gary.Call[]): Promise<Out> {
  const db = gary.deskDb();
  const t = performance.now();
  let out: { result?: unknown; error?: string };
  try {
    if (!body) throw new Error("no body");
    out = { result: await gary.transcript.run(calls, () => run(db, body)) };
  } catch (e) {
    out = { error: e instanceof Error ? e.message : String(e) };
  }
  const ms = Math.round(performance.now() - t);
  let logged: number | undefined;
  if (body?.session) {
    const { live: _, ...kept } = body;
    const { data, error } = await db.from("backoffice_runs")
      .insert({ session: body.session, what: body.what, body: kept, ...out, calls, ms }).select("id").single();
    if (error) console.error("backoffice_runs:", error.message);
    logged = data?.id;
  }
  return { ...out, calls, ms, run: logged };
}

// A phone that lost the line (a backgrounded tab, mostly) asks after its step here; the run
// carries on without it and is kept, so the reply turns up once it's done.
export async function GET(req: Request): Promise<Response> {
  const step = new URL(req.url).searchParams.get("step");
  const { data } = step
    ? await gary.deskDb().from("backoffice_runs").select("id, result, error, calls, ms").eq("body->>step", step).maybeSingle()
    : { data: null };
  if (!data) return new Response(null, { status: 404 });
  return Response.json({ result: data.result, error: data.error ?? undefined, calls: data.calls, ms: data.ms, run: data.id });
}

async function run(db: gary.Db, { what, ...b }: Body): Promise<unknown> {
  const filing = { id: b.id ?? 9999, intent: b.intent ?? "" };
  const plot = gary.plotOf(b.plot ?? 1);
  switch (what) {
    case "committee":
      return gary.sit(filing, plot);
    case "life": {
      // Ruled, then sat on if referred. Appeals are written one at a time, by whoever's at the back office.
      const ruled = await gary.rule(filing, plot, await gary.precedentFor(db, filing.id, plot));
      return { ruled, sat: ruled.verdict.status === "committee" ? await gary.sit(filing, plot) : null };
    }
    case "appeal":
      return gary.hear({ ...filing, bylaw: b.bylaw ?? null }, b.plea ?? "", b.earlier ?? [], plot);
    case "escalate":
      // Not in the game: three appeals dismissed (or a refusal, at once) go up to the committee, which may be appealed once.
      return gary.sit(filing, plot, { bylaw: b.bylaw ?? null, refused: b.refused, exchange: b.earlier ?? [], ...(b.against && { against: b.against }) });
    case "gazette": {
      // Today's paper as it would be written, not printed.
      const { items, drafts } = await gary.gazette(db);
      return { items, drafts };
    }
    case "draw":
      return gary.draw(b.label ?? "");
    case "squad":
      return squad(b);
  }
  throw new Error(`no such desk: ${what}`);
}

// --- the squad ------------------------------------------------------------------

// Any prompt, put to every vendor on the committee at once, with Jev running it
// the way he runs Gary: models write, Jev only picks, code decides. He reads
// the prompt first (what kind, and how hard to think); then one of two ways:
//
// The round table: they answer apart; he hears every answer (sound? with the
// rest? best?) and, if they split on substance with rounds left, they go round
// again, each seeing the others' answers unsigned. A writer puts the final
// answer together from what stood; Jev checks it, one more go if it won't do.
//
// The gauntlet: they answer apart, then meet in heats, two at a time, Jev
// judging each; the champion is cross-examined by everyone it beat. Jev rules
// which objections land, the champion answers those, and Jev weighs whether
// the revision met them or made things worse. Again, until nothing lands or
// the trials run out. Then Jev's last look, as at the table.

export const SQUAD = [...new Set(gary.COMMITTEE.map((m) => m.model))];
const WRITERS = [gary.EDITOR, gary.SCRIBE, ...SQUAD];

const KINDS = {
  fact: "A question with an answer that can be checked.",
  reasoning: "A problem to work out: maths, logic, estimation, planning.",
  code: "Code to write, read or fix.",
  writing: "Something to write, rewrite or name.",
  judgement: "Advice, an opinion, or a matter of taste.",
};
// Where answers ought to agree, so a split is worth another round. Elsewhere it's just variety.
const CONVERGES = new Set(["fact", "reasoning", "code"]);

const ANSWER = `Answer the prompt you're given, directly and well. Lead with the answer: no preamble, no restating the question. Keep it as short as it can be while complete: a few sentences or a short list for most things, longer only when the task needs it. Plain text or light markdown.`;
const AGAIN = `You answered a prompt, and so did others, working apart. Yours is "yours"; theirs, unsigned, are in "others". On the substance you don't all agree. Read theirs properly, then give your answer again, in full, as it now stands: keep it if you still think it right, and say in a sentence what the others missed; change it if one of them has the better of it, and say in a sentence what changed your mind. Lead with the answer.`;
const WRITE_UP = `You write the final answer to a prompt, from answers several people gave it working apart ("answers"), as judged by someone careful: "picked" is the one judged best, and "with_majority" (where given) whether it came to the same conclusion as most. Write the one answer the person should get. Where the answers agree, say it once, well. Where they disagree, go with the best supported, and if the doubt matters to the person, say so in a sentence. For writing or matters of taste, start from the picked answer and take anything better from the others. Use nothing that isn't in an answer unless it's plain common knowledge. Don't mention the answers, who gave them, or how you got there: just answer. Lead with the answer; plain text or light markdown; as short as it can be while complete.`;
const OBJECT = `You answered a prompt ("yours"), and someone else's answer ("answer") was judged better. Find what's wrong with it. Give the single most important error, gap or weakness in "answer", in two or three sentences, and what it should say instead. Only something that matters to the person who asked: not style, not length, not what's merely different from yours. If you can find nothing that matters, say exactly: Nothing to add.`;
const REVISE = `You answered a prompt ("yours"). Others have objected to it ("objections"), and a careful judge found each has a point. Give your answer again, in full, dealing with every one: fix what it rightly points to or, if you're sure it's wrong, make the answer show why without arguing about it. Keep what was right. Don't mention the objections or that this is a revision: just answer. Lead with the answer.`;
const FINAL_CHECKS = {
  misses: "Does the final answer fail to answer the prompt, or answer a different question?",
  contradicts: "Does the final answer contradict a point the sound answers agree on?",
  invents: "Does the final answer state facts or figures that are in none of the answers and aren't plain common knowledge?",
  narrates: "Does the final answer talk about the answers, who gave them, or how it was put together, rather than just answering?",
} as const;
const LETTERS = "ABCDEFGH";
// A member slower than this sits the step out; and the whole run keeps inside the function's 300s (Hobby), less
// room to finish: a call never gets more than what's left, and no round or trial starts without time for one.
const LIMIT = 75_000;
const RUN_MS = 270_000;
type Clock = { left: () => number; signal: (reserve?: number, most?: number) => AbortSignal };
const clock = (): Clock => {
  const until = Date.now() + RUN_MS;
  const left = () => until - Date.now();
  return { left, signal: (reserve = 15_000, most = LIMIT) => AbortSignal.timeout(Math.max(3000, Math.min(most, left() - reserve))) };
};
const why = (e: unknown) => (e instanceof Error && /abort|timeout/i.test(e.name + e.message) ? "ran out of time" : String(e));
const NOTHING = /^nothing to add\.?$/i;

type Picked = { choice: string; probabilities?: Record<string, number> };
type Odds = { probability: number };
type Effort = "low" | "high";
/** Qwen thinks a good deal longer than the rest at the same setting, so it gets a notch less. */
const effortFor = (model: string, e: Effort) => (model.startsWith("alibaba/qwen") && e === "high" ? "medium" : e);
export type Answer = { model: string; text: string | null; error?: string; letter?: string; sound?: number; agrees?: number };
export type Checked = { text: string; checks: Record<string, number>; problems: string[] };
export type Round = { round: number; answers: Answer[]; best: string | null; odds: Record<string, number>; split: number | null };
export type Heat = { a: string; b: string | null; winner: string; odds: Record<string, number> };
export type Objection = { model: string; text: string | null; error?: string; letter?: string; lands?: number; met?: number };
export type Trial = { round: number; answer: string; objections: Objection[]; revised?: string; worse?: number; kept?: "before" | "after"; error?: string };

async function squad(b: Omit<Body, "what">) {
  const prompt = (b.prompt ?? "").trim().slice(0, 4000);
  if (!prompt) throw new Error("Write a prompt first.");
  const models = SQUAD.filter((m) => !b.skip?.includes(m)); // who to leave out, so a new councillor sits in unasked
  if (models.length < 2) throw new Error("The squad needs at least two.");
  const rounds = Math.min(3, Math.max(1, Math.round(b.rounds ?? 2)));
  const time = clock();

  // Jev reads it: what kind of thing it is, and whether it's worth thinking hard about.
  const { answers: read } = (await gary.ask("reads the prompt", { prompt }, {
    kind: { type: "choice", instructions: "What kind of prompt is this?", criteria: KINDS },
    hard: { type: "boolean", instructions: "Would careful step-by-step thinking likely change the answer: is it tricky, multi-step, or easy to get subtly wrong?" },
  })) as unknown as { answers: { kind: Picked; hard: Odds } };
  const kind = read.kind.choice;
  const effort: Effort = read.hard.probability > 0.5 ? "high" : "low";
  const base = { prompt, models, kind, kinds: read.kind.probabilities ?? { [kind]: 1 }, hard: read.hard.probability, effort };
  if (b.mode === "gauntlet") return { mode: "gauntlet", ...base, ...(await gauntlet(prompt, models, effort, rounds, time)) };
  const writer = b.writer && WRITERS.includes(b.writer) ? b.writer : gary.EDITOR;
  return { mode: "table", ...base, writer, ...(await table(prompt, models, effort, CONVERGES.has(kind), rounds, writer, time)) };
}

/** Everyone answers, apart; or, shown what they and the others said last round, again. */
function answerAll(step: string, prompt: string, models: string[], effort: Effort, time: Clock, before: Answer[] = []) {
  return Promise.all(models.map(async (model, i): Promise<Answer> => {
    const yours = before[i]?.text;
    const others = before.filter((a, j) => j !== i && a.text).map((a) => a.text);
    try {
      const { text } = await gary.write(step, {
        model, reasoning: effortFor(model, effort), maxOutputTokens: 8000, abortSignal: time.signal(30_000), // reasoning counts against it
        system: yours ? AGAIN : ANSWER,
        prompt: yours ? { prompt, yours, others } : prompt,
      });
      return { model, text: text.trim() || null, ...(!text.trim() && { error: "said nothing" }) };
    } catch (e) {
      return { model, text: null, error: why(e) };
    }
  }));
}

/** Letter what stood, so Jev hears it unsigned and no vendor's name sways him. */
function lettered<T extends { text: string | null; letter?: string }>(all: T[]) {
  const stood = all.filter((a) => a.text && !NOTHING.test(a.text));
  stood.forEach((a, k) => (a.letter = LETTERS[k]));
  return { stood, unsigned: Object.fromEntries(stood.map((a) => [a.letter!, a.text!])) };
}

/** Jev's last look at an answer. */
async function check(step: string, input: object, final: string): Promise<Checked> {
  const { answers: a } = (await gary.ask(step, { input, final } as never,
    Object.fromEntries(Object.entries(FINAL_CHECKS).map(([k, instructions]) => [k, { type: "boolean" as const, instructions }])),
  )) as unknown as { answers: Record<string, Odds> };
  const checks = Object.fromEntries(Object.entries(a).map(([k, v]) => [k, v.probability]));
  return { text: final, checks, problems: Object.keys(checks).filter((k) => checks[k] > 0.5).map((k) => FINAL_CHECKS[k as keyof typeof FINAL_CHECKS]) };
}

async function table(prompt: string, models: string[], effort: Effort, converges: boolean, rounds: number, writer: string, time: Clock) {
  const held: Round[] = [];
  let latest: Answer[] = [];
  for (let r = 1; r <= rounds && (r === 1 || time.left() > 100_000); r++) {
    latest = await answerAll(`round ${r}`, prompt, models, effort, time, latest);
    const { stood, unsigned } = lettered(latest);
    if (!stood.length) throw new Error("Nobody in the squad answered.");
    const L = stood.map((a) => a.letter!);
    const { answers: heard } = (await gary.ask(`hears round ${r}`, { prompt, answers: unsigned }, {
      ...Object.fromEntries(L.flatMap((l) => [
        [`sound_${l}`, { type: "boolean" as const, instructions: `Is answer ${l} sound: on point, and free of evident errors and made-up facts?` }],
        ...(converges && L.length > 2 ? [[`agrees_${l}`, { type: "boolean" as const, instructions: `Does answer ${l} come to the same main answer or conclusion as most of the others?` }]] : []),
      ])),
      best: { type: "choice", instructions: "Which answer is best: most correct first, then most useful and clearly put?", criteria: Object.fromEntries(L.map((l) => [l, `Answer ${l}`])) },
      ...(converges && L.length > 1 && {
        split: { type: "boolean" as const, instructions: "Do the sound answers disagree on substance (a different answer, conclusion or recommendation), not just in wording, detail or emphasis?" },
      }),
    })) as unknown as { answers: Record<string, Picked & Odds> };
    for (const a of stood) {
      a.sound = heard[`sound_${a.letter}`].probability;
      if (heard[`agrees_${a.letter}`]) a.agrees = heard[`agrees_${a.letter}`].probability;
    }
    const byLetter = (l: string) => stood.find((a) => a.letter === l)!.model;
    held.push({
      round: r, answers: latest, best: byLetter(heard.best.choice),
      odds: Object.fromEntries(Object.entries(heard.best.probabilities ?? { [heard.best.choice]: 1 }).map(([l, p]) => [byLetter(l), p])),
      split: heard.split?.probability ?? null,
    });
    if ((heard.split?.probability ?? 0) <= 0.5) break;
  }

  // The writer works from what stood (or, if nothing did, from what there is); Jev checks it against them.
  const last = held.at(-1)!;
  const sound = last.answers.filter((a) => a.text && (a.sound ?? 0) > 0.5);
  const input = {
    prompt,
    answers: (sound.length ? sound : last.answers.filter((a) => a.text)).map((a) => ({
      answer: a.text, picked: a.model === last.best, ...(a.agrees !== undefined && { with_majority: a.agrees > 0.5 }),
    })),
    ...(last.split !== null && { still_split: last.split > 0.5 }),
  };
  const drafts: Checked[] = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    const sent = drafts.at(-1);
    const { text } = await gary.write(`writes draft ${attempt + 1}`, {
      model: writer, reasoning: sent ? "high" : "medium", system: WRITE_UP, maxOutputTokens: 12000, abortSignal: time.signal(5_000, Infinity),
      prompt: sent ? { ...input, rejected: sent.text, rejected_because: sent.problems } : input,
    });
    drafts.push(await check(`checks draft ${attempt + 1}`, input, text.trim()));
    if (!drafts.at(-1)!.problems.length || time.left() < 45_000) break;
  }
  return { rounds: held, drafts, final: drafts.at(-1)! };
}

async function gauntlet(prompt: string, models: string[], effort: Effort, trials: number, time: Clock) {
  const opening = await answerAll("opening", prompt, models, effort, time);
  const said = new Map(opening.filter((a) => a.text).map((a) => [a.model, a.text!]));
  if (!said.size) throw new Error("Nobody in the squad answered.");

  // Heats, two at a time; an odd one out goes through on a bye.
  const heats: Heat[][] = [];
  const beaten: string[] = [];
  let alive = [...said.keys()];
  for (let h = 1; alive.length > 1; h++) {
    const pairs = Array.from({ length: Math.ceil(alive.length / 2) }, (_, k) => [alive[2 * k], alive[2 * k + 1] ?? null] as const);
    const heat = await Promise.all(pairs.map(async ([a, b]): Promise<Heat> => {
      if (!b) return { a, b, winner: a, odds: { [a]: 1 } };
      const { answers } = (await gary.ask(`heat ${h}`, { prompt, first: said.get(a)!, second: said.get(b)! }, {
        winner: { type: "choice", instructions: "Which answer to the prompt is better: more correct first, then more useful and more clearly put?", criteria: { first: "The first answer.", second: "The second answer." } },
      })) as unknown as { answers: { winner: Picked } };
      const w = answers.winner.choice === "first" ? a : b;
      const p = answers.winner.probabilities;
      return { a, b, winner: w, odds: { [a]: p?.first ?? (w === a ? 1 : 0), [b]: p?.second ?? (w === b ? 1 : 0) } };
    }));
    heats.push(heat);
    alive = heat.map((m) => m.winner);
    beaten.push(...heat.flatMap((m) => (m.b ? [m.winner === m.a ? m.b : m.a] : [])));
  }
  const champion = alive[0];

  // Cross-examined by everyone it beat, until no objection lands.
  let answer = said.get(champion)!;
  const held: Trial[] = [];
  for (let r = 1; r <= trials && beaten.length && time.left() > 60_000; r++) {
    const objections = await Promise.all(beaten.map(async (model): Promise<Objection> => {
      try {
        const { text } = await gary.write(`objects, trial ${r}`, {
          model, reasoning: effortFor(model, effort), system: OBJECT, maxOutputTokens: 6000, abortSignal: time.signal(40_000), prompt: { prompt, yours: said.get(model), answer },
        });
        return { model, text: text.trim() || null };
      } catch (e) {
        return { model, text: null, error: why(e) };
      }
    }));
    const trial: Trial = { round: r, answer, objections };
    held.push(trial);
    const { stood, unsigned } = lettered(objections);
    if (!stood.length) break;
    const { answers: heard } = (await gary.ask(`hears objections, trial ${r}`, { prompt, answer, objections: unsigned },
      Object.fromEntries(stood.map((o) => [`lands_${o.letter}`, {
        type: "boolean" as const, instructions: `Does objection ${o.letter} point to a real error or gap in the answer, one that matters to the person asking?`,
      }])),
    )) as unknown as { answers: Record<string, Odds> };
    stood.forEach((o) => (o.lands = heard[`lands_${o.letter}`].probability));
    const landed = stood.filter((o) => o.lands! > 0.5);
    if (!landed.length) break;

    try {
      const { text } = await gary.write(`revises, trial ${r}`, {
        model: champion, reasoning: effortFor(champion, effort), system: REVISE, maxOutputTokens: 8000, abortSignal: time.signal(10_000),
        prompt: { prompt, yours: answer, objections: landed.map((o) => o.text) },
      });
      trial.revised = text.trim();
    } catch (e) {
      trial.error = why(e); // it stands as it was
      break;
    }
    const { answers: weighed } = (await gary.ask(`weighs the revision, trial ${r}`,
      { prompt, before: answer, objections: Object.fromEntries(landed.map((o) => [o.letter!, o.text!])), after: trial.revised }, {
        ...Object.fromEntries(landed.map((o) => [`met_${o.letter}`, {
          type: "boolean" as const, instructions: `Does the answer after deal with objection ${o.letter}: fix what it points to, or show convincingly that it's wrong?`,
        }])),
        worse: { type: "boolean", instructions: "Is the answer after worse than the one before in a way that matters: wrong where it was right, or missing something important it had?" },
      })) as unknown as { answers: Record<string, Odds> };
    landed.forEach((o) => (o.met = weighed[`met_${o.letter}`].probability));
    trial.worse = weighed.worse.probability;
    trial.kept = trial.worse > 0.5 ? "before" : "after";
    if (trial.kept === "before") break; // the same objections would only come round again
    answer = trial.revised;
  }

  // Checked against everything it could fairly draw on: the opening answers, and the objections that landed.
  const landed = held.flatMap((t) => t.objections.filter((o) => (o.lands ?? 0) > 0.5).map((o) => o.text!));
  const final = await check("checks the answer", { prompt, answers: [...said.values(), ...landed] }, answer);
  return { opening, heats, champion, trials: held, final };
}
