// The licence texts of the code that goes into the app, for a release to carry. Read from the
// installed packages, so it always matches what was built.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const LICENCE = /^(licen[cs]e|notice|copying)([.-].*)?$/i;

export function licences(app) {
  const { packages } = JSON.parse(readFileSync(join(app, "package-lock.json"), "utf8"));
  const groups = new Map();
  const without = [];
  for (const [path, info] of Object.entries(packages)) {
    // Tools used only to build are not in the app.
    if (!path || info.dev || info.devOptional || !existsSync(join(app, path))) continue;
    const name = `${path.split("node_modules/").at(-1)} ${info.version}`;
    const files = readdirSync(join(app, path)).filter((f) => LICENCE.test(f) && !/\.(js|ts|json)$/i.test(f));
    if (!files.length) {
      without.push(`${name} (${info.license ?? "see its own page"})`);
      continue;
    }
    const text = files.map((f) => readFileSync(join(app, path, f), "utf8").trim()).join("\n\n");
    groups.set(text, [...(groups.get(text) ?? []), name]);
  }
  const line = "=".repeat(80);
  return [
    "Make Me Fit Please contains the code below, under the licences given with it.",
    "It also contains Android libraries. AndroidX, Kotlin, OkHttp, Firebase, Guava, Glide, ZXing and most",
    "others are under the Apache License 2.0, whose text is below. Fresco and some smaller ones are under the",
    "MIT or BSD licences. The parts of Google Play services that notifications need, and the Play install",
    "referrer library, are under the Android Software Development Kit License,",
    "https://developer.android.com/studio/terms.",
    "It contains the Big Shoulders and Hanken Grotesk fonts too, under the SIL Open Font License 1.1, whose",
    "text comes first. Its icons are Material Design Icons by",
    "Pictogrammers, under the Apache License 2.0. The exercise pictures it shows come from your own server.",
    `${line}\nThe fonts\n${line}\n\n${readFileSync(join(app, "assets/fonts-licence.txt"), "utf8").trim()}`,
    ...[...groups].map(([text, names]) => `${line}\n${[...new Set(names)].join("\n")}\n${line}\n\n${text}`),
    `${line}\nThese name a licence but come without its text:\n${line}\n\n${[...new Set(without)].join("\n")}`,
  ].join("\n\n") + "\n";
}
