// Puts a person's own values (server.json) over the public configuration (wrangler.jsonc). Kept
// apart from the commands so it can be tested without touching Cloudflare.

/** Reads JSON that may have whole-line // comments. */
export const readJsonc = (text) => JSON.parse(text.replace(/^\s*\/\/.*$/gm, ""));

const NAME = /^[a-z0-9](?:[a-z0-9-]{0,52}[a-z0-9])?$/;

/** What is wrong with a server.json, or null. */
export function problemWith(own) {
  if (!own || typeof own !== "object") return "server.json is not readable.";
  if (!NAME.test(own.name ?? "")) return "server.json needs a name: small letters, digits and dashes.";
  if (!own.database_name || !/^[0-9a-f-]{36}$/.test(own.database_id ?? "")) return "server.json has no database.";
  if (own.workers_dev === false && !own.domain) return "server.json turns the workers.dev address off without a domain, so your server would have no address.";
  return null;
}

/** The configuration a deploy uses. Anything new in the public file comes through by itself. */
export function deployConfig(shared, own) {
  const problem = problemWith(own);
  if (problem) throw new Error(problem);
  return {
    ...shared,
    name: own.name,
    ...(own.account_id ? { account_id: own.account_id } : {}),
    d1_databases: [{ binding: "DB", database_name: own.database_name, database_id: own.database_id, migrations_dir: "migrations" }],
    ...(own.backups_bucket ? { r2_buckets: [{ binding: "BACKUPS", bucket_name: own.backups_bucket }] } : {}),
    ...(own.domain ? { routes: [{ pattern: own.domain, custom_domain: true }] } : {}),
    ...(own.workers_dev === false ? { workers_dev: false, preview_urls: false } : {}),
    ...(own.vars && Object.keys(own.vars).length ? { vars: { ...(shared.vars ?? {}), ...own.vars } } : {}),
  };
}

/** AI providers that can be named instead of typing their address. */
export const PROVIDERS = {
  openai: "https://api.openai.com/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai",
  grok: "https://api.grok.com/v1",
  openrouter: "https://openrouter.ai/api/v1",
};

/** The address in what someone typed for a provider: "" for Claude, or null when it is neither a name nor an address. */
export function providerAddress(typed) {
  const name = typed.trim().toLowerCase();
  if (!name || name === "claude" || name === "anthropic") return "";
  if (Object.hasOwn(PROVIDERS, name)) return PROVIDERS[name];
  let url;
  try {
    url = new URL(typed.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
  // Claude is asked through its own API, not through the copy of OpenAI's that Anthropic keeps for testing.
  if (url.hostname === "api.anthropic.com") return "";
  return url.href.replace(/\/+$/, "").replace(/\/chat\/completions$/, "");
}

/** What the code to scan says. The app reads it the same way as a paste of what setup prints. */
export const connectText = (address, key) => `${address} key ${key}`;

/**
 * A square code drawn with half-height blocks, black on white whatever the terminal's colours, or
 * "" when it would not fit in `columns`.
 */
export function drawCode({ size, data }, columns) {
  if (size > columns) return "";
  const lines = [];
  for (let y = 0; y < size; y += 2) {
    let line = "";
    for (let x = 0; x < size; x++) line += data[y][x] ? (data[y + 1]?.[x] ? "█" : "▀") : data[y + 1]?.[x] ? "▄" : " ";
    lines.push(`\x1b[38;5;16m\x1b[48;5;231m${line}\x1b[0m`);
  }
  return lines.join("\n");
}

/** Where the app finds the server, from its settings and the addresses Cloudflare reported. */
export const addressOf = (own, reported) =>
  own.workers_dev === false ? `https://${own.domain}` : (reported.find((a) => a.includes(".workers.dev")) ?? own.address ?? reported[0]);

/** Whether a line of wrangler's report says a command failed only because the connection did. */
export const droppedConnection = (line) =>
  line?.type === "command-failed" && /fetch failed|timed? ?out|timeout|network|socket|ECONN|EPIPE|EAI_AGAIN/i.test(`${line.code ?? ""} ${line.message ?? ""}`);
