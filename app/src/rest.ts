// Keeps a workout's timer going (the set under way, or the rest after it) outside React, so it
// survives closing the workout or looking at another tab. The rules are in timer.ts; this is the
// part that needs a clock, the buzz and a notification.
import * as Notifications from "expo-notifications";
import { Platform, Vibration } from "react-native";
import { makeStore } from "./store";
import { IDLE_TIMER, timerReducer, type Timer, type TimerEvent } from "./timer";
import { say } from "./text";

const timer = makeStore<Timer>(IDLE_TIMER);
const REST_ID = "rest";
let alarm: ReturnType<typeof setTimeout> | null = null;

function send(event: TimerEvent) {
  const before = timer.get();
  const after = timerReducer(before, event);
  if (after === before) return;
  if (before.kind === "rest" || after.kind === "rest") arm(after);
  timer.set(after);
}

/** The buzz and the notification at the end of a rest; neither when there is no rest. */
function arm(next: Timer) {
  if (alarm) clearTimeout(alarm);
  alarm = null;
  if (Platform.OS === "android") Notifications.cancelScheduledNotificationAsync(REST_ID).catch(() => {});
  if (next.kind !== "rest") return;
  const ms = next.endsAt - Date.now();
  alarm = setTimeout(() => {
    // Android holds this back while the app is away. By then the notification has said it, and a
    // buzz on coming back would mark nothing.
    if (Date.now() - next.endsAt < 2000) Vibration.vibrate([0, 400, 200, 400]);
    send({ type: "restEnded" });
  }, Math.max(0, ms));
  // A notification as well, so the end of the rest is noticed with the screen off.
  if (Platform.OS === "android" && ms > 3000) {
    Notifications.scheduleNotificationAsync({
      identifier: REST_ID,
      content: { title: say.rest.restOver, body: next.label },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(next.endsAt), channelId: "anchors" },
    }).catch(() => {});
  }
}

/** Starts timing a set. Any rest is over. */
export const startSet = (key: string) => send({ type: "setStarted", key, now: Date.now() });
/** Stops timing a set. A rest that is running carries on. */
export const endSet = () => send({ type: "setEnded" });
/** Starts a rest in place of whatever was being timed. */
export const startRest = (seconds: number, label: string) => send({ type: "restStarted", seconds, label, now: Date.now() });
export const adjustRest = (by: number) => send({ type: "restAdjusted", by, now: Date.now() });
/** Changes what the rest says comes next, keeping its time. */
export const relabelRest = (label: string) => send({ type: "restRelabelled", label });
export const stopRest = () => send({ type: "restEnded" });
/** Stops everything, for when the workout ends. */
export const stopTimer = () => send({ type: "stopped" });

export const useTimer = timer.use;
export function useRest() {
  const now = timer.use();
  return now.kind === "rest" ? now : null;
}
