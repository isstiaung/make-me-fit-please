// Leaving a server: everything the phone kept for it goes, so its reminders do not go on ringing
// and nothing of it is shown, or sent, to the next one. Progress photos stay: they are only here.
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { disconnect } from "./connection";
import { forgetLibrary } from "./exerciseLibrary";
import { forgetFastAlarm } from "./fastAlarm";
import { running } from "./liveWorkout";
import { forgetReminders } from "./notifications";
import { stopTimer } from "./rest";
import { forgetSupplements, syncReminders } from "./supplementReminders";
import { clearWidget } from "./widget/task-handler";
import { forgetWorkouts } from "./workoutSync";

export async function leaveServer(): Promise<void> {
  // First, so the screens that schedule reminders are gone before the reminders are cleared.
  await disconnect();
  forgetWorkouts();
  stopTimer();
  running.set(null);
  forgetLibrary();
  forgetReminders();
  forgetSupplements();
  forgetFastAlarm();
  clearWidget();
  if (Platform.OS !== "android") return;
  // In turn with any rebuild still running, which stops by itself once the server is gone.
  await syncReminders(null);
  await Notifications.dismissAllNotificationsAsync().catch(() => {});
}
