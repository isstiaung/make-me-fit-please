import { File, Paths } from "expo-file-system";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import type { Day, ReminderId, Reminders } from "./api";
import { shift, toKey } from "./dates";
import { DAYS_AHEAD, dayOf, isLoud, ringOn, ringTimes, SPARSE_DAYS, type Ring } from "./cadence";
import { REMINDER_LINK } from "./links";

// The daily anchors from docs/02-daily-rules.md. Each rings at its time and then every 30
// minutes until what it asks for is done, stopping at 23:00 (cadence.ts).
// The wake-up plays as an alarm: on the alarm volume, so it sounds when the phone is on silent
// or vibrate. A channel's sound settings cannot be changed once created, hence the new id.
const WAKE_CHANNEL = "wake_alarm";

type Anchor = {
  id: ReminderId;
  hour: number;
  minute: number;
  title: string;
  body: (day: Day | null) => string;
  /** Rings once only, because there is nothing to do that would answer it. Every other reminder keeps ringing; see cadence.ts. */
  once?: boolean;
  channel: typeof WAKE_CHANNEL | "anchors";
  cleared: (day: Day) => boolean;
  /** Weekdays this fires on, 0 for Sunday. Every day when left out. */
  onlyOn?: number[];
};

const ANCHORS: Anchor[] = [
  {
    id: "wake",
    hour: 7,
    minute: 0,
    title: "Up. Weigh in.",
    body: () => "Scale first, then your brief is ready. This comes every 30 minutes until you log it.",
    channel: WAKE_CHANNEL,
    cleared: (d) => d.weight_kg != null,
  },
  {
    id: "whey",
    hour: 8,
    minute: 0,
    title: "Session done? Take your whey.",
    body: () => "Tick scoop 1 so today's protein starts counting.",
    channel: "anchors",
    // Answered by finishing the workout or ticking any whey item, whatever its key, so
    // renaming or re-adding the checklist item cannot leave this reminder unanswerable.
    cleared: (d) => d.workout.status === "finished" || d.checklist.some((i) => i.done && /whey/i.test(i.label)),
  },
  {
    id: "meal",
    hour: 12,
    minute: 0,
    title: "First meal",
    body: () => "Eating window is open. Log the meal with a sentence or a photo.",
    channel: "anchors",
    cleared: (d) => d.entries.some((e) => e.source !== "checklist"),
  },
  {
    id: "check",
    hour: 16,
    minute: 0,
    title: "Protein check",
    body: (d) => {
      const left = d ? d.targets.protein_g - d.totals.protein_g : 0;
      return left > 0 ? `${left}g to go before 18:00. Steps too.` : "Where is protein at? Check steps too.";
    },
    channel: "anchors",
    cleared: (d) => d.totals.protein_g >= d.targets.protein_g,
  },
  {
    id: "window",
    hour: 20,
    minute: 0,
    title: "Eating window closed",
    body: () => "Nothing more today. ",
    once: true,
    channel: "anchors",
    cleared: () => false,
  },
  {
    id: "close",
    hour: 21,
    minute: 30,
    title: "Close the day.",
    body: () => "Pick full, light or floor.",
    channel: "anchors",
    cleared: (d) => d.day_type != null,
  },
  {
    id: "sunday",
    hour: 10,
    minute: 0,
    title: "Sunday review",
    body: () => "Waist, neck and photos, then let the coach review the week and set the next one.",
    channel: "anchors",
    cleared: (d) => !d.due.measurements && !d.due.review,
    onlyOn: [0],
  },
];

// Times and on/off come from Settings. Until they have loaded, the defaults above apply.
let overrides: Reminders | null = null;

function anchors(): Anchor[] {
  if (!overrides) return ANCHORS;
  return ANCHORS.filter((a) => overrides![a.id]?.enabled !== false).map((a) => ({
    ...a,
    hour: overrides![a.id]?.hour ?? a.hour,
    minute: overrides![a.id]?.minute ?? a.minute,
  }));
}

/**
 * Applies reminder settings. When they differ from what was last applied, everything already
 * scheduled is cleared so old times and switched-off reminders do not linger.
 */
export async function applyReminderSettings(reminders: Reminders): Promise<void> {
  // Compared with what was last applied on this phone, so a normal launch cancels nothing.
  const before = overrides ?? readSaved();
  const changed = JSON.stringify(reminders) !== JSON.stringify(before);
  overrides = reminders;
  if (!enabled) return;
  writeSaved(reminders);
  if (!changed) return;
  // Supplement reminders have their own schedule (supplementReminders.ts) and are left alone.
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(scheduled.filter((n) => !n.identifier.includes(":supp:")).map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier)));
  futureScheduledFor = null;
}

/** Uses the settings last saved on this phone, for when the backend cannot be reached. False if there are none. */
export async function useSavedReminderSettings(): Promise<boolean> {
  if (overrides) return true;
  const saved = readSaved();
  if (!saved) return false;
  overrides = saved;
  return true;
}

const savedFile = () => new File(Paths.document, "reminders.json");
function readSaved(): Reminders | null {
  try {
    const file = savedFile();
    return file.exists ? (JSON.parse(file.textSync()) as Reminders) : null;
  } catch {
    return null;
  }
}
function writeSaved(reminders: Reminders) {
  try {
    const file = savedFile();
    if (!file.exists) file.create();
    file.write(JSON.stringify(reminders));
  } catch {
    // Not being able to remember the settings only costs a reschedule on the next launch.
  }
}

const RETURN_BODY = "It has been a while. One emergency floor gets you back: weigh in, protein, 10 minutes.";
const enabled = Platform.OS === "android";
let futureScheduledFor: string | null = null;

/**
 * unsupported  not an Android phone
 * denied       notifications are not allowed, so no reminder can fire
 * on           allowed; reminders are scheduled
 */
export type ReminderState = "unsupported" | "denied" | "on";

export async function setupNotifications(): Promise<ReminderState> {
  if (!enabled) return "unsupported";
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
  await Notifications.deleteNotificationChannelAsync("wake").catch(() => {});
  await Notifications.setNotificationChannelAsync(WAKE_CHANNEL, {
    name: "Wake-up alarm",
    description: "Rings on the alarm volume every 30 minutes for four hours from your wake time, until you weigh in.",
    importance: Notifications.AndroidImportance.MAX,
    // No sound is named, so the phone's default is used; naming "default" is read as a missing custom file.
    audioAttributes: {
      usage: Notifications.AndroidAudioUsage.ALARM,
      contentType: Notifications.AndroidAudioContentType.SONIFICATION,
    },
    // Takes effect only once "Override Do Not Disturb" is allowed for this channel in system settings.
    bypassDnd: true,
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    vibrationPattern: [0, 600, 300, 600, 300, 600],
  });
  await Notifications.setNotificationChannelAsync("anchors", {
    name: "Daily anchors",
    importance: Notifications.AndroidImportance.HIGH,
  });
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return "on";
  return (await Notifications.requestPermissionsAsync()).granted ? "on" : "denied";
}

function occurrences(dateKey: string, anchor: Anchor, ring: Ring): { id: string; at: Date }[] {
  const [y, m, d] = dateKey.split("-").map(Number);
  if (anchor.onlyOn && !anchor.onlyOn.includes(new Date(y, m - 1, d).getDay())) return [];
  return ringTimes(anchor.hour, anchor.minute, anchor.once ? "once" : ring).map((minutes, n) => ({
    id: `${dateKey}:${anchor.id}:${n}`,
    at: new Date(y, m - 1, d, 0, minutes),
  }));
}

/** Cancels the scheduled daily reminders that match. Supplement reminders have their own schedule and are never touched here. */
async function cancelWhere(match: (id: string) => boolean) {
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(
    scheduled.filter((n) => !n.identifier.includes(":supp:") && match(n.identifier)).map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier).catch(() => {})),
  );
}

async function schedule(anchor: Anchor, id: string, at: Date, day: Day | null) {
  // Scheduling again with the same identifier replaces the earlier one.
  await Notifications.scheduleNotificationAsync({
    identifier: id,
    // `go` says where a tap on this reminder leads; see links.ts.
    content: { title: anchor.title, body: anchor.body(day), data: { go: REMINDER_LINK[anchor.id] } },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.DATE,
      date: at,
      // The wake-up is an alarm for the morning only; later rings are ordinary notifications.
      channelId:
        anchor.channel === WAKE_CHANNEL && !isLoud(anchor.hour, anchor.minute, at.getHours() * 60 + at.getMinutes()) ? "anchors" : anchor.channel,
    },
  });
}

/**
 * Call with today's data whenever it changes. Cancels the reminders that today's logging has
 * already answered, keeps the rest, and makes sure the next week is scheduled so the
 * reminders keep coming even if the app is not opened for days.
 */
export async function syncNotifications(today: Day): Promise<void> {
  if (!enabled || today.date !== toKey(new Date())) return;
  const now = Date.now();

  await Promise.all(
    anchors().flatMap((anchor) =>
      occurrences(today.date, anchor, "full")
        .filter((o) => o.at.getTime() > now)
        .map((o) =>
          anchor.cleared(today)
            ? Notifications.cancelScheduledNotificationAsync(o.id)
            : schedule(anchor, o.id, o.at, today),
        ),
    ),
  );

  if (futureScheduledFor === today.date) return;
  // Once a day (and on every launch) the days ahead are laid down afresh. What was there is
  // cleared first, so a day that had one ring and is now tomorrow gets its full set, and
  // nothing scheduled by an older version of the app is left behind at its old times.
  const todays = new Set(anchors().flatMap((anchor) => occurrences(today.date, anchor, "full").map((o) => o.id)));
  await cancelWhere((id) => dayOf(id) > today.date || (dayOf(id) === today.date && !todays.has(id)));
  for (let n = 1; n < DAYS_AHEAD; n++) {
    const dateKey = shift(today.date, n);
    await Promise.all(
      anchors().flatMap((anchor) =>
        occurrences(dateKey, anchor, ringOn(n)).map((o) => schedule(anchor, o.id, o.at, null)),
      ),
    );
  }
  // Beyond the first week, keep one wake-up and one close-the-day reminder a day for a
  // fortnight, so a long gap never goes silent. Opening the app replaces these with the full set.
  const sparse = anchors().filter((a) => a.id === "wake" || a.id === "close");
  for (let n = DAYS_AHEAD; n < DAYS_AHEAD + SPARSE_DAYS; n++) {
    const dateKey = shift(today.date, n);
    await Promise.all(
      sparse.map((anchor) => {
        const first = occurrences(dateKey, anchor, "once")[0];
        return schedule({ ...anchor, body: () => RETURN_BODY }, first.id, first.at, null);
      }),
    );
  }
  futureScheduledFor = today.date;
}
