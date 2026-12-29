// How things move: one set of speeds and curves, whether the phone asks for less motion, and the
// light buzz. Movement is only ever `transform` and `opacity`, which the phone animates by itself.
import * as Haptics from "expo-haptics";
import { AccessibilityInfo, Easing, Platform } from "react-native";
import { makeStore } from "./store";

/** Milliseconds. Leaving is quicker than arriving: the person has already decided. */
export const ms = { press: 120, bar: 200, fill: 250, sheetIn: 250, sheetOut: 180, photo: 450 };

export const ease = {
  /** Something arriving, leaving or answering a touch. */
  out: Easing.bezier(0.23, 1, 0.32, 1),
  /** Something already on screen changing into something else. */
  inOut: Easing.bezier(0.77, 0, 0.175, 1),
  /** A sheet. */
  sheet: Easing.bezier(0.32, 0.72, 0, 1),
};

const reduced = makeStore(false);
AccessibilityInfo.isReduceMotionEnabled().then(reduced.set, () => {});
AccessibilityInfo.addEventListener("reduceMotionChanged", reduced.set);

/** The phone is set to remove animations: fade or change at once, never move. */
export const useReducedMotion = reduced.use;

/** A light buzz for something just done, always next to something seen. Follows the phone's own touch feedback setting. */
export function tick() {
  if (Platform.OS === "android") Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Confirm).catch(() => {});
}
