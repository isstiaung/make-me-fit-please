// What to aim for on an exercise today, from what was logged the last time. Double
// progression: add reps inside the target range; once every set reaches the top, add weight
// (a loaded lift with `add_kg`) or move to a heavier dumbbell or harder version. Pure.

export type LastTime = { date: string; sets: { reps: number | null; weight_kg: number | null }[] } | null;
export type Aim = { reps: number | null; weight_kg: number | null; text: string };

/** "8-12 reps" gives 8 to 12; "25 min" gives null. Seconds count like reps. */
export function targetRange(target: string): { low: number; high: number; unit: "reps" | "sec" } | null {
  const m = target.match(/(\d+)\s*(?:-|to)\s*(\d+)\s*(reps?|sec)/i) ?? target.match(/(\d+)()\s*(reps?|sec)/i);
  if (!m) return null;
  const low = Number(m[1]);
  const high = m[2] ? Number(m[2]) : low;
  return { low, high: Math.max(low, high), unit: /sec/i.test(m[3]) ? "sec" : "reps" };
}

const kg = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)}kg`;

export function aimFor(exercise: { sets: number; target: string; add_kg?: number }, last: LastTime): Aim | null {
  const range = targetRange(exercise.target);
  // A timed hold is ticked without a number, so there is nothing to build on.
  if (!range || !last || !last.sets.length || last.sets.every((s) => s.reps == null)) return null;
  const reps = last.sets.map((s) => s.reps ?? 0);
  const weight = last.sets.find((s) => s.weight_kg != null)?.weight_kg ?? null;
  const unit = range.unit === "sec" ? " sec" : "";
  const was = `Last time ${reps.join(", ")}${unit}${weight != null ? ` at ${kg(weight)}` : ""}.`;
  const topped = last.sets.length >= exercise.sets && reps.every((r) => r >= range.high);
  if (topped) {
    if (weight != null && exercise.add_kg) {
      const up = weight + exercise.add_kg;
      return { reps: range.low, weight_kg: up, text: `${was} Every set hit ${range.high}: go up to ${kg(up)}.` };
    }
    return {
      reps: range.low,
      weight_kg: weight,
      text: `${was} Every set hit ${range.high}: ${range.unit === "sec" ? "hold longer or make it harder" : "use a heavier weight or a harder version"}.`,
    };
  }
  const goal = Math.min(range.high, Math.max(range.low, Math.min(...reps) + (range.unit === "sec" ? 5 : 1)));
  return { reps: goal, weight_kg: weight, text: `${was} Aim for at least ${goal}${unit} on every set.` };
}
