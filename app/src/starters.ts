// The plans offered at setup and in Settings, as they are described to the person. What is in each one
// comes from the server (worker/src/starters.ts); a test there keeps the two lists the same.
import type { StarterId } from "./api";

export const STARTER_LIST: { id: StarterId; title: string; detail: string; days: number[] }[] = [
  { id: "home", title: "Home with dumbbells", detail: "Strength at home, with easy runs between", days: [1, 2, 4, 6] },
  { id: "bodyweight", title: "No equipment", detail: "The same, using your bodyweight and a backpack", days: [1, 2, 4, 6] },
  { id: "gym", title: "Gym", detail: "Barbell strength: squat, bench, row, deadlift, press", days: [1, 3, 5] },
  { id: "running", title: "Running first", detail: "From one minute at a time to 30 without stopping, and one short strength session", days: [1, 2, 4, 6] },
  { id: "empty", title: "Start empty", detail: "Build your own, or bring your routines from Hevy", days: [] },
];
