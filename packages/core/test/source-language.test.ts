import { describe, expect, it } from "vitest";
import { languageOfPath } from "../src/index.js";

describe("languageOfPath", () => {
  it("names the language by the extension, in any case", () => {
    expect(languageOfPath("src/A.cs")).toBe("csharp");
    expect(languageOfPath("a.vb")).toBe("vb");
    expect(languageOfPath("Lib/Parse.FS")).toBe("fsharp");
    expect(languageOfPath("App.CSPROJ")).toBe("xml");
    expect(languageOfPath("Views/Main.xaml")).toBe("xml");
    expect(languageOfPath("app.config.xml")).toBe("xml");
    expect(languageOfPath("appsettings.json")).toBe("json");
  });

  it("names the template of a component: HTML, and SVG as XML", () => {
    expect(languageOfPath("src/app/orders/order-list.component.html")).toBe("html");
    expect(languageOfPath("legacy/Index.HTM")).toBe("html");
    expect(languageOfPath("src/app/chart.component.svg")).toBe("xml");
    // The code file of the same component stays TypeScript.
    expect(languageOfPath("src/app/orders/order-list.component.ts")).toBe("typescript");
    expect(languageOfPath("Views/Home.cshtml")).toBe("text");
  });

  it("reads Windows paths the same way", () => {
    expect(languageOfPath("C:\\src\\Shop\\Order.cs")).toBe("csharp");
    expect(languageOfPath("C:\\src\\dir.cs\\README")).toBe("text");
  });

  it("is plain text without a known extension", () => {
    expect(languageOfPath("README")).toBe("text");
    expect(languageOfPath("dir.cs/file")).toBe("text");
    expect(languageOfPath("notes.md")).toBe("text");
    expect(languageOfPath("")).toBe("text");
  });

  it("takes a leading dot for a hidden file, not an extension", () => {
    expect(languageOfPath("src/.cs")).toBe("text");
    expect(languageOfPath(".json")).toBe("text");
    expect(languageOfPath("src/.hidden.cs")).toBe("csharp");
  });
});
