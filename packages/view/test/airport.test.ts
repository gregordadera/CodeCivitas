import { describe, expect, it } from "vitest";
import {
  AIRPORT,
  AIRPORT_STANDS,
  AirportTraffic,
  airportSite,
  arrivalRoute,
  departureRoute,
  GATE_PAUSE_MS,
  GLOW_MS,
  Part,
  pickAircraft,
  sameSite,
  standPose,
  Surface,
  type AircraftPhase,
  type AirportSide,
  type AirportSite,
} from "../src/render/airport.js";
import { agentLine, AgentActivity, presentAgents, WORKING_MS } from "../src/app/agents.js";
import { aircraftModel, boxMesh } from "../src/render/airport-model.js";
import { airportKey, cityKey } from "../src/ui/panels.js";
import { AGENT_COLOR, townColor } from "../src/render/town-colors.js";

const LAND: [number, number, number, number] = [0, 0, 1056, 1341];
const site = airportSite(LAND);
const arrivalMs = (stand: number) => arrivalRoute(site, stand).duration * 1000;
const departureMs = (stand: number) => departureRoute(site, stand).duration * 1000;

/** True if the ground point lies on a paved surface of the airport. */
function paved(s: AirportSite, x: number, z: number): boolean {
  return s.surfaces.some(({ rect: [rx, rz, w, d] }) => x >= rx - 0.01 && x <= rx + w + 0.01 && z >= rz - 0.01 && z <= rz + d + 0.01);
}

describe("airportSite", () => {
  it("lies east of the land by default, at a distance, around the middle of the edge", () => {
    expect(site.side).toBe("east");
    expect(site.origin).toEqual([1056, 670.5]);
    expect(site.bounds.minX).toBeCloseTo(1056 + AIRPORT.gap);
    expect((site.bounds.minZ + site.bounds.maxZ) / 2).toBeCloseTo(670.5);
  });

  it("has the same size whatever the size of the land", () => {
    const size = (s: AirportSite) => [s.bounds.maxX - s.bounds.minX, s.bounds.maxZ - s.bounds.minZ];
    expect(size(airportSite([0, 0, 239, 301]))).toEqual(size(airportSite([0, 0, 2892, 4153])));
    const [across, along] = size(site);
    expect(along).toBeCloseTo(2 * AIRPORT.runwayHalf);
    // Across: from the terminal over the runway to the far end of the pads of the small aircraft.
    expect(across).toBeCloseTo(AIRPORT.padFarV - AIRPORT.gap);
    expect(AIRPORT.padFarV).toBeGreaterThan(AIRPORT.runwayV + AIRPORT.runwayWidth / 2);
  });

  it.each(["east", "west", "north", "south"] as AirportSide[])("keeps everything outside the land on the %s side", (side) => {
    const s = airportSite(LAND, side);
    const outside = (x0: number, z0: number, x1: number, z1: number) => x0 >= LAND[2] + AIRPORT.gap - 0.1 || x1 <= -AIRPORT.gap + 0.1 || z0 >= LAND[3] + AIRPORT.gap - 0.1 || z1 <= -AIRPORT.gap + 0.1;
    for (const { rect } of s.surfaces) expect(outside(rect[0], rect[1], rect[0] + rect[2], rect[1] + rect[3])).toBe(true);
    for (const { box } of s.boxes) expect(outside(box[0], box[2], box[3], box[5])).toBe(true);
    for (const stand of s.stands) expect(paved(s, stand.x, stand.z)).toBe(true);
    // The airspace reaches beyond what is built, and still does not touch the land.
    expect(outside(s.airspace.minX, s.airspace.minZ, s.airspace.maxX, s.airspace.maxZ)).toBe(true);
    expect(s.airspace.height).toBeGreaterThan(s.bounds.height);
  });

  it("parks aircraft with the nose at the terminal", () => {
    for (const side of ["east", "west", "north", "south"] as AirportSide[]) {
      const s = airportSite(LAND, side);
      const stand = s.stands[0]!;
      // One step ahead of the nose is closer to the middle of the land.
      const centre = [LAND[2] / 2, LAND[3] / 2];
      const ahead = [stand.x + Math.sin(stand.heading), stand.z + Math.cos(stand.heading)];
      expect(Math.hypot(ahead[0]! - centre[0]!, ahead[1]! - centre[1]!)).toBeLessThan(Math.hypot(stand.x - centre[0]!, stand.z - centre[1]!));
    }
  });

  it("has three gates at the terminal and two stands beside them, each with a light", () => {
    expect(site.stands).toHaveLength(AIRPORT_STANDS);
    expect(site.stands.filter((s) => s.gate)).toHaveLength(3);
    const lamps = site.boxes.filter((b) => b.part === Part.Lamp).map((b) => b.stand);
    expect(lamps.sort()).toEqual([0, 1, 2, 3, 4]);
    expect(site.surfaces.filter((s) => s.kind === Surface.Stand).map((s) => s.stand)).toEqual([0, 1, 2, 3, 4]);
    expect(site.boxes.filter((b) => b.part === Part.Cab)).toHaveLength(1);
  });

  it("is in the scale of the buildings", () => {
    const tallest = Math.max(...site.boxes.map((b) => b.box[4]));
    expect(tallest).toBeLessThan(30);
    expect(AIRPORT.aircraft.length).toBeLessThanOrEqual(20);
    expect(AIRPORT.aircraft.span).toBeLessThanOrEqual(20);
  });

  it("counts the length of a stand from the nose", () => {
    const stand = site.surfaces.find((s) => s.kind === Surface.Stand)!;
    // East: the terminal is at the low x end, so nothing is flipped; west mirrors it.
    expect([stand.axis, stand.flip]).toEqual([0, false]);
    const west = airportSite(LAND, "west").surfaces.find((s) => s.kind === Surface.Stand)!;
    expect([west.axis, west.flip]).toEqual([0, true]);
  });

  it("knows whether two sites are the same", () => {
    expect(sameSite(site, airportSite(LAND))).toBe(true);
    expect(sameSite(site, airportSite([0, 0, 1056, 1300]))).toBe(false);
    expect(sameSite(site, airportSite(LAND, "west"))).toBe(false);
    expect(sameSite(null, null)).toBe(true);
    expect(sameSite(site, null)).toBe(false);
  });
});

describe("routes", () => {
  const phasesOf = (route: { duration: number; poseAt(t: number): { phase: AircraftPhase } }) => {
    const seen: AircraftPhase[] = [];
    for (let t = 0; t <= route.duration; t += 0.05) {
      const phase = route.poseAt(t).phase;
      if (seen[seen.length - 1] !== phase) seen.push(phase);
    }
    return seen;
  };

  it.each([0, 1, 2, 3, 4])("an arrival to stand %i comes down from the air and stops at the stand", (stand) => {
    const route = arrivalRoute(site, stand);
    const start = route.poseAt(0);
    expect(start.y).toBeCloseTo(AIRPORT.approachHeight);
    expect(start.fade).toBe(0);
    expect(route.poseAt(2).fade).toBe(1);
    const end = route.poseAt(route.duration);
    const parked = standPose(site, stand);
    expect(end.x).toBeCloseTo(parked.x, 3);
    expect(end.z).toBeCloseTo(parked.z, 3);
    expect(Math.cos(end.heading - parked.heading)).toBeCloseTo(1, 3);
    expect(end.y).toBe(0);
    expect(phasesOf(route)).toEqual(["approach", "landing", "taxi-in"]);
    expect(route.duration).toBeGreaterThan(15);
    expect(route.duration).toBeLessThan(45);
  });

  it.each([0, 1, 2, 3, 4])("a departure from stand %i is pushed back, rolls to the runway and climbs away", (stand) => {
    const route = departureRoute(site, stand);
    const parked = standPose(site, stand);
    const start = route.poseAt(0);
    expect([start.x, start.z]).toEqual([parked.x, parked.z]);
    expect(start.fade).toBe(1);
    // Pushed back: it moves away from the terminal while the nose still points at it.
    const pushed = route.poseAt(3);
    const moved = [pushed.x - start.x, pushed.z - start.z];
    expect(moved[0]! * Math.sin(pushed.heading) + moved[1]! * Math.cos(pushed.heading)).toBeLessThan(-1);
    const end = route.poseAt(route.duration);
    expect(end.y).toBeCloseTo(AIRPORT.climbHeight);
    expect(end.fade).toBe(0);
    expect(phasesOf(route)).toEqual(["taxi-out", "takeoff"]);
    expect(route.duration).toBeLessThan(60);
  });

  it("moves without a jump, stays on the paving while on the ground and inside the airspace", () => {
    for (let stand = 0; stand < AIRPORT_STANDS; stand++) {
      for (const route of [arrivalRoute(site, stand), departureRoute(site, stand)]) {
        let before = route.poseAt(0);
        for (let t = 0.02; t <= route.duration; t += 0.02) {
          const pose = route.poseAt(t);
          const step = Math.hypot(pose.x - before.x, pose.y - before.y, pose.z - before.z);
          expect(step).toBeLessThan(50 * 0.02 + 0.01); // never faster than 50 m/s
          expect(Math.abs(Math.sin((pose.heading - before.heading) / 2))).toBeLessThan(0.03); // turns, never flips
          expect(Math.abs(pose.pitch - before.pitch)).toBeLessThan(0.02);
          expect(pose.y).toBeGreaterThanOrEqual(0);
          if (pose.y === 0) expect(paved(site, pose.x, pose.z)).toBe(true);
          const air = site.airspace;
          expect(pose.x >= air.minX && pose.x <= air.maxX && pose.z >= air.minZ && pose.z <= air.maxZ && pose.y <= air.height).toBe(true);
          before = pose;
        }
      }
    }
  });

  it("lands in the direction of the edge and takes off against it, both on the far side of the first view", () => {
    // East: aircraft come from the north (low z) and leave to the north.
    const arrival = arrivalRoute(site, 0);
    expect(arrival.poseAt(0).z).toBeLessThan(site.bounds.minZ);
    const departure = departureRoute(site, 0);
    expect(departure.poseAt(departure.duration).z).toBeLessThan(site.bounds.minZ);
  });

  it("holds the nose level on the ground and up in the climb", () => {
    const arrival = arrivalRoute(site, 0);
    expect(arrival.poseAt(arrival.duration - 1).pitch).toBe(0);
    const departure = departureRoute(site, 0);
    expect(departure.poseAt(1).pitch).toBe(0);
    expect(departure.poseAt(departure.duration - 2).pitch).toBeGreaterThan(0.15);
  });

  it("clamps the time", () => {
    const route = arrivalRoute(site, 1);
    expect(route.poseAt(-5)).toEqual(route.poseAt(0));
    expect(route.poseAt(route.duration + 100)).toEqual(route.poseAt(route.duration));
  });
});

describe("AirportTraffic", () => {
  const agent = (name: string, working = false) => ({ name, working });
  const moving = (traffic: AirportTraffic) => traffic.aircraft.filter((a) => a.phase !== "gate" && a.phase !== "away").length;

  it("is still without an agent", () => {
    const traffic = new AirportTraffic(site);
    expect(traffic.update(0)).toBe(false);
    const version = traffic.version;
    expect(traffic.update(60_000)).toBe(false);
    expect(traffic.version).toBe(version);
    expect(traffic.aircraft.every((a) => a.phase === "away" && a.fade === 0)).toBe(true);
    expect(traffic.tower).toBe(0);
  });

  it("puts an agent that is there already at a gate at once", () => {
    const traffic = new AirportTraffic(site);
    traffic.set([agent("Claude")], 1000, false);
    expect(traffic.standOf("Claude")).toBe(0);
    expect(traffic.aircraft[0]).toMatchObject({ name: "Claude", phase: "gate", fade: 1, y: 0 });
    expect(traffic.update(1000)).toBe(false);
    expect(traffic.moving).toBe(false);
  });

  it("lets a new agent land and stand at the gate", () => {
    const traffic = new AirportTraffic(site);
    traffic.set([agent("Claude")], 1000);
    expect(traffic.aircraft[0]!.phase).toBe("approach");
    expect(traffic.update(1000)).toBe(true);
    const standing = traffic.standing;
    const seen = new Set<AircraftPhase>();
    for (let t = 1000; t < 1000 + arrivalMs(0); t += 100) {
      expect(traffic.update(t)).toBe(true);
      seen.add(traffic.aircraft[0]!.phase);
    }
    expect([...seen]).toEqual(["approach", "landing", "taxi-in"]);
    expect(traffic.update(1000 + arrivalMs(0) + 1)).toBe(false);
    expect(traffic.aircraft[0]).toMatchObject({ name: "Claude", phase: "gate" });
    expect(traffic.standing).toBeGreaterThan(standing);
  });

  it("lets the aircraft of an agent that left take off, and frees its stand", () => {
    const traffic = new AirportTraffic(site);
    traffic.set([agent("Claude")], 0, false);
    traffic.set([], 5000);
    expect(traffic.aircraft[0]!.phase).toBe("taxi-out");
    traffic.update(5000 + departureMs(0) - 2500);
    expect(traffic.aircraft[0]!.phase).toBe("takeoff");
    expect(traffic.aircraft[0]!.y).toBeGreaterThan(10);
    expect(traffic.update(5000 + departureMs(0) + 1)).toBe(false);
    expect(traffic.aircraft[0]).toMatchObject({ name: "", phase: "away", fade: 0 });
    expect(traffic.standOf("Claude")).toBe(-1);
  });

  it("removes and adds at once where nothing is animated", () => {
    const traffic = new AirportTraffic(site);
    traffic.set([agent("Claude")], 0);
    traffic.set([agent("Claude"), agent("Codex")], 500, false);
    expect(traffic.aircraft.map((a) => a.phase).slice(0, 2)).toEqual(["gate", "gate"]);
    traffic.set([agent("Codex")], 900, false);
    expect(traffic.aircraft.map((a) => a.name)).toEqual(["", "Codex", "", "", ""]);
    expect(traffic.update(900)).toBe(false);
  });

  it("shows the same at a time however often it was asked", () => {
    const often = new AirportTraffic(site);
    const once = new AirportTraffic(site);
    for (const traffic of [often, once]) {
      traffic.set([agent("Claude"), agent("Codex")], 0);
      traffic.set([agent("Codex")], 20_000);
    }
    for (let t = 0; t <= 150_000; t += 16) often.update(t);
    for (const t of [47_300, 71_000, 150_000]) {
      const a = new AirportTraffic(site);
      a.set([agent("Claude"), agent("Codex")], 0);
      a.set([agent("Codex")], 20_000);
      const b = new AirportTraffic(site);
      b.set([agent("Claude"), agent("Codex")], 0);
      b.set([agent("Codex")], 20_000);
      for (let s = 20_000; s <= t; s += 7) a.update(s);
      a.update(t);
      b.update(t);
      expect(a.aircraft).toEqual(b.aircraft);
    }
    once.update(150_000);
    expect(often.aircraft).toEqual(once.aircraft);
    expect(once.aircraft.map((a) => a.phase)).toEqual(["away", "gate", "away", "away", "away"]);
  });

  it("moves one aircraft at a time", () => {
    const traffic = new AirportTraffic(site);
    traffic.set([agent("Claude"), agent("Codex"), agent("OpenCode")], 0);
    let most = 0;
    let end = 0;
    for (let t = 0; t < 200_000; t += 50) {
      const busy = traffic.update(t);
      most = Math.max(most, moving(traffic));
      if (busy) end = t;
    }
    expect(most).toBe(1);
    expect(traffic.aircraft.slice(0, 3).map((a) => [a.name, a.phase])).toEqual([["Claude", "gate"], ["Codex", "gate"], ["OpenCode", "gate"]]);
    // One after the other, with a rest of the runway in between.
    expect(end).toBeGreaterThan(arrivalMs(0) + arrivalMs(1) + arrivalMs(2));
    expect(end).toBeLessThan(arrivalMs(0) + arrivalMs(1) + arrivalMs(2) + 5000);
  });

  it("keeps an agent at its stand while others come and go", () => {
    const traffic = new AirportTraffic(site);
    traffic.set([agent("Claude"), agent("Codex")], 0, false);
    traffic.set([agent("Codex")], 100, false);
    traffic.set([agent("Codex"), agent("OpenCode")], 200, false);
    expect(traffic.standOf("Codex")).toBe(1);
    expect(traffic.standOf("OpenCode")).toBe(0);
  });

  it("lets an aircraft finish its arrival before it leaves again", () => {
    const traffic = new AirportTraffic(site);
    traffic.set([agent("Claude")], 0);
    traffic.set([], 3000);
    traffic.update(arrivalMs(0) - 500);
    expect(traffic.aircraft[0]!.phase).toBe("taxi-in");
    traffic.update(arrivalMs(0) + GATE_PAUSE_MS / 2);
    expect(traffic.aircraft[0]!.phase).toBe("gate");
    traffic.update(arrivalMs(0) + GATE_PAUSE_MS + 3000);
    expect(traffic.aircraft[0]!.phase).toBe("taxi-out");
    expect(traffic.update(arrivalMs(0) + GATE_PAUSE_MS + departureMs(0) + 1)).toBe(false);
    expect(traffic.aircraft[0]!.phase).toBe("away");
  });

  it("drops an agent that left before its aircraft was on its way", () => {
    const traffic = new AirportTraffic(site);
    traffic.set([agent("Claude"), agent("Codex")], 0);
    traffic.set([agent("Claude")], 1000);
    expect(traffic.standOf("Codex")).toBe(-1);
    traffic.update(arrivalMs(0) + 10_000);
    expect(traffic.aircraft.map((a) => a.phase)).toEqual(["gate", "away", "away", "away", "away"]);
  });

  it("lands an agent again that came back while its aircraft was leaving", () => {
    const traffic = new AirportTraffic(site);
    traffic.set([agent("Claude")], 0, false);
    traffic.set([], 1000);
    traffic.set([agent("Claude")], 6000);
    expect(traffic.aircraft[0]!.phase).toBe("taxi-out");
    traffic.update(1000 + departureMs(0) + 4000);
    expect(traffic.aircraft[0]).toMatchObject({ name: "Claude", phase: "approach" });
    expect(traffic.standOf("Claude")).toBe(0);
    traffic.update(1000 + departureMs(0) + arrivalMs(0) + 3000);
    expect(traffic.aircraft[0]!.phase).toBe("gate");
  });

  it("keeps an aircraft at the gate if its agent is back before it was pushed", () => {
    const traffic = new AirportTraffic(site);
    traffic.set([agent("Claude"), agent("Codex")], 0, false);
    traffic.set([], 1000);
    // Claude's aircraft is on its way out; Codex waits for the runway.
    expect(traffic.aircraft.map((a) => a.phase).slice(0, 2)).toEqual(["taxi-out", "gate"]);
    traffic.set([agent("Codex")], 2000);
    traffic.update(1000 + departureMs(0) + 30_000);
    expect(traffic.aircraft.map((a) => a.phase).slice(0, 2)).toEqual(["away", "gate"]);
  });

  it("makes agents wait for a stand when all are taken", () => {
    const traffic = new AirportTraffic(site);
    const names = ["A", "B", "C", "D", "E", "F"];
    traffic.set(names.map((n) => agent(n)), 0, false);
    expect(traffic.unseated.map((a) => a.name)).toEqual(["F"]);
    expect(traffic.standOf("F")).toBe(-1);
    traffic.set(names.filter((n) => n !== "B").map((n) => agent(n)), 1000);
    traffic.update(1000 + departureMs(1) + 100);
    expect(traffic.unseated).toHaveLength(0);
    expect(traffic.standOf("F")).toBe(1);
    traffic.update(1000 + departureMs(1) + arrivalMs(1) + 5000);
    expect(traffic.aircraft[1]).toMatchObject({ name: "F", phase: "gate" });
  });

  it("counts a name once", () => {
    const traffic = new AirportTraffic(site);
    traffic.set([agent("Claude"), agent("Claude"), agent("")], 0, false);
    expect(traffic.aircraft.filter((a) => a.phase === "gate")).toHaveLength(1);
  });

  it("lights the gate and the tower calmly while the agent works", () => {
    const traffic = new AirportTraffic(site);
    traffic.set([agent("Claude"), agent("Codex")], 0, false);
    expect([traffic.glow[0], traffic.tower]).toEqual([0, 0]);
    traffic.set([agent("Claude", true), agent("Codex")], 1000);
    expect(traffic.update(1000 + GLOW_MS / 3)).toBe(true);
    expect(traffic.glow[0]).toBeGreaterThan(0.2);
    expect(traffic.glow[0]).toBeLessThan(0.5);
    expect(traffic.tower).toBeCloseTo(traffic.glow[0]!);
    expect(traffic.glow[1]).toBe(0);
    expect(traffic.update(1000 + GLOW_MS + 1)).toBe(false);
    expect([traffic.glow[0], traffic.tower]).toEqual([1, 1]);
    // And out again, as calmly.
    traffic.set([agent("Claude"), agent("Codex")], 30_000);
    traffic.update(30_000 + GLOW_MS / 2);
    expect(traffic.glow[0]).toBeGreaterThan(0.3);
    expect(traffic.glow[0]).toBeLessThan(0.7);
    expect(traffic.update(30_000 + GLOW_MS + 1)).toBe(false);
    expect([traffic.glow[0], traffic.tower]).toEqual([0, 0]);
  });

  it("lights the gate only once the aircraft stands there, the tower as soon as it is on its way", () => {
    const traffic = new AirportTraffic(site);
    traffic.set([agent("Claude", true)], 0);
    traffic.update(5000);
    expect(traffic.glow[0]).toBe(0);
    expect(traffic.tower).toBe(1);
    traffic.update(arrivalMs(0) + GLOW_MS + 10);
    traffic.update(arrivalMs(0) + 2 * GLOW_MS + 20);
    expect(traffic.glow[0]).toBe(1);
  });
});

describe("pickAircraft", () => {
  const traffic = new AirportTraffic(site);
  traffic.set([{ name: "Claude", working: false }, { name: "Codex", working: false }], 0, false);
  const at = (k: number) => traffic.aircraft[k]!;

  it("finds the aircraft a ray meets", () => {
    const a = at(1);
    const hit = pickAircraft({ ox: a.x, oy: 100, oz: a.z, dx: 0, dy: -1, dz: 0 }, traffic.aircraft);
    expect(hit?.stand).toBe(1);
    expect(hit!.t).toBeGreaterThan(85);
    expect(hit!.t).toBeLessThan(100);
  });

  it("misses beside the aircraft, behind the eye and where no aircraft stands", () => {
    const a = at(0);
    expect(pickAircraft({ ox: a.x + 12, oy: 100, oz: a.z, dx: 0, dy: -1, dz: 0 }, traffic.aircraft)).toBeNull();
    expect(pickAircraft({ ox: a.x, oy: 100, oz: a.z, dx: 0, dy: 1, dz: 0 }, traffic.aircraft)).toBeNull();
    const free = site.stands[4]!;
    expect(pickAircraft({ ox: free.x, oy: 100, oz: free.z, dx: 0, dy: -1, dz: 0 }, traffic.aircraft)).toBeNull();
  });

  it("takes the nearer of two", () => {
    const [a, b] = [at(0), at(1)];
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    const ray = { ox: a.x - ((b.x - a.x) / d) * 40, oy: 1.8, oz: a.z - ((b.z - a.z) / d) * 40, dx: (b.x - a.x) / d, dy: 0, dz: (b.z - a.z) / d };
    expect(pickAircraft(ray, traffic.aircraft)?.stand).toBe(0);
  });
});

describe("agents", () => {
  it("counts an agent as working for a while after its scene", () => {
    const activity = new AgentActivity();
    expect(activity.working(0)).toBe(false);
    expect(activity.remaining(0)).toBe(0);
    activity.sceneArrived(1000);
    expect(activity.working(1000)).toBe(true);
    expect(activity.working(1000 + WORKING_MS - 1)).toBe(true);
    expect(activity.remaining(6000)).toBe(WORKING_MS - 5000);
    expect(activity.working(1000 + WORKING_MS)).toBe(false);
    // A further scene keeps the light on.
    activity.sceneArrived(15_000);
    expect(activity.working(1000 + WORKING_MS)).toBe(true);
    activity.clear();
    expect(activity.working(15_001)).toBe(false);
  });

  it("knows an agent only while the view is connected and the server named one", () => {
    expect(presentAgents("Claude", true, true)).toEqual([{ name: "Claude", working: true }]);
    expect(presentAgents("Claude", false, true)).toEqual([]);
    expect(presentAgents(null, true, false)).toEqual([]);
    expect(presentAgents("", true, false)).toEqual([]);
  });

  it("says since when an agent has been here", () => {
    const clock = (at: number) => `t${at}`;
    expect(agentLine("Claude", { at: 5, seenArriving: true }, clock)).toBe("Claude · connected since t5");
    expect(agentLine("Claude", { at: 5, seenArriving: false }, clock)).toBe("Claude · connected since before t5");
    expect(agentLine("Claude", null, clock)).toBe("Claude · connected");
  });
});

describe("airport model", () => {
  const extent = (position: Float32Array, axis: number) => {
    let [lo, hi] = [Infinity, -Infinity];
    for (let i = axis; i < position.length; i += 3) {
      lo = Math.min(lo, position[i]!);
      hi = Math.max(hi, position[i]!);
    }
    return [lo, hi];
  };

  it("draws an aircraft of the size the airport is laid out for, standing on its wheels", () => {
    const model = aircraftModel();
    const [x, y, z] = [extent(model.position, 0), extent(model.position, 1), extent(model.position, 2)];
    expect(z[1]! - z[0]!).toBeCloseTo(AIRPORT.aircraft.length, 1);
    expect(x[1]! - x[0]!).toBeCloseTo(AIRPORT.aircraft.span, 1);
    expect(y[0]).toBe(0);
    expect(y[1]).toBeCloseTo(AIRPORT.aircraft.height, 1);
    // The nose points to +z, the middle is above the origin.
    expect(z[1]).toBeCloseTo(AIRPORT.aircraft.length / 2, 1);
    expect(Math.abs(x[0]! + x[1]!)).toBeLessThan(0.01);
    // It fits on its stand, beside its neighbours.
    expect(AIRPORT.aircraft.span).toBeLessThan(2 * AIRPORT.standHalf);
    expect(2 * AIRPORT.standHalf).toBeLessThanOrEqual(24);
  });

  it("has a plain form that is the first part of the full one", () => {
    const model = aircraftModel();
    expect(model.plain).toBeGreaterThan(0);
    expect(model.plain).toBeLessThan(model.index.length);
    expect(model.plain % 3).toBe(0);
    expect(model.index.length % 3).toBe(0);
    expect(model.part).toHaveLength(model.position.length / 3);
    expect(Math.max(...model.index)).toBeLessThan(model.part.length);
    // Few triangles: five aircraft together stay below a thousand.
    expect((model.index.length / 3) * AIRPORT_STANDS).toBeLessThan(1000);
  });

  it("turns the boxes into one mesh, with a light for every lamp and for the tower", () => {
    const mesh = boxMesh(site.boxes, AIRPORT_STANDS);
    expect(mesh.position).toHaveLength(site.boxes.length * 8 * 3);
    expect(mesh.index).toHaveLength(site.boxes.length * 36);
    expect(Math.max(...mesh.index)).toBe(site.boxes.length * 8 - 1);
    const lights = new Set(mesh.light);
    expect([...lights].sort((a, b) => a - b)).toEqual([-1, 0, 1, 2, 3, 4, AIRPORT_STANDS]);
    // World space: inside what the site calls built.
    const [x, y, z] = [extent(mesh.position, 0), extent(mesh.position, 1), extent(mesh.position, 2)];
    expect(x[0]).toBeGreaterThanOrEqual(site.bounds.minX);
    expect(x[1]).toBeLessThanOrEqual(site.bounds.maxX);
    expect(z[0]).toBeGreaterThanOrEqual(site.bounds.minZ);
    expect(z[1]).toBeLessThanOrEqual(site.bounds.maxZ);
    expect(y[1]).toBeLessThanOrEqual(site.bounds.height);
  });
});

describe("airport in the city key", () => {
  it("is named only where the renderer shows one", () => {
    expect(cityKey(null).map((s) => s.title)).not.toContain("Beyond the land");
    const key = cityKey(null, false, true);
    const section = key.find((s) => s.title === "Beyond the land")!;
    expect(section.entries[0]).toMatchObject({ word: "airport", color: townColor("runway") });
    expect(section.entries[0]!.meaning).toMatch(/^where agents land/);
    expect(key.at(-1)).toBe(section);
  });

  it("explains the light of an agent that works, in the colours of the time of day", () => {
    expect(airportKey(false)[1]).toMatchObject({ color: AGENT_COLOR.day });
    expect(airportKey(true)[1]).toMatchObject({ color: AGENT_COLOR.night });
    expect(airportKey(true)[0]).toMatchObject({ color: townColor("runway", true) });
    expect(airportKey()[1]!.meaning).toMatch(/working/);
  });
});

describe("the airport in the key of a host without agents", () => {
  it("says why the gates stay empty and leaves out the light of a working agent", () => {
    const key = airportKey(false, false);
    expect(key).toHaveLength(1);
    expect(key[0]!.word).toBe("airport");
    expect(key[0]!.meaning).toMatch(/no agent can connect to this page/);
    expect(key[0]!.meaning).not.toMatch(/is connected/);
    // With agents: the airport, the light of one that works, and the small aircraft of its tool calls.
    expect(airportKey(false, true)).toHaveLength(3);
    const sections = (agents: boolean) => cityKey(null, false, true, false, false, agents);
    expect(sections(false).at(-1)!.entries).toHaveLength(1);
    expect(sections(true).at(-1)!.entries).toHaveLength(3);
  });
});
