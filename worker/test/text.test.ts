import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { say } from "../src/text";

const SRC = new URL("../src/", import.meta.url);
/** What may hold words of its own: the words themselves, plans and exercises, and what the coach is told. */
const APART = ["text.ts", "starters.ts", "swaps.ts", "config.ts", "library.ts", "brief.ts", "food.ts", "review.ts", "units.ts"];
const code = readdirSync(SRC).filter((f) => f.endsWith(".ts") && f !== "text.ts").map((f) => ({ name: f, text: readFileSync(new URL(f, SRC), "utf8") }));

/** Answers and web pages with words written straight into them. */
const spoken = (text: string) => [...text.matchAll(/(?:error|reason|title|label|note|message): ["`][A-Z][a-z]+[^"`]* [^"`]*["`]|c\.text\(["`][A-Z][^"`]* |throw new Error\(["`][A-Z][^"`]* |>[A-Z][a-z]+ [a-z]+[^<$`]*</g)].map((m) => m[0]);

describe("what the server says", () => {
  it("is all in text.ts", () => {
    expect(code.length).toBeGreaterThan(30);
    expect(code.filter((f) => !APART.includes(f.name)).flatMap((f) => spoken(f.text).map((x) => `${f.name} ${x}`))).toEqual([]);
  });

  it("is noticed when it is not", () => {
    expect(spoken('return c.json({ error: "Say which session." }, 400);')).toHaveLength(1);
    expect(spoken("`<h2>What is owed</h2>`")).toHaveLength(1);
    expect(spoken("return c.json({ error: say.index.sayWhichSession }, 400);")).toEqual([]);
  });

  it("is used: nothing is left behind that no code asks for", () => {
    const all = code.map((f) => f.text).join("\n");
    const unused = Object.entries(say).flatMap(([part, texts]) => Object.keys(texts).map((key) => `say.${part}.${key}`)).filter((name) => !new RegExp(`${name.replaceAll(".", "\\.")}\\b`).test(all));
    expect(unused).toEqual([]);
  });
});
