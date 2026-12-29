import * as IntentLauncher from "expo-intent-launcher";
import { Linking, Platform } from "react-native";
import { say } from "./text";

/**
 * Opens the phone's Clock app with a repeating alarm filled in. A Clock alarm is the one
 * thing that rings through silent mode and Do Not Disturb and keeps ringing until dismissed,
 * which no notification can promise. The alarm then belongs to the Clock app: it is changed
 * or removed there, not here.
 */
export async function setPhoneAlarm(hour: number, minute: number): Promise<boolean> {
  if (Platform.OS !== "android") return false;
  try {
    await IntentLauncher.startActivityAsync("android.intent.action.SET_ALARM", {
      extra: {
        "android.intent.extra.alarm.HOUR": hour,
        "android.intent.extra.alarm.MINUTES": minute,
        "android.intent.extra.alarm.MESSAGE": say.alarm.upWeighIn,
        // Sunday is 1 in Android's calendar; every day of the week.
        "android.intent.extra.alarm.DAYS": [1, 2, 3, 4, 5, 6, 7],
        // Show the Clock app so the alarm can be checked and the repeat days confirmed.
        "android.intent.extra.alarm.SKIP_UI": false,
      },
    });
    return true;
  } catch {
    return false;
  }
}

/** This app's page in system settings, where the wake-up alarm can be allowed through Do Not Disturb. */
export const openAppSettings = () => Linking.openSettings();
