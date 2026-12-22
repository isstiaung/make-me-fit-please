// Where a tapped notification leads: a tab, and a card on it to scroll to. Pure, so it is
// tested without a phone.
import type { ReminderId } from "./api";
import type { Tab } from "./nav";

/** A card a screen can scroll to. */
export type Focus = "weigh_in" | "supplements" | "close" | "checklist" | "log" | "fast";
export type Link = { tab: Tab; focus?: Focus };

const TABS: Tab[] = ["home", "train", "eat", "progress", "you"];
const FOCI: Focus[] = ["weigh_in", "supplements", "close", "checklist", "log", "fast"];

/** Each reminder opens the place its job is done. */
export const REMINDER_LINK: Record<ReminderId, Link> = {
  wake: { tab: "home", focus: "weigh_in" },
  session: { tab: "train" },
  whey: { tab: "eat", focus: "checklist" },
  meal: { tab: "eat", focus: "log" },
  check: { tab: "eat", focus: "checklist" },
  window: { tab: "home", focus: "close" },
  close: { tab: "home", focus: "close" },
  sunday: { tab: "progress" },
};
export const SUPPLEMENT_LINK: Link = { tab: "home", focus: "supplements" };
/** The fast's goal alarm opens the fasting timer. */
export const FAST_LINK: Link = { tab: "eat", focus: "fast" };

type RawContent = { data?: unknown; dataString?: unknown } | null | undefined;

/**
 * The data attached to a notification. A listener in a running app gets it as an object; a
 * background task gets the same thing as JSON text in `dataString`. Both are read here.
 */
export function notificationData(content: RawContent): Record<string, unknown> | null {
  if (content?.data && typeof content.data === "object") return content.data as Record<string, unknown>;
  if (typeof content?.dataString === "string") {
    try {
      const parsed = JSON.parse(content.dataString) as unknown;
      return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
  return null;
}

/** A tap on the notification itself, as opposed to one of its buttons. */
export const TAP = "expo.modules.notifications.actions.DEFAULT";

/**
 * Reads a tap on a notification. Returns where it leads and the notification's id, or null for
 * a button press, a notification with no link, or anything malformed.
 */
export function readTap(response: unknown): { id: string; at: number; link: Link } | null {
  const r = response as { actionIdentifier?: unknown; notification?: { date?: unknown; request?: { identifier?: unknown; content?: RawContent } } } | null;
  if (r?.actionIdentifier !== TAP) return null;
  const id = r.notification?.request?.identifier;
  const go = notificationData(r.notification?.request?.content)?.go as { tab?: unknown; focus?: unknown } | undefined;
  if (typeof id !== "string" || !go || !TABS.includes(go.tab as Tab)) return null;
  const focus = FOCI.includes(go.focus as Focus) ? (go.focus as Focus) : undefined;
  // `at` is when the notification was shown, so two with the same id are still told apart.
  const at = typeof r.notification?.date === "number" ? r.notification.date : 0;
  return { id, at, link: focus ? { tab: go.tab as Tab, focus } : { tab: go.tab as Tab } };
}
