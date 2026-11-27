// Restores a backup file into the backend, replacing everything there.
//
//   node scripts/restore.mjs <backup.json> <backend-url> <app-token> --yes
//
// Before replacing anything it saves what is currently in the backend next to the backup
// file, so a restore can itself be undone.
import { readFile, writeFile } from "node:fs/promises";

const [file, url, token, yes] = process.argv.slice(2);
if (!file || !url || !token) {
  console.error("Usage: node scripts/restore.mjs <backup.json> <backend-url> <app-token> --yes");
  process.exit(1);
}
const base = url.replace(/\/$/, "");
const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

const data = JSON.parse(await readFile(file, "utf8"));
const tables = Object.entries(data).filter(([, v]) => Array.isArray(v));
console.log(`Backup from ${data.exported_at}:`);
for (const [name, rows] of tables) console.log(`  ${name}: ${rows.length}`);

if (yes !== "--yes") {
  console.log("\nNothing was changed. Add --yes to replace everything in the backend with this file.");
  process.exit(0);
}

const current = await fetch(`${base}/v1/export`, { headers });
if (!current.ok) throw new Error(`Could not read the current data (${current.status}); nothing was changed.`);
const safety = `${file.replace(/\.json$/, "")}.before-restore-${Date.now()}.json`;
await writeFile(safety, await current.text());
console.log(`\nSaved what was there to ${safety}`);

const response = await fetch(`${base}/v1/import`, {
  method: "POST",
  headers,
  body: JSON.stringify({ confirm: "replace-everything", data }),
});
const result = await response.json();
if (!response.ok) throw new Error(result.error ?? `Restore failed (${response.status})`);
console.log("Restored:", result.restored);
