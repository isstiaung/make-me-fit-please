// Which server this phone talks to. The address and the app key are typed in once, on the first
// screen, and kept in the phone's secure storage. A development build may bring them in from
// app/.env instead; a published build never does.
import * as SecureStore from "expo-secure-store";
import { useSyncExternalStore } from "react";
import { cleanAddress } from "./address";
import { setZone } from "./dates";
import { setUnits, type Units, unitsNow } from "./units";

export type Connection = { url: string; key: string };
const STORED = "connection";
/** Set once the server has said it is set up, so a launch without signal goes straight to the app. */
const READY = "server_ready";
/** The person's time zone, kept so that today is the right day before the server has answered. */
const ZONE = "time_zone";
/** Kilograms or pounds, kept for the same reason. */
const UNITS = "units";

const read = (name: string): string | null => {
  try {
    return SecureStore.getItem(name);
  } catch {
    return null;
  }
};

function load(): Connection | null {
  const stored = read(STORED);
  if (stored) {
    try {
      const c = JSON.parse(stored) as Connection;
      if (c.url && c.key) return c;
    } catch {
      // Unreadable: treated as not connected, and asked for again.
    }
  }
  const url = cleanAddress(process.env.EXPO_PUBLIC_API_URL ?? "");
  const key = process.env.EXPO_PUBLIC_APP_TOKEN ?? "";
  return url && key ? { url, key } : null;
}

let current = load();
if (current) {
  setZone(read(ZONE));
  setUnits(read(UNITS));
}
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

export const connection = (): Connection | null => current;
export const useConnection = (): Connection | null =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );

export function connect(next: Connection) {
  SecureStore.setItem(STORED, JSON.stringify(next));
  current = next;
  changed();
}

/** Forgets the server. Only leave.ts calls this: what the phone kept for the server has to go too. */
export async function disconnect() {
  await SecureStore.deleteItemAsync(STORED);
  await SecureStore.deleteItemAsync(READY);
  await SecureStore.deleteItemAsync(ZONE);
  setZone(null);
  await SecureStore.deleteItemAsync(UNITS);
  setUnits("metric");
  current = null;
  changed();
}

/** Whether the phone is still on the server it was on at the start of something slow. A new key is the same server. */
export const stillOn = (then: Connection | null): boolean => current?.url === then?.url;

export const serverReady = (): boolean => read(READY) === "yes";
export const markReady = () => SecureStore.setItem(READY, "yes");

/** Notes whether the person uses kilograms or pounds. Said with every day, so it is right on every screen. */
export function rememberUnits(units: Units | undefined) {
  if (!units || units === unitsNow()) return;
  setUnits(units);
  try {
    SecureStore.setItem(UNITS, units);
  } catch {
    // The next answer from the server says it again.
  }
}

/** Notes the time zone the server says the person lives in. */
export function rememberZone(name: string | null | undefined) {
  if (!name || name === read(ZONE)) return;
  setZone(name);
  try {
    SecureStore.setItem(ZONE, name);
  } catch {
    // It is right until the app is closed, and asked for again on the next launch.
  }
}
