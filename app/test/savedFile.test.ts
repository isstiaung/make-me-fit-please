// The app closed at every step of saving a small file, once and then again during the next save.
import { beforeEach, expect, it, vi } from "vitest";
import { clearPhone, phone } from "./phone";
vi.mock("expo-file-system", async () => (await import("./phone")).files);
import { readSaved, writeSaved } from "../src/savedFile";

const save = (text: string, stepsLeft = Infinity) => {
  phone.stepsLeft = stepsLeft;
  writeSaved("list.json", text);
  phone.stepsLeft = Infinity;
};
beforeEach(clearPhone);

it("keeps the old version or the new one, never neither, however often it is closed", () => {
  for (let first = 0; first <= 8; first++) {
    for (let second = 0; second <= 8; second++) {
      clearPhone();
      save("version one");
      save("version two", first);
      const between = readSaved("list.json");
      expect(["version one", "version two"], `closed at ${first}`).toContain(between);
      save("version three", second);
      expect([between, "version three"], `closed at ${first}, then ${second}`).toContain(readSaved("list.json"));
    }
  }
});
