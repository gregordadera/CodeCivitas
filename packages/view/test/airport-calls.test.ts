import { describe, expect, it } from "vitest";
import {
  AIRPORT,
  AIRPORT_PADS,
  AirportTraffic,
  airportSite,
  arrivalRoute,
  GLOW_MS,
  HURRY,
  HURRY_RAMP_MS,
  PAD_LINGER_MS,
  PAD_PAUSE_MS,
  padPose,
  pickAircraft,
  routeMs,
  RUNWAY_GAP_MS,
  shuttleArrivalRoute,
  shuttleDepartureRoute,
  Surface,
  type AgentCall,
  type AircraftPhase,
  type AirportSide,
  type AirportSite,
  wallMs,
} from "../src/render/airport.js";

const LAND: [number, number, number, number] = [0, 0, 1056, 1341];
const site = airportSite(LAND);
const inMs = (pad: number) => shuttleArrivalRoute(site, pad).duration * 1000;
const outMs = (pad: number) => shuttleDepartureRoute(site, pad).duration * 1000;

function paved(s: AirportSite, x: number, z: number): boolean {
  return s.surfaces.some(({ rect: [rx, rz, w, d] }) => x >= rx - 0.01 && x <= rx + w + 0.01 && z >= rz - 0.01 && z <= rz + d + 0.01);
}

const call = (id: string, agent = "claude", running = true): AgentCall => ({ id, agent, name: agent === "claude" ? "Claude" : agent, running });
const phases = (traffic: AirportTraffic) => traffic.shuttles.map((s) => s.phase);
/** Aircraft of either kind that are in the air or roll on the runway. */
const onRunway = (traffic: AirportTraffic) => [...traffic.aircraft, ...traffic.shuttles].filter((a) => a.phase === "approach" || a.phase === "landing" || a.phase === "takeoff").length;

describe("pads of the small aircraft", () => {
  it("lie across the runway from the terminal, paved, each facing the runway", () => {
    for (const side of ["east", "west", "north", "south"] as AirportSide[]) {
      const s = airportSite(LAND, side);
      expect(s.pads).toHaveLength(AIRPORT_PADS);
      expect(s.surfaces.filter((x) => x.kind === Surface.Pad).map((x) => x.pad)).toEqual([0, 1, 2, 3]);
      const centre = [LAND[2] / 2, LAND[3] / 2];
      const far = (x: number, z: number) => Math.hypot(x - centre[0]!, z - centre[1]!);
      s.pads.forEach((pad, k) => {
        expect(paved(s, pad.x, pad.z)).toBe(true);
        // Further out than every stand of the terminal, and the nose points back to the land.
        expect(far(pad.x, pad.z)).toBeGreaterThan(Math.max(...s.stands.map((stand) => far(stand.x, stand.z))) - 60);
        expect(far(pad.x + Math.sin(pad.heading), pad.z + Math.cos(pad.heading))).toBeLessThan(far(pad.x, pad.z));
        const pose = padPose(s, k);
        expect([pose.x, pose.z, pose.y, pose.phase]).toEqual([pad.x, pad.z, 0, "gate"]);
      });
    }
    // Beyond the runway, not between it and the terminal.
    expect(AIRPORT.padV).toBeGreaterThan(AIRPORT.runwayV + AIRPORT.runwayWidth / 2);
  });
});

describe("routes of the small aircraft", () => {
  const phasesOf = (route: { duration: number; poseAt(t: number): { phase: AircraftPhase } }) => {
    const seen: AircraftPhase[] = [];
    for (let t = 0; t <= route.duration; t += 0.05) {
      const phase = route.poseAt(t).phase;
      if (seen[seen.length - 1] !== phase) seen.push(phase);
    }
    return seen;
  };

  it.each([0, 1, 2, 3])("an arrival to pad %i comes down low and short and stops on its pad", (pad) => {
    const route = shuttleArrivalRoute(site, pad);
    const start = route.poseAt(0);
    expect(start.y).toBeCloseTo(AIRPORT.shuttle.approachHeight);
    expect(start.fade).toBe(0);
    const end = route.poseAt(route.duration);
    const parked = padPose(site, pad);
    expect(end.x).toBeCloseTo(parked.x, 3);
    expect(end.z).toBeCloseTo(parked.z, 3);
    expect(Math.cos(end.heading - parked.heading)).toBeCloseTo(1, 3);
    expect(end.y).toBe(0);
    expect(phasesOf(route)).toEqual(["approach", "landing", "taxi-in"]);
    // A call is a short thing: its aircraft is there in about half the time an agent's takes.
    expect(route.duration).toBeLessThan(0.7 * arrivalRoute(site, 0).duration);
    expect(route.phaseStart("landing")).toBeGreaterThan(3);
    expect(route.phaseStart("taxi-in")).toBeGreaterThan(route.phaseStart("landing"));
    expect(route.phaseStart("takeoff")).toBe(route.duration);
  });

  it.each([0, 1, 2, 3])("a departure from pad %i rolls straight onto the runway and climbs away", (pad) => {
    const route = shuttleDepartureRoute(site, pad);
    const parked = padPose(site, pad);
    const start = route.poseAt(0);
    expect([start.x, start.z, start.fade]).toEqual([parked.x, parked.z, 1]);
    const end = route.poseAt(route.duration);
    expect(end.y).toBeCloseTo(AIRPORT.shuttle.climbHeight);
    expect(end.fade).toBe(0);
    expect(phasesOf(route)).toEqual(["taxi-out", "takeoff"]);
    expect(route.duration).toBeLessThan(20);
  });

  it("move without a jump, stay on the paving while on the ground and inside the airspace", () => {
    for (let pad = 0; pad < AIRPORT_PADS; pad++) {
      for (const route of [shuttleArrivalRoute(site, pad), shuttleDepartureRoute(site, pad)]) {
        let before = route.poseAt(0);
        for (let t = 0.02; t <= route.duration; t += 0.02) {
          const pose = route.poseAt(t);
          expect(Math.hypot(pose.x - before.x, pose.y - before.y, pose.z - before.z)).toBeLessThan(35 * 0.02 + 0.01);
          expect(Math.abs(Math.sin((pose.heading - before.heading) / 2))).toBeLessThan(0.03);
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
});

describe("tool calls at the airport", () => {
  it("is still without a call", () => {
    const traffic = new AirportTraffic(site);
    traffic.setCalls([], 0);
    expect(traffic.update(100)).toBe(false);
    expect(phases(traffic)).toEqual(["away", "away", "away", "away"]);
    expect(traffic.wakeAt).toBe(Infinity);
  });

  it("a call that begins brings a small aircraft; it stands lit while the call runs and leaves when it is over", () => {
    const traffic = new AirportTraffic(site);
    traffic.setCalls([call("a")], 0);
    expect(traffic.shuttles[0]).toMatchObject({ phase: "approach", name: "Claude", calls: 1, running: 1 });
    expect(traffic.moving).toBe(true);
    // The tower says at once that somebody works, the pad only once the aircraft stands there.
    traffic.update(GLOW_MS);
    expect(traffic.tower).toBe(1);
    expect(traffic.padGlow[0]).toBe(0);
    expect(traffic.update(inMs(0) - 100)).toBe(true);
    expect(traffic.shuttles[0]!.phase).toBe("taxi-in");
    traffic.update(inMs(0) + 1);
    expect(traffic.padGlow[0]).toBe(0);
    traffic.update(inMs(0) + GLOW_MS + 1);
    expect(traffic.shuttles[0]).toMatchObject({ ...padPose(site, 0), name: "Claude", calls: 1, running: 1 });
    expect(traffic.padGlow[0]).toBe(1);
    // It stays for as long as the call runs, and nothing needs a frame meanwhile.
    expect(traffic.update(120_000)).toBe(false);
    expect(traffic.shuttles[0]!.phase).toBe("gate");

    traffic.setCalls([call("a", "claude", false)], 130_000);
    expect(traffic.shuttles[0]).toMatchObject({ phase: "taxi-out", running: 0 });
    traffic.update(130_000 + GLOW_MS);
    expect([traffic.padGlow[0], traffic.tower]).toEqual([0, 0]);
    traffic.update(130_000 + outMs(0) - 100);
    expect(traffic.shuttles[0]!.phase).toBe("takeoff");
    expect(traffic.update(130_000 + outMs(0) + 1)).toBe(false);
    expect(traffic.shuttles[0]).toMatchObject({ phase: "away", name: "", calls: 0 });
  });

  it("a short call is still seen: its aircraft lands, stands a moment and leaves", () => {
    const traffic = new AirportTraffic(site);
    traffic.setCalls([call("a")], 0);
    traffic.setCalls([call("a", "claude", false)], 400);
    traffic.setCalls([], 12_000);
    traffic.update(inMs(0) + 100);
    expect(traffic.shuttles[0]).toMatchObject({ phase: "gate", calls: 1, running: 0 });
    expect(traffic.padGlow[0]).toBe(0);
    traffic.update(inMs(0) + PAD_PAUSE_MS - 100);
    expect(traffic.shuttles[0]!.phase).toBe("gate");
    traffic.update(inMs(0) + PAD_PAUSE_MS + 100);
    expect(traffic.shuttles[0]!.phase).toBe("taxi-out");
  });

  it("takes a call that is no longer named for one that ended", () => {
    const traffic = new AirportTraffic(site);
    traffic.setCalls([call("a")], 0);
    traffic.update(40_000);
    traffic.setCalls([], 50_000);
    expect(traffic.shuttles[0]).toMatchObject({ phase: "taxi-out", running: 0 });
  });

  it("calls that begin while the aircraft of their agent is on its way in ride with it", () => {
    const traffic = new AirportTraffic(site);
    traffic.setCalls([call("a")], 0);
    traffic.setCalls([call("a", "claude", false), call("b")], 3000);
    traffic.setCalls([call("a", "claude", false), call("b"), call("c")], 9000);
    expect(traffic.shuttles.map((s) => s.calls)).toEqual([3, 0, 0, 0]);
    expect(traffic.shuttles[0]!.running).toBe(2);
    traffic.update(inMs(0) + 1);
    expect(phases(traffic)).toEqual(["gate", "away", "away", "away"]);
  });

  it("the next call of an agent whose aircraft stands brings the next aircraft: the busier, the more traffic", () => {
    const traffic = new AirportTraffic(site);
    traffic.setCalls([call("a")], 0);
    traffic.update(30_000);
    traffic.setCalls([call("a"), call("b")], 30_000);
    expect(traffic.shuttles.map((s) => [s.name, s.calls, s.phase])).toEqual([["Claude", 1, "gate"], ["Claude", 1, "approach"], ["", 0, "away"], ["", 0, "away"]]);
  });

  it("keeps the calls of several agents apart, each aircraft with the name of its agent", () => {
    const traffic = new AirportTraffic(site);
    traffic.setCalls([call("a"), call("x", "Codex"), call("b"), call("y", "Codex #2")], 0);
    expect(traffic.shuttles.map((s) => [s.name, s.calls])).toEqual([["Claude", 2], ["Codex", 1], ["Codex #2", 1], ["", 0]]);
    traffic.update(200_000);
    traffic.update(200_000 + GLOW_MS);
    expect(phases(traffic)).toEqual(["gate", "gate", "gate", "away"]);
    expect([...traffic.padGlow]).toEqual([1, 1, 1, 0]);
  });

  it("loses no call when every pad is taken: it rides with an aircraft that has not left", () => {
    const traffic = new AirportTraffic(site);
    const five = ["A", "B", "C", "D", "E"].map((agent) => call(`call-${agent}`, agent));
    traffic.setCalls(five.slice(0, 4), 0);
    traffic.update(200_000);
    // An agent with an aircraft of its own that stands: there.
    traffic.setCalls([...five.slice(0, 4), call("again", "B")], 200_000);
    expect(traffic.shuttles.map((s) => s.calls)).toEqual([1, 2, 1, 1]);
    // An agent without one: with the newest.
    traffic.setCalls([...five, call("again", "B")], 201_000);
    expect(traffic.shuttles.map((s) => s.calls).reduce((a, b) => a + b)).toBe(6);
    expect(traffic.shuttles.map((s) => s.running).reduce((a, b) => a + b)).toBe(6);
    expect(phases(traffic)).toEqual(["gate", "gate", "gate", "gate"]);
    // When they all end, every aircraft leaves, one after the other.
    traffic.setCalls([], 210_000);
    let end = 0;
    for (let t = 210_000; t < 400_000; t += 50) if (traffic.update(t)) end = t;
    expect(phases(traffic)).toEqual(["away", "away", "away", "away"]);
    expect(end).toBeLessThan(210_000 + 4 * (outMs(0) + RUNWAY_GAP_MS) + 1000);
  });

  it("gives the runway to one aircraft at a time, large or small, in the order they asked", () => {
    const traffic = new AirportTraffic(site);
    traffic.set([{ name: "Claude", working: true }], 0);
    traffic.setCalls([call("a")], 500);
    traffic.setCalls([call("a"), call("x", "Codex")], 1000);
    let most = 0;
    let sameTime = 0;
    const landed: string[] = [];
    const seen = new Set<string>();
    for (let t = 1000; t < 150_000; t += 50) {
      if (t === 60_000) traffic.set([{ name: "Claude", working: true }, { name: "Codex", working: false }], t);
      if (t === 70_000) traffic.setCalls([call("x", "Codex")], t);
      if (t === 80_000) traffic.set([{ name: "Codex", working: false }], t);
      traffic.update(t);
      most = Math.max(most, onRunway(traffic));
      const inMotion = [...traffic.aircraft, ...traffic.shuttles].filter((a) => a.phase !== "gate" && a.phase !== "away").length;
      sameTime = Math.max(sameTime, inMotion);
      traffic.aircraft.forEach((a, k) => a.phase === "landing" && !seen.has(`A${k}:${a.name}`) && (seen.add(`A${k}:${a.name}`), landed.push(a.name)));
      traffic.shuttles.forEach((a, k) => a.phase === "landing" && !seen.has(`S${k}`) && (seen.add(`S${k}`), landed.push(`small ${a.name}`)));
    }
    expect(most).toBe(1);
    // But one may roll to its place while the next comes in: that is what makes it traffic.
    expect(sameTime).toBeGreaterThan(1);
    expect(landed).toEqual(["Claude", "small Claude", "small Codex", "Codex"]);
  });

  it("shows the same at a time however often it was asked", () => {
    const script = (traffic: AirportTraffic, t: number) => {
      if (t === 0) traffic.set([{ name: "Claude", working: true }], t);
      if (t === 2000) traffic.setCalls([call("a")], t);
      if (t === 30_000) traffic.setCalls([call("a"), call("x", "Codex")], t);
      if (t === 62_000) traffic.setCalls([call("x", "Codex")], t);
      if (t === 70_000) traffic.set([], t);
      if (t === 95_000) traffic.setCalls([], t);
    };
    const often = new AirportTraffic(site);
    const once = new AirportTraffic(site);
    const rarely = new AirportTraffic(site);
    for (let t = 0; t <= 160_000; t += 50) {
      script(often, t);
      often.update(t);
      if (t % 1000 === 0) script(once, t);
      if (t % 1000 === 0) script(rarely, t);
      if (t % 7000 === 0) rarely.update(t);
      if (t === 66_000 || t === 101_000 || t === 160_000) {
        once.update(t);
        rarely.update(t);
        expect(once.shuttles).toEqual(often.shuttles);
        expect(once.aircraft).toEqual(often.aircraft);
        expect(rarely.shuttles).toEqual(often.shuttles);
      }
    }
    expect(phases(often)).toEqual(["away", "away", "away", "away"]);
  });

  it("stands at once where the page has just loaded", () => {
    const traffic = new AirportTraffic(site);
    traffic.setCalls([call("a"), call("x", "Codex")], 5000, false);
    expect(phases(traffic)).toEqual(["gate", "gate", "away", "away"]);
    expect(traffic.moving).toBe(false);
    // From there on it flies as always.
    traffic.setCalls([call("x", "Codex")], 9000);
    expect(traffic.shuttles[0]!.phase).toBe("taxi-out");
  });
});

describe("a queue at the runway", () => {
  /** Plays the traffic in steps of 50 ms; per pad when it first touched down and first stood; the most on the runway. */
  const play = (traffic: AirportTraffic, from: number, to: number, script: (t: number) => void = () => {}) => {
    const touchdown: number[] = [];
    const stood: number[] = [];
    const gone: number[] = [];
    let most = 0;
    let jump = 0;
    let before = traffic.shuttles.map((s) => ({ ...s }));
    for (let t = from; t <= to; t += 50) {
      script(t);
      traffic.update(t);
      most = Math.max(most, onRunway(traffic));
      traffic.shuttles.forEach((s, k) => {
        if (s.phase === "landing" && touchdown[k] === undefined) touchdown[k] = t;
        if (s.phase === "gate" && stood[k] === undefined) stood[k] = t;
        if (s.phase === "away" && before[k]!.phase !== "away" && gone[k] === undefined) gone[k] = t;
        // The fastest a hurried shuttle goes, with room: never a jump.
        const was = before[k]!;
        if (s.phase !== "away" && was.phase !== "away" && was.phase !== "gate" && s.phase !== "gate") jump = Math.max(jump, Math.hypot(s.x - was.x, s.y - was.y, s.z - was.z));
      });
      before = traffic.shuttles.map((s) => ({ ...s }));
    }
    return { touchdown, stood, gone, most, jump };
  };

  it("leaves a shuttle alone at its calm pace", () => {
    const traffic = new AirportTraffic(site);
    traffic.setCalls([call("a")], 0);
    const { touchdown, stood, jump } = play(traffic, 0, 40_000);
    const route = shuttleArrivalRoute(site, 0);
    expect(touchdown[0]).toBe(Math.ceil((route.phaseStart("landing") * 1000) / 50) * 50);
    expect(stood[0]).toBe(Math.ceil(inMs(0) / 50) * 50);
    expect(jump).toBeLessThan(35 * 0.05 + 0.01);
    // A second call of the same agent after the first stands: nobody waits, so it is calm too.
    traffic.setCalls([call("a"), call("b")], 40_000);
    expect(play(traffic, 40_000, 80_000).stood[1]).toBe(40_000 + Math.ceil(inMs(1) / 50) * 50);
  });

  it("hurries the small aircraft while another waits: two agents calling together, the second lands soon after its call", () => {
    const traffic = new AirportTraffic(site);
    traffic.setCalls([call("a")], 0);
    traffic.setCalls([call("a"), call("x", "Codex")], 500);
    const { touchdown, stood, most, jump } = play(traffic, 500, 60_000);
    expect(most).toBe(1);
    // At the calm pace the second waited for the first to be clear of the runway (2.5 s after it turned off) and the
    // rest between two movements: it touched down about 21 s after its call and stood after about 35 s.
    const route = shuttleArrivalRoute(site, 0);
    const calmTouchdown = (route.phaseStart("taxi-in") + 2.5) * 1000 + RUNWAY_GAP_MS + route.phaseStart("landing") * 1000;
    expect(calmTouchdown - 500).toBeGreaterThan(20_000);
    expect(touchdown[1]! - 500).toBeLessThan(14_000);
    expect(stood[1]! - 500).toBeLessThan(22_000);
    // The first set out alone, calm, and hurried once the second waited: it stands sooner than alone.
    expect(touchdown[0]).toBeLessThan(shuttleArrivalRoute(site, 0).phaseStart("landing") * 1000);
    expect(touchdown[0]).toBeGreaterThan((shuttleArrivalRoute(site, 0).phaseStart("landing") * 1000) / HURRY);
    expect(stood[0]).toBeLessThan(inMs(0) - 5000);
    // Faster, but without a jump: at most the fastest calm speed times the hurry.
    expect(jump).toBeLessThan(35 * HURRY * 0.05 + 0.01);
  });

  it("lets departures in a row go sooner, one at a time on the runway", () => {
    const traffic = new AirportTraffic(site);
    traffic.setCalls(["A", "B", "C", "D"].map((agent) => call(`c-${agent}`, agent)), 0, false);
    traffic.setCalls([], 10_000);
    const { gone, most } = play(traffic, 10_000, 200_000);
    expect(most).toBe(1);
    const last = Math.max(...gone);
    // The calm pace needed four departures with the rest of the runway between them.
    expect(last - 10_000).toBeLessThan(4 * (outMs(0) + RUNWAY_GAP_MS) - 15_000);
    // Every one of them left.
    expect(gone.filter((t) => t !== undefined).length).toBe(4);
  });

  it("shows the same at a time however often it was asked, also while it hurries", () => {
    const script = (traffic: AirportTraffic, t: number) => {
      if (t === 0) traffic.set([{ name: "Claude", working: true }], t);
      if (t === 1000) traffic.setCalls([call("a")], t);
      if (t === 4000) traffic.setCalls([call("a"), call("x", "Codex")], t);
      if (t === 9000) traffic.setCalls([call("a"), call("x", "Codex"), call("y", "Codex #2")], t);
      if (t === 40_000) traffic.setCalls([call("x", "Codex")], t);
      if (t === 41_000) traffic.setCalls([], t);
      if (t === 42_000) traffic.set([], t);
    };
    const often = new AirportTraffic(site);
    const rarely = new AirportTraffic(site);
    for (let t = 0; t <= 150_000; t += 50) {
      script(often, t);
      often.update(t);
      if (t % 1000 === 0) script(rarely, t);
      if (t % 13_000 === 0) rarely.update(t);
      if (t % 5000 === 0) {
        rarely.update(t);
        expect(rarely.shuttles).toEqual(often.shuttles);
        expect(rarely.aircraft).toEqual(often.aircraft);
      }
    }
    expect(phases(often)).toEqual(["away", "away", "away", "away"]);
  });

  it("speeds up evenly: the route time and the clock time are each other's inverse", () => {
    expect(routeMs(1000, Infinity, 5000)).toBe(4000);
    expect(wallMs(1000, Infinity, 4000)).toBe(5000);
    for (const [start, hurry] of [[0, 0], [1000, 3000], [0, 250]] as const) {
      let before = routeMs(start, hurry, start);
      let pace = 1;
      for (let t = start + 10; t < start + 20_000; t += 10) {
        const r = routeMs(start, hurry, t);
        expect(wallMs(start, hurry, r)).toBeCloseTo(t, 6);
        const now = (r - before) / 10;
        // The pace never falls, never jumps by more than the ramp allows, and ends at HURRY.
        expect(now).toBeGreaterThanOrEqual(pace - 1e-9);
        expect(now - pace).toBeLessThanOrEqual(((HURRY - 1) * 10) / HURRY_RAMP_MS + 1e-9);
        pace = now;
        before = r;
      }
      expect(pace).toBeCloseTo(HURRY, 9);
    }
  });
});

describe("tool calls where nothing moves by itself", () => {
  it("shows them as aircraft that stand, lit while a call runs, and never one that moves", () => {
    const traffic = new AirportTraffic(site);
    traffic.setStill(true, 0);
    traffic.setCalls([call("a"), call("x", "Codex")], 1000);
    expect(traffic.shuttles.map((s) => [s.name, s.phase, s.running])).toEqual([["Claude", "gate", 1], ["Codex", "gate", 1], ["", "away", 0], ["", "away", 0]]);
    expect(traffic.moving).toBe(false);
    traffic.update(1000 + GLOW_MS);
    expect([...traffic.padGlow]).toEqual([1, 1, 0, 0]);
    expect(traffic.tower).toBe(1);
    expect(traffic.update(60_000)).toBe(false);
    expect(traffic.wakeAt).toBe(Infinity);
  });

  it("keeps the aircraft of an agent that calls one tool after the other, and takes it away a while after the last", () => {
    const traffic = new AirportTraffic(site);
    traffic.setStill(true, 0);
    traffic.setCalls([call("a")], 1000);
    traffic.setCalls([call("a", "claude", false)], 2000);
    expect(traffic.shuttles[0]).toMatchObject({ phase: "gate", calls: 1, running: 0 });
    expect(traffic.wakeAt).toBe(2000 + PAD_LINGER_MS);
    // The light goes out, and then no frame is needed until the time is over.
    expect(traffic.update(2000 + GLOW_MS)).toBe(false);
    traffic.setCalls([call("a", "claude", false), call("b")], 5000);
    expect(traffic.shuttles.map((s) => s.calls)).toEqual([2, 0, 0, 0]);
    expect(traffic.wakeAt).toBe(Infinity);
    traffic.setCalls([call("b", "claude", false)], 6000);
    expect(traffic.wakeAt).toBe(6000 + PAD_LINGER_MS);
    traffic.update(6000 + PAD_LINGER_MS - 1);
    expect(traffic.shuttles[0]!.phase).toBe("gate");
    let moved = false;
    for (let t = 6000; t < 6000 + PAD_LINGER_MS + 2000; t += 50) {
      traffic.update(t);
      moved ||= traffic.moving || traffic.shuttles.some((s) => s.phase !== "gate" && s.phase !== "away");
    }
    expect(moved).toBe(false);
    expect(traffic.shuttles[0]).toMatchObject({ phase: "away", calls: 0 });
    expect(traffic.wakeAt).toBe(Infinity);
  });

  it("puts down what was in the air when motion is turned off, and flies again when it is turned on", () => {
    const traffic = new AirportTraffic(site);
    traffic.set([{ name: "Claude", working: true }], 0);
    traffic.setCalls([call("a")], 0);
    traffic.update(12_000);
    expect(onRunway(traffic)).toBe(1);
    traffic.setStill(true, 12_000);
    expect(traffic.aircraft[0]!.phase).toBe("gate");
    expect(traffic.shuttles[0]!.phase).toBe("gate");
    expect(traffic.moving).toBe(false);
    traffic.setStill(false, 30_000);
    traffic.setCalls([call("a"), call("b")], 31_000);
    expect(traffic.shuttles[1]!.phase).toBe("approach");
  });
});

describe("pointing at a small aircraft", () => {
  it("finds it on its pad, and not beside it", () => {
    const traffic = new AirportTraffic(site);
    traffic.setCalls([call("a")], 0, false);
    const pad = site.pads[0]!;
    const down = (x: number, z: number) => ({ ox: x, oy: 60, oz: z, dx: 0, dy: -1, dz: 0 });
    expect(pickAircraft(down(pad.x, pad.z), traffic.shuttles, AIRPORT.shuttle.scale)).toMatchObject({ stand: 0 });
    expect(pickAircraft(down(pad.x + 9, pad.z), traffic.shuttles, AIRPORT.shuttle.scale)).toBeNull();
    expect(pickAircraft(down(site.pads[1]!.x, site.pads[1]!.z), traffic.shuttles, AIRPORT.shuttle.scale)).toBeNull();
  });
});

describe("names at the small aircraft", () => {
  it("are left out while one agent calls, and written while several are to be told apart", () => {
    const traffic = new AirportTraffic(site);
    traffic.setCalls([call("a")], 0, false);
    traffic.setCalls([call("a"), call("b")], 100, false);
    expect(traffic.padNames()).toEqual(["", "", "", ""]);
    const standing = traffic.standing;
    traffic.setCalls([call("a"), call("b"), call("x", "Codex")], 200, false);
    expect(traffic.padNames()).toEqual(["Claude", "Claude", "Codex", ""]);
    // The view writes its signs anew when that changes.
    expect(traffic.standing).toBeGreaterThan(standing);
  });

  it("change when a small aircraft comes to stand and when it leaves", () => {
    const traffic = new AirportTraffic(site);
    traffic.setCalls([call("a")], 0);
    const flying = traffic.standing;
    traffic.update(inMs(0) + 1);
    expect(traffic.standing).toBeGreaterThan(flying);
    const stood = traffic.standing;
    traffic.setCalls([], 60_000);
    expect(traffic.standing).toBeGreaterThan(stood);
  });
});
