import { registerRootComponent } from "expo";
import { Platform } from "react-native";

import App from "./App";

if (Platform.OS === "android") {
  // Loaded lazily so the browser preview does not pull in Android-only code.
  const { registerWidgetTaskHandler } = require("react-native-android-widget");
  const { widgetTaskHandler } = require("./src/widget/task-handler");
  registerWidgetTaskHandler(widgetTaskHandler);
}

if (Platform.OS === "android") {
  // Defined as the code loads, so a "Taken" press is answered even when the app is not open.
  const { registerSupplementButtons } = require("./src/supplementReminders");
  registerSupplementButtons();
}

registerRootComponent(App);
