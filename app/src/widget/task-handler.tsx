import { requestWidgetUpdate, type WidgetTaskHandlerProps } from "react-native-android-widget";
import { Platform } from "react-native";
import { api, type Day } from "../api";
import { connection } from "../connection";
import { toKey } from "../dates";
import { FitWidget } from "./FitWidget";

export const WIDGET_NAME = "Fit";

/** Runs in the background when Android adds, resizes or refreshes the widget. */
export async function widgetTaskHandler(props: WidgetTaskHandlerProps) {
  if (props.widgetAction === "WIDGET_DELETED") return;
  if (!connection()) {
    props.renderWidget(<FitWidget day={null} error="Not set up" />);
    return;
  }
  try {
    props.renderWidget(<FitWidget day={await api.day(toKey(new Date()))} />);
  } catch {
    props.renderWidget(<FitWidget day={null} error="No connection. Tap to open" />);
  }
}

/** Redraws the widget from data the app already has, so it never lags behind the screen. */
export function refreshWidget(day: Day) {
  if (Platform.OS !== "android" || day.date !== toKey(new Date())) return;
  requestWidgetUpdate({
    widgetName: WIDGET_NAME,
    renderWidget: () => <FitWidget day={day} />,
    widgetNotFound: () => {},
  }).catch(() => {});
}
