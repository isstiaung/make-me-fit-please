// The two web pages behind Cloudflare Access, through the routes against a real
// local database. The tokens are signed here with a key made for the test, as Access signs its own.
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { accessKeys, signedIn } from "../src/access";
import { at, startBackend, type Backend } from "./backend";

const ISSUER = "https://team.example";
const HOST = "fit.example";
const PARTNER = "aud-partner";
const TESTS = "aud-another";
const SECRETS = { VIEW_TOKEN: "partner-code", VIEW_PIN: "4321" };

let sign: (aud: string, over?: { issuer?: string; expires?: string; key?: CryptoKey; email?: string | null }) => Promise<string>;
let stranger: CryptoKey;
let b: Backend;
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  at("2026-12-28", "10:00");
  const ours = await generateKeyPair("RS256");
  stranger = (await generateKeyPair("RS256")).privateKey;
  const keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(ours.publicKey)), kid: "k1", alg: "RS256" }] });
  accessKeys.for = () => keys;
  sign = (aud, over = {}) =>
    new SignJWT(over.email === null ? {} : { email: over.email ?? "partner@example.com" })
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setIssuer(over.issuer ?? ISSUER)
      .setAudience(aud)
      .setIssuedAt()
      .setExpirationTime(over.expires ?? "1h")
      .sign(over.key ?? ours.privateKey);
  b = await startBackend();
}, 30_000);
afterAll(async () => {
  await b?.stop();
  vi.useRealTimers();
});
beforeEach(async () => {
  at("2026-12-28", "10:00");
  await b.reset();
  for (const k of Object.keys(b.env)) if (!["DB", "BACKUPS", "APP_TOKEN"].includes(k)) delete b.env[k];
  Object.assign(b.env, SECRETS);
});

const behindAccess = (which: Record<string, string>) => Object.assign(b.env, { ACCESS_ISSUER: ISSUER, PAGES_HOST: HOST, ...which });
const open = (path: string, token?: string, init: RequestInit = {}, host = HOST) =>
  b.raw(`https://${host}${path}`, { ...init, headers: { ...(token ? { "Cf-Access-Jwt-Assertion": token } : {}), ...(init.headers as Record<string, string>) } });

describe("a token from Access", () => {
  const app = { issuer: ISSUER, aud: PARTNER };
  it("says who signed in, and is refused when missing, expired, or for another application, team or key", async () => {
    expect(await signedIn(await sign(PARTNER), app)).toBe("partner@example.com");
    expect(await signedIn(await sign(PARTNER, { email: null }), app)).toBe("");
    expect(await signedIn(undefined, app)).toBeNull();
    expect(await signedIn("not.a.token", app)).toBeNull();
    expect(await signedIn(await sign(TESTS), app)).toBeNull();
    expect(await signedIn(await sign(PARTNER, { issuer: "https://other.example" }), app)).toBeNull();
    expect(await signedIn(await sign(PARTNER, { key: stranger }), app)).toBeNull();
    const old = await sign(PARTNER, { expires: "1h" });
    at("2026-12-28", "11:30");
    expect(await signedIn(old, app)).toBeNull();
  });
});

describe("the page with nothing in front of it", () => {
  it("does not exist until a PIN or Access is set, even with the right link", async () => {
    Object.assign(b.env, { VIEW_PIN: undefined });
    expect((await open("/r/partner-code")).status).toBe(404);
  });
});

describe("the pages before Access is set up", () => {
  it("ask for the PIN as they always have, on any address", async () => {
    const page = await open("/r/partner-code", undefined, {}, "old.workers.example");
    expect(page.status).toBe(401);
    expect(await page.text()).toContain("Enter the PIN");
    expect((await open("/r/wrong")).status).toBe(404);
    const pin = await open("/r/partner-code", undefined, { method: "POST", body: new URLSearchParams({ pin: "4321" }) });
    expect([pin.status, pin.headers.get("Set-Cookie")]).toEqual([303, expect.stringContaining("Path=/r")]);
  });
});

describe("the pages behind Access", () => {
  it("open with the sign-in and the link's code, and no PIN", async () => {
    behindAccess({ ACCESS_AUD_PARTNER: PARTNER });
    const partner = await open("/r/partner-code", await sign(PARTNER));
    expect(partner.status).toBe(200);
    const html = await partner.text();
    expect(html).toContain("Sam&#39;s progress");
    expect(html).not.toContain("Enter the PIN");
    expect(partner.headers.get("Cache-Control")).toBe("no-store");
  });

  it("refuse a request that did not come through Access, whatever else it carries", async () => {
    behindAccess({ ACCESS_AUD_PARTNER: PARTNER });
    expect((await open("/r/partner-code")).status).toBe(403);
    expect((await open("/r/partner-code", await sign(PARTNER, { key: stranger }))).status).toBe(403);
    expect((await open("/r/partner-code", await sign(PARTNER, { issuer: "https://other.example" }))).status).toBe(403);
    // A PIN remembered from before no longer opens anything.
    Object.assign(b.env, { ACCESS_AUD_PARTNER: "" });
    const cookie = (await open("/r/partner-code", undefined, { method: "POST", body: new URLSearchParams({ pin: "4321" }) })).headers.get("Set-Cookie")!.split(";")[0];
    expect((await open("/r/partner-code", undefined, { headers: { Cookie: cookie } })).status).toBe(200);
    Object.assign(b.env, { ACCESS_AUD_PARTNER: PARTNER });
    expect((await open("/r/partner-code", undefined, { headers: { Cookie: cookie } })).status).toBe(403);
  });

  it("still need the right code in the link, and say nothing about a wrong one", async () => {
    behindAccess({ ACCESS_AUD_PARTNER: PARTNER });
    const wrong = await open("/r/guess", await sign(PARTNER));
    expect([wrong.status, await wrong.text()]).toEqual([404, "Not found"]);
    Object.assign(b.env, { VIEW_TOKEN: undefined });
    expect((await open("/r/undefined", await sign(PARTNER))).status).toBe(404);
  });

  it("refuse a sign-in made for another application of the same team", async () => {
    behindAccess({ ACCESS_AUD_PARTNER: PARTNER });
    expect((await open("/r/partner-code", await sign(TESTS))).status).toBe(403);
  });

  it("live only on the address Access covers: a link on the old address is sent there, and nothing is served on it", async () => {
    behindAccess({ ACCESS_AUD_PARTNER: PARTNER });
    const old = await open("/r/partner-code", await sign(PARTNER), {}, "old.workers.example");
    expect([old.status, old.headers.get("Location")]).toEqual([302, `https://${HOST}/r/partner-code`]);
    // A wrong code is sent on the same way, so the old address tells nobody which codes are real.
    expect((await open("/r/guess", undefined, {}, "old.workers.example")).headers.get("Location")).toBe(`https://${HOST}/r/guess`);
    expect((await open("/r/partner-code", undefined, { method: "POST", body: new URLSearchParams({ pin: "4321" }) }, "old.workers.example")).status).toBe(404);
  });

  it("leave the app's own routes and the PIN box of a signed-in visitor alone", async () => {
    behindAccess({ ACCESS_AUD_PARTNER: PARTNER });
    expect((await b.send("GET", "/v1/settings")).status).toBe(200);
    const pin = await open("/r/partner-code", await sign(PARTNER), { method: "POST", body: new URLSearchParams({ pin: "0000" }) });
    expect([pin.status, pin.headers.get("Location")]).toEqual([303, "/r/partner-code"]);
    expect((await b.DB.prepare("SELECT COUNT(*) AS n FROM pin_attempt").first<{ n: number }>())!.n).toBe(0);
  });
});
