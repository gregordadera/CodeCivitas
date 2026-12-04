// The practice tab of the interface guide: its address, and the cookies and storage that stay in the tab.
import { describe, expect, it } from "vitest";
import { SEEN_KEY, solutionKey, WELCOME_KEY } from "../src/app/first-start.js";
import {
  CookieJar,
  MemoryStore,
  PRACTICE_SOLUTION,
  practiceCookies,
  practiceOf,
  practiceUrl,
} from "../src/app/guide-practice.js";

describe("the address of the practice tab", () => {
  it("names the page under /view/, the topic, the language and the agent", () => {
    const url = practiceUrl({ chapter: "relations", agent: "Codex" }, "de");
    expect(url).toBe("/view/index.html?guide=relations&lang=de&agent=Codex");
    expect(practiceOf(url.slice(url.indexOf("?")))).toEqual({ chapter: "relations", agent: "Codex" });
  });

  it("starts at the first topic without one, and leaves out what it does not know", () => {
    expect(practiceOf(practiceUrl({ chapter: null, agent: null }, "en").split("?")[1]!)).toEqual({ chapter: null, agent: null });
    expect(practiceOf("?guide=nonsense&agent=%3Cscript%3E")).toEqual({ chapter: null, agent: null });
    expect(practiceUrl({ chapter: null, agent: "<b>" }, "en")).not.toContain("agent");
    expect(practiceOf("?token=abc")).toBeNull();
    expect(practiceOf("")).toBeNull();
  });
});

describe("the cookies of the practice tab", () => {
  it("reads the page's cookies and keeps every write in memory", () => {
    const jar = new CookieJar("codecivitas_lang=de; codecivitas_appearance=dark");
    expect(jar.get("codecivitas_lang")).toBe("de");
    jar.set("codecivitas_appearance=light; Max-Age=31536000; Path=/; SameSite=Strict");
    jar.set("codecivitas_minimap=0; Path=/");
    expect(jar.get("codecivitas_appearance")).toBe("light");
    expect(jar.text).toBe("codecivitas_lang=de; codecivitas_appearance=light; codecivitas_minimap=0");
    jar.set("codecivitas_lang=; Max-Age=0; Path=/");
    expect(jar.get("codecivitas_lang")).toBeNull();
    jar.set("codecivitas_minimap=1; Expires=Thu, 01 Jan 1970 00:00:00 GMT");
    expect(jar.get("codecivitas_minimap")).toBeNull();
    jar.set("no assignment");
    expect(jar.text).toBe("codecivitas_appearance=light");
  });

  it("decodes values as `cookieStorage` wrote them", () => {
    const jar = new CookieJar("");
    jar.set(`codecivitas_tour_voice=${encodeURIComponent('{"rate":1.2}')}; Path=/`);
    expect(jar.get("codecivitas_tour_voice")).toBe('{"rate":1.2}');
  });

  it("counts the practice city's first flight and the card after it as seen, keeping the solutions seen before", () => {
    const jar = practiceCookies(`${SEEN_KEY}=abc.def; other=1`);
    expect(jar.get(SEEN_KEY)!.split(".")).toEqual(["abc", "def", solutionKey(PRACTICE_SOLUTION)]);
    expect(jar.get(WELCOME_KEY)).toBe("1");
    expect(jar.get("other")).toBe("1");
    expect(practiceCookies("").get(SEEN_KEY)).toBe(solutionKey(PRACTICE_SOLUTION));
  });
});

describe("the storage of the practice tab", () => {
  it("starts with a copy and writes only into itself", () => {
    const seed: [string, string][] = [["codecivitas.codeWidth", "500"]];
    const store = new MemoryStore(seed);
    expect(store.getItem("codecivitas.codeWidth")).toBe("500");
    store.setItem("codecivitas.codeWidth", "620");
    store.setItem("x", "1");
    expect(seed).toEqual([["codecivitas.codeWidth", "500"]]);
    expect(store.length).toBe(2);
    expect(store.key(1)).toBe("x");
    store.removeItem("x");
    expect(store.getItem("x")).toBeNull();
    store.clear();
    expect(store.length).toBe(0);
  });
});
