// The PIN in front of the partner page. The link's secret gets you to the PIN box; the PIN
// gets you the page.

import { esc } from "./esc";
import { pageTop } from "./web";
import { say } from "./text";

/** Wrong PINs allowed inside the window before the box locks for everyone. */
export const PIN_MAX_WRONG = 5;
export const PIN_WINDOW_MINUTES = 15;
/** How long a phone that entered the right PIN is remembered. */
export const PIN_REMEMBER_DAYS = 30;
export const PIN_COOKIE = "fit_view";

/**
 * Where a visitor stands at a page that opens with a link code and then a PIN:
 * not_found  wrong code, or a page that must have a PIN and has none set
 * open       may see the page
 * locked     too many wrong PINs lately; nobody new gets in until the window passes
 * needs_pin  show the PIN box
 */
export type DoorState = "not_found" | "open" | "locked" | "needs_pin";

export function doorState(facts: {
  /** The code in the link matches. */
  codeOk: boolean;
  /** A PIN is set for this page. */
  pinSet: boolean;
  /** Whether the page may be served with no PIN set (the partner page in local development; never the checklist). */
  openWithoutPin: boolean;
  /** This phone carries a valid pass from an earlier right PIN. */
  remembered: boolean;
  wrongInWindow: number;
}): DoorState {
  if (!facts.codeOk) return "not_found";
  if (!facts.pinSet) return facts.openWithoutPin ? "open" : "not_found";
  // A phone that is already remembered keeps working through a lock.
  if (facts.remembered) return "open";
  return guessesLeft(facts.wrongInWindow) === 0 ? "locked" : "needs_pin";
}

const encoder = new TextEncoder();
const hex = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");

/** Compares without stopping at the first difference, so timing says nothing about how close a guess was. */
export function sameText(a: string, b: string): boolean {
  const x = encoder.encode(a);
  const y = encoder.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

/**
 * What the cookie holds once the right PIN is entered. It is derived from the link's secret
 * and the PIN, so changing either one signs every phone out, and it reveals neither.
 */
export async function passValue(viewToken: string, pin: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(`${viewToken}:${pin}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, encoder.encode("fit partner page")));
}

export function readCookie(header: string | undefined, name: string): string | null {
  for (const part of (header ?? "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return null;
}

/** Wrong guesses left before the box locks, given how many were made inside the window. */
export const guessesLeft = (wrongInWindow: number) => Math.max(0, PIN_MAX_WRONG - wrongInWindow);

const CSS = `main{--top:72px;max-width:360px}
h1{font-size:24px;margin:0 0 8px}p{margin:0 0 20px;color:var(--dim)}
label{display:block;font-weight:600;margin-bottom:6px}
input{width:100%;font:24px/1.2 system-ui,sans-serif;letter-spacing:.3em;text-align:center;padding:14px;border-radius:12px;border:1px solid var(--line);background:var(--card);color:var(--text)}
input:focus-visible,button:focus-visible{outline:3px solid var(--text);outline-offset:2px}
button{width:100%;margin-top:14px;padding:14px;border:0;border-radius:12px;background:var(--go);color:var(--goText);font:600 16px system-ui,sans-serif}
.bad{color:var(--bad);font-weight:600}`;

/**
 * The page shown in place of the progress page until the PIN is entered.
 * `action` is the address the box posts to.
 */
export function renderPinPage(message: string | null, locked: boolean, action = ""): string {
  return `${pageTop(say.page.privatePage, CSS)}<main>
<h1>${esc(say.page.enterThePin)}</h1>
<p>${esc(say.page.remembered(PIN_REMEMBER_DAYS))}</p>
${message ? `<p class="bad" role="alert">${esc(message)}</p>` : ""}
${
  locked
    ? ""
    : `<form method="post"${action ? ` action="${esc(action)}"` : ""}><label for="pin">${esc(say.page.pin)}</label>
<input id="pin" name="pin" inputmode="numeric" autocomplete="one-time-code" enterkeyhint="go" maxlength="12" required autofocus>
<button type="submit">${esc(say.page.open)}</button></form>`
}
</main></body></html>`;
}
