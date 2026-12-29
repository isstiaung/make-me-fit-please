import { useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { api, type ProfileData } from "./api";
import { describeSet } from "./chart";
import { fromKey } from "./dates";
import { c, f } from "./theme";
import { useLoad } from "./useLoad";
import { Icon, IconButton, LoadNotice, Tap } from "./ui";
import { bodyWeight, volume } from "./units";
import { say } from "./text";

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
const WEEKDAYS = [say.profile.mon, say.profile.tue, say.profile.wed, say.profile.thu, say.profile.fri, say.profile.sat, say.profile.sun];

/** Everything on record about their training: lifetime totals, the calendar, patterns and best lifts. */
type Links = {
  openDay: (date: string) => void;
  openWorkouts: () => void;
  openExercises: () => void;
  openWorkout: (id: string) => void;
  openExercise: (name: string) => void;
};

export function ProfileScreen({ openDay, openWorkouts, openExercises, openWorkout, openExercise }: Links) {
  const { state, data, reload: load, refresh, refreshing } = useLoad(api.profile);

  return (
    <ScrollView
      contentContainerStyle={s.scroll}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          tintColor={c.dim}
          onRefresh={refresh}
        />
      }
    >
      <Text style={s.h1}>{say.common.you}</Text>
      <LoadNotice state={state} onRetry={load} />
      {data && (
        <>
          <Lifetime data={data} />
          <Calendar today={data.today} first={data.first_workout} openDay={openDay} openWorkout={openWorkout} />
          <Months data={data} />
          <Patterns data={data} />
          <LatestRecords openWorkout={openWorkout} />
          <TopExercises data={data} openExercise={openExercise} openExercises={openExercises} />
          <Recent data={data} openWorkout={openWorkout} openWorkouts={openWorkouts} />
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
        {say.profile.workouts(data.first_workout && monthName(data.first_workout.slice(0, 7)))}
      </Text>
      {gap != null && (
        <Text style={[s.gapLine, gap > 14 && s.warn]}>
          {gap === 0 ? say.profile.trainedToday : gap === 1 ? say.profile.lastTrainedYesterday : say.profile.lastTrainedDaysAgo(gap)}
        </Text>
      )}
      <View style={s.stats}>
        <Stat value={t.sets.toLocaleString()} label={say.profile.sets} />
        <Stat value={volume(t.volume_kg)} label={say.common.lifted} />
        <Stat value={`${t.longest_week_run}`} label={say.profile.weeksInARowBest} />
      </View>
      {t.best_month && (
        <Text style={s.dim}>
          {say.profile.busiestMonthWorkouts({ bestMonth: monthName(t.best_month[0]), bestMonth2: t.best_month[1] })}
        </Text>
      )}
    </View>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <View style={s.stat}>
      <Text style={s.statValue} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      <Text style={s.dim}>{label}</Text>
    </View>
  );
}

const daysOf = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return Array.from({ length: new Date(y, m, 0).getDate() }, (_, n) => `${month}-${String(n + 1).padStart(2, "0")}`);
};

function Calendar({ today, first, openDay, openWorkout }: { today: string; first: string | null } & Pick<Links, "openDay" | "openWorkout">) {
  const [month, setMonth] = useState(today.slice(0, 7));
  const [selected, setSelected] = useState<string | null>(null);
  const show = (next: string) => {
    setMonth(next);
    setSelected(null);
  };
  // Keyed by month: changing month resets to loading, and a failed month says so and can be retried.
  const { state, data, reload } = useLoad(() => api.calendar(month), `calendar:${month}`, { keep: true });

  // Blank cells before the 1st so the grid starts on a Monday.
  const lead = (fromKey(`${month}-01`).getDay() + 6) % 7;
  // The month's days are known before the backend says what happened on them, so the grid keeps its height.
  const days = data?.days ?? daysOf(month).map((date) => ({ date, status: "future" as const, workout: null }));
  const picked = data?.days.find((d) => d.date === selected) ?? null;
  const earliest = first ? first.slice(0, 7) : month;

  return (
    <View style={s.card}>
      <View style={s.calHead}>
        <Text style={s.calTitle}>{monthName(month)}</Text>
        <IconButton name="chevron-left" label={say.profile.previousMonth} disabled={month <= earliest} onPress={() => show(shiftMonth(month, -1))} />
        <IconButton name="chevron-right" label={say.profile.nextMonth} disabled={month >= today.slice(0, 7)} onPress={() => show(shiftMonth(month, 1))} />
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
        {days.map((d) => {
          const on = d.date === selected;
          return (
            <Tap
              key={d.date}
              style={s.cell}
              disabled={d.status === "future"}
              onPress={() => setSelected(on ? null : d.date)}
              accessibilityLabel={say.profile.calendarDay({ date: shortDate(d.date), status: d.status, workout: d.workout?.title })}
            >
              <View
                style={[
                  s.day,
                  d.status === "kept" && s.dayKept,
                  d.status === "miss" && s.dayMiss,
                  d.status === "off" && s.dayOff,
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
            </Tap>
          );
        })}
      </View>
      <LoadNotice state={state} onRetry={reload} compact />
      {picked ? (
        <View style={s.picked}>
          <View style={s.flex}>
            <Text style={s.strong}>{shortDate(picked.date)}</Text>
            <Text style={s.dim}>
              {picked.workout
                ? say.profile.exercisesSets({ title: picked.workout.title, exercises: picked.workout.exercises, sets: picked.workout.sets })
                : say.profile.noWorkoutRecorded}
              {picked.weight_kg != null ? say.profile.weighed(bodyWeight(picked.weight_kg)) : ""}
            </Text>
          </View>
          {picked.workout && <IconButton name="dumbbell" label={say.profile.seeThisWorkoutSetBy} onPress={() => openWorkout(picked.workout!.id)} />}
          <IconButton filled name="arrow-right" label={say.profile.openThisDay} onPress={() => openDay(picked.date)} />
        </View>
      ) : (
        data && (
          <Text style={s.dim}>
            {say.profile.workoutThisMonthADot({ workouts: data.workouts, kept: data.kept, missed: data.missed })}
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
      <Text style={s.cardTitle}>{say.profile.workoutsAMonthLast12}</Text>
      <Bars items={data.months.map((m) => ({ key: m.month, label: monthName(m.month, "short").slice(0, 1), value: m.workouts }))} />
    </View>
  );
}

function Patterns({ data }: { data: ProfileData }) {
  const maxYear = Math.max(1, ...data.years.map((y) => y.workouts));
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>{say.profile.theDaysYouTrain}</Text>
      <Bars items={data.weekdays.map((n, i) => ({ key: WEEKDAYS[i], label: WEEKDAYS[i][0], value: n }))} />
      <View style={s.rule} />
      <Text style={s.cardTitle}>{say.profile.byYear}</Text>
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

/** The most recent times the person beat their own best. Nothing is shown until there is one. */
function LatestRecords({ openWorkout }: Pick<Links, "openWorkout">) {
  const { data } = useLoad(api.records);
  if (!data?.records.length) return null;
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>{say.profile.personalRecordsSoFar(data.total)}</Text>
      {data.records.slice(0, 5).map((r, n) => (
        <Tap key={`${r.workout_id}-${r.exercise}`} style={[s.exercise, n > 0 && s.exerciseRule]} onPress={() => openWorkout(r.workout_id)} accessibilityRole="button">
          <Icon name="trophy" size={20} color={n === 0 ? c.accent : c.dim} />
          <View style={s.flex}>
            <Text style={s.strong}>{r.exercise}</Text>
            <Text style={s.dim}>
              {say.profile.upFrom({ date: shortDate(r.date), before: describeSet(r.previous) })}
            </Text>
          </View>
          <Text style={s.best}>{describeSet(r.set)}</Text>
        </Tap>
      ))}
    </View>
  );
}

function TopExercises({ data, openExercise, openExercises }: { data: ProfileData } & Pick<Links, "openExercise" | "openExercises">) {
  if (!data.top_exercises.length) return null;
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>{say.profile.whatYouHaveTrainedMost}</Text>
      {data.top_exercises.map((e, n) => (
        <Tap
          key={e.exercise}
          style={[s.exercise, n > 0 && s.exerciseRule]}
          onPress={() => openExercise(e.exercise)}
          accessibilityRole="button"
          accessibilityLabel={say.profile.seeProgress(e.exercise)}
        >
          <View style={s.flex}>
            <Text style={s.strong}>{e.exercise}</Text>
            <Text style={s.dim}>
              {say.profile.sessionsLastOn({ sessions: e.sessions, lastDone: shortDate(e.last_done) })}
            </Text>
          </View>
          <View style={s.right}>
            <Text style={s.best}>{e.best}</Text>
            <Text style={s.dim}>{say.profile.best}</Text>
          </View>
          <Icon name="chevron-right" size={20} color={c.dim} />
        </Tap>
      ))}
      <Tap style={s.ghost} onPress={openExercises}>
        <Text style={s.ghostText}>{say.profile.everyExerciseAndItsProgress}</Text>
      </Tap>
    </View>
  );
}

function Recent({ data, openWorkout, openWorkouts }: { data: ProfileData } & Pick<Links, "openWorkout" | "openWorkouts">) {
  if (!data.recent.length) return null;
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>{say.profile.latestWorkouts}</Text>
      {data.recent.map((w, n) => (
        <Tap key={w.id} style={[s.exercise, n > 0 && s.exerciseRule]} onPress={() => openWorkout(w.id)} accessibilityRole="button">
          <Icon name={w.source === "watch" ? "watch" : "dumbbell"} size={20} color={c.dim} />
          <View style={s.flex}>
            <Text style={s.strong}>{w.title}</Text>
            <Text style={s.dim}>
              {say.profile.exerciseSet({ date: shortDate(w.date), exercises: w.exercises, sets: w.sets })}
            </Text>
          </View>
          <Icon name="chevron-right" size={20} color={c.dim} />
        </Tap>
      ))}
      <Tap style={s.ghost} onPress={openWorkouts}>
        <Text style={s.ghostText}>{say.profile.everyWorkoutSetBySet}</Text>
      </Tap>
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
  dayOff: { backgroundColor: c.line },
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
  ghost: { borderColor: c.line, borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, minHeight: 44, alignItems: "center", justifyContent: "center", alignSelf: "flex-start", marginTop: 4 },
  ghostText: { color: c.text, fontSize: 15, fontFamily: f.semi },
  error: { backgroundColor: c.warnBg, borderRadius: 12, padding: 14 },
  errorText: { color: c.warn, fontSize: 14, fontFamily: f.semi },
});
