// The same on an iPhone, where the usual camera package reads codes with Apple's own library.
import { CameraView, useCameraPermissions } from "expo-camera";
import { StyleSheet } from "react-native";
import type { CameraAccess } from "./CodeCamera";

export function useCameraAccess(): [CameraAccess | null, () => void] {
  const [permission, ask] = useCameraPermissions();
  return [permission && (permission.granted ? "yes" : permission.canAskAgain ? "ask" : "settings"), () => void ask()];
}

export const CodeCamera = ({ onCode }: { onCode: (text: string) => void }) => (
  <CameraView style={StyleSheet.absoluteFill} facing="back" barcodeScannerSettings={{ barcodeTypes: ["qr"] }} onBarcodeScanned={(e) => onCode(e.data)} />
);
