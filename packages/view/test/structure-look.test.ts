import { describe, expect, it } from "vitest";
import { MEMBER_KINDS, Roof, TYPE_KINDS, type MemberKind } from "@codecivitas/core";
import {
  ACCESS_MARKS,
  accessMark,
  entryIcon,
  fileIcon,
  MEMBER_ICONS,
  memberIcon,
  memberLook,
  PLACE_ICONS,
  TYPE_ICONS,
  typeIcon,
  typeKindOfRoof,
  type IconId,
} from "../src/ui/structure-look.js";
import {
  ACCESS_SHAPES,
  CHEVRON,
  COLOURS,
  cssImage,
  ICONS,
  iconStyleSheet,
  svgMarkup,
  TOOL_ICONS,
  type Colour,
  type Shape,
} from "../src/ui/structure-icons.js";
import { isSearchKey, solutionText } from "../src/ui/structure-panel.js";
import { StructureTree, type TreeEntry, type TreeSource } from "../src/ui/structure-tree.js";
import { setLocale } from "../src/i18n/i18n.js";

const text = (signature: string | undefined, kind: MemberKind, name = "X", type = "Owner", typeKind: (typeof TYPE_KINDS)[number] | null = "class") => memberLook({ name, kind, ...(signature === undefined ? {} : { signature }) }, type, typeKind).text;

describe("members as Visual Studio writes them", () => {
  it("writes methods as name, parameter types and return type", () => {
    expect(text("public ColorMixResult Mix(ColorMixRequest request)", "method", "Mix")).toBe("Mix(ColorMixRequest) : ColorMixResult");
    expect(text("private bool TrySaveDirtySession(AutoSaveInputs inputs)", "method")).toBe("TrySaveDirtySession(AutoSaveInputs) : bool");
    expect(text("public void Reset()", "method")).toBe("Reset() : void");
    expect(text("public static async Task<IReadOnlyList<Invoice>> LoadAsync(string id, CancellationToken ct = default)", "method")).toBe("LoadAsync(string, CancellationToken) : Task<IReadOnlyList<Invoice>>");
  });

  it("keeps generics, arrays, nullable marks and tuples, and drops constraints", () => {
    expect(text("public T Get<T>(string key) where T : class, new()", "method")).toBe("Get<T>(string) : T");
    expect(text("public Dictionary<string,List<int>> Map(int[] a, int[,] grid, string? name)", "method")).toBe("Map(int[], int[,], string?) : Dictionary<string, List<int>>");
    expect(text("public (int Count, string Name) Pair((int a, int b) input)", "method")).toBe("Pair((int a, int b)) : (int Count, string Name)");
    expect(text("public int? Find(Func<Invoice, bool> predicate)", "method")).toBe("Find(Func<Invoice, bool>) : int?");
    expect(text("public IEnumerable<KeyValuePair<string, object?>> All()", "method")).toBe("All() : IEnumerable<KeyValuePair<string, object?>>");
    expect(text("unsafe void Copy(byte* source, int* target)", "method")).toBe("Copy(byte*, int*) : void");
  });

  it("keeps params, ref, out, in and this, and drops attributes and default values", () => {
    expect(text("public static string Format(string format, params object[] args)", "method")).toBe("Format(string, params object[]) : string");
    expect(text("public bool TryParse(string s, out int value)", "method")).toBe("TryParse(string, out int) : bool");
    expect(text("public void Swap(ref int a, ref int b)", "method")).toBe("Swap(ref int, ref int) : void");
    expect(text("public double Length(in Vector3 v)", "method")).toBe("Length(in Vector3) : double");
    expect(text("public static string Trim(this string s)", "method")).toBe("Trim(this string) : string");
    expect(text("public ref readonly int Peek(scoped ref readonly int x)", "method")).toBe("Peek(ref readonly int) : ref readonly int");
    expect(text('[HttpGet("{id}")] [Obsolete("old, use V2")] public IActionResult Get([FromRoute] int id, [CallerMemberName] string caller = "", int limit = 10)', "method")).toBe("Get(int, string, int) : IActionResult");
    expect(text('public void Log(string message = "a, b (c)", char sep = \',\')', "method")).toBe("Log(string, char) : void");
  });

  it("drops bodies, expression bodies and comments, and reads several lines", () => {
    expect(text("public int Sum(int a, int b) => a + b;", "method")).toBe("Sum(int, int) : int");
    expect(text("public int Sum(int a, int b) { return a + b; }", "method")).toBe("Sum(int, int) : int");
    expect(text("public void Run(\n    int a, // the first\n    /* second */ int b)", "method")).toBe("Run(int, int) : void");
  });

  it("writes explicit interface members with their interface", () => {
    expect(text("void IDisposable.Dispose()", "method")).toBe("IDisposable.Dispose() : void");
    expect(text("IEnumerator<T> IEnumerable<T>.GetEnumerator()", "method")).toBe("IEnumerable<T>.GetEnumerator() : IEnumerator<T>");
  });

  it("writes constructors without a return type, primary ones from their types", () => {
    expect(text("public AutoSaveService(ISessionRepository sessions, ISessionPersistenceService persistence)", "constructor", ".ctor", "AutoSaveService")).toBe(
      "AutoSaveService(ISessionRepository, ISessionPersistenceService)",
    );
    expect(text("Mixer(int)", "constructor", ".ctor", "Mixer")).toBe("Mixer(int)");
    expect(text("Mixer(int, IReadOnlyList<string>)", "constructor", ".ctor", "Mixer")).toBe("Mixer(int, IReadOnlyList<string>)");
    expect(text("public Palette()", "constructor", ".ctor", "Palette")).toBe("Palette()");
    expect(text("static Registry()", "constructor", ".cctor", "Registry")).toBe("Registry()");
    expect(text("public Child(int a) : base(a)", "constructor", ".ctor", "Child")).toBe("Child(int)");
    expect(text("~Owner()", "destructor", "Finalize")).toBe("~Owner()");
  });

  it("writes operators and conversions", () => {
    expect(text("public static Money operator +(Money a, Money b)", "operator", "op_Addition")).toBe("operator +(Money, Money) : Money");
    expect(text("public static bool operator ==(Money left, Money right)", "operator", "op_Equality")).toBe("operator ==(Money, Money) : bool");
    expect(text("public static bool operator <(Money a, Money b)", "operator", "op_LessThan")).toBe("operator <(Money, Money) : bool");
    expect(text("public static bool operator true(Flag f)", "operator", "op_True")).toBe("operator true(Flag) : bool");
    expect(text("public static implicit operator Money(decimal value)", "operator", "op_Implicit")).toBe("implicit operator Money(decimal)");
    expect(text("public static explicit operator decimal(Money m) => m.Amount;", "operator", "op_Explicit")).toBe("explicit operator decimal(Money)");
  });

  it("writes properties, fields, events and constants as name and type", () => {
    expect(text("private readonly ISessionRepository _sessions;", "field", "_sessions")).toBe("_sessions : ISessionRepository");
    expect(text("private int _count = 0;", "field", "_count")).toBe("_count : int");
    expect(text("public string Name { get; set; } = \"\";", "property", "Name")).toBe("Name : string");
    expect(text("public required IReadOnlyList<Line> Lines { get; init; }", "property", "Lines")).toBe("Lines : IReadOnlyList<Line>");
    expect(text("public int Total => _lines.Sum(l => l.Amount);", "property", "Total")).toBe("Total : int");
    expect(text("public event EventHandler<ChangedEventArgs>? Changed;", "event", "Changed")).toBe("Changed : EventHandler<ChangedEventArgs>?");
    expect(text("public event Action Done { add { } remove { } }", "event", "Done")).toBe("Done : Action");
    expect(text("[JsonIgnore] public DateTime? Seen { get; private set; }", "property", "Seen")).toBe("Seen : DateTime?");
    expect(text("public const int Max = 10;", "field", "Max")).toBe("Max : int");
    expect(text("private int a, b;", "field", "b")).toBe("b : int");
    expect(text("private int a, b;", "field", "a")).toBe("a : int");
    expect(text("internal fixed char Buffer[16];", "field", "Buffer")).toBe("Buffer : char");
    expect(text("protected static readonly Dictionary<string, int> Cache = new();", "field", "Cache")).toBe("Cache : Dictionary<string, int>");
  });

  it("reads what a second look found (comments in strings, declarators, tuples, operators)", () => {
    expect(text('public void Cm(string s = "/*", int n = 1, string e = "*/")', "method")).toBe("Cm(string, int, string) : void");
    expect(text('public void Url(string u = "http://x")', "method")).toBe("Url(string) : void");
    expect(text('public void F4(string s = @$"{a}\\")', "method")).toBe("F4(string) : void");
    expect(text("int a = F(1, 2), b = 3;", "field", "b")).toBe("b : int");
    expect(text("int a = 1, b;", "field", "b")).toBe("b : int");
    expect(text("const int Mask = (1 << 4) - 1, Shift = 4;", "field", "Shift")).toBe("Shift : int");
    expect(text("Func<int, int> f = x => x, g = y => y;", "field", "g")).toBe("g : Func<int, int>");
    expect(text("public (int, string)[] Arr()", "method")).toBe("Arr() : (int, string)[]");
    expect(text("public (int, string)? Maybe()", "method")).toBe("Maybe() : (int, string)?");
    expect(text("public (int a, int b)? P { get; }", "property", "P")).toBe("P : (int a, int b)?");
    expect(text("public void ()", "method", "G9")).toBe("G9()");
    expect(text("public static Money operator checked +(Money a, Money b)", "operator", "op_CheckedAddition")).toBe("operator checked +(Money, Money) : Money");
    expect(text("public static implicit operator (int, int)(Point p)", "operator", "op_Implicit")).toBe("implicit operator (int, int)(Point)");
    expect(text("static Money IAdditionOperators<Money, Money, Money>.operator +(Money a, Money b)", "operator", "op_Addition")).toBe(
      "IAdditionOperators<Money, Money, Money>.operator +(Money, Money) : Money",
    );
  });

  it("writes indexers with their parameter types", () => {
    expect(text("public string this[int index] { get => _items[index]; }", "indexer", "Item")).toBe("this[int] : string");
    expect(text("public T this[int row, int column] => Get(row, column);", "indexer", "Item")).toBe("this[int, int] : T");
  });

  it("writes an enum's values by name", () => {
    expect(text("Green = 2", "field", "Green", "Color", "enum")).toBe("Green");
    expect(text("Red", "field", "Red", "Color", "enum")).toBe("Red");
    expect(text("[Obsolete] Blue = 1 << 2", "field", "Blue", "Color", "enum")).toBe("Blue");
    expect(memberLook({ name: "Green", kind: "field", signature: "Green = 2", livesWithType: true }, "Color").icon).toBe("enumValue");
  });

  it("leaves the name alone where there is no declaration, or one that cannot be read", () => {
    expect(text(undefined, "method", "Reset")).toBe("Reset()");
    expect(text("", "property", "Name")).toBe("Name");
    expect(text(undefined, "constructor", ".ctor", "Invoice<T>")).toBe("Invoice()");
    expect(text(undefined, "operator", "op_Equality")).toBe("operator ==()");
    expect(text(undefined, "indexer", "Item")).toBe("this[]");
    expect(text(undefined, "method", "<Main>$")).not.toMatch(/\(\)$/);
    expect(text("public void Broken(int a", "method", "Broken")).toBe("Broken()");
    expect(text("public void Broken(int a))", "method", "Broken")).toBe("Broken()");
    expect(text("public = = ;", "field", "Odd")).toBe("Odd");
    expect(memberLook({ name: "Reset", kind: "method" }, "Owner").read).toBe(false);
    expect(memberLook({ name: "Reset", kind: "method", signature: "public void Reset()" }, "Owner").read).toBe(true);
  });

  it("never throws on any input, and always returns some text", () => {
    const samples = ["(", ")", "[[", "<<>>", "public static", "=>", "'", '"', "@\"a\"\"b\" x", "operator", "this", "~", "a ? b : c", "x.y.z", "global::System.String Name"];
    for (const kind of MEMBER_KINDS) {
      for (const s of samples) {
        const look = memberLook({ name: "N", kind, signature: s }, "T", "class");
        expect(look.text.length).toBeGreaterThan(0);
      }
    }
    expect(text("public global::System.String Name { get; }", "property", "Name")).toBe("Name : global::System.String");
  });
});

describe("symbols", () => {
  it("chooses a member's symbol by kind, and tells constants and enum values apart", () => {
    expect(memberIcon({ name: "M", kind: "method" })).toBe("method");
    expect(memberIcon({ name: "M", kind: "destructor" })).toBe("method");
    expect(memberIcon({ name: "M", kind: "constructor" })).toBe("constructor");
    expect(memberIcon({ name: "M", kind: "indexer" })).toBe("property");
    expect(memberIcon({ name: "M", kind: "field" }, "class")).toBe("field");
    expect(memberIcon({ name: "M", kind: "field" }, "enum")).toBe("enumValue");
    expect(memberLook({ name: "Max", kind: "field", signature: "public const int Max = 3;" }, "T", "class").icon).toBe("constant");
    expect(memberLook({ name: "Changed", kind: "event", signature: "public event Action Changed;" }, "T", "class").icon).toBe("event");
  });

  it("knows a type by its details, or by its roof where the roof is clear", () => {
    expect(TYPE_KINDS.map(typeIcon)).toEqual(["class", "struct", "interface", "enum", "record", "struct", "delegate"]);
    expect(typeIcon(null)).toBe("type");
    expect(typeKindOfRoof(Roof.Flat)).toBe("class");
    expect(typeKindOfRoof(Roof.Truss)).toBe("interface");
    expect(typeKindOfRoof(Roof.Kiosk)).toBe("enum");
    expect(typeKindOfRoof(Roof.Other)).toBe("delegate");
    // Structs and records share the gable: only "a type".
    expect(typeKindOfRoof(Roof.Gable)).toBeNull();
    expect(typeKindOfRoof(undefined)).toBeNull();
  });

  it("marks access as Visual Studio does: a lock for private, protected and internal apart, public none", () => {
    expect(accessMark("private")).toBe("private");
    expect(accessMark("protected")).toBe("protected");
    expect(accessMark("protectedInternal")).toBe("protected");
    expect(accessMark("privateProtected")).toBe("protected");
    expect(accessMark("internal")).toBe("internal");
    expect(accessMark("public")).toBeNull();
    expect(accessMark(null)).toBeNull();
  });

  it("gives every row a symbol: places, files by their names, types and members", () => {
    const e = (kind: TreeEntry["kind"], label = "x", extra: Partial<TreeEntry> = {}) => ({ kind, label, ...extra });
    expect(entryIcon(e("land"), true)).toBe("solution");
    expect(entryIcon(e("region"), false)).toBe("folder");
    expect(entryIcon(e("folder"), true)).toBe("folderOpen");
    expect(entryIcon(e("city"), true)).toBe("project");
    expect(entryIcon(e("district"), true)).toBe("namespace");
    expect(entryIcon(e("file", "Invoice.cs"), false)).toBe("csharp");
    expect(entryIcon(e("file", "Main.xaml"), false)).toBe("markup");
    expect(entryIcon(e("file", "Index.razor"), false)).toBe("markup");
    expect(entryIcon(e("file", "odd", { flags: 2 }), false)).toBe("markup");
    expect(entryIcon(e("file", "notes.txt"), false)).toBe("file");
    expect(fileIcon("Main.xaml.cs", 0)).toBe("csharp");
    expect(entryIcon(e("building"), false, "interface")).toBe("interface");
    expect(entryIcon(e("building"), false)).toBe("type");
    expect(entryIcon(e("member", "M", { member: { kind: "field", access: "private", icon: "constant" } }), false)).toBe("constant");
    expect(entryIcon(e("member", "M", { member: { kind: "event", access: "public" } }), false)).toBe("event");
  });

  it("draws every symbol on the 16 px grid with known colour classes only", () => {
    const ids: IconId[] = [...TYPE_ICONS, ...MEMBER_ICONS, ...PLACE_ICONS];
    expect(Object.keys(ICONS).sort()).toEqual([...ids].sort());
    const colours = /^(f|s)-(folder|folderEdge|purple|violet|blue|green|orange|teal|yellow|yellowEdge|gray|markup|on|paper|ov|halo|chev|tool)$/;
    const all: Shape[] = [...Object.values(ICONS).flat(), ...Object.values(ACCESS_SHAPES).flat(), ...CHEVRON, ...Object.values(TOOL_ICONS).flat()];
    for (const s of all) {
      for (const c of s.c.split(" ")) expect(c).toMatch(colours);
      for (const k of ["x", "y", "cx", "cy"] as const) if (typeof s.a[k] === "number") expect(s.a[k]).toBeGreaterThanOrEqual(0);
      if (s.el === "rect") expect((s.a.x as number) + (s.a.width as number)).toBeLessThanOrEqual(16);
      if (s.el === "path") expect(String(s.a.d)).toMatch(/^M[\d.\s,a-zA-Z-]+$/);
    }
    for (const mark of ACCESS_MARKS) expect(ACCESS_SHAPES[mark].length).toBeGreaterThan(1);
    // Every colour class has a colour by day and by night.
    for (const s of all) for (const c of s.c.split(" ")) for (const theme of ["light", "dark"] as const) expect(COLOURS[theme][c.slice(2) as Colour]).toMatch(/^#[0-9a-f]{6}$/);
    // Symbols tell kinds apart by shape, not by colour alone, but for the cube of methods (violet) and fields (blue),
    // as in Visual Studio: their text tells them apart too (a method has its parentheses).
    const drawn = ids.map((id) => JSON.stringify(ICONS[id].map((s) => [s.el, s.a])));
    expect(new Set(drawn).size).toBe(ids.length - 1);
    expect(drawn[ids.indexOf("method")]).toBe(drawn[ids.indexOf("field")]);
  });
});

describe("the symbols as images of the stylesheet", () => {
  it("writes each symbol once by day and once by night, as SVG in the colours of the theme", () => {
    const css = iconStyleSheet([":root.dark"]);
    for (const id of Object.keys(ICONS)) {
      expect(css).toContain(`.structure .ic-${id} {`);
      expect(css).toContain(`:root.dark .structure .ic-${id} {`);
    }
    for (const mark of ACCESS_MARKS) expect(css).toContain(`.structure .ac-${mark}::after {`);
    expect(css).toContain(".structure .twisty.branch {");
    const day = svgMarkup(ICONS.method, COLOURS.light);
    expect(day).toContain(`fill="${COLOURS.light.violet}"`);
    expect(svgMarkup(ICONS.method, COLOURS.dark)).toContain(`fill="${COLOURS.dark.violet}"`);
    // Strokes only: not filled.
    expect(svgMarkup(ICONS.interface, COLOURS.light)).toContain(`fill="none" stroke="${COLOURS.light.blue}"`);
    expect(cssImage(ICONS.method, COLOURS.light)).toMatch(/^url\("data:image\/svg\+xml,%3Csvg[^"]*"\)$/);
    // The night's rules follow the day's, so they win where both apply.
    expect(css.indexOf(":root.dark .structure .ic-class")).toBeGreaterThan(css.indexOf(".structure .ic-class"));
  });
});

describe("the head of the panel", () => {
  it("names the solution as the Solution Explorer does, in both languages", () => {
    expect(solutionText("Sample", { loaded: 13, total: 13 })).toBe('Solution "Sample" (13 of 13 projects)');
    expect(solutionText("One", { loaded: 1, total: 1 })).toBe('Solution "One" (1 of 1 project)');
    setLocale("de");
    try {
      expect(solutionText("Sample", { loaded: 12, total: 13 })).toBe('Projektmappe "Sample" (12 von 13 Projekten)');
    } finally {
      setLocale("en");
    }
  });

  it("takes Ctrl+; and, on a German keyboard, Ctrl+ü as the key of the search", () => {
    expect(isSearchKey({ key: ";", ctrlKey: true, altKey: false })).toBe(true);
    expect(isSearchKey({ key: "ü", ctrlKey: true, altKey: false })).toBe(true);
    expect(isSearchKey({ key: ";", ctrlKey: false, metaKey: true, altKey: false })).toBe(true);
    expect(isSearchKey({ key: ";", ctrlKey: false, altKey: false })).toBe(false);
    expect(isSearchKey({ key: "ü", ctrlKey: true, altKey: true })).toBe(false);
  });
});

describe("collapse all", () => {
  // root > a > (a1 > leaf), b > b1
  const kids: Record<string, string[]> = { root: ["a", "b"], a: ["a1"], a1: ["leaf"], b: ["b1"], leaf: [], b1: [] };
  const parents: Record<string, string | null> = { root: null, a: "root", b: "root", a1: "a", leaf: "a1", b1: "b" };
  const source: TreeSource = {
    id: "t",
    roots: () => ["root"],
    entry: (key) => (key in kids ? { key, label: key, kind: "folder", target: null, branch: kids[key]!.length > 0 } : undefined),
    children: (key) => kids[key] ?? [],
    parent: (key) => parents[key] ?? null,
    entriesOf: () => [],
    all: () => Object.keys(kids),
  };

  it("closes everything but the top, and tells the window", () => {
    const tree = new StructureTree();
    tree.setSource(source);
    for (const k of ["a", "a1", "b"]) tree.setOpen(k, true);
    expect(tree.rows().map((r) => r.key)).toEqual(["root", "a", "a1", "leaf", "b", "b1"]);
    let told = 0;
    tree.onExpandedChange = () => told++;
    tree.collapseAll();
    expect(tree.rows().map((r) => r.key)).toEqual(["root", "a", "b"]);
    expect([...tree.expanded]).toEqual(["root"]);
    expect(told).toBe(1);
  });

  it("under a filter closes what the filter opened, until the filter changes", () => {
    const tree = new StructureTree();
    tree.setSource(source);
    tree.setFilter({ text: "leaf", keep: null });
    expect(tree.rows().map((r) => r.key)).toEqual(["root", "a", "a1", "leaf"]);
    tree.collapseAll();
    expect(tree.rows().map((r) => r.key)).toEqual(["root", "a"]);
    expect([...tree.expanded]).toEqual(["root"]);
    tree.setFilter({ text: "lea", keep: null });
    expect(tree.rows().map((r) => r.key)).toEqual(["root", "a", "a1", "leaf"]);
  });
});
