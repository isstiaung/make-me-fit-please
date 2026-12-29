// Training analytics: which muscles have had the work, on a body and as sets per muscle, and the
// weekly picture (workouts, sets, weight, minutes). Across the Hevy history and this app.
// Worked out by the backend (worker/src/analytics.ts).
import { useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { api, type Analytics, type Muscle } from "./api";
import { fromKey } from "./dates";
import { BodyMap, levelsFrom } from "./ExerciseBits";
import { MUSCLE_NAME } from "./exerciseLibrary";
import { c, f } from "./theme";
import { IconButton, LoadNotice, Tap } from "./ui";
import { useLoad } from "./useLoad";
import { volume } from "./units";
import { say } from "./text";

type Measure = "sets" | "volume_kg" | "workouts" | "minutes";
const MEASURE: Record<Measure, { title: string; unit: (n: number) => string }> = {
  sets: { title: say.analytics.sets, unit: (n) => say.analytics.sets2(Math.round(n)) },
  volume_kg: { title: say.common.weight, unit: volume },
  workouts: { title: say.analytics.workouts, unit: (n) => say.analytics.n(n) },
  minutes: { title: say.analytics.minutes, unit: (n) => say.analytics.min(Math.round(n)) },
};
const weekLabel = (key: string) => fromKey(key).toLocaleDateString(undefined, { day: "numeric", month: "short" });
const sets = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

export function AnalyticsScreen({ onBack }: { onBack: () => void; openExercise?: (name: string, id: string | null) => void }) {
  const { state, data, reload } = useLoad(() => api.analytics(12), "analytics", { keep: true });
  const [span, setSpan] = useState<"7" | "30">("7");
  const [measure, setMeasure] = useState<Measure>("sets");
  return (
    <ScrollView contentContainerStyle={a.scroll}>
      <View style={a.headerRow}>
        <IconButton name="arrow-left" label={say.common.back} onPress={onBack} />
        <Text style={a.h1}>{say.analytics.analytics}</Text>
      </View>
      <LoadNotice state={state} onRetry={reload} />
      {data && (
        <>
          <MuscleCard data={data} span={span} setSpan={setSpan} />
          <View style={a.card}>
            <Text style={a.cardTitle}>{say.analytics.eachWeek}</Text>
            <View style={a.toggle}>
              {(Object.keys(MEASURE) as Measure[]).map((m) => (
                <Tap key={m} style={[a.toggleItem, measure === m && a.toggleOn]} onPress={() => setMeasure(m)} accessibilityState={{ selected: measure === m }}>
                  <Text style={[a.toggleText, measure === m && a.toggleTextOn]}>{MEASURE[m].title}</Text>
                </Tap>
              ))}
            </View>
            <WeekBars data={data} measure={measure} />
          </View>
          <MuscleWeeks data={data} />
        </>
      )}
    </ScrollView>
  );
}

/** The body shaded by the work each muscle got, and the sets per muscle, most first. */
function MuscleCard({ data, span, setSpan }: { data: Analytics; span: "7" | "30"; setSpan: (s: "7" | "30") => void }) {
  const counts = span === "7" ? data.last_7_days : data.last_30_days;
  const ranked = (Object.entries(counts) as [Muscle, number][]).filter(([, n]) => n > 0).sort((x, y) => y[1] - x[1]);
  const top = ranked[0]?.[1] ?? 0;
  return (
    <View style={a.card}>
      <Text style={a.cardTitle}>{say.analytics.musclesWorked}</Text>
      <View style={a.toggle}>
        {(["7", "30"] as const).map((sp) => (
          <Tap key={sp} style={[a.toggleItem, span === sp && a.toggleOn]} onPress={() => setSpan(sp)} accessibilityState={{ selected: span === sp }}>
            <Text style={[a.toggleText, span === sp && a.toggleTextOn]}>{say.analytics.lastDays(sp)}</Text>
          </Tap>
        ))}
      </View>
      <BodyMap levels={levelsFrom(counts)} scale={0.7} />
      {!ranked.length && <Text style={a.dim}>{say.analytics.noSetsInTheLast(span)}</Text>}
      {ranked.map(([m, n]) => (
        <View key={m} style={a.barRow} accessible accessibilityLabel={say.analytics.sets3({ muscleName: MUSCLE_NAME[m], sets: sets(n) })}>
          <Text style={a.barLabel}>{MUSCLE_NAME[m]}</Text>
          <View style={a.track}>
            <View style={[a.fill, { width: `${(n / top) * 100}%` }]} />
          </View>
          <Text style={a.barValue}>{sets(n)}</Text>
        </View>
      ))}
      <Text style={a.dim}>{say.analytics.aSetCountsInFull}</Text>
    </View>
  );
}

/** Twelve weeks as columns, the latest on the right. */
function WeekBars({ data, measure }: { data: Analytics; measure: Measure }) {
  const values = data.weeks.map((w) => w[measure]);
  const top = Math.max(1, ...values);
  const latest = values[values.length - 1];
  const before = values.slice(0, -1).filter((v) => v > 0);
  const avg = before.length ? before.reduce((s, v) => s + v, 0) / before.length : null;
  return (
    <View accessible accessibilityLabel={say.analytics.eachWeekThisWeek({ title: MEASURE[measure].title, unit: MEASURE[measure].unit(latest) })}>
      <Text style={a.big}>{MEASURE[measure].unit(latest)}</Text>
      <Text style={a.dim}>{say.analytics.thisWeek(avg == null ? null : MEASURE[measure].unit(avg))}</Text>
      <View style={a.columns}>
        {values.map((v, i) => (
          <View key={data.weeks[i].week_start} style={a.column}>
            <View style={[a.columnFill, { height: `${(v / top) * 100}%` }, i === values.length - 1 && a.columnLatest]} />
          </View>
        ))}
      </View>
      <View style={a.axis}>
        <Text style={a.axisText}>{weekLabel(data.weeks[0].week_start)}</Text>
        <Text style={a.axisText}>{say.analytics.thisWeek2}</Text>
      </View>
    </View>
  );
}

/** Sets per muscle in each of the last four weeks, so a muscle left out stands out. */
function MuscleWeeks({ data }: { data: Analytics }) {
  const weeks = data.weeks.slice(-4);
  const muscles = (Object.keys(MUSCLE_NAME) as Muscle[]).filter((m) => m !== "neck" && weeks.some((w) => w.muscles[m] > 0));
  if (!muscles.length) return null;
  return (
    <View style={a.card}>
      <Text style={a.cardTitle}>{say.analytics.setsPerMuscleLastFour}</Text>
      <View style={a.tableRow}>
        <Text style={[a.th, a.tableName]} />
        {weeks.map((w, i) => (
          <Text key={w.week_start} style={a.th}>
            {i === weeks.length - 1 ? say.analytics.now : weekLabel(w.week_start)}
          </Text>
        ))}
      </View>
      {muscles.map((m) => (
        <View key={m} style={a.tableRow}>
          <Text style={[a.td, a.tableName]}>{MUSCLE_NAME[m]}</Text>
          {weeks.map((w) => (
            <Text key={w.week_start} style={[a.td, a.num, w.muscles[m] === 0 && a.zero]}>
              {w.muscles[m] ? sets(w.muscles[m]) : "–"}
            </Text>
          ))}
        </View>
      ))}
      <Text style={a.dim}>{say.analytics.around10To20Hard}</Text>
    </View>
  );
}

const a = StyleSheet.create({
  scroll: { padding: 16, paddingBottom: 60, gap: 12 },
  headerRow: { flexDirection: "row", alignItems: "center", gap: 4, marginLeft: -8 },
  h1: { color: c.text, fontSize: 36, lineHeight: 38, fontFamily: f.display, letterSpacing: 0.3, flex: 1, paddingTop: 4 },
  dim: { color: c.dim, fontSize: 13, lineHeight: 18, fontFamily: f.regular },
  card: { backgroundColor: c.card, borderRadius: 22, padding: 18, gap: 12 },
  cardTitle: { color: c.text, fontSize: 22, fontFamily: f.display, letterSpacing: 0.3 },
  toggle: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  toggleItem: { borderColor: c.line, borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, minHeight: 36, justifyContent: "center" },
  toggleOn: { backgroundColor: c.accent, borderColor: c.accent },
  toggleText: { color: c.text, fontSize: 14, fontFamily: f.semi },
  toggleTextOn: { color: c.accentInk },
  barRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  barLabel: { color: c.text, fontSize: 14, fontFamily: f.semi, width: 96 },
  track: { flex: 1, height: 10, borderRadius: 5, backgroundColor: c.bg, overflow: "hidden" },
  fill: { height: 10, borderRadius: 5, backgroundColor: c.accent },
  barValue: { color: c.text, fontSize: 15, fontFamily: f.display, width: 36, textAlign: "right", fontVariant: ["tabular-nums"] },
  big: { color: c.accent, fontSize: 44, lineHeight: 48, fontFamily: f.display, fontVariant: ["tabular-nums"] },
  columns: { flexDirection: "row", alignItems: "flex-end", gap: 6, height: 120, marginTop: 12 },
  column: { flex: 1, height: "100%", justifyContent: "flex-end", backgroundColor: c.bg, borderRadius: 6, overflow: "hidden" },
  columnFill: { backgroundColor: c.accentMid, borderRadius: 6 },
  columnLatest: { backgroundColor: c.accent },
  axis: { flexDirection: "row", justifyContent: "space-between", marginTop: 6 },
  axisText: { color: c.dim, fontSize: 12, fontFamily: f.medium },
  tableRow: { flexDirection: "row", alignItems: "center", minHeight: 30 },
  tableName: { width: 104, textAlign: "left" },
  th: { flex: 1, color: c.dim, fontSize: 12, fontFamily: f.semi, textAlign: "center" },
  td: { flex: 1, color: c.text, fontSize: 14, fontFamily: f.semi },
  num: { textAlign: "center", fontFamily: f.display, fontSize: 16, fontVariant: ["tabular-nums"] },
  zero: { color: c.line },
});
