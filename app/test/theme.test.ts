import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { headline } from "../src/theme";

/** Styles that only ever hold digits, which do not hang below the line. */
const DIGITS = ["Fasting.tsx ringTime", "MinimumDay.tsx time", "Player.tsx stepInput", "Player.tsx timer", "Profile.tsx huge", "Progress.tsx big", "Workout.tsx clock", "cards.tsx big", "cards.tsx mid"];

describe("headlines", () => {
  // From the font: its lowest letters reach 0.212 of the size below the line, and Android shares out a tight line height evenly.
  const needs = (size: number) => size * (1971 / 2000 - 429 / 2000 + 2 * 0.212);
  it("leave room for the letters that hang below the line", () => {
    for (let size = 14; size <= 120; size++) expect(headline(size).lineHeight).toBeGreaterThanOrEqual(needs(size));
  });
  it("are not given a tighter line height by hand, nor by a style laid over them", () => {
    const src = new URL("../src/", import.meta.url);
    const tight = readdirSync(src)
      .filter((file) => file.endsWith(".tsx"))
      .flatMap((file) =>
        [...readFileSync(new URL(file, src), "utf8").matchAll(/^ {2}(\w+): \{(.*)\},?$/gm)].flatMap(([, name, body]) => {
          const [size, line] = ["fontSize", "lineHeight"].map((key) => Number(body.match(new RegExp(`${key}: ([\\d.]+)`))?.[1]));
          return line < needs(size) ? [`${file} ${name}`] : [];
        }),
      );
    expect(tight.sort()).toEqual([...DIGITS].sort());
  });
});
