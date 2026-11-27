import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { api, type CalendarMonth, type ProfileData } from "./api";
import { useDay } from "./DayContext";
import { fromKey } from "./dates";
import { c, f } from "./theme";
import { Icon, IconButton } from "./ui";

const monthName = (key: string, style: "long" | "short" = "long") =>
  new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, 1).toLocaleDateString(undefined, {
    month: style,
    ...(style === "long" ? { year: "numeric" } : {}),
  });
const shortDate = (key: string) => fromKey(key).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
const shiftMonth = (key: string, by: number) => {
  const d = new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1 + by, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Everything on record about their training: lifetime totals, the calendar, patterns and best lifts. */
export function ProfileScreen({ openDay }: { openDay: (date: string) => void }) {
  const [data, setData] = useState<ProfileData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await api.profile());
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  return (
    <ScrollView
      contentContainerStyle={s.scroll}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          tintColor={c.dim}
          onRefresh={async () => {
            setRefreshing(true);
            await load();
            setRefreshing(false);
          }}
        />
      }
    >
      <Text style={s.h1}>You</Text>
      {error && (
        <Pressable style={s.error} onPress={load}>
          <Text style={s.errorText}>{error}</Text>
        </Pressable>
      )}
      {!data ? (
        !error && <ActivityIndicator color={c.dim} style={s.loading} />
      ) : (
        <>
          <Lifetime data={data} />
          <Calendar today={data.today} first={data.first_workout} openDay={openDay} />
          <Months data={data} />
          <Patterns data={data} />
          <TopExercises data={data} />
          <Recent data={data} />
        </>
      )}
    </ScrollView>
  );
}

function Lifetime({ data }: { data: ProfileData }) {
  const t = data.totals;
  const gap = data.days_since_last;
  return (
    <View style={s.lead}>
      <Text style={s.huge}>{t.workouts.toLocaleString()}</Text>
      <Text style={s.leadLine}>
        workouts{data.first_workout ? ` since ${monthName(data.first_workout.slice(0, 7))}` : " on record"}
      </Text>
      {gap != null && (
        <Text style={[s.gapLine, gap > 14 && s.warn]}>
          {gap === 0 ? "Trained today." : gap === 1 ? "Last trained yesterday." : `Last trained ${gap} days ago.`}
        </Text>
      )}
      <View style={s.stats}>
        <Stat value={t.sets.toLocaleString()} label="sets" />
        <Stat value={`${Math.round(t.volume_kg / 1000).toLocaleString()} t`} label="lifted" />
        <Stat value={`${t.longest_week_run}`} label="weeks in a row, best" />
      </View>
      {t.best_month && (
        <Text style={s.dim}>
          Busiest month: {monthName(t.best_month[0])}, {t.best_month[1]} workouts.
        </Text>
      )}
    </View>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <View style={s.stat}>
      <Text style={s.statValue}>{value}</Text>
      <Text style={s.dim}>{label}</Text>
    </View>
  );
}

function Calendar({ today, first, openDay }: { today: string; first: string | null; openDay: (date: string) => void }) {
  const [month, setMonth] = useState(today.slice(0, 7));
  const [data, setData] = useState<CalendarMonth | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setData(null);
    setSelected(null);
    api.calendar(month).then(
      (m) => live && setData(m),
      () => live && setData(null),
    );
    return () => {
      live = false;
    };
  }, [month]);

  // Blank cells before the 1st so the grid starts on a Monday.
  const lead = data ? (fromKey(data.days[0].date).getDay() + 6) % 7 : 0;
  const picked = data?.days.find((d) => d.date === selected) ?? null;
  const earliest = first ? first.slice(0, 7) : month;

  return (
    <View style={s.card}>
      <View style={s.calHead}>
        <Text style={s.calTitle}>{monthName(month)}</Text>
        <IconButton name="chevron-left" label="Previous month" disabled={month <= earliest} onPress={() => setMonth(shiftMonth(month, -1))} />
        <IconButton name="chevron-right" label="Next month" disabled={month >= today.slice(0, 7)} onPress={() => setMonth(shiftMonth(month, 1))} />
      </View>
      <View style={s.grid}>
        {WEEKDAYS.map((w) => (
          <Text key={w} style={[s.cell, s.weekday]}>
            {w[0]}
          </Text>
        ))}
        {Array.from({ length: lead }, (_, n) => (
          <View key={`lead-${n}`} style={s.cell} />
        ))}
        {(data?.days ?? []).map((d) => {
          const on = d.date === selected;
          return (
            <Pressable
              key={d.date}
              style={s.cell}
              disabled={d.status === "future"}
              onPress={() => setSelected(on ? null : d.date)}
              accessibilityLabel={`${shortDate(d.date)}, ${d.status}${d.workout ? `, ${d.workout.title}` : ""}`}
            >
              <View
                style={[
                  s.day,
                  d.status === "kept" && s.dayKept,
                  d.status === "miss" && s.dayMiss,
                  d.status === "late" && s.dayLate,
                  d.date === today && s.dayToday,
                  on && s.dayOn,
                ]}
              >
                <Text
                  style={[
                    s.dayText,
                    (d.status === "kept" || d.status === "miss") && s.dayTextOnFill,
                    d.status === "future" && s.dayTextFuture,
                  ]}
                >
                  {Number(d.date.slice(8))}
                </Text>
              </View>
              <View style={[s.dot, d.workout && s.dotOn]} />
            </Pressable>
          );
        })}
      </View>
      {!data && <ActivityIndicator color={c.dim} />}
      {picked ? (
        <View style={s.picked}>
          <View style={s.flex}>
            <Text style={s.strong}>{shortDate(picked.date)}</Text>
            <Text style={s.dim}>
              {picked.workout
                ? `${picked.workout.title}: ${picked.workout.exercises} exercises, ${picked.workout.sets} sets`
                : "No workout recorded"}
              {picked.weight_kg != null ? `. Weighed ${picked.weight_kg.toFixed(1)} kg` : ""}
            </Text>
          </View>
          <IconButton filled name="arrow-right" label="Open this day" onPress={() => openDay(picked.date)} />
        </View>
      ) : (
        data && (
          <Text style={s.dim}>
            {data.workouts} workout{data.workouts === 1 ? "" : "s"} this month
            {data.kept || data.missed ? `, ${data.kept} days kept, ${data.missed} missed` : ""}. A dot marks a day you
            trained. Tap a day for detail.
          </Text>
        )
      )}
    </View>
  );
}

/** A row of thin vertical bars with a label under each. */
function Bars({ items }: { items: { key: string; label: string; value: number }[] }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <View style={s.bars}>
      {items.map((i) => (
        <View key={i.key} style={s.barCol}>
          <Text style={s.barValue}>{i.value || ""}</Text>
          <View style={[s.bar, { height: 4 + (i.value / max) * 72 }, i.value === 0 && s.barEmpty]} />
          <Text style={s.barLabel}>{i.label}</Text>
        </View>
      ))}
    </View>
  );
}

function Months({ data }: { data: ProfileData }) {
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>Workouts a month, last 12 months</Text>
      <Bars items={data.months.map((m) => ({ key: m.month, label: monthName(m.month, "short").slice(0, 1), value: m.workouts }))} />
    </View>
  );
}

function Patterns({ data }: { data: ProfileData }) {
  const maxYear = Math.max(1, ...data.years.map((y) => y.workouts));
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>The days you train</Text>
      <Bars items={data.weekdays.map((n, i) => ({ key: WEEKDAYS[i], label: WEEKDAYS[i][0], value: n }))} />
      <View style={s.rule} />
      <Text style={s.cardTitle}>By year</Text>
      {data.years.map((y) => (
        <View key={y.year} style={s.yearRow}>
          <Text style={s.yearLabel}>{y.year}</Text>
          <View style={s.yearTrack}>
            <View style={[s.yearFill, { width: `${(y.workouts / maxYear) * 100}%` }]} />
          </View>
          <Text style={s.yearValue}>{y.workouts}</Text>
        </View>
      ))}
    </View>
  );
}

function TopExercises({ data }: { data: ProfileData }) {
  if (!data.top_exercises.length) return null;
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>What you have trained most</Text>
      {data.top_exercises.map((e, n) => (
        <View key={e.exercise} style={[s.exercise, n > 0 && s.exerciseRule]}>
          <View style={s.flex}>
            <Text style={s.strong}>{e.exercise}</Text>
            <Text style={s.dim}>
              {e.sessions} sessions, last on {shortDate(e.last_done)}
            </Text>
          </View>
          <View style={s.right}>
            <Text style={s.best}>{e.best}</Text>
            <Text style={s.dim}>best</Text>
          </View>
        </View>
      ))}
    </View>
  );
}

function Recent({ data }: { data: ProfileData }) {
  if (!data.recent.length) return null;
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>Latest workouts</Text>
      {data.recent.map((w, n) => (
        <View key={`${w.date}-${n}`} style={[s.exercise, n > 0 && s.exerciseRule]}>
          <Icon name="dumbbell" size={20} color={c.dim} />
          <View style={s.flex}>
            <Text style={s.strong}>{w.title}</Text>
            <Text style={s.dim}>
              {shortDate(w.date)}, {w.exercises} exercise{w.exercises === 1 ? "" : "s"}, {w.sets} set{w.sets === 1 ? "" : "s"}
            </Text>
          </View>
        </View>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  scroll: { padding: 16, paddingBottom: 48, gap: 12 },
  flex: { flex: 1 },
  h1: { color: c.text, fontSize: 44, lineHeight: 46, fontFamily: f.display, letterSpacing: 0.3, paddingTop: 4 },
  loading: { marginTop: 48 },
  lead: { paddingVertical: 4, gap: 2 },
  huge: { color: c.accent, fontSize: 112, lineHeight: 108, fontFamily: f.display, fontVariant: ["tabular-nums"], paddingTop: 8 },
  leadLine: { color: c.text, fontSize: 20, fontFamily: f.semi },
  gapLine: { color: c.dim, fontSize: 15, fontFamily: f.medium, marginTop: 2 },
  warn: { color: c.warn },
  stats: { flexDirection: "row", gap: 20, marginTop: 14, marginBottom: 8 },
  stat: { flexShrink: 1 },
  statValue: { color: c.text, fontSize: 34, lineHeight: 36, fontFamily: f.display, fontVariant: ["tabular-nums"] },
  dim: { color: c.dim, fontSize: 13, lineHeight: 18, fontFamily: f.regular },
  strong: { color: c.text, fontSize: 15, fontFamily: f.semi },
  card: { backgroundColor: c.card, borderRadius: 22, padding: 18, gap: 12 },
  cardTitle: { color: c.dim, fontSize: 14, fontFamily: f.semi },
  rule: { height: StyleSheet.hairlineWidth, backgroundColor: c.line, marginVertical: 4 },
  calHead: { flexDirection: "row", alignItems: "center" },
  calTitle: { color: c.text, fontSize: 28, lineHeight: 30, fontFamily: f.display, flex: 1, letterSpacing: 0.3 },
  grid: { flexDirection: "row", flexWrap: "wrap" },
  cell: { width: `${100 / 7}%`, alignItems: "center", paddingVertical: 4, gap: 3 },
  weekday: { color: c.dim, fontSize: 12, fontFamily: f.medium, textAlign: "center" },
  day: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: "transparent" },
  dayKept: { backgroundColor: c.accent },
  dayMiss: { backgroundColor: c.warn },
  dayLate: { borderColor: c.warn },
  dayToday: { borderColor: c.text },
  dayOn: { borderColor: c.accent },
  dayText: { color: c.text, fontSize: 15, fontFamily: f.medium, fontVariant: ["tabular-nums"] },
  dayTextOnFill: { color: c.accentInk, fontFamily: f.bold },
  dayTextFuture: { color: c.line },
  dot: { width: 5, height: 5, borderRadius: 3 },
  dotOn: { backgroundColor: c.text },
  picked: { flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: c.bg, borderRadius: 16, padding: 14 },
  bars: { flexDirection: "row", alignItems: "flex-end", gap: 6 },
  barCol: { flex: 1, alignItems: "center", gap: 4 },
  barValue: { color: c.dim, fontSize: 11, fontFamily: f.medium, height: 14 },
  bar: { width: "100%", borderRadius: 4, backgroundColor: c.accent },
  barEmpty: { backgroundColor: c.line },
  barLabel: { color: c.dim, fontSize: 12, fontFamily: f.medium },
  yearRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  yearLabel: { color: c.text, fontSize: 15, fontFamily: f.semi, width: 44 },
  yearTrack: { flex: 1, height: 8, borderRadius: 4, backgroundColor: c.line, overflow: "hidden" },
  yearFill: { height: 8, borderRadius: 4, backgroundColor: c.accent },
  yearValue: { color: c.text, fontSize: 20, fontFamily: f.display, width: 44, textAlign: "right" },
  exercise: { flexDirection: "row", alignItems: "center", gap: 12, paddingTop: 2 },
  exerciseRule: { borderTopColor: c.line, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12 },
  right: { alignItems: "flex-end" },
  best: { color: c.text, fontSize: 20, fontFamily: f.display },
  error: { backgroundColor: c.warnBg, borderRadius: 12, padding: 14 },
  errorText: { color: c.warn, fontSize: 14, fontFamily: f.semi },
});
