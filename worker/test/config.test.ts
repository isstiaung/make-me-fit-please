// The public configuration has nothing personal in it, and a person's own values go over it.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { encode } from "uqr";
import { describe, expect, it } from "vitest";
import { readPaste } from "../../app/src/address";
// @ts-expect-error plain JavaScript, shared with the setup command
import { addressOf, connectText, deployConfig, drawCode, droppedConnection, problemWith, providerAddress, PROVIDERS, readJsonc } from "../scripts/config.mjs";

const text = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");
const shared = readJsonc(text);
const own = { account_id: "a".repeat(32), name: "my-fit", database_name: "my-fit", database_id: "00000000-0000-4000-8000-000000000000" };

describe("the server's configuration", () => {
  it("holds nobody's ids, domain or sign-in settings", () => {
    expect(text).not.toMatch(/[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-/);
    expect(Object.keys(shared)).not.toEqual(expect.arrayContaining(["routes"]));
    for (const key of ["account_id", "routes", "vars", "r2_buckets"]) expect(shared[key], key).toBeUndefined();
    expect(shared.d1_databases[0].database_id).toBeUndefined();
  });
  it("takes a person's own values, and anything new in the public file by itself", () => {
    const made = deployConfig({ ...shared, something_new: true }, own);
    expect(made).toMatchObject({ name: "my-fit", something_new: true, triggers: shared.triggers, assets: shared.assets, d1_databases: [{ binding: "DB", database_id: own.database_id }] });
    expect(made.routes).toBeUndefined();
    expect(made.r2_buckets).toBeUndefined();
    const more = deployConfig(shared, { ...own, backups_bucket: "b", domain: "fit.example.com", vars: { PAGES_HOST: "fit.example.com" } });
    expect(more).toMatchObject({ r2_buckets: [{ binding: "BACKUPS", bucket_name: "b" }], routes: [{ pattern: "fit.example.com", custom_domain: true }], vars: { PAGES_HOST: "fit.example.com" }, workers_dev: true });
  });
  it("turns the workers.dev address off only when asked, and only with a domain to use instead", () => {
    const closed = { ...own, domain: "fit.example.com", workers_dev: false, address: "https://my-fit.me.workers.dev" };
    expect(deployConfig(shared, closed)).toMatchObject({ workers_dev: false, preview_urls: false, routes: [{ pattern: "fit.example.com" }] });
    expect(() => deployConfig(shared, { ...own, workers_dev: false })).toThrow(/no address/);
    expect(addressOf(closed, ["https://fit.example.com"])).toBe("https://fit.example.com");
    expect(addressOf({ ...own, domain: "fit.example.com" }, ["https://fit.example.com", "https://my-fit.me.workers.dev"])).toBe("https://my-fit.me.workers.dev");
  });
  it("refuses to deploy without a server to deploy to", () => {
    expect(problemWith(null)).toMatch(/not readable/);
    expect(() => deployConfig(shared, { name: "my-fit" })).toThrow(/no database/);
    expect(() => deployConfig(shared, { ...own, name: "My Fit" })).toThrow(/small letters/);
  });
});

describe("trying an upload again", () => {
  it("happens for a dropped connection, and not for a real refusal", () => {
    const failed = (message: string) => droppedConnection({ type: "command-failed", message });
    expect(failed("fetch failed")).toBe(true);
    expect(failed("The request to Cloudflare's API timed out.")).toBe(true);
    expect(failed("Authentication error [code: 10000]")).toBe(false);
    expect(droppedConnection({ type: "deploy", message: "timeout" })).toBe(false);
  });
});

describe("whose AI key it is", () => {
  it("is Claude's with nothing typed, or its name, or its address", () => {
    for (const typed of ["", "  ", "Claude", "anthropic", "https://api.anthropic.com/v1/"]) expect(providerAddress(typed), typed).toBe("");
  });
  it("can be a name from the list or any https address, tidied", () => {
    expect(providerAddress(" OpenAI ")).toBe(PROVIDERS.openai);
    expect(providerAddress("https://ai.example.com/v1/")).toBe("https://ai.example.com/v1");
    expect(providerAddress("https://ai.example.com/v1/chat/completions")).toBe("https://ai.example.com/v1");
    for (const url of Object.values(PROVIDERS)) expect(providerAddress(url as string)).toBe(url);
  });
  it("is refused when the key would travel in the open, or it is not an address", () => {
    for (const typed of ["http://ai.example.com/v1", "my provider", "constructor", "https://me:secret@ai.example.com", "https://ai.example.com/v1?key=1"]) expect(providerAddress(typed), typed).toBeNull();
  });
});

describe("the owner's commands", () => {
  it("start, and say what there is to choose from", () => {
    const r = spawnSync(process.execPath, [fileURLToPath(new URL("../scripts/server.mjs", import.meta.url))], { encoding: "utf8" });
    expect(r.stderr.trim()).toMatch(/^Use one of: setup, deploy, update,.* ai-key,/);
  });
});

describe("the code to scan", () => {
  const address = "https://my-fit.me.workers.dev";
  const key = "k".repeat(16) + "-_0123456789ABCDef";
  it("says what the app can read", () => {
    expect(readPaste(connectText(address, key))).toEqual({ url: address, key });
  });
  it("is drawn whole, two rows to a line, or not at all", () => {
    const code = encode(connectText(address, key), { ecc: "M", border: 3 });
    const lines = drawCode(code, 80).split("\n").map((l: string) => l.replace(/\x1b\[[0-9;]*m/g, ""));
    expect(lines).toHaveLength(Math.ceil(code.size / 2));
    // Read back from the picture, every square is where the code has it.
    const dark = (x: number, y: number) => (y % 2 ? "█▄" : "█▀").includes(lines[y >> 1][x]);
    for (let y = 0; y < code.size; y++) for (let x = 0; x < code.size; x++) expect(dark(x, y)).toBe(code.data[y][x]);
    expect(drawCode(code, code.size - 1)).toBe("");
  });
});
