// Tidies what someone types or pastes on the first screen. Pure, so it is tested.

/** A usable server address from what was typed, or "" when it cannot be one. */
export function cleanAddress(typed: string): string {
  const text = typed.trim().replace(/\s+/g, "");
  if (!text) return "";
  const match = text.match(/^(?:(https?):\/\/)?([a-z0-9.-]+(?::\d+)?)(?:\/.*)?$/i);
  if (!match) return "";
  const host = match[2].toLowerCase();
  // Plain http is only for a server on this computer or network, while developing.
  const local = /^(localhost|127\.|10\.|192\.168\.)/.test(host);
  if (!local && !host.includes(".")) return "";
  return `${local ? (match[1]?.toLowerCase() ?? "http") : "https"}://${host}`;
}

/** Both values from one paste of what `npm run setup` prints, or null. */
export function readPaste(text: string): { url: string; key: string } | null {
  const url = text.match(/https?:\/\/[^\s]+/)?.[0];
  const key = text.match(/key\s+([A-Za-z0-9_-]{20,})/i)?.[1];
  const clean = url ? cleanAddress(url) : "";
  return clean && key ? { url: clean, key } : null;
}
