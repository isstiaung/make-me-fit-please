// What someone types or pastes on the first screen, the food list, and amounts of money.
import { describe, expect, it } from "vitest";
import { cleanAddress, readPaste } from "../src/address";
import { FOOD_GROUPS } from "../src/foods";
import { currencyFor, money } from "../src/money";
import { isNewer } from "../src/version";

describe("the server address", () => {
  it("is tidied into one that works", () => {
    for (const typed of ["fit.me.workers.dev", " https://fit.me.workers.dev/ ", "HTTPS://Fit.Me.Workers.dev/v1/settings", "http://fit.me.workers.dev"]) {
      expect(cleanAddress(typed), typed).toBe("https://fit.me.workers.dev");
    }
    // A server on this computer, while developing, has no https.
    expect(cleanAddress("http://10.0.2.2:8787")).toBe("http://10.0.2.2:8787");
  });
  it("is empty when it cannot be one", () => {
    for (const typed of ["", "   ", "fit", "not an address!", "ftp://x.y"]) expect(cleanAddress(typed), typed).toBe("");
  });
  it("comes with the key from one paste of what setup prints", () => {
    const printed = "  Server address   https://fit.me.workers.dev\n  App key          abcDEF123_-abcDEF123_-abcDEF12\n";
    expect(readPaste(printed)).toEqual({ url: "https://fit.me.workers.dev", key: "abcDEF123_-abcDEF123_-abcDEF12" });
    expect(readPaste("https://fit.me.workers.dev")).toBeNull();
    expect(readPaste("abcDEF123_-abcDEF123_-abcDEF12")).toBeNull();
  });
});

describe("the food list", () => {
  it("has different foods for different diets, each within what the server accepts", () => {
    const all = FOOD_GROUPS.flatMap((g) => g.foods);
    expect(new Set(all.map((x) => x.label)).size).toBe(all.length);
    for (const x of all) {
      expect(x.label.length, x.label).toBeLessThanOrEqual(40);
      expect(x.quantity.length, x.label).toBeLessThanOrEqual(40);
      expect(x.protein_g > 0 && x.protein_g <= 100 && x.kcal >= x.protein_g * 3.5, x.label).toBe(true);
    }
    for (const g of FOOD_GROUPS) expect(g.foods.length, g.title).toBeGreaterThanOrEqual(5);
  });
});

describe("money", () => {
  it("is written in the person's currency", () => {
    expect([money(1500, "INR"), money(20, "USD"), money(20, "GBP")]).toEqual(["₹1,500", "$20", "£20"]);
    expect([currencyFor("Asia/Kolkata"), currencyFor("Europe/Paris"), currencyFor("America/New_York"), currencyFor("Africa/Nairobi")]).toEqual(["INR", "EUR", "USD", "USD"]);
  });
});

describe("a newer version", () => {
  it("is told apart by its numbers, not its letters", () => {
    expect([isNewer("v1.1", "1.0.0"), isNewer("v1.10", "1.9.0"), isNewer("v2.0", "1.9.9"), isNewer("v1.0.1", "1.0.0")]).toEqual([true, true, true, true]);
    expect([isNewer("v1.0", "1.0.0"), isNewer("v0.9", "1.0.0"), isNewer("nonsense", "1.0.0")]).toEqual([false, false, false]);
  });
});
