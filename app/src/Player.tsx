// The workout, full screen, one exercise at a time: its photos and muscles, last time and today's
// aim, then one set at a time with big steppers for the numbers, a timer for the set, and the
// rest countdown before the next. A list view shows every exercise to jump to, reorder, swap or
// remove; anything can be changed while the workout runs.
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Alert, Modal, ScrollView, StyleSheet, Text, TextInput, Vibration, View } from "react-native";
import { api, type LibraryExercise, type LiveWorkout, type Muscle, type PastSet, type SetType, type WorkoutExercise } from "./api";
import { describeSet } from "./chart";
import { fromKey } from "./dates";
import { BodyMap, ExercisePhotos, levelsFrom, MuscleChips } from "./ExerciseBits";
import { useLibrary } from "./exerciseLibrary";
import { ExercisePicker } from "./ExercisePicker";
import { noteRunning, running, setClock, setKey, useLiveWorkout, useSince } from "./liveWorkout";
import { waitingText } from "./outbox";
import { clearRefused, flush, outbox, settled } from "./workoutSync";
import { adjustRest, relabelRest, startRest, stopRest, useRest } from "./rest";
import { c, f } from "./theme";
import { routinesChanged } from "./TrainTab";
import { Icon, IconButton, Tap } from "./ui";
import { useAction } from "./useAction";
import { useLoad } from "./useLoad";
import { ShareWorkoutButton } from "./WorkoutShare";

type Props = { date: string; wid: string; onClose: () => void; openExercise: (name: string, id: string | null) => void };
/** What is typed into a set. `min` keeps minutes as typed ("25." on the way to "25.5"); `sec` is what is saved. */
type Draft = { kg?: string; reps?: string; sec?: string; km?: string; min?: string };
type Change = ReturnType<typeof useLiveWorkout>["change"];

const KEEP_AWAKE = "workout";
const clock = (total: number) => {
  const s = Math.max(0, Math.round(total));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}:${String(m).padStart(2, "0")}` : m}:${String(s % 60).padStart(2, "0")}`;
};
const num = (v: string | undefined) => (v != null && v.trim() && !Number.isNaN(Number(v.replace(",", "."))) ? Number(v.replace(",", ".")) : null);
const short = (n: number) => String(Math.round(n * 100) / 100);
const shortDate = (key: string) => fromKey(key).toLocaleDateString(undefined, { day: "numeric", month: "short" });
const REST_CHOICES = [0, 30, 45, 60, 90, 120, 150, 180, 240];

/** "30-45 sec" holds for 30 seconds, "5 min" for 300. */
function targetSeconds(target: string): number | null {
  const m = target.match(/(\d+)\s*(?:-|to)?\s*\d*\s*(sec|min)/i);
  return m ? Number(m[1]) * (/min/i.test(m[2]) ? 60 : 1) : null;
}
/** How much one press of + or − moves the weight. */
const kgStep = (e: WorkoutExercise) => (e.info?.equipment.includes("barbell") ? 2.5 : e.info?.equipment.includes("kettlebell") ? 4 : 1);

const loggedOf = (w: LiveWorkout, i: number) => w.sets.filter((s) => s.exercise_idx === i);
const doneCount = (w: LiveWorkout, i: number) => loggedOf(w, i).length;
const firstOpenSet = (w: LiveWorkout, i: number, after = -1) => {
  const done = new Set(loggedOf(w, i).map((s) => s.set_idx));
  for (let n = after + 1; n < w.exercises[i].sets; n++) if (!done.has(n)) return n;
  return null;
};
/** The next exercise with a set still to do, looking forward from `i` and then from the top. */
const nextOpenExercise = (w: LiveWorkout, i: number) => {
  for (let k = 1; k <= w.exercises.length; k++) {
    const j = (i + k) % w.exercises.length;
    if (firstOpenSet(w, j) != null) return j;
  }
  return null;
};

/** What the rest is before: the next set of exercise `i`, else the next exercise with sets to do. */
const upNext = (w: LiveWorkout, i: number) => {
  if (i < w.exercises.length) {
    const n = firstOpenSet(w, i);
    if (n != null) return n === 0 ? w.exercises[i].name : `${w.exercises[i].name}, set ${n + 1}`;
  }
  const j = nextOpenExercise(w, Math.min(i, w.exercises.length - 1));
  return j == null ? "Finish the workout" : w.exercises[j].name;
};

/** What a set's boxes start at: this set if logged, the set before it today, today's aim, the same set last time, the target. */
function guessFor(w: LiveWorkout, i: number, set: number) {
  const e = w.exercises[i];
  const logged = loggedOf(w, i);
  const mine = logged.find((s) => s.set_idx === set);
  const before = [...logged].sort((a, b) => b.set_idx - a.set_idx).find((s) => s.set_idx < set && s.set_type !== "warmup");
  const aim = w.aims[i];
  const prev = w.previous[i]?.sets.filter((s) => s.set_type !== "warmup");
  const last: PastSet | undefined = prev?.[set] ?? prev?.at(-1);
  const targetReps = Number(e.target.match(/\d+/)?.[0] ?? NaN);
  const secs = targetSeconds(e.target);
  const kg = mine?.weight_kg ?? before?.weight_kg ?? aim?.weight_kg ?? last?.weight_kg ?? null;
  const reps = mine?.reps ?? before?.reps ?? aim?.reps ?? last?.reps ?? (Number.isFinite(targetReps) ? targetReps : null);
  const sec = mine?.seconds ?? (e.kind === "duration" ? (aim?.reps ?? secs) : secs);
  const km = mine?.distance_m ?? last?.distance_m ?? null;
  return { kg, reps, sec, km: km != null ? km / 1000 : null };
}

const TYPE_MARK: Record<SetType, string> = { normal: "", warmup: "W", drop: "D", failure: "F" };
const TYPE_NAME: Record<SetType, string> = { normal: "Normal set", warmup: "Warm-up", drop: "Drop set", failure: "To failure" };
/** Hevy numbers only the normal and failure sets; warm-ups and drops carry a letter. */
function setLabel(e: WorkoutExercise, set: number) {
  const type = e.types?.[set] ?? "normal";
  if (type === "warmup" || type === "drop") return TYPE_MARK[type];
  let n = 0;
  for (let k = 0; k <= set; k++) if (!["warmup", "drop"].includes(e.types?.[k] ?? "normal")) n++;
  return String(n);
}

export function PlayerScreen({ date, wid, onClose, openExercise }: Props) {
  const live = useLiveWorkout(date, wid);
  const w = live.workout;
  const [view, setView] = useState<"focus" | "list">("focus");
  const [focus, setFocus] = useState<number | null>(null);
  const [picker, setPicker] = useState<{ mode: "add" } | { mode: "swap"; exercise: number } | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  // The workout's clock is the backend's figure plus what has passed since it answered, so a
  // phone clock that is off cannot change the total.
  const startedAt = useMemo(() => (w?.status === "active" ? Date.now() - w.elapsed_seconds * 1000 : null), [w?.elapsed_seconds, w?.status]);
  const elapsed = useSince(startedAt, w?.status === "active");

  useEffect(() => {
    if (w?.status !== "active") return;
    activateKeepAwakeAsync(KEEP_AWAKE).catch(() => {});
    return () => {
      deactivateKeepAwake(KEEP_AWAKE).catch(() => {});
    };
  }, [w?.status]);

  // A swap, move or removal during a rest changes what comes next; keep the rest's label true.
  const resting = useRest() != null;
  useEffect(() => {
    if (resting && w && w.exercises.length && focus != null) relabelRest(upNext(w, focus));
  }, [resting, w, focus]);

  // Nothing to show once loaded: an empty extra is deleted when finished. Close rather than wait.
  useEffect(() => {
    if (!w && !live.loading && !live.error) onClose();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [w, live.loading, live.error]);

  // Opens on the first exercise with a set still to do.
  useEffect(() => {
    if (w && focus == null && w.exercises.length) setFocus(nextOpenExercise(w, -1) ?? 0);
  }, [w, focus]);

  if (!w) {
    return (
      <View style={s.screen}>
        <View style={s.top}>
          <IconButton name="chevron-down" label="Close" onPress={onClose} />
        </View>
        <Text style={s.dim}>{live.error ?? "Loading the workout."}</Text>
        {live.error && (
          <Tap style={s.ghost} onPress={live.reload}>
            <Text style={s.ghostText}>Try again</Text>
          </Tap>
        )}
      </View>
    );
  }

  const index = focus != null && focus < w.exercises.length ? focus : 0;
  const totalSets = w.exercises.reduce((n, e) => n + e.sets, 0);
  const shownElapsed = w.status === "active" ? elapsed : w.elapsed_seconds;
  // Moving, removing or swapping exercises shifts what an index points at, so typed numbers and
  // a running set timer (both kept by index) are dropped rather than landing on another exercise.
  const structural = () => {
    setDrafts({});
    setClock.set(null);
  };

  const pick = (e: LibraryExercise) => {
    if (!picker) return;
    if (picker.mode === "add") {
      live.change({ op: "add_exercise", exercise: { name: e.name, id: e.id, kind: e.kind } }, e);
      setFocus(w.exercises.length);
      setView("focus");
    } else {
      live.change({ op: "replace_exercise", exercise: picker.exercise, with: { name: e.name, id: e.id, kind: e.kind } }, e);
    }
    structural();
    setPicker(null);
  };

  const finish = () => {
    const go = () => {
      stopRest();
      setClock.set(null);
      live.act("finish");
    };
    const open = totalSets - w.sets.length;
    const short = w.progress && w.progress.done < w.progress.needed_for_full;
    if (!open) return go();
    Alert.alert(
      "Finish the workout?",
      `${open} ${open === 1 ? "set is" : "sets are"} not ticked.${short ? ` A full day needs ${w.progress!.needed_for_full} sets; you have ${w.progress!.done}.` : ""}`,
      [
        { text: "Keep going", style: "cancel" },
        { text: "Finish", onPress: go },
      ],
    );
  };
  const discard = () =>
    Alert.alert("Discard this workout?", "Its sets will be deleted.", [
      { text: "Keep it", style: "cancel" },
      {
        text: "Discard",
        style: "destructive",
        onPress: async () => {
          stopRest();
          setClock.set(null);
          if (!(await live.discard())) return;
          noteRunning({ ...w, status: "finished" });
          onClose();
        },
      },
    ]);

  if (w.status === "finished") {
    return <Summary w={w} elapsed={shownElapsed} onClose={onClose} onResume={() => live.act("start")} error={live.error} waiting={live.waiting} />;
  }

  return (
    <View style={s.screen}>
      <View style={s.top}>
        <IconButton name="chevron-down" label="Minimise the workout" onPress={onClose} />
        <View style={s.flex}>
          <Text style={s.topTitle} numberOfLines={1}>
            {w.title}
          </Text>
          <Text style={s.topLine} numberOfLines={1}>
            {w.status === "active" ? clock(shownElapsed) : "Not started"}
            {`  ·  ${w.sets.length} of ${totalSets} sets`}
            {w.progress ? (w.progress.done >= w.progress.needed_for_full ? "  ·  full day reached" : `  ·  ${w.progress.needed_for_full} for a full day`) : ""}
          </Text>
        </View>
        {w.status === "planned" ? (
          <Tap style={s.topButton} onPress={() => live.act("start")}>
            <Text style={s.topButtonText}>Start</Text>
          </Tap>
        ) : (
          <Tap style={s.topButton} onPress={finish}>
            <Text style={s.topButtonText}>Finish</Text>
          </Tap>
        )}
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.stripWrap} contentContainerStyle={s.strip}>
        <Tap style={[s.stripItem, view === "list" && s.stripOn]} onPress={() => setView(view === "list" ? "focus" : "list")} accessibilityLabel="All exercises">
          <Icon name="format-list-bulleted" size={18} color={view === "list" ? c.accentInk : c.text} />
        </Tap>
        {w.exercises.map((e, i) => {
          const done = doneCount(w, i) >= e.sets;
          const on = view === "focus" && i === index;
          return (
            <Tap key={`${i}-${e.name}`} style={[s.stripItem, on && s.stripOn]} onPress={() => { setFocus(i); setView("focus"); }} accessibilityState={{ selected: on }}>
              {done ? <Icon name="check" size={16} color={on ? c.accentInk : c.accent} /> : <Text style={[s.stripNum, on && s.stripTextOn]}>{i + 1}</Text>}
              <Text style={[s.stripText, on && s.stripTextOn]} numberOfLines={1}>
                {e.name}
              </Text>
            </Tap>
          );
        })}
        <Tap style={s.stripItem} onPress={() => setPicker({ mode: "add" })} accessibilityLabel="Add an exercise">
          <Icon name="plus" size={18} color={c.text} />
        </Tap>
      </ScrollView>

      <OutboxNote />
      {/* Offline with the workout on screen, the note above says all there is to say. */}
      {live.error && !live.waiting && (
        <Tap style={s.error} onPress={live.clearError}>
          <Text style={s.errorText}>{live.error}</Text>
        </Tap>
      )}

      {!w.exercises.length ? (
        <View style={s.empty}>
          <Text style={s.emptyTitle}>An empty workout</Text>
          <Text style={s.dim}>Add exercises as you go. Each one starts with three sets.</Text>
          <Tap style={s.primary} onPress={() => setPicker({ mode: "add" })}>
            <Icon name="plus" size={22} color={c.accentInk} />
            <Text style={s.primaryText}>Add an exercise</Text>
          </Tap>
          {!w.is_plan && (
            <Tap style={s.ghost} onPress={discard}>
              <Text style={s.ghostText}>Discard workout</Text>
            </Tap>
          )}
        </View>
      ) : view === "list" ? (
        <ListView
          w={w}
          change={(op) => { live.change(op); structural(); }}
          open={(i) => { setFocus(i); setView("focus"); }}
          onAdd={() => setPicker({ mode: "add" })}
          onDiscard={w.is_plan ? null : discard}
        />
      ) : (
        <Focus
          key={`${index}-${w.exercises[index].name}`}
          w={w}
          i={index}
          change={live.change}
          start={() => w.status === "planned" && live.act("start")}
          drafts={drafts}
          setDraft={(k, d) => setDrafts((all) => ({ ...all, [k]: { ...all[k], ...d } }))}
          goTo={setFocus}
          onSwap={() => setPicker({ mode: "swap", exercise: index })}
          onStructural={structural}
          openExercise={openExercise}
        />
      )}

      <ExercisePicker
        visible={picker != null}
        title={picker?.mode === "swap" ? `Swap ${w.exercises[picker.exercise]?.name ?? "exercise"}` : "Add an exercise"}
        place={w.place}
        initialMuscle={picker?.mode === "swap" ? (w.exercises[picker.exercise]?.info?.primary[0] ?? null) : null}
        onPick={pick}
        onClose={() => setPicker(null)}
      />
    </View>
  );
}

/**
 * Workout changes that are not with the backend yet, or that it would not take. Shown in the
 * workout and over every tab, and only once a try has failed: a change on its way is not news.
 */
export function OutboxNote() {
  const { entries, stuck, refused } = outbox.use();
  if (refused) {
    return (
      <Tap style={s.error} onPress={clearRefused} accessibilityRole="button" accessibilityHint="Dismisses this message">
        <Text style={s.errorText}>{refused}</Text>
      </Tap>
    );
  }
  if (!stuck || !entries.length) return null;
  return (
    <Tap style={s.waiting} onPress={() => flush()} accessibilityRole="button" accessibilityHint="Tries to send them now">
      <Icon name="cloud-upload-outline" size={20} color={c.dim} />
      <Text style={[s.dim, s.flex]}>{waitingText(entries.length)} Tap to try now.</Text>
    </Tap>
  );
}

/** A running workout, minimised over the tabs: its name and clock, and a tap back into it. */
export function WorkoutBar({ onOpen }: { onOpen: (date: string, wid: string) => void }) {
  const now = running.use();
  const since = useSince(now?.startedAt ?? null, now != null);
  if (!now) return null;
  return (
    <Tap style={s.bar} onPress={() => onOpen(now.date, now.wid)} accessibilityRole="button" accessibilityLabel={`${now.title}, ${clock(since)}. Back to the workout`}>
      <Icon name="dumbbell" size={22} color={c.accent} />
      <View style={s.flex}>
        <Text style={s.barTitle} numberOfLines={1}>
          {now.title}
        </Text>
        <Text style={s.barClock}>{clock(since)}</Text>
      </View>
      <Text style={s.barGo}>Back to it</Text>
      <Icon name="chevron-up" size={22} color={c.text} />
    </Tap>
  );
}

/** One exercise: what it is, how it went last time, and the set in hand. */
function Focus(props: {
  w: LiveWorkout;
  i: number;
  change: Change;
  start: () => void;
  drafts: Record<string, Draft>;
  setDraft: (key: string, d: Draft) => void;
  goTo: (i: number) => void;
  onSwap: () => void;
  onStructural: () => void;
  openExercise: (name: string, id: string | null) => void;
}) {
  const { w, i, change } = props;
  const e = w.exercises[i];
  const lib = useLibrary();
  const entry = e.id ? lib.byId.get(e.id) : undefined;
  const [howTo, setHowTo] = useState(false);
  const [menu, setMenu] = useState(false);
  const [typeFor, setTypeFor] = useState<number | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  const logged = loggedOf(w, i);
  const open = firstOpenSet(w, i);
  // The set in hand: one the person tapped, else the first still to do.
  const current = chosen != null && chosen < e.sets ? chosen : open;
  const rest = useRest();
  const prev = w.previous[i];
  const aim = w.aims[i];

  const remove = () =>
    Alert.alert(`Remove ${e.name}?`, logged.length ? "Its ticked sets will be deleted." : "", [
      { text: "Keep it", style: "cancel" },
      { text: "Remove", style: "destructive", onPress: () => { change({ op: "remove_exercise", exercise: i }); props.onStructural(); props.goTo(Math.max(0, i - 1)); } },
    ]);

  return (
    <ScrollView contentContainerStyle={s.focus} keyboardShouldPersistTaps="handled">
      {rest && <RestPanel />}

      <ExercisePhotos id={e.info?.id ?? null} images={e.info?.images ?? 0} height={rest ? 120 : 170} />

      <View style={s.nameRow}>
        <View style={s.flex}>
          <Text style={s.name}>{e.name}</Text>
          <Text style={s.dim}>
            {e.sets} {e.sets === 1 ? "set" : "sets"} of {e.target}
            {e.rest_seconds ? `, rest ${clock(e.rest_seconds)}` : ""}
          </Text>
        </View>
        <IconButton name="dots-horizontal" label={`Change ${e.name}`} onPress={() => setMenu(true)} />
      </View>
      {aim ? (
        <Text style={s.aim}>{aim.text}</Text>
      ) : prev ? (
        <Text style={s.dim}>
          Last time, {shortDate(prev.date)}: {prev.sets.filter((x) => x.set_type !== "warmup").map(describeSet).join(", ")}
        </Text>
      ) : null}

      {current != null ? (
        <SetCard {...props} set={current} onLogged={() => setChosen(null)} />
      ) : (
        <View style={s.allDone}>
          <Icon name="check-circle" size={28} color={c.accent} />
          <Text style={s.allDoneText}>All {e.sets} sets done</Text>
        </View>
      )}

      {e.info && <MuscleChips primary={e.info.primary} secondary={e.info.secondary} />}
      {!!e.note && <Text style={s.note}>{e.note}</Text>}
      {!!entry?.instructions.length && (
        <Tap onPress={() => setHowTo(!howTo)} style={s.howToHead} accessibilityState={{ expanded: howTo }}>
          <Icon name={howTo ? "chevron-up" : "information-outline"} size={18} color={c.dim} />
          <Text style={s.howToTitle}>{howTo ? "Hide how to" : "How to do it"}</Text>
        </Tap>
      )}
      {howTo &&
        entry?.instructions.map((line, n) => (
          <Text key={n} style={s.howToLine}>
            {n + 1}. {line}
          </Text>
        ))}

      <View style={s.table}>
        <View style={s.tableHead}>
          <Text style={[s.th, s.colSet]}>Set</Text>
          <Text style={[s.th, s.flex]}>Last time</Text>
          <Text style={[s.th, s.flex]}>Today</Text>
          <View style={s.colTick} />
        </View>
        {Array.from({ length: e.sets }, (_, n) => {
          const row = logged.find((x) => x.set_idx === n);
          const was = prev?.sets.filter((x) => x.set_type !== "warmup")[n];
          const type = e.types?.[n] ?? "normal";
          return (
            <Tap key={n} style={[s.tr, n === current && s.trOn]} onPress={() => setChosen(n)} accessibilityLabel={`Set ${n + 1}`}>
              <Tap style={[s.badge, type !== "normal" && s.badgeTyped, type === "failure" && s.badgeFail]} onPress={() => setTypeFor(n)} accessibilityLabel={`Set ${n + 1}: ${TYPE_NAME[type]}. Change`}>
                <Text style={[s.badgeText, type !== "normal" && s.badgeTypedText]}>{setLabel(e, n)}</Text>
              </Tap>
              <Text style={[s.td, s.flex, s.dimCell]}>{was ? describeSet(was) : "–"}</Text>
              <Text style={[s.td, s.flex, row && s.doneCell]}>{row ? describeSet(row) : "–"}</Text>
              <Tap
                style={[s.tick, row && s.tickOn]}
                hitSlop={6}
                onPress={() => (row ? change({ op: "set", exercise: i, set: n, done: false }) : setChosen(n))}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: !!row }}
                accessibilityLabel={row ? `Untick set ${n + 1}` : `Set ${n + 1}, not done`}
              >
                <Icon name="check-bold" size={18} color={row ? c.accentInk : c.dim} />
              </Tap>
            </Tap>
          );
        })}
        <Tap style={s.addSet} onPress={() => change({ op: "add_set", exercise: i })}>
          <Icon name="plus" size={18} color={c.text} />
          <Text style={s.addSetText}>Add a set</Text>
        </Tap>
      </View>

      <View style={s.navRow}>
        <Tap style={[s.navButton, i === 0 && s.faded]} disabled={i === 0} onPress={() => props.goTo(i - 1)}>
          <Icon name="chevron-left" size={22} color={c.text} />
          <Text style={s.navText}>Previous</Text>
        </Tap>
        <Tap style={[s.navButton, i === w.exercises.length - 1 && s.faded]} disabled={i === w.exercises.length - 1} onPress={() => props.goTo(i + 1)}>
          <Text style={s.navText}>Next</Text>
          <Icon name="chevron-right" size={22} color={c.text} />
        </Tap>
      </View>

      <Sheet visible={menu} onClose={() => setMenu(false)} title={e.name}>
        <SheetItem icon="swap-horizontal" text="Swap for another exercise" onPress={() => { setMenu(false); props.onSwap(); }} />
        <Text style={s.sheetLabel}>Rest after each set</Text>
        <View style={s.restChoices}>
          {REST_CHOICES.map((sec) => (
            <Tap key={sec} style={[s.restChoice, e.rest_seconds === sec && s.restChoiceOn]} onPress={() => change({ op: "rest", exercise: i, seconds: sec })} accessibilityState={{ selected: e.rest_seconds === sec }}>
              <Text style={[s.restChoiceText, e.rest_seconds === sec && s.restChoiceTextOn]}>{sec ? clock(sec) : "Off"}</Text>
            </Tap>
          ))}
        </View>
        {i > 0 && <SheetItem icon="arrow-up" text="Move up" onPress={() => { change({ op: "move_exercise", exercise: i, to: i - 1 }); props.onStructural(); props.goTo(i - 1); setMenu(false); }} />}
        {i < w.exercises.length - 1 && <SheetItem icon="arrow-down" text="Move down" onPress={() => { change({ op: "move_exercise", exercise: i, to: i + 1 }); props.onStructural(); props.goTo(i + 1); setMenu(false); }} />}
        <SheetItem icon="chart-line" text="History and how to" onPress={() => { setMenu(false); props.openExercise(e.name, e.id); }} />
        {w.exercises.length > 1 && <SheetItem icon="trash-can-outline" text="Remove from this workout" warn onPress={() => { setMenu(false); remove(); }} />}
      </Sheet>

      <Sheet visible={typeFor != null} onClose={() => setTypeFor(null)} title={typeFor != null ? `Set ${typeFor + 1}` : ""}>
        {(["normal", "warmup", "drop", "failure"] as SetType[]).map((t) => (
          <SheetItem
            key={t}
            icon={(e.types?.[typeFor ?? 0] ?? "normal") === t ? "radiobox-marked" : "radiobox-blank"}
            text={TYPE_NAME[t]}
            detail={t === "warmup" ? "Does not count toward a full day or your records" : undefined}
            onPress={() => { change({ op: "set_type", exercise: i, set: typeFor!, type: t }); setTypeFor(null); }}
          />
        ))}
        {e.sets > 1 && (
          <SheetItem icon="trash-can-outline" text="Remove this set" warn onPress={() => { change({ op: "remove_set", exercise: i, set: typeFor! }); props.onStructural(); setChosen(null); setTypeFor(null); }} />
        )}
      </Sheet>
    </ScrollView>
  );
}

/** The set in hand: the numbers to confirm, a timer for the set, and the tick. */
function SetCard(props: {
  w: LiveWorkout;
  i: number;
  set: number;
  change: Change;
  start: () => void;
  drafts: Record<string, Draft>;
  setDraft: (key: string, d: Draft) => void;
  goTo: (i: number) => void;
  onLogged: () => void;
}) {
  const { w, i, set, change } = props;
  const e = w.exercises[i];
  const key = `${i}|${set}`;
  const draft = props.drafts[key] ?? {};
  const guess = useMemo(() => guessFor(w, i, set), [w, i, set]);
  const kg = draft.kg ?? (guess.kg != null ? short(guess.kg) : "");
  const reps = draft.reps ?? (guess.reps != null ? String(guess.reps) : "");
  const sec = draft.sec ?? (guess.sec != null ? String(guess.sec) : "");
  const km = draft.km ?? (guess.km != null ? short(guess.km) : "");
  const minutes = draft.min ?? (sec ? short(num(sec)! / 60) : "");
  const typeMinutes = (v: string) => props.setDraft(key, { min: v, sec: num(v) != null ? String(Math.round(num(v)! * 60)) : "" });
  const isDone = w.sets.some((x) => x.exercise_idx === i && x.set_idx === set);
  // "5 min" is set in minutes; "30-45 sec" in seconds. Either is stored as seconds.
  const inMinutes = /min/i.test(e.target);

  const timer = setClock.use();
  const myKey = setKey(w, i, set);
  const timing = timer?.key === myKey;
  const running = useSince(timing ? timer!.startedAt : null, timing);
  const goal = e.kind === "duration" ? num(sec) : null;
  const left = goal != null ? goal - running : null;
  // A hold buzzes once when its time is up, and the clock carries on counting the extra.
  const buzzed = useRef(false);
  useEffect(() => {
    if (!timing) buzzed.current = false;
    else if (left != null && left <= 0 && !buzzed.current) {
      buzzed.current = true;
      Vibration.vibrate([0, 300, 150, 300]);
    }
  }, [timing, left]);

  const begin = () => {
    props.start();
    stopRest();
    setClock.set({ key: myKey, startedAt: Date.now() });
  };
  const log = () => {
    props.start();
    const took = timing ? Math.round(running) : null;
    const values =
      e.kind === "weight_reps"
        ? { weight_kg: num(kg), reps: num(reps) }
        : e.kind === "reps"
          ? { reps: num(reps) }
          : e.kind === "duration"
            ? { seconds: timing ? Math.round(running) : num(sec) }
            : { seconds: timing ? Math.round(running) : num(sec), distance_m: num(km) != null ? Math.round(num(km)! * 1000) : null };
    setClock.set(null);
    change({ op: "set", exercise: i, set, done: true, took_seconds: took, ...values });
    props.onLogged();
    // What comes next: the next set here, or the next exercise with sets to do.
    const after = { ...w, sets: [...w.sets, { exercise_idx: i, set_idx: set } as LiveWorkout["sets"][number]] };
    const nextEx = firstOpenSet(after, i) != null ? i : nextOpenExercise(after, i);
    if (nextEx == null) {
      startRest(Math.min(e.rest_seconds, 30), "Finish the workout");
      return;
    }
    startRest(e.rest_seconds, upNext(after, nextEx));
    if (nextEx !== i) props.goTo(nextEx);
  };
  const step = (field: "kg" | "reps" | "sec" | "km", by: number, min = 0) => {
    const now = num(field === "kg" ? kg : field === "reps" ? reps : field === "sec" ? sec : km) ?? 0;
    // A step replaces any minutes typed by hand, so the box shows the stepped value.
    props.setDraft(key, { [field]: short(Math.max(min, now + by)), ...(field === "sec" ? { min: undefined } : {}) });
  };

  return (
    <View style={s.setCard}>
      <View style={s.setHead}>
        <Text style={s.setTitle}>
          {(e.types?.[set] ?? "normal") === "normal" ? `Set ${set + 1} of ${e.sets}` : `${TYPE_NAME[e.types![set]]}, set ${set + 1}`}
        </Text>
        {isDone && <Text style={s.editing}>Editing a ticked set</Text>}
      </View>

      {timing && (
        <View style={s.timerBox}>
          <Text style={[s.timer, left != null && left < 0 && s.timerOver]}>{left != null ? (left >= 0 ? clock(left) : `+${clock(-left)}`) : clock(running)}</Text>
          <Text style={s.dim}>{left != null ? (left >= 0 ? (inMinutes ? "Time left" : "Hold") : "Time's up. Tap done when you stop") : "Set in progress. Adjust the numbers if you need to"}</Text>
        </View>
      )}
      {!(timing && e.kind === "duration") && (
        <View style={s.steppers}>
          {e.kind === "weight_reps" && <Stepper label="kg" value={kg} onText={(v) => props.setDraft(key, { kg: v })} onStep={(d) => step("kg", d * kgStep(e))} decimal />}
          {(e.kind === "weight_reps" || e.kind === "reps") && <Stepper label="reps" value={reps} onText={(v) => props.setDraft(key, { reps: v })} onStep={(d) => step("reps", d)} />}
          {e.kind === "duration" &&
            (inMinutes ? (
              <Stepper label="minutes" value={minutes} onText={typeMinutes} onStep={(d) => step("sec", d * 60)} decimal />
            ) : (
              <Stepper label="seconds" value={sec} onText={(v) => props.setDraft(key, { sec: v })} onStep={(d) => step("sec", d * 5)} />
            ))}
          {e.kind === "cardio" && (
            <>
              {!timing && <Stepper label="minutes" value={minutes} onText={typeMinutes} onStep={(d) => step("sec", d * 60)} decimal />}
              <Stepper label="km" value={km} onText={(v) => props.setDraft(key, { km: v })} onStep={(d) => step("km", d * 0.5)} decimal />
            </>
          )}
        </View>
      )}

      {timing ? (
        <Tap style={s.primary} onPress={log} accessibilityRole="button">
          <Icon name="check-bold" size={24} color={c.accentInk} />
          <Text style={s.primaryText}>Done</Text>
        </Tap>
      ) : (
        <View style={s.setButtons}>
          <Tap style={[s.primary, s.flex]} onPress={begin} accessibilityRole="button">
            <Icon name={e.kind === "duration" ? "timer-outline" : "play"} size={24} color={c.accentInk} />
            <Text style={s.primaryText}>{e.kind === "duration" ? (inMinutes ? "Start the timer" : "Start the hold") : e.kind === "cardio" ? "Start" : "Start set"}</Text>
          </Tap>
          <Tap style={s.tickBig} onPress={log} accessibilityRole="button" accessibilityLabel={isDone ? "Save the change" : "Tick it without timing"}>
            <Icon name="check-bold" size={26} color={c.text} />
          </Tap>
        </View>
      )}
      {timing && (
        <Tap onPress={() => setClock.set(null)} style={s.cancelTimer}>
          <Text style={s.dim}>Cancel the timer</Text>
        </Tap>
      )}
    </View>
  );
}

/** A number with big minus and plus buttons either side; tap the number to type it. */
function Stepper(props: { label: string; value: string; onText: (v: string) => void; onStep: (direction: 1 | -1) => void; decimal?: boolean }) {
  return (
    <View style={s.stepper}>
      <Tap style={s.stepButton} onPress={() => props.onStep(-1)} hitSlop={4} accessibilityLabel={`Less ${props.label}`}>
        <Icon name="minus" size={26} color={c.text} />
      </Tap>
      <View style={s.stepValue}>
        <TextInput
          style={s.stepInput}
          value={props.value}
          onChangeText={props.onText}
          keyboardType={props.decimal ? "decimal-pad" : "number-pad"}
          selectTextOnFocus
          placeholder="0"
          placeholderTextColor={c.dim}
          accessibilityLabel={props.label}
        />
        <Text style={s.stepLabel}>{props.label}</Text>
      </View>
      <Tap style={s.stepButton} onPress={() => props.onStep(1)} hitSlop={4} accessibilityLabel={`More ${props.label}`}>
        <Icon name="plus" size={26} color={c.text} />
      </Tap>
    </View>
  );
}

/** The rest between sets, big, with what comes next. */
function RestPanel() {
  const rest = useRest();
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 250);
    return () => clearInterval(id);
  }, []);
  if (!rest) return null;
  const left = Math.max(0, (rest.endsAt - Date.now()) / 1000);
  return (
    <View style={s.restPanel} accessibilityLiveRegion="polite">
      <View style={s.restTrack}>
        <View style={[s.restFill, { width: `${Math.min(100, (left / rest.total) * 100)}%` }]} />
      </View>
      <View style={s.restRow}>
        <View style={s.flex}>
          <Text style={s.restClock}>{clock(left)}</Text>
          <Text style={s.restNext} numberOfLines={1}>
            Rest. Up next: {rest.label}
          </Text>
        </View>
      </View>
      <View style={s.restButtons}>
        <Tap style={s.restButton} onPress={() => adjustRest(-15)} accessibilityLabel="15 seconds less">
          <Text style={s.restButtonText}>−15</Text>
        </Tap>
        <Tap style={s.restButton} onPress={() => adjustRest(15)} accessibilityLabel="15 seconds more">
          <Text style={s.restButtonText}>+15</Text>
        </Tap>
        <Tap style={[s.restButton, s.restSkip]} onPress={stopRest}>
          <Text style={[s.restButtonText, s.restSkipText]}>Skip rest</Text>
        </Tap>
      </View>
    </View>
  );
}

/** Every exercise at once: how far each has got, and moving, swapping or removing them. */
function ListView({ w, change, open, onAdd, onDiscard }: { w: LiveWorkout; change: (op: Parameters<Change>[0]) => void; open: (i: number) => void; onAdd: () => void; onDiscard: (() => void) | null }) {
  return (
    <ScrollView contentContainerStyle={s.focus}>
      {w.exercises.map((e, i) => {
        const done = doneCount(w, i);
        const logged = loggedOf(w, i).sort((a, b) => a.set_idx - b.set_idx);
        return (
          <View key={`${i}-${e.name}`} style={s.listCard}>
            <Tap style={s.listHead} onPress={() => open(i)} accessibilityRole="button">
              {done >= e.sets ? <Icon name="check-circle" size={22} color={c.accent} /> : <Text style={s.listNum}>{i + 1}</Text>}
              <View style={s.flex}>
                <Text style={s.listName} numberOfLines={1}>
                  {e.name}
                </Text>
                <Text style={s.dim} numberOfLines={1}>
                  {done} of {e.sets} sets{logged.length ? `: ${logged.map(describeSet).join(", ")}` : ""}
                </Text>
              </View>
            </Tap>
            <IconButton name="arrow-up" label={`Move ${e.name} up`} disabled={i === 0} onPress={() => change({ op: "move_exercise", exercise: i, to: i - 1 })} />
            <IconButton name="arrow-down" label={`Move ${e.name} down`} disabled={i === w.exercises.length - 1} onPress={() => change({ op: "move_exercise", exercise: i, to: i + 1 })} />
            <IconButton
              name="trash-can-outline"
              label={`Remove ${e.name}`}
              disabled={w.exercises.length === 1}
              onPress={() =>
                Alert.alert(`Remove ${e.name}?`, done ? "Its ticked sets will be deleted." : "", [
                  { text: "Keep it", style: "cancel" },
                  { text: "Remove", style: "destructive", onPress: () => change({ op: "remove_exercise", exercise: i }) },
                ])
              }
            />
          </View>
        );
      })}
      <Tap style={s.primary} onPress={onAdd}>
        <Icon name="plus" size={22} color={c.accentInk} />
        <Text style={s.primaryText}>Add an exercise</Text>
      </Tap>
      {onDiscard && (
        <Tap style={s.ghost} onPress={onDiscard}>
          <Text style={s.ghostText}>Discard workout</Text>
        </Tap>
      )}
    </ScrollView>
  );
}

/** After finishing: what was done, any records, the muscles worked, and saving it as a routine. */
function Summary({ w, elapsed, onClose, onResume, error, waiting }: { w: LiveWorkout; elapsed: number; onClose: () => void; onResume: () => void; error: string | null; waiting: number }) {
  const historyId = w.is_plan ? `app:${w.date}` : `extra:${w.id}`;
  // Records are worked out by the backend, so they are read once it has every set.
  const records = useLoad(async () => (waiting ? null : api.workout(historyId)), `${historyId}:${w.sets.length}:${waiting > 0}`);
  const volume = w.sets.filter((x) => x.set_type !== "warmup").reduce((kg, x) => kg + (x.weight_kg ?? 0) * (x.reps ?? 0), 0);
  const muscles: Partial<Record<Muscle, number>> = {};
  for (const set of w.sets) {
    const info = w.exercises[set.exercise_idx]?.info;
    if (!info || set.set_type === "warmup") continue;
    for (const m of info.primary) muscles[m] = (muscles[m] ?? 0) + 1;
    for (const m of info.secondary) muscles[m] = (muscles[m] ?? 0) + 0.5;
  }
  const save = useAction();
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState(w.routine_title ? `${w.routine_title} (mine)` : w.title === "Workout" ? "" : w.title);
  const [saved, setSaved] = useState<string | null>(null);
  const saveRoutine = (body: { mode: "update" } | { mode: "new"; title: string }) =>
    save.run(async () => {
      await settled();
      await api.saveRoutine(w.date, w.id, body);
      routinesChanged();
      setSaved(body.mode === "update" ? `${w.routine_title} now matches this workout.` : `Saved as ${body.title}. It is in your routines on the Train tab.`);
      setNaming(false);
    });

  return (
    <ScrollView contentContainerStyle={[s.focus, s.summary]}>
      <View style={s.top}>
        <IconButton name="close" label="Close" onPress={onClose} />
      </View>
      <Text style={s.doneTitle}>Workout done</Text>
      <Text style={s.dim}>{w.title}</Text>
      <View style={s.stats}>
        <Stat value={clock(elapsed)} label="time" />
        <Stat value={String(w.sets.length)} label={w.sets.length === 1 ? "set" : "sets"} />
        {volume > 0 && <Stat value={`${Math.round(volume).toLocaleString()} kg`} label="lifted" />}
      </View>
      {w.progress && (
        <Text style={w.progress.done >= w.progress.needed_for_full ? s.aim : s.note}>
          {w.progress.done >= w.progress.needed_for_full
            ? `${w.progress.done} sets: enough for a full day.`
            : `${w.progress.done} of the ${w.progress.needed_for_full} sets a full day needs.`}
        </Text>
      )}
      {records.data && records.data.sets > 0 && <ShareWorkoutButton workout={records.data} elapsedMinutes={elapsed > 0 ? Math.round(elapsed / 60) : null} />}
      {!!records.data?.records.length && (
        <View style={s.card}>
          {records.data.records.map((r) => (
            <View key={r.exercise} style={s.record}>
              <Icon name="trophy" size={22} color={c.accent} />
              <View style={s.flex}>
                <Text style={s.recordTitle}>
                  {r.exercise}: {describeSet(r.set)}
                </Text>
                <Text style={s.dim}>Your best ever. It was {describeSet(r.previous)}.</Text>
              </View>
            </View>
          ))}
        </View>
      )}
      {Object.keys(muscles).length > 0 && (
        <View style={s.card}>
          <Text style={s.cardTitle}>Muscles worked</Text>
          <BodyMap levels={levelsFrom(muscles)} />
        </View>
      )}
      <View style={s.card}>
        <Text style={s.cardTitle}>Keep it for next time</Text>
        {saved ? (
          <Text style={s.aim}>{saved}</Text>
        ) : naming ? (
          <>
            <TextInput style={s.nameInput} value={name} onChangeText={setName} placeholder="Name the routine"
              placeholderTextColor={c.dim}
              maxLength={60}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={() => name.trim() && !save.busy && saveRoutine({ mode: "new", title: name.trim() })}
            />
            <Tap style={[s.primary, (!name.trim() || save.busy) && s.faded]} disabled={!name.trim() || save.busy} onPress={() => saveRoutine({ mode: "new", title: name.trim() })}>
              <Text style={s.primaryText}>{save.busy ? "Saving" : "Save routine"}</Text>
            </Tap>
          </>
        ) : (
          <>
            {w.routine_key && w.changed_from_routine && (
              <Tap style={s.primary} onPress={() => saveRoutine({ mode: "update" })} disabled={save.busy}>
                <Icon name="content-save-outline" size={22} color={c.accentInk} />
                <Text style={s.primaryText}>Update {w.routine_title}</Text>
              </Tap>
            )}
            {w.routine_key && w.changed_from_routine && <Text style={s.dim}>Your changes today become the routine from now on.</Text>}
            <Tap style={s.ghost} onPress={() => setNaming(true)}>
              <Text style={s.ghostText}>Save as a new routine</Text>
            </Tap>
          </>
        )}
        {save.error && <Text style={s.errorText}>{save.error}</Text>}
      </View>
      <OutboxNote />
      {error && !waiting && <Text style={s.errorText}>{error}</Text>}
      <Tap style={s.primary} onPress={onClose}>
        <Text style={s.primaryText}>Done</Text>
      </Tap>
      {!w.locked && (
        <Tap style={s.ghost} onPress={onResume}>
          <Text style={s.ghostText}>Resume to add or fix sets</Text>
        </Tap>
      )}
    </ScrollView>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <View>
      <Text style={s.statValue}>{value}</Text>
      <Text style={s.dim}>{label}</Text>
    </View>
  );
}

/** A panel that rises from the bottom with a list of actions. */
function Sheet({ visible, onClose, title, children }: { visible: boolean; onClose: () => void; title: string; children: ReactNode }) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <Tap style={s.scrim} onPress={onClose} accessibilityLabel="Close">
        <View />
      </Tap>
      <View style={s.sheet}>
        <Text style={s.sheetTitle} numberOfLines={1}>
          {title}
        </Text>
        {children}
      </View>
    </Modal>
  );
}

function SheetItem({ icon, text, detail, onPress, warn }: { icon: Parameters<typeof Icon>[0]["name"]; text: string; detail?: string; onPress: () => void; warn?: boolean }) {
  return (
    <Tap style={s.sheetItem} onPress={onPress} accessibilityRole="button">
      <Icon name={icon} size={22} color={warn ? c.warn : c.text} />
      <View style={s.flex}>
        <Text style={[s.sheetText, warn && s.warnText]}>{text}</Text>
        {detail && <Text style={s.dim}>{detail}</Text>}
      </View>
    </Tap>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: c.bg },
  bar: { flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: c.card, borderTopColor: c.accent, borderTopWidth: 2, paddingHorizontal: 16, minHeight: 60 },
  barTitle: { color: c.text, fontSize: 15, fontFamily: f.bold },
  barClock: { color: c.accent, fontSize: 14, fontFamily: f.semi, fontVariant: ["tabular-nums"] },
  barGo: { color: c.text, fontSize: 14, fontFamily: f.semi },
  flex: { flex: 1 },
  faded: { opacity: 0.4 },
  dim: { color: c.dim, fontSize: 14, lineHeight: 20, fontFamily: f.regular },
  top: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 8, paddingTop: 4, paddingBottom: 6 },
  topTitle: { color: c.text, fontSize: 18, fontFamily: f.bold },
  topLine: { color: c.accent, fontSize: 14, fontFamily: f.semi, fontVariant: ["tabular-nums"] },
  topButton: { backgroundColor: c.accent, borderRadius: 12, paddingHorizontal: 16, minHeight: 44, justifyContent: "center", marginRight: 8 },
  topButtonText: { color: c.accentInk, fontSize: 16, fontFamily: f.bold },
  stripWrap: { flexGrow: 0, flexShrink: 0 },
  strip: { gap: 8, paddingHorizontal: 16, paddingBottom: 10 },
  stripItem: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: c.card, borderRadius: 999, paddingHorizontal: 12, minHeight: 40, maxWidth: 200 },
  stripOn: { backgroundColor: c.accent },
  stripNum: { color: c.dim, fontSize: 14, fontFamily: f.bold },
  stripText: { color: c.text, fontSize: 14, fontFamily: f.semi, flexShrink: 1 },
  stripTextOn: { color: c.accentInk },
  waiting: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: c.card, marginHorizontal: 16, borderRadius: 12, padding: 12, marginBottom: 8 },
  error: { backgroundColor: c.warnBg, marginHorizontal: 16, borderRadius: 12, padding: 12, marginBottom: 8 },
  errorText: { color: c.warn, fontSize: 14, fontFamily: f.semi },
  empty: { padding: 24, gap: 14 },
  emptyTitle: { color: c.text, fontSize: 30, fontFamily: f.display },
  focus: { paddingHorizontal: 16, paddingBottom: 48, gap: 12 },
  nameRow: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  name: { color: c.text, fontSize: 32, lineHeight: 34, fontFamily: f.display, letterSpacing: 0.3 },
  note: { color: c.text, fontSize: 15, lineHeight: 21, fontFamily: f.regular },
  aim: { color: c.accent, fontSize: 15, lineHeight: 21, fontFamily: f.semi },
  howToHead: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 32 },
  howToTitle: { color: c.dim, fontSize: 14, fontFamily: f.semi },
  howToLine: { color: c.text, fontSize: 14, lineHeight: 21, fontFamily: f.regular },
  setCard: { backgroundColor: c.card, borderRadius: 22, padding: 16, gap: 14 },
  setHead: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between" },
  setTitle: { color: c.text, fontSize: 22, fontFamily: f.display, letterSpacing: 0.3 },
  editing: { color: c.dim, fontSize: 13, fontFamily: f.semi },
  steppers: { gap: 10 },
  stepper: { flexDirection: "row", alignItems: "center", gap: 10 },
  stepButton: { width: 64, height: 64, borderRadius: 18, backgroundColor: c.bg, alignItems: "center", justifyContent: "center" },
  stepValue: { flex: 1, alignItems: "center" },
  stepInput: { color: c.text, fontSize: 44, lineHeight: 50, fontFamily: f.display, textAlign: "center", minWidth: 120, paddingVertical: 0, fontVariant: ["tabular-nums"] },
  stepLabel: { color: c.dim, fontSize: 13, fontFamily: f.semi, marginTop: -4 },
  timerBox: { alignItems: "center", paddingVertical: 6 },
  timer: { color: c.accent, fontSize: 84, lineHeight: 88, fontFamily: f.display, fontVariant: ["tabular-nums"] },
  timerOver: { color: c.text },
  setButtons: { flexDirection: "row", gap: 10 },
  primary: { flexDirection: "row", gap: 8, backgroundColor: c.accent, borderRadius: 18, minHeight: 64, alignItems: "center", justifyContent: "center", paddingHorizontal: 16 },
  primaryText: { color: c.accentInk, fontSize: 19, fontFamily: f.bold },
  tickBig: { width: 64, height: 64, borderRadius: 18, borderColor: c.line, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  cancelTimer: { alignSelf: "center", minHeight: 32, justifyContent: "center" },
  ghost: { borderColor: c.line, borderWidth: 1, borderRadius: 14, minHeight: 52, paddingHorizontal: 16, alignItems: "center", justifyContent: "center" },
  ghostText: { color: c.text, fontSize: 16, fontFamily: f.semi },
  allDone: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: c.card, borderRadius: 18, padding: 16 },
  allDoneText: { color: c.text, fontSize: 18, fontFamily: f.semi },
  table: { gap: 2 },
  tableHead: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 4 },
  th: { color: c.dim, fontSize: 12, fontFamily: f.semi },
  colSet: { width: 36, textAlign: "center" },
  colTick: { width: 40 },
  tr: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48, borderRadius: 12, paddingRight: 4 },
  trOn: { backgroundColor: c.card },
  badge: { width: 36, height: 32, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  badgeTyped: { backgroundColor: c.accentFaint },
  badgeFail: { backgroundColor: c.warnBg },
  badgeText: { color: c.text, fontSize: 16, fontFamily: f.bold },
  badgeTypedText: { color: c.accent },
  td: { color: c.text, fontSize: 15, fontFamily: f.semi, fontVariant: ["tabular-nums"] },
  dimCell: { color: c.dim },
  doneCell: { color: c.accent },
  tick: { width: 40, height: 40, borderRadius: 12, borderColor: c.line, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  tickOn: { backgroundColor: c.accent, borderColor: c.accent },
  addSet: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, minHeight: 44, borderRadius: 12, backgroundColor: c.card, marginTop: 6 },
  addSetText: { color: c.text, fontSize: 15, fontFamily: f.semi },
  navRow: { flexDirection: "row", gap: 10 },
  navButton: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, minHeight: 52, borderRadius: 14, borderColor: c.line, borderWidth: 1 },
  navText: { color: c.text, fontSize: 16, fontFamily: f.semi },
  restPanel: { backgroundColor: c.accent, borderRadius: 22, overflow: "hidden", paddingHorizontal: 16, paddingBottom: 14 },
  restTrack: { height: 6, backgroundColor: c.accentMid, marginHorizontal: -16 },
  restFill: { height: 6, backgroundColor: c.accentInk },
  restRow: { flexDirection: "row", alignItems: "center", paddingTop: 10 },
  restClock: { color: c.accentInk, fontSize: 72, lineHeight: 76, fontFamily: f.display, fontVariant: ["tabular-nums"] },
  restNext: { color: c.accentInk, fontSize: 15, fontFamily: f.semi },
  restButtons: { flexDirection: "row", gap: 8, marginTop: 12 },
  restButton: { flex: 1, height: 52, borderRadius: 14, borderColor: c.accentInk, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
  restButtonText: { color: c.accentInk, fontSize: 16, fontFamily: f.bold },
  restSkip: { flex: 1.4, backgroundColor: c.accentInk },
  restSkipText: { color: c.accent },
  listCard: { flexDirection: "row", alignItems: "center", backgroundColor: c.card, borderRadius: 18, paddingVertical: 8, paddingLeft: 14, paddingRight: 4, gap: 0 },
  listHead: { flex: 1, flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48 },
  listNum: { color: c.dim, fontSize: 18, fontFamily: f.display, width: 22, textAlign: "center" },
  listName: { color: c.text, fontSize: 18, fontFamily: f.bold },
  summary: { paddingTop: 4 },
  doneTitle: { color: c.accent, fontSize: 44, lineHeight: 46, fontFamily: f.display },
  stats: { flexDirection: "row", gap: 28 },
  statValue: { color: c.text, fontSize: 32, lineHeight: 34, fontFamily: f.display, fontVariant: ["tabular-nums"] },
  card: { backgroundColor: c.card, borderRadius: 22, padding: 16, gap: 12 },
  cardTitle: { color: c.dim, fontSize: 14, fontFamily: f.semi },
  record: { flexDirection: "row", alignItems: "center", gap: 12 },
  recordTitle: { color: c.text, fontSize: 16, fontFamily: f.semi },
  nameInput: { backgroundColor: c.bg, borderColor: c.line, borderWidth: 1, borderRadius: 14, color: c.text, fontSize: 17, paddingHorizontal: 14, minHeight: 52, fontFamily: f.regular },
  scrim: { flex: 1, backgroundColor: c.scrim },
  sheet: { backgroundColor: c.card, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 16, paddingBottom: 40, gap: 4 },
  sheetTitle: { color: c.text, fontSize: 22, fontFamily: f.display, marginBottom: 6 },
  sheetLabel: { color: c.dim, fontSize: 13, fontFamily: f.semi, marginTop: 8 },
  sheetItem: { flexDirection: "row", alignItems: "center", gap: 14, minHeight: 52 },
  sheetText: { color: c.text, fontSize: 16, fontFamily: f.semi },
  warnText: { color: c.warn },
  restChoices: { flexDirection: "row", flexWrap: "wrap", gap: 8, paddingVertical: 6 },
  restChoice: { borderColor: c.line, borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, minHeight: 36, justifyContent: "center" },
  restChoiceOn: { backgroundColor: c.accent, borderColor: c.accent },
  restChoiceText: { color: c.text, fontSize: 14, fontFamily: f.semi, fontVariant: ["tabular-nums"] },
  restChoiceTextOn: { color: c.accentInk },
});
