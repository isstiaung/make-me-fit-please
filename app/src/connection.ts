// Which server this phone talks to. The address and the app key are typed in once, on the first
// screen, and kept in the phone's secure storage. A development build may bring them in from
// app/.env instead; a published build never does.
import * as SecureStore from "expo-secure-store";
import { useSyncExternalStore } from "react";
import { cleanAddress } from "./address";

export type Connection = { url: string; key: string };
const STORED = "connection";
/** Set once the server has said it is set up, so a launch without signal goes straight to the app. */
const READY = "server_ready";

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

/** Forgets the server. Nothing on the server changes. */
export async function disconnect() {
  await SecureStore.deleteItemAsync(STORED);
  await SecureStore.deleteItemAsync(READY);
  current = null;
  changed();
}

export const serverReady = (): boolean => read(READY) === "yes";
export const markReady = () => SecureStore.setItem(READY, "yes");
