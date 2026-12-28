import { money, type Rules } from "./config";
import type { StakeWeek } from "./stake";
import type { DayStatus } from "./status";

export type PageDay = {
  date: string;
  day_type: string | null;
  status: DayStatus;
  weight_kg: number | null;
  protein_g: number;
  protein_target: number;
  sets_done: number;
  sets_planned: number;
  session: string | null;
  habits_done: number;
  habits_total: number;
};

export type PageData = {
  today: string;
  streak: number;
  misses_in_a_row: number;
  started: boolean;
  weight_avg_7d: number | null;
  weight_first: number | null;
  /** Set once the person is maintaining. */
  maintenance: { since: string; low_kg: number; high_kg: number; position: string } | null;
  owed_inr: number;
  weeks: StakeWeek[];
  days: PageDay[];
  program_start: string;
  rules: Rules;
  name: string;
  currency: string;
};

const esc = (v: unknown) =>
  String(v).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

const TYPE = { full: "Full day", light: "Light day", floor: "Emergency floor" } as Record<string, string>;
const STATUS_LABEL: Record<DayStatus, string> = {
  future: "",
  practice: "Practice",
  open: "Not closed yet",
  late: "Not closed, can still be closed today",
  kept: "",
  off: "Day off",
  miss: "Miss",
};
const fmt = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const pct = (share: number) => `${Math.round(share * 100)}%`;
/** What a day needs in protein, as the rules put it: grams when fixed, else a share of the target. */
const protein = (r: { protein_share: number; protein_floor_g?: number | null }) =>
  r.protein_floor_g != null ? `${r.protein_floor_g}g of protein` : `${pct(r.protein_share)} of protein`;

export function renderPage(d: PageData): string {
  const inr = (n: number) => money(n, d.currency);
  const whose = d.name ? `${d.name}'s progress` : "Progress";
  const fines = d.rules.stake_second_miss_inr > 0;
  const headline = d.today < d.program_start
    ? `Starts ${fmt(d.program_start)}`
    : !d.started
    ? "Not started yet"
    : d.misses_in_a_row > 0
      ? `${d.misses_in_a_row} missed day${d.misses_in_a_row === 1 ? "" : "s"} in a row`
      : `${d.streak} day${d.streak === 1 ? "" : "s"} in a row`;
  const HOLDING = { inside: "inside it", above: "above it", below: "below it", unknown: "no weigh-ins this week" } as Record<string, string>;
  const change = d.maintenance
    ? `Holding ${d.maintenance.low_kg.toFixed(1)} to ${d.maintenance.high_kg.toFixed(1)} kg since ${fmt(d.maintenance.since)}: ${HOLDING[d.maintenance.position]}`
    : d.weight_avg_7d != null && d.weight_first != null
      ? `${(d.weight_avg_7d - d.weight_first >= 0 ? "+" : "")}${(d.weight_avg_7d - d.weight_first).toFixed(1)} kg since the start`
      : "";

  const rows = d.days
    .map((day) => {
      const label = day.status === "kept" ? TYPE[day.day_type ?? ""] : STATUS_LABEL[day.status];
      const cls = day.status === "kept" ? "kept" : day.status === "miss" ? "miss" : "open";
      const evidence = [
        day.weight_kg != null ? `${day.weight_kg.toFixed(1)} kg` : "No weigh-in",
        `Protein ${day.protein_g}/${day.protein_target}g`,
        day.sets_planned ? `${day.sets_done}/${day.sets_planned} sets` : day.status === "off" ? "Nothing expected" : "No session planned",
        ...(day.habits_total ? [`Habits ${day.habits_done}/${day.habits_total}`] : []),
      ];
      return `<li class="${cls}"><div><strong>${esc(fmt(day.date))}</strong><span class="tag">${esc(label)}</span></div>
<p>${day.session ? `${esc(day.session)} · ` : ""}${evidence.map(esc).join(" · ")}</p></li>`;
    })
    .join("\n");

  const owedWeeks = d.weeks
    .filter((w) => w.owed_inr > 0)
    .map((w) => `<li>Week of ${esc(fmt(w.week_start))}: ${w.misses} missed, ${esc(inr(w.owed_inr))}</li>`)
    .join("");

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(whose)}</title>
<style>
:root{--bg:#f6f7f5;--card:#fff;--text:#131614;--dim:#5f6963;--line:#e2e6e3;--good:#3f6b12;--bad:#b3421a}
@media (prefers-color-scheme:dark){:root{--bg:#0b0d0c;--card:#151917;--text:#f2f5f3;--dim:#8c9690;--line:#252b28;--good:#c6f24e;--bad:#ff8a5b}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:16px/1.45 system-ui,sans-serif}
main{max-width:560px;margin:0 auto;padding:20px 16px 48px}
h1{font-size:15px;font-weight:600;color:var(--dim);margin:0 0 4px}
.big{font-size:32px;font-weight:700;line-height:1.15;margin:0 0 16px}.big.bad{color:var(--bad)}
.stats{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:20px}
.stat{background:var(--card);border-radius:14px;padding:14px}.stat b{display:block;font-size:22px;font-variant-numeric:tabular-nums}
.stat span{color:var(--dim);font-size:13px}
h2{font-size:13px;letter-spacing:.06em;text-transform:uppercase;color:var(--dim);margin:24px 0 8px}
ul{list-style:none;margin:0;padding:0}
.days li{background:var(--card);border-radius:14px;padding:12px 14px;margin-bottom:8px;border-left:4px solid var(--line)}
.days li.kept{border-left-color:var(--good)}.days li.miss{border-left-color:var(--bad)}
.days div{display:flex;justify-content:space-between;gap:8px;align-items:baseline}
.tag{font-size:13px;font-weight:600}.miss .tag{color:var(--bad)}.kept .tag{color:var(--good)}.open .tag{color:var(--dim)}
.days p{margin:4px 0 0;color:var(--dim);font-size:14px}
.owed li{padding:6px 0;border-bottom:1px solid var(--line);font-size:15px}
footer{margin-top:28px;color:var(--dim);font-size:13px}
</style></head><body><main>
<h1>${esc(whose)}</h1>
<p class="big${d.misses_in_a_row > 0 ? " bad" : ""}">${esc(headline)}</p>
<div class="stats">
<div class="stat"><b>${d.weight_avg_7d != null ? `${d.weight_avg_7d.toFixed(1)} kg` : "No data"}</b><span>7-day average weight${change ? `<br>${esc(change)}` : ""}</span></div>
${fines || d.owed_inr > 0 ? `<div class="stat"><b>${esc(inr(d.owed_inr))}</b><span>Owed so far</span></div>` : ""}
</div>
${owedWeeks ? `<h2>What is owed</h2><ul class="owed">${owedWeeks}</ul>` : ""}
<h2>Last 14 days</h2>
<ul class="days">${rows}</ul>
<footer>The label on each day is what was picked or, when the day was not closed by hand, what the app closed it as at midnight from what was recorded. The line under it is what the app recorded: weigh-in, protein logged against target, and sets ticked off in that day's session. A full day needs ${protein(d.rules)} and ${pct(d.rules.set_share)} of the sets; a light day needs ${protein(d.rules)}. A day left open by the end of the next day is a miss.${fines ? ` The first miss is free, the second in a row is ${esc(inr(d.rules.stake_second_miss_inr))}, the third ${esc(inr(d.rules.stake_second_miss_inr * 2))}, then it doubles, capped at ${esc(inr(d.rules.stake_weekly_cap_inr))} a week.` : ""}${d.rules.max_days_off_per_month > 0 ? ` A day off is a day marked as travelling or away: nothing is expected on it, and it is neither kept nor missed. Up to ${d.rules.max_days_off_per_month} a month.` : ""}</footer>
</main></body></html>`;
}
