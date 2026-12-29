// A stand-in for the phone: its scheduled notifications, small files and secure storage.
const fresh = () => ({
  files: new Map<string, string>(),
  secure: new Map<string, string>(),
  scheduled: new Map<string, any>(),
  /** How long each notification call takes, in milliseconds. */
  delay: 0,
  /** Steps of file work left before the app is closed. */
  stepsLeft: Infinity,
});
// One for the whole test file, also when a test loads the app's modules again.
export const phone: ReturnType<typeof fresh> = ((globalThis as any).testPhone ??= fresh());
export const clearPhone = () => {
  phone.files.clear();
  phone.secure.clear();
  phone.scheduled.clear();
  phone.delay = 0;
  phone.stepsLeft = Infinity;
};

const wait = () => (phone.delay ? new Promise((r) => setTimeout(r, phone.delay)) : Promise.resolve());
export const notifications = {
  getAllScheduledNotificationsAsync: async () => (await wait(), [...phone.scheduled.values()]),
  scheduleNotificationAsync: async (n: any) => (await wait(), void phone.scheduled.set(n.identifier, n)),
  cancelScheduledNotificationAsync: async (id: string) => (await wait(), void phone.scheduled.delete(id)),
  cancelAllScheduledNotificationsAsync: async () => (await wait(), phone.scheduled.clear()),
  getPresentedNotificationsAsync: async () => [],
  dismissAllNotificationsAsync: async () => {},
  dismissNotificationAsync: async () => {},
  SchedulableTriggerInputTypes: { DATE: "date" },
};

const step = () => {
  if (phone.stepsLeft-- <= 0) throw new Error("the app was closed");
};
/** A move over another file is two steps on Android: the old one is deleted, then the new one renamed. */
export const files = {
  Paths: { document: "" },
  File: class {
    constructor(
      _folder: string,
      public name: string,
    ) {}
    get exists() {
      return phone.files.has(this.name);
    }
    create() {
      step();
      phone.files.set(this.name, "");
    }
    writeSync(text: string) {
      step();
      phone.files.set(this.name, text.slice(0, text.length / 2));
      step();
      phone.files.set(this.name, text);
    }
    delete() {
      step();
      phone.files.delete(this.name);
    }
    moveSync(to: { name: string }) {
      if (phone.files.has(to.name)) {
        step();
        phone.files.delete(to.name);
      }
      step();
      phone.files.set(to.name, phone.files.get(this.name)!);
      phone.files.delete(this.name);
    }
    textSync() {
      return phone.files.get(this.name)!;
    }
  },
};
export const secureStore = {
  getItem: (key: string) => phone.secure.get(key) ?? null,
  setItem: (key: string, value: string) => void phone.secure.set(key, value),
  deleteItemAsync: async (key: string) => void phone.secure.delete(key),
};

const at = (hour: number, minute = 0, enabled = true) => ({ enabled, hour, minute });
export const REMINDERS: any = { wake: at(7), session: at(19, 0, false), whey: at(8, 0, false), meal: at(12), check: at(16), window: at(20), close: at(21, 30), sunday: at(10) };
export const SUPPLEMENTS: any = { moments: [{ key: "am", label: "Morning", hour: 8, minute: 0 }], items: [{ key: "d", name: "Vitamin D", dose: "", moments: ["am"], days: [] }] };
export const day = (date: string, more: object = {}): any => ({
  date,
  weight_kg: null,
  day_type: null,
  skipped: [],
  entries: [],
  checklist: [],
  targets: { protein_g: 100 },
  totals: { protein_g: 0 },
  due: { measurements: false, review: false },
  workout: { status: "planned" },
  session_progress: { done: 0, planned: 3, needed_for_full: 3 },
  brief: { session: { title: "Home A: push" } },
  plan: { is_rest: false, ahead: [] },
  away: { days_off: [] },
  supplements: { moments: [{ key: "am", label: "Morning", hour: 8, minute: 0, items: [{ name: "Vitamin D", dose: "" }], taken: false, answered: false }] },
  ...more,
});
