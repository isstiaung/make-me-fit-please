// The exercise library as a list to search and filter: by name, by the muscle it mainly works,
// and by whether it fits the kit at a place. The same list browses the library and picks an
// exercise to add or swap in, and makes a custom exercise when nothing fits.
import { useMemo, useRef, useState } from "react";
import { newId } from "./outbox";
import { FlatList, Modal, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { api, type Equipment, type ExerciseKind, type LibraryExercise, type Muscle, type Place } from "./api";
import { ExerciseThumb } from "./ExerciseBits";
import { addToLibrary, EQUIPMENT_LIST, EQUIPMENT_NAME, KIND_NAME, missingAt, MUSCLE_NAME, MUSCLES, musclesLine, PLACE_NAME, searchLibrary, useLibrary } from "./exerciseLibrary";
import type { Load } from "./load";
import { c, f } from "./theme";
import { Icon, IconButton, LoadNotice, Tap } from "./ui";
import { useAction } from "./useAction";
import { say } from "./text";

type Props = {
  /** The place the exercise is for: the list can be narrowed to what fits its kit. */
  place?: Place;
  onPick: (e: LibraryExercise) => void;
  header?: React.ReactNode;
  /** Swapping starts on the muscle the old exercise works. */
  initialMuscle?: Muscle | null;
};

/** The searchable list. Used inside the picker and as the library screen. */
export function ExerciseList({ place = "home", onPick, header, initialMuscle = null }: Props) {
  const lib = useLibrary();
  const [query, setQuery] = useState("");
  const [muscle, setMuscle] = useState<Muscle | null>(initialMuscle);
  const [fits, setFits] = useState(place !== "gym");
  const [making, setMaking] = useState(false);
  const shown = useMemo(
    () => searchLibrary(lib.exercises, query, { muscle, fits: fits && lib.kit ? { kit: lib.kit, place } : null }),
    [lib.exercises, lib.kit, query, muscle, fits, place],
  );
  const state: Load<null> = lib.status === "error" ? { status: "failed", error: lib.error ?? say.exercisePicker.theLibraryDidNotLoad } : lib.status === "ready" ? { status: "ready", data: null } : { status: "loading" };
  return (
    <FlatList
      data={shown}
      keyExtractor={(e) => e.id}
      keyboardShouldPersistTaps="handled"
      initialNumToRender={14}
      contentContainerStyle={p.list}
      ListHeaderComponent={
        <View style={p.head}>
          {header}
          <TextInput
            style={p.search}
            value={query}
            onChangeText={setQuery}
            placeholder={lib.exercises.length ? say.exercisePicker.searchExercises(lib.exercises.length) : say.exercisePicker.searchExercises2}
            placeholderTextColor={c.dim}
            autoCorrect={false}
            returnKeyType="search"
          />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={p.chips} keyboardShouldPersistTaps="handled">
            <Tap style={[p.chip, fits && p.chipOn]} onPress={() => setFits(!fits)} accessibilityRole="switch" accessibilityState={{ checked: fits }}>
              <Icon name={fits ? "check" : "home-outline"} size={16} color={fits ? c.accentInk : c.dim} />
              <Text style={[p.chipText, fits && p.chipTextOn]}>{say.exercisePicker.fitsKit(PLACE_NAME[place].toLowerCase())}</Text>
            </Tap>
            {/* The chosen muscle comes first, so it is always in view. */}
            {MUSCLES.filter((m) => m !== "neck").sort((a, b) => Number(b === muscle) - Number(a === muscle)).map((m) => (
              <Tap key={m} style={[p.chip, muscle === m && p.chipOn]} onPress={() => setMuscle(muscle === m ? null : m)} accessibilityRole="button" accessibilityState={{ selected: muscle === m }}>
                <Text style={[p.chipText, muscle === m && p.chipTextOn]}>{MUSCLE_NAME[m]}</Text>
              </Tap>
            ))}
          </ScrollView>
          <LoadNotice state={state} onRetry={lib.reload} />
          {lib.status === "ready" && !shown.length && (
            <Text style={p.dim}>{fits ? say.exercisePicker.nothingMatchesThatFitsYour(PLACE_NAME[place].toLowerCase()) : say.exercisePicker.nothingMatchesMakeYourOwn}</Text>
          )}
        </View>
      }
      renderItem={({ item }) => {
        const missing = lib.kit ? missingAt(item, lib.kit, place) : [];
        return (
          <Tap style={p.row} onPress={() => onPick(item)} accessibilityRole="button" accessibilityLabel={`${item.name}, ${musclesLine(item)}`}>
            <ExerciseThumb exercise={item} />
            <View style={p.flex}>
              <Text style={p.name} numberOfLines={2}>
                {item.name}
              </Text>
              <Text style={p.dim} numberOfLines={1}>
                {musclesLine(item) || KIND_NAME[item.kind]}
                {missing.length ? <Text style={p.warn}>{say.exercisePicker.needs(missing.map((m) => EQUIPMENT_NAME[m].toLowerCase()).join(", "))}</Text> : null}
              </Text>
            </View>
            {item.custom && <Icon name="account-edit-outline" size={18} color={c.dim} />}
          </Tap>
        );
      }}
      ListFooterComponent={
        lib.status === "ready" ? (
          making ? (
            <CustomExercise initialName={query} onMade={(e) => { setMaking(false); onPick(e); }} onCancel={() => setMaking(false)} />
          ) : (
            <Tap style={p.make} onPress={() => setMaking(true)} accessibilityRole="button">
              <Icon name="plus" size={20} color={c.text} />
              <Text style={p.makeText}>{say.exercisePicker.makeYourOwnExercise}</Text>
            </Tap>
          )
        ) : undefined
      }
    />
  );
}

/** The list over the workout or routine, returning the exercise picked. */
export function ExercisePicker({ visible, title, place, onPick, onClose, initialMuscle }: Props & { visible: boolean; title: string; onClose: () => void }) {
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={p.modal}>
        <ExerciseList
          key={`${title}|${initialMuscle}`}
          place={place}
          onPick={onPick}
          initialMuscle={initialMuscle}
          header={
            <View style={p.titleRow}>
              <IconButton name="close" label={say.common.close} onPress={onClose} />
              <Text style={p.title}>{title}</Text>
            </View>
          }
        />
      </View>
    </Modal>
  );
}

/** A name, how it is logged, what it needs and the muscles it works. */
function CustomExercise({ initialName, onMade, onCancel }: { initialName: string; onMade: (e: LibraryExercise) => void; onCancel: () => void }) {
  const [name, setName] = useState(initialName.trim());
  const [kind, setKind] = useState<ExerciseKind>("weight_reps");
  const [equipment, setEquipment] = useState<Equipment[]>([]);
  const [primary, setPrimary] = useState<Muscle[]>([]);
  const save = useAction();
  /** The same for every try, so adding it again after a lost answer does not make a second one. */
  const id = useRef(newId()).current;
  const toggle = <T,>(list: T[], x: T) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);
  const make = () =>
    save.run(async () => {
      const { exercise } = await api.addCustomExercise({ id, name: name.trim(), kind, equipment, primary, secondary: [] });
      addToLibrary(exercise);
      onMade(exercise);
    });
  return (
    <View style={p.form}>
      <Text style={p.formTitle}>{say.exercisePicker.yourOwnExercise}</Text>
      <TextInput style={p.search} value={name} onChangeText={setName} placeholder={say.common.name} placeholderTextColor={c.dim} maxLength={60} />
      <Text style={p.label}>{say.exercisePicker.loggedAs}</Text>
      <View style={p.wrap}>
        {(Object.keys(KIND_NAME) as ExerciseKind[]).map((k) => (
          <Tap key={k} style={[p.chip, kind === k && p.chipOn]} onPress={() => setKind(k)} accessibilityState={{ selected: kind === k }}>
            <Text style={[p.chipText, kind === k && p.chipTextOn]}>{KIND_NAME[k]}</Text>
          </Tap>
        ))}
      </View>
      <Text style={p.label}>{say.exercisePicker.needs2}</Text>
      <View style={p.wrap}>
        {EQUIPMENT_LIST.map((e) => (
          <Tap key={e} style={[p.chip, equipment.includes(e) && p.chipOn]} onPress={() => setEquipment(toggle(equipment, e))} accessibilityState={{ selected: equipment.includes(e) }}>
            <Text style={[p.chipText, equipment.includes(e) && p.chipTextOn]}>{EQUIPMENT_NAME[e]}</Text>
          </Tap>
        ))}
      </View>
      <Text style={p.label}>{say.exercisePicker.mainlyWorks}</Text>
      <View style={p.wrap}>
        {MUSCLES.map((m) => (
          <Tap key={m} style={[p.chip, primary.includes(m) && p.chipOn]} onPress={() => setPrimary(toggle(primary, m))} accessibilityState={{ selected: primary.includes(m) }}>
            <Text style={[p.chipText, primary.includes(m) && p.chipTextOn]}>{MUSCLE_NAME[m]}</Text>
          </Tap>
        ))}
      </View>
      {save.error && <Text style={p.warn}>{save.error}</Text>}
      <View style={p.formButtons}>
        <Tap style={[p.primary, (!name.trim() || !primary.length || save.busy) && p.faded]} disabled={!name.trim() || !primary.length || save.busy} onPress={make}>
          <Text style={p.primaryText}>{save.busy ? say.common.saving : say.exercisePicker.saveAndUseIt}</Text>
        </Tap>
        <Tap style={p.ghost} onPress={onCancel}>
          <Text style={p.ghostText}>{say.common.cancel}</Text>
        </Tap>
      </View>
    </View>
  );
}

const p = StyleSheet.create({
  modal: { flex: 1, backgroundColor: c.bg, paddingTop: 36 },
  flex: { flex: 1 },
  list: { paddingHorizontal: 16, paddingBottom: 48 },
  head: { gap: 10, paddingBottom: 8 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 6, marginLeft: -8 },
  title: { color: c.text, fontSize: 30, lineHeight: 34, fontFamily: f.display, letterSpacing: 0.3, flex: 1 },
  search: { backgroundColor: c.card, borderColor: c.line, borderWidth: 1, borderRadius: 14, color: c.text, fontSize: 16, paddingHorizontal: 14, minHeight: 50, fontFamily: f.regular },
  chips: { gap: 8, paddingRight: 16 },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { flexDirection: "row", alignItems: "center", gap: 4, borderColor: c.line, borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, minHeight: 36 },
  chipOn: { backgroundColor: c.accent, borderColor: c.accent },
  chipText: { color: c.dim, fontSize: 14, fontFamily: f.semi },
  chipTextOn: { color: c.accentInk },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10, borderBottomColor: c.line, borderBottomWidth: StyleSheet.hairlineWidth },
  name: { color: c.text, fontSize: 16, fontFamily: f.semi },
  dim: { color: c.dim, fontSize: 13, lineHeight: 18, fontFamily: f.regular },
  warn: { color: c.warn, fontSize: 13, fontFamily: f.semi },
  make: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 56, marginTop: 8 },
  makeText: { color: c.text, fontSize: 16, fontFamily: f.semi },
  form: { backgroundColor: c.card, borderRadius: 20, padding: 16, gap: 10, marginTop: 12 },
  formTitle: { color: c.text, fontSize: 22, fontFamily: f.display },
  label: { color: c.dim, fontSize: 14, fontFamily: f.semi, marginTop: 4 },
  formButtons: { flexDirection: "row", gap: 10, marginTop: 6 },
  primary: { flex: 1, backgroundColor: c.accent, borderRadius: 14, minHeight: 52, alignItems: "center", justifyContent: "center" },
  primaryText: { color: c.accentInk, fontSize: 16, fontFamily: f.bold },
  ghost: { borderColor: c.line, borderWidth: 1, borderRadius: 14, minHeight: 52, paddingHorizontal: 18, alignItems: "center", justifyContent: "center" },
  ghostText: { color: c.text, fontSize: 16, fontFamily: f.semi },
  faded: { opacity: 0.45 },
});
