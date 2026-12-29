// The camera that reads the connect code, on Android. It is the app's own small module in
// modules/code-scanner, because the usual ones use Google's ML Kit, which reports to Google.
import { requireNativeView } from "expo";
import { useCallback, useEffect, useState } from "react";
import { AppState, PermissionsAndroid, StyleSheet, type ViewProps } from "react-native";

/** Whether the app may use the camera: yes, not yet, or only by a change in the phone's settings. */
export type CameraAccess = "yes" | "ask" | "settings";

const CAMERA = PermissionsAndroid.PERMISSIONS.CAMERA;

/** Null until the phone has answered. */
export function useCameraAccess(): [CameraAccess | null, () => void] {
  const [access, setAccess] = useState<CameraAccess | null>(null);
  useEffect(() => {
    const look = () =>
      void PermissionsAndroid.check(CAMERA).then(
        (yes) => setAccess((was) => (yes ? "yes" : was === "settings" ? was : "ask")),
        () => setAccess("ask"),
      );
    look();
    // Back from the phone's settings.
    const back = AppState.addEventListener("change", (state) => state === "active" && look());
    return () => back.remove();
  }, []);
  const ask = useCallback(
    () =>
      void PermissionsAndroid.request(CAMERA).then(
        (answer) => setAccess(answer === "granted" ? "yes" : answer === "never_ask_again" ? "settings" : "ask"),
        () => setAccess("settings"),
      ),
    [],
  );
  return [access, ask];
}

const Native = requireNativeView<ViewProps & { onCode: (event: { nativeEvent: { text: string } }) => void }>("CodeScanner");

/** Fills its parent with the back camera, and calls `onCode` with each code it sees, many times a second. */
export const CodeCamera = ({ onCode }: { onCode: (text: string) => void }) => (
  <Native style={StyleSheet.absoluteFill} onCode={(event) => onCode(event.nativeEvent.text)} />
);
