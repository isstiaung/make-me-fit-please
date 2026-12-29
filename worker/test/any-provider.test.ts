// The coach with a provider other than Claude: a stand-in for one runs on this computer, and is
// asked through the server's own routes.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import Anthropic from "@anthropic-ai/sdk";
import { coachFailure } from "../src/coach";
import { credentials, DEFAULT_MODEL, hasCoach } from "../src/server";
import { at, startBackend, type Backend } from "./backend";

type Asked = { path?: string; key?: string; body: any };
type Answer = { status?: number; body?: unknown; headers?: Record<string, string> };
const KEY = "a-made-up-key";
const says = (content: unknown, more = {}): Answer => ({ body: { choices: [{ finish_reason: "stop", message: { content, ...more } }] } });

let provider: Server;
let url: string;
let b: Backend;
let asked: Asked[] = [];
let answer: (asked: Asked) => Answer;

beforeAll(async () => {
  provider = createServer((req, res) => {
    let text = "";
    req.on("data", (part) => (text += part));
    req.on("end", () => {
      const one = { path: req.url, key: req.headers.authorization, body: JSON.parse(text) };
      asked.push(one);
      const { status = 200, body = {}, headers = {} } = answer(one);
      res.writeHead(status, { "Content-Type": "application/json", ...headers }).end(typeof body === "string" ? body : JSON.stringify(body));
    });
  });
  await new Promise<void>((done) => provider.listen(0, "127.0.0.1", done));
  url = `http://127.0.0.1:${(provider.address() as AddressInfo).port}/v1`;
  vi.useFakeTimers({ toFake: ["Date"] });
  b = await startBackend({ vars: { COACH: JSON.stringify({ key: KEY, model: "some-model", url }) } });
}, 30_000);
afterAll(async () => {
  await b?.stop();
  vi.useRealTimers();
  provider?.close();
});
beforeEach(async () => {
  asked = [];
  await b.reset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const DAY = "2027-01-13";
const SOUP = { entries: [{ description: "Lentil soup", quantity: "1 bowl", kcal: 300, protein_g: 18 }], note: "One bowl." };
const NOTE = { opening: "Up.", focus: "Train.", protein_plan: "Eggs." };
const PHOTO = { media_type: "image/jpeg", data: "AAAA" };
const eat = (body: object = { text: "a bowl of lentil soup" }) => {
  at(DAY, "12:00");
  return b.send("POST", `/v1/day/${DAY}/log`, body);
};

describe("a coach from any provider", () => {
  it("is sent the key, the model, the words and the shape to answer in, and its estimate is logged", async () => {
    answer = () => says(JSON.stringify(SOUP));
    const { status, body } = await eat();
    expect([status, body.note, body.added]).toEqual([200, "One bowl.", SOUP.entries]);
    expect(asked).toHaveLength(1);
    const [{ path, key, body: sent }] = asked;
    expect([path, key, sent.model]).toEqual(["/v1/chat/completions", `Bearer ${KEY}`, "some-model"]);
    expect(sent.messages.map((m: any) => m.role)).toEqual(["system", "user"]);
    expect(sent.messages[1].content).toContain("a bowl of lentil soup");
    const { type, json_schema } = sent.response_format;
    expect([type, json_schema.strict]).toEqual(["json_schema", true]);
    // What the strict providers insist on: every field required, nothing extra, and no limits on numbers.
    const entry = json_schema.schema.properties.entries.items;
    expect(entry.additionalProperties).toBe(false);
    expect(entry.required).toEqual(Object.keys(entry.properties));
    expect(JSON.stringify(json_schema.schema)).not.toMatch(/minimum|maximum|\$schema/);
  });

  it("writes the morning note too", async () => {
    answer = () => says(JSON.stringify(NOTE));
    at(DAY, "07:00");
    const { status, body } = await b.send("POST", `/v1/day/${DAY}/brief`, {});
    expect(status).toBe(200);
    expect(body.brief).toMatchObject(NOTE);
    expect(asked[0].body.response_format.json_schema.name).toBe("morning_note");
  });

  it("is asked again in words alone when its model cannot be held to a shape", async () => {
    answer = ({ body }) => (body.response_format ? { status: 400, body: { error: { message: "response_format is not supported" } } } : says(`<think>{hmm}</think>\nHere it is:\n\`\`\`json\n${JSON.stringify({ ...SOUP, entries: [{ ...SOUP.entries[0], kcal: 299.6 }] })}\n\`\`\``));
    const { status, body } = await eat();
    expect([status, body.added[0].kcal, asked.length]).toEqual([200, 300, 2]);
    expect(asked[1].body.messages[0].content).toContain('"protein_g"');
  });

  it("is given a photo, and one it cannot see is said so plainly", async () => {
    answer = () => says(JSON.stringify(SOUP));
    expect((await eat({ image: PHOTO })).status).toBe(200);
    expect(asked[0].body.messages[1].content[0]).toEqual({ type: "image_url", image_url: { url: "data:image/jpeg;base64,AAAA" } });
    answer = () => ({ status: 404, body: { error: { message: "No endpoints found that support image input" } } });
    expect(await eat({ image: PHOTO })).toEqual({ status: 422, body: { error: "Your AI model could not use the photo. Type what you ate instead." } });
  });

  it("has an answer that does not fit thrown away, and nothing is logged", async () => {
    for (const bad of [says("Sounds tasty!"), says(JSON.stringify({ food: "soup" })), says(null), says(JSON.stringify({ ...SOUP, entries: [{ ...SOUP.entries[0], kcal: -90_000 }] })), { body: "<html>" }, { body: {} }]) {
      answer = () => bad;
      expect(await eat()).toEqual({ status: 502, body: { error: "The coach's answer made no sense. Try again." } });
    }
    expect((await b.send("GET", `/v1/day/${DAY}`)).body.entries).toEqual([]);
  });

  it("says what is wrong in plain words, and never repeats what the provider said", async () => {
    const refused = "Your AI provider refused the key or the model. Run npm run ai-key on your computer.";
    const cases: [number, string, number, string][] = [
      [401, "Incorrect API key provided: a-made-up-key", 503, refused],
      [400, "Please pass a valid API key", 503, refused],
      [404, "The model does not exist", 503, refused],
      [402, "This request requires more credits", 503, "Your AI provider says there is not enough credit."],
      [429, "insufficient_quota", 503, "Your AI provider says there is not enough credit."],
      [429, "Slow down", 429, "coach is busy, try again in a minute"],
      [500, "Oh no", 502, "coach request failed"],
    ];
    for (const [status, message, ours, error] of cases) {
      answer = () => ({ status, body: { error: { message } } });
      expect(await eat(), message).toEqual({ status: ours, body: { error } });
    }
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(KEY);
    answer = () => says(null, { refusal: "I cannot help with that." });
    expect(await eat()).toEqual({ status: 422, body: { error: "The model declined to process this entry." } });
  }, 20_000);

  it("tries once more after a hiccup, and never follows the address elsewhere with the key", async () => {
    answer = () => (asked.length === 1 ? { status: 503 } : says(JSON.stringify(SOUP)));
    expect((await eat()).status).toBe(200);
    expect(asked).toHaveLength(2);
    asked = [];
    answer = () => ({ status: 307, headers: { Location: `${url}/elsewhere` } });
    expect((await eat()).status).toBe(502);
    expect(asked.map((a) => a.path)).toEqual(["/v1/chat/completions"]);
  });
});

describe("who the coach is", () => {
  const set = (value: object) => ({ COACH: JSON.stringify(value) });
  it("is nobody without a key", () => {
    expect(hasCoach({})).toBe(false);
  });
  it("is Claude with no address, and a key from before there was a choice still works", () => {
    expect(credentials({ ANTHROPIC_API_KEY: "old" })).toEqual({ apiKey: "old", authToken: undefined, model: DEFAULT_MODEL });
    expect(credentials(set({ key: "new" }))).toEqual({ apiKey: "new", model: DEFAULT_MODEL });
    expect(credentials({ ...set({ key: "new", model: "another-claude" }), ANTHROPIC_API_KEY: "old" })).toEqual({ apiKey: "new", model: "another-claude" });
  });
  it("is off, and not somebody else, when the setting cannot be used", () => {
    for (const COACH of ["not json", "null", JSON.stringify({ key: "k", url: "https://ai.example.com" }), JSON.stringify({ key: "k", model: "m", url: "http://ai.example.com" })]) expect(hasCoach({ COACH, ANTHROPIC_API_KEY: "old" }), COACH).toBe(false);
  });
  it("says the same about a wrong Claude key or model name", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const status of [401, 403, 404]) expect(coachFailure(Anthropic.APIError.generate(status, {}, "no", new Headers()))?.error, String(status)).toMatch(/refused the key or the model/);
    expect(coachFailure(Anthropic.APIError.generate(500, {}, "no", new Headers()))?.error).toBe("coach request failed");
  });
});
