// Where a tapped notification leads: a tab, and a card on it to scroll to. Pure, so it is
// tested without a phone.
import type { ReminderId } from "./api";
import type { Tab } from "./nav";

/** A card a screen can scroll to. */
export type Focus = "weigh_in" | "supplements" | "close" | "checklist" | "log";
export type Link = { tab: Tab; focus?: Focus };

const TABS: Tab[] = ["home", "train", "eat", "progress", "you"];
const FOCI: Focus[] = ["weigh_in", "supplements", "close", "checklist", "log"];

/** Each reminder opens the place its job is done. */
export const REMINDER_LINK: Record<ReminderId, Link> = {
  wake: { tab: "home", focus: "weigh_in" },
  whey: { tab: "eat", focus: "checklist" },
  meal: { tab: "eat", focus: "log" },
  check: { tab: "eat", focus: "checklist" },
  window: { tab: "home", focus: "close" },
  close: { tab: "home", focus: "close" },
  sunday: { tab: "progress" },
};
export const SUPPLEMENT_LINK: Link = { tab: "home", focus: "supplements" };

/** A tap on the notification itself, as opposed to one of its buttons. */
export const TAP = "expo.modules.notifications.actions.DEFAULT";

/**
 * Reads a tap on a notification. Returns where it leads and the notification's id, or null for
 * a button press, a notification with no link, or anything malformed.
 */
export function readTap(response: unknown): { id: string; link: Link } | null {
  const r = response as { actionIdentifier?: unknown; notification?: { request?: { identifier?: unknown; content?: { data?: { go?: unknown } | null } } } } | null;
  if (r?.actionIdentifier !== TAP) return null;
  const id = r.notification?.request?.identifier;
  const go = r.notification?.request?.content?.data?.go as { tab?: unknown; focus?: unknown } | undefined;
  if (typeof id !== "string" || !go || !TABS.includes(go.tab as Tab)) return null;
  const focus = FOCI.includes(go.focus as Focus) ? (go.focus as Focus) : undefined;
  return { id, link: focus ? { tab: go.tab as Tab, focus } : { tab: go.tab as Tab } };
}
