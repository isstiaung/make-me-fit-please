// The one alarm a fast has: when it reaches its goal. A timer, like the rest between sets, not
// a daily reminder: it rings once and is not rebuilt by syncReminders.
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import type { Day } from "./api";
import { FAST_LINK } from "./links";
import { say } from "./text";

const PREFIX = "fast-goal:";
let armed: string | null = null;
/** For when the phone leaves its server; the alarm itself is cancelled with all the others. */
export const forgetFastAlarm = () => void (armed = null);

/** When a running fast reaches its goal, or null. */
export const goalAt = (fast: Pick<NonNullable<Day["fast"]>, "started_at" | "goal_hours">) =>
  new Date(Date.parse(fast.started_at) + fast.goal_hours * 3600_000);

/**
 * Keeps the goal alarm in step with the running fast: one alarm at its goal, none once it has
 * ended, been deleted, or passed its goal. Safe to call as often as the fast is loaded.
 */
export async function armFastAlarm(fast: Pick<NonNullable<Day["fast"]>, "id" | "started_at" | "goal_hours"> | null): Promise<void> {
  if (Platform.OS !== "android") return;
  const at = fast ? goalAt(fast) : null;
  const want = fast && at && at.getTime() > Date.now() + 5000 ? `${PREFIX}${fast.id}:${at.getTime()}` : null;
  if (!want) {
    // A goal alarm already shown is taken down once the fast has ended or been removed.
    const shown = await Notifications.getPresentedNotificationsAsync();
    await Promise.all(shown.filter((n) => n.request.identifier.startsWith(PREFIX)).map((n) => Notifications.dismissNotificationAsync(n.request.identifier).catch(() => {})));
  }
  if (want === armed) return;
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(
    scheduled
      .filter((n) => n.identifier.startsWith(PREFIX) && n.identifier !== want)
      .map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier).catch(() => {})),
  );
  if (want && fast && at && !scheduled.some((n) => n.identifier === want)) {
    await Notifications.scheduleNotificationAsync({
      identifier: want,
      content: {
        title: say.fastAlarm.hoursFasted(fast.goal_hours),
        body: say.fastAlarm.youReachedYourGoalEnd,
        data: { go: FAST_LINK },
      },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at, channelId: "anchors" },
    });
  }
  armed = want;
}
