// The fasting timer: start a fast with a goal, watch it count down, end it when you eat.
// Fasting is separate from the day: it never changes closing, the streak or the stake.
// The rules are in worker/src/fasting.ts.
import { useEffect, useState } from "react";
import { Alert, StyleSheet, Text, View } from "react-native";
import Svg, { Circle } from "react-native-svg";
import { api, type Fast, type Fasting } from "./api";
import { useDay } from "./DayContext";
import { armFastAlarm, goalAt } from "./fastAlarm";
import { fastProgress, hms } from "./fastMath";
import { useSecondsSince } from "./clock";
import { c, f } from "./theme";
import { Icon, LoadNotice, Tap } from "./ui";
import { useAction } from "./useAction";
import { useLoad } from "./useLoad";
import { say } from "./text";

type RunningFast = Pick<Fast, "id" | "started_at" | "goal_hours">;

export const GOALS = [12, 14, 16, 18, 20, 24];

/** "16.5 h" */
const hours = (n: number) => `${Math.round(n * 10) / 10} h`;
const clockTime = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const dayName = (iso: string) => {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "today";
  if (d.toDateString() === yesterday.toDateString()) return "yesterday";
  return d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
};

function Ring({ share, size, children }: { share: number; size: number; children: React.ReactNode }) {
  const stroke = Math.round(size / 14);
  const r = (size - stroke) / 2;
  const around = 2 * Math.PI * r;
  return (
    <View style={{ width: size, height: size }}>
      <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={c.line} strokeWidth={stroke} fill="none" />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={c.accent}
          strokeWidth={stroke}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${around} ${around}`}
          strokeDashoffset={around * (1 - share)}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </Svg>
      <View style={[StyleSheet.absoluteFill, s.ringInner]}>{children}</View>
    </View>
  );
}

/** The running fast's countdown. `compact` is the Home version: the ring, the time left and End. */
function Running({ fast, compact, onEnd, onEdit, busy }: { fast: RunningFast; compact?: boolean; onEnd: () => void; onEdit: (body: { started_at?: string; goal_hours?: number }) => void; busy: boolean }) {
  const elapsedNow = useSecondsSince(Date.parse(fast.started_at));
  const p = fastProgress(fast, Date.parse(fast.started_at) + elapsedNow * 1000);
  const moveStart = (minutes: number) => {
    const next = Date.parse(fast.started_at) + minutes * 60_000;
    if (next > Date.now()) return;
    onEdit({ started_at: new Date(next).toISOString() });
  };
  return (
    <View style={compact ? s.runningCompact : s.running}>
      <Ring share={p.share} size={compact ? 92 : 210}>
        {compact ? (
          <Text style={s.ringPctSmall}>{Math.floor(p.share * 100)}%</Text>
        ) : (
          <>
            <Text style={s.ringLabel}>{p.reached ? say.fasting.goalReached : say.fasting.left}</Text>
            <Text style={s.ringTime}>{p.reached ? `+${hms(p.over)}` : hms(p.left)}</Text>
            <Text style={s.ringSub}>{say.fasting.fasted(hms(p.elapsed))}</Text>
          </>
        )}
      </Ring>
      <View style={compact ? s.flex : s.runningInfo}>
        {compact && (
          <>
            <Text style={s.compactTitle}>{p.reached ? say.fasting.fastGoalReached : say.fasting.toGo(hms(p.left))}</Text>
            <Text style={s.dim}>
              {say.fasting.ofHEnds({ elapsed: hms(p.elapsed), goalHours: fast.goal_hours, clockTime: clockTime(goalAt(fast).toISOString()) })}
            </Text>
          </>
        )}
        {!compact && (
          <>
            <Text style={s.dim}>
              {say.fasting.startedGoalAt({ clockTime: clockTime(fast.started_at), startedAt: dayName(fast.started_at), clockTime2: clockTime(goalAt(fast).toISOString()), toISOString: dayName(goalAt(fast).toISOString()) })}
            </Text>
            <View style={s.adjustRow}>
              <Text style={[s.dim, s.flex]}>{say.fasting.startedEarlierOrLater}</Text>
              <Tap style={s.step} onPress={() => moveStart(-30)} disabled={busy} accessibilityLabel={say.fasting.start30MinutesEarlier}>
                <Text style={s.stepText}>{say.fasting.n30m}</Text>
              </Tap>
              <Tap style={s.step} onPress={() => moveStart(30)} disabled={busy} accessibilityLabel={say.fasting.start30MinutesLater}>
                <Text style={s.stepText}>{say.fasting.n30m2}</Text>
              </Tap>
            </View>
            <GoalChips value={fast.goal_hours} onPick={(g) => onEdit({ goal_hours: g })} disabled={busy} />
          </>
        )}
        <Tap style={[s.endButton, compact && s.endCompact, busy && s.faded]} onPress={onEnd} disabled={busy} accessibilityRole="button">
          <Icon name="silverware-fork-knife" size={18} color={c.accentInk} />
          <Text style={s.endText}>{say.fasting.endFast}</Text>
        </Tap>
      </View>
    </View>
  );
}

function GoalChips({ value, onPick, disabled }: { value: number; onPick: (g: number) => void; disabled?: boolean }) {
  return (
    <View style={s.chips}>
      {GOALS.map((g) => (
        <Tap key={g} style={[s.chip, g === value && s.chipOn]} onPress={() => onPick(g)} disabled={disabled} accessibilityRole="button" accessibilityState={{ selected: g === value }}>
          <Text style={[s.chipText, g === value && s.chipTextOn]}>{say.fasting.h(g)}</Text>
        </Tap>
      ))}
    </View>
  );
}

/**
 * The fasting card. On Eat it is always there: start a fast, the countdown, the last fasts. On
 * Home (`compact`) it shows only while a fast runs.
 */
export function FastingCard({ compact }: { compact?: boolean }) {
  const { day, reload: reloadDay } = useDay();
  const running = day?.fast ?? null;
  // Loaded once and then kept in step: by each action's reply, and by a quiet reload when the
  // day says something else is running (a change made from the other card or another time).
  const load = useLoad(api.fasting, "fasting");
  const runningKey = running ? `${running.id}:${running.started_at}:${running.goal_hours}` : "none";
  const shownKey = load.data ? (load.data.current ? `${load.data.current.id}:${load.data.current.started_at}:${load.data.current.goal_hours}` : "none") : null;
  const { reload } = load;
  useEffect(() => {
    if (shownKey !== null && shownKey !== runningKey) reload();
    // Only when the day's view of the running fast changes; reloading answers it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runningKey]);
  const action = useAction((message) => Alert.alert(say.fasting.fasting, message));
  const [goal, setGoal] = useState<number | null>(null);
  const data = load.data;

  // The goal alarm follows whatever the backend says is running.
  useEffect(() => {
    if (data) armFastAlarm(data.current).catch(() => {});
  }, [data]);

  const act = (call: () => Promise<Fasting>) =>
    action.run(async () => {
      const next = await call();
      await load.run(async () => next);
      armFastAlarm(next.current).catch(() => {});
      reloadDay();
    });

  if (compact && !running) return null;
  // The day already says what is running, so the countdown never waits for the list of past fasts.
  const current: RunningFast | null = data ? data.current : running;

  if (compact) {
    if (!current) return null;
    return (
      <View style={s.card}>
        <Running fast={current} compact busy={action.busy} onEnd={() => act(() => api.endFast(current.id))} onEdit={(body) => act(() => api.editFast(current.id, body))} />
      </View>
    );
  }

  const chosen = goal ?? data?.next_goal ?? 16;
  return (
    <View style={s.card}>
      <View style={s.headRow}>
        <Icon name="timer-sand" size={20} color={c.accent} />
        <Text style={[s.cardTitle, s.flex]}>{say.fasting.fasting}</Text>
        {data?.week.fasts ? (
          <Text style={s.dim}>
            {say.fasting.ofThisWeek({ reached: data.week.reached, fasts: data.week.fasts })}
          </Text>
        ) : null}
      </View>
      {!(current && load.state.status === "loading") && <LoadNotice state={load.state} onRetry={load.reload} compact />}
      {current ? (
        <>
          <Running fast={current} busy={action.busy} onEnd={() => act(() => api.endFast(current.id))} onEdit={(body) => act(() => api.editFast(current.id, body))} />
          <Tap
            style={s.discard}
            disabled={action.busy}
            onPress={() =>
              Alert.alert(say.fasting.discardThisFast, say.fasting.itIsRemovedNotSaved, [
                { text: say.common.keepIt, style: "cancel" },
                { text: say.fasting.discard, style: "destructive", onPress: () => act(() => api.deleteFast(current.id)) },
              ])
            }
          >
            <Text style={s.discardText}>{say.fasting.discardThisFast2}</Text>
          </Tap>
        </>
      ) : data ? (
        <>
          {!data.recent.length && <Text style={s.dim}>{say.fasting.startWhenYouFinishEating}</Text>}
          <GoalChips value={chosen} onPick={setGoal} disabled={action.busy} />
          <Tap style={[s.startButton, action.busy && s.faded]} onPress={() => act(() => api.startFast(chosen))} disabled={action.busy} accessibilityRole="button">
            <Icon name="play" size={20} color={c.accentInk} />
            <Text style={s.endText}>{say.fasting.startHourFast({ test: /^(8|11|18)/.test(String(chosen)), chosen })}</Text>
          </Tap>
        </>
      ) : null}
      {data && data.recent.length > 0 && (
        <View style={s.history}>
          {data.recent.slice(0, 5).map((r) => (
            <Tap
              key={r.id}
              style={s.historyRow}
              onLongPress={() =>
                Alert.alert(say.fasting.deleteThisFast, say.fasting.from({ hours: hours(r.hours), clockTime: clockTime(r.started_at), startedAt: dayName(r.started_at) }), [
                  { text: say.fasting.keep, style: "cancel" },
                  { text: say.fasting.deleteText, style: "destructive", onPress: () => act(() => api.deleteFast(r.id)) },
                ])
              }
              accessibilityHint={say.fasting.holdToDelete}
            >
              <Icon name={r.reached ? "check-circle" : "circle-outline"} size={18} color={r.reached ? c.accent : c.dim} />
              <Text style={[s.historyText, s.flex]}>
                {say.fasting.to({ startedAt: dayName(r.started_at)[0].toUpperCase() + dayName(r.started_at).slice(1), clockTime: clockTime(r.started_at), clockTime2: clockTime(r.ended_at!) })}
              </Text>
              <Text style={s.historyHours}>
                {hours(r.hours)}
                <Text style={s.dim}> / {r.goal_hours}</Text>
              </Text>
            </Tap>
          ))}
          {data.longest_hours != null && <Text style={s.dim}>{say.fasting.longest({ longest: hours(data.longest_hours), average: data.week.average_hours == null ? null : hours(data.week.average_hours) })}</Text>}
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  faded: { opacity: 0.6 },
  card: { backgroundColor: c.card, borderRadius: 22, padding: 18, gap: 12 },
  headRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  cardTitle: { color: c.dim, fontSize: 14, fontFamily: f.semi },
  dim: { color: c.dim, fontSize: 13, lineHeight: 18, fontFamily: f.regular },
  running: { alignItems: "center", gap: 14 },
  runningCompact: { flexDirection: "row", alignItems: "center", gap: 16 },
  runningInfo: { alignSelf: "stretch", gap: 12 },
  ringInner: { alignItems: "center", justifyContent: "center" },
  ringLabel: { color: c.dim, fontSize: 14, fontFamily: f.semi },
  ringTime: { color: c.text, fontSize: 44, lineHeight: 48, fontFamily: f.display, fontVariant: ["tabular-nums"] },
  ringSub: { color: c.dim, fontSize: 13, fontFamily: f.medium, fontVariant: ["tabular-nums"] },
  ringPctSmall: { color: c.text, fontSize: 22, fontFamily: f.display },
  compactTitle: { color: c.text, fontSize: 22, lineHeight: 26, fontFamily: f.display, fontVariant: ["tabular-nums"] },
  adjustRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  step: { minHeight: 40, minWidth: 56, borderRadius: 10, borderColor: c.line, borderWidth: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 8 },
  stepText: { color: c.text, fontSize: 14, fontFamily: f.semi },
  chips: { flexDirection: "row", gap: 6 },
  chip: { flex: 1, minHeight: 40, paddingHorizontal: 2, borderRadius: 12, borderColor: c.line, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  chipOn: { backgroundColor: c.accent, borderColor: c.accent },
  chipText: { color: c.text, fontSize: 15, fontFamily: f.semi },
  chipTextOn: { color: c.accentInk },
  startButton: { flexDirection: "row", gap: 8, backgroundColor: c.accent, borderRadius: 16, minHeight: 54, alignItems: "center", justifyContent: "center" },
  endButton: { flexDirection: "row", gap: 8, backgroundColor: c.accent, borderRadius: 16, minHeight: 52, alignItems: "center", justifyContent: "center" },
  endCompact: { minHeight: 40, marginTop: 6, alignSelf: "flex-start", paddingHorizontal: 16 },
  endText: { color: c.accentInk, fontSize: 16, fontFamily: f.bold },
  discard: { alignSelf: "center", minHeight: 40, justifyContent: "center", paddingHorizontal: 12 },
  discardText: { color: c.dim, fontSize: 14, fontFamily: f.semi },
  history: { gap: 2, borderTopColor: c.line, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 8 },
  historyRow: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 40 },
  historyText: { color: c.text, fontSize: 14, fontFamily: f.medium },
  historyHours: { color: c.text, fontSize: 15, fontFamily: f.bold, fontVariant: ["tabular-nums"] },
});
