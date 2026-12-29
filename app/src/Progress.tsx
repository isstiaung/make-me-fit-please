import { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { api, type Benchmark, type Progress as Data } from "./api";
import { useDay } from "./DayContext";
import { fromKey, shift } from "./dates";
import { Photos } from "./Photos";
import { RecapCard } from "./Recap";
import { money } from "./money";
import { sendOnWhatsApp } from "./share";
import { c, f } from "./theme";
import { useAction } from "./useAction";
import { useLoad } from "./useLoad";
import { LoadNotice, Tap, WeekStrip } from "./ui";
import { bodyNumber, bodyWeight, distance, distanceUnit, lengthText, lengthUnit, lengthWords, readDistance, readLength, weightUnit, weightWords } from "./units";
import { say } from "./text";

const short = (key: string) => fromKey(key).toLocaleDateString(undefined, { day: "numeric", month: "short" });
const toNum = (v: string) => (v.trim() && !Number.isNaN(Number(v.replace(",", "."))) ? Number(v.replace(",", ".")) : null);
const toKm = (v: string) => { const m = readDistance(v); return m == null ? null : m / 1000; };

const VERDICT = {
  on_track: say.progress.onTrack,
  too_slow: say.progress.slowerThanPlanned,
  too_fast: say.progress.fasterThanPlanned,
  stalled: say.progress.stalled,
  not_enough_data: say.progress.notEnoughDataYet,
  holding: say.progress.holding,
  drifting_up: say.progress.driftingUp,
  drifting_down: say.progress.driftingDown,
} as const;
/** Verdicts that are shown in the warning colour. */
const OFF_COURSE: Data["reviews"][number]["verdict"][] = ["too_slow", "too_fast", "stalled", "drifting_up", "drifting_down"];
const BAND = { inside: say.progress.insideTheBand, above: say.progress.aboveTheBand, below: say.progress.belowTheBand, unknown: say.progress.noWeighInsThisWeek } as const;

export function ProgressScreen() {
  const { state, data, reload: load, run: save, refresh, refreshing } = useLoad(api.progress);
  const { reload: reloadDay } = useDay();
  // Measurements, benchmarks and the review change what Home says is due, so the day is refreshed too.
  const run = async (action: () => Promise<Data>) => {
    const ok = await save(action);
    if (ok) reloadDay();
    return ok;
  };

  return (
    <ScrollView
      contentContainerStyle={s.scroll}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          tintColor={c.dim}
          onRefresh={refresh}
        />
      }
    >
      <Text style={s.h1}>{say.progress.progress}</Text>
      <LoadNotice state={state} onRetry={load} />
      {data && (
        <>
          <Week data={data} />
          <Weight data={data} />
          {data.goal_reached && <GoalReached data={data} onStarted={load} />}
          <Measurements data={data} onSave={(b) => run(() => api.setMeasurement(data.today, b))} />
          <Benchmarks data={data} onSave={(b) => run(() => api.setBenchmark(data.today, b))} />
          <Photos today={data.today} />
          {(data.fines || data.stake.owed_inr > 0) && <Stake data={data} onSettle={(week, paid) => run(() => api.settleWeek(week, paid))} />}
          <ReviewCard data={data} onWrite={() => run(api.writeReview)} />
          <RecapCard />
        </>
      )}
    </ScrollView>
  );
}

function Week({ data }: { data: Data }) {
  const kept = data.week.filter((d) => d.status === "kept").length;
  const missed = data.week.filter((d) => d.status === "miss").length;
  const off = data.week.filter((d) => d.status === "off").length;
  const late = data.week.some((d) => d.status === "late");
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>{say.progress.thisWeek}</Text>
      <WeekStrip week={data.week} selected={data.today} onSelect={() => {}} />
      <Text style={s.body}>
        {say.progress.kept({ kept, missed, off, streak: data.standing.streak })}
      </Text>
      {late && <Text style={[s.dim, s.warn]}>{say.progress.yesterdayIsStillOpenClose}</Text>}
    </View>
  );
}

function Weight({ data }: { data: Data }) {
  const w = data.weights;
  if (!w.length) {
    return (
      <View style={s.card}>
        <Text style={s.cardTitle}>{say.common.weight}</Text>
        <Text style={s.body}>{say.progress.noWeighInsYet}</Text>
      </View>
    );
  }
  const recent = w.slice(-28);
  const values = recent.map((x) => x.avg_7d);
  const min = Math.min(...values);
  const span = Math.max(0.5, Math.max(...values) - min);
  const first = w[0];
  const last = w[w.length - 1];
  const change = last.avg_7d - first.avg_7d;
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>{say.progress.weight7DayAverage}</Text>
      <View style={s.rowBetween}>
        <Text style={s.big}>
          {bodyNumber(last.avg_7d)}
          <Text style={s.unit}> {weightUnit()}</Text>
        </Text>
        <View style={s.right}>
          <Text style={[s.strong, change > 0 && s.warn]}>
            {change > 0 ? "+" : ""}
            {bodyWeight(change)}
          </Text>
          <Text style={s.dim}>{say.progress.since(short(first.date))}</Text>
        </View>
      </View>
      {recent.length > 1 && (
        <View style={s.chart}>
          {recent.map((x) => (
            <View key={x.date} style={s.barSlot}>
              <View style={[s.bar, { height: 8 + ((x.avg_7d - min) / span) * 48 }]} />
            </View>
          ))}
        </View>
      )}
      {data.maintenance ? (
        <Text style={[s.dim, (data.maintenance.position === "above" || data.maintenance.position === "below") && s.warn]}>
          {say.progress.maintainingSinceHoldingToYour({ since: short(data.maintenance.since), low: bodyNumber(data.maintenance.low_kg), high: bodyWeight(data.maintenance.high_kg), band: BAND[data.maintenance.position] })}
        </Text>
      ) : (
        <Text style={s.dim}>
          {say.progress.weighInShown({ recent: recent.length, goal: data.goal.weight_kg == null ? null : weightWords(data.goal.weight_kg) })}
        </Text>
      )}
    </View>
  );
}

/** Shown once the 7-day average reaches the goal weight: the moment to stop losing and start holding. */
function GoalReached({ data, onStarted }: { data: Data; onStarted: () => void }) {
  const { reload: reloadDay } = useDay();
  const { busy, run: runAction } = useAction((message) => Alert.alert(say.progress.couldNotStartMaintenance, message));
  const start = () =>
    Alert.alert(
      say.progress.startMaintenance,
      say.progress.fromTomorrowYourCaloriesGo(weightWords(1)),
      [
        { text: say.progress.notYet, style: "cancel" },
        {
          text: say.progress.startMaintenance2,
          onPress: () =>
            runAction(async () => {
              await api.setMaintenance(true);
              reloadDay();
              onStarted();
            }),
        },
      ],
    );
  return (
    <View style={[s.card, s.reached]}>
      <Text style={s.reachedTitle}>{say.progress.youAreAt(weightWords(data.goal.weight_kg ?? 0))}</Text>
      <Text style={s.body}>
        {say.progress.your7DayAverageHas}
      </Text>
      <Tap style={[s.button, busy && s.busy]} disabled={busy} onPress={start}>
        <Text style={s.buttonText}>{say.progress.startMaintenance2}</Text>
      </Tap>
    </View>
  );
}

function Field(props: { label: string; value: string; onChange: (v: string) => void; unit: string }) {
  return (
    <View style={s.field}>
      <Text style={s.dim}>{props.label}</Text>
      <TextInput
        style={s.input}
        value={props.value}
        onChangeText={props.onChange}
        placeholder={props.unit}
        placeholderTextColor={c.dim}
        keyboardType="decimal-pad"
      />
    </View>
  );
}

function Measurements(props: {
  data: Data;
  onSave: (b: { waist_cm: number | null; neck_cm: number | null; hip_cm?: number | null }) => Promise<boolean>;
}) {
  const latest = props.data.measurements[0];
  const first = props.data.measurements[props.data.measurements.length - 1];
  const [waist, setWaist] = useState("");
  const [neck, setNeck] = useState(lengthText(latest?.neck_cm));
  // The body-fat formula for women needs the hips too.
  const hips = props.data.person?.sex === "female";
  const [hip, setHip] = useState(lengthText(latest?.hip_cm));
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>{say.progress.waistAndBodyFat}</Text>
      {latest ? (
        <View style={s.rowBetween}>
          <View>
            <Text style={s.mid}>
              {lengthText(latest.waist_cm) || "–"}
              <Text style={s.unit}>{say.progress.waist(lengthUnit())}</Text>
            </Text>
            <Text style={s.dim}>
              {short(latest.date)}
              {first && first !== latest && first.waist_cm && latest.waist_cm
                ? say.progress.since2({ lengthWords: lengthWords(latest.waist_cm - first.waist_cm), date: short(first.date) })
                : ""}
            </Text>
          </View>
          {latest.body_fat_pct != null && (
            <View style={s.right}>
              <Text style={s.mid}>
                {latest.body_fat_pct}
                <Text style={s.unit}>%</Text>
              </Text>
              <Text style={s.dim}>{say.progress.estimatedBodyFat(props.data.goal.body_fat_pct)}</Text>
            </View>
          )}
        </View>
      ) : (
        <Text style={s.body}>{say.progress.measureAtTheNavelRelaxed}</Text>
      )}
      <View style={s.fields}>
        <Field label={say.progress.waist2} value={waist} onChange={setWaist} unit={lengthUnit()} />
        <Field label={say.progress.neck} value={neck} onChange={setNeck} unit={lengthUnit()} />
        {hips && <Field label={say.progress.hips} value={hip} onChange={setHip} unit={lengthUnit()} />}
        <Tap
          style={[s.button, !toNum(waist) && s.off]}
          disabled={!toNum(waist)}
          onPress={async () => {
            if (await props.onSave({ waist_cm: readLength(waist), neck_cm: readLength(neck), ...(hips ? { hip_cm: readLength(hip) } : {}) })) setWaist("");
          }}
        >
          <Text style={[s.buttonText, !toNum(waist) && s.offText]}>{say.common.save}</Text>
        </Tap>
      </View>
    </View>
  );
}

function Benchmarks(props: { data: Data; onSave: (b: Omit<Benchmark, "date">) => Promise<boolean> }) {
  const latest = props.data.benchmarks[0];
  const [open, setOpen] = useState(false);
  const [v, setV] = useState({ pushups: "", pullups: "", plank_sec: "", run_km: "", run_min: "" });
  const set = (k: keyof typeof v) => (value: string) => setV((old) => ({ ...old, [k]: value }));
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>{say.progress.strengthBenchmarks}</Text>
      {latest ? (
        <>
          <Text style={s.body}>
            {[
              latest.pushups != null && say.progress.pushUps(latest.pushups),
              latest.pullups != null && say.progress.pullUps(latest.pullups),
              latest.plank_sec != null && say.progress.sPlank(latest.plank_sec),
              latest.run_km != null && latest.run_min != null && say.progress.inMin({ run: distance(latest.run_km * 1000), runMin: latest.run_min }),
            ]
              .filter(Boolean)
              .join(" · ")}
          </Text>
          <Text style={s.dim}>{say.progress.testedRetestEvery4Weeks(short(latest.date))}</Text>
        </>
      ) : (
        <Text style={s.body}>{say.progress.maxPushUpsMaxPull}</Text>
      )}
      {open ? (
        <>
          <View style={s.fields}>
            <Field label={say.progress.pushUps2} value={v.pushups} onChange={set("pushups")} unit={say.progress.max} />
            <Field label={say.progress.pullUps2} value={v.pullups} onChange={set("pullups")} unit={say.progress.max} />
            <Field label={say.progress.plank} value={v.plank_sec} onChange={set("plank_sec")} unit={say.progress.sec} />
          </View>
          <View style={s.fields}>
            <Field label={say.progress.runDistance} value={v.run_km} onChange={set("run_km")} unit={distanceUnit()} />
            <Field label={say.progress.runTime} value={v.run_min} onChange={set("run_min")} unit={say.progress.min} />
            <Tap
              style={s.button}
              onPress={async () => {
                const ok = await props.onSave({
                  pushups: toNum(v.pushups),
                  pullups: toNum(v.pullups),
                  plank_sec: toNum(v.plank_sec),
                  run_km: toKm(v.run_km),
                  run_min: toNum(v.run_min),
                });
                if (ok) setOpen(false);
              }}
            >
              <Text style={s.buttonText}>{say.common.save}</Text>
            </Tap>
          </View>
        </>
      ) : (
        <Tap style={s.ghost} onPress={() => setOpen(true)}>
          <Text style={s.ghostText}>{say.progress.logTodaysTest}</Text>
        </Tap>
      )}
    </View>
  );
}

function Stake({ data, onSettle }: { data: Data; onSettle: (week: string, paid: boolean) => Promise<boolean> }) {
  const inr = (n: number) => money(n, data.person?.currency);
  const weeks = data.stake.weeks.filter((w) => w.owed_inr > 0);
  // One week at a time; `busy` is the week being saved.
  const { runningKey: busy, run: runAction } = useAction();
  const settle = (week: string, paid: boolean) => runAction(() => onSettle(week, paid), week);
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>{say.progress.stake}</Text>
      <Text style={[s.mid, data.stake.owed_inr > 0 && s.warn]}>
        {inr(data.stake.owed_inr)}
        <Text style={s.unit}>{say.progress.owed}</Text>
      </Text>
      {!!data.person?.paid_to && <Text style={s.dim}>{say.progress.paidTo(data.person.paid_to)}</Text>}
      {weeks.map((w) => (
        <View key={w.week_start} style={s.stakeRow}>
          <View style={s.flex}>
            <Text style={s.strong}>
              {say.progress.weekOf({ weekStart: short(w.week_start), inr: inr(w.owed_inr) })}
            </Text>
            <Text style={s.dim}>
              {say.progress.missed({ misses: w.misses, settled: w.settled, paidInr: w.paid_inr, inr: inr(w.paid_inr), inr2: inr(w.remaining_inr) })}
            </Text>
          </View>
          <Tap style={[s.ghost, busy === w.week_start && s.busy]} disabled={busy !== null} onPress={() => settle(w.week_start, !w.settled)}>
            <Text style={s.ghostText}>{w.settled ? say.progress.undo : say.progress.markPaid}</Text>
          </Tap>
        </View>
      ))}
      {!weeks.length && <Text style={s.dim}>{say.progress.firstMissIsFreeThe(inr(data.second_miss ?? 0))}</Text>}
    </View>
  );
}

function ReviewCard({ data, onWrite }: { data: Data; onWrite: () => Promise<boolean> }) {
  const { busy, run: runAction } = useAction();
  const review = data.reviews[0];
  const isThisWeek = review?.week_start === data.week_start;
  const write = () => runAction(onWrite);
  // On Monday it is always for the week that ended.
  const isMonday = data.today === data.week_start;
  const lastDone = review?.week_start === shift(data.week_start, -7);
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>{say.common.sundayReview}</Text>
      {review && (
        <>
          <Text style={s.dim}>
            {say.progress.weekOf2({ weekStart: short(review.week_start), auto: review.auto })}
          </Text>
          <Text style={[s.mid, OFF_COURSE.includes(review.verdict) && s.warn]}>
            {VERDICT[review.verdict]}
          </Text>
          <Text style={s.body}>{review.summary}</Text>
          {!!review.evidence && <Text style={s.body}>{review.evidence}</Text>}
          <Text style={s.label}>{say.progress.nextWeek}</Text>
          <Text style={s.body}>
            {say.progress.kcalGProteinSteps({ kcal: review.targets.kcal, proteinG: review.targets.protein_g, steps: review.targets.steps, dietBreak: review.diet_break })}
          </Text>
          <Text style={s.body}>{review.change}</Text>
          <Text style={s.label}>{say.progress.focus}</Text>
          <Text style={s.focus}>{review.next_week_focus}</Text>
          {!!review.message_for_partner && !!data.person?.partner && (
            <Tap style={s.ghost} onPress={() => sendOnWhatsApp(review.message_for_partner)}>
              <Text style={s.ghostText}>{say.progress.sendSummaryTo(data.person.partner)}</Text>
            </Tap>
          )}
        </>
      )}
      <Tap style={[s.button, busy && s.off]} disabled={busy} onPress={write}>
        {busy ? (
          <ActivityIndicator color={c.accentInk} />
        ) : (
          <Text style={s.buttonText}>{isMonday ? say.progress.lastWeeksReview(lastDone) : isThisWeek ? say.progress.rewriteThisWeeksReview : say.progress.writeThisWeeksReview}</Text>
        )}
      </Tap>
      {!review && <Text style={s.dim}>{say.progress.ifYouDoNotAsk(data.coach)}</Text>}
    </View>
  );
}

const s = StyleSheet.create({
  scroll: { padding: 16, paddingBottom: 48, gap: 12 },
  flex: { flex: 1 },
  h1: { color: c.text, fontSize: 44, lineHeight: 46, fontFamily: f.display, letterSpacing: 0.3, paddingTop: 4, paddingBottom: 8 },
  loading: { marginTop: 48 },
  card: { backgroundColor: c.card, borderRadius: 22, padding: 18, gap: 10 },
  cardTitle: { color: c.dim, fontSize: 14, fontFamily: f.semi },
  dim: { color: c.dim, fontSize: 13, fontFamily: f.regular },
  body: { color: c.text, fontSize: 15, lineHeight: 22, fontFamily: f.regular },
  strong: { color: c.text, fontSize: 15, fontFamily: f.semi },
  label: { color: c.dim, fontSize: 12, marginTop: 4, fontFamily: f.semi },
  focus: { color: c.accent, fontSize: 15, lineHeight: 22, fontFamily: f.semi },
  warn: { color: c.warn },
  big: { color: c.text, fontSize: 68, lineHeight: 68, fontVariant: ["tabular-nums"], fontFamily: f.display },
  mid: { color: c.text, fontSize: 38, lineHeight: 40, fontVariant: ["tabular-nums"], fontFamily: f.display, letterSpacing: 0.3 },
  unit: { color: c.dim, fontSize: 15, fontFamily: f.medium },
  right: { alignItems: "flex-end", flexShrink: 1 },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", gap: 12 },
  weekRow: { flexDirection: "row", justifyContent: "space-between" },
  weekDay: { alignItems: "center", gap: 6 },
  dot: { width: 28, height: 28, borderRadius: 14, borderWidth: 2, borderColor: c.line },
  dotKept: { backgroundColor: c.accent, borderColor: c.accent },
  dotMiss: { backgroundColor: c.warn, borderColor: c.warn },
  dotLate: { borderColor: c.warn },
  dotToday: { borderColor: c.text },
  chart: { flexDirection: "row", alignItems: "flex-end", height: 60, gap: 3 },
  barSlot: { flex: 1, justifyContent: "flex-end" },
  bar: { backgroundColor: c.accent, borderRadius: 3 },
  fields: { flexDirection: "row", gap: 10, alignItems: "flex-end" },
  field: { flex: 1, gap: 4 },
  input: {
    backgroundColor: c.bg,
    borderColor: c.line,
    borderWidth: 1,
    borderRadius: 12,
    color: c.text,
    fontSize: 16,
    paddingHorizontal: 12,
    height: 48,
    fontFamily: f.regular,
  },
  button: {
    backgroundColor: c.accent,
    borderRadius: 12,
    paddingHorizontal: 18,
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  buttonText: { color: c.accentInk, fontSize: 16, fontFamily: f.bold },
  off: { backgroundColor: c.line },
  busy: { opacity: 0.5 },
  reached: { borderColor: c.accent, borderWidth: 2 },
  reachedTitle: { color: c.accent, fontSize: 38, lineHeight: 40, fontFamily: f.display, letterSpacing: 0.3 },
  offText: { color: c.dim },
  ghost: {
    borderColor: c.line,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 8,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "flex-start",
  },
  ghostText: { color: c.text, fontSize: 15, fontFamily: f.semi },
  stakeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingTop: 10,
    borderTopColor: c.line,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  error: { backgroundColor: c.warnBg, borderRadius: 12, padding: 14 },
  errorText: { color: c.warn, fontSize: 14, fontFamily: f.semi },
});
