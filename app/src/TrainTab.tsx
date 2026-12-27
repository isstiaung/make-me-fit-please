// The Train tab's workout pieces: today's session with one button into the workout, the routine
// library (start one instead of today's plan or as an extra, or edit it), today's extra
// workouts, and the way into the exercise library and analytics.
import { useEffect, useSyncExternalStore } from "react";
import { Alert, StyleSheet, Text, View } from "react-native";
import { api, type Day, type PlannedSession, type WorkoutReply } from "./api";
import { useDay } from "./DayContext";
import { fromKey } from "./dates";
import { ExerciseThumb } from "./ExerciseBits";
import { PLACE_NAME, useLibrary } from "./exerciseLibrary";
import { noteRunning, running } from "./liveWorkout";
import { choosePlan, outbox, startExtra, startPlan } from "./workoutSync";
import { c, f } from "./theme";
import { Icon, LoadNotice, Tap } from "./ui";
import { useAction } from "./useAction";
import { useLoad } from "./useLoad";

export type TrainLinks = {
  openPlayer: (date: string, wid: string) => void;
  openRoutine: (key: string | null) => void;
  openLibrary: () => void;
  openAnalytics: () => void;
  openWorkouts: () => void;
};

/** Bumped whenever routines are saved, so lists of them load again. */
let routinesVersion = 0;
const versionListeners = new Set<() => void>();
export function routinesChanged() {
  routinesVersion++;
  versionListeners.forEach((l) => l());
}
const useRoutinesVersion = () =>
  useSyncExternalStore(
    (l) => {
      versionListeners.add(l);
      return () => versionListeners.delete(l);
    },
    () => routinesVersion,
  );

const clock = (total: number) => {
  const m = Math.round(total / 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
};

/** Keeps the minimised bar right when the app opens on a workout already running. */
export function useRunningFromDay(day: Day, isToday: boolean) {
  useEffect(() => {
    // With changes still waiting to be sent, the backend's day does not know what is running.
    if (!isToday || running.get() || outbox.get().entries.length) return;
    if (day.workout.status === "active" && day.brief) {
      running.set({ date: day.date, wid: "plan", title: day.brief.session.title, startedAt: Date.now() - day.workout.elapsed_seconds * 1000 });
    } else {
      const extra = day.extras?.find((x) => x.status === "active");
      if (extra) running.set({ date: day.date, wid: extra.id, title: extra.title, startedAt: Date.now() - (extra.elapsed_seconds ?? 0) * 1000 });
    }
  }, [day, isToday]);
}

/** Today's session in the plan card: what it holds, and the one button into it. */
export function TodayWorkout({ day, links, onError }: { day: Day; links: TrainLinks; onError: (message: string) => void }) {
  const { setDay } = useDay();
  const lib = useLibrary();
  const start = useAction(onError);
  const session = day.brief!.session;
  const status = day.locked && day.workout.status === "active" ? "finished" : day.workout.status;
  const p = day.session_progress;
  const go = () => {
    if (status !== "planned" || day.locked) return links.openPlayer(day.date, "plan");
    start.run(async () => {
      const reply = await startPlan(day.date);
      setDay(reply.day);
      noteRunning(reply.workout);
      links.openPlayer(day.date, "plan");
    });
  };
  return (
    <View style={t.today}>
      <Text style={t.title}>{session.title}</Text>
      <Text style={t.dim}>
        {PLACE_NAME[session.place]}, about {session.minutes} minutes
        {p.planned ? `, ${p.planned} sets` : ""}
      </Text>
      {day.kit_now && !day.plan?.is_rest && (
        <Text style={t.dim}>
          Fitted to what you have right now ({day.kit_now.text}){day.kit_now.until ? `, until ${fromKey(day.kit_now.until).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}` : ""}. Change it in Settings, Training plan.
        </Text>
      )}
      <View style={t.exList}>
        {session.exercises.map((e, i) => {
          const id = e.id ?? null;
          const entry = id ? lib.byId.get(id) : lib.exercises.find((x) => x.name.toLowerCase() === e.name.toLowerCase());
          const ticked = day.session_sets.filter((x) => x.exercise_idx === i).length;
          return (
            <View key={`${i}-${e.name}`} style={t.exRow}>
              <ExerciseThumb id={entry?.id ?? null} images={entry?.images ?? 0} size={44} />
              <View style={t.flex}>
                <Text style={t.exName} numberOfLines={1}>
                  {e.name}
                </Text>
                <Text style={t.dim} numberOfLines={1}>
                  {e.sets > 1 ? `${e.sets} × ` : ""}
                  {e.target}
                </Text>
              </View>
              {ticked > 0 && (
                <Text style={ticked >= e.sets ? t.doneText : t.dim}>
                  {ticked}/{e.sets}
                </Text>
              )}
            </View>
          );
        })}
      </View>
      {status === "finished" && (
        <Text style={t.doneText}>
          Done: {clock(day.workout.elapsed_seconds)}, {p.done} of {p.planned} sets
          {p.done >= p.needed_for_full ? ", enough for a full day" : ""}
        </Text>
      )}
      {!(day.locked && status === "planned") && (
        <Tap style={[t.primary, start.busy && t.faded]} onPress={go} disabled={start.busy} accessibilityRole="button">
          <Icon name={status === "planned" ? "play" : status === "active" ? "arrow-expand" : "clipboard-text-outline"} size={24} color={c.accentInk} />
          <Text style={t.primaryText}>{status === "planned" ? (start.busy ? "Starting" : "Start workout") : status === "active" ? "Back to the workout" : "See the workout"}</Text>
        </Tap>
      )}
    </View>
  );
}

/** Starts a routine, asking whether it replaces today's plan or comes on top of it. */
function useStartRoutine(day: Day, links: TrainLinks, onError: (m: string) => void) {
  const { setDay } = useDay();
  const action = useAction(onError);
  const opened = (reply: WorkoutReply) => {
    setDay(reply.day);
    noteRunning(reply.workout);
    if (reply.workout) links.openPlayer(day.date, reply.workout.id);
  };
  const extra = (key: string | null) => action.run(async () => opened(await startExtra(day.date, key)));
  const instead = (key: string) =>
    action.run(async () => {
      const next = await choosePlan(day.date, key);
      setDay(next);
      opened(await startPlan(day.date));
    });
  const start = (r: PlannedSession) => {
    if (r.key === day.plan.key) {
      if (day.workout.status !== "planned") return links.openPlayer(day.date, "plan");
      return action.run(async () => opened(await startPlan(day.date)));
    }
    const planDone = day.workout.status === "finished" || !!day.day_type;
    const buttons = [
      { text: "Cancel", style: "cancel" as const },
      { text: "As an extra", onPress: () => extra(r.key) },
      ...(!planDone && !day.locked
        ? [{ text: day.plan.is_rest ? "Instead of the walk" : "Instead of today's plan", onPress: () => instead(r.key) }]
        : []),
    ];
    Alert.alert(
      `Start ${r.title}?`,
      planDone || day.locked
        ? "It is logged as an extra workout. Extras don't count toward closing the day."
        : `Instead of today's plan, it counts toward the day and ${day.plan.is_rest ? "today's walk is dropped" : `${day.brief?.session.title ?? "today's session"} stays next in line`}.${
            day.session_progress.done > 0 ? ` The ${day.session_progress.done} sets you have ticked off today will be cleared.` : ""
          } As an extra, it is logged but doesn't count toward closing the day.`,
      buttons,
    );
  };
  return { start, extra, busy: action.busy };
}

/** Their routines: the plan's sessions and their own, each to start or edit. */
export function Routines({ day, links, onError }: { day: Day; links: TrainLinks; onError: (m: string) => void }) {
  const version = useRoutinesVersion();
  const { state, data, reload } = useLoad(api.settings, `routines:${version}`);
  const routines = useStartRoutine(day, links, onError);
  const hevy = useAction(onError);
  const importHevy = () =>
    hevy.run(async () => {
      const r = await api.importHevyRoutines();
      routinesChanged();
      const lines = [
        r.added.length ? `Added ${r.added.length}: ${r.added.join(", ")}.` : "",
        r.updated.length ? `Updated ${r.updated.length}: ${r.updated.join(", ")}.` : "",
        r.skipped.length ? `No room for ${r.skipped.length} (80 routines at most): ${r.skipped.join(", ")}.` : "",
      ].filter(Boolean);
      Alert.alert(r.found ? "Routines from Hevy" : "No routines in Hevy", lines.join("\n\n") || "Hevy has no routines to bring over.");
    });
  const training = data?.training;
  const inOrder = (key: string) => !!training?.order.includes(key);
  // Their own routines first, then the plan's in its order.
  const listed = (training?.sessions.filter((r) => r.key !== "rest") ?? []).sort((a, b) => Number(inOrder(a.key)) - Number(inOrder(b.key)));
  return (
    <View style={t.card}>
      <View style={t.headRow}>
        <Text style={[t.cardTitle, t.flex]}>Routines</Text>
        <Tap style={[t.small, t.smallGap]} onPress={importHevy} disabled={hevy.busy} accessibilityRole="button" accessibilityLabel="Import routines from Hevy">
          <Icon name={hevy.busy ? "progress-download" : "download"} size={18} color={c.text} />
          <Text style={t.smallText}>{hevy.busy ? "Importing" : "From Hevy"}</Text>
        </Tap>
        <Tap style={t.small} onPress={() => links.openRoutine(null)} accessibilityRole="button">
          <Icon name="plus" size={18} color={c.text} />
          <Text style={t.smallText}>New</Text>
        </Tap>
      </View>
      <Tap style={t.empty} onPress={() => routines.extra(null)} disabled={routines.busy || day.locked} accessibilityRole="button">
        <Icon name="plus-circle-outline" size={24} color={c.accent} />
        <View style={t.flex}>
          <Text style={t.exName}>Start an empty workout</Text>
          <Text style={t.dim}>Pick exercises as you go. Logged as an extra.</Text>
        </View>
      </Tap>
      <LoadNotice state={state} onRetry={reload} compact />
      {listed.map((r) => {
        const flags = data?.kit_flags[r.key] ?? [];
        const swaps = data?.kit_swaps?.[r.key] ?? 0;
        return (
          <View key={r.key} style={t.routine}>
            <Tap style={t.routineHead} onPress={() => links.openRoutine(r.key)} accessibilityRole="button" accessibilityLabel={`Edit ${r.title}`}>
              <Text style={t.routineTitle} numberOfLines={1}>
                {r.title}
              </Text>
              <Text style={t.dim} numberOfLines={1}>
                {inOrder(r.key) ? `Plan${r.week ? `, week ${r.week}` : ""}` : training?.optional.includes(r.key) ? "Optional" : r.key.startsWith("h_") ? "From Hevy" : "Yours"}
                {`, ${PLACE_NAME[r.place].toLowerCase()}, ${r.minutes} min`}
              </Text>
              {r.exercises.length > 1 && (
                <Text style={t.routineList} numberOfLines={1}>
                  {r.exercises.map((e) => e.name).join(", ")}
                </Text>
              )}
              {swaps > 0 && (
                <Text style={t.dim}>
                  {swaps === 1 ? "1 exercise is" : `${swaps} exercises are`} swapped for what you have right now
                </Text>
              )}
              {flags.length > 0 && (
                <Text style={t.warn}>
                  {flags.map((x) => `${x.name} needs ${x.missing.join(" and ")}`).join(". ")}
                </Text>
              )}
            </Tap>
            {!day.locked && (
              <Tap style={t.startSmall} onPress={() => routines.start(r)} disabled={routines.busy} accessibilityRole="button" accessibilityLabel={`Start ${r.title}`}>
                <Icon name="play" size={18} color={c.accentInk} />
                <Text style={t.startSmallText}>Start</Text>
              </Tap>
            )}
          </View>
        );
      })}
    </View>
  );
}

/** Workouts done today on top of the plan. */
export function Extras({ day, links }: { day: Day; links: TrainLinks }) {
  if (!day.extras?.length) return null;
  return (
    <View style={t.card}>
      <Text style={t.cardTitle}>Extra workouts</Text>
      <Text style={t.dim}>Logged and counted in your history and analytics, not toward closing the day.</Text>
      {day.extras.map((x) => (
        <Tap key={x.id} style={t.extra} onPress={() => links.openPlayer(day.date, x.id)} accessibilityRole="button">
          <Icon name={x.status === "active" ? "timer-outline" : "check-circle-outline"} size={22} color={x.status === "active" ? c.accent : c.dim} />
          <View style={t.flex}>
            <Text style={t.exName}>{x.title}</Text>
            <Text style={t.dim}>
              {x.status === "active" ? "In progress" : "Finished"}, {x.sets} {x.sets === 1 ? "set" : "sets"}
            </Text>
          </View>
          <Icon name="chevron-right" size={20} color={c.dim} />
        </Tap>
      ))}
    </View>
  );
}

/** The way into the exercise library and analytics. */
export function TrainLinksCard({ links }: { links: TrainLinks }) {
  return (
    <View style={t.linkStack}>
      <Tap style={[t.link, t.linkWide]} onPress={links.openWorkouts} accessibilityRole="button">
        <Icon name="history" size={24} color={c.accent} />
        <View style={t.flex}>
          <Text style={[t.linkTitle, t.linkTitleWide]}>History</Text>
          <Text style={t.dim}>Every past workout, Hevy included, set by set</Text>
        </View>
        <Icon name="chevron-right" size={22} color={c.dim} />
      </Tap>
    <View style={t.links}>
      <Tap style={t.link} onPress={links.openLibrary} accessibilityRole="button">
        <Icon name="book-open-variant" size={24} color={c.accent} />
        <Text style={t.linkTitle}>Exercises</Text>
        <Text style={t.dim}>Photos, muscles, how to, your history</Text>
      </Tap>
      <Tap style={t.link} onPress={links.openAnalytics} accessibilityRole="button">
        <Icon name="chart-bar" size={24} color={c.accent} />
        <Text style={t.linkTitle}>Analytics</Text>
        <Text style={t.dim}>Sets per muscle, weekly volume</Text>
      </Tap>
    </View>
    </View>
  );
}

const t = StyleSheet.create({
  flex: { flex: 1 },
  faded: { opacity: 0.5 },
  dim: { color: c.dim, fontSize: 13, lineHeight: 18, fontFamily: f.regular },
  warn: { color: c.warn, fontSize: 13, lineHeight: 18, fontFamily: f.semi, marginTop: 2 },
  today: { gap: 10 },
  title: { color: c.text, fontSize: 30, lineHeight: 32, fontFamily: f.display, letterSpacing: 0.3 },
  exList: { gap: 8, marginTop: 2 },
  exRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  exName: { color: c.text, fontSize: 15, fontFamily: f.semi },
  doneText: { color: c.accent, fontSize: 14, fontFamily: f.semi },
  primary: { flexDirection: "row", gap: 8, backgroundColor: c.accent, borderRadius: 18, minHeight: 60, alignItems: "center", justifyContent: "center", marginTop: 4 },
  primaryText: { color: c.accentInk, fontSize: 18, fontFamily: f.bold },
  card: { backgroundColor: c.card, borderRadius: 22, padding: 18, gap: 12 },
  cardTitle: { color: c.text, fontSize: 24, fontFamily: f.display, letterSpacing: 0.3 },
  headRow: { flexDirection: "row", alignItems: "center" },
  small: { flexDirection: "row", alignItems: "center", gap: 4, borderColor: c.line, borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, minHeight: 36 },
  smallText: { color: c.text, fontSize: 14, fontFamily: f.semi },
  smallGap: { marginRight: 8 },
  empty: { flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: c.bg, borderRadius: 16, padding: 14 },
  routine: { flexDirection: "row", alignItems: "center", backgroundColor: c.bg, borderRadius: 16, paddingVertical: 12, paddingLeft: 14, paddingRight: 12, gap: 12 },
  routineHead: { flex: 1, gap: 2 },
  routineTitle: { color: c.text, fontSize: 18, fontFamily: f.bold },
  routineList: { color: c.dim, fontSize: 14, lineHeight: 20, fontFamily: f.regular },
  startSmall: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, backgroundColor: c.accent, borderRadius: 22, minHeight: 44, paddingHorizontal: 16 },
  startSmallText: { color: c.accentInk, fontSize: 15, fontFamily: f.bold },
  extra: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52 },
  linkStack: { gap: 12 },
  links: { flexDirection: "row", gap: 12 },
  linkWide: { flex: 0, flexDirection: "row", alignItems: "center", gap: 14 },
  linkTitleWide: { marginTop: 0 },
  link: { flex: 1, backgroundColor: c.card, borderRadius: 22, padding: 16, gap: 4 },
  linkTitle: { color: c.text, fontSize: 20, fontFamily: f.display, marginTop: 4 },
});
