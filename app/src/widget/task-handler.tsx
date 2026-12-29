import { requestWidgetUpdate, type WidgetTaskHandlerProps } from "react-native-android-widget";
import { Platform } from "react-native";
import { api, type Day } from "../api";
import { connection } from "../connection";
import { todayKey } from "../dates";
import { FitWidget } from "./FitWidget";
import { say } from "../text";

export const WIDGET_NAME = "Fit";

/** Runs in the background when Android adds, resizes or refreshes the widget. */
export async function widgetTaskHandler(props: WidgetTaskHandlerProps) {
  if (props.widgetAction === "WIDGET_DELETED") return;
  if (!connection()) {
    props.renderWidget(<FitWidget day={null} error={say.widget.notSetUp} />);
    return;
  }
  try {
    props.renderWidget(<FitWidget day={await api.day(todayKey())} />);
  } catch {
    props.renderWidget(<FitWidget day={null} error={say.widget.noConnectionTapToOpen} />);
  }
}

/** Redraws the widget from data the app already has, so it never lags behind the screen. */
export function refreshWidget(day: Day) {
  if (Platform.OS !== "android" || day.date !== todayKey()) return;
  requestWidgetUpdate({
    widgetName: WIDGET_NAME,
    renderWidget: () => <FitWidget day={day} />,
    widgetNotFound: () => {},
  }).catch(() => {});
}

/** Takes the last server's day off the home screen. */
export function clearWidget() {
  if (Platform.OS !== "android") return;
  requestWidgetUpdate({ widgetName: WIDGET_NAME, renderWidget: () => <FitWidget day={null} error={say.widget.notSetUp} />, widgetNotFound: () => {} }).catch(() => {});
}
