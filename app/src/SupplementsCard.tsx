// Today's supplements on Home: each moment of the day, what is due then, and a tick for each.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { Day, DoseStatus } from "./api";
import { c, f } from "./theme";
import { Icon, Tap } from "./ui";
import { say } from "./text";

const pad = (n: number) => String(n).padStart(2, "0");

export function SupplementsCard(props: {
  day: Day;
  /** Sets one supplement, or with none named everything in the moment, to taken, skipped or neither. */
  onSet: (moment: string, supplement: string | undefined, status: DoseStatus) => void;
  onEdit: () => void;
}) {
  const { day, onSet, onEdit } = props;
  const s2 = day.supplements;
  // A moment that is fully answered folds to one line; tapping it shows its rows again, to change one.
  const [shown, setShown] = useState<string | null>(null);
  if (!s2.moments.length) {
    return (
      <Tap style={s.card} onPress={onEdit} accessibilityRole="button">
        <Text style={s.cardTitle}>{say.common.supplements}</Text>
        <Text style={s.body}>{say.supplementsCard.nothingIsDueTodayTap}</Text>
      </Tap>
    );
  }
  return (
    <View style={s.card}>
      <View style={s.between}>
        <Text style={s.cardTitle}>{say.common.supplements}</Text>
        <Text style={s.dim}>
          {say.supplementsCard.ofText({ taken: s2.taken, due: s2.due, skipped: s2.skipped })}
        </Text>
      </View>
      {s2.moments.map((m, n) => {
        const skipped = m.items.filter((i) => i.skipped).length;
        return m.answered && shown !== m.key ? (
          <Tap key={m.key} style={[s.doneRow, n > 0 && s.rule]} onPress={() => setShown(m.key)} accessibilityRole="button" accessibilityLabel={say.supplementsCard.answeredShow(m.label)}>
            <Icon name={m.taken ? "check-circle" : "minus-circle-outline"} size={22} color={m.taken ? c.accent : c.dim} />
            <Text style={[s.momentTitle, s.done]}>{m.label}</Text>
            <Text style={s.dim}>
              {m.taken ? (m.items.length === 1 ? "taken" : say.supplementsCard.allTaken(m.items.length)) : skipped === m.items.length ? "skipped" : say.supplementsCard.takenSkipped({ items: m.items.length - skipped, skipped })}
            </Text>
          </Tap>
        ) : (
          <View key={m.key} style={[s.moment, n > 0 && s.rule]}>
            <View style={s.between}>
              <Text style={[s.momentTitle, m.answered && s.done]}>
                {m.label}
                <Text style={s.time}>{`  ${pad(m.hour)}:${pad(m.minute)}`}</Text>
              </Text>
              {!m.answered && m.items.length > 1 && !day.locked && (
                <Tap style={s.all} onPress={() => onSet(m.key, undefined, "taken")} accessibilityRole="button" accessibilityLabel={say.supplementsCard.markEverythingForAsTaken(m.label)}>
                  <Text style={s.allText}>{say.supplementsCard.takeAll}</Text>
                </Tap>
              )}
            </View>
            {m.items.map((i) => (
              <View key={i.key} style={s.itemRow}>
                <Tap
                  style={s.item}
                  onPress={() => onSet(m.key, i.key, i.taken || i.skipped ? "none" : "taken")}
                  disabled={day.locked}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: i.taken }}
                  accessibilityLabel={say.supplementsCard.nameAndDoseAndSkipped({ name: i.name, dose: i.dose, skipped: i.skipped })}
                >
                  <Icon
                    name={i.taken ? "check-circle" : i.skipped ? "minus-circle-outline" : "checkbox-blank-circle-outline"}
                    size={26}
                    color={i.taken ? c.accent : c.dim}
                  />
                  {/* The dose is under the name, not beside it: beside, a long one leaves the name no room. */}
                  <View style={s.names}>
                    <Text style={[s.name, (i.taken || i.skipped) && s.done]}>{i.name}</Text>
                    {(!!i.dose || i.skipped) && <Text style={s.dim}>{i.skipped ? say.supplementsCard.skippedToday : i.dose}</Text>}
                  </View>
                </Tap>
                {!i.taken && !i.skipped && !day.locked && (
                  <Tap style={s.skip} onPress={() => onSet(m.key, i.key, "skipped")} accessibilityRole="button" accessibilityLabel={say.supplementsCard.skipToday(i.name)}>
                    <Text style={s.skipText}>{say.common.skip}</Text>
                  </Tap>
                )}
              </View>
            ))}
          </View>
        );
      })}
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
  itemRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  item: { flex: 1, flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48 },
  skip: { minHeight: 44, minWidth: 56, paddingHorizontal: 10, alignItems: "center", justifyContent: "center" },
  skipText: { color: c.dim, fontSize: 14, fontFamily: f.semi },
  names: { flex: 1, paddingVertical: 4 },
  name: { color: c.text, fontSize: 16, fontFamily: f.medium },
  done: { color: c.dim },
});
