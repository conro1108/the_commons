// The back office with no network, replaying runs kept from real ones
// (dev/runs.json, keyed by what was run: "committee", "squad_table",
// "squad_gauntlet"...). Anything the panel sends that has a kept run plays it
// back live, call by call at its real timing; ?pace=4 plays it four times as
// fast (the default), ?pace=0 at once. ?tab=squad opens at a tab.
// Keep a new one: run it for real, Copy JSON on its step, and add it here.

import { backoffice } from "../src/backoffice.ts";
import runs from "./runs.json" with { type: "json" };

type Kept = { title: string; body: Record<string, unknown>; result: unknown; calls: { t?: number; ms?: number }[]; ms: number; run?: number };
const kept = runs as unknown as Record<string, Kept>;
const q = new URLSearchParams(location.search);
const pace = Number(q.get("pace") ?? 4);
const real = window.fetch.bind(window);

window.fetch = async (url, init) => {
  if (String(url) !== "/api/backoffice" || init?.method !== "POST") return real(url, init);
  const sent = JSON.parse(String(init.body));
  const key = sent.what === "squad" ? `squad_${sent.mode}` : sent.what;
  const run = kept[key];
  if (!run) return Response.json({ error: `No kept run for "${key}": kept are ${Object.keys(kept).join(", ")}.`, calls: [], ms: 0 });
  const start = Math.min(...run.calls.map((c) => c.t ?? 0));
  const at = (t: number) => (pace ? (t - start) / pace : 0);
  const enc = new TextEncoder();
  return new Response(new ReadableStream({
    start(line) {
      const send = (o: unknown) => line.enqueue(enc.encode(JSON.stringify(o) + "\n"));
      // Replayed as it happened, but as if it were happening now.
      const shift = Date.now() - start;
      run.calls.forEach((c, i) => {
        const t = c.t ?? start;
        setTimeout(() => send({ i, call: { ...c, t: t + shift, ms: undefined, got: undefined, reasoning: undefined } }), at(t));
        setTimeout(() => send({ i, call: { ...c, t: t + shift } }), at(t + (c.ms ?? 0)) + 1);
      });
      const end = Math.max(...run.calls.map((c) => (c.t ?? start) + (c.ms ?? 0)));
      setTimeout(() => {
        send({ done: { result: run.result, calls: run.calls, ms: run.ms, run: run.run } });
        line.close();
      }, at(end) + 50);
    },
  }), { headers: { "content-type": "application/x-ndjson" } });
};

document.getElementById("runs")!.innerHTML = `<p>Kept runs (dev/runs.json): ${Object.entries(kept).map(([k, r]) =>
  `<a href="?tab=${k.startsWith("squad") ? "squad" : k === "draw" ? "drawing" : k === "gazette" ? "gazette" : "desk"}&pace=${pace}">${k}</a> <small>${JSON.stringify(r.body.prompt ?? r.body.intent ?? "")}</small>`).join("")}</p>`;
backoffice(Number(q.get("plot") ?? 1), q.get("tab") ?? "squad");
