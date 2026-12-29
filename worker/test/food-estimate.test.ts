// What the server does with the coach's food estimates, whatever the coach answers.
import { describe, expect, it, vi } from "vitest";

const answer = vi.hoisted(() => ({ value: {} as unknown }));
vi.mock("@anthropic-ai/sdk", async (original) => {
  const real = await original<typeof import("@anthropic-ai/sdk")>();
  class Stand {
    messages = { parse: async () => answer.value };
  }
  return { ...real, default: Object.assign(Stand, real.default) };
});
import { UnreadableError } from "../src/coach";
import { estimateFood } from "../src/food";

const entry = { description: "Lentil soup", quantity: "1 bowl", kcal: 300, protein_g: 18 };
const estimate = (...entries: object[]) => {
  answer.value = { stop_reason: "end_turn", parsed_output: { entries, note: "" } };
  return estimateFood({ apiKey: "never-used", model: "none" }, { text: "soup" }, "");
};

describe("a food estimate", () => {
  it("is passed on when it is one a person could type", async () => {
    expect((await estimate(entry)).entries).toEqual([entry]);
    expect((await estimate({ ...entry, description: "x".repeat(5000) })).entries[0].description).toHaveLength(120);
  });
  it("is refused whole when a number is out of range, there are too many, or nothing can be read", async () => {
    for (const bad of [{ kcal: -90_000 }, { kcal: 5001 }, { protein_g: 99_999 }, { protein_g: -1 }, { description: " " }]) {
      await expect(estimate(entry, { ...entry, ...bad })).rejects.toThrow(UnreadableError);
    }
    await expect(estimate(...Array(31).fill(entry))).rejects.toThrow(UnreadableError);
    answer.value = { stop_reason: "max_tokens", parsed_output: null };
    await expect(estimateFood({ apiKey: "never-used", model: "none" }, { text: "soup" }, "")).rejects.toThrow(UnreadableError);
  });
});
