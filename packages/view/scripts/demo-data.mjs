// The data files of the static online demo (`src/bridge/demo-data.ts` names their shapes).
//
// The sample city is written to a temporary folder, a real CodeCivitas server opens it (no window, no Git, nothing
// kept outside that folder), and what it tells a view is written down. So the demo shows what `codecivitas --sample`
// shows, as long as it does not need the server.
//
// Everything the functions need from the packages is handed in: the build passes the compiled packages, the test
// their sources.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** What the solution is called in the demo: the file the sample would stand in, without any folder. */
const SOLUTION = "Sample.slnx";

/** How many files the cards and the source text are split into: about 30 types each for the sample. */
const CHUNKS = 64;

/** What the window gets when it connects, in the server's order; the rest of what a server says needs a server. */
const SESSION = ["model.status", "city", "codeSigns", "changes", "coverage"];

/**
 * Writes `<outDir>/data/`. Returns the temporary folder the sample stood in (gone again), so the caller can check
 * that no file names it.
 */
export async function writeDemoData(outDir, deps) {
  const { CodeCivitasServer, ensureSample, churnState, encodeChurn, demoTour, demoMembers, demoGraph, chunkOf, DEMO_FORMAT } = deps;
  const root = mkdtempSync(join(tmpdir(), "codecivitas-demo-"));
  const data = join(outDir, "data");
  rmSync(data, { recursive: true, force: true });
  mkdirSync(join(data, "types"), { recursive: true });
  const write = (path, value) => writeFileSync(join(data, path), JSON.stringify(value));

  const server = new CodeCivitasServer({ home: join(root, "home"), port: 0, openBrowser: false, sources: false, trail: false, chronicle: false, buildWorker: false, compareWorker: false, lotWorker: false });
  try {
    const sample = ensureSample(join(root, "home"), "demo");
    await server.open(sample.model);
    const hub = server.hub;
    const got = [];
    // A widget gets no absolute paths with the source text.
    const view = hub.attach((m) => got.push(m), { host: "widget", webgl: true, toolCalls: false, speech: false, tours: true });
    await until(() => hub.status.state === "ready" && got.some((m) => m.type === "coverage" && m.coverage?.state !== "pending"), "the sample city");
    const store = hub.modelStore;

    /** The one answer to a request, given at once for a model of this size. */
    const ask = (message) => {
      got.length = 0;
      hub.handle(view.id, { requestId: "demo", ...message });
      const answer = got.find((m) => m.requestId === "demo");
      if (!answer || answer.type === "error") throw new Error(`demo data: ${message.type} ${message.id ?? ""} was not answered: ${answer?.message ?? "no answer"}`);
      return answer;
    };

    const session = [];
    for (const type of SESSION) {
      const message = got.filter((m) => m.type === type).at(-1);
      if (!message) continue;
      if (type === "model.status") session.push({ type, status: demoStatus(message.status) });
      // The city names the folder the model came from as well.
      else if (type === "city") session.push({ type, city: { ...message.city, source: { ...message.city.source, solution: SOLUTION } } });
      else session.push(message);
    }
    // The generated sample stands in no repository; said as the server would say it.
    session.push({ type: "churn", churn: encodeChurn(churnState(store.city, "none", "no-repository")) });

    const facts = ask({ type: "codeFacts.request" }).facts;
    write("code-facts.json", facts);

    const chunks = Array.from({ length: CHUNKS }, () => ({}));
    for (const t of store.model.types) {
      const details = ask({ type: "details.request", id: t.id }).details;
      const sources = t.files.map((_, file) => ask({ type: "source.request", id: t.id, file }).source);
      chunks[chunkOf(t.id, CHUNKS)][t.id] = { details, sources };
    }
    chunks.forEach((chunk, n) => write(`types/${n}.json`, chunk));
    write("members.json", demoMembers(store.model));
    // The solution as folders and files: the same for every visitor, so one file. Made in turns, so awaited.
    got.length = 0;
    hub.handle(view.id, { type: "files.request", requestId: "demo-files" });
    const files = await until(() => got.find((m) => m.requestId === "demo-files"), "the file tree");
    if (files.type !== "files") throw new Error(`demo data: files.request was not answered: ${files.message}`);
    write("files.json", files.tree);
    write("graph.json", demoGraph(store.model));
    write("tour.json", demoTour(store.model, { facts, central: hub.status.facts?.central }));
    write("session.json", { format: DEMO_FORMAT, serverVersion: deps.serverVersion, messages: session, chunks: CHUNKS });
    return { root };
  } finally {
    await server.close();
    rmSync(root, { recursive: true, force: true });
  }
}

/**
 * The status without what belongs to a server and its agent: the folder the model came from, how it would be analysed
 * and how far an agent has planned the city.
 */
function demoStatus(status) {
  const { planning: _planning, way: _way, freshness: _freshness, resurvey: _resurvey, exportParts: _exportParts, leftOut: _leftOut, ...rest } = status;
  return { ...rest, solution: SOLUTION };
}

/** Waits until `done` gives something, and returns it. */
async function until(done, what, ms = 60_000) {
  const end = Date.now() + ms;
  for (;;) {
    const found = done();
    if (found) return found;
    if (Date.now() > end) throw new Error(`demo data: ${what} did not come`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
