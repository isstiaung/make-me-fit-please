// Fills the server on THIS computer with sample data, to see how screens cope: `npm run sample -- worst`.
//
//   worst   the longest names every field accepts next to the shortest, counts of 1 and of thousands,
//           and three years of history. Everything in it is invented.
//   empty   a server nobody has set up yet.
//
// It replaces everything in the local database, so it only ever talks to 127.0.0.1.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const kind = args.find((a) => !a.startsWith("--"));
const port = Number((args.find((a) => a.startsWith("--port=")) ?? "--port=8787").slice(7));
if (!["worst", "empty"].includes(kind) || !Number.isInteger(port)) {
  console.error("Use: npm run sample -- worst|empty [--port=8787], with `npm run dev` running in another terminal.");
  process.exit(1);
}
const vars = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", ".dev.vars"), "utf8");
const token = vars.match(/^APP_TOKEN=["']?([^"'\n]+)/m)?.[1];
const call = async (path, body) => {
  const r = await fetch(`http://127.0.0.1:${port}/v1${path}`, { method: body ? "POST" : "GET", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) }).catch(() => {
    console.error(`Nothing answers on port ${port}. Start the local server first: npm run dev`);
    process.exit(1);
  });
  if (!r.ok) throw new Error(`${path} answered ${r.status}: ${(await r.text()).slice(0, 300)}`);
  return r.json();
};

const TODAY = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10); // the sample person lives in Asia/Kolkata
const add = (n) => new Date(Date.parse(`${TODAY}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const START = add(-1100);

const exercise = (name, sets, target, note = "", rest_seconds = 90) => ({ name, sets, target, rest_seconds, note });
const LONG = [
  exercise("Single-arm half-kneeling landmine press with a band finisher", 15, "8-12 reps each side, pausing for two seconds at the bottom", "Brace first, keep the ribs down, press up and slightly forward, then lower over three seconds. Stop two reps before the form goes. If the shoulder pinches, use the light dumbbell and go half way.", 600),
  exercise("Dip", 1, "1 rep"),
  exercise("Bulgarian split squat, rear foot raised", 4, "12-15 reps each leg"),
  exercise("Kniebeuge mit Langhantel und Pause (Wettkampfausführung)", 5, "3-5 reps"),
  exercise("Farmer's walk", 3, "45 sec"),
];
const session = (key, title, exercises, extra = {}) => ({ key, title, place: "gym", minutes: 180, exercises, ...extra });

function worst() {
  const cfg = (key, body, from = START) => ({ key, effective_from: from, body: JSON.stringify(body) });
  const days = [], sets = [], food = [], hevy = [], briefs = [], fasts = [];
  for (let n = 1100; n >= 1; n--) {
    const date = add(-n);
    days.push({ date, weight_kg: n % 9 ? Math.round((112.4 - (1100 - n) * 0.02 + (n % 5) * 0.3) * 10) / 10 : null, day_type: n % 97 ? (n % 6 ? "full" : "light") : null, steps: n % 11 ? 9000 + ((n * 137) % 31000) : 0, sleep_hours: 6 + (n % 4) });
    food.push({ date, description: "Day of meals", quantity: null, kcal: 1700 + (n % 300), protein_g: 150, source: "manual" });
    if (n % 3 === 0) hevy.push({ id: `sample-${n}`, date, title: n % 2 ? "Antagonist superset upper body and Bulgarian split squats" : "A", exercises: JSON.stringify(LONG.map((e) => ({ name: e.name, sets: Array.from({ length: Math.min(e.sets, 5) }, (_, i) => ({ weight_kg: 142.5 + ((1100 - n) % 60), reps: 12 - i, seconds: null, distance_m: null })) }))) });
    if (n < 30) fasts.push({ started_at: `${add(-n - 1)}T14:00:00.000Z`, ended_at: `${date}T07:59:00.000Z`, goal_hours: 16 });
  }
  const today = session("long", "Antagonist superset upper body and Bulgarian split squats 1", LONG, { week: "A" });
  days.push({ date: TODAY, weight_kg: null, sleep_hours: 6.5 });
  briefs.push({ date: TODAY, body: JSON.stringify({ key: "long", session: { title: today.title, place: "gym", minutes: 180, exercises: LONG }, opening: "One thousand and ninety days in, with the last eleven all closed, and this morning the average is down again for the fourth week running even though two of those weeks had travel in them.", focus: "Keep the first exercise to two reps short of failure on every set, because Thursday's split squats were cut short.", protein_plan: "Two scoops of whey straight after training, then 200 g of paneer with dal at lunch, and curd or a third scoop in the evening if dinner is light." }) });
  sets.push({ date: TODAY, exercise_idx: 0, set_idx: 0, exercise_name: LONG[0].name, reps: 100, weight_kg: 142.5 });
  for (const [description, quantity, kcal, protein_g] of [
    ["Slow-cooked rajma with brown rice, a side of cucumber raita, two phulkas with ghee and a small bowl of mango pickle, shared", "1 large plate, about 650 g, and half of a second one later", 5000, 300],
    ["Egg", null, 0, 0],
    ["Phở bò tái nạm gầu gân sách", "1 bowl", 640, 38.5],
    ["🍌", "1", 105, 1.3],
  ]) food.push({ date: TODAY, description, quantity, kcal, protein_g, source: "manual" });
  const review = { verdict: "too_fast", summary: "All seven days kept, and every session done, though two were moved to the evening. The 7-day average went from 91.6 to 90.4 kg, which is faster than the 0.5 kg a week you are aiming for, but over three weeks it is 0.7 kg a week.", evidence: "Waist is down 1 cm to 91.5 cm, and pull-ups and one-arm rows are both going up. Sleep was under six hours on three nights.", targets: { kcal: 1900, protein_g: 150, steps: 8000 }, change: "Calories go up by 100, because losing this fast costs muscle.", diet_break: true, next_week_focus: "Hit 8,000 steps on rest days; they were short three times.", message_for_partner: "7 of 7 days kept this week. Down 1.2 kg." };
  const monday = add(-((new Date(`${TODAY}T00:00:00Z`).getUTCDay() + 6) % 7) - 7);
  return {
    day: days, food_entry: food, brief: briefs, session_set: sets, hevy_workout: hevy, fast: [...fasts, { started_at: new Date(Date.now() - 71 * 3600_000).toISOString(), ended_at: null, goal_hours: 72 }],
    habit_tick: [{ date: TODAY, key: "h1" }],
    review: [{ week_start: monday, body: JSON.stringify(review) }],
    measurement: [0, 30, 60, 400].map((n) => ({ date: add(-n - 1), waist_cm: 91.5 + n / 30, neck_cm: 38.5, hip_cm: null })),
    activity: [{ id: "sample-a", date: TODAY, type: "hiking", title: "Sandakphu ridge walk with the long way down through the pines", started_at: `${TODAY}T01:00:00.000Z`, minutes: 754, distance_m: 42195, source: "sample" }],
    target_set: [{ effective_from: START, kcal: 4850, protein_g: 230, steps: 40000, reason: "Starting targets" }],
    config: [
      cfg("person", { name: "Aleksandra Wiśniewska-Kowalczyk", height_cm: 178, birth_year: 1990, sex: "female", time_zone: "Asia/Kolkata", currency: "INR", partner: "Bartholomew Fitzgerald-Montgomery III", paid_to: "Médecins Sans Frontières (Doctors W/out", set_up: START }),
      cfg("program", { start: START, maintenance_from: null, maintenance_hold_kg: null }),
      cfg("goal", { weight_kg: 78.5, body_fat_pct: 22, date: add(200), weekly_loss_kg: 0.5 }),
      cfg("rules", { protein_share: 0.9, protein_floor_g: 120, set_share: 0.8, floor_ticks: 3, max_floors_per_week: 2, stake_second_miss_inr: 10000, stake_weekly_cap_inr: 50000, auto_light_steps: 7000, max_days_off_per_month: 6 }),
      cfg("checklist", [["Whey protein isolate, unflavoured, no sugar", "2 heaped scoops in 300 ml of cold water"], ["Egg", ""], ["Greek yoghurt", "200 g"], ["Buttermilk", "1 glass"], ["Tofu", "100 g"], ["Slow-roasted chickpeas and peanuts (half)", "1 small steel bowl, about 60 grams dry"]].map(([label, quantity], n) => ({ key: `c${n}`, label: label.slice(0, 40), quantity: quantity.slice(0, 40), protein_g: n === 1 ? 6 : 24, kcal: n === 0 ? 1200 : 130 }))),
      cfg("habits", [["Stretch hips, hamstrings and upper back", "Ten minutes in front of the television, before the lights go down, not in bed"], ["Read", ""], ["No screens after ten in the evening", "Phone charges in the kitchen"], ["Walk", "20 min"], ["Cold shower", ""], ["Journal", "Three lines"]].map(([label, detail], n) => ({ key: `h${n}`, label, detail }))),
      cfg("supplements", { moments: [["m0", "First thing, on an empty stomach", 5, 45], ["m1", "Lunch", 13, 0], ["m2", "With the last meal, at least an hour out", 21, 30]].map(([key, label, hour, minute]) => ({ key, label, hour, minute })), items: [["Magnesium glycinate and vitamin B6 blend", "2 capsules with a full glass of water"], ["Zinc", ""], ["Omega-3", "1"], ["Vitamin D3", "2,000 IU"], ["Creatine monohydrate", "5 g"]].map(([name, dose], n) => ({ key: `s${n}`, name, dose, moments: [`m${n % 3}`], days: [] })) }),
      cfg("training", { days: [0, 1, 2, 3, 4, 5, 6], order: ["long", "one"], optional: [], sessions: [today, session("one", "A", [LONG[1]], { minutes: 5 }), { key: "rest", title: "Rest day: an easy walk and ten minutes of stretching", place: "anywhere", minutes: 20, exercises: [exercise("Easy walk", 1, "20 min", "", 0)] }] }),
    ],
  };
}

const current = await call("/export");
const blank = Object.fromEntries(Object.entries(current).map(([key, value]) => [key, Array.isArray(value) ? [] : value]));
// What the database fills in by itself for a new row, an import has to say.
const FILLED = { day: "updated_at", config: "updated_at", food_entry: "created_at", brief: "created_at", session_set: "created_at", habit_tick: "created_at", review: "created_at", activity: "created_at", fast: "created_at" };
const whole = (tables) =>
  Object.fromEntries(
    Object.entries(tables).map(([table, rows]) => [
      table,
      rows.map((row, n) => ({ ...row, ...(FILLED[table] ? { [FILLED[table]]: `${TODAY} 00:00:00` } : {}), ...(["food_entry", "fast"].includes(table) ? { id: n + 1 } : {}), ...(table === "activity" ? { applied: 0 } : {}) })),
    ]),
  );
const { restored } = await call("/import", { confirm: "replace-everything", data: { ...blank, ...(kind === "worst" ? whole(worst()) : {}) } });
console.log(`The local server on port ${port} now holds the "${kind}" sample: ${Object.values(restored).reduce((a, b) => a + b, 0)} rows. Open the app again to see it.`);
