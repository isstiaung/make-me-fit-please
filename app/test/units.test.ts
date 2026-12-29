import { afterEach, expect, test } from "vitest";
import { say } from "../src/text";
import { loadStep, readBodyWeight, readHeight, readWeight, setUnits, volume, weightText } from "../src/units";

afterEach(() => setUnits("metric"));

test("what is typed in pounds is shown again as it was typed", () => {
  setUnits("imperial");
  for (const typed of ["45", "47.5", "135", "187.4", "2.5"]) expect(weightText(readWeight(typed)!)).toBe(typed);
  expect(readBodyWeight("187.4")).toBeCloseTo(85.0, 1);
});

test("kilograms are kept as they are typed", () => {
  for (const typed of ["20", "22.5", "84.3"]) expect(weightText(readWeight(typed)!)).toBe(typed);
});

test("height can be typed in feet and inches in the usual ways", () => {
  setUnits("imperial");
  for (const typed of ["5 9", "5'9", "5'9\""]) expect(readHeight(typed)).toBeCloseTo(175.3, 1);
  setUnits("metric");
  expect(readHeight("178")).toBe(178);
});

test("a barbell goes up by the smallest pair of plates", () => {
  expect(loadStep(["barbell"])).toBe(2.5);
  setUnits("imperial");
  expect(loadStep(["barbell"])).toBe(5);
});

test("a huge total in pounds stays short", () => {
  setUnits("imperial");
  expect(volume(20)).toBe("44 lb");
  expect(volume(400_000)).toBe("881,849 lb");
  expect(volume(12_000_000)).toBe("26.5M lb");
  setUnits("metric");
  expect(volume(12_000)).toBe("12.0 t");
});

test("a plan's blocks are listed once each, and the last one goes on", () => {
  expect(say.settings.eachBlock(["1 min", "2 min", "2 min", "3 min", "3 min"])).toBe("\nBlock 1: 1 min\nBlocks 2 to 3: 2 min\nFrom block 4: 3 min");
  expect(say.settings.eachBlock(["20 min"])).toBe("\nFrom block 1: 20 min");
});
