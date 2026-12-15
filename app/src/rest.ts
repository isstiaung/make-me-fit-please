// The rest timer between sets. Held outside React so the Train screen's floating bar and
// the set rows share one timer, and so it survives switching tabs mid-rest.
import * as Notifications from "expo-notifications";
import { useSyncExternalStore } from "react";
import { Platform, Vibration } from "react-native";

type Rest = { endsAt: number; total: number; label: string } | null;

let rest: Rest = null;
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const REST_ID = "rest";

function arm() {
  if (timer) clearTimeout(timer);
  timer = null;
  if (Platform.OS === "android") Notifications.cancelScheduledNotificationAsync(REST_ID).catch(() => {});
  if (!rest) return;
  const ms = rest.endsAt - Date.now();
  timer = setTimeout(() => {
    Vibration.vibrate([0, 400, 200, 400]);
    rest = null;
    emit();
  }, Math.max(0, ms));
  // A notification as well, so the end of the rest is noticed with the screen off.
  if (Platform.OS === "android" && ms > 3000) {
    Notifications.scheduleNotificationAsync({
      identifier: REST_ID,
      content: { title: "Rest over", body: rest.label },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(rest.endsAt), channelId: "anchors" },
    }).catch(() => {});
  }
}

export function startRest(seconds: number, label: string) {
  if (seconds <= 0) return;
  rest = { endsAt: Date.now() + seconds * 1000, total: seconds, label };
  arm();
  emit();
}

export function adjustRest(bySeconds: number) {
  if (!rest) return;
  const endsAt = Math.max(Date.now() + 1000, rest.endsAt + bySeconds * 1000);
  rest = { ...rest, endsAt, total: Math.max(rest.total + bySeconds, 1) };
  arm();
  emit();
}

/** Changes what the rest says comes next, keeping its time. */
export function relabelRest(label: string) {
  if (!rest || rest.label === label) return;
  rest = { ...rest, label };
  arm();
  emit();
}

export function stopRest() {
  rest = null;
  arm();
  emit();
}

export function useRest(): Rest {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => rest,
  );
}
