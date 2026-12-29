// The plans offered at setup and in Settings, as they are described to the person. What is in each one
// comes from the server (worker/src/starters.ts); a test there keeps the two lists the same.
import type { StarterId } from "./api";
import { say } from "./text";

export const STARTER_LIST: { id: StarterId; title: string; detail: string; days: number[] }[] = [
  { id: "home", title: say.starters.homeWithDumbbells, detail: say.starters.strengthAtHomeWithEasy, days: [1, 2, 4, 6] },
  { id: "bodyweight", title: say.starters.noEquipment, detail: say.starters.theSameUsingYourBodyweight, days: [1, 2, 4, 6] },
  { id: "gym", title: say.common.gym, detail: say.starters.barbellStrengthSquatBenchRow, days: [1, 3, 5] },
  { id: "running", title: say.starters.runningFirst, detail: say.starters.fromOneMinuteAtA, days: [1, 2, 4, 6] },
  { id: "empty", title: say.starters.startEmpty, detail: say.starters.buildYourOwnOrBring, days: [] },
];
