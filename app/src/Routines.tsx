// One routine to edit, or a new one: its name and place, and its exercises with sets, target and
// rest, picked from the library. A routine in the plan keeps its place in the order; a new one
// is their own, to start any day. Saved through Settings (the config key `training`).
import { useEffect, useState } from "react";
import { Alert, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { api, type LibraryExercise, type Place, type PlannedExercise, type PlannedSession, type Settings } from "./api";
import { ExerciseThumb } from "./ExerciseBits";
import { EQUIPMENT_NAME, missingAt, PLACE_NAME, useLibrary } from "./exerciseLibrary";
import { ExercisePicker } from "./ExercisePicker";
import { c, f } from "./theme";
import { routinesChanged } from "./TrainTab";
import { Icon, IconButton, LoadNotice, Tap } from "./ui";
import { useAction } from "./useAction";
import { useLoad } from "./useLoad";
import { defaultsFor } from "./workoutGuess";

const REST = [0, 30, 45, 60, 90, 120, 150, 180];
const clock = (s: number) => (s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : "no rest");
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 24) || "x";

export function RoutineScreen({ routineKey, onBack }: { routineKey: string | null; onBack: () => void }) {
  const { state, data, reload } = useLoad(api.settings, `routine:${routineKey}`);
  return (
    <ScrollView contentContainerStyle={r.scroll} keyboardShouldPersistTaps="handled">
      <View style={r.headerRow}>
        <IconButton name="arrow-left" label="Back" onPress={onBack} />
        <Text style={r.h1}>{routineKey ? "Edit routine" : "New routine"}</Text>
      </View>
      <LoadNotice state={state} onRetry={reload} />
      {data && <Editor settings={data} routineKey={routineKey} onDone={onBack} />}
    </ScrollView>
  );
}

function Editor({ settings, routineKey, onDone }: { settings: Settings; routineKey: string | null; onDone: () => void }) {
  const training = settings.training;
  const existing = routineKey ? training.sessions.find((x) => x.key === routineKey) : undefined;
  const [routine, setRoutine] = useState<PlannedSession>(existing ?? { key: "", title: "", place: "home", minutes: 45, exercises: [] });
  const [picking, setPicking] = useState<number | "add" | null>(null);
  const lib = useLibrary();
  const save = useAction();
  const inOrder = !!existing && (training.order.includes(existing.key) || training.optional.includes(existing.key));
  useEffect(() => {
    if (existing) setRoutine(existing);
    // Loaded once per routine; edits after that are their.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routineKey]);

  const edit = (i: number, change: Partial<PlannedExercise>) =>
    setRoutine((x) => ({ ...x, exercises: x.exercises.map((e, j) => (j === i ? { ...e, ...change } : e)) }));
  const move = (i: number, to: number) =>
    setRoutine((x) => {
      const list = [...x.exercises];
      const [e] = list.splice(i, 1);
      list.splice(to, 0, e);
      return { ...x, exercises: list };
    });
  const remove = (i: number) => setRoutine((x) => ({ ...x, exercises: x.exercises.filter((_, j) => j !== i) }));
  const pick = (e: LibraryExercise) => {
    const fresh: PlannedExercise = { name: e.name, id: e.id, note: "", ...defaultsFor(e.kind) };
    if (picking === "add") setRoutine((x) => ({ ...x, exercises: [...x.exercises, fresh] }));
    else if (typeof picking === "number") edit(picking, { ...fresh, sets: routine.exercises[picking].sets, ramp: undefined });
    setPicking(null);
  };
  /** Changing the sets or target by hand fixes them: the block-by-block step-up for that number stops. */
  const setSets = (i: number, sets: number) => {
    const e = routine.exercises[i];
    edit(i, { sets: Math.max(1, Math.min(15, sets)), ramp: e.ramp?.target ? { target: e.ramp.target } : undefined });
  };
  const setTarget = (i: number, target: string) => {
    const e = routine.exercises[i];
    edit(i, { target, ramp: e.ramp?.sets ? { sets: e.ramp.sets } : undefined });
  };

  const persist = () =>
    save.run(async () => {
      const title = routine.title.trim();
      if (!title) throw new Error("Give the routine a name.");
      if (!routine.exercises.length) throw new Error("Add at least one exercise.");
      const key = routine.key || `r_${slug(title)}_${Date.now().toString(36)}`;
      const next = { ...routine, key, title };
      const sessions = existing ? training.sessions.map((x) => (x.key === existing.key ? next : x)) : [...training.sessions, next];
      await api.saveSetting("training", { ...training, sessions });
      routinesChanged();
      onDone();
    });
  const del = () =>
    Alert.alert(`Delete ${routine.title}?`, "Workouts already done with it stay in your history.", [
      { text: "Keep it", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () =>
          save.run(async () => {
            await api.saveSetting("training", { ...training, sessions: training.sessions.filter((x) => x.key !== existing!.key) });
            routinesChanged();
            onDone();
          }),
      },
    ]);

  return (
    <View style={r.wrap}>
      <TextInput style={r.titleInput} value={routine.title} onChangeText={(title) => setRoutine({ ...routine, title })} placeholder="Name, such as Upper body" placeholderTextColor={c.dim} maxLength={60} />
      {inOrder && <Text style={r.dim}>This routine is part of your plan. Changes apply from today; its place in the order stays the same.</Text>}
      <Text style={r.label}>Where</Text>
      <View style={r.chips}>
        {(["home", "gym", "park", "anywhere"] as Place[]).map((p) => (
          <Tap key={p} style={[r.chip, routine.place === p && r.chipOn]} onPress={() => setRoutine({ ...routine, place: p })} accessibilityState={{ selected: routine.place === p }}>
            <Text style={[r.chipText, routine.place === p && r.chipTextOn]}>{PLACE_NAME[p]}</Text>
          </Tap>
        ))}
      </View>
      <Text style={r.label}>About {routine.minutes} minutes</Text>
      <View style={r.chips}>
        {[20, 30, 45, 60, 75, 90].map((m) => (
          <Tap key={m} style={[r.chip, routine.minutes === m && r.chipOn]} onPress={() => setRoutine({ ...routine, minutes: m })} accessibilityState={{ selected: routine.minutes === m }}>
            <Text style={[r.chipText, routine.minutes === m && r.chipTextOn]}>{m}</Text>
          </Tap>
        ))}
      </View>

      <Text style={r.label}>Exercises</Text>
      {routine.exercises.map((e, i) => {
        const entry = e.id ? lib.byId.get(e.id) : lib.exercises.find((x) => x.name.toLowerCase() === e.name.toLowerCase());
        const missing = entry ? missingAt(entry, lib.kit, routine.place) : [];
        return (
          <View key={`${i}-${e.name}`} style={r.exercise}>
            <View style={r.exHead}>
              <ExerciseThumb id={entry?.id ?? null} images={entry?.images ?? 0} size={48} />
              <Tap style={r.flex} onPress={() => setPicking(i)} accessibilityRole="button" accessibilityLabel={`${e.name}. Swap`}>
                <Text style={r.exName}>{e.name}</Text>
                <Text style={r.dim}>Tap to swap</Text>
              </Tap>
              <IconButton name="arrow-up" label="Move up" disabled={i === 0} onPress={() => move(i, i - 1)} />
              <IconButton name="trash-can-outline" label={`Remove ${e.name}`} onPress={() => remove(i)} />
            </View>
            {missing.length > 0 && <Text style={r.warn}>Needs {missing.map((m) => EQUIPMENT_NAME[m].toLowerCase()).join(" and ")}, which your {PLACE_NAME[routine.place].toLowerCase()} kit doesn't have.</Text>}
            <View style={r.exRow}>
              <Text style={r.small}>Sets</Text>
              <Tap style={r.step} onPress={() => setSets(i, e.sets - 1)} accessibilityLabel="One set fewer">
                <Icon name="minus" size={20} color={c.text} />
              </Tap>
              <Text style={r.count}>{e.sets}</Text>
              <Tap style={r.step} onPress={() => setSets(i, e.sets + 1)} accessibilityLabel="One set more">
                <Icon name="plus" size={20} color={c.text} />
              </Tap>
              <TextInput style={r.target} value={e.target} onChangeText={(v) => setTarget(i, v)} placeholder="8-12 reps" placeholderTextColor={c.dim} maxLength={60} accessibilityLabel="Target" />
            </View>
            {e.ramp?.sets && <Text style={r.dim}>Steps up each block: {e.ramp.sets.join(", ")} sets.</Text>}
            <View style={r.chips}>
              {REST.map((sec) => (
                <Tap key={sec} style={[r.restChip, (e.rest_seconds ?? 0) === sec && r.chipOn]} onPress={() => edit(i, { rest_seconds: sec })} accessibilityState={{ selected: (e.rest_seconds ?? 0) === sec }}>
                  <Text style={[r.chipText, (e.rest_seconds ?? 0) === sec && r.chipTextOn]}>{sec ? clock(sec) : "No rest"}</Text>
                </Tap>
              ))}
            </View>
            <TextInput style={r.note} value={e.note} onChangeText={(note) => edit(i, { note })} placeholder="A note for yourself" placeholderTextColor={c.dim} maxLength={200} />
          </View>
        );
      })}
      <Tap style={r.add} onPress={() => setPicking("add")} accessibilityRole="button">
        <Icon name="plus" size={22} color={c.text} />
        <Text style={r.addText}>Add an exercise</Text>
      </Tap>

      {save.error && <Text style={r.warn}>{save.error}</Text>}
      <Tap style={[r.primary, save.busy && r.faded]} onPress={persist} disabled={save.busy} accessibilityRole="button">
        <Text style={r.primaryText}>{save.busy ? "Saving" : "Save routine"}</Text>
      </Tap>
      {existing && !inOrder && (
        <Tap style={r.ghost} onPress={del}>
          <Text style={r.ghostWarn}>Delete routine</Text>
        </Tap>
      )}

      <ExercisePicker
        visible={picking != null}
        title={typeof picking === "number" ? `Swap ${routine.exercises[picking]?.name ?? ""}` : "Add an exercise"}
        place={routine.place}
        onPick={pick}
        onClose={() => setPicking(null)}
      />
    </View>
  );
}

const r = StyleSheet.create({
  scroll: { padding: 16, paddingBottom: 60 },
  flex: { flex: 1 },
  faded: { opacity: 0.5 },
  headerRow: { flexDirection: "row", alignItems: "center", gap: 4, marginLeft: -8, marginBottom: 8 },
  h1: { color: c.text, fontSize: 36, lineHeight: 38, fontFamily: f.display, letterSpacing: 0.3, flex: 1, paddingTop: 4 },
  wrap: { gap: 12 },
  dim: { color: c.dim, fontSize: 13, lineHeight: 18, fontFamily: f.regular },
  warn: { color: c.warn, fontSize: 13, lineHeight: 18, fontFamily: f.semi },
  label: { color: c.dim, fontSize: 14, fontFamily: f.semi, marginTop: 6 },
  titleInput: { backgroundColor: c.card, borderColor: c.line, borderWidth: 1, borderRadius: 14, color: c.text, fontSize: 20, paddingHorizontal: 14, minHeight: 56, fontFamily: f.semi },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { borderColor: c.line, borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, minHeight: 40, justifyContent: "center" },
  restChip: { borderColor: c.line, borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, minHeight: 34, justifyContent: "center" },
  chipOn: { backgroundColor: c.accent, borderColor: c.accent },
  chipText: { color: c.text, fontSize: 14, fontFamily: f.semi, fontVariant: ["tabular-nums"] },
  chipTextOn: { color: c.accentInk },
  exercise: { backgroundColor: c.card, borderRadius: 18, padding: 14, gap: 10 },
  exHead: { flexDirection: "row", alignItems: "center", gap: 10 },
  exName: { color: c.text, fontSize: 17, fontFamily: f.bold },
  exRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  small: { color: c.dim, fontSize: 14, fontFamily: f.semi },
  step: { width: 40, height: 40, borderRadius: 12, backgroundColor: c.bg, alignItems: "center", justifyContent: "center" },
  count: { color: c.text, fontSize: 24, fontFamily: f.display, minWidth: 26, textAlign: "center", fontVariant: ["tabular-nums"] },
  target: { flex: 1, backgroundColor: c.bg, borderRadius: 12, color: c.text, fontSize: 15, paddingHorizontal: 12, minHeight: 44, fontFamily: f.medium },
  note: { backgroundColor: c.bg, borderRadius: 12, color: c.text, fontSize: 14, paddingHorizontal: 12, minHeight: 44, fontFamily: f.regular },
  add: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, minHeight: 56, borderRadius: 16, borderColor: c.line, borderWidth: 1, borderStyle: "dashed" },
  addText: { color: c.text, fontSize: 16, fontFamily: f.semi },
  primary: { backgroundColor: c.accent, borderRadius: 18, minHeight: 60, alignItems: "center", justifyContent: "center", marginTop: 6 },
  primaryText: { color: c.accentInk, fontSize: 18, fontFamily: f.bold },
  ghost: { minHeight: 52, alignItems: "center", justifyContent: "center" },
  ghostWarn: { color: c.warn, fontSize: 16, fontFamily: f.semi },
});
