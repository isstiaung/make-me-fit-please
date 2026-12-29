// Sets up, deploys and looks after your server on Cloudflare. Run from the worker folder:
//
//   npm run setup      first time: makes the database, the key and the server
//   npm run deploy     sends the code as it is here to your server
//   npm run update     gets the latest release, saves a copy of your data, and deploys
//   npm run new-key    replaces the app key, for a new phone or a lost one
//   npm run ai-key     adds, changes or removes the AI key
//   npm run partner    makes a private page for someone who follows your progress
//   npm run backups    switches weekly backups on
//   npm run hevy       copies past workouts in from Hevy
//
// Every command can be run again safely. Nothing is ever deleted.
import { spawnSync } from "node:child_process";
import { randomBytes, randomInt } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import { encode } from "uqr";
import { addressOf, connectText, deployConfig, drawCode, droppedConnection, problemWith, providerAddress, PROVIDERS, readJsonc } from "./config.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OWN = join(ROOT, "server.json");
const BUILT = join(ROOT, "wrangler.deploy.json");
const APP_RELEASES = "https://github.com/isstiaung/make-me-fit-please/releases/latest";

const TRIES = 5;

class Stop extends Error {}
const stop = (message) => {
  throw new Stop(message);
};
const say = (text = "") => console.log(text);

// --- Questions --------------------------------------------------------------------------------

let hidden = false;
const output = new Writable({ write: (chunk, encoding, done) => (hidden || process.stdout.write(chunk, encoding), done()) });
let questions = null;
async function ask(question, fallback = "", { secret = false } = {}) {
  questions ??= createInterface({ input: process.stdin, output, terminal: process.stdin.isTTY });
  const words = fallback ? `${question} [${fallback}] ` : `${question} `;
  // The line is cleared before a question is put, so a question written here first would vanish. A
  // hidden one has to be: nothing after it is shown, the clearing included.
  if (secret) process.stdout.write(words);
  hidden = secret;
  const answer = (await questions.question(secret ? "" : words)).trim();
  hidden = false;
  if (secret) say();
  return answer || fallback;
}
const yes = async (question, fallback = "y") => /^y/i.test(await ask(`${question} (y/n)`, fallback));

// --- Cloudflare -------------------------------------------------------------------------------

const wranglerFile = join(ROOT, "node_modules", "wrangler", "bin", "wrangler.js");
const account = () => (existsSync(OWN) ? readOwn().account_id : undefined) ?? chosenAccount;
let chosenAccount;
/** Runs wrangler. `quiet` returns what it printed; otherwise it talks to the person directly. */
function wrangler(args, { quiet = false, input, env = {}, allowFailure = false } = {}) {
  if (!existsSync(wranglerFile)) stop("Run `npm install` in this folder first.");
  const id = account();
  // A waiting question holds the keyboard, and Ctrl-C with it. Closed, it reaches wrangler.
  if (process.stdin.isTTY) {
    questions?.close();
    questions = null;
  }
  const r = spawnSync(process.execPath, [wranglerFile, ...args], {
    cwd: ROOT,
    encoding: "utf8",
    input,
    stdio: quiet ? ["pipe", "pipe", "pipe"] : input === undefined ? "inherit" : ["pipe", "inherit", "inherit"],
    env: { ...process.env, ...(id ? { CLOUDFLARE_ACCOUNT_ID: id } : {}), ...env },
  });
  // Stopped by the person. Unwinding from here clears away anything half done on this computer.
  if (r.signal) stop("Stopped. Run the same command again to carry on.");
  if (r.status !== 0 && !allowFailure) stop(quiet ? `Cloudflare's tool said:\n${(r.stderr || r.stdout || "").trim()}` : "That step did not finish. What went wrong is printed above; nothing after it was done.");
  return { ok: r.status === 0, out: r.stdout ?? "", err: r.stderr ?? "" };
}
/** The JSON in what wrangler printed, past any notices. */
const json = (text) => {
  const starts = [text.indexOf("["), text.indexOf("{")].filter((n) => n >= 0);
  return JSON.parse(text.slice(Math.min(...starts)));
};

/** Makes sure this computer is signed in to Cloudflare, asking for it if not. Returns who as. */
function signedIn() {
  const who = () => {
    const r = wrangler(["whoami", "--json"], { quiet: true, allowFailure: true });
    try {
      const info = json(r.out);
      return info.loggedIn ? info : null;
    } catch {
      return null;
    }
  };
  let info = who();
  if (!info) {
    say("You are not signed in to Cloudflare. A browser window will open; sign in, or make a free account there.");
    wrangler(["login"]);
    info = who() ?? stop("Still not signed in to Cloudflare. Run this again when you are.");
  }
  return info;
}

/** For a server already known here: signed in, and to the account it is in. */
function reachAccount() {
  const accounts = signedIn().accounts ?? [];
  const { account_id } = readOwn();
  // A server.json from an early version does not say which account. Wrangler then asks, or uses the only one.
  if (account_id && accounts.length && !accounts.some((a) => a.id === account_id)) {
    stop("This computer is signed in to a different Cloudflare account from the one your server is in. Run `npx wrangler logout`, then this again, and sign in to the right one.");
  }
}

async function signIn() {
  const info = signedIn();
  const accounts = info.accounts ?? [];
  if (!accounts.length) stop("Your Cloudflare sign-in has no account. Open dash.cloudflare.com once, then run this again.");
  if (accounts.length === 1) return accounts[0].id;
  say("You have more than one Cloudflare account:");
  accounts.forEach((a, n) => say(`  ${n + 1}. ${a.name}`));
  const pick = Number(await ask("Which one should your server be in? Number:"));
  return accounts[pick - 1]?.id ?? stop("Pick one of the numbers.");
}

// --- This server's own values -----------------------------------------------------------------

function readOwn() {
  try {
    return JSON.parse(readFileSync(OWN, "utf8"));
  } catch {
    stop("server.json cannot be read. If you edited it, look for a comma missing between two lines, or one too many after the last.");
  }
}
function own() {
  if (!existsSync(OWN)) stop("There is no server.json here, so this copy does not know your server. Run `npm run setup` first. If you already have a server, setup finds it and keeps its data.");
  const values = readOwn();
  const problem = problemWith(values);
  if (problem) stop(`${problem} Run \`npm run setup\` to write it again.`);
  return values;
}
const keep = (values) => writeFileSync(OWN, `${JSON.stringify(values, null, 2)}\n`);
function build() {
  const config = deployConfig(readJsonc(readFileSync(join(ROOT, "wrangler.jsonc"), "utf8")), own());
  writeFileSync(BUILT, `${JSON.stringify(config, null, 2)}\n`);
  return config;
}

/**
 * Runs a longer wrangler step, and again if only the connection dropped, which is common in a
 * first upload. What arrived is kept, and a database change is made whole or not at all, so
 * trying again is safe. Anything else would only fail the same way. Returns wrangler's report.
 */
function patiently(args, env = {}) {
  const report = join(tmpdir(), `fit-${randomBytes(6).toString("hex")}.ndjson`);
  try {
    for (let attempt = 1; ; attempt++) {
      rmSync(report, { force: true });
      const { ok } = wrangler(args, { env: { ...env, WRANGLER_OUTPUT_FILE_PATH: report }, allowFailure: true });
      const lines = existsSync(report) ? readFileSync(report, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
      if (ok) return lines;
      if (attempt === TRIES || !lines.some((l) => droppedConnection(l))) {
        stop("That step did not finish. What went wrong is printed above. Nothing is lost: run the same command again to carry on.");
      }
      say(`\nThe connection to Cloudflare dropped. Trying again (${attempt + 1} of ${TRIES})...`);
    }
  } finally {
    rmSync(report, { force: true });
  }
}

/** Sends the code, with any secrets in the same step, so the server is never live without its key. Returns its addresses. */
function send(secrets = null) {
  build();
  const work = join(tmpdir(), `fit-${randomBytes(6).toString("hex")}`);
  mkdirSync(work, { mode: 0o700 });
  try {
    const args = ["deploy", "-c", BUILT];
    if (secrets) {
      const file = join(work, "secrets.json");
      writeFileSync(file, JSON.stringify(secrets), { mode: 0o600 });
      args.push("--secrets-file", file);
    }
    const targets = patiently(args).filter((l) => l.type === "deploy").flatMap((l) => l.targets ?? []);
    return targets.map((t) => (/^https?:/.test(t) ? t : `https://${t}`).replace(/ .*$/, "")).filter((t) => /^https:\/\/[^ ]+\.[a-z]/.test(t));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
const LEFT_BEHIND = /^fit-[0-9a-f]{12}(\.ndjson)?$/;
/** Clears what a run that was cut off (a power cut, a closed terminal) may have left: it can hold a key. */
function clearLeftBehind() {
  for (const name of readdirSync(tmpdir()).filter((n) => LEFT_BEHIND.test(n))) {
    const path = join(tmpdir(), name);
    try {
      // An hour old, so that nothing still running loses its files.
      if (Date.now() - statSync(path).mtimeMs > 3_600_000) rmSync(path, { recursive: true, force: true });
    } catch {
      // Someone else's, or gone already.
    }
  }
}
const migrate = () => patiently(["d1", "migrations", "apply", own().database_name, "--remote", "-c", BUILT], { CI: "1" });

const newKey = () => randomBytes(24).toString("base64url");
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

/**
 * The server must answer with the key and refuse without it. For its first minute or so a new
 * address answers "not found" on and off, so it has to be right three times running.
 */
async function prove(address, key) {
  const status = async (headers) => {
    try {
      return (await fetch(`${address}/v1/settings`, { headers, signal: AbortSignal.timeout(15_000) })).status;
    } catch {
      return 0;
    }
  };
  const until = Date.now() + 150_000;
  for (let good = 0; Date.now() < until; ) {
    const [withKey, without] = await Promise.all([status({ Authorization: `Bearer ${key}` }), status({})]);
    if (without >= 200 && without < 300) stop("Your server answered without the key, which it never should. Please report this before using it.");
    good = withKey === 200 && without === 401 ? good + 1 : 0;
    if (good === 3) return true;
    await wait(good ? 1000 : 5000);
  }
  return false;
}

function showConnection(address, key) {
  say();
  // Only on a screen: in a saved log it would be a picture of the key.
  const code = process.stdout.isTTY ? drawCode(encode(connectText(address, key), { ecc: "M", border: 3 }), process.stdout.columns ?? 80) : "";
  if (code) {
    say("In the app on your phone, tap Scan the code and point it at this:");
    say();
    say(code);
    say();
    say("Do not share a picture of it: the key is in it. Or type these two in instead:");
  } else say("Type these two into the app on your phone, or copy them across:");
  say();
  say(`  Server address   ${address}`);
  say(`  App key          ${key}`);
  say();
  say("The key opens all of your data, so treat it like a password. It is not saved anywhere on this");
  say("computer. If you lose it, or your phone, `npm run new-key` makes another and shuts the old one out.");
}

/** Asks another provider for one word, so a wrong key, model or address shows now and not at breakfast. Returns what is wrong, or null. */
async function tryProvider({ key, model, url }) {
  let status;
  try {
    const r = await fetch(`${url}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model, messages: [{ role: "user", content: "Answer with the word yes." }] }),
      redirect: "manual",
      signal: AbortSignal.timeout(60_000),
    });
    status = r.status;
    // Its own words are not shown: some providers repeat part of the key in them.
    if (r.ok) return (await r.json())?.choices ? null : "That address answered, but not the way an AI provider does. Check the address.";
  } catch {
    return status ? "That address answered, but not the way an AI provider does. Check the address." : "That address could not be reached. Check it, and your connection.";
  }
  if (status === 429 || status === 402) return `The provider answered ${status}: the key may have no credit, or be over its limit.`;
  return `The provider answered ${status}. Check the key, the model's exact name and the address.`;
}

/** The key, the model and the address, as the server keeps them, or "" for no AI. Asks again until they work. */
async function askForAi() {
  say("An AI coach is optional. With a key from an AI provider you get a morning note, food estimates from a");
  say("sentence or a photo, and a written weekly review. The provider charges you for what you use. Without");
  say("one, everything else works and you type food in by hand. You can add it later with `npm run ai-key`.");
  for (;;) {
    const key = await ask("AI key (it will not show; press Enter for none):", "", { secret: true });
    if (!key) return "";
    const url = providerAddress(await ask(`Whose key is it? Press Enter for Claude, or type ${Object.keys(PROVIDERS).join(", ")}, or another provider's address:`));
    if (url === null) say("\nThat is not a name from the list or an address starting with https://. Try again.\n");
    else if (!url) {
      if (!key.startsWith("sk-ant-")) {
        say("\nThat does not look like a Claude key: they start with sk-ant-. Try again, or press Enter for none.\n");
        continue;
      }
      const model = await ask("Which Claude model? Press Enter for the usual one:");
      return JSON.stringify({ key, ...(model ? { model } : {}) });
    } else {
      const model = await ask("Which model? Its exact name, from the provider's own list:");
      say("Trying it...");
      const wrong = model ? await tryProvider({ key, model, url }) : "A model is needed.";
      if (!wrong) {
        say("It works.");
        return JSON.stringify({ key, model, url });
      }
      say(`\n${wrong} Try again, or press Enter for none.\n`);
    }
  }
}

/** The secrets an AI key may be in: the one written now, and the one from when it could only be Claude's. */
const AI_SECRETS = ["COACH", "ANTHROPIC_API_KEY"];
const secretNames = (name) => json(wrangler(["secret", "list", "--name", name], { quiet: true }).out).map((s) => s.name);

// --- Commands --------------------------------------------------------------------------------

async function setup() {
  say("This makes your own server on Cloudflare: a database, and the program the app talks to.");
  say();
  const known = existsSync(OWN) ? readOwn() : {};
  if (known.account_id) reachAccount();
  chosenAccount = known.account_id ?? (await signIn());

  const name = known.name ?? (await ask("Name for your server (small letters, digits and dashes):", "make-me-fit"));
  if (!/^[a-z0-9](?:[a-z0-9-]{0,52}[a-z0-9])?$/.test(name)) stop("Use small letters, digits and dashes.");
  const there = wrangler(["deployments", "list", "--name", name, "--json"], { quiet: true, allowFailure: true });
  // A first upload that was cut off leaves a name with nothing behind it, which lists as empty.
  const exists = there.ok && json(there.out).length > 0;
  if (!there.ok && !/10007|does not exist|not found/i.test(there.err + there.out)) stop(`Could not check whether "${name}" is free:\n${(there.err || there.out).trim()}`);
  if (exists && !known.name && !(await yes(`There is already something called "${name}" in this account. Is it your Make Me Fit Please server?`, "n"))) {
    stop("Nothing was changed. Run this again and pick another name.");
  }

  // This copy has lost its server.json. The names can be found again; what was only in that file cannot.
  const recovered = {};
  if (exists && !known.name) {
    const bucket = `${name}-backups`;
    const buckets = wrangler(["r2", "bucket", "list"], { quiet: true, allowFailure: true });
    if (buckets.ok && new RegExp(`(^|\\s)${bucket}\\s*$`, "m").test(buckets.out)) {
      if (await yes(`Your weekly backups are in "${bucket}". Keep them switched on?`)) recovered.backups_bucket = bucket;
    } else say("No storage for weekly backups was found. If you had them on, run `npm run backups` after this.");
    if (!["domain", "workers_dev", "vars"].some((k) => k in known)) {
      say("\nThe server.json that was here may have held settings that cannot be read back from Cloudflare: your");
      say("own domain, the workers.dev address switched off, or anything under \"vars\". Setup would undo them.");
      if (!(await yes("Were there none of those, so it can carry on?", "n"))) {
        stop("Nothing was changed. Put those lines in a new server.json first, then run this again. The guide \"Set up your server\" shows how, under \"If server.json is lost\".");
      }
    }
  }

  const databases = () => json(wrangler(["d1", "list", "--json"], { quiet: true }).out);
  let database = known.database_name ?? name;
  if (exists && !known.name && !known.database_name) {
    // Usually it has the server's name, but not after going back to a saved copy.
    const names = databases().map((d) => d.name);
    say(`\nDatabases in this account: ${names.join(", ") || "none"}.`);
    database = await ask("Which one holds your data? If you ever went back to a saved copy, it is the one you made then:", names.includes(name) ? name : "");
  }
  const find = () => databases().find((d) => d.name === database);
  let found = find();
  // Never a new, empty one behind a server that is already in use.
  if (!found && exists) stop(`There is no database called "${database}" in this account, and your server needs the one it had. Nothing was changed.`);
  if (found && !known.database_id && !exists && !(await yes(`There is already a database called "${database}". Use it, with whatever is in it?`, "n"))) stop("Nothing was changed. Run this again and pick another name.");
  if (!found) {
    say(`Making the database "${database}"...`);
    wrangler(["d1", "create", database], { quiet: true });
    found = find() ?? stop("The database was made but cannot be found yet. Run this again in a minute.");
  }
  keep({ ...recovered, ...known, account_id: chosenAccount, name, database_name: database, database_id: found.uuid });

  build();
  say("Preparing the database...");
  migrate();

  const secretsThere = exists ? secretNames(name) : [];
  const hasKey = secretsThere.includes("APP_TOKEN");
  const key = hasKey ? null : newKey();
  const ai = AI_SECRETS.some((s) => secretsThere.includes(s)) ? "" : await askForAi();
  say();
  say("Sending the server to Cloudflare. The first time also sends the exercise pictures, so it can take");
  say("a few minutes. If Cloudflare asks you to pick a workers.dev address, any free name will do.");
  const secrets = { ...(key ? { APP_TOKEN: key } : {}), ...(ai ? { COACH: ai } : {}) };
  const addresses = send(Object.keys(secrets).length ? secrets : null);
  const address = addressOf(own(), addresses);
  if (!address) {
    // The key is already in place and is shown only once, so it is shown before stopping.
    if (key) say(`\n  App key   ${key}\n`);
    stop("Your server was sent, but Cloudflare did not say where it is. Its address is in dash.cloudflare.com, under Workers.");
  }
  keep({ ...own(), address });

  if (!key) {
    say();
    say(`Your server is up to date at ${address}. Its app key is unchanged. If you never saw the key, or want to connect another phone, run \`npm run new-key\`.`);
    return;
  }
  showConnection(address, key);
  say("\nChecking that it answers you and nobody else. This can take a few minutes...");
  if (await prove(address, key)) say("It does. The app can connect now.");
  else say("It has not answered yet. A brand-new address can take a few minutes; if the app cannot connect, wait and try again.");
  say(`\nGet the app: ${APP_RELEASES}`);
}

async function deploy() {
  own();
  build();
  migrate();
  const address = addressOf(own(), send());
  if (address && address !== own().address) keep({ ...own(), address });
  say(`\nDone. Your server is at ${address ?? own().name}.`);
}

async function update() {
  const values = own();
  const git = (...args) => spawnSync("git", args, { cwd: ROOT, encoding: "utf8" });
  if (git("rev-parse", "--is-inside-work-tree").status !== 0) stop("This folder was not made with `git clone`, so it cannot update itself. Clone the project again and copy your server.json into its worker folder.");
  if (git("status", "--porcelain", "--untracked-files=no").stdout.trim()) stop("Some of the project's files have been changed here, and an update would mix with them. Nothing was done. Undo your changes first. To keep them, see \"It did not work\" in the guide \"Update to a new version\".");
  say("Looking for a new release...");
  if (git("fetch", "--tags", "--quiet", "origin").status !== 0) stop("Could not reach GitHub. Nothing was done.");
  const latest = git("tag", "--list", "v*", "--sort=-v:refname").stdout.split("\n").find((t) => /^v\d+\.\d+(\.\d+)?$/.test(t));
  if (!latest) stop("There is no release yet.");
  const now = git("rev-parse", "HEAD").stdout.trim();
  if (git("rev-list", "-n", "1", latest).stdout.trim() === now) return say(`You already have the latest release, ${latest}.`);
  if (git("merge-base", "--is-ancestor", latest, "HEAD").status === 0) return say(`This copy is newer than the latest release, ${latest}. To send it to your server, run \`npm run deploy\`.`);
  // The new version is checked out in place of this one, which would leave the person's own commits behind.
  if (git("rev-list", "-n", "1", "HEAD", "--not", "--tags=v*").stdout.trim()) {
    stop(`This copy has commits of its own, and an update would leave them behind. Nothing was done. To keep them, run \`git merge ${latest}\`, \`npm ci\` and \`npm run deploy\`.`);
  }
  if (!(await yes(`Update to ${latest}?`))) return;

  const folder = join(ROOT, "backups");
  mkdirSync(folder, { recursive: true });
  const file = join(folder, `before-${latest}-${new Date().toISOString().slice(0, 16).replace(":", "")}.sql`);
  build();
  say("Saving a copy of your data first...");
  // Only this user of the computer can read it, from the moment it is made.
  const mask = process.umask(0o077);
  try {
    wrangler(["d1", "export", values.database_name, "--remote", "--output", file, "-c", BUILT]);
  } finally {
    process.umask(mask);
  }
  chmodSync(file, 0o600);
  say(`Saved to ${file}`);

  if (git("checkout", "--quiet", latest).status !== 0) stop(`Could not switch to ${latest}. Your server was not touched.`);
  const install = spawnSync("npm", ["ci"], { cwd: ROOT, stdio: "inherit", shell: process.platform === "win32" });
  if (install.status !== 0) {
    git("checkout", "--quiet", now);
    stop("Installing the new version failed, so this copy went back to the old one. Your server was not touched. Run `npm ci` before anything else here, and try again when it works.");
  }
  // The new version's own deploy, in case how it is done has changed.
  const done = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "deploy"], { cwd: ROOT, stdio: "inherit" });
  if (done.status !== 0) stop(`The update did not finish. The old version still works with your data. Try \`npm run deploy\` again, or go back with \`git checkout ${now.slice(0, 9)}\`, \`npm ci\` and \`npm run deploy\`.`);
  say(`\nYour server is on ${latest}. Get the matching app: ${APP_RELEASES}`);
}

function setSecret(name, value) {
  build();
  wrangler(["secret", "put", name, "-c", BUILT], { quiet: true, input: `${value}\n` });
}

async function newKeyCommand() {
  const { address } = own();
  if (!(await yes("Make a new app key? Every phone using the old one stops working until you enter the new one."))) return;
  const key = newKey();
  setSecret("APP_TOKEN", key);
  if (address) {
    // Shown first: it is in force already, and is kept nowhere else.
    showConnection(address, key);
    say("\nChecking that it works. This can take a minute or two...");
    say((await prove(address, key)) ? "It does." : "It has not answered yet.");
    say("\nFor a minute or two Cloudflare may still refuse the new key now and then. If the app says it is not");
    say("right, wait a moment and try again.");
  } else say(`\n  App key   ${key}\n`);
}

async function aiKey() {
  const { name } = own();
  const ai = await askForAi();
  build();
  if (ai) {
    setSecret("COACH", ai);
    return say("Done. The coach is on; open the app to see it.");
  }
  if (await yes("Remove the AI key from your server?", "n")) {
    const there = secretNames(name);
    for (const secret of AI_SECRETS.filter((s) => there.includes(s))) wrangler(["secret", "delete", secret, "-c", BUILT], { env: { CI: "1" } });
    say("Done. The coach is off.");
  }
}

async function partner() {
  const { address } = own();
  say("This makes a read-only page of your progress for one other person: your streak, weight, and the last");
  say("two weeks. It opens with a private link and then a PIN. Running it again replaces both.");
  if (!(await yes("Make the page?"))) return;
  const code = randomBytes(24).toString("hex");
  const pin = String(randomInt(0, 1_000_000)).padStart(6, "0");
  setSecret("VIEW_PIN", pin);
  setSecret("VIEW_TOKEN", code);
  say(`\n  Link   ${address ?? "https://<your server>"}/r/${code}`);
  say(`  PIN    ${pin}\n`);
  say("Send the link and the PIN separately. Then put their name in the app: Settings, About you.");
}

async function backups() {
  const values = own();
  if (values.backups_bucket) return say("Weekly backups are already on. Settings, Backup in the app shows when the last copy was made.");
  say("Every Monday a full copy of your data is saved to Cloudflare's file storage, R2. It has a free");
  say("allowance far larger than this needs, but Cloudflare asks for a payment card to switch R2 on.");
  if (!(await yes("Switch weekly backups on?"))) return;
  const bucket = `${values.name}-backups`;
  const made = wrangler(["r2", "bucket", "create", bucket], { quiet: true, allowFailure: true });
  if (!made.ok && !/already exists|10004/i.test(made.err + made.out)) stop(`Could not make the storage. If R2 is not switched on yet, do that at dash.cloudflare.com under R2, then run this again.\n${made.err.trim()}`);
  keep({ ...values, backups_bucket: bucket });
  try {
    send();
  } catch (error) {
    // Not on until the server has it, so running this again does the whole of it again.
    keep(values);
    throw error;
  }
  say("Done. The first copy is made next Monday; Settings, Backup in the app shows the date.");
}

async function restore() {
  const { address } = own();
  if (!address) stop("Run `npm run setup` first.");
  const file = process.argv[3];
  if (!file) stop("Say which file: npm run restore -- backup.json");
  let data;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    stop(`Could not read ${file} as a backup.`);
  }
  const tables = Object.entries(data).filter(([, rows]) => Array.isArray(rows));
  if (!tables.length) stop(`${file} is not a backup from this app.`);
  say(`Backup from ${data.exported_at}:`);
  for (const [name, rows] of tables) say(`  ${name}: ${rows.length}`);
  if (!(await yes("Replace everything on your server with this?", "n"))) return say("Nothing was changed.");
  const headers = { Authorization: `Bearer ${await ask("Your app key (it will not show):", "", { secret: true })}`, "Content-Type": "application/json" };
  const call = (path, init = {}) => fetch(`${address}${path}`, { ...init, headers, signal: AbortSignal.timeout(120_000) }).catch(() => stop("Could not reach your server."));
  const current = await call("/v1/export");
  if (current.status === 401) stop("That app key is not right. Nothing was changed.");
  if (!current.ok) stop(`Could not read what is on your server now (${current.status}). Nothing was changed.`);
  // What is there now is kept next to the backup, so a restore can itself be undone.
  const before = `${file.replace(/\.json$/, "")}.before-restore-${Date.now()}.json`;
  writeFileSync(before, await current.text(), { mode: 0o600 });
  say(`Saved what was there to ${before}`);
  const done = await call("/v1/import", { method: "POST", body: JSON.stringify({ confirm: "replace-everything", data }) });
  const result = await done.json().catch(() => ({}));
  if (!done.ok) stop(result.error ?? `The restore failed (${done.status}).`);
  say("Done. Open the app to see it.");
}

async function hevy() {
  const { address } = own();
  if (!address) stop("Run `npm run setup` first.");
  say("This copies your past workouts in from Hevy. It needs Hevy Pro, and an API key from the Hevy");
  say("website under Settings, Developer.");
  const key = await ask("Hevy API key (it will not show):", "", { secret: true });
  if (!key) stop("Nothing was changed.");
  const appKey = await ask("Your app key (it will not show):", "", { secret: true });
  const headers = { Authorization: `Bearer ${appKey}` };
  const answer = async (path, init = {}) => {
    const r = await fetch(`${address}${path}`, { ...init, headers, signal: AbortSignal.timeout(120_000) }).catch(() => stop("Could not reach your server."));
    if (r.status === 401) stop("That app key is not right. Nothing was imported.");
    return { ok: r.ok, body: await r.json().catch(() => ({})) };
  };
  await answer("/v1/settings");
  setSecret("HEVY_API_KEY", key);
  await wait(5000);
  let page = 1;
  for (let n = 0; n < 500; n++) {
    const { ok, body } = await answer(`/v1/hevy/import?page=${page}`, { method: "POST" });
    if (!ok) stop(`The import stopped at page ${page}: ${body.error ?? "no reason was given"}. Run this again to carry on.`);
    say(`  up to page ${body.done ? "the last" : body.next_page - 1}`);
    if (body.done) break;
    page = body.next_page;
  }
  say("Done. Your past workouts are in the app under Train, History.");
}

const COMMANDS = { setup, deploy, update, "new-key": newKeyCommand, "ai-key": aiKey, partner, backups, restore, hevy };
/** These talk to Cloudflare for a server already known here. Setup signs in by itself; a restore needs only the app key. */
const NEED_CLOUDFLARE = ["deploy", "update", "new-key", "ai-key", "partner", "backups", "hevy"];
const command = COMMANDS[process.argv[2]];
// Without a listener these end the program on the spot, leaving the file with the keys in it. With
// one, wrangler is stopped by the same signal, the step under way unwinds, and then this runs.
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => process.exit(130));
// Opened now: opened for the first time once the terminal has closed, it would wait for ever.
void process.stderr;
try {
  if (!command) stop(`Use one of: ${Object.keys(COMMANDS).join(", ")}.`);
  clearLeftBehind();
  if (NEED_CLOUDFLARE.includes(process.argv[2])) {
    own();
    reachAccount();
  }
  await command();
} catch (error) {
  // Ctrl-C or Ctrl-D at a question is an answer too.
  const left = error?.code === "ABORT_ERR";
  if (!(error instanceof Stop) && !left) throw error;
  console.error(`\n${left ? "Stopped." : error.message}`);
  process.exitCode = 1;
} finally {
  questions?.close();
}
