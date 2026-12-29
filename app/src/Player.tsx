// The workout, full screen, one exercise at a time: its pictures and muscles, last time and today's
// aim, then one set at a time with big steppers for the numbers, a timer for the set, and the
// rest countdown before the next. A list view shows every exercise to jump to, reorder, swap or
// remove; anything can be changed while the workout runs.
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Alert, Animated, Modal, ScrollView, StyleSheet, Text, TextInput, Vibration, View } from "react-native";
import { api, type LibraryExercise, type LiveWorkout, type Muscle, type PastSet, type SetType, type WorkoutExercise } from "./api";
import { describeSet } from "./chart";
import { fromKey } from "./dates";
import { BodyMap, ExercisePicture, HowTo, levelsFrom, MuscleChips } from "./ExerciseBits";
import { useLibrary } from "./exerciseLibrary";
import { ExercisePicker } from "./ExercisePicker";
import { clock, useSecondsSince } from "./clock";
import { noteRunning, running, setKey, useLiveWorkout } from "./liveWorkout";
import { newId, waitingText } from "./outbox";
import { clearRefused, flush, outbox, settled } from "./workoutSync";
import { endSet, relabelRest, startRest, startSet, stopTimer, useRest, useTimer } from "./rest";
import { c, f } from "./theme";
import { routinesChanged } from "./TrainTab";
import { Icon, IconButton, Tap } from "./ui";
import { useAction } from "./useAction";
import { useLoad } from "./useLoad";
import { ease, ms, tick, useReducedMotion } from "./motion";
import { RestBar } from "./Workout";
import { ShareWorkoutButton } from "./WorkoutShare";
import { distanceText, distanceUnit, loadStep, readDistance, readWeight, volume as volumeWords, weightText, weightUnit } from "./units";
import { say } from "./text";

type Props = { date: string; wid: string; onClose: () => void; openExercise: (name: string, id: string | null) => void };
/** What is typed into a set, in the person's units (`kg` may be pounds, `km` miles). `min` keeps minutes as typed ("25." on the way to "25.5"); `sec` is what is saved. */
type Draft = { kg?: string; reps?: string; sec?: string; km?: string; min?: string };
type Change = ReturnType<typeof useLiveWorkout>["change"];

const KEEP_AWAKE = "workout";
const num = (v: string | undefined) => (v != null && v.trim() && !Number.isNaN(Number(v.replace(",", "."))) ? Number(v.replace(",", ".")) : null);
const short = (n: number) => String(Math.round(n * 100) / 100);
const shortDate = (key: string) => fromKey(key).toLocaleDateString(undefined, { day: "numeric", month: "short" });
const REST_CHOICES = [0, 30, 45, 60, 90, 120, 150, 180, 240];

/** "30-45 sec" holds for 30 seconds, "5 min" for 300. */
function targetSeconds(target: string): number | null {
  const m = target.match(/(\d+)\s*(?:-|to)?\s*\d*\s*(sec|min)/i);
  return m ? Number(m[1]) * (/min/i.test(m[2]) ? 60 : 1) : null;
}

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
    if (n != null) return n === 0 ? w.exercises[i].name : say.player.set({ name: w.exercises[i].name, n: n + 1 });
  }
  const j = nextOpenExercise(w, Math.min(i, w.exercises.length - 1));
  return j == null ? say.player.finishTheWorkout : w.exercises[j].name;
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
  return { kg, reps, sec, metres: km };
}

const TYPE_MARK: Record<SetType, string> = { normal: "", warmup: "W", drop: "D", failure: "F" };
const TYPE_NAME: Record<SetType, string> = { normal: say.player.normalSet, warmup: say.player.warmUp, drop: say.player.dropSet, failure: say.player.toFailure };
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
    if (live.status === "gone") onClose();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live.status]);

  // Opens on the first exercise with a set still to do.
  useEffect(() => {
    if (w && focus == null && w.exercises.length) setFocus(nextOpenExercise(w, -1) ?? 0);
  }, [w, focus]);

  if (!w) {
    return (
      <View style={s.screen}>
        <View style={s.top}>
          <IconButton name="chevron-down" label={say.common.close} onPress={onClose} />
        </View>
        <Text style={s.dim}>{live.error ?? say.player.loadingTheWorkout}</Text>
        {live.error && (
          <Tap style={s.ghost} onPress={live.reload}>
            <Text style={s.ghostText}>{say.common.tryAgain}</Text>
          </Tap>
        )}
      </View>
    );
  }

  const index = focus != null && focus < w.exercises.length ? focus : 0;
  const totalSets = w.exercises.reduce((n, e) => n + e.sets, 0);
  // Moving, removing or swapping exercises shifts what an index points at, so typed numbers and
  // a running set timer (both kept by index) are dropped rather than landing on another exercise.
  const structural = () => {
    setDrafts({});
    endSet();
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
      stopTimer();
      live.act("finish");
    };
    const open = totalSets - w.sets.length;
    // Only the day's plan counts toward a full day; an extra workout has no count.
    const short = w.progress && w.progress.done < w.progress.needed_for_full ? w.progress : null;
    if (!open) return go();
    Alert.alert(
      say.player.finishTheWorkout2,
      say.player.notTicked({ open, fullDay: short ? { needs: short.needed_for_full, done: short.done } : null }),
      [
        { text: say.player.keepGoing, style: "cancel" },
        { text: say.player.finish, onPress: go },
      ],
    );
  };
  const discard = () =>
    Alert.alert(say.player.discardThisWorkout, say.player.itsSetsWillBeDeleted, [
      { text: say.common.keepIt, style: "cancel" },
      {
        text: say.player.discard,
        style: "destructive",
        onPress: async () => {
          const problem = await live.discard();
          if (problem) return Alert.alert(say.player.notDiscarded, problem);
          stopTimer();
          noteRunning({ ...w, status: "finished" });
          onClose();
        },
      },
    ]);

  if (w.status === "finished") {
    return <Summary w={w} elapsed={w.elapsed_seconds} onClose={onClose} onResume={() => live.act("start")} error={live.error} waiting={live.waiting} />;
  }

  return (
    <View style={s.screen}>
      <View style={s.top}>
        <IconButton name="chevron-down" label={say.player.minimiseTheWorkout} onPress={onClose} />
        <View style={s.flex}>
          <Text style={s.topTitle} numberOfLines={1}>
            {w.title}
          </Text>
          <Text style={s.topLine} numberOfLines={1}>
            {w.status === "active" ? <Elapsed since={startedAt} /> : say.player.notStarted}
            {say.player.ofSets({ sets: w.sets.length, totalSets })}
            {w.progress ? (w.progress.done >= w.progress.needed_for_full ? say.player.fullDayReached : say.player.forAFullDay(w.progress.needed_for_full)) : ""}
          </Text>
        </View>
        {w.status === "planned" ? (
          <Tap style={s.topButton} onPress={() => live.act("start")}>
            <Text style={s.topButtonText}>{say.common.start}</Text>
          </Tap>
        ) : (
          <Tap style={s.topButton} onPress={finish}>
            <Text style={s.topButtonText}>{say.player.finish}</Text>
          </Tap>
        )}
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.stripWrap} contentContainerStyle={s.strip}>
        <Tap style={[s.stripItem, view === "list" && s.stripOn]} onPress={() => setView(view === "list" ? "focus" : "list")} accessibilityLabel={say.player.allExercises}>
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
        <Tap style={s.stripItem} onPress={() => setPicker({ mode: "add" })} accessibilityLabel={say.player.addAnExercise}>
          <Icon name="plus" size={18} color={c.text} />
        </Tap>
      </ScrollView>

      {!w.exercises.length ? (
        <View style={s.empty}>
          <Text style={s.emptyTitle}>{say.player.anEmptyWorkout}</Text>
          <Text style={s.dim}>{say.player.addExercisesAsYouGo}</Text>
          <Tap style={s.primary} onPress={() => setPicker({ mode: "add" })}>
            <Icon name="plus" size={22} color={c.accentInk} />
            <Text style={s.primaryText}>{say.player.addAnExercise}</Text>
          </Tap>
          {!w.is_plan && (
            <Tap style={s.ghost} onPress={discard}>
              <Text style={s.ghostText}>{say.player.discardWorkout}</Text>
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

      {/* Everything that comes and goes by itself is down here, so it never moves the set buttons. */}
      <OutboxNote />
      {/* Offline with the workout on screen, the note above says all there is to say. */}
      {live.error && !live.waiting && (
        <Tap flat style={s.error} onPress={live.clearError}>
          <Text style={s.errorText}>{live.error}</Text>
        </Tap>
      )}
      <RestBar />

      <ExercisePicker
        visible={picker != null}
        title={picker?.mode === "swap" ? say.player.swap(w.exercises[picker.exercise]?.name) : say.player.addAnExercise}
        place={w.place}
        initialMuscle={picker?.mode === "swap" ? (w.exercises[picker.exercise]?.info?.primary[0] ?? null) : null}
        onPick={pick}
        onClose={() => setPicker(null)}
      />
    </View>
  );
}

/** A running clock. On its own so that only its text is drawn again each second, not the workout around it. */
function Elapsed({ since }: { since: number | null }) {
  return clock(useSecondsSince(since));
}

/**
 * Workout changes that are not with the backend yet, or that it would not take. Shown in the
 * workout and over every tab, and only once a try has failed: a change on its way is not news.
 */
export function OutboxNote() {
  const { entries, stuck, refused } = outbox.use();
  if (refused) {
    return (
      <Tap flat style={s.error} onPress={clearRefused} accessibilityRole="button" accessibilityHint={say.player.dismissesThisMessage}>
        <Text style={s.errorText}>{refused}</Text>
      </Tap>
    );
  }
  if (!stuck || !entries.length) return null;
  return (
    <Tap flat style={s.waiting} onPress={() => flush()} accessibilityRole="button" accessibilityHint={say.player.triesToSendThemNow}>
      <Icon name="cloud-upload-outline" size={20} color={c.dim} />
      <Text style={[s.dim, s.flex]}>{say.player.tapToTryNow(waitingText(entries.length))}</Text>
    </Tap>
  );
}

/** A running workout, minimised over the tabs: its name and clock, and a tap back into it. */
export function WorkoutBar({ onOpen }: { onOpen: (date: string, wid: string) => void }) {
  const now = running.use();
  const since = useSecondsSince(now?.startedAt ?? null);
  if (!now) return null;
  return (
    <Tap flat style={s.bar} onPress={() => onOpen(now.date, now.wid)} accessibilityRole="button" accessibilityLabel={say.player.backToTheWorkout({ title: now.title, since: clock(since) })}>
      <Icon name="dumbbell" size={22} color={c.accent} />
      <View style={s.flex}>
        <Text style={s.barTitle} numberOfLines={1}>
          {now.title}
        </Text>
        <Text style={s.barClock}>{clock(since)}</Text>
      </View>
      <Text style={s.barGo}>{say.player.backToIt}</Text>
      <Icon name="chevron-up" size={22} color={c.text} />
    </Tap>
  );
}

const DOUBLE_TAP_MS = 400;
/** Outside the component: the last set of one exercise is followed by a new one, for the next exercise. */
let lastLogged = 0;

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
  // One sheet at a time: what can be changed about the exercise, or about one of its sets.
  const [sheet, setSheet] = useState<{ name: "exercise" } | { name: "set"; set: number } | null>(null);
  const closeSheet = () => setSheet(null);
  const [chosen, setChosen] = useState<number | null>(null);
  const logged = loggedOf(w, i);
  const open = firstOpenSet(w, i);
  // The set in hand: one the person tapped, else the first still to do.
  const current = chosen != null && chosen < e.sets ? chosen : open;
  const prev = w.previous[i];
  const aim = w.aims[i];

  const remove = () =>
    Alert.alert(say.player.remove(e.name), logged.length ? say.player.itsTickedSetsWillBe : "", [
      { text: say.common.keepIt, style: "cancel" },
      { text: say.player.remove2, style: "destructive", onPress: () => { change({ op: "remove_exercise", exercise: i }); props.onStructural(); props.goTo(Math.max(0, i - 1)); } },
    ]);

  return (
    <ScrollView contentContainerStyle={s.focus} keyboardShouldPersistTaps="handled">
      <ExercisePicture exercise={e.info} height={170} />

      <View style={s.nameRow}>
        <View style={s.flex}>
          <Text style={s.name}>{e.name}</Text>
          <Text style={s.dim}>
            {say.player.ofText({ sets: e.sets, target: e.target, restSeconds: e.rest_seconds, restSeconds2: clock(e.rest_seconds) })}
          </Text>
        </View>
        <IconButton name="dots-horizontal" label={say.player.change(e.name)} onPress={() => setSheet({ name: "exercise" })} />
      </View>
      {aim ? (
        <Text style={s.aim}>{aim.text}</Text>
      ) : prev ? (
        <Text style={s.dim}>
          {say.player.lastTime({ date: shortDate(prev.date), sets: prev.sets.filter((x) => x.set_type !== "warmup").map(describeSet).join(", ") })}
        </Text>
      ) : null}

      {current != null ? (
        <SetCard {...props} set={current} onLogged={() => setChosen(null)} />
      ) : (
        <View style={s.allDone}>
          <Icon name="check-circle" size={28} color={c.accent} />
          <Text style={s.allDoneText}>{say.player.allSetsDone(e.sets)}</Text>
        </View>
      )}

      {e.info && <MuscleChips primary={e.info.primary} secondary={e.info.secondary} />}
      {!!e.note && <Text style={s.note}>{e.note}</Text>}
      {!!entry?.instructions.length && (
        <Tap onPress={() => setHowTo(!howTo)} style={s.howToHead} accessibilityState={{ expanded: howTo }}>
          <Icon name={howTo ? "chevron-up" : "information-outline"} size={18} color={c.dim} />
          <Text style={s.howToTitle}>{howTo ? say.player.hideHowTo : say.player.howToDoIt}</Text>
        </Tap>
      )}
      {howTo && entry && <HowTo steps={entry.instructions} tip={entry.tip} style={s.howToLine} />}

      <View style={s.table}>
        <View style={s.tableHead}>
          <Text style={[s.th, s.colSet]}>{say.player.set2}</Text>
          <Text style={[s.th, s.flex]}>{say.player.lastTime2}</Text>
          <Text style={[s.th, s.flex]}>{say.common.today}</Text>
          <View style={s.colTick} />
        </View>
        {Array.from({ length: e.sets }, (_, n) => {
          const row = logged.find((x) => x.set_idx === n);
          const was = prev?.sets.filter((x) => x.set_type !== "warmup")[n];
          const type = e.types?.[n] ?? "normal";
          return (
            <Tap key={n} style={[s.tr, n === current && s.trOn]} onPress={() => setChosen(n)} accessibilityLabel={say.player.set3(n + 1)}>
              <Tap style={[s.badge, type !== "normal" && s.badgeTyped, type === "failure" && s.badgeFail]} onPress={() => setSheet({ name: "set", set: n })} accessibilityLabel={say.player.setChange({ n: n + 1, typeName: TYPE_NAME[type] })}>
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
                accessibilityLabel={row ? say.player.untickSet(n + 1) : say.player.setNotDone(n + 1)}
              >
                <Icon name="check-bold" size={18} color={row ? c.accentInk : c.dim} />
              </Tap>
            </Tap>
          );
        })}
        <Tap style={s.addSet} onPress={() => change({ op: "add_set", exercise: i })}>
          <Icon name="plus" size={18} color={c.text} />
          <Text style={s.addSetText}>{say.player.addASet}</Text>
        </Tap>
      </View>

      <View style={s.navRow}>
        <Tap style={[s.navButton, i === 0 && s.faded]} disabled={i === 0} onPress={() => props.goTo(i - 1)}>
          <Icon name="chevron-left" size={22} color={c.text} />
          <Text style={s.navText}>{say.player.previous}</Text>
        </Tap>
        <Tap style={[s.navButton, i === w.exercises.length - 1 && s.faded]} disabled={i === w.exercises.length - 1} onPress={() => props.goTo(i + 1)}>
          <Text style={s.navText}>{say.common.next}</Text>
          <Icon name="chevron-right" size={22} color={c.text} />
        </Tap>
      </View>

      <Sheet visible={sheet?.name === "exercise"} onClose={closeSheet} title={e.name}>
        <SheetItem icon="swap-horizontal" text={say.player.swapForAnotherExercise} onPress={() => { closeSheet(); props.onSwap(); }} />
        <Text style={s.sheetLabel}>{say.player.restAfterEachSet}</Text>
        <View style={s.restChoices}>
          {REST_CHOICES.map((sec) => (
            <Tap key={sec} style={[s.restChoice, e.rest_seconds === sec && s.restChoiceOn]} onPress={() => change({ op: "rest", exercise: i, seconds: sec })} accessibilityState={{ selected: e.rest_seconds === sec }}>
              <Text style={[s.restChoiceText, e.rest_seconds === sec && s.restChoiceTextOn]}>{sec ? clock(sec) : say.player.off}</Text>
            </Tap>
          ))}
        </View>
        {i > 0 && <SheetItem icon="arrow-up" text={say.player.moveUp} onPress={() => { change({ op: "move_exercise", exercise: i, to: i - 1 }); props.onStructural(); props.goTo(i - 1); closeSheet(); }} />}
        {i < w.exercises.length - 1 && <SheetItem icon="arrow-down" text={say.player.moveDown} onPress={() => { change({ op: "move_exercise", exercise: i, to: i + 1 }); props.onStructural(); props.goTo(i + 1); closeSheet(); }} />}
        <SheetItem icon="chart-line" text={say.player.historyAndHowTo} onPress={() => { closeSheet(); props.openExercise(e.name, e.id); }} />
        {w.exercises.length > 1 && <SheetItem icon="trash-can-outline" text={say.player.removeFromThisWorkout} warn onPress={() => { closeSheet(); remove(); }} />}
      </Sheet>

      <Sheet visible={sheet?.name === "set"} onClose={closeSheet} title={sheet?.name === "set" ? say.player.set4(sheet.set + 1) : ""}>
        {sheet?.name === "set" && (["normal", "warmup", "drop", "failure"] as SetType[]).map((t) => (
          <SheetItem
            key={t}
            icon={(e.types?.[sheet.set] ?? "normal") === t ? "radiobox-marked" : "radiobox-blank"}
            text={TYPE_NAME[t]}
            detail={t === "warmup" ? say.player.doesNotCountTowardA : undefined}
            onPress={() => { change({ op: "set_type", exercise: i, set: sheet.set, type: t }); closeSheet(); }}
          />
        ))}
        {sheet?.name === "set" && e.sets > 1 && (
          <SheetItem icon="trash-can-outline" text={say.player.removeThisSet} warn onPress={() => { change({ op: "remove_set", exercise: i, set: sheet.set }); props.onStructural(); setChosen(null); closeSheet(); }} />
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
  const kg = draft.kg ?? weightText(guess.kg);
  const reps = draft.reps ?? (guess.reps != null ? String(guess.reps) : "");
  const sec = draft.sec ?? (guess.sec != null ? String(guess.sec) : "");
  const km = draft.km ?? distanceText(guess.metres);
  const minutes = draft.min ?? (sec ? short(num(sec)! / 60) : "");
  const typeMinutes = (v: string) => props.setDraft(key, { min: v, sec: num(v) != null ? String(Math.round(num(v)! * 60)) : "" });
  const isDone = w.sets.some((x) => x.exercise_idx === i && x.set_idx === set);
  // "5 min" is set in minutes; "30-45 sec" in seconds. Either is stored as seconds.
  const inMinutes = /min/i.test(e.target);

  const timer = useTimer();
  const myKey = setKey(w, i, set);
  const startedAt = timer.kind === "set" && timer.key === myKey ? timer.startedAt : null;
  const timing = startedAt != null;
  const running = useSecondsSince(startedAt);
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
    startSet(myKey);
  };
  const log = () => {
    // The next set takes this one's place under the finger, so a double tap would tick both.
    if (Date.now() - lastLogged < DOUBLE_TAP_MS) return;
    lastLogged = Date.now();
    props.start();
    const took = timing ? Math.round((Date.now() - startedAt) / 1000) : null;
    const values =
      e.kind === "weight_reps"
        ? { weight_kg: readWeight(kg), reps: num(reps) }
        : e.kind === "reps"
          ? { reps: num(reps) }
          : e.kind === "duration"
            ? { seconds: took ?? num(sec) }
            : { seconds: took ?? num(sec), distance_m: readDistance(km) };
    endSet();
    tick();
    change({ op: "set", exercise: i, set, done: true, took_seconds: took, ...values });
    props.onLogged();
    // What comes next: the next set here, or the next exercise with sets to do.
    const after = { ...w, sets: [...w.sets, { exercise_idx: i, set_idx: set } as LiveWorkout["sets"][number]] };
    const nextEx = firstOpenSet(after, i) != null ? i : nextOpenExercise(after, i);
    if (nextEx == null) {
      startRest(Math.min(e.rest_seconds, 30), say.player.finishTheWorkout);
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
          {(e.types?.[set] ?? "normal") === "normal" ? say.player.setOf({ set: set + 1, sets: e.sets }) : say.player.set5({ typeName: TYPE_NAME[e.types![set]], set: set + 1 })}
        </Text>
        {isDone && <Text style={s.editing}>{say.player.editingATickedSet}</Text>}
      </View>

      {timing && (
        <View style={s.timerBox}>
          <Text style={[s.timer, left != null && left < 0 && s.timerOver]}>{left != null ? (left >= 0 ? clock(left) : `+${clock(-left)}`) : clock(running)}</Text>
          <Text style={s.dim}>{left != null ? (left >= 0 ? (inMinutes ? say.player.timeLeft : say.player.hold) : say.player.timesUpTapDoneWhen) : say.player.setInProgressAdjustThe}</Text>
        </View>
      )}
      {!(timing && e.kind === "duration") && (
        <View style={s.steppers}>
          {e.kind === "weight_reps" && <Stepper label={weightUnit()} value={kg} onText={(v) => props.setDraft(key, { kg: v })} onStep={(d) => step("kg", d * loadStep(e.info?.equipment ?? []))} decimal />}
          {(e.kind === "weight_reps" || e.kind === "reps") && <Stepper label={say.player.reps} value={reps} onText={(v) => props.setDraft(key, { reps: v })} onStep={(d) => step("reps", d)} />}
          {e.kind === "duration" &&
            (inMinutes ? (
              <Stepper label={say.player.minutes} value={minutes} onText={typeMinutes} onStep={(d) => step("sec", d * 60)} decimal />
            ) : (
              <Stepper label={say.player.seconds} value={sec} onText={(v) => props.setDraft(key, { sec: v })} onStep={(d) => step("sec", d * 5)} />
            ))}
          {e.kind === "cardio" && (
            <>
              {!timing && <Stepper label={say.player.minutes} value={minutes} onText={typeMinutes} onStep={(d) => step("sec", d * 60)} decimal />}
              <Stepper label={distanceUnit()} value={km} onText={(v) => props.setDraft(key, { km: v })} onStep={(d) => step("km", d * 0.5)} decimal />
            </>
          )}
        </View>
      )}

      {timing ? (
        <Tap style={s.primary} onPress={log} accessibilityRole="button">
          <Icon name="check-bold" size={24} color={c.accentInk} />
          <Text style={s.primaryText}>{say.common.done}</Text>
        </Tap>
      ) : (
        <View style={s.setButtons}>
          <Tap style={[s.primary, s.flex]} onPress={begin} accessibilityRole="button">
            <Icon name={e.kind === "duration" ? "timer-outline" : "play"} size={24} color={c.accentInk} />
            <Text style={s.primaryText}>{e.kind === "duration" ? (inMinutes ? say.player.startTheTimer : say.player.startTheHold) : e.kind === "cardio" ? say.common.start : say.player.startSet}</Text>
          </Tap>
          <Tap style={s.tickBig} onPress={log} accessibilityRole="button" accessibilityLabel={isDone ? say.player.saveTheChange : say.player.tickItWithoutTiming}>
            <Icon name="check-bold" size={26} color={c.text} />
          </Tap>
        </View>
      )}
      {timing && (
        <Tap onPress={endSet} style={s.cancelTimer}>
          <Text style={s.dim}>{say.player.cancelTheTimer}</Text>
        </Tap>
      )}
    </View>
  );
}

/** A number with big minus and plus buttons either side; tap the number to type it. */
function Stepper(props: { label: string; value: string; onText: (v: string) => void; onStep: (direction: 1 | -1) => void; decimal?: boolean }) {
  return (
    <View style={s.stepper}>
      <Tap style={s.stepButton} onPress={() => props.onStep(-1)} hitSlop={4} accessibilityLabel={say.player.less(props.label)}>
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
      <Tap style={s.stepButton} onPress={() => props.onStep(1)} hitSlop={4} accessibilityLabel={say.player.more(props.label)}>
        <Icon name="plus" size={26} color={c.text} />
      </Tap>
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
                  {say.player.ofSets2({ done, sets: e.sets, logged: logged.length, logged2: logged.map(describeSet).join(", ") })}
                </Text>
              </View>
            </Tap>
            <IconButton name="arrow-up" label={say.player.moveUp2(e.name)} disabled={i === 0} onPress={() => change({ op: "move_exercise", exercise: i, to: i - 1 })} />
            <IconButton name="arrow-down" label={say.player.moveDown2(e.name)} disabled={i === w.exercises.length - 1} onPress={() => change({ op: "move_exercise", exercise: i, to: i + 1 })} />
            <IconButton
              name="trash-can-outline"
              label={say.common.remove(e.name)}
              disabled={w.exercises.length === 1}
              onPress={() =>
                Alert.alert(say.player.remove(e.name), done ? say.player.itsTickedSetsWillBe : "", [
                  { text: say.common.keepIt, style: "cancel" },
                  { text: say.player.remove2, style: "destructive", onPress: () => change({ op: "remove_exercise", exercise: i }) },
                ])
              }
            />
          </View>
        );
      })}
      <Tap style={s.primary} onPress={onAdd}>
        <Icon name="plus" size={22} color={c.accentInk} />
        <Text style={s.primaryText}>{say.player.addAnExercise}</Text>
      </Tap>
      {onDiscard && (
        <Tap style={s.ghost} onPress={onDiscard}>
          <Text style={s.ghostText}>{say.player.discardWorkout}</Text>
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
  /** offer: nothing chosen yet. naming: typing a new routine's name. saved: done, with what was done. */
  const [keep, setKeep] = useState<{ status: "offer" } | { status: "naming" } | { status: "saved"; note: string }>({ status: "offer" });
  const [name, setName] = useState(w.routine_title ? `${w.routine_title} (mine)` : w.title === "Workout" ? "" : w.title);
  /** The same for every try, so saving again after a lost answer does not make a second routine. */
  const routineId = useRef(newId()).current;
  const saveRoutine = (body: { mode: "update" } | { mode: "new"; title: string; id: string }) =>
    save.run(async () => {
      await settled();
      await api.saveRoutine(w.date, w.id, body);
      routinesChanged();
      setKeep({
        status: "saved",
        note: body.mode === "update" ? say.player.nowMatchesThisWorkout(w.routine_title) : say.player.savedAsItIsIn(body.title),
      });
    });

  return (
    <ScrollView contentContainerStyle={[s.focus, s.summary]}>
      <View style={s.top}>
        <IconButton name="close" label={say.common.close} onPress={onClose} />
      </View>
      <Text style={s.doneTitle}>{say.player.workoutDone}</Text>
      <Text style={s.dim}>{w.title}</Text>
      <View style={s.stats}>
        <Stat value={clock(elapsed)} label={say.player.time} />
        <Stat value={String(w.sets.length)} label={w.sets.length === 1 ? "set" : "sets"} />
        {volume > 0 && <Stat value={volumeWords(volume)} label={say.common.lifted} />}
      </View>
      {w.progress && (
        <Text style={w.progress.done >= w.progress.needed_for_full ? s.aim : s.note}>
          {w.progress.done >= w.progress.needed_for_full
            ? say.player.setsEnoughForAFull(w.progress.done)
            : say.player.ofTheSetsAFull({ done: w.progress.done, neededForFull: w.progress.needed_for_full })}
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
                <Text style={s.dim}>{say.player.yourBestEverItWas(describeSet(r.previous))}</Text>
              </View>
            </View>
          ))}
        </View>
      )}
      {Object.keys(muscles).length > 0 && (
        <View style={s.card}>
          <Text style={s.cardTitle}>{say.player.musclesWorked}</Text>
          <BodyMap levels={levelsFrom(muscles)} />
        </View>
      )}
      <View style={s.card}>
        <Text style={s.cardTitle}>{say.player.keepItForNextTime}</Text>
        {keep.status === "saved" ? (
          <Text style={s.aim}>{keep.note}</Text>
        ) : keep.status === "naming" ? (
          <>
            <TextInput style={s.nameInput} value={name} onChangeText={setName} placeholder={say.player.nameTheRoutine}
              placeholderTextColor={c.dim}
              maxLength={60}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={() => name.trim() && !save.busy && saveRoutine({ mode: "new", title: name.trim(), id: routineId })}
            />
            <Tap style={[s.primary, (!name.trim() || save.busy) && s.faded]} disabled={!name.trim() || save.busy} onPress={() => saveRoutine({ mode: "new", title: name.trim(), id: routineId })}>
              <Text style={s.primaryText}>{save.busy ? say.common.saving : say.player.saveRoutine}</Text>
            </Tap>
          </>
        ) : (
          <>
            {w.routine_key && w.changed_from_routine && (
              <Tap style={s.primary} onPress={() => saveRoutine({ mode: "update" })} disabled={save.busy}>
                <Icon name="content-save-outline" size={22} color={c.accentInk} />
                <Text style={s.primaryText}>{say.player.update(w.routine_title)}</Text>
              </Tap>
            )}
            {w.routine_key && w.changed_from_routine && <Text style={s.dim}>{say.player.yourChangesTodayBecomeThe}</Text>}
            <Tap style={s.ghost} onPress={() => setKeep({ status: "naming" })}>
              <Text style={s.ghostText}>{say.player.saveAsANewRoutine}</Text>
            </Tap>
          </>
        )}
        {save.error && <Text style={s.errorText}>{save.error}</Text>}
      </View>
      <OutboxNote />
      {error && !waiting && <Text style={s.errorText}>{error}</Text>}
      <Tap style={s.primary} onPress={onClose}>
        <Text style={s.primaryText}>{say.common.done}</Text>
      </Tap>
      {!w.locked && (
        <Tap style={s.ghost} onPress={onResume}>
          <Text style={s.ghostText}>{say.player.resumeToAddOrFix}</Text>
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

/** A panel that rises from the bottom with a list of actions, and goes back down when it closes. */
function Sheet({ visible, onClose, title, children }: { visible: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const still = useReducedMotion();
  const open = useRef(new Animated.Value(0)).current;
  // The window outlives `visible` while the panel goes down. The panel's height is known once it is drawn.
  const [mounted, setMounted] = useState(visible);
  const [height, setHeight] = useState(0);
  if (visible && !mounted) setMounted(true);
  // On its way down it keeps what it said, though the caller has already let go of it.
  const last = useRef({ title, children });
  if (visible) last.current = { title, children };
  useEffect(() => {
    if (!mounted) return;
    const gone = () => {
      setMounted(false);
      setHeight(0);
    };
    if (!height) {
      if (!visible) gone();
      return;
    }
    const run = Animated.timing(open, { toValue: visible ? 1 : 0, duration: visible ? ms.sheetIn : ms.sheetOut, easing: ease.sheet, useNativeDriver: true });
    run.start(({ finished }) => {
      if (finished && !visible) gone();
    });
    return () => run.stop();
  }, [visible, mounted, height, open]);
  return (
    <Modal visible={mounted} transparent animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <View style={s.sheetRoom} pointerEvents={visible ? "auto" : "none"}>
        <Animated.View style={[StyleSheet.absoluteFill, { opacity: open }]}>
          <Tap flat style={s.scrim} onPress={onClose} accessibilityLabel={say.common.close} />
        </Animated.View>
        <Animated.View
          style={[s.sheet, still || !height ? { opacity: open } : { transform: [{ translateY: open.interpolate({ inputRange: [0, 1], outputRange: [height, 0] }) }] }]}
          onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
        >
          <Text style={s.sheetTitle} numberOfLines={1}>
            {last.current.title}
          </Text>
          {last.current.children}
        </Animated.View>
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
  sheetRoom: { flex: 1, justifyContent: "flex-end" },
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
