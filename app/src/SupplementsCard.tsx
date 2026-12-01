// Today's supplements on Home: each moment of the day, what is due then, and a tick for each.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { Day } from "./api";
import { c, f } from "./theme";
import { Icon, Tap } from "./ui";

const pad = (n: number) => String(n).padStart(2, "0");

export function SupplementsCard(props: {
  day: Day;
  onToggle: (moment: string, supplement: string, taken: boolean) => void;
  onTakeAll: (moment: string) => void;
  onEdit: () => void;
}) {
  const { day, onToggle, onTakeAll, onEdit } = props;
  const s2 = day.supplements;
  // A moment that is fully taken folds to one line; tapping it shows its ticks again, to undo one.
  const [shown, setShown] = useState<string | null>(null);
  if (!s2.moments.length) {
    return (
      <Tap style={s.card} onPress={onEdit} accessibilityRole="button">
        <Text style={s.cardTitle}>Supplements</Text>
        <Text style={s.body}>Nothing is due today. Tap to set up what you take and when.</Text>
      </Tap>
    );
  }
  return (
    <View style={s.card}>
      <View style={s.between}>
        <Text style={s.cardTitle}>Supplements</Text>
        <Text style={s.dim}>
          {s2.taken} of {s2.due}
        </Text>
      </View>
      {s2.moments.map((m, n) =>
        m.taken && shown !== m.key ? (
          <Tap key={m.key} style={[s.doneRow, n > 0 && s.rule]} onPress={() => setShown(m.key)} accessibilityRole="button" accessibilityLabel={`${m.label}, all taken. Show`}>
            <Icon name="check-circle" size={22} color={c.accent} />
            <Text style={[s.momentTitle, s.done]}>{m.label}</Text>
            <Text style={s.dim}>{m.items.length === 1 ? "taken" : `all ${m.items.length} taken`}</Text>
          </Tap>
        ) : (
        <View key={m.key} style={[s.moment, n > 0 && s.rule]}>
          <View style={s.between}>
            <Text style={[s.momentTitle, m.taken && s.done]}>
              {m.label}
              <Text style={s.time}>{`  ${pad(m.hour)}:${pad(m.minute)}`}</Text>
            </Text>
            {!m.taken && m.items.length > 1 && !day.locked && (
              <Tap style={s.all} onPress={() => onTakeAll(m.key)} accessibilityRole="button" accessibilityLabel={`Mark everything for ${m.label} as taken`}>
                <Text style={s.allText}>Take all</Text>
              </Tap>
            )}
          </View>
          {m.items.map((i) => (
            <Tap
              key={i.key}
              style={s.item}
              onPress={() => onToggle(m.key, i.key, !i.taken)}
              disabled={day.locked}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: i.taken }}
              accessibilityLabel={`${i.name}${i.dose ? `, ${i.dose}` : ""}`}
            >
              <Icon name={i.taken ? "check-circle" : "checkbox-blank-circle-outline"} size={26} color={i.taken ? c.accent : c.dim} />
              <Text style={[s.name, i.taken && s.done]}>{i.name}</Text>
              {!!i.dose && <Text style={s.dim}>{i.dose}</Text>}
            </Tap>
          ))}
        </View>
        ),
      )}
    </View>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: c.card, borderRadius: 22, padding: 18, gap: 10 },
  cardTitle: { color: c.dim, fontSize: 14, fontFamily: f.semi },
  body: { color: c.text, fontSize: 15, lineHeight: 22, fontFamily: f.regular },
  dim: { color: c.dim, fontSize: 13, fontFamily: f.regular },
  between: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 12, minHeight: 28 },
  moment: { gap: 2 },
  doneRow: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44 },
  rule: { borderTopColor: c.line, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10 },
  momentTitle: { color: c.text, fontSize: 16, fontFamily: f.semi, flex: 1 },
  time: { color: c.dim, fontSize: 13, fontFamily: f.medium, fontVariant: ["tabular-nums"] },
  all: { borderColor: c.line, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, minHeight: 36, justifyContent: "center" },
  allText: { color: c.text, fontSize: 14, fontFamily: f.semi },
  item: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48 },
  name: { color: c.text, fontSize: 16, fontFamily: f.medium, flex: 1 },
  done: { color: c.dim },
});
