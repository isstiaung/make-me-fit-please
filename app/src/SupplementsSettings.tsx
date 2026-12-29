// The Supplements page in Settings: the moments of the day, what is taken at each and on which
// days, and how the last few weeks went.
import { useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import { api, type Settings, type SupplementHistory, type Supplements } from "./api";
import { fromKey } from "./dates";
import { c, f } from "./theme";
import { Tap } from "./ui";
import { fromForm, type ItemRow, type MomentRow } from "./supplements";
import { useLoad } from "./useLoad";
import { say } from "./text";

const pad = (n: number) => String(n).padStart(2, "0");
// Monday first on screen; the stored numbers are 0 for Sunday.
const DAYS: { n: number; letter: string; name: string }[] = [
  { n: 1, letter: "M", name: say.common.monday },
  { n: 2, letter: "T", name: say.common.tuesday },
  { n: 3, letter: "W", name: say.common.wednesday },
  { n: 4, letter: "T", name: say.common.thursday },
  { n: 5, letter: "F", name: say.common.friday },
  { n: 6, letter: "S", name: say.common.saturday },
  { n: 0, letter: "S", name: say.common.sunday },
];

export function SupplementsSettings({ data, onSave }: { data: Settings; onSave: (value: Supplements) => void }) {
  // A new moment needs a key at once, so supplements can be assigned to it before saving.
  const [moments, setMoments] = useState<MomentRow[]>(data.supplements.moments.map((m) => ({ key: m.key, label: m.label, time: `${pad(m.hour)}:${pad(m.minute)}` })));
  const [items, setItems] = useState<ItemRow[]>(data.supplements.items.map((i) => ({ ...i })));
  const [problem, setProblem] = useState<string | null>(null);
  const setMoment = (n: number, patch: Partial<MomentRow>) => setMoments(moments.map((m, i) => (i === n ? { ...m, ...patch } : m)));
  const setItem = (n: number, patch: Partial<ItemRow>) => setItems(items.map((r, i) => (i === n ? { ...r, ...patch } : r)));
  const flip = <T,>(list: T[], value: T) => (list.includes(value) ? list.filter((x) => x !== value) : [...list, value]);

  const save = () => {
    const value = fromForm(moments, items);
    setProblem(typeof value === "string" ? value : null);
    if (typeof value !== "string") onSave(value);
  };

  return (
    <>
      <View style={s.card}>
        <Text style={s.cardTitle}>{say.supplementsSettings.momentsOfTheDay}</Text>
        <Text style={s.dim}>{say.supplementsSettings.oneReminderIsSentAt}</Text>
        {moments.map((m, n) => (
          <View key={m.key} style={s.row}>
            <TextInput style={[s.input, s.flex]} value={m.label} onChangeText={(label) => setMoment(n, { label })} placeholder={say.common.name} placeholderTextColor={c.dim} accessibilityLabel={say.supplementsSettings.momentName} />
            <TextInput style={[s.input, s.time]} value={m.time} onChangeText={(time) => setMoment(n, { time })} placeholder="08:00" placeholderTextColor={c.dim} keyboardType="numbers-and-punctuation" accessibilityLabel={say.supplementsSettings.timeFor(m.label)} />
            <Tap hitSlop={8} onPress={() => setMoments(moments.filter((_, i) => i !== n))} disabled={moments.length === 1} accessibilityLabel={say.supplementsSettings.remove(m.label)}>
              <Text style={[s.remove, moments.length === 1 && s.faded]}>×</Text>
            </Tap>
          </View>
        ))}
        {moments.length < 8 && (
          <Tap style={s.ghost} onPress={() => setMoments([...moments, { key: `moment_${Date.now().toString(36)}`, label: "", time: "" }])}>
            <Text style={s.ghostText}>{say.supplementsSettings.addAMoment}</Text>
          </Tap>
        )}
      </View>

      <View style={s.card}>
        <Text style={s.cardTitle}>{say.supplementsSettings.whatYouTake}</Text>
        {items.map((r, n) => (
          <View key={n} style={[s.item, n > 0 && s.itemRule]}>
            <View style={s.row}>
              <TextInput style={[s.input, s.flex]} value={r.name} onChangeText={(name) => setItem(n, { name })} placeholder={say.common.name} placeholderTextColor={c.dim} accessibilityLabel={say.supplementsSettings.supplementName} />
              <TextInput style={[s.input, s.dose]} value={r.dose} onChangeText={(dose) => setItem(n, { dose })} placeholder={say.supplementsSettings.dose} placeholderTextColor={c.dim} accessibilityLabel={say.supplementsSettings.doseOf(r.name)} />
              <Tap hitSlop={8} onPress={() => setItems(items.filter((_, i) => i !== n))} accessibilityLabel={say.common.remove(r.name)}>
                <Text style={s.remove}>×</Text>
              </Tap>
            </View>
            <Text style={s.label}>{say.supplementsSettings.when}</Text>
            <View style={s.chips}>
              {moments.map((m) => {
                const on = r.moments.includes(m.key);
                return (
                  <Tap key={m.key} style={[s.chip, on && s.chipOn]} onPress={() => setItem(n, { moments: flip(r.moments, m.key) })} accessibilityRole="checkbox" accessibilityState={{ checked: on }}>
                    <Text style={[s.chipText, on && s.chipTextOn]}>{m.label || say.supplementsSettings.unnamed}</Text>
                  </Tap>
                );
              })}
            </View>
            <Text style={s.label}>{r.days.length === 0 ? say.supplementsSettings.everyDayTapDaysTo : say.supplementsSettings.onlyOn}</Text>
            <View style={s.days}>
              {DAYS.map((d) => {
                const on = r.days.includes(d.n);
                return (
                  <Tap key={d.n} style={[s.day, on && s.chipOn]} onPress={() => setItem(n, { days: flip(r.days, d.n) })} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={d.name}>
                    <Text style={[s.chipText, on && s.chipTextOn]}>{d.letter}</Text>
                  </Tap>
                );
              })}
            </View>
          </View>
        ))}
        {items.length < 30 && (
          <Tap style={s.ghost} onPress={() => setItems([...items, { key: "", name: "", dose: "", moments: moments[0] ? [moments[0].key] : [], days: [] }])}>
            <Text style={s.ghostText}>{say.supplementsSettings.addASupplement}</Text>
          </Tap>
        )}
        {problem && <Text style={s.problem}>{problem}</Text>}
        <Tap style={s.button} onPress={save}>
          <Text style={s.buttonText}>{say.common.save}</Text>
        </Tap>
      </View>

      <History />
    </>
  );
}

/** How the last four weeks went, per supplement: a square a day, filled when everything due was taken. */
function History() {
  const { data } = useLoad(api.supplementHistory);
  if (!data) return null;
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>{say.supplementsSettings.since(fromKey(data.from).toLocaleDateString(undefined, { day: "numeric", month: "long" }))}</Text>
      {data.items.length === 0 ? (
        <Text style={s.dim}>{say.supplementsSettings.nothingRecordedYetThisFills}</Text>
      ) : (
        data.items.map((item) => <HistoryRow key={item.key} item={item} />)
      )}
    </View>
  );
}

function HistoryRow({ item }: { item: SupplementHistory["items"][number] }) {
  return (
    <View style={s.history} accessible accessibilityLabel={say.supplementsSettings.ofDosesTaken({ name: item.name, taken: item.taken, due: item.due })}>
      <View style={s.between}>
        <Text style={s.historyName}>{item.name}</Text>
        <Text style={s.historyCount}>
          {say.supplementsSettings.ofText({ taken: item.taken, due: item.due })}
        </Text>
      </View>
      <View style={s.squares}>
        {item.days.map((d) => (
          <View key={d.date} style={[s.square, d.taken >= d.due ? s.squareFull : d.taken > 0 ? s.squarePart : null]} />
        ))}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  card: { backgroundColor: c.card, borderRadius: 22, padding: 18, gap: 10 },
  cardTitle: { color: c.dim, fontSize: 14, fontFamily: f.semi },
  dim: { color: c.dim, fontSize: 13, lineHeight: 18, fontFamily: f.regular },
  label: { color: c.dim, fontSize: 13, fontFamily: f.semi, marginTop: 2 },
  row: { flexDirection: "row", gap: 10, alignItems: "center" },
  between: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", gap: 12 },
  input: { backgroundColor: c.bg, borderColor: c.line, borderWidth: 1, borderRadius: 12, color: c.text, fontSize: 16, paddingHorizontal: 12, minHeight: 48, fontFamily: f.regular },
  time: { width: 84, textAlign: "center" },
  dose: { width: 96 },
  remove: { color: c.dim, fontSize: 26, paddingHorizontal: 8, fontFamily: f.regular },
  faded: { opacity: 0.25 },
  item: { gap: 8 },
  itemRule: { borderTopColor: c.line, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 14, marginTop: 4 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { borderColor: c.line, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, minHeight: 44, justifyContent: "center" },
  chipOn: { backgroundColor: c.accent, borderColor: c.accent },
  chipText: { color: c.text, fontSize: 14, fontFamily: f.medium },
  chipTextOn: { color: c.accentInk, fontFamily: f.bold },
  days: { flexDirection: "row", gap: 6 },
  day: { flex: 1, borderColor: c.line, borderWidth: 1, borderRadius: 12, minHeight: 44, alignItems: "center", justifyContent: "center" },
  ghost: { borderColor: c.line, borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, minHeight: 44, alignItems: "center", justifyContent: "center", alignSelf: "flex-start" },
  ghostText: { color: c.text, fontSize: 15, fontFamily: f.semi },
  problem: { color: c.warn, fontSize: 14, fontFamily: f.semi },
  button: { backgroundColor: c.accent, borderRadius: 12, minHeight: 48, alignItems: "center", justifyContent: "center", marginTop: 4 },
  buttonText: { color: c.accentInk, fontSize: 16, fontFamily: f.bold },
  history: { gap: 6 },
  historyName: { color: c.text, fontSize: 15, fontFamily: f.semi },
  historyCount: { color: c.text, fontSize: 18, fontFamily: f.display, fontVariant: ["tabular-nums"] },
  squares: { flexDirection: "row", flexWrap: "wrap", gap: 4 },
  square: { width: 14, height: 14, borderRadius: 4, backgroundColor: c.line },
  squareFull: { backgroundColor: c.accent },
  squarePart: { backgroundColor: c.dim },
});
