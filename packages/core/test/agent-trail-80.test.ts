import { describe, expect, it } from "vitest";
import {
  AgentTrail,
  TrailPlacer,
  coneGraph,
  coneGraphSteps,
  lightCone,
  readTrailLine,
  trailLookLines,
  trailPlacerSteps,
  type Model,
  type TrailLine,
  type TypeNode,
} from "../src/index.js";

const T0 = Date.parse("2026-11-28T18:00:00.000Z");
const type = (name: string): TypeNode => ({ id: `t:App|App.${name}`, project: "p:App", ns: "App", name, qualifiedName: `App.${name}`, kind: "class", access: "public" }) as TypeNode;
const mixer = type("Mixer");
const blender = type("Blender");
const model = (filter?: string): Model =>
  ({
    schema: "codecivitas.model/0.1",
    source: { provider: "aicb", solution: "C:/Work/App/App.sln", ...(filter ? { filter } : {}) },
    projects: [],
    types: [mixer, blender],
    edges: [{ from: mixer.id, to: blender.id, kind: "call", count: 1 }],
  }) as unknown as Model;

const line = (over: Partial<TrailLine> = {}): TrailLine => ({ v: 1, t: new Date(T0).toISOString(), time: T0, session: "aa", tool: "review_context", symbols: [], asked: ["Mixer"], ok: true, ...over });

describe("footprint lines of AICB 0.5.530.222", () => {
  it("reads found and pid, and leaves out values of another shape", () => {
    const text = (extra: object) => JSON.stringify({ v: 1, t: "2026-11-28T18:00:00Z", session: "aa", tool: "x", symbols: [], asked: ["A"], ok: false, ...extra });
    const r = readTrailLine(text({ found: 0, pid: 4711 }));
    expect(r.kind === "line" && [r.line.found, r.line.pid, r.line.extra]).toEqual([0, 4711, undefined]);
    const odd = readTrailLine(text({ found: "0", pid: -1 }));
    expect(odd.kind === "line" && [odd.line.found, odd.line.pid]).toEqual([undefined, undefined]);
  });

  it("draws nothing for a name that is not there, nor for a failed call without symbols", () => {
    const trail = new AgentTrail(model());
    // Without a solution the name would resolve here; the provider says it does not have it.
    trail.add(line({ found: 0, client: "claude-code" }));
    expect(trail.view(T0).buildings).toEqual([]);
    expect(trailLookLines(trail, T0)[0]).toBe("Claude asked last for Mixer, which does not exist in the code (review_context, just now).");
    trail.add(line({ ok: false, client: "claude-code", time: T0 + 1 }));
    expect(trail.view(T0 + 1).buildings).toEqual([]);
    expect(trailLookLines(trail, T0 + 1)[0]).toMatch(/the call failed/);
    expect(trail.counts.failed).toBe(1);
    // A failed call that names its symbols read them all the same.
    trail.add(line({ ok: false, symbols: [mixer.id], solution: "C:/Work/App/App.sln", time: T0 + 2 }));
    expect(trail.view(T0 + 2).buildings.map((b) => b.type)).toEqual([mixer.id]);
  });

  it("places lines of a session opened on the solution filter the model was made through", () => {
    const placer = new TrailPlacer(model("C:/Work/App/Part.slnf"));
    const at = (solution: string) => placer.place(line({ solution, symbols: [mixer.id] })).state;
    expect(at("c:\\work\\app\\part.slnf")).toBe("shown");
    expect(at("C:/Work/App/App.sln")).toBe("shown");
    expect(at("C:/Work/App/Other.slnf")).toBe("otherSolution");
    expect(new TrailPlacer(model()).place(line({ solution: "C:/Work/App/Part.slnf" })).state).toBe("otherSolution");
  });

  it("builds the lookups and the cone graph in pieces with the same result", () => {
    const drain = <T>(g: Generator<void, T, undefined>): T => {
      for (;;) {
        const r = g.next();
        if (r.done) return r.value;
      }
    };
    const m = model();
    const placer = drain(trailPlacerSteps(m));
    expect([...placer.types.keys()]).toEqual([mixer.id, blender.id]);
    expect(placer.solutionKey).toBe(new TrailPlacer(m).solutionKey);
    expect(lightCone(drain(coneGraphSteps(m)), [mixer.id])).toEqual(lightCone(coneGraph(m), [mixer.id]));
  });
});
