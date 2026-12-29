import { bodyWeight } from "./units";
import { money, type Rules } from "./config";
import type { StakeWeek } from "./stake";
import { esc } from "./esc";
import type { DayStatus } from "./status";
import { pageTop } from "./web";
import { say } from "./text";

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

const TYPE = { full: say.page.fullDay, light: say.page.lightDay, floor: say.page.emergencyFloor } as Record<string, string>;
const STATUS_LABEL: Record<DayStatus, string> = {
  future: "",
  practice: say.page.practice,
  open: say.page.notClosedYet,
  late: say.page.canStillBeClosed,
  kept: "",
  off: say.page.dayOff,
  miss: say.page.miss,
};
const fmt = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const pct = (share: number) => `${Math.round(share * 100)}%`;
/** What a day needs in protein, as the rules put it: grams when fixed, else a share of the target. */
const protein = (r: { protein_share: number; protein_floor_g?: number | null }) =>
  r.protein_floor_g != null ? say.page.grams(r.protein_floor_g) : say.page.shareOfProtein(pct(r.protein_share));

const CSS = `body{line-height:1.45}main{--top:20px;max-width:560px}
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
.tag{font-size:13px;font-weight:600;text-align:right}.days strong{flex-shrink:0}.miss .tag{color:var(--bad)}.kept .tag{color:var(--good)}.open .tag{color:var(--dim)}
.days p{margin:4px 0 0;color:var(--dim);font-size:14px}
.owed li{padding:6px 0;border-bottom:1px solid var(--line);font-size:15px}
footer{margin-top:28px;color:var(--dim);font-size:13px}`;

export function renderPage(d: PageData): string {
  const inr = (n: number) => money(n, d.currency);
  const whose = say.page.progress(d.name);
  const fines = d.rules.stake_second_miss_inr > 0;
  const headline = d.today < d.program_start
    ? say.page.starts(fmt(d.program_start))
    : !d.started
    ? say.page.notStartedYet
    : d.misses_in_a_row > 0
      ? say.page.missedInARow(d.misses_in_a_row)
      : say.page.inARow(d.streak);
  const HOLDING = { inside: say.page.insideIt, above: say.page.aboveIt, below: say.page.belowIt, unknown: say.page.noWeighIns } as Record<string, string>;
  const change = d.maintenance
    ? say.page.holding({ low: bodyWeight(d.maintenance.low_kg), high: bodyWeight(d.maintenance.high_kg), since: fmt(d.maintenance.since), where: HOLDING[d.maintenance.position] })
    : d.weight_avg_7d != null && d.weight_first != null
      ? say.page.sinceTheStart(`${d.weight_avg_7d - d.weight_first >= 0 ? "+" : ""}${bodyWeight(d.weight_avg_7d - d.weight_first)}`)
      : "";

  const rows = d.days
    .map((day) => {
      const label = day.status === "kept" ? TYPE[day.day_type ?? ""] : STATUS_LABEL[day.status];
      const cls = day.status === "kept" ? "kept" : day.status === "miss" ? "miss" : "open";
      const evidence = [
        day.weight_kg != null ? bodyWeight(day.weight_kg) : say.page.noWeighIn,
        say.page.protein({ eaten: day.protein_g, target: day.protein_target }),
        day.sets_planned ? say.page.sets({ done: day.sets_done, planned: day.sets_planned }) : day.status === "off" ? say.page.nothingExpected : say.page.noSessionPlanned,
        ...(day.habits_total ? [say.page.habits({ done: day.habits_done, total: day.habits_total })] : []),
      ];
      return `<li class="${cls}"><div><strong>${esc(fmt(day.date))}</strong><span class="tag">${esc(label)}</span></div>
<p>${day.session ? `${esc(day.session)} · ` : ""}${evidence.map(esc).join(" · ")}</p></li>`;
    })
    .join("\n");

  const owedWeeks = d.weeks
    .filter((w) => w.owed_inr > 0)
    .map((w) => `<li>${esc(say.page.weekOf({ date: fmt(w.week_start), misses: w.misses, owed: inr(w.owed_inr) }))}</li>`)
    .join("");

  const notes =
    say.page.howToRead({ protein: protein(d.rules), sets: pct(d.rules.set_share) }) +
    (fines ? say.page.howFinesWork({ second: inr(d.rules.stake_second_miss_inr), third: inr(d.rules.stake_second_miss_inr * 2), cap: inr(d.rules.stake_weekly_cap_inr) }) : "") +
    (d.rules.max_days_off_per_month > 0 ? say.page.howDaysOffWork(d.rules.max_days_off_per_month) : "");
  return `${pageTop(whose, CSS)}<main>
<h1>${esc(whose)}</h1>
<p class="big${d.misses_in_a_row > 0 ? " bad" : ""}">${esc(headline)}</p>
<div class="stats">
<div class="stat"><b>${d.weight_avg_7d != null ? bodyWeight(d.weight_avg_7d) : say.page.noData}</b><span>${esc(say.page.averageWeight)}${change ? `<br>${esc(change)}` : ""}</span></div>
${fines || d.owed_inr > 0 ? `<div class="stat"><b>${esc(inr(d.owed_inr))}</b><span>${esc(say.page.owedSoFar)}</span></div>` : ""}
</div>
${owedWeeks ? `<h2>${esc(say.page.whatIsOwed)}</h2><ul class="owed">${owedWeeks}</ul>` : ""}
<h2>${esc(say.page.last14Days)}</h2>
<ul class="days">${rows}</ul>
<footer>${esc(notes)}</footer>
</main></body></html>`;
}
