import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { useEffect, useState } from "react";
import { Alert, StyleSheet, Text, TextInput, View } from "react-native";
import { api, type Day } from "./api";
import { useDay } from "./DayContext";
import { fromKey } from "./dates";
import { guessSet } from "./guess";
import { adjustRest, startRest, stopRest, useRest } from "./rest";
import { describeSet } from "./chart";
import { c, f } from "./theme";
import { useLoad } from "./useLoad";
import { Icon, Tap } from "./ui";

type Exercise = NonNullable<Day["brief"]>["session"]["exercises"][number];
type Logged = Day["session_sets"][number];
type Props = { day: Day; onChange: (day: Day) => void; onError: (message: string) => void };
type SetInput = Parameters<typeof api.setDone>[1];

const PLACE = { gym: "Gym", home: "Home", park: "Park", anywhere: "Anywhere" } as const;
const KEEP_AWAKE = "workout";
const clock = (totalSeconds: number) => {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}:${String(m).padStart(2, "0")}` : m}:${String(s % 60).padStart(2, "0")}`;
};
const num = (v: string) => (v.trim() && !Number.isNaN(Number(v.replace(",", "."))) ? Number(v.replace(",", ".")) : null);
/** "6 reps" has reps and a load to enter; "30 sec" and "5 min" are only ticked. */
const counted = (e: Exercise) => /rep/i.test(e.target);
const restFor = (e: Exercise) => e.rest_seconds ?? (counted(e) ? 90 : 0);
const describe = (s: { reps: number | null; weight_kg: number | null }) =>
  s.weight_kg && s.reps ? `${s.weight_kg} kg x ${s.reps}` : s.reps ? `${s.reps} reps` : "done";

/**
 * Seconds the workout has run. The backend says how long it had run when it answered; the
 * phone only adds the time that has passed since that answer arrived, so its own clock being
 * wrong cannot shift the total.
 */
function useElapsed(day: Day): number {
  const active = day.workout.status === "active";
  const base = day.workout.elapsed_seconds;
  const [received, setReceived] = useState(Date.now());
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    setReceived(Date.now());
    setNow(Date.now());
  }, [base, day.workout.status, day.workout.started_at]);
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return active ? base + Math.max(0, now - received) / 1000 : base;
}

/**
 * The day's session in its three states: the plan to read, the live workout to log set by
 * set, and the summary once it is finished.
 */
export function Workout({ day, onChange, onError }: Props) {
  const session = day.brief!.session;
  // A workout left running on a day that has since locked is shown as it ended, not as live.
  const status = day.locked && day.workout.status === "active" ? "finished" : day.workout.status;
  const elapsed = useElapsed(day);
  const p = day.session_progress;
  const volume = day.session_sets.reduce((kg, s) => kg + (s.weight_kg ?? 0) * (s.reps ?? 0), 0);

  // The screen stays on while a workout is running.
  useEffect(() => {
    if (status !== "active") return;
    activateKeepAwakeAsync(KEEP_AWAKE).catch(() => {});
    return () => {
      deactivateKeepAwake(KEEP_AWAKE).catch(() => {});
    };
  }, [status]);

  const act = async (action: () => Promise<Day>) => {
    try {
      onChange(await action());
    } catch (e) {
      onError((e as Error).message);
    }
  };
  const finish = () => {
    const go = () => {
      stopRest();
      act(() => api.finishWorkout(day.date));
    };
    if (p.done >= p.planned) return go();
    Alert.alert("Finish the workout?", `${p.done} of ${p.planned} sets are ticked off.`, [
      { text: "Keep going", style: "cancel" },
      { text: "Finish", onPress: go },
    ]);
  };

  return (
    <View style={s.wrap}>
      <View>
        <Text style={s.title}>{session.title}</Text>
        <Text style={s.dim}>
          {PLACE[session.place]}, about {session.minutes} minutes
        </Text>
      </View>

      {status === "active" && (
        <View style={s.liveBar}>
          <View style={s.flex}>
            <Text style={s.liveClock}>{clock(elapsed)}</Text>
            <Text style={s.dim}>
              {p.done} of {p.planned} sets
              {p.done >= p.needed_for_full ? ", enough for a full day" : `, ${p.needed_for_full} needed for a full day`}
            </Text>
          </View>
          <Tap style={s.finish} onPress={finish}>
            <Text style={s.finishText}>Finish</Text>
          </Tap>
        </View>
      )}

      {status === "finished" && (
        <View style={s.summary}>
          <Text style={s.summaryTitle}>Workout done</Text>
          <View style={s.stats}>
            <Stat value={clock(elapsed)} label="time" />
            <Stat value={`${p.done}/${p.planned}`} label="sets" />
            <Stat value={volume ? `${Math.round(volume).toLocaleString()} kg` : "–"} label="lifted" />
          </View>
          <Records date={day.date} sets={day.session_sets.length} />
          {!day.locked && (
            <Tap style={s.ghost} onPress={() => act(() => api.startWorkout(day.date))}>
              <Text style={s.ghostText}>Resume to add or fix sets</Text>
            </Tap>
          )}
        </View>
      )}

      {session.exercises.map((exercise, i) => (
        <ExerciseBlock
          key={`${day.date}-${i}-${exercise.name}`}
          day={day}
          index={i}
          exercise={exercise}
          live={status === "active"}
          onChange={onChange}
          onError={onError}
        />
      ))}

      {status === "planned" && !day.locked && (
        <Tap style={s.start} onPress={() => act(() => api.startWorkout(day.date))}>
          <Icon name="play" size={22} color={c.accentInk} />
          <Text style={s.startText}>Start workout</Text>
        </Tap>
      )}
      {status === "active" && (
        <Tap style={s.start} onPress={finish}>
          <Icon name="flag-checkered" size={22} color={c.accentInk} />
          <Text style={s.startText}>Finish workout</Text>
        </Tap>
      )}
    </View>
  );
}

/** Any set in this session that beat their best ever for that exercise. Quiet when there is none. */
function Records({ date, sets }: { date: string; sets: number }) {
  // Keyed by the number of sets, so fixing a set after finishing checks again.
  const { data } = useLoad(() => api.workout(`app:${date}`), `${date}:${sets}`);
  if (!data?.records.length) return null;
  return (
    <View style={s.records}>
      {data.records.map((r) => (
        <View key={r.exercise} style={s.record}>
          <Icon name="trophy" size={20} color={c.accent} />
          <View style={s.flex}>
            <Text style={s.recordTitle}>
              {r.exercise}: {describeSet(r.set)}
            </Text>
            <Text style={s.dim}>Your best ever. It was {describeSet(r.previous)}.</Text>
          </View>
        </View>
      ))}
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

function ExerciseBlock(props: Props & { index: number; exercise: Exercise; live: boolean }) {
  const { day, index, exercise, live } = props;
  const logged = day.session_sets.filter((r) => r.exercise_idx === index);
  const previous = day.previous[index];
  const aim = day.aims?.[index] ?? null;
  const allDone = logged.length >= exercise.sets;
  return (
    <View style={s.exercise}>
      <View style={s.exerciseHead}>
        <View style={s.flex}>
          <Text style={s.exerciseName}>{exercise.name}</Text>
          <Text style={s.dim}>
            {exercise.sets > 1 ? `${exercise.sets} sets of ` : ""}
            {exercise.target}
            {restFor(exercise) ? `, rest ${clock(restFor(exercise))}` : ""}
          </Text>
        </View>
        {allDone && <Icon name="check-circle" size={24} color={c.accent} />}
      </View>
      {!!exercise.note && <Text style={s.note}>{exercise.note}</Text>}
      {aim ? (
        <Text style={s.aim}>{aim.text}</Text>
      ) : previous && (
        <Text style={s.dim}>
          Last time, {fromKey(previous.date).toLocaleDateString(undefined, { day: "numeric", month: "short" })}:{" "}
          {previous.sets.map(describe).join(", ")}
        </Text>
      )}
      {live
        ? Array.from({ length: exercise.sets }, (_, n) => (
            <SetRow key={n} {...props} set={n} logged={logged} />
          ))
        : logged.length > 0 && (
            <Text style={s.loggedLine}>
              {logged.map((r) => (counted(exercise) ? describe(r) : "done")).join(", ")}
            </Text>
          )}
    </View>
  );
}

/** One set in the live workout: load and reps to confirm, then a tick that starts the rest timer. */
function SetRow(props: Props & { index: number; exercise: Exercise; set: number; logged: Logged[] }) {
  const { day, index, exercise, set, logged } = props;
  const mine = logged.find((r) => r.set_idx === set);
  const done = !!mine;
  const isCounted = counted(exercise);

  // Until the person types, a row shows the best guess: this set if logged, else the set before it in
  // this workout, else today's aim (from last time, progression.ts in the backend), else the
  // same set last time, else the target reps.
  const before = [...logged].reverse().find((r) => r.set_idx < set);
  const aim = day.aims?.[index] ?? null;
  const lastTime = day.previous[index]?.sets[set] ?? day.previous[index]?.sets.at(-1);
  const guessKg = mine?.weight_kg ?? before?.weight_kg ?? aim?.weight_kg ?? lastTime?.weight_kg ?? null;
  const guessReps = mine?.reps ?? before?.reps ?? aim?.reps ?? Number(exercise.target.match(/\d+/)?.[0] ?? NaN);
  const [kg, setKg] = useState<string | null>(null);
  const [reps, setReps] = useState<string | null>(null);
  const kgText = kg ?? (guessKg != null ? String(guessKg) : "");
  const repsText = reps ?? (Number.isFinite(guessReps) ? String(guessReps) : "");
  const { run } = useDay();

  // The tick shows and the rest starts at once; saving happens behind it.
  const toggle = () => {
    const input: SetInput = {
      exercise: index,
      set,
      done: !done,
      reps: isCounted ? num(repsText) : null,
      weight_kg: isCounted ? num(kgText) : null,
    };
    if (!done) {
      const last = set === exercise.sets - 1;
      startRest(restFor(exercise), last ? "Next exercise" : `${exercise.name}, set ${set + 2}`);
    }
    run(() => api.setDone(day.date, input), (d) => guessSet(d, input));
  };

  return (
    <View style={[s.setRow, done && s.setRowDone]}>
      <Text style={s.setNumber}>{exercise.sets > 1 ? set + 1 : ""}</Text>
      {isCounted ? (
        <>
          <View style={s.inputWrap}>
            <TextInput
              style={s.input}
              value={kgText}
              onChangeText={setKg}
              keyboardType="decimal-pad"
              placeholder="0"
              placeholderTextColor={c.dim}
              editable={!done}
              selectTextOnFocus
              accessibilityLabel={`Weight for set ${set + 1}`}
            />
            <Text style={s.unit}>kg</Text>
          </View>
          <View style={s.inputWrap}>
            <TextInput
              style={s.input}
              value={repsText}
              onChangeText={setReps}
              keyboardType="number-pad"
              placeholder="0"
              placeholderTextColor={c.dim}
              editable={!done}
              selectTextOnFocus
              accessibilityLabel={`Reps for set ${set + 1}`}
            />
            <Text style={s.unit}>reps</Text>
          </View>
        </>
      ) : (
        <Text style={[s.timed, s.flex]}>{exercise.target}</Text>
      )}
      <Tap
        style={[s.tick, done && s.tickOn]}
        onPress={toggle}
        hitSlop={6}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: done }}
        accessibilityLabel={`Set ${set + 1} of ${exercise.name}`}
      >
        <Icon name="check-bold" size={22} color={done ? c.accentInk : c.dim} />
      </Tap>
    </View>
  );
}

/** Floats above the tab bar while a rest is running. */
export function RestBar() {
  const rest = useRest();
  const [, tick] = useState(0);
  useEffect(() => {
    if (!rest) return;
    const id = setInterval(() => tick((n) => n + 1), 250);
    return () => clearInterval(id);
  }, [rest]);
  if (!rest) return null;
  const left = Math.max(0, (rest.endsAt - Date.now()) / 1000);
  return (
    <View style={s.rest}>
      <View style={s.restTrack}>
        <View style={[s.restFill, { width: `${Math.min(100, (left / rest.total) * 100)}%` }]} />
      </View>
      <View style={s.restRow}>
        <View style={s.flex}>
          <Text style={s.restClock}>{clock(left)}</Text>
          <Text style={s.restLabel} numberOfLines={1}>
            Rest, then {rest.label}
          </Text>
        </View>
        <Tap style={s.restButton} onPress={() => adjustRest(-15)} accessibilityLabel="15 seconds less">
          <Text style={s.restButtonText}>-15</Text>
        </Tap>
        <Tap style={s.restButton} onPress={() => adjustRest(15)} accessibilityLabel="15 seconds more">
          <Text style={s.restButtonText}>+15</Text>
        </Tap>
        <Tap style={[s.restButton, s.restSkip]} onPress={stopRest}>
          <Text style={[s.restButtonText, s.restSkipText]}>Skip</Text>
        </Tap>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  wrap: { gap: 14 },
  title: { color: c.text, fontSize: 30, lineHeight: 32, fontFamily: f.display, letterSpacing: 0.3 },
  dim: { color: c.dim, fontSize: 13, lineHeight: 18, fontFamily: f.regular },
  liveBar: { flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: c.bg, borderRadius: 16, padding: 14 },
  liveClock: { color: c.accent, fontSize: 40, lineHeight: 42, fontFamily: f.display, fontVariant: ["tabular-nums"] },
  finish: { borderColor: c.accent, borderWidth: 1.5, borderRadius: 12, paddingHorizontal: 18, minHeight: 48, justifyContent: "center" },
  finishText: { color: c.accent, fontSize: 16, fontFamily: f.bold },
  summary: { backgroundColor: c.bg, borderRadius: 16, padding: 16, gap: 10 },
  records: { gap: 10, borderTopColor: c.line, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12 },
  record: { flexDirection: "row", alignItems: "center", gap: 12 },
  recordTitle: { color: c.text, fontSize: 16, fontFamily: f.semi },
  summaryTitle: { color: c.accent, fontSize: 28, lineHeight: 30, fontFamily: f.display },
  stats: { flexDirection: "row", gap: 24 },
  stat: {},
  statValue: { color: c.text, fontSize: 28, lineHeight: 30, fontFamily: f.display, fontVariant: ["tabular-nums"] },
  exercise: { gap: 6, paddingTop: 14, borderTopColor: c.line, borderTopWidth: StyleSheet.hairlineWidth },
  exerciseHead: { flexDirection: "row", alignItems: "center", gap: 10 },
  exerciseName: { color: c.text, fontSize: 18, fontFamily: f.bold },
  note: { color: c.text, fontSize: 14, lineHeight: 20, fontFamily: f.regular },
  aim: { color: c.accent, fontSize: 14, lineHeight: 20, fontFamily: f.semi },
  loggedLine: { color: c.accent, fontSize: 14, fontFamily: f.semi },
  setRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 4 },
  setRowDone: { opacity: 0.75 },
  setNumber: { color: c.dim, fontSize: 18, fontFamily: f.display, width: 18, textAlign: "center" },
  inputWrap: { flex: 1, flexDirection: "row", alignItems: "center", backgroundColor: c.bg, borderColor: c.line, borderWidth: 1, borderRadius: 12, paddingRight: 10 },
  input: { flex: 1, color: c.text, fontSize: 20, fontFamily: f.semi, paddingHorizontal: 12, height: 52, fontVariant: ["tabular-nums"] },
  unit: { color: c.dim, fontSize: 13, fontFamily: f.medium },
  timed: { color: c.text, fontSize: 16, fontFamily: f.medium },
  tick: { width: 52, height: 52, borderRadius: 14, borderColor: c.line, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  tickOn: { backgroundColor: c.accent, borderColor: c.accent },
  start: { flexDirection: "row", gap: 8, backgroundColor: c.accent, borderRadius: 16, minHeight: 60, alignItems: "center", justifyContent: "center", marginTop: 6 },
  startText: { color: c.accentInk, fontSize: 18, fontFamily: f.bold },
  ghost: { borderColor: c.line, borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, minHeight: 44, justifyContent: "center", alignSelf: "flex-start" },
  ghostText: { color: c.text, fontSize: 15, fontFamily: f.semi },
  rest: { backgroundColor: c.accent, paddingHorizontal: 16, paddingBottom: 10 },
  restTrack: { height: 4, backgroundColor: c.accentInk, opacity: 0.25, marginHorizontal: -16 },
  restFill: { height: 4, backgroundColor: c.accentInk },
  restRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 8 },
  restClock: { color: c.accentInk, fontSize: 40, lineHeight: 40, fontFamily: f.display, fontVariant: ["tabular-nums"] },
  restLabel: { color: c.accentInk, fontSize: 13, fontFamily: f.semi },
  restButton: { minWidth: 52, height: 48, borderRadius: 12, borderColor: c.accentInk, borderWidth: 1.5, alignItems: "center", justifyContent: "center", paddingHorizontal: 10 },
  restButtonText: { color: c.accentInk, fontSize: 15, fontFamily: f.bold },
  restSkip: { backgroundColor: c.accentInk },
  restSkipText: { color: c.accent },
});
