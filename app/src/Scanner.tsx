// Points the camera at the code that setup draws in the terminal. The code holds the server's
// address and key, so nothing has to be typed.
import { CameraView, useCameraPermissions } from "expo-camera";
import { useEffect, useRef, useState } from "react";
import { Linking, Modal, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { readPaste } from "./address";
import { c, f } from "./theme";
import { Tap } from "./ui";
import { say } from "./text";

/**
 * Full screen while open. `onRead` gets the address and the key; a code that is something else is
 * said to be, and the camera keeps looking.
 */
export function Scanner({ onRead, onClose }: { onRead: (found: { url: string; key: string }) => void; onClose: () => void }) {
  const [permission, ask] = useCameraPermissions();
  const [wrong, setWrong] = useState(false);
  const insets = useSafeAreaInsets();
  // Android shows the page behind until the camera's first picture, so it is covered. Not for long,
  // in case a phone never says that its camera is ready.
  const [covered, setCovered] = useState(true);
  useEffect(() => {
    if (!permission?.granted) return;
    const uncover = setTimeout(() => setCovered(false), 1500);
    return () => clearTimeout(uncover);
  }, [permission?.granted]);
  // The camera reports the same code many times a second.
  const done = useRef(false);
  const read = (text: string) => {
    if (done.current) return;
    const found = readPaste(text);
    if (!found) return setWrong(true);
    done.current = true;
    onRead(found);
  };
  return (
    <Modal visible animationType="fade" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <View style={q.fill}>
        {permission?.granted ? (
          <>
            <CameraView style={StyleSheet.absoluteFill} facing="back" barcodeScannerSettings={{ barcodeTypes: ["qr"] }} onBarcodeScanned={(e) => read(e.data)} onCameraReady={() => setCovered(false)} />
            {covered && <View style={[StyleSheet.absoluteFill, { backgroundColor: c.bg }]} />}
            <View style={q.frame} pointerEvents="none" />
          </>
        ) : (
          <View style={q.ask}>
            <Text style={q.text}>{permission && !permission.canAskAgain ? say.scanner.theCameraIsSwitchedOff : say.scanner.theCameraIsOnlyUsed}</Text>
            <Tap style={q.button} onPress={() => (permission && !permission.canAskAgain ? void Linking.openSettings() : void ask())}>
              <Text style={q.buttonText}>{permission && !permission.canAskAgain ? say.scanner.openThePhonesSettings : say.scanner.useTheCamera}</Text>
            </Tap>
          </View>
        )}
        <View style={[q.foot, { paddingBottom: insets.bottom + 20 }]}>
          <Text style={q.text} accessibilityLiveRegion="polite">
            {wrong ? say.scanner.thatCodeIsNotFrom : say.scanner.pointAtTheCodeIn}
          </Text>
          <Tap style={q.ghost} onPress={onClose}>
            <Text style={q.ghostText}>{say.scanner.typeThemInInstead}</Text>
          </Tap>
        </View>
      </View>
    </Modal>
  );
}

const q = StyleSheet.create({
  fill: { flex: 1, backgroundColor: c.bg, justifyContent: "flex-end" },
  frame: { position: "absolute", top: "22%", alignSelf: "center", width: 260, height: 260, borderRadius: 20, borderWidth: 3, borderColor: c.accent },
  ask: { flex: 1, justifyContent: "center", padding: 24, gap: 16 },
  foot: { backgroundColor: c.bg, padding: 20, gap: 14 },
  text: { fontFamily: f.regular, color: c.text, fontSize: 16, lineHeight: 23 },
  button: { backgroundColor: c.accent, borderRadius: 14, minHeight: 52, alignItems: "center", justifyContent: "center", paddingHorizontal: 16 },
  buttonText: { fontFamily: f.semi, color: c.accentInk, fontSize: 17 },
  ghost: { borderRadius: 14, borderWidth: 1, borderColor: c.line, minHeight: 48, alignItems: "center", justifyContent: "center" },
  ghostText: { fontFamily: f.semi, color: c.text, fontSize: 16 },
});
