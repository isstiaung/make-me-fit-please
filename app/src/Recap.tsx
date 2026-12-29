// The week as one picture the person can send: how the days went, what the person trained, any records.
import * as Sharing from "expo-sharing";
import { useRef, type ElementRef } from "react";
import { Alert, StyleSheet, Text, View } from "react-native";
import { captureRef } from "react-native-view-shot";
import { duration } from "./clock";
import { api, type Recap as Data } from "./api";
import { describeSet } from "./chart";
import { fromKey } from "./dates";
import { c, f } from "./theme";
import { Icon, LoadNotice, Tap } from "./ui";
import { useAction } from "./useAction";
import { useLoad } from "./useLoad";
import { bodyWeight, distance, volume } from "./units";
import { say } from "./text";

const short = (key: string) => fromKey(key).toLocaleDateString(undefined, { day: "numeric", month: "long" });
const letter = (key: string) => fromKey(key).toLocaleDateString(undefined, { weekday: "narrow" });

export function RecapCard() {
  const { state, data, reload } = useLoad(api.recap);
  const picture = useRef<ElementRef<typeof View>>(null);
  const { busy, run } = useAction((message) => Alert.alert(say.recap.couldNotMakeThePicture, message));

  const share = () =>
    run(async () => {
      const uri = await captureRef(picture, { format: "png", quality: 1, result: "tmpfile" });
      await Sharing.shareAsync(uri, { mimeType: "image/png", dialogTitle: say.recap.shareYourWeek });
    });

  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>{say.recap.thisWeekAsAPicture}</Text>
      <LoadNotice state={state} onRetry={reload} compact />
      {data && (
        <>
          {/* Not collapsed away by Android, so it can be photographed exactly as drawn. */}
          <View ref={picture} collapsable={false} style={s.picture}>
            <Picture data={data} />
          </View>
          <Tap style={[s.button, busy && s.busy]} disabled={busy} onPress={share}>
            <Icon name="share-variant" size={18} color={c.accentInk} />
            <Text style={s.buttonText}>{say.recap.share}</Text>
          </Tap>
        </>
      )}
    </View>
  );
}

function Picture({ data }: { data: Data }) {
  const facts: { value: string; label: string }[] = [];
  if (data.sessions) facts.push({ value: String(data.sessions), label: data.sessions === 1 ? "session" : "sessions" });
  if (data.sets) facts.push({ value: String(data.sets), label: data.sets === 1 ? "set" : "sets" });
  if (data.volume_kg) facts.push({ value: volume(data.volume_kg), label: "lifted" });
  if (data.watch_km) facts.push({ value: distance(data.watch_km * 1000), label: say.recap.onFoot });
  else if (data.watch_minutes) facts.push({ value: duration(data.watch_minutes), label: say.recap.onTheWatch });
  if (data.weight_change_kg != null) {
    facts.push({ value: `${data.weight_change_kg > 0 ? "+" : ""}${bodyWeight(data.weight_change_kg)}`, label: say.recap.againstLastWeek });
  }
  const counted = data.days.filter((d) => d.status === "kept" || d.status === "miss").length;
  return (
    <>
      <Text style={s.week}>{say.recap.weekOf(short(data.week_start))}</Text>
      {data.practice ? (
        <Text style={s.hero}>{say.recap.practiceWeek}</Text>
      ) : (
        <Text style={s.hero}>
          {data.kept}
          <Text style={s.heroOf}>{say.recap.ofText(counted || 7)}</Text>
          <Text style={s.heroLabel}>{say.recap.daysKept}</Text>
        </Text>
      )}
      <View style={s.days}>
        {data.days.map((d) => (
          <View key={d.date} style={s.dayCol}>
            <Text style={s.dayLetter}>{letter(d.date)}</Text>
            <View style={[s.disc, d.status === "kept" && s.discKept, d.status === "miss" && s.discMiss, d.status === "off" && s.discOff, d.status === "practice" && s.discPractice]}>
              {d.status === "kept" && <Icon name="check-bold" size={14} color={c.accentInk} />}
              {d.status === "miss" && <Icon name="close-thick" size={12} color={c.bg} />}
              {d.status === "off" && <Icon name="minus" size={14} color={c.dim} />}
            </View>
          </View>
        ))}
      </View>
      {facts.length > 0 ? (
        <View style={s.facts}>
          {facts.slice(0, 4).map((x) => (
            <View key={x.label} style={s.fact}>
              <Text style={s.factValue}>{x.value}</Text>
              <Text style={s.factLabel}>{x.label}</Text>
            </View>
          ))}
        </View>
      ) : (
        <Text style={s.empty}>{say.recap.noTrainingRecordedYetThis}</Text>
      )}
      {data.records.slice(0, 2).map((r) => (
        <View key={r.exercise} style={s.record}>
          <Icon name="trophy" size={18} color={c.accent} />
          <Text style={s.recordText} numberOfLines={2}>
            {say.recap.aBestEver({ exercise: r.exercise, describeSet: describeSet(r.set) })}
          </Text>
        </View>
      ))}
      {data.streak > 1 && <Text style={s.streak}>{say.common.daysInARow(data.streak)}</Text>}
    </>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: c.card, borderRadius: 22, padding: 18, gap: 12 },
  cardTitle: { color: c.dim, fontSize: 14, fontFamily: f.semi },
  picture: { backgroundColor: c.bg, borderRadius: 18, padding: 22, gap: 14 },
  week: { color: c.dim, fontSize: 14, fontFamily: f.semi },
  hero: { color: c.accent, fontSize: 64, lineHeight: 64, fontFamily: f.display, fontVariant: ["tabular-nums"], paddingTop: 4 },
  heroOf: { color: c.text, fontSize: 40, fontFamily: f.display },
  heroLabel: { color: c.text, fontSize: 18, fontFamily: f.semi },
  days: { flexDirection: "row", justifyContent: "space-between" },
  dayCol: { alignItems: "center", gap: 5 },
  dayLetter: { color: c.dim, fontSize: 12, fontFamily: f.medium },
  disc: { width: 28, height: 28, borderRadius: 14, borderWidth: 2, borderColor: c.line, alignItems: "center", justifyContent: "center" },
  discKept: { backgroundColor: c.accent, borderColor: c.accent },
  discMiss: { backgroundColor: c.warn, borderColor: c.warn },
  discOff: { backgroundColor: c.line, borderColor: c.line },
  discPractice: { borderStyle: "dashed" },
  facts: { flexDirection: "row", flexWrap: "wrap", rowGap: 12 },
  fact: { width: "50%" },
  factValue: { color: c.text, fontSize: 34, lineHeight: 36, fontFamily: f.display, fontVariant: ["tabular-nums"] },
  factLabel: { color: c.dim, fontSize: 13, fontFamily: f.regular },
  empty: { color: c.dim, fontSize: 15, fontFamily: f.regular },
  record: { flexDirection: "row", alignItems: "center", gap: 8 },
  recordText: { color: c.text, fontSize: 15, fontFamily: f.semi, flex: 1 },
  streak: { color: c.accent, fontSize: 15, fontFamily: f.semi },
  button: { flexDirection: "row", gap: 8, backgroundColor: c.accent, borderRadius: 12, minHeight: 48, alignItems: "center", justifyContent: "center", paddingHorizontal: 18 },
  buttonText: { color: c.accentInk, fontSize: 16, fontFamily: f.bold },
  busy: { opacity: 0.5 },
});
