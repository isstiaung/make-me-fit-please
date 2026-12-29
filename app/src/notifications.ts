import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import type { Day, ReminderId, Reminders, Supplements } from "./api";
import { connection, stillOn } from "./connection";
import { shift, todayKey, toKey } from "./dates";
import { DAYS_AHEAD, dayOf, isDaily, isLoud, LOUD_MINUTES, NUDGE, nudgeId, nudges, nudgeText, quietAhead, quietDay, reminderOn, ringOn, ringTimes, SPARSE_DAYS, type OpenItem, type Ring } from "./cadence";
import { REMINDER_LINK, SUPPLEMENT_LINK } from "./links";
import { deleteSaved, readSaved as readFile, writeSaved } from "./savedFile";
import { dueOn, dueToday, supplementNudgeItems, type DueMoment } from "./supplements";

// The daily anchors. Each rings once at its time; whatever is
// still open after that is carried by one "still to do" nudge every two hours (cadence.ts).
// The wake-up plays as an alarm: on the alarm volume, so it sounds when the phone is on silent
// or vibrate. A channel's sound settings cannot be changed once created, hence the new id.
const WAKE_CHANNEL = "wake_alarm";
/** A nudge that repeats the last one's list arrives here: in the shade, without sound or a pop-up. */
const QUIET_CHANNEL = "nudges_quiet";

type Anchor = {
  id: ReminderId;
  hour: number;
  minute: number;
  title: string;
  /** `dateKey` is the day it rings on, which may be a day ahead whose data is not known yet. */
  body: (day: Day | null, dateKey: string) => string;
  /** A few words for the "still to do" nudge. Empty for a notice with nothing to do. */
  short: string;
  /** Rings once only, because there is nothing to do that would answer it. Every other reminder keeps ringing; see cadence.ts. */
  once?: boolean;
  channel: typeof WAKE_CHANNEL | "anchors";
  cleared: (day: Day) => boolean;
  /** Weekdays this fires on, 0 for Sunday. Every day when left out. */
  onlyOn?: number[];
  /** Rings only on a day whose plan is a session. */
  trainingDays?: boolean;
};

const ANCHORS: Anchor[] = [
  {
    id: "wake",
    short: "Weigh in",
    hour: 7,
    minute: 0,
    title: "Up. Weigh in.",
    body: (_day, dateKey) => {
      const session = sessionOn(dateKey);
      const at = sessionTime();
      return session ? `Scale first. ${at ? `Training at ${at}` : "Today"}: ${session}.` : "Scale first.";
    },
    channel: WAKE_CHANNEL,
    cleared: (d) => d.weight_kg != null,
  },
  {
    // On while the person trains at a set time rather than straight after waking (evening training).
    id: "session",
    // The day's session is on the nudge by its own name (sessionItem).
    short: "",
    hour: 19,
    minute: 0,
    title: "Time to train",
    body: (_day, dateKey) => `${sessionOn(dateKey) ?? "Your session"}. Rest instead from the Train tab if today is not the day.`,
    channel: "anchors",
    cleared: (d) => sessionDone(d),
    trainingDays: true,
  },
  {
    id: "whey",
    short: "Protein after training",
    hour: 8,
    minute: 0,
    title: "Session done? Have your protein.",
    body: () => "Tick it on Eat, so today's protein starts counting.",
    channel: "anchors",
    // Answered by finishing the workout or ticking any protein powder on the list, whatever its key, so
    // renaming or re-adding the checklist item cannot leave this reminder unanswerable.
    cleared: (d) => d.skipped.includes("whey") || d.workout.status === "finished" || d.checklist.some((i) => i.done && /whey|protein|scoop/i.test(i.label)),
  },
  {
    id: "meal",
    short: "Log your first meal",
    hour: 12,
    minute: 0,
    title: "First meal",
    body: () => "Log it now, while you remember what it was.",
    channel: "anchors",
    cleared: (d) => d.skipped.includes("meal") || d.entries.some((e) => e.source !== "checklist"),
  },
  {
    id: "check",
    short: "Protein target",
    hour: 16,
    minute: 0,
    title: "Protein check",
    body: (d) => {
      const left = d ? d.targets.protein_g - d.totals.protein_g : 0;
      return left > 0 ? `${left}g to go today. Steps too.` : "Where is protein at? Check steps too.";
    },
    channel: "anchors",
    cleared: (d) => d.skipped.includes("check") || d.totals.protein_g >= d.targets.protein_g,
  },
  {
    id: "window",
    short: "",
    hour: 20,
    minute: 0,
    title: "Kitchen closed",
    body: (_day, dateKey) => (sessionTime() && sessionOn(dateKey) ? "Only your protein after training is left." : "That is it for food today."),
    once: true,
    channel: "anchors",
    cleared: () => false,
  },
  {
    id: "close",
    short: "Close the day",
    hour: 21,
    minute: 30,
    title: "Close the day",
    body: (d) =>
      d?.auto_close?.held_back
        ? "Log what is left, then pick full, light or floor. Nothing recorded shows you moved, so it will not close itself as light."
        : "Log what is left, then pick full, light or floor. If you do not, it closes itself at midnight as the best it qualifies for.",
    channel: "anchors",
    cleared: (d) => d.day_type != null,
  },
  {
    id: "sunday",
    short: "Sunday review",
    hour: 10,
    minute: 0,
    title: "Sunday review",
    body: () => "Waist, neck and photos, then the week's review.",
    channel: "anchors",
    cleared: (d) => d.skipped.includes("sunday") || !d.due.measurements && !d.due.review,
    onlyOn: [0],
  },
];

/**
 * Each day's session, as the plan last said: today's from its plan, the days ahead from the
 * forecast. Null for a rest day. Filled in by syncNotifications; a day the app has not heard
 * about yet names no session.
 */
let sessions = new Map<string, string | null>();
const sessionOn = (dateKey: string): string | null => sessions.get(dateKey) ?? null;
/** "Home A: push and legs" reads as "Home A" in a short list. */
const shortTitle = (title: string) => title.split(":")[0].trim();

function rememberSessions(today: Day) {
  if (!today.plan) return;
  const next = new Map<string, string | null>();
  next.set(today.date, today.brief && !today.plan.is_rest ? today.brief.session.title : null);
  for (const d of today.plan.ahead) next.set(d.date, d.round == null ? null : d.title);
  sessions = next;
}

// Times and on/off come from Settings. Until they have loaded, the defaults above apply.
let overrides: Reminders | null = null;

function anchors(): Anchor[] {
  return ANCHORS.filter((a) => reminderOn(a.id, overrides)).map((a) => ({
    ...a,
    hour: overrides?.[a.id]?.hour ?? a.hour,
    minute: overrides?.[a.id]?.minute ?? a.minute,
  }));
}

/** When the person trains, such as "19:00", or null while that is straight after waking. */
function sessionTime(): string | null {
  const a = anchors().find((x) => x.id === "session");
  return a ? `${String(a.hour).padStart(2, "0")}:${String(a.minute).padStart(2, "0")}` : null;
}
/** Enough sets for a full day, finished, or given up for a rest day: nothing left to remind about. */
const sessionDone = (d: Day) => d.plan?.is_rest === true || d.workout.status === "finished" || d.session_progress.done >= d.session_progress.needed_for_full;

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
  // Not being able to remember the settings only costs a reschedule on the next launch.
  writeSaved(FILE, JSON.stringify(reminders));
  if (!changed) return;
  // Supplement reminders have their own schedule (supplementReminders.ts) and are left alone.
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(scheduled.filter((n) => isDaily(n.identifier)).map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier)));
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

const FILE = "reminders.json";
function readSaved(): Reminders | null {
  try {
    return JSON.parse(readFile(FILE) ?? "null") as Reminders | null;
  } catch {
    return null;
  }
}

/** Forgets the times and what was scheduled around, for when the phone leaves its server. */
export function forgetReminders() {
  overrides = null;
  sessions = new Map();
  futureScheduledFor = null;
  quietBefore = "";
  deleteSaved(FILE);
}

const RETURN_BODY = "It has been a while. One emergency floor gets you back: weigh in, protein, 10 minutes.";
const enabled = Platform.OS === "android";
let futureScheduledFor: string | null = null;
/** The days off ahead that the schedule was last laid down around. */
let quietBefore = "";

/**
 * unsupported  not an Android phone
 * denied       notifications are not allowed, so no reminder can fire
 * on           allowed; reminders are scheduled
 */
export type ReminderState = "unsupported" | "denied" | "on";

/** Whether reminders may ring now. The person can change that in Android's settings at any time. */
export async function reminderState(): Promise<ReminderState> {
  if (!enabled) return "unsupported";
  return (await Notifications.getPermissionsAsync()).granted ? "on" : "denied";
}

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
  await Notifications.setNotificationChannelAsync(QUIET_CHANNEL, {
    name: "Repeat nudges",
    description: "A still-to-do nudge that lists nothing new since the last one. Shown in the shade without sound.",
    importance: Notifications.AndroidImportance.LOW,
  });
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return "on";
  return (await Notifications.requestPermissionsAsync()).granted ? "on" : "denied";
}

/**
 * When a reminder rings on its own: once, at its time. The wake-up is the exception: on a day
 * scheduled in full it rings every 30 minutes for its loud hours. Anything still open after
 * its own ring is carried by the nudge.
 */
function occurrences(dateKey: string, anchor: Anchor, ring: Ring): { id: string; at: Date }[] {
  const [y, m, d] = dateKey.split("-").map(Number);
  if (anchor.onlyOn && !anchor.onlyOn.includes(new Date(y, m - 1, d).getDay())) return [];
  if (anchor.trainingDays && !sessionOn(dateKey)) return [];
  const alarm = anchor.channel === WAKE_CHANNEL && ring === "full";
  const times = alarm ? ringTimes(anchor.hour, anchor.minute, "full").filter((t) => isLoud(anchor.hour, anchor.minute, t)) : ringTimes(anchor.hour, anchor.minute, "once");
  return times.map((minutes, n) => ({ id: `${dateKey}:${anchor.id}:${n}`, at: new Date(y, m - 1, d, 0, minutes) }));
}

/** When the day's session joins the nudge: at its own reminder if that is on, otherwise just after the wake-up. */
function sessionFrom(): number {
  const on = anchors();
  const own = on.find((a) => a.id === "session");
  if (own) return own.hour * 60 + own.minute;
  const wake = on.find((a) => a.id === "wake");
  return wake ? wake.hour * 60 + wake.minute + 15 : 7 * 60;
}

/**
 * The day's session as a nudge item, on a day whose plan is a session (not rest). Done once
 * enough sets are ticked for a full day or the workout is finished; skipping it (which makes
 * the day a rest day) answers it too.
 */
function sessionItem(dateKey: string, day: Day | null): OpenItem | null {
  const title = sessionOn(dateKey);
  if (!title) return null;
  return { label: shortTitle(title), from: sessionFrom(), done: day ? sessionDone(day) : false, link: { tab: "train" } };
}

/** What the nudge would list on a day: every reminder with something to do, the day's session, and each supplement moment. */
function openItems(dateKey: string, day: Day | null, moments: DueMoment[]): OpenItem[] {
  const [y, m, d] = dateKey.split("-").map(Number);
  const weekday = new Date(y, m - 1, d).getDay();
  const daily: OpenItem[] = anchors()
    .filter((a) => a.short && (!a.onlyOn || a.onlyOn.includes(weekday)))
    .map((a) => ({
      label: a.short,
      from: a.hour * 60 + a.minute,
      done: day ? a.cleared(day) : false,
      // The wake-up rings on its own while it is loud, and joins the nudge after.
      ownUntil: a.channel === WAKE_CHANNEL ? a.hour * 60 + a.minute + LOUD_MINUTES : undefined,
      link: REMINDER_LINK[a.id],
    }));
  const supplements: OpenItem[] = supplementNudgeItems(moments).map((item) => ({ ...item, link: SUPPLEMENT_LINK }));
  const session = sessionItem(dateKey, day);
  return [...daily, ...(session ? [session] : []), ...supplements].sort((a, b) => a.from - b.from);
}

async function scheduleNudges(dateKey: string, day: Day | null, moments: DueMoment[], now: number) {
  // Nothing is still to do on a day off.
  if (quietDay(day)) return;
  await layNudges(dateKey, openItems(dateKey, day, moments), now);
}

async function layNudges(dateKey: string, items: OpenItem[], now: number) {
  const [y, m, d] = dateKey.split("-").map(Number);
  await Promise.all(
    nudges(items).map((nudge) => {
      const at = new Date(y, m - 1, d, 0, nudge.at);
      if (at.getTime() <= now) return null;
      return Notifications.scheduleNotificationAsync({
        identifier: nudgeId(dateKey, nudge.at),
        // One group, so the nudges fold into a single stack in the shade and do not pile up one under another.
        content: { ...nudgeText(nudge.labels), data: { go: nudge.link }, threadIdentifier: "still-to-do" },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at, channelId: nudge.quiet ? QUIET_CHANNEL : "anchors" },
      });
    }),
  );
}

/** The daily reminders that have already rung today and can be skipped, with whether each has been. For the list on Home. */
export function skippable(day: Day, now: Date): { id: ReminderId; label: string; skipped: boolean; link: (typeof REMINDER_LINK)[ReminderId] }[] {
  const minutes = now.getHours() * 60 + now.getMinutes();
  const weekday = now.getDay();
  if (quietDay(day)) return [];
  return anchors()
    .filter((a) => SKIPPABLE.includes(a.id) && (!a.onlyOn || a.onlyOn.includes(weekday)) && a.hour * 60 + a.minute <= minutes)
    .map((a) => ({ id: a.id, label: a.short, skipped: day.skipped.includes(a.id), done: a.cleared({ ...day, skipped: [] }), link: REMINDER_LINK[a.id] }))
    .filter((a) => !a.done)
    .map(({ done: _done, ...rest }) => rest);
}
/** The weigh-in and closing the day are not here: not doing either is a missed day, so they keep reminding. */
const SKIPPABLE: ReminderId[] = ["whey", "meal", "check", "sunday"];

/**
 * Clears from the notification shade what no longer says anything true: every nudge (the app
 * is open, so its list is out of date) and any reminder whose job has been done.
 */
async function tidyShade(today: Day) {
  const shown = await Notifications.getPresentedNotificationsAsync();
  const quiet = quietDay(today);
  // What is showing rang on the phone's date, which abroad may not be the person's own.
  const dates = [...new Set([today.date, toKey(new Date())])];
  const answered = new Set(anchors().filter((a) => quiet || a.cleared(today)).flatMap((a) => dates.map((date) => `${date}:${a.id}:`)));
  const taken = today.supplements.moments.filter((moment) => quiet || moment.answered).flatMap((moment) => dates.map((date) => `${date}:supp:${moment.key}:`));
  await Promise.all(
    shown
      .map((n) => n.request.identifier)
      .filter((id) => id.includes(NUDGE) || [...answered].some((prefix) => id.startsWith(prefix)) || taken.some((prefix) => id.startsWith(prefix)))
      .map((id) => Notifications.dismissNotificationAsync(id).catch(() => {})),
  );
}

/** Cancels the scheduled daily reminders that match. Supplement reminders have their own schedule and are never touched here. */
async function cancelWhere(match: (id: string) => boolean) {
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(
    scheduled.filter((n) => isDaily(n.identifier) && match(n.identifier)).map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier).catch(() => {})),
  );
}

async function schedule(anchor: Anchor, id: string, at: Date, day: Day | null) {
  // Scheduling again with the same identifier replaces the earlier one.
  await Notifications.scheduleNotificationAsync({
    identifier: id,
    // `go` says where a tap on this reminder leads; see links.ts.
    content: { title: anchor.title, body: anchor.body(day, dayOf(id)), data: { go: REMINDER_LINK[anchor.id] } },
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
export async function syncNotifications(today: Day, list: Supplements | null = null): Promise<void> {
  if (!enabled || today.date !== todayKey()) return;
  const now = Date.now();
  const server = connection();
  // A different plan ahead (a skip, a session done early) changes what the days ahead say.
  const plannedBefore = JSON.stringify([...sessions]);
  rememberSessions(today);
  if (JSON.stringify([...sessions]) !== plannedBefore) futureScheduledFor = null;
  // So does marking or undoing a day off ahead: nothing rings on one.
  const quiet = quietAhead(today);
  if (quiet.join() !== quietBefore) futureScheduledFor = null;
  quietBefore = quiet.join();
  await tidyShade(today).catch(() => {});

  await Promise.all(
    anchors().flatMap((anchor) =>
      occurrences(today.date, anchor, "full")
        .filter((o) => o.at.getTime() > now)
        .map((o) =>
          anchor.cleared(today) || quietDay(today)
            ? Notifications.cancelScheduledNotificationAsync(o.id)
            : schedule(anchor, o.id, o.at, today),
        ),
    ),
  );
  // Today's nudges are rebuilt from what is still open: cleared first, so one whose list has
  // emptied does not ring.
  await cancelWhere((id) => id.includes(NUDGE) && dayOf(id) === today.date);
  await scheduleNudges(today.date, today, dueToday(today), now);

  if (futureScheduledFor === today.date) return settlePhoneDay(today, list, quiet, now);
  // Once a day (and on every launch) the days ahead are laid down afresh. What was there is
  // cleared first, so a day that had first rings only and is now within reach gets its full
  // set, and nothing scheduled by an older version of the app is left behind at its old times.
  const todays = new Set(anchors().flatMap((anchor) => occurrences(today.date, anchor, "full").map((o) => o.id)));
  await cancelWhere((id) => dayOf(id) > today.date || (dayOf(id) === today.date && !id.includes(NUDGE) && !todays.has(id)));
  for (let n = 1; n < DAYS_AHEAD; n++) {
    const dateKey = shift(today.date, n);
    if (quiet.includes(dateKey)) continue;
    if (!stillOn(server)) return;
    await Promise.all(
      anchors().flatMap((anchor) =>
        occurrences(dateKey, anchor, ringOn(n)).filter((o) => o.at.getTime() > now).map((o) => schedule(anchor, o.id, o.at, null)),
      ),
    );
    // Nothing is known about a day that has not come, so its nudges assume nothing is done yet.
    if (ringOn(n) === "full") await scheduleNudges(dateKey, null, list ? dueOn(list, dateKey) : [], now);
  }
  // Beyond the first week, keep one wake-up and one close-the-day reminder a day for a
  // fortnight, so a long gap never goes silent. Opening the app replaces these with the full set.
  const sparse = anchors().filter((a) => a.id === "wake" || a.id === "close");
  for (let n = DAYS_AHEAD; n < DAYS_AHEAD + SPARSE_DAYS; n++) {
    const dateKey = shift(today.date, n);
    if (quiet.includes(dateKey)) continue;
    if (!stillOn(server)) return;
    await Promise.all(
      sparse.map((anchor) => {
        const first = occurrences(dateKey, anchor, "once")[0];
        return schedule({ ...anchor, body: () => RETURN_BODY }, first.id, first.at, null);
      }),
    );
  }
  futureScheduledFor = today.date;
  await settlePhoneDay(today, list, quiet, now);
}

/** Something done now also answers a reminder due this soon on the phone's date. Not later ones: they are for the day to come. */
export const COUNTS_FOR_MS = 2 * 60 * 60_000;

/**
 * Reminders ring by the phone's clock, so that seven in the morning is morning wherever the
 * person is. Days are counted at home. Abroad the two dates differ for part of each day, and
 * then the reminders on the phone's date have to follow what is logged on the person's own.
 */
async function settlePhoneDay(today: Day, list: Supplements | null, quiet: string[], now: number) {
  const here = toKey(new Date(now));
  if (here === today.date) return;
  // West of home: the person's day has moved on, and the rest of the last one has nothing left to say.
  await cancelWhere((id) => dayOf(id) < today.date);
  if (here < today.date || quiet.includes(here)) return;
  // East of home: this morning's weigh-in went on yesterday's date, and still has to stop this morning's alarm.
  const soon = now + COUNTS_FOR_MS;
  const off = quietDay(today);
  await Promise.all(
    anchors().flatMap((anchor) => {
      const rings = occurrences(here, anchor, "full");
      if (!rings.length || rings[0].at.getTime() > soon || !(off || anchor.cleared(today))) return [];
      return rings.map((o) => Notifications.cancelScheduledNotificationAsync(o.id).catch(() => {}));
    }),
  );
  const [y, m, d] = here.split("-").map(Number);
  const done = new Set(openItems(today.date, today, dueToday(today)).filter((item) => item.done).map((item) => item.label));
  const items = openItems(here, null, list ? dueOn(list, here) : []).map((item) => ({ ...item, done: (off || done.has(item.label)) && new Date(y, m - 1, d, 0, item.from).getTime() <= soon }));
  await cancelWhere((id) => id.includes(NUDGE) && dayOf(id) === here);
  await layNudges(here, items, now);
}
