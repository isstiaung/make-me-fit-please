// Past training: every workout on record, one workout set by set, every exercise, and one
// exercise over time. Imported Hevy workouts and sessions logged here are shown the same way.
import { useMemo, useState, type ReactNode } from "react";
import { ScrollView, SectionList, StyleSheet, Text, View } from "react-native";
import { api, type ExerciseSeries, type WorkoutSummary } from "./api";
import { describeMeasure, describeSet, plot } from "./chart";
import { BodyMap, ExercisePicture, HowTo, MuscleChips, musclesOf } from "./ExerciseBits";
import { EQUIPMENT_NAME, KIND_NAME, useLibrary } from "./exerciseLibrary";
import { ExerciseList } from "./ExercisePicker";
import { fromKey } from "./dates";
import { c, f } from "./theme";
import { Icon, IconButton, LoadNotice, Tap } from "./ui";
import { useLoad } from "./useLoad";
import { ShareWorkoutButton } from "./WorkoutShare";
import { volume as volumeWords } from "./units";
import { say } from "./text";

const longDate = (key: string) => fromKey(key).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
const dayDate = (key: string) => fromKey(key).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
const shortDate = (key: string) => fromKey(key).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
const monthTitle = (key: string) => fromKey(`${key}-01`).toLocaleDateString(undefined, { month: "long", year: "numeric" });
const volume = (kg: number) => (kg > 0 ? volumeWords(kg) : "");

type Nav = { onBack: () => void; openWorkout: (id: string) => void; openExercise: (name: string, id?: string | null) => void };

function Header({ title, onBack, children }: { title: string; onBack: () => void; children?: ReactNode }) {
  return (
    <View style={s.header}>
      <View style={s.headerRow}>
        <IconButton name="arrow-left" label={say.common.back} onPress={onBack} />
        <Text style={s.h1} numberOfLines={2}>
          {title}
        </Text>
      </View>
      {children}
    </View>
  );
}

function WorkoutRow({ workout, onPress }: { workout: WorkoutSummary; onPress: () => void }) {
  return (
    <Tap style={s.row} onPress={onPress} accessibilityRole="button">
      <View style={s.flex}>
        <Text style={s.strong} numberOfLines={1}>
          {workout.title}
        </Text>
        <Text style={s.dim}>
          {dayDate(workout.date)}, {workout.exercises.toLocaleString()} {workout.exercises === 1 ? "exercise" : "exercises"}, {workout.sets.toLocaleString()} {workout.sets === 1 ? "set" : "sets"}
        </Text>
      </View>
      <Text style={s.rowValue}>{volume(workout.volume_kg)}</Text>
      <Icon name="chevron-right" size={20} color={c.dim} />
    </Tap>
  );
}

/** Every workout on record, newest first, under a heading for each month. */
export function WorkoutsScreen({ onBack, openWorkout }: Pick<Nav, "onBack" | "openWorkout">) {
  const { state, data, reload } = useLoad(api.workouts, "workouts", { keep: true });
  const sections = useMemo(() => {
    const byMonth = new Map<string, WorkoutSummary[]>();
    for (const w of data?.workouts ?? []) byMonth.set(w.date.slice(0, 7), [...(byMonth.get(w.date.slice(0, 7)) ?? []), w]);
    return [...byMonth].map(([month, rows]) => ({ month, data: rows }));
  }, [data]);
  const days = new Set(data?.workouts.map((w) => w.date)).size;
  return (
    <SectionList
      sections={sections}
      keyExtractor={(w) => w.id}
      contentContainerStyle={s.list}
      stickySectionHeadersEnabled={false}
      initialNumToRender={16}
      ListHeaderComponent={
        <Header title={say.history.workouts} onBack={onBack}>
          <LoadNotice state={state} onRetry={reload} />
          {data && data.total > 0 && (
            <Text style={s.dim}>
              {say.history.onNewestFirst({ total: data.total, days })}
            </Text>
          )}
          {data?.total === 0 && <Text style={s.body}>{say.history.nothingYetYourFirstSession}</Text>}
        </Header>
      }
      renderSectionHeader={({ section }) => (
        <Text style={s.section}>
          {monthTitle(section.month)}
          <Text style={s.sectionCount}>{`  ${section.data.length}`}</Text>
        </Text>
      )}
      renderItem={({ item }) => <WorkoutRow workout={item} onPress={() => openWorkout(item.id)} />}
    />
  );
}

/** One workout as it was done: each exercise with its sets in order. */
export function WorkoutScreen({ id, onBack, openExercise }: { id: string } & Pick<Nav, "onBack" | "openExercise">) {
  const { state, data, reload } = useLoad(() => api.workout(id), `workout:${id}`, { keep: true });
  return (
    <ScrollView contentContainerStyle={s.scroll}>
      <Header title={data?.title ?? say.history.workout} onBack={onBack}>
        <LoadNotice state={state} onRetry={reload} />
        {data && (
          <Text style={s.dim}>
            {longDate(data.date)}. {SOURCE[data.source]}
          </Text>
        )}
      </Header>
      {data && (
        <>
          <View style={s.stats}>
            <Stat value={String(data.exercises.length)} label={data.exercises.length === 1 ? "exercise" : "exercises"} />
            <Stat value={String(data.sets)} label={data.sets === 1 ? "set" : "sets"} />
            {data.volume_kg > 0 && <Stat value={volume(data.volume_kg)} label={say.common.lifted} />}
          </View>
          {data.sets > 0 && <ShareWorkoutButton workout={data} />}
          {data.exercises.map((exercise, n) => (
            <View key={`${exercise.name}-${n}`} style={s.card}>
              {data.source === "watch" ? (
                <Text style={s.strong}>{exercise.name}</Text>
              ) : (
                <Tap style={s.cardHead} onPress={() => openExercise(exercise.name, exercise.id ?? null)} accessibilityRole="button" accessibilityLabel={say.history.seeProgress(exercise.name)}>
                  <Text style={[s.strong, s.flex]}>{exercise.name}</Text>
                  <Icon name="chart-line" size={20} color={c.dim} />
                </Tap>
              )}
              {data.records
                .filter((r) => r.exercise === exercise.name)
                .map((r) => (
                  <View key="record" style={s.recordRow}>
                    <Icon name="trophy" size={18} color={c.accent} />
                    <Text style={s.recordText}>{say.history.bestEverAtTheTime(describeSet(r.previous))}</Text>
                  </View>
                ))}
              {exercise.sets.map((set, i) => (
                <View key={i} style={s.setRow}>
                  <Text style={s.setIndex}>{i + 1}</Text>
                  <Text style={s.setText}>{describeSet(set)}</Text>
                </View>
              ))}
            </View>
          ))}
        </>
      )}
    </ScrollView>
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

/** The exercise library: search and filter every exercise, and open one for its pictures, muscles and history. */
export function ExercisesScreen({ onBack, openExercise }: Pick<Nav, "onBack" | "openExercise">) {
  return (
    <View style={s.flex}>
      <ExerciseList
        place="home"
        onPick={(e) => openExercise(e.name, e.id)}
        header={<Header title={say.common.exercises} onBack={onBack} />}
      />
    </View>
  );
}

const SOURCE = { hevy: say.history.importedFromHevy, app: say.history.loggedInThisApp, extra: say.history.anExtraWorkoutLoggedIn, watch: say.history.recordedByYourWatch } as const;

const CHART_HEIGHT = 132;
const TITLE = { weight_kg: say.history.heaviestSetOfEachSession, reps: say.history.mostRepsInASet, seconds: say.history.longestEffortOfEachSession } as const;

/** The best set of each session as a line, with the best ever and the latest marked. */
function LineChart({ series, bestAt }: { series: ExerciseSeries; bestAt: number }) {
  const [width, setWidth] = useState(0);
  const values = series.points.map((p) => p[series.measure] ?? 0);
  const drawn = plot(values, width, CHART_HEIGHT);
  const lastAt = values.length - 1;
  const first = series.points[0];
  const last = series.points[lastAt];
  return (
    <View
      accessible
      accessibilityLabel={say.history.toLowestHighestLatest({ title: TITLE[series.measure], date: shortDate(first.date), date2: shortDate(last.date), describeMeasure: describeMeasure(series.measure, drawn.min), describeMeasure2: describeMeasure(series.measure, drawn.max), describeMeasure3: describeMeasure(series.measure, values[lastAt]) })}
    >
      <View style={s.axisRow}>
        <Text style={s.axis}>{describeMeasure(series.measure, drawn.max)}</Text>
      </View>
      <View style={s.chart}>
        <View style={[s.gridLine, { top: 0 }]} />
        <View style={[s.gridLine, { top: CHART_HEIGHT / 2 }]} />
        <View style={[s.gridLine, { top: CHART_HEIGHT }]} />
        <View style={s.plot} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
          {drawn.segments.map((g, i) => (
            <View key={i} style={[s.segment, { left: g.left, top: g.top - 1, width: g.length, transform: [{ rotate: say.history.rad(g.angle) }] }]} />
          ))}
          {drawn.points.map((p, i) =>
            i === bestAt || i === lastAt || values.length <= 24 ? (
              <View
                key={i}
                style={[s.dot, { left: p.x - 3, top: p.y - 3 }, i === lastAt && s.dotLast, i === bestAt && s.dotBest, (i === bestAt || i === lastAt) && { left: p.x - 6, top: p.y - 6 }]}
              />
            ) : null,
          )}
        </View>
      </View>
      <View style={s.axisRow}>
        <Text style={s.axis}>{describeMeasure(series.measure, drawn.min)}</Text>
      </View>
      <View style={s.axisDates}>
        <Text style={s.axis}>{shortDate(first.date)}</Text>
        {values.length > 1 && <Text style={s.axis}>{shortDate(last.date)}</Text>}
      </View>
    </View>
  );
}

/** One exercise over time: the best set ever, the line of every session, and each session below it. */
export function ExerciseScreen({ exercise, id, onBack, openWorkout }: { exercise: string; id: string | null } & Pick<Nav, "onBack" | "openWorkout">) {
  const { state, data, reload } = useLoad(() => api.exercise(exercise, id), `exercise:${exercise}|${id}`, { keep: true });
  const lib = useLibrary();
  const entry = id ? lib.byId.get(id) : lib.exercises.find((e) => e.name.toLowerCase() === exercise.toLowerCase());
  const [howTo, setHowTo] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const points = data?.points ?? [];
  // The best set ever: the most of what the exercise is measured by, then the most reps at that, and the first time it was done.
  const best = data
    ? [...points].sort((a, b) => (b[data.measure] ?? 0) - (a[data.measure] ?? 0) || (b.reps ?? 0) - (a.reps ?? 0) || a.date.localeCompare(b.date))[0]
    : null;
  const last = points[points.length - 1];
  const newestFirst = [...points].reverse();
  const listed = showAll ? newestFirst : newestFirst.slice(0, 12);
  return (
    <ScrollView contentContainerStyle={s.scroll}>
      <Header title={entry?.name ?? data?.name ?? exercise} onBack={onBack}>
        <LoadNotice state={state} onRetry={reload} />
      </Header>
      {entry && (
        <View style={s.card}>
          <ExercisePicture exercise={entry} height={230} map={false} />
          <MuscleChips primary={entry.primary} secondary={entry.secondary} />
          <BodyMap levels={musclesOf(entry)} scale={0.5} />
          <Text style={s.dim}>
            {KIND_NAME[entry.kind]}
            {entry.equipment.length ? say.history.needs(entry.equipment.map((e) => EQUIPMENT_NAME[e].toLowerCase()).join(", ")) : say.history.needsNothing}
            {entry.level ? `. ${entry.level[0].toUpperCase()}${entry.level.slice(1)}` : ""}.
          </Text>
          {entry.instructions.length > 0 && (
            <Tap style={s.cardHead} onPress={() => setHowTo(!howTo)} accessibilityState={{ expanded: howTo }}>
              <Text style={[s.strong, s.flex]}>{say.history.howToDoIt}</Text>
              <Icon name={howTo ? "chevron-up" : "chevron-down"} size={20} color={c.dim} />
            </Tap>
          )}
          {howTo && <HowTo steps={entry.instructions} tip={entry.tip} style={s.body} />}
        </View>
      )}
      {data && !points.length && <Text style={s.body}>{say.history.youHaventDoneThisOne}</Text>}
      {data && best && last && (
        <>
          <View style={s.lead}>
            <Text style={s.huge} numberOfLines={1} adjustsFontSizeToFit>
              {describeSet(best)}
            </Text>
            <Text style={s.leadLine}>{say.history.bestSet(shortDate(best.date))}</Text>
            <Text style={s.dim}>
              {say.history.lastDone({ points: points.length, date: shortDate(last.date), describeSet: describeSet(last) })}
            </Text>
          </View>
          <View style={s.card}>
            <Text style={s.cardTitle}>{TITLE[data.measure]}</Text>
            <LineChart series={data} bestAt={points.indexOf(best)} />
            <View style={s.legend}>
              <View style={[s.dot, s.dotBest, s.legendDot]} />
              <Text style={s.dim}>{say.history.best}</Text>
              <View style={[s.dot, s.dotLast, s.legendDot]} />
              <Text style={s.dim}>{say.history.latest}</Text>
            </View>
          </View>
          {points.filter((p) => p.e1rm_kg).length > 1 && (
            <View style={s.card}>
              <Text style={s.cardTitle}>{say.history.estimatedOneRepMax}</Text>
              <Text style={s.dim}>{say.history.theHeaviestSingleYourBest}</Text>
              <LineChart
                series={{ ...data, measure: "weight_kg", points: points.filter((p) => p.e1rm_kg).map((p) => ({ ...p, weight_kg: p.e1rm_kg })) }}
                bestAt={(() => {
                  const list = points.filter((p) => p.e1rm_kg);
                  return list.indexOf([...list].sort((x, y) => (y.e1rm_kg ?? 0) - (x.e1rm_kg ?? 0))[0]);
                })()}
              />
            </View>
          )}
          <View style={s.card}>
            <Text style={s.cardTitle}>{say.history.sessions}</Text>
            {listed.map((p, n) => (
              <Tap key={p.workout_id} style={[s.session, n > 0 && s.sessionRule]} onPress={() => openWorkout(p.workout_id)} accessibilityRole="button">
                <View style={s.flex}>
                  <Text style={s.strong}>{describeSet(p)}</Text>
                  <Text style={s.dim}>
                    {shortDate(p.date)}, {p.sets.toLocaleString()} {p.sets === 1 ? "set" : "sets"}
                    {p.volume_kg > 0 ? say.history.lifted(volume(p.volume_kg)) : ""}
                  </Text>
                </View>
                <Icon name="chevron-right" size={20} color={c.dim} />
              </Tap>
            ))}
            {!showAll && newestFirst.length > listed.length && (
              <Tap style={s.ghost} onPress={() => setShowAll(true)}>
                <Text style={s.ghostText}>{say.history.showAllSessions(newestFirst.length)}</Text>
              </Tap>
            )}
          </View>
        </>
      )}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  scroll: { padding: 16, paddingBottom: 48, gap: 12 },
  list: { padding: 16, paddingBottom: 48 },
  flex: { flex: 1 },
  header: { gap: 10, paddingBottom: 4 },
  headerRow: { flexDirection: "row", alignItems: "center", gap: 4, marginLeft: -8 },
  h1: { color: c.text, fontSize: 36, lineHeight: 38, fontFamily: f.display, letterSpacing: 0.3, flex: 1, paddingTop: 4 },
  dim: { color: c.dim, fontSize: 13, lineHeight: 18, fontFamily: f.regular },
  body: { color: c.text, fontSize: 15, lineHeight: 22, fontFamily: f.regular },
  strong: { color: c.text, fontSize: 15, fontFamily: f.semi },
  section: { color: c.text, fontSize: 22, lineHeight: 24, fontFamily: f.display, letterSpacing: 0.3, marginTop: 22, marginBottom: 4 },
  sectionCount: { color: c.dim, fontSize: 14, fontFamily: f.medium },
  row: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 12, borderBottomColor: c.line, borderBottomWidth: StyleSheet.hairlineWidth },
  rowValue: { color: c.text, fontSize: 18, fontFamily: f.display, fontVariant: ["tabular-nums"] },
  input: {
    backgroundColor: c.card,
    borderColor: c.line,
    borderWidth: 1,
    borderRadius: 12,
    color: c.text,
    fontSize: 16,
    paddingHorizontal: 12,
    minHeight: 48,
    fontFamily: f.regular,
  },
  stats: { flexDirection: "row", gap: 24 },
  stat: { flexShrink: 1 },
  statValue: { color: c.text, fontSize: 34, lineHeight: 36, fontFamily: f.display, fontVariant: ["tabular-nums"] },
  card: { backgroundColor: c.card, borderRadius: 22, padding: 18, gap: 10 },
  cardHead: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 28 },
  cardTitle: { color: c.dim, fontSize: 14, fontFamily: f.semi },
  setRow: { flexDirection: "row", alignItems: "baseline", gap: 14 },
  recordRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  recordText: { color: c.accent, fontSize: 13, fontFamily: f.semi, flex: 1 },
  setIndex: { color: c.dim, fontSize: 13, fontFamily: f.medium, width: 18, textAlign: "right", fontVariant: ["tabular-nums"] },
  setText: { color: c.text, fontSize: 20, lineHeight: 24, fontFamily: f.display, fontVariant: ["tabular-nums"], letterSpacing: 0.3 },
  lead: { gap: 2 },
  huge: { color: c.accent, fontSize: 76, lineHeight: 78, fontFamily: f.display, fontVariant: ["tabular-nums"], paddingTop: 6 },
  leadLine: { color: c.text, fontSize: 18, fontFamily: f.semi },
  chart: { height: CHART_HEIGHT + 12, justifyContent: "center" },
  plot: { height: CHART_HEIGHT, marginHorizontal: 6 },
  gridLine: { position: "absolute", left: 0, right: 0, height: StyleSheet.hairlineWidth, backgroundColor: c.line, marginTop: 6 },
  segment: { position: "absolute", height: 2, borderRadius: 1, backgroundColor: c.accent },
  dot: { position: "absolute", width: 6, height: 6, borderRadius: 3, backgroundColor: c.accent },
  dotLast: { width: 12, height: 12, borderRadius: 6, backgroundColor: c.text, borderWidth: 2, borderColor: c.card },
  dotBest: { width: 12, height: 12, borderRadius: 6, backgroundColor: c.accent, borderWidth: 2, borderColor: c.text },
  axisRow: { flexDirection: "row" },
  axisDates: { flexDirection: "row", justifyContent: "space-between", marginTop: 6 },
  axis: { color: c.dim, fontSize: 12, fontFamily: f.medium, fontVariant: ["tabular-nums"] },
  legend: { flexDirection: "row", alignItems: "center", gap: 6 },
  legendDot: { position: "relative", marginLeft: 8 },
  session: { flexDirection: "row", alignItems: "center", gap: 10 },
  sessionRule: { borderTopColor: c.line, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10 },
  ghost: { borderColor: c.line, borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, minHeight: 44, alignItems: "center", justifyContent: "center", alignSelf: "flex-start" },
  ghostText: { color: c.text, fontSize: 15, fontFamily: f.semi },
});
