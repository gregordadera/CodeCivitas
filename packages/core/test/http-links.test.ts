/**
 * Outgoing HTTP calls and their links to routes: the reader of `analyses.httpCalls`, the normal form of paths, and the
 * derivation between two models. The two examples `http-backend.model.json` (a service with routes) and
 * `http-frontend.model.json` (the code that calls it) are the case the contract is written for.
 */

import { describe, expect, it } from "vitest";
import {
  buildCity,
  checkConformance,
  checkData,
  checkModel,
  deriveHttpLinks,
  gateList,
  gatesOf,
  httpCallsOf,
  httpCallText,
  linkHttpCalls,
  normalizeHttpPath,
  readHttpCall,
  readRoute,
  routesLens,
  startKindOfRole,
  type HttpCall,
  type Model,
  type Route,
} from "../src/index.js";
import { readJson, validators } from "./helpers.js";

const backend = () => readJson<Model>("schema/examples/http-backend.model.json");
const frontend = () => readJson<Model>("schema/examples/http-frontend.model.json");
const { model: validModel } = validators();

const route = (verb: string, template: string, more: Partial<Route> = {}): Route => ({ source: "controller", verbs: [verb], template, ...more });
const call = (verb: string, path: string, more: Partial<HttpCall> = {}): HttpCall => ({ client: "fetch", verb, path, ...more });
/** The shape of a path in the normal form, as one text: constant text as written, `{}` a parameter, `{}?` an optional one, `**` the rest. */
const form = (text: string) => {
  const f = normalizeHttpPath(text);
  const segments = f.segments.map((s) => (s.kind === "literal" ? s.text : s.kind === "param" ? (s.optional ? "{}?" : "{}") : s.kind === "rest" ? "**" : s.text.replaceAll("\u0001", "{}")));
  return `${f.openFront ? "…" : ""}/${segments.join("/")}`;
};

describe("the normal form of a path", () => {
  it("reads every notation of a placeholder as the same segment", () => {
    for (const text of ["/api/orders/{id}", "/api/orders/{id:int}", "/api/orders/:id", "/api/orders/[id]", "/api/orders/${id}", "/api/orders/${order.id}", "/api/orders/{id:regex(^\\d{{3}}$)}"]) {
      expect(form(text), text).toBe("/api/orders/{}");
    }
  });

  it("drops what is no part of the path: scheme and host, query, fragment, empty segments, case", () => {
    expect(form("https://api.example.com:8443/Api/Orders/")).toBe("/api/orders");
    expect(form("//api.example.com/api/orders")).toBe("/api/orders");
    expect(form("/api/orders?page=${page}&size=20")).toBe("/api/orders");
    expect(form("/api/orders/${id}?expand=${what}#top")).toBe("/api/orders/{}");
    expect(form("api//orders")).toBe("/api/orders");
    expect(form("/")).toBe("/");
  });

  it("takes a placeholder before the first slash for a base address that is not known", () => {
    expect(form("${environment.apiUrl}/orders/${id}")).toBe("…/orders/{}");
    expect(form("{baseUrl}/orders")).toBe("…/orders");
    expect(form("${this.base}")).toBe("…/");
    // Behind a slash, or behind a host, the same placeholder is a segment like any other.
    expect(form("/${tenant}/orders")).toBe("/{}/orders");
    expect(form("https://${host}/orders")).toBe("/orders");
  });

  it("knows optional parameters, the rest of a path, and text around a placeholder", () => {
    expect(form("/orders/{id?}")).toBe("/orders/{}?");
    expect(form("/orders/{page=1}")).toBe("/orders/{}?");
    expect(form("/orders/:id?")).toBe("/orders/{}?");
    for (const text of ["/files/{*path}", "/files/{**path}", "/files/[...path]", "/files/[[...path]]", "/files/:path*", "/files/*"]) expect(form(text), text).toBe("/files/**");
    expect(form("/reports/Report-{id}.pdf")).toBe("/reports/report-{}.pdf");
    expect(form("/reports/report-${year}-${month}.pdf")).toBe("/reports/report-{}-{}.pdf");
  });
});

describe("the two examples: a service and the code that calls it", () => {
  it("are valid, pass the strict check without a finding, and give a city each", () => {
    const schema = readJson<Record<string, unknown>>("schema/model-0.1.schema.json");
    for (const model of [backend(), frontend()]) {
      expect(validModel(model), JSON.stringify(validModel.errors)).toBe(true);
      expect(checkModel(model)).toEqual([]);
      expect(checkData("model", model, { schema, strict: true })).toEqual([]);
      expect(buildCity(model).derived.model.skipped).toEqual({ projects: 0, types: 0, members: 0, edges: 0 });
    }
  });

  it("give one fact, one derived link, one ambiguous call, one without a counterpart and one nobody could compare", () => {
    const links = deriveHttpLinks(backend(), frontend())!;
    const routes = routesLens(backend())!.routes;
    const calls = httpCallsOf(frontend())!.calls;
    const told = links.outcomes.map((outcome, i) => `${httpCallText(calls[i]!)}: ${outcome}`);
    expect(told).toEqual([
      "GET ${this.baseUrl}/api/orders/${id}: fact",
      "POST /api/orders: derived",
      "GET /api/customers/${key}: ambiguous",
      "GET /api/reports/monthly: unmatched",
      "GET ‹link›: notComparable",
    ]);
    // The fact: a generated client names the operation one route carries.
    expect(links.links[0]).toEqual({ call: 0, route: 0, grade: "fact", by: "operationId" });
    expect(routes[0]).toMatchObject({ operationId: "Orders_GetById", template: "/api/orders/{id:int}" });
    // The derived link: verb and path fit exactly one route (GET /api/orders is another verb).
    expect(links.links[1]).toEqual({ call: 1, route: 2, grade: "derived", by: "verbAndPath" });
    expect(routes[2]).toMatchObject({ verbs: ["POST"], template: "/api/orders" });
    // The ambiguous call is no link, and the result names the routes it could mean.
    expect(links.links).toHaveLength(2);
    expect(links.candidates).toEqual({ 2: [3, 4] });
    expect(links).toMatchObject({ linked: 2, facts: 1, derived: 1, ambiguous: 1, unmatched: 1, notComparable: 1, conflicting: 0, routesNotComparable: 0, complete: true });
  });

  it("changes neither model", () => {
    const a = backend();
    const b = frontend();
    deriveHttpLinks(a, b);
    expect(a).toEqual(backend());
    expect(b).toEqual(frontend());
  });

  it("says who reaches the generated method through the relations, not through the call", () => {
    const model = frontend();
    const calls = httpCallsOf(model)!;
    const generated = calls.calls[0]!;
    expect(generated.client).toBe("generated");
    expect(model.memberEdges!.filter((e) => e.to === generated.member).map((e) => e.from)).toEqual(["m:shop-web|app.orders.OrderService.load(number)"]);
    expect(calls.byMember[generated.member!]).toEqual([0]);
    expect(calls.byClient).toEqual({ generated: 1, httpClient: 2, fetch: 2 });
  });
});

describe("not examined is not independent", () => {
  it("answers null where one of the two analyses is missing", () => {
    const noRoutes = backend();
    delete noRoutes.analyses!.routes;
    const noCalls = frontend();
    delete noCalls.analyses!.httpCalls;
    expect(deriveHttpLinks(noRoutes, frontend())).toBeNull();
    expect(deriveHttpLinks(backend(), noCalls)).toBeNull();
    expect(deriveHttpLinks({}, {})).toBeNull();
  });

  it("answers a result without links where both looked and nothing fits: examined, none found", () => {
    const calls = frontend();
    calls.analyses!.httpCalls = { version: 1, total: 0, items: [] };
    expect(deriveHttpLinks(backend(), calls)).toMatchObject({ links: [], linked: 0, unmatched: 0, complete: true });
  });

  it("says when a list is cut at its cap: an unmatched call may have its route beyond it", () => {
    const routes = backend();
    routes.analyses!.routes!.total = 40;
    routes.analyses!.routes!.cap = 5;
    expect(deriveHttpLinks(routes, frontend())!.complete).toBe(false);
    const calls = frontend();
    calls.analyses!.httpCalls!.total = 9;
    expect(deriveHttpLinks(backend(), calls)!.complete).toBe(false);
  });

  it("links the calls of a model to its own routes when it is given twice", () => {
    const both = backend();
    both.analyses!.httpCalls = { version: 1, items: [{ client: "httpClient", verb: "GET", path: "/api/orders" }] };
    expect(deriveHttpLinks(both, both)!.links).toEqual([{ call: 0, route: 1, grade: "derived", by: "verbAndPath" }]);
  });
});

describe("the rules of a link", () => {
  it("a route name that equals something is no link", () => {
    const routes = [route("GET", "/internal/orders/{id}", { name: "getOrder" })];
    // The same word as the route's name, as an operation and in the path: nothing of it is compared with the name.
    const links = linkHttpCalls(routes, [call("GET", "/getOrder/${id}", { client: "generated", operationId: "getOrder" })]);
    expect(links.links).toEqual([]);
    expect(links.outcomes).toEqual(["unmatched"]);
  });

  it("an operation is a fact also where the call states no constant path", () => {
    const routes = [route("GET", "/api/orders/{id}", { operationId: "getOrder" })];
    const links = linkHttpCalls(routes, [{ client: "generated", operationId: "getOrder", verbExpression: "options.method", pathExpression: "url_" }]);
    expect(links.links).toEqual([{ call: 0, route: 0, grade: "fact", by: "operationId" }]);
  });

  it("an operation whose verb or path contradicts the route is a conflict, not a fact", () => {
    const routes = [route("GET", "/api/orders/{id}", { operationId: "getOrder" }), route("DELETE", "/api/orders/{id}")];
    const otherPath = linkHttpCalls(routes, [call("GET", "/api/v1/customers/${id}", { client: "generated", operationId: "getOrder" })]);
    expect(otherPath).toMatchObject({ links: [], outcomes: ["conflict"], candidates: { 0: [0] }, conflicting: 1 });
    // It is not handed on to verb and path either: the client says which operation it means.
    const otherVerb = linkHttpCalls(routes, [call("DELETE", "/api/orders/${id}", { client: "generated", operationId: "getOrder" })]);
    expect(otherVerb).toMatchObject({ links: [], outcomes: ["conflict"] });
  });

  it("an operation two routes carry is ambiguous; one no route carries falls back to verb and path", () => {
    const twice = [route("GET", "/a", { operationId: "op" }), route("GET", "/b", { operationId: "op" })];
    expect(linkHttpCalls(twice, [call("GET", "/a", { operationId: "op" })])).toMatchObject({ links: [], outcomes: ["ambiguous"], candidates: { 0: [0, 1] } });
    // The provider of the service may not know its operation IDs: the address still fits, as a conclusion.
    const unknown = [route("GET", "/api/orders/{id}")];
    expect(linkHttpCalls(unknown, [call("GET", "/api/orders/${id}", { operationId: "getOrder" })]).links).toEqual([{ call: 0, route: 0, grade: "derived", by: "verbAndPath" }]);
  });

  it("the verb must fit: one of the route's, in any case of letters, or the route takes every verb", () => {
    const routes = [route("GET", "/health"), { ...route("POST", "/hook"), verbs: ["POST", "PUT"] }, route("*", "/any")];
    const links = linkHttpCalls(routes, [call("get", "/health"), call("PUT", "/hook"), call("PATCH", "/any"), call("POST", "/health")]);
    expect(links.outcomes).toEqual(["derived", "derived", "derived", "unmatched"]);
    expect(links.links.map((l) => l.route)).toEqual([0, 1, 2]);
  });

  it("constant text fits only the same constant text; a parameter of the call fits only a parameter of the route", () => {
    const routes = [route("GET", "/orders/pending"), route("GET", "/orders/{id}/items")];
    const links = linkHttpCalls(routes, [call("GET", "/orders/${id}"), call("GET", "/orders/${id}/items"), call("GET", "/orders/7/items"), call("GET", "/orders/pending/items/3")]);
    expect(links.outcomes).toEqual(["unmatched", "derived", "derived", "unmatched"]);
  });

  it("among routes that fit, the one with more constant text in common wins, as a router decides", () => {
    const routes = [route("GET", "/orders/{id}"), route("GET", "/orders/pending"), route("GET", "/{area}/{id}")];
    const links = linkHttpCalls(routes, [call("GET", "/orders/pending"), call("GET", "/orders/${id}"), call("GET", "/customers/7")]);
    expect(links.links.map((l) => [l.call, l.route])).toEqual([[0, 1], [1, 0], [2, 2]]);
    // Two routes that differ only in what their parameter accepts are not told apart.
    const same = [route("GET", "/orders/{id:int}"), route("GET", "/orders/{slug:alpha}")];
    expect(linkHttpCalls(same, [call("GET", "/orders/${key}")])).toMatchObject({ links: [], ambiguous: 1 });
  });

  it("compares the ends where a front is not known, and says so on the link", () => {
    const routes = [route("GET", "/api/v2/orders/{id}"), route("POST", "/orders", { prefixKnown: false })];
    const links = linkHttpCalls(routes, [
      call("GET", "${environment.api}/orders/${id}"),
      call("GET", "/orders/${id}", { baseKnown: false }),
      call("POST", "/api/v2/orders"),
      // With the front known on both sides, the whole path must fit.
      call("GET", "/orders/${id}"),
    ]);
    expect(links.outcomes).toEqual(["derived", "derived", "derived", "unmatched"]);
    expect(links.links).toEqual([
      { call: 0, route: 0, grade: "derived", by: "verbAndPath", prefixAssumed: true },
      { call: 1, route: 0, grade: "derived", by: "verbAndPath", prefixAssumed: true },
      { call: 2, route: 1, grade: "derived", by: "verbAndPath", prefixAssumed: true },
    ]);
  });

  it("an open front never links by parameters alone, and two routes with the same end are ambiguous", () => {
    const routes = [route("GET", "/api/orders/{id}"), route("GET", "/admin/orders")];
    expect(linkHttpCalls(routes, [call("GET", "${base}/${id}")]).outcomes).toEqual(["unmatched"]);
    expect(linkHttpCalls(routes, [call("GET", "${base}")]).outcomes).toEqual(["notComparable"]);
    const twoEnds = [route("GET", "/orders"), route("GET", "/api/orders")];
    expect(linkHttpCalls(twoEnds, [call("GET", "${base}/orders")])).toMatchObject({ links: [], outcomes: ["ambiguous"], candidates: { 0: [0, 1] } });
  });

  it("takes optional parameters and the rest of a path as the route states them", () => {
    const routes = [route("GET", "/orders/{id?}"), route("GET", "/files/{*path}"), route("GET", "/reports/report-{id}.pdf")];
    const links = linkHttpCalls(routes, [call("GET", "/orders"), call("GET", "/orders/5"), call("GET", "/files/a/b/c.txt"), call("GET", "/files"), call("GET", "/reports/report-${n}.pdf"), call("GET", "/reports/report-7.pdf"), call("GET", "/reports/summary.pdf")]);
    expect(links.outcomes).toEqual(["derived", "derived", "derived", "derived", "derived", "derived", "unmatched"]);
    expect(links.links.map((l) => l.route)).toEqual([0, 0, 1, 1, 2, 2]);
  });

  it("leaves out what states no constants, and counts it apart from what found no counterpart", () => {
    const routes: Route[] = [{ source: "minimalApi", templateExpression: "Routes.Orders", verbs: ["GET"] }, { source: "controller", template: "/x" }, route("GET", "/y")];
    const calls: HttpCall[] = [{ client: "fetch", verb: "GET", pathExpression: "url" }, { client: "axios", verbExpression: "method", path: "/y" }, call("GET", "/y"), call("GET", "/x")];
    const links = linkHttpCalls(routes, calls);
    expect(links.outcomes).toEqual(["notComparable", "notComparable", "derived", "unmatched"]);
    expect(links).toMatchObject({ notComparable: 2, unmatched: 1, routesNotComparable: 2 });
  });
});

describe("reading the calls", () => {
  it("keeps a client word it does not know, and drops an entry without one", () => {
    expect(readHttpCall({ client: "ky", verb: "GET", path: "/x", line: 3 })).toEqual({ client: "ky", verb: "GET", path: "/x", line: 3 });
    expect(readHttpCall({ verb: "GET", path: "/x" })).toBeNull();
    expect(readHttpCall({ client: "Not A Word", path: "/x" })).toBeNull();
  });

  it("reads a call that names a constant and its expression by the constant", () => {
    expect(readHttpCall({ client: "fetch", verb: "GET", verbExpression: "m", path: "/x", pathExpression: "u", baseKnown: false })).toEqual({ client: "fetch", verb: "GET", path: "/x", baseKnown: false });
  });

  it("is null without the analysis, and counts never fewer than it lists", () => {
    expect(httpCallsOf({})).toBeNull();
    expect(httpCallsOf({ analyses: {} })).toBeNull();
    const list = httpCallsOf({ analyses: { httpCalls: { version: 1, total: 1, items: [{ client: "fetch" }, { client: "xhr" }] } } })!;
    expect([list.total, list.capped]).toEqual([2, false]);
    expect(httpCallsOf({ analyses: { httpCalls: { version: 1, total: 7, cap: 2, items: [{ client: "fetch" }, { client: "xhr" }] } } })!.capped).toBe(true);
  });

  it("writes a call in one line", () => {
    expect(httpCallText({ client: "fetch", verb: "GET", path: "/api/orders/${id}" })).toBe("GET /api/orders/${id}");
    expect(httpCallText({ client: "axios", verbExpression: "method", path: "/x", baseKnown: false })).toBe("‹method› /x (base may be missing)");
    expect(httpCallText({ client: "fetch" })).toBe("‹address not known›");
  });

  it("reads the two new fields of a route, and nothing else changes for a route without them", () => {
    expect(readRoute({ source: "routeHandler", verbs: ["GET"], template: "/api/orders/[id]", operationId: "getOrder", name: "order" })).toEqual({ source: "routeHandler", verbs: ["GET"], template: "/api/orders/[id]", operationId: "getOrder", name: "order" });
    expect(readRoute({ source: "controller", template: "/x", operationId: "" })).toEqual({ source: "controller", template: "/x" });
  });
});

describe("an inherited action", () => {
  /** Two controllers answer with one action they inherit from a base type: one route per concrete controller. */
  const inherited = () => {
    const model = backend() as unknown as Record<string, any>;
    const orders = model.types.find((t: any) => t.name === "OrdersController");
    const customers = model.types.find((t: any) => t.name === "CustomersController");
    const base = { ...orders, id: "t:Shop.Api|Shop.Api.Controllers.ApiControllerBase", name: "ApiControllerBase", qualifiedName: "Shop.Api.Controllers.ApiControllerBase", modifiers: ["abstract"], files: [{ path: "Shop.Api/Controllers/ApiControllerBase.cs", start: 1, end: 12 }], metrics: { loc: 10, members: 1 } };
    const ping = { id: `m:Shop.Api|${base.qualifiedName}.Ping()`, type: base.id, name: "Ping", kind: "method", access: "public", file: 0, start: 6, end: 9, loc: 4, complexity: 1, signature: "public string Ping()" };
    model.types.push(base);
    model.members.push(ping);
    model.edges.push({ from: orders.id, to: base.id, kind: "inherit", count: 1 }, { from: customers.id, to: base.id, kind: "inherit", count: 1 });
    model.source.counts = { ...model.source.counts, types: model.types.length, members: model.members.length, edges: model.edges.length };
    const row = (type: any, template: string) => ({ source: "controller", verbs: ["GET"], template, member: ping.id, type: type.id, file: "Shop.Api/Controllers/ApiControllerBase.cs", line: 6 });
    model.analyses.routes.items.push(row(orders, "/api/orders/ping"), row(customers, "/api/customers/ping"));
    model.analyses.routes.total = model.analyses.routes.items.length;
    model.analyses.routes.bySource = { controller: model.analyses.routes.items.length };
    return { model: model as unknown as Model, orders: orders.id as string, customers: customers.id as string, base: base.id as string, ping: ping.id as string };
  };

  it("may name the concrete controller as type and the member of the base type: schema and check have no finding", () => {
    const { model } = inherited();
    expect(validModel(model), JSON.stringify(validModel.errors)).toBe(true);
    expect(checkModel(model).filter((i) => i.level === "error")).toEqual([]);
    expect(checkConformance(model).filter((i) => i.level !== "info")).toEqual([]);
  });

  it("stands at the concrete controller and at the inherited member, not at the base type", () => {
    const { model, orders, customers, base, ping } = inherited();
    const lens = routesLens(model)!;
    const text = (ids: number[] | undefined) => (ids ?? []).map((i) => lens.routes[i]!.template);
    expect(text(lens.byType[orders])).toContain("/api/orders/ping");
    expect(text(lens.byType[customers])).toContain("/api/customers/ping");
    expect(lens.byType[base]).toBeUndefined();
    expect(text(lens.byMember[ping])).toEqual(["/api/orders/ping", "/api/customers/ping"]);
  });

  it("links a call to the route of the controller it addresses", () => {
    const { model, customers } = inherited();
    const calls = frontend() as unknown as Record<string, any>;
    calls.analyses.httpCalls.items = [{ client: "httpClient", verb: "GET", path: "/api/customers/ping" }];
    calls.analyses.httpCalls.total = 1;
    calls.analyses.httpCalls.byClient = { httpClient: 1 };
    const found = deriveHttpLinks(model, calls as unknown as Model)!;
    expect(found.links).toHaveLength(1);
    expect(found.links[0]).toMatchObject({ call: 0, grade: "derived", by: "verbAndPath" });
    expect(routesLens(model)!.routes[found.links[0]!.route]!.type).toBe(customers);
  });
});

describe("a model without the new analysis, and a reader that does not know it", () => {
  it("is valid as before: the analysis and the new fields of routes are additions", () => {
    const model = frontend();
    delete model.analyses!.httpCalls;
    model.source.parts = ["members", "memberEdges"];
    expect(validModel(model)).toBe(true);
    expect(checkConformance(model)).toEqual([]);
    const routes = backend();
    for (const r of routes.analyses!.routes!.items!) {
      delete r.operationId;
      delete r.name;
    }
    delete routes.analyses!.routes!.bySource;
    expect(validModel(routes)).toBe(true);
    expect(checkConformance(routes)).toEqual([]);
  });

  it("is passed over by a reader of the structure: the city is the same with and without it", () => {
    const withCalls = frontend();
    const without = frontend();
    delete without.analyses!.httpCalls;
    const a = buildCity(withCalls);
    const b = buildCity(without);
    expect(a.city.nodeCount).toBe(b.city.nodeCount);
    expect(a.city.strings).toEqual(b.city.strings);
    expect(routesLens(withCalls)).toBeNull();
  });

  it("is refused where it breaks its own shape: a client that is no word, a line below 1", () => {
    const bad = frontend();
    (bad.analyses!.httpCalls!.items![0] as { client: string }).client = "Http Client";
    expect(validModel(bad)).toBe(false);
    const line = frontend();
    line.analyses!.httpCalls!.items![0]!.line = 0;
    expect(validModel(line)).toBe(false);
    const noVersion = frontend();
    delete (noVersion.analyses!.httpCalls as { version?: number }).version;
    expect(validModel(noVersion)).toBe(false);
  });
});

describe("what the check says about the new fields", () => {
  const codes = (model: Model) => checkConformance(model).map((i) => `${i.level} ${i.code} ${i.at}`);

  it("names a call that leads to no member or type of the model", () => {
    const model = frontend();
    model.analyses!.httpCalls!.items![1]!.member = "m:shop-web|app.orders.OrderService.gone()";
    model.analyses!.httpCalls!.items![2]!.type = "t:shop-web|app.Gone";
    expect(codes(model)).toEqual(["warning unknown-http-call-ref /analyses/httpCalls/items/1/member", "warning unknown-http-call-ref /analyses/httpCalls/items/2/type"]);
  });

  it("names a constant beside its expression, an absolute path, a total below the list and a list over its cap", () => {
    const model = frontend();
    const items = model.analyses!.httpCalls!.items!;
    items[0]!.verbExpression = "method";
    items[1]!.pathExpression = "url";
    items[2]!.file = "C:/work/shop-web/src/app/customers/customer.service.ts";
    model.analyses!.httpCalls!.total = 2;
    model.analyses!.httpCalls!.cap = 3;
    expect(codes(model)).toEqual([
      "warning constant-and-expression /analyses/httpCalls/items/0/verbExpression",
      "warning constant-and-expression /analyses/httpCalls/items/1/pathExpression",
      "warning absolute-path /analyses/httpCalls/items/2/file",
      "warning total-below-list /analyses/httpCalls/total",
      "warning list-over-cap /analyses/httpCalls/items",
    ]);
  });

  it("names two routes that share an operation ID", () => {
    const model = backend();
    model.analyses!.routes!.items![1]!.operationId = "Orders_GetById";
    expect(codes(model)).toEqual(["warning duplicate-operation-id /analyses/routes/items/1/operationId"]);
  });

  it("names the part without its analysis, and knows the part and the analysis by name", () => {
    const model = frontend();
    delete model.analyses!.httpCalls;
    expect(codes(model)).toEqual(["warning part-without-data /source/parts/2"]);
    expect(codes(frontend())).toEqual([]);
  });
});

describe("the role of an entrance the router shows", () => {
  it("a component a table of routes names is a gate of the kind page, by a certain role", () => {
    const model = frontend();
    const { city } = buildCity(model);
    const gates = gatesOf(city)!;
    const list = gateList(gates).map((s) => ({ id: city.strings[city.idRef[s.node]!], kind: s.kind, source: s.source, certain: s.certain }));
    expect(list).toEqual([{ id: "t:shop-web|app.orders.OrderListComponent", kind: "page", source: "role", certain: true }]);
  });

  it("the role words: page for what the router shows, endpoint for a handler of requests", () => {
    expect(startKindOfRole("page")).toBe("page");
    expect(startKindOfRole("endpoint")).toBe("request");
  });
});
