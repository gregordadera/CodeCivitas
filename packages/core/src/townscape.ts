/**
 * Townscape: what a type looks like as a building, beyond footprint, height, colour and roof.
 *
 * Every building gets a **building form** that says what the type is for: a town hall takes requests, a
 * warehouse stores data, a factory does the work. The roof keeps saying what kind of type it is; the
 * form shows on the facade and in what stands at the building. Both are read together: a flat roof with a
 * roller door is a class that stores data.
 *
 * Where a form comes from, strongest first:
 *
 * 1. The kind, where the kind is the whole story: an interface is an open framework, an enum a kiosk, a
 *    delegate a shed.
 * 2. A test project: everything else in it is a school.
 * 3. The role of the model (`TypeNode.role`). Its origin decides how sure the form is: `fact` and `explicit`
 *    are certain, `rule` and `inferred` are a guess.
 * 4. The name: its last word ("InvoiceRepository" → warehouse), or the whole name for entry points
 *    ("Program"). A public service also by a topic before an agent word ("AuthorizationHandler" → police
 *    station, see `formOfName`). Always a guess.
 * 5. Kind and modifiers: records and structs hold data (house), static classes are tool sheds.
 * 6. The project: in a project of the user interface (Web, Blazor, WPF, …) the rest is a shop. A guess.
 * 7. Otherwise an office, the neutral form.
 *
 * A guess is drawn with paler details and named as one ("warehouse, by its name"), so the picture never claims
 * more than the model knows.
 *
 * Pure functions on plain values; the layout calls them once per type and writes the result into the city
 * package (`form`, `traits`).
 */

import type { Access, Origin, TypeKind } from "./model.js";

/**
 * What a building is for; the order is the order of the legend, and the numbers never change. Eleven forms say what
 * a type does technically; six more, from 11 on, are public services, each for a concern that runs across a
 * solution. They are rare and each has one strong sign, so seventeen still stay apart.
 */
export const BuildingForm = {
  Office: 0,
  Hall: 1,
  Station: 2,
  Warehouse: 3,
  Factory: 4,
  House: 5,
  Shop: 6,
  School: 7,
  Shed: 8,
  Kiosk: 9,
  Frame: 10,
  Police: 11,
  Fire: 12,
  Hospital: 13,
  Post: 14,
  Power: 15,
  Customs: 16,
} as const;
export type BuildingForm = (typeof BuildingForm)[keyof typeof BuildingForm];

export interface BuildingFormInfo {
  form: BuildingForm;
  key: string;
  /** One or two words for a sign, the list and the legend. */
  word: string;
  /** What it means in the code, for the legend. */
  meaning: string;
  /** How to tell it apart in the city. */
  look: string;
}

export const BUILDING_FORMS: readonly BuildingFormInfo[] = [
  { form: BuildingForm.Office, key: "office", word: "office", meaning: "service, logic, anything else", look: "rows of windows, flat canopy" },
  { form: BuildingForm.Hall, key: "hall", word: "town hall", meaning: "takes requests: controller, endpoint, hub", look: "columns, steps, flag" },
  { form: BuildingForm.Station, key: "station", word: "station", meaning: "entry point: Program, Startup", look: "large arched gate, long canopy" },
  { form: BuildingForm.Warehouse, key: "warehouse", word: "warehouse", meaning: "stores data: repository, store, cache", look: "few windows, roller door, ramp" },
  { form: BuildingForm.Factory, key: "factory", word: "factory", meaning: "does the work: handler, worker, job, builder", look: "large panes, chimney" },
  { form: BuildingForm.House, key: "house", word: "house", meaning: "holds data: entity, model, record, struct", look: "small windows, chimney" },
  { form: BuildingForm.Shop, key: "shop", word: "shop", meaning: "user interface: view, page, component", look: "shop window, striped awning" },
  { form: BuildingForm.School, key: "school", word: "school", meaning: "test", look: "clock, grey" },
  { form: BuildingForm.Shed, key: "shed", word: "shed", meaning: "tools: static helpers, extensions, delegates", look: "wooden boards, barn door" },
  { form: BuildingForm.Kiosk, key: "kiosk", word: "kiosk", meaning: "enum", look: "small, counter under a wide roof" },
  { form: BuildingForm.Frame, key: "frame", word: "framework", meaning: "interface", look: "open frame without walls" },
  { form: BuildingForm.Police, key: "police", word: "police station", meaning: "security and access: authentication, authorization, permissions, crypto", look: "blue light on the roof, chequered band, patrol car in front" },
  { form: BuildingForm.Fire, key: "fire", word: "fire station", meaning: "errors and failures: exception handler, retry, circuit breaker, fallback", look: "red gates, hose tower with a pointed roof" },
  { form: BuildingForm.Hospital, key: "hospital", word: "hospital", meaning: "state and diagnosis: health check, diagnostics, monitor, probe", look: "white building, sign with an H, helipad on the roof" },
  { form: BuildingForm.Post, key: "post", word: "post office", meaning: "messages and events: event bus, message queue, publisher, mail, notification", look: "envelope on the roof, letter box, van at the ramp" },
  { form: BuildingForm.Power, key: "power", word: "power plant", meaning: "supply: configuration, wiring of the services, start-up modules", look: "cooling tower or ringed chimney, power lines on the roof" },
  { form: BuildingForm.Customs, key: "customs", word: "customs gate", meaning: "calls to foreign systems: client, gateway, proxy", look: "archway with a barrier, battlements on the roof" },
];

/** True for the forms of public services (police station to customs gate), which stand for a concern. */
export function isPublicService(form: number): boolean {
  return form >= BuildingForm.Police && form <= BuildingForm.Customs;
}

/** Word of a form; "building" for a value outside the table. */
export function buildingFormWord(form: number): string {
  return BUILDING_FORMS[form]?.word ?? "building";
}

/** Bits and fields of `CityPackage.traits`. */
export const Trait = {
  /** Mask of the number of doors to the street: 0 = not public, 1 to 3 by the size of the public surface. */
  Doors: 0b011,
  /** The building form is a guess (name, inferred role, project), not a fact of the model. */
  Guessed: 0b100,
} as const;

export function doorsOf(traits: number): number {
  return traits & Trait.Doors;
}

export interface FormInput {
  kind: TypeKind;
  /** Simple name, type parameters allowed ("Repository<T>"). */
  name: string;
  role?: { value: string; source: Origin } | undefined;
  isStatic?: boolean;
  /** The type lies in a test project. */
  inTest?: boolean;
  /** The type lies in a project of the user interface, see `isUiProject`. */
  inUi?: boolean;
}

export interface FormResult {
  form: BuildingForm;
  /** True if the form rests on a name, an inferred role or the project alone. */
  guessed: boolean;
  /**
   * What decided, for texts: "role", "name", "kind", "project", "default"; "user" and "agent" when the zoning
   * decided (`zoning.ts`).
   */
  by: "kind" | "role" | "test" | "name" | "project" | "default" | "user" | "agent";
}

const F = BuildingForm;

/**
 * Words that decide a form, as the last word of a name or as the value of a role. Lower case.
 * The office has no list: it is what remains (Service, Manager, Facade, Provider, Validator, …).
 */
const WORDS: Readonly<Record<string, BuildingForm>> = {
  // takes requests from outside
  controller: F.Hall,
  endpoint: F.Hall,
  endpoints: F.Hall,
  hub: F.Hall,
  middleware: F.Hall,
  api: F.Hall,
  // where a program starts
  entrypoint: F.Station,
  program: F.Station,
  startup: F.Station,
  // stores data
  repository: F.Warehouse,
  repo: F.Warehouse,
  dbcontext: F.Warehouse,
  store: F.Warehouse,
  storage: F.Warehouse,
  cache: F.Warehouse,
  dao: F.Warehouse,
  database: F.Warehouse,
  archive: F.Warehouse,
  // does the work, or makes things
  handler: F.Factory,
  worker: F.Factory,
  job: F.Factory,
  consumer: F.Factory,
  processor: F.Factory,
  listener: F.Factory,
  subscriber: F.Factory,
  dispatcher: F.Factory,
  runner: F.Factory,
  pipeline: F.Factory,
  factory: F.Factory,
  builder: F.Factory,
  generator: F.Factory,
  producer: F.Factory,
  // holds data
  entity: F.House,
  model: F.House,
  dto: F.House,
  record: F.House,
  request: F.House,
  response: F.House,
  event: F.House,
  message: F.House,
  options: F.House,
  settings: F.House,
  configuration: F.House,
  config: F.House,
  snapshot: F.House,
  state: F.House,
  args: F.House,
  info: F.House,
  data: F.House,
  result: F.House,
  valueobject: F.House,
  // what the user sees
  view: F.Shop,
  page: F.Shop,
  window: F.Shop,
  dialog: F.Shop,
  component: F.Shop,
  control: F.Shop,
  form: F.Shop,
  screen: F.Shop,
  widget: F.Shop,
  viewmodel: F.Shop,
  presenter: F.Shop,
  layout: F.Shop,
  // tests
  test: F.School,
  tests: F.School,
  spec: F.School,
  specs: F.School,
  fixture: F.School,
  // small tools
  extensions: F.Shed,
  extension: F.Shed,
  helper: F.Shed,
  helpers: F.Shed,
  util: F.Shed,
  utils: F.Shed,
  utility: F.Shed,
  utilities: F.Shed,
  constants: F.Shed,
  // "Guard" in .NET mostly checks arguments (Guard.NotNull); "AuthGuard" is police by its topic, see TOPICS.
  guard: F.Shed,
  // security and access
  authenticator: F.Police,
  authorizer: F.Police,
  encryptor: F.Police,
  decryptor: F.Police,
  // errors and failures
  circuitbreaker: F.Fire,
  exceptionhandler: F.Fire,
  errorhandler: F.Fire,
  // state and diagnosis
  healthcheck: F.Hospital,
  diagnostics: F.Hospital,
  monitor: F.Hospital,
  watchdog: F.Hospital,
  probe: F.Hospital,
  heartbeat: F.Hospital,
  // carries messages and events. The message itself is the letter and stays a house. "Publisher", "Bus" or
  // "Queue" alone are as often a publishing house, a vehicle or a list, so they count only after a word of
  // messages ("EventBus", "MessagePublisher") or a topic ("EmailSender", see AGENTS).
  mailer: F.Post,
  notifier: F.Post,
  outbox: F.Post,
  mailbox: F.Post,
  servicebus: F.Post,
  ...Object.fromEntries(["message", "messages", "event", "events"].flatMap((head) => ["bus", "queue", "publisher", "subscriber", "broker", "sender"].map((carrier) => [head + carrier, F.Post]))),
  // supplies the services: wiring and start; the options it hands out are data and stay houses
  bootstrapper: F.Power,
  module: F.Power,
  installer: F.Power,
  compositionroot: F.Power,
  dependencyinjection: F.Power,
  servicecollectionextensions: F.Power,
  // calls a foreign system
  client: F.Customs,
  gateway: F.Customs,
  proxy: F.Customs,
  connector: F.Customs,
};

/**
 * Values of a role that name the concern of a type rather than a technical part, for the forms of public services
 * (`TypeNode.role`, "Authorization"). Read before `WORDS`. Not "Exception" or "Error": a role "Exception" says the
 * type is an exception, a fire and not the fire brigade. Lower case.
 */
const ROLE_WORDS: Readonly<Record<string, BuildingForm>> = {
  auth: F.Police,
  authentication: F.Police,
  authorization: F.Police,
  security: F.Police,
  errorhandling: F.Fire,
  exceptionhandling: F.Fire,
  resilience: F.Fire,
  retry: F.Fire,
  health: F.Hospital,
  diagnosis: F.Hospital,
  monitoring: F.Hospital,
  messaging: F.Post,
  notification: F.Post,
  notifications: F.Post,
  composition: F.Power,
  bootstrapping: F.Power,
  integration: F.Customs,
};

/**
 * Topics of a public service: a word anywhere before the last one that says what a type takes care of
 * ("AuthorizationHandler", "RetryPolicy", "EmailService"). A topic decides only together with a last word from
 * `AGENTS` that accepts its form; otherwise the last word keeps its own form ("PermissionRepository" stores data,
 * "HealthRecord" holds it). Whole words only: "Author" is not "Auth", "Mailing" not "Mail". Two words count
 * together as one ("HealthCheck"). Left out on purpose, because they mean other things in many solutions:
 * "Token" (of a language model, a lexer, a cancellation), "Identity" (equality of values), "Policy" (a rule of the
 * business), "Message" (a text), "Health" alone (health care), "Settings" (what a user chose), "Adapter" (the
 * pattern inside one program). Lower case.
 */
const TOPICS: Readonly<Record<string, BuildingForm>> = {
  auth: F.Police,
  authentication: F.Police,
  authorization: F.Police,
  authorize: F.Police,
  permission: F.Police,
  permissions: F.Police,
  jwt: F.Police,
  openid: F.Police,
  crypto: F.Police,
  cryptography: F.Police,
  encryption: F.Police,
  password: F.Police,
  credential: F.Police,
  credentials: F.Police,
  security: F.Police,
  login: F.Police,
  signin: F.Police,
  twofactor: F.Police,
  mfa: F.Police,
  otp: F.Police,
  exception: F.Fire,
  exceptions: F.Fire,
  error: F.Fire,
  errors: F.Fire,
  retry: F.Fire,
  circuitbreaker: F.Fire,
  fallback: F.Fire,
  resilience: F.Fire,
  healthcheck: F.Hospital,
  diagnostics: F.Hospital,
  monitoring: F.Hospital,
  telemetry: F.Hospital,
  heartbeat: F.Hospital,
  messaging: F.Post,
  mail: F.Post,
  email: F.Post,
  sms: F.Post,
  notification: F.Post,
  notifications: F.Post,
  integrationevent: F.Post,
  kafka: F.Post,
  rabbitmq: F.Post,
  configuration: F.Power,
  config: F.Power,
  servicecollection: F.Power,
  dependencyinjection: F.Power,
  hostbuilder: F.Power,
  applicationbuilder: F.Power,
  webapplication: F.Power,
  integration: F.Customs,
  external: F.Customs,
};

/**
 * Words between a topic and the last word that end the search for a topic: "LoginCommandHandler" handles a command
 * like any other, "ErrorMessageProvider" hands out texts. Lower case.
 */
const TOPIC_STOPS: ReadonlySet<string> = new Set(["command", "query", "request", "response", "message", "messages", "code", "codes", "text", "texts"]);

const SERVICES: readonly BuildingForm[] = [F.Police, F.Fire, F.Hospital, F.Post, F.Power, F.Customs];
/** Police, fire brigade and hospital deal with their concern themselves: an exception handler is the fire brigade. */
const GUARDS: readonly BuildingForm[] = [F.Police, F.Fire, F.Hospital];
const CARRIERS: readonly BuildingForm[] = [F.Post];

/**
 * Last words that take the form of a topic before them, and which forms they take. A handler of a notification
 * is not the post office: it receives the letter and does the work, so it stays a factory. Not "Validator": a
 * "PasswordValidator" is police, but most validators check the input of a command.
 */
const AGENTS: Readonly<Record<string, readonly BuildingForm[]>> = {
  service: SERVICES,
  services: SERVICES,
  manager: SERVICES,
  provider: SERVICES,
  facade: SERVICES,
  handler: GUARDS,
  middleware: GUARDS,
  filter: GUARDS,
  attribute: GUARDS,
  behavior: GUARDS,
  behaviour: GUARDS,
  interceptor: GUARDS,
  decorator: GUARDS,
  pipeline: GUARDS,
  policy: GUARDS,
  guard: GUARDS,
  checker: GUARDS,
  evaluator: GUARDS,
  verifier: GUARDS,
  hasher: GUARDS,
  bus: CARRIERS,
  queue: CARRIERS,
  publisher: CARRIERS,
  subscriber: CARRIERS,
  broker: CARRIERS,
  sender: CARRIERS,
  extensions: [F.Power],
  extension: [F.Power],
  loader: [F.Power],
  initializer: [F.Power],
};

/** Last words that name a form only after another word: a class called just "Client" is a customer. */
const NOT_ALONE: ReadonlySet<string> = new Set(["client"]);

/** Words in a project name that mark a project of the user interface. Lower case. */
const UI_WORDS: ReadonlySet<string> = new Set(["web", "blazor", "wpf", "winforms", "maui", "avalonia", "ui", "desktop", "mobile", "frontend", "razor", "mvc", "xaml", "uno", "site", "portal"]);

/**
 * Words of an identifier: "InvoiceDbContext" → ["Invoice", "Db", "Context"], "HTTPClient2" → ["HTTP", "Client2"].
 * Type parameters, dots and underscores end a word.
 */
export function nameWords(name: string): string[] {
  const cut = name.indexOf("<");
  const plain = cut >= 0 ? name.slice(0, cut) : name;
  return plain.match(/[A-Z]+(?![a-z])\d*|[A-Z]?[a-z]+\d*|\d+/g) ?? [];
}

/**
 * Form by the name, strongest first:
 *
 * 1. The last three or two words together ("ServiceCollectionExtensions", "DbContext", "HealthCheck").
 * 2. A topic before a last word that is an agent for it ("AuthorizationHandler" → police, "RetryPolicy" → fire
 *    station); of several topics the one nearest to the end.
 * 3. The last word ("InvoiceRepository" → warehouse).
 */
function formOfName(name: string): BuildingForm | undefined {
  const words = nameWords(name).map((w) => w.toLowerCase().replace(/\d+$/, ""));
  const n = words.length;
  if (n === 0) return undefined;
  if (n >= 3) {
    const three = WORDS[words[n - 3]! + words[n - 2]! + words[n - 1]!];
    if (three !== undefined) return three;
  }
  if (n >= 2) {
    const two = WORDS[words[n - 2]! + words[n - 1]!];
    if (two !== undefined) return two;
  }
  const lastWord = words[n - 1]!;
  const agent = AGENTS[lastWord];
  if (agent !== undefined) {
    const topic = topicOf(words);
    if (topic !== undefined && agent.includes(topic)) return topic;
  }
  const last = WORDS[lastWord];
  // "Program" and "Startup" name an entry point only as the whole name; "TvProgram" is something else.
  if (last === F.Station && n > 1) return undefined;
  if (n === 1 && NOT_ALONE.has(lastWord)) return undefined;
  return last;
}

/** The topic of a public service among the words before the last one, nearest to the end first. */
function topicOf(words: readonly string[]): BuildingForm | undefined {
  for (let i = words.length - 2; i >= 0; i--) {
    if (i >= 1) {
      const two = TOPICS[words[i - 1]! + words[i]!];
      if (two !== undefined) return two;
    }
    const one = TOPICS[words[i]!];
    if (one !== undefined) return one;
    if (TOPIC_STOPS.has(words[i]!)) return undefined;
  }
  return undefined;
}

/** True for a project of the user interface, going by the words of its name ("Shop.Web", "Admin.Blazor"). */
export function isUiProject(projectName: string): boolean {
  for (const word of nameWords(projectName)) if (UI_WORDS.has(word.toLowerCase())) return true;
  return false;
}

/**
 * Whether a type counts as static for its building form. The module of a file (`nativeKind: "module"`, a file of
 * TypeScript, JavaScript or another language of modules) carries `static` because the format has no other word for "no
 * instances", but it holds the code of its file, not tools beside it: it is no shed. Everything else as its modifiers say.
 */
export function staticForForm(t: { modifiers?: readonly string[] | undefined; nativeKind?: string | undefined }): boolean {
  return t.modifiers?.includes("static") === true && t.nativeKind !== "module";
}

/** The building form of a type, see the module comment for the order of the rules. */
export function classifyBuilding(input: FormInput): FormResult {
  if (input.kind === "interface") return { form: F.Frame, guessed: false, by: "kind" };
  if (input.kind === "enum") return { form: F.Kiosk, guessed: false, by: "kind" };
  if (input.kind === "delegate") return { form: F.Shed, guessed: false, by: "kind" };

  // A test project is a city of schools, whatever its classes are called.
  if (input.inTest) return { form: F.School, guessed: false, by: "test" };
  if (input.role) {
    const value = input.role.value.toLowerCase().replace(/[\s_-]+/g, "");
    const form = ROLE_WORDS[value] ?? WORDS[value];
    if (form !== undefined) return { form, guessed: input.role.source !== "fact" && input.role.source !== "explicit", by: "role" };
  }

  const holdsData = input.kind === "record" || input.kind === "struct" || input.kind === "recordStruct";
  const named = formOfName(input.name);
  // A static class called "…Extensions" is a shed by its modifier already; the name only agrees. A record or a
  // struct holds data: by its name alone it is no public service ("record ChargingConnector").
  if (named !== undefined && !(holdsData && isPublicService(named))) return { form: named, guessed: !(named === F.Shed && input.isStatic === true), by: "name" };

  if (holdsData) return { form: F.House, guessed: false, by: "kind" };
  if (input.isStatic) return { form: F.Shed, guessed: false, by: "kind" };
  if (input.inUi) return { form: F.Shop, guessed: true, by: "project" };
  return { form: F.Office, guessed: false, by: "default" };
}

/**
 * Doors to the street: a public type has an entrance, a type that is not public has none. The number
 * hints at the size of the public surface, on a coarse scale: up to 3 public members one door, up to 12 two,
 * more than that three. Without members in the model a public type has one door.
 */
export function doorsFor(access: Access, publicMembers: number | null): number {
  if (access !== "public") return 0;
  if (publicMembers === null || publicMembers <= 3) return 1;
  return publicMembers <= 12 ? 2 : 3;
}

/** Packs form traits into the byte of `CityPackage.traits`. */
export function packTraits(doors: number, guessed: boolean): number {
  return (Math.min(3, Math.max(0, doors)) & Trait.Doors) | (guessed ? Trait.Guessed : 0);
}
