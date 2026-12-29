// "Do the minimum": the whole emergency floor in one card, for the day when nothing else is
// going to happen. Weigh in, three protein ticks, a ten-minute circuit, close.
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { Day } from "./api";
import { CIRCUIT, CIRCUIT_SECONDS, circuitLeft, circuitState, minimum, minimumStage } from "./minimum";
import { c, f } from "./theme";
import { Icon, Tap } from "./ui";
import { bodyWeight } from "./units";
import { say } from "./text";

/** What is still to do, by stage. A blocked floor shows the backend's own reason. */
const NEXT: Partial<Record<ReturnType<typeof minimumStage>, string>> = {
  weigh_in: say.minimumDay.weighInFirst,
  protein: say.minimumDay.tickTheProteinItemsNext,
  circuit: say.minimumDay.finishTheCircuitThenClose,
};

// Kept outside the component so the clock survives a look at another tab.
const started = new Map<string, number>();
const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

export function MinimumDay(props: { day: Day; isToday: boolean; onTick: (key: string) => void; onClose: () => void }) {
  const { day, onTick, onClose } = props;
  const m = minimum(day, props.isToday, new Date().getHours());
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(Date.now());
  const startedAt = started.get(day.date) ?? null;
  const left = circuitLeft(startedAt, now);
  const circuit = circuitState(startedAt, now);
  const running = circuit === "running";
  const circuitDone = circuit === "done";
  const stage = minimumStage(m, circuit);

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    activateKeepAwakeAsync("minimum").catch(() => {});
    return () => {
      clearInterval(timer);
      deactivateKeepAwake("minimum").catch(() => {});
    };
  }, [running]);

  if (stage === "hidden") return null;
  if (!open) {
    return (
      <Tap style={s.closed} onPress={() => setOpen(true)} accessibilityRole="button">
        <Icon name="lightning-bolt" size={22} color={c.accent} />
        <View style={s.flex}>
          <Text style={s.title}>{say.minimumDay.notTodayDoTheMinimum}</Text>
          <Text style={s.dim}>{say.minimumDay.about15MinutesAndThe}</Text>
        </View>
        <Icon name="chevron-down" size={22} color={c.dim} />
      </Tap>
    );
  }

  const unticked = day.checklist.filter((i) => !i.done);
  const ticksDone = m.ticks >= m.ticksNeeded;
  return (
    <View style={s.card}>
      <Tap style={s.head} onPress={() => setOpen(false)} accessibilityRole="button" accessibilityLabel={say.minimumDay.hideTheMinimumDay}>
        <Text style={[s.title, s.flex]}>{say.minimumDay.theMinimumDay}</Text>
        <Icon name="chevron-up" size={22} color={c.dim} />
      </Tap>
      <Text style={s.dim}>
        {say.minimumDay.threeThingsThenCloseThe(m.floorsLeft)}
      </Text>

      <Step done={m.weighed} title={say.common.weighIn} detail={m.weighed ? bodyWeight(day.weight_kg!) : say.minimumDay.theWeighInCardIs} />

      <Step done={ticksDone} title={say.minimumDay.proteinItems(m.ticksNeeded)} detail={say.minimumDay.ofTicked({ ticks: Math.min(m.ticks, m.ticksNeeded), ticksNeeded: m.ticksNeeded })}>
        {!ticksDone && (
          <View style={s.chips}>
            {unticked.map((i) => (
              <Tap key={i.key} style={s.chip} onPress={() => onTick(i.key)} accessibilityRole="button" accessibilityLabel={say.minimumDay.tick(i.label)}>
                <Text style={s.chipText}>{i.label}</Text>
              </Tap>
            ))}
          </View>
        )}
      </Step>

      <Step done={circuitDone} title={say.minimumDay.n10MinuteCircuit} detail={circuitDone ? say.common.done : say.minimumDay.roundsOfTheListBelow}>
        {!circuitDone && (
          <>
            <Text style={s.list}>{CIRCUIT.join("  ·  ")}</Text>
            {running ? (
              <View style={s.timer} accessibilityLiveRegion="none">
                <Text style={s.time}>{clock(left)}</Text>
                <View style={s.track}>
                  <View style={[s.fill, { width: `${((CIRCUIT_SECONDS - left) / CIRCUIT_SECONDS) * 100}%` }]} />
                </View>
              </View>
            ) : (
              <Tap
                style={s.ghost}
                onPress={() => {
                  started.set(day.date, Date.now());
                  setNow(Date.now());
                }}
              >
                <Icon name="play" size={18} color={c.text} />
                <Text style={s.ghostText}>{say.minimumDay.startThe10Minutes}</Text>
              </Tap>
            )}
          </>
        )}
      </Step>

      <Tap style={[s.button, stage !== "ready" && s.buttonOff]} disabled={stage !== "ready"} onPress={onClose}>
        <Text style={s.buttonText}>{say.minimumDay.closeAsAnEmergencyFloor}</Text>
      </Tap>
      {stage !== "ready" && <Text style={s.dim}>{NEXT[stage] ?? m.blockedBy}</Text>}
    </View>
  );
}

function Step(props: { done: boolean; title: string; detail: string; children?: React.ReactNode }) {
  return (
    <View style={s.step}>
      <View style={[s.mark, props.done && s.markDone]}>{props.done && <Icon name="check-bold" size={14} color={c.accentInk} />}</View>
      <View style={s.stepBody}>
        <Text style={[s.stepTitle, props.done && s.stepTitleDone]}>{props.title}</Text>
        <Text style={s.dim}>{props.detail}</Text>
        {props.children}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  closed: { flexDirection: "row", alignItems: "center", gap: 12, borderColor: c.line, borderWidth: 1, borderRadius: 22, padding: 16 },
  card: { backgroundColor: c.card, borderRadius: 22, padding: 18, gap: 12 },
  head: { flexDirection: "row", alignItems: "center", minHeight: 28 },
  title: { color: c.text, fontSize: 17, fontFamily: f.semi },
  dim: { color: c.dim, fontSize: 13, lineHeight: 18, fontFamily: f.regular },
  step: { flexDirection: "row", gap: 12 },
  stepBody: { flex: 1, gap: 6 },
  mark: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: c.line, alignItems: "center", justifyContent: "center", marginTop: 1 },
  markDone: { backgroundColor: c.accent, borderColor: c.accent },
  stepTitle: { color: c.text, fontSize: 16, fontFamily: f.semi },
  stepTitleDone: { color: c.dim },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { borderColor: c.line, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, minHeight: 44, justifyContent: "center" },
  chipText: { color: c.text, fontSize: 14, fontFamily: f.medium },
  list: { color: c.text, fontSize: 14, lineHeight: 21, fontFamily: f.regular },
  timer: { gap: 8 },
  time: { color: c.accent, fontSize: 56, lineHeight: 58, fontFamily: f.display, fontVariant: ["tabular-nums"] },
  track: { height: 6, borderRadius: 3, backgroundColor: c.line, overflow: "hidden" },
  fill: { height: 6, borderRadius: 3, backgroundColor: c.accent },
  ghost: { flexDirection: "row", gap: 8, borderColor: c.line, borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, minHeight: 44, alignItems: "center", alignSelf: "flex-start" },
  ghostText: { color: c.text, fontSize: 15, fontFamily: f.semi },
  button: { backgroundColor: c.accent, borderRadius: 12, minHeight: 48, alignItems: "center", justifyContent: "center", paddingHorizontal: 18 },
  buttonOff: { opacity: 0.35 },
  buttonText: { color: c.accentInk, fontSize: 16, fontFamily: f.bold },
});
