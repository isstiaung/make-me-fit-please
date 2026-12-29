import { readdirSync, readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { say } from "../src/text";

const SRC = new URL("../src/", import.meta.url);
/** What may hold words of its own: the words themselves, the starter foods, and fonts. */
const APART = ["text.ts", "foods.ts", "theme.ts"];
/** Inside these the words are not for the screen. */
const NOT_SHOWN = /^(console\.\w+|StyleSheet\.create|useFonts)$/;

/** Two words in a row, or JSX with any letters in it. */
const reads = (text: string) => /[A-Za-z]{2,},? [A-Za-z]{2,}/.test(text);

function wordsIn(name: string, code: string): string[] {
  const file = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true, name.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: string[] = [];
  const at = (n: ts.Node, text: string) => found.push(`${name}:${file.getLineAndCharacterOfPosition(n.getStart(file)).line + 1} ${text.trim()}`);
  const visit = (n: ts.Node) => {
    if (ts.isImportDeclaration(n) || ts.isTypeNode(n)) return;
    if (ts.isCallExpression(n) && NOT_SHOWN.test(n.expression.getText(file))) return;
    if (ts.isJsxText(n) && /[A-Za-z]/.test(n.text)) at(n, n.text);
    if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && reads(n.text)) at(n, n.text);
    if (ts.isTemplateExpression(n) && [n.head.text, ...n.templateSpans.map((s) => s.literal.text)].some(reads)) at(n, n.getText(file));
    ts.forEachChild(n, visit);
  };
  visit(file);
  return found;
}

describe("the app's words", () => {
  it("are all in text.ts", () => {
    const files = [...readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f) && !APART.includes(f)), "../App.tsx"];
    expect(files.length).toBeGreaterThan(60);
    expect(files.flatMap((f) => wordsIn(f, readFileSync(new URL(f, SRC), "utf8")))).toEqual([]);
  });

  it("say one set and several sets apart", () => {
    expect([1, 4].map((n) => say.player.allSetsDone(n))).toEqual(["Set done", "All 4 sets done"]);
    expect([1, 4].map((planned) => say.cards.sessionOfSets({ done: 0, planned }))).toEqual(["Session: 0 of 1 set.", "Session: 0 of 4 sets."]);
    expect(say.profile.exercisesSets({ title: "Walk", exercises: 1, sets: 1 })).toBe("Walk: 1 exercise, 1 set");
  });

  it("are noticed when they are not", () => {
    expect(wordsIn("x.tsx", "const x = <Text>Hello</Text>;")).toHaveLength(1);
    expect(wordsIn("x.ts", "const x = `${n} sets to go`; const y = 'one two';")).toHaveLength(2);
    expect(wordsIn("x.ts", "const x = `${a}:${b}`; const y = 'full';")).toEqual([]);
  });

  it("are used: nothing is left behind that no screen asks for", () => {
    const code = [...readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f) && f !== "text.ts"), "../App.tsx"].map((f) => readFileSync(new URL(f, SRC), "utf8")).join("\n");
    const unused = Object.entries(say).flatMap(([part, texts]) => Object.keys(texts).map((key) => `say.${part}.${key}`)).filter((name) => !new RegExp(`${name.replaceAll(".", "\\.")}\\b`).test(code));
    expect(unused).toEqual([]);
  });
});
