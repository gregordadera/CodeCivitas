import { describe, expect, it } from "vitest";
import {
  buildCity,
  BuildingForm,
  BUILDING_FORMS,
  buildingFormWord,
  checkCity,
  CITY_LINKS_MAX,
  classifyBuilding,
  decodeCity,
  doorsFor,
  doorsOf,
  encodeCity,
  isPublicService,
  isUiProject,
  LAYOUT,
  nameWords,
  NodeKind,
  Trait,
  type Member,
  type Model,
} from "@codecivitas/core";
import { lotsById, makeModel, nodeIndex, tid, unchangedShare, type TypeSpec } from "./model-builder.js";

const F = BuildingForm;

describe("building form of a type", () => {
  const form = (name: string, more: Partial<Parameters<typeof classifyBuilding>[0]> = {}) => classifyBuilding({ kind: "class", name, ...more });

  it("splits names into words", () => {
    expect(nameWords("InvoiceDbContext")).toEqual(["Invoice", "Db", "Context"]);
    expect(nameWords("HTTPClient2")).toEqual(["HTTP", "Client2"]);
    expect(nameWords("Repository<TKey, TValue>")).toEqual(["Repository"]);
    expect(nameWords("order_item")).toEqual(["order", "item"]);
  });

  it("follows the last word of the name, as a guess", () => {
    expect(form("InvoiceRepository")).toEqual({ form: F.Warehouse, guessed: true, by: "name" });
    expect(form("OrdersController").form).toBe(F.Hall);
    expect(form("ShipmentHandler").form).toBe(F.Factory);
    expect(form("TokenFactory").form).toBe(F.Factory);
    expect(form("PaymentDto").form).toBe(F.House);
    expect(form("CheckoutPage").form).toBe(F.Shop);
    expect(form("StringExtensions").form).toBe(F.Shed);
    expect(form("Repository<T>").form).toBe(F.Warehouse);
    expect(form("StockCache2").form).toBe(F.Warehouse);
  });

  it("reads two last words together", () => {
    expect(form("ShopDbContext").form).toBe(F.Warehouse);
    expect(form("CartViewModel").form).toBe(F.Shop);
    // "Context" alone says nothing: HttpContext is not a store.
    expect(form("HttpContext").form).toBe(F.Office);
  });

  it("takes entry points only by their whole name", () => {
    expect(form("Program")).toEqual({ form: F.Station, guessed: true, by: "name" });
    expect(form("Startup").form).toBe(F.Station);
    expect(form("TvProgram").form).toBe(F.Office);
  });

  it("is sure about a role that is a fact and guesses with an inferred one", () => {
    expect(form("Foo", { role: { value: "Repository", source: "fact" } })).toEqual({ form: F.Warehouse, guessed: false, by: "role" });
    expect(form("Foo", { role: { value: "Repository", source: "explicit" } }).guessed).toBe(false);
    expect(form("Foo", { role: { value: "Repository", source: "inferred" } }).guessed).toBe(true);
    expect(form("Foo", { role: { value: "Repository", source: "rule" } }).guessed).toBe(true);
    expect(form("Program", { role: { value: "EntryPoint", source: "fact" } })).toEqual({ form: F.Station, guessed: false, by: "role" });
    expect(form("Foo", { role: { value: "Entry Point", source: "fact" } }).form).toBe(F.Station);
  });

  it("lets the role win over the name, and an unknown role fall through to the name", () => {
    expect(form("OrderRepository", { role: { value: "Service", source: "fact" } }).form).toBe(F.Warehouse);
    expect(form("OrderRepository", { role: { value: "Handler", source: "fact" } }).form).toBe(F.Factory);
  });

  it("knows interfaces, enums and delegates by their kind", () => {
    expect(classifyBuilding({ kind: "interface", name: "IOrderRepository" })).toEqual({ form: F.Frame, guessed: false, by: "kind" });
    expect(classifyBuilding({ kind: "enum", name: "OrderState", inTest: true }).form).toBe(F.Kiosk);
    expect(classifyBuilding({ kind: "delegate", name: "OrderHandler" }).form).toBe(F.Shed);
  });

  it("makes records and structs houses and static classes sheds", () => {
    expect(classifyBuilding({ kind: "record", name: "Money" })).toEqual({ form: F.House, guessed: false, by: "kind" });
    expect(classifyBuilding({ kind: "struct", name: "Point" }).form).toBe(F.House);
    expect(classifyBuilding({ kind: "recordStruct", name: "Span" }).form).toBe(F.House);
    expect(form("Guards", { isStatic: true })).toEqual({ form: F.Shed, guessed: false, by: "kind" });
    expect(form("StringExtensions", { isStatic: true }).guessed).toBe(false);
    // The name still wins over the kind: a record called …Handler does the work.
    expect(classifyBuilding({ kind: "record", name: "ShipOrderHandler" }).form).toBe(F.Factory);
  });

  it("turns a test project into schools", () => {
    expect(form("InvoiceServiceTests", { inTest: true })).toEqual({ form: F.School, guessed: false, by: "test" });
    expect(form("FakeRepository", { inTest: true, role: { value: "Repository", source: "fact" } }).form).toBe(F.School);
    expect(form("InvoiceServiceTests").form).toBe(F.School);
  });

  it("falls back to a shop in a user interface project and to an office elsewhere", () => {
    expect(form("Basket", { inUi: true })).toEqual({ form: F.Shop, guessed: true, by: "project" });
    expect(form("BasketRepository", { inUi: true }).form).toBe(F.Warehouse);
    expect(form("InvoiceService")).toEqual({ form: F.Office, guessed: false, by: "default" });
    expect(isUiProject("Shop.Web")).toBe(true);
    expect(isUiProject("Admin.BlazorApp")).toBe(true);
    expect(isUiProject("Shop.Core")).toBe(false);
    expect(isUiProject("Shop.Webhooks")).toBe(false);
  });

  it("knows the public services by a topic before an agent word", () => {
    const service = (name: string, kind: Parameters<typeof classifyBuilding>[0]["kind"] = "class") => BUILDING_FORMS[classifyBuilding({ kind, name }).form]!.key;
    // police station
    expect(form("AuthorizationHandler")).toEqual({ form: F.Police, guessed: true, by: "name" });
    expect(["AuthService", "AuthenticationService", "PermissionChecker", "JwtTokenProvider", "PasswordHasher", "RequirePermissionAttribute", "AuthGuard", "SignInManager", "Authenticator", "AesEncryptor", "AuthorizationBehaviour"].map((n) => service(n))).toEqual(Array(11).fill("police"));
    // fire station
    expect(["ExceptionHandler", "GlobalExceptionHandler", "ErrorHandler", "ExceptionHandlingMiddleware", "RetryPolicy", "RetryHandler", "CircuitBreaker", "CircuitBreakerPolicy", "FallbackPolicy", "ResiliencePipeline", "UnhandledExceptionBehaviour"].map((n) => service(n))).toEqual(Array(11).fill("fire"));
    // hospital
    expect(["HealthCheck", "DatabaseHealthCheck", "HealthCheckService", "DiagnosticsService", "AppDiagnostics", "QueueMonitor", "Watchdog", "LivenessProbe", "TelemetryService"].map((n) => service(n))).toEqual(Array(9).fill("hospital"));
    // post office
    expect(["EventBus", "MessageBus", "ServiceBus", "MessageQueue", "MessagePublisher", "IntegrationEventPublisher", "EventSubscriber", "MessageBroker", "EmailSender", "NotificationService", "EmailService", "Mailer", "OrderNotifier", "Outbox", "KafkaProducerService"].map((n) => service(n))).toEqual(Array(15).fill("post"));
    // power plant
    expect(["Bootstrapper", "AppBootstrapper", "OrdersModule", "CompositionRoot", "DependencyInjection", "ServiceCollectionExtensions", "InfrastructureServiceCollectionExtensions", "HostBuilderExtensions", "ConfigurationService", "ConfigLoader", "WindsorInstaller"].map((n) => service(n))).toEqual(Array(11).fill("power"));
    // customs gate
    expect(["PaymentClient", "CatalogApiClient", "PaymentGateway", "StripePaymentGateway", "PaymentGatewayClient", "ServiceProxy", "SalesforceConnector", "ExternalApiService", "IntegrationService"].map((n) => service(n))).toEqual(Array(9).fill("customs"));
  });

  it("does not see a public service in words that only look like one", () => {
    const key = (name: string, kind: Parameters<typeof classifyBuilding>[0]["kind"] = "class") => BUILDING_FORMS[classifyBuilding({ kind, name }).form]!.key;
    // Whole words only, and the last word keeps its own form.
    expect(key("AuthorTitleRepository")).toBe("warehouse");
    expect(key("HealthRecord")).toBe("house");
    expect(key("MailingAddress")).toBe("office");
    expect(key("PowerUser")).toBe("office");
    expect(key("PermissionRepository")).toBe("warehouse");
    expect(key("AuthOptions")).toBe("house");
    expect(key("LoginViewModel")).toBe("shop");
    expect(key("HealthCheckResult")).toBe("house");
    // A message is the letter, an exception the fire, options the delivered supply.
    expect(key("OrderPlacedMessage")).toBe("house");
    expect(key("OrderNotFoundException")).toBe("office");
    expect(key("OrderConfiguration")).toBe("house");
    expect(key("JwtSettings")).toBe("house");
    expect(key("UserSettingsService")).toBe("office");
    // A handler of a notification or a command does the work; a validator checks input.
    expect(key("OrderCreatedNotificationHandler")).toBe("factory");
    expect(key("MessageHandler")).toBe("factory");
    expect(key("LoginCommandHandler")).toBe("factory");
    expect(key("GetErrorLogsQueryHandler")).toBe("factory");
    expect(key("ChangePasswordCommandValidator")).toBe("office");
    expect(key("ErrorMessageProvider")).toBe("office");
    // Words that mean other things in many solutions.
    expect(key("TokenService")).toBe("office");
    expect(key("TokenFactory")).toBe("factory");
    expect(key("AnalyzerIdentityProvider")).toBe("office");
    expect(key("DiscountPolicy")).toBe("office");
    expect(key("BookPublisher")).toBe("office");
    expect(key("InsuranceBroker")).toBe("office");
    expect(key("SchoolBus")).toBe("office");
    expect(key("PriorityQueue")).toBe("office");
    expect(key("SelectionToStrategyAdapter")).toBe("office");
    // "Guard" checks arguments: a tool shed, unless a topic makes it police ("AuthGuard" above).
    expect(key("Guard")).toBe("shed");
    expect(key("ArgumentGuard")).toBe("shed");
    expect(key("CollectionExtensions")).toBe("shed");
    expect(key("Client")).toBe("office");
    expect(key("TvProgram")).toBe("office");
    // A record or a struct holds data, whatever it is called; an interface stays a framework.
    expect(key("ChargingConnector", "record")).toBe("house");
    expect(key("EventBus", "struct")).toBe("house");
    expect(key("IAuthService", "interface")).toBe("frame");
    expect(key("AuthServiceTests")).toBe("school");
  });

  it("takes a public service from a role of the model", () => {
    expect(form("Foo", { role: { value: "Authorization", source: "fact" } })).toEqual({ form: F.Police, guessed: false, by: "role" });
    expect(form("Foo", { role: { value: "Health Check", source: "inferred" } })).toEqual({ form: F.Hospital, guessed: true, by: "role" });
    expect(form("Foo", { role: { value: "messaging", source: "explicit" } }).form).toBe(F.Post);
    expect(form("Foo", { role: { value: "Gateway", source: "rule" } }).form).toBe(F.Customs);
    expect(form("Foo", { role: { value: "Bootstrapper", source: "fact" } }).form).toBe(F.Power);
    expect(form("Foo", { role: { value: "Error_Handling", source: "fact" } }).form).toBe(F.Fire);
    // A role "Exception" says the type is an exception: the fire, not the fire brigade.
    expect(form("OrderFailed", { role: { value: "Exception", source: "inferred" } }).form).toBe(F.Office);
  });

  it("has a word for every form and keeps the numbers of the first eleven", () => {
    expect([F.Office, F.Hall, F.Station, F.Warehouse, F.Factory, F.House, F.Shop, F.School, F.Shed, F.Kiosk, F.Frame]).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(BUILDING_FORMS.slice(11).map((f) => [f.form, f.key, f.word])).toEqual([
      [11, "police", "police station"],
      [12, "fire", "fire station"],
      [13, "hospital", "hospital"],
      [14, "post", "post office"],
      [15, "power", "power plant"],
      [16, "customs", "customs gate"],
    ]);
    expect(BUILDING_FORMS.map((f) => isPublicService(f.form))).toEqual([...Array(11).fill(false), ...Array(6).fill(true)]);
    expect(new Set(BUILDING_FORMS.map((f) => f.key)).size).toBe(BUILDING_FORMS.length);
    BUILDING_FORMS.forEach((info, i) => {
      expect(info.meaning.length).toBeGreaterThan(0);
      expect(info.look.length).toBeGreaterThan(0);
      expect(info.form).toBe(i);
      expect(info.word.length).toBeGreaterThan(0);
      expect(buildingFormWord(i)).toBe(info.word);
    });
    expect(new Set(BUILDING_FORMS.map((f) => f.word)).size).toBe(BUILDING_FORMS.length);
    expect(buildingFormWord(99)).toBe("building");
  });
});

describe("doors", () => {
  it("gives only public types a door, more for a larger public surface", () => {
    expect(doorsFor("public", null)).toBe(1);
    expect(doorsFor("public", 0)).toBe(1);
    expect(doorsFor("public", 3)).toBe(1);
    expect(doorsFor("public", 4)).toBe(2);
    expect(doorsFor("public", 12)).toBe(2);
    expect(doorsFor("public", 13)).toBe(3);
    expect(doorsFor("internal", 40)).toBe(0);
    expect(doorsFor("private", null)).toBe(0);
    expect(doorsFor("protected", 5)).toBe(0);
  });
});

// One city with a service that two classes use, a repository, an entry point and a web project.
const projects = [{ name: "Shop.Core" }, { name: "Shop.Web" }, { name: "Shop.Core.Tests", isTest: true }];
const types: TypeSpec[] = [
  { project: "Shop.Core", ns: "Shop.Core", name: "InvoiceService", members: 6, loc: 200 },
  { project: "Shop.Core", ns: "Shop.Core", name: "InvoiceRepository", members: 4, loc: 80 },
  { project: "Shop.Core", ns: "Shop.Core", name: "IInvoiceStore", kind: "interface", members: 2, loc: 10 },
  { project: "Shop.Core", ns: "Shop.Core", name: "Money", kind: "record", members: 2, loc: 12 },
  { project: "Shop.Core", ns: "Shop.Core", name: "Guards", modifiers: ["static"], members: 3, loc: 30 },
  { project: "Shop.Web", ns: "Shop.Web", name: "Program", members: 1, loc: 20 },
  { project: "Shop.Web", ns: "Shop.Web", name: "CartController", members: 5, loc: 90 },
  { project: "Shop.Web", ns: "Shop.Web", name: "Basket", members: 5, loc: 60 },
  { project: "Shop.Core.Tests", ns: "Shop.Core.Tests", name: "InvoiceServiceTests", members: 8, loc: 120 },
];
const model = (): Model => {
  const m = makeModel(projects, types, [
    ["Shop.Web|Shop.Web.CartController", "Shop.Core|Shop.Core.InvoiceService", "call", 4],
    ["Shop.Web|Shop.Web.CartController", "Shop.Core|Shop.Core.InvoiceService", "inject", 1],
    ["Shop.Web|Shop.Web.Basket", "Shop.Core|Shop.Core.InvoiceService", "use", 2],
    ["Shop.Core|Shop.Core.InvoiceService", "Shop.Core|Shop.Core.InvoiceRepository", "call", 7],
    ["Shop.Core.Tests|Shop.Core.Tests.InvoiceServiceTests", "Shop.Core|Shop.Core.InvoiceService", "call", 9],
  ]);
  const byName = (name: string) => m.types.find((t) => t.name === name)!;
  byName("InvoiceRepository").access = "internal";
  byName("Program").role = { value: "EntryPoint", source: "fact" };
  byName("CartController").role = { value: "Controller", source: "inferred" };
  // Members of the service: five public, one private.
  const service = byName("InvoiceService");
  m.members = Array.from({ length: 6 }, (_, k): Member => ({ id: `m:${k}`, type: service.id, name: `M${k}`, kind: "method", access: k < 5 ? "public" : "private", file: 0, start: 2 + k, end: 2 + k, loc: 1 }));
  return m;
};

describe("townscape in the city package", () => {
  const { city, derived } = buildCity(model());
  const at = nodeIndex(city);
  const node = (reference: string) => at.get(tid(reference))!;

  it("adds the columns to a valid package", () => {
    expect(checkCity(city)).toEqual([]);
    expect(city.form?.length).toBe(city.nodeCount);
    expect(city.traits?.length).toBe(city.nodeCount);
    expect(city.fanIn?.length).toBe(city.nodeCount);
    expect(city.metresPerLine).toBeCloseTo(LAYOUT.heightAtCap / derived.locCap, 12);
  });

  it("gives every building its form", () => {
    const form = (reference: string) => city.form![node(reference)];
    expect(form("Shop.Core|Shop.Core.InvoiceService")).toBe(F.Office);
    expect(form("Shop.Core|Shop.Core.InvoiceRepository")).toBe(F.Warehouse);
    expect(form("Shop.Core|Shop.Core.IInvoiceStore")).toBe(F.Frame);
    expect(form("Shop.Core|Shop.Core.Money")).toBe(F.House);
    expect(form("Shop.Core|Shop.Core.Guards")).toBe(F.Shed);
    expect(form("Shop.Web|Shop.Web.Program")).toBe(F.Station);
    expect(form("Shop.Web|Shop.Web.CartController")).toBe(F.Hall);
    expect(form("Shop.Web|Shop.Web.Basket")).toBe(F.Shop);
    expect(form("Shop.Core.Tests|Shop.Core.Tests.InvoiceServiceTests")).toBe(F.School);
    for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] !== NodeKind.Building) expect(city.form![i]).toBe(0);
  });

  it("marks guesses and counts the doors", () => {
    const traits = (reference: string) => city.traits![node(reference)]!;
    expect(traits("Shop.Web|Shop.Web.Program") & Trait.Guessed).toBe(0); // role is a fact
    expect(traits("Shop.Web|Shop.Web.CartController") & Trait.Guessed).toBe(Trait.Guessed); // inferred role
    expect(traits("Shop.Core|Shop.Core.InvoiceRepository") & Trait.Guessed).toBe(Trait.Guessed); // by its name
    expect(traits("Shop.Core|Shop.Core.Money") & Trait.Guessed).toBe(0);
    expect(doorsOf(traits("Shop.Core|Shop.Core.InvoiceService"))).toBe(2); // five public members
    expect(doorsOf(traits("Shop.Core|Shop.Core.Money"))).toBe(1); // public, no public members known
    expect(doorsOf(traits("Shop.Core|Shop.Core.InvoiceRepository"))).toBe(0); // internal
  });

  it("counts the distinct types that depend on a building", () => {
    const fanIn = (reference: string) => city.fanIn![node(reference)];
    expect(fanIn("Shop.Core|Shop.Core.InvoiceService")).toBe(3); // controller (two kinds), basket, the test
    expect(fanIn("Shop.Core|Shop.Core.InvoiceRepository")).toBe(1);
    expect(fanIn("Shop.Web|Shop.Web.Program")).toBe(0);
  });

  it("lists the main connections between cities, strongest first", () => {
    const links = Array.from(city.links!);
    const core = city.parent[city.parent[node("Shop.Core|Shop.Core.InvoiceService")]!]!;
    const web = city.parent[city.parent[node("Shop.Web|Shop.Web.Basket")]!]!;
    const tests = city.parent[city.parent[node("Shop.Core.Tests|Shop.Core.Tests.InvoiceServiceTests")]!]!;
    expect([core, web, tests].map((i) => city.kind[i])).toEqual([NodeKind.City, NodeKind.City, NodeKind.City]);
    expect(links).toEqual([tests, core, 9, web, core, 7]);
    expect(links.length / 3).toBeLessThanOrEqual(CITY_LINKS_MAX);
  });

  it("survives the transport encoding, and a package without the columns stays valid", () => {
    const decoded = decodeCity(JSON.parse(JSON.stringify(encodeCity(city))));
    expect(Array.from(decoded.form!)).toEqual(Array.from(city.form!));
    expect(Array.from(decoded.traits!)).toEqual(Array.from(city.traits!));
    expect(Array.from(decoded.fanIn!)).toEqual(Array.from(city.fanIn!));
    expect(Array.from(decoded.links!)).toEqual(Array.from(city.links!));
    expect(decoded.metresPerLine).toBe(city.metresPerLine);
    expect(decoded.brownfields).toBeUndefined();

    const encoded = encodeCity(city);
    const { form: _f, traits: _t, fanIn: _n, links: _l, ...columns } = encoded.columns;
    const older = decodeCity({ ...encoded, columns });
    expect(older.form).toBeUndefined();
    expect(older.links).toBeUndefined();
    expect(checkCity(older)).toEqual([]);
  });

  it("reports townscape columns of the wrong length", () => {
    expect(checkCity({ ...city, form: new Uint8Array(3) }).join(" ")).toContain("column form");
    expect(checkCity({ ...city, links: new Uint32Array(4) }).join(" ")).toContain("links");
    expect(checkCity({ ...city, brownfields: new Float32Array(6) }).join(" ")).toContain("brownfields");
  });

  it("leaves the townscape out of building land", () => {
    const site = buildCity({ ...model(), types: [], edges: [], members: [] }).city;
    expect(checkCity(site)).toEqual([]);
  });
});

describe("brownfields", () => {
  const many: TypeSpec[] = Array.from({ length: 14 }, (_, k) => ({ project: "App", ns: "App.Catalog", name: `Type${String.fromCharCode(65 + k)}`, members: 5 }));
  const build = (list: TypeSpec[], plan?: Parameters<typeof buildCity>[1]) => buildCity(makeModel([{ name: "App" }], list), plan);
  const base = build(many);
  const without = (name: string) => many.filter((t) => t.name !== name);

  it("has none in a city that was never changed", () => {
    expect(base.city.brownfields).toBeUndefined();
    expect(base.plan.vacant).toBeUndefined();
  });

  it("remembers the lot of a removed class in the package and in the plan", () => {
    const gone = lotsById(base.city).get(tid("App|App.Catalog.TypeC"))!.split(",").map(Number);
    const next = build(without("TypeC"), { plan: base.plan });
    expect(checkCity(next.city)).toEqual([]);
    expect(unchangedShare(base.city, next.city)).toBe(1);
    expect(Array.from(next.city.brownfields!)).toEqual(gone);
    expect(next.plan.vacant?.length).toBe(4);
    // The lot stays a brownfield over further layouts, also after a JSON round trip of the plan.
    const again = build(without("TypeC"), { plan: JSON.parse(JSON.stringify(next.plan)) });
    expect(Array.from(again.city.brownfields!)).toEqual(gone);
    expect(again.plan).toEqual(next.plan);
  });

  it("drops the brownfield once a building stands on it", () => {
    const removed = build(without("TypeC"), { plan: base.plan });
    const gone = lotsById(base.city).get(tid("App|App.Catalog.TypeC"))!;
    const reused = build([...without("TypeC"), { project: "App", ns: "App.Catalog", name: "TypeBz", members: 5 }], { plan: removed.plan });
    expect(lotsById(reused.city).get(tid("App|App.Catalog.TypeBz"))).toBe(gone);
    expect(reused.city.brownfields).toBeUndefined();
    expect(reused.plan.vacant).toBeUndefined();
  });

  it("keeps several brownfields apart and ignores a broken list in the plan", () => {
    const two = build(without("TypeC").filter((t) => t.name !== "TypeF"), { plan: base.plan });
    expect(two.city.brownfields!.length).toBe(8);
    const broken = build(without("TypeC"), { plan: { ...two.plan, vacant: [1, 2, 3] } });
    expect(checkCity(broken.city)).toEqual([]);
  });
});
