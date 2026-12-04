import { describe, expect, it } from "vitest";
import {
  buildCity,
  decodeCity,
  encodeCity,
  gateList,
  gatesOf,
  gatesSummaryText,
  startAt,
  startKindOfName,
  startKindOfRole,
  startOriginText,
  type CityPackage,
  type Model,
  type Origin,
} from "../src/index.js";
import { generateModel } from "../../sample/src/generator.js";
import { makeModel, nodeIndex, tid } from "./model-builder.js";

const at = (city: CityPackage, ref: string) => nodeIndex(city).get(tid(ref))!;
const role = (m: Model, ref: string, value: string, source: Origin = "inferred") => (m.types.find((t) => t.id === tid(ref))!.role = { value, source });

/** A web project with a program, controllers, hubs and handlers; a library; tests. */
function web(): Model {
  const m = makeModel(
    [{ name: "Web" }, { name: "Core" }, { name: "Web.Tests", isTest: true }],
    [
      { project: "Web", ns: "Web", name: "Program", modifiers: ["static"] },
      { project: "Web", ns: "Web", name: "OrdersController" },
      { project: "Web", ns: "Web", name: "BaseController", modifiers: ["abstract"] },
      { project: "Web", ns: "Web", name: "ChatHub" },
      { project: "Web", ns: "Web", name: "IOrdersHub", kind: "interface" },
      { project: "Web", ns: "Web", name: "ImportWorker" },
      { project: "Web", ns: "Web", name: "PaymentHandler" },
      { project: "Web", ns: "Web", name: "AuthorizationHandler" },
      { project: "Core", ns: "Core", name: "OrderService" },
      { project: "Core", ns: "Core", name: "CreateOrderCommandHandler" },
      { project: "Core", ns: "Core", name: "S1" },
      { project: "Core", ns: "Core", name: "S2" },
      { project: "Core", ns: "Core", name: "S3" },
      { project: "Web.Tests", ns: "Web.Tests", name: "OrdersControllerTests" },
    ],
    [
      ["Web|Web.Program", "Web|Web.ImportWorker", "use"],
      ["Web|Web.OrdersController", "Core|Core.OrderService", "call"],
      ["Web|Web.OrdersController", "Web|Web.BaseController", "inherit"],
      // PaymentHandler is called by three services: a helper, not an entry.
      ["Core|Core.S1", "Web|Web.PaymentHandler", "call"],
      ["Core|Core.S2", "Web|Web.PaymentHandler", "call"],
      ["Core|Core.S3", "Web|Web.PaymentHandler", "call"],
      ["Web.Tests|Web.Tests.OrdersControllerTests", "Web|Web.OrdersController", "call"],
    ],
  );
  role(m, "Web|Web.Program", "EntryPoint", "fact");
  role(m, "Web|Web.OrdersController", "Controller");
  role(m, "Web|Web.PaymentHandler", "Handler");
  role(m, "Core|Core.OrderService", "Service", "explicit");
  return m;
}

describe("city gates", () => {
  it("reads kinds from roles and names", () => {
    expect(startKindOfRole("EntryPoint")).toBe("entry");
    expect(startKindOfRole("Controller")).toBe("request");
    expect(startKindOfRole("hosted service")).toBe("background");
    expect(startKindOfRole("Service")).toBeNull();
    expect(startKindOfName("Program")).toBe("entry");
    expect(startKindOfName("TvProgram")).toBeNull();
    expect(startKindOfName("OrdersController")).toBe("request");
    expect(startKindOfName("Repository<T>")).toBeNull();
    expect(startKindOfName("ChatHub")).toBe("request");
    expect(startKindOfName("Hub")).toBeNull();
    expect(startKindOfName("CreateOrderCommandHandler")).toBe("message");
    // A handler without a word for what it handles is no gate by name.
    expect(startKindOfName("AuthorizationHandler")).toBeNull();
    expect(startKindOfName("NightlyBackgroundService")).toBe("background");
  });

  it("takes roles first, names where there is no role, leaves out helpers, abstract types, interfaces and tests", () => {
    const { city } = buildCity(web());
    const g = gatesOf(city)!;
    const of = (ref: string) => startAt(g, at(city, ref));
    expect(of("Web|Web.Program")).toMatchObject({ kind: "entry", source: "role", certain: true });
    expect(of("Web|Web.OrdersController")).toMatchObject({ kind: "request", source: "role", certain: false });
    expect(of("Web|Web.ChatHub")).toMatchObject({ kind: "request", source: "name", certain: false });
    expect(of("Web|Web.ImportWorker")).toMatchObject({ kind: "background", source: "name" });
    expect(of("Core|Core.CreateOrderCommandHandler")).toMatchObject({ kind: "message", source: "name" });
    expect(of("Web|Web.PaymentHandler")).toBeNull();
    expect(of("Web|Web.AuthorizationHandler")).toBeNull();
    expect(of("Web|Web.BaseController")).toBeNull();
    expect(of("Web|Web.IOrdersHub")).toBeNull();
    expect(of("Core|Core.OrderService")).toBeNull();
    expect(of("Web.Tests|Web.Tests.OrdersControllerTests")).toBeNull();
    expect(g.test[at(city, "Web.Tests|Web.Tests.OrdersControllerTests")]).toBe(1);
    expect(g.total).toMatchObject({ gates: 5, roots: 0, tests: 1, bySource: { role: 2, name: 3 } });
    expect(g.total.byKind).toEqual({ entry: 1, request: 2, background: 1, message: 1 });
    const perCity = new Map(g.cities.map((c) => [city.strings[city.labelRef[c.node]!]!, c]));
    expect(perCity.get("Web")).toMatchObject({ gates: 4, tests: 0 });
    expect(perCity.get("Core")).toMatchObject({ gates: 1 });
    expect(perCity.get("Web.Tests")).toMatchObject({ gates: 0, tests: 1 });
    expect(g.cities.every((c) => c.basis === "roles")).toBe(true);
    // Gates of a city first, then by kind: the entry point leads.
    expect(gateList(g, perCity.get("Web")!.node)[0]!.node).toBe(at(city, "Web|Web.Program"));
    expect(gatesSummaryText(g)).toBe("5 gates in 2 cities (1 entry point, 2 request gates, 1 message handler and 1 background service); from roles and names");
    expect(startOriginText(of("Web|Web.Program")!)).toBe("certain role");
    expect(startOriginText(of("Web|Web.OrdersController")!)).toBe("role derived by the provider");
    expect(startOriginText(of("Web|Web.ChatHub")!)).toBe("from names");
  });

  it("takes the roots of the analysis of use where it judged, refined by the role; other roots are no gates", () => {
    const m = web();
    m.analyses = { usage: { version: 1, roots: { entryPoint: 1, framework: 2, publicApi: 1 }, notJudged: [] } };
    const usage = (ref: string, root: "entryPoint" | "framework" | "publicApi" | "declared") => (m.types.find((t) => t.id === tid(ref))!.usage = { state: "root", root });
    usage("Web|Web.Program", "entryPoint");
    usage("Web|Web.OrdersController", "framework");
    usage("Web|Web.PaymentHandler", "framework");
    usage("Core|Core.OrderService", "publicApi");
    const { city } = buildCity(m);
    const g = gatesOf(city)!;
    const of = (ref: string) => startAt(g, at(city, ref));
    expect(of("Web|Web.Program")).toMatchObject({ kind: "entry", source: "usage", certain: true });
    expect(of("Web|Web.OrdersController")).toMatchObject({ kind: "request", source: "usage" });
    // The analysis says the framework calls it: a gate, whatever its fan-in; the role names the kind.
    expect(of("Web|Web.PaymentHandler")).toMatchObject({ kind: "message", source: "usage" });
    expect(of("Core|Core.OrderService")).toMatchObject({ kind: "publicApi", source: "usage" });
    // What the analysis does not call a root is no gate, whatever its name.
    expect(of("Web|Web.ChatHub")).toBeNull();
    expect(of("Core|Core.CreateOrderCommandHandler")).toBeNull();
    expect(g.total).toMatchObject({ gates: 3, roots: 1 });
    expect(g.usage).toBe(true);
    expect(gatesSummaryText(g)).toBe("3 gates in 1 city (1 entry point, 1 request gate and 1 message handler); 1 other root (1 public API type); from the analysis of use");
  });

  it("falls back to roles and names in a city the analysis did not judge", () => {
    const m = web();
    m.analyses = { usage: { version: 1, roots: { entryPoint: 1 }, notJudged: ["p:Core"] } };
    m.types.find((t) => t.id === tid("Web|Web.Program"))!.usage = { state: "root", root: "entryPoint" };
    const { city } = buildCity(m);
    const g = gatesOf(city)!;
    expect(startAt(g, at(city, "Web|Web.ChatHub"))).toBeNull();
    expect(startAt(g, at(city, "Core|Core.CreateOrderCommandHandler"))).toMatchObject({ kind: "message", source: "name" });
    expect(g.cities.find((c) => c.gates === 1 && c.basis === "roles")).toBeDefined();
    expect(g.cities.find((c) => c.basis === "usage")!.gates).toBe(1);
  });

  it("needs only the columns of the package: a decoded package has the same gates", () => {
    const { city } = buildCity(web());
    const decoded = decodeCity(encodeCity(city));
    expect(gatesOf(decoded)!.starts).toEqual(gatesOf(city)!.starts);
  });

  it("counts the gates of the sample city by kind and source", () => {
    const { city } = buildCity(generateModel({ types: 400, seed: 7 }));
    const g = gatesOf(city)!;
    expect(g.total.gates).toBeGreaterThan(0);
    expect(g.total.bySource.usage).toBe(g.starts.length);
    expect(g.total.byKind.entry).toBeGreaterThan(0);
    expect(g.starts.every((s) => !(city.flags[s.node]! & 4))).toBe(true);
  });
});
