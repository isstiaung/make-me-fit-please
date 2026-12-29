// Builds the app file for a GitHub release and signs it: `npm run release`. For the maintainer.
//
// The signing key is never in the repository. Its details are read from the file named by
// MAKE_ME_FIT_SIGNING, or ~/.config/make-me-fit-please/keystore.properties: storeFile,
// storePassword, keyAlias and keyPassword. `--unsigned-check` builds and checks without it.
//
// app/.env, which developers use to skip the connect screen, is kept out of the build, and the
// finished file is searched for its values before anything is signed.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { licences } from "./licences.mjs";

const APP = join(dirname(fileURLToPath(import.meta.url)), "..");
const trial = process.argv.includes("--unsigned-check");
const stop = (why) => {
  console.error(`\n${why}`);
  process.exit(1);
};
const run = (cmd, args, options = {}) => {
  const r = spawnSync(cmd, args, { cwd: APP, stdio: "inherit", ...options });
  if (r.status !== 0) stop(`${cmd} ${args[0]} failed.`);
  return r;
};
const pairs = (path) =>
  Object.fromEntries(
    readFileSync(path, "utf8")
      .split("\n")
      .filter((l) => /^\s*[^#\s][^=]*=/.test(l))
      .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]),
  );

const signingFile = process.env.MAKE_ME_FIT_SIGNING ?? join(homedir(), ".config/make-me-fit-please/keystore.properties");
if (!trial && !existsSync(signingFile)) stop(`There is no signing file at ${signingFile}.`);
const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT ?? join(homedir(), "Library/Android/sdk");
const tools = existsSync(join(sdk, "build-tools")) ? readdirSync(join(sdk, "build-tools")).sort((a, b) => b.localeCompare(a, "en", { numeric: true })) : [];
if (!tools.length) stop("Android's build tools were not found. Set ANDROID_HOME.");
const apksigner = join(sdk, "build-tools", tools[0], "apksigner");

const dirty = spawnSync("git", ["status", "--porcelain"], { cwd: APP, encoding: "utf8" }).stdout.trim();
if (dirty && !trial) stop("There are changes that are not committed. A release is built from a commit.");

run("npm", ["run", "check"]);

// A fresh temporary folder, so Metro has no cache of a build that did have an address in it.
const temp = mkdtempSync(join(tmpdir(), "mmf-release-"));
const env = { ...process.env, EXPO_NO_DOTENV: "1", TMPDIR: temp, NODE_ENV: "production" };
for (const key of Object.keys(env)) if (key.startsWith("EXPO_PUBLIC_")) delete env[key];
run("npx", ["expo", "prebuild", "-p", "android", "--clean", "--no-install"], { env });
// Compiled parts remember where their source was. This keeps the builder's home folder, and the
// name in it, out of the file. Android's build tools only take such a setting from Gradle.
const hide = join(temp, "hide-paths.gradle");
writeFileSync(
  hide,
  `allprojects {
  ["com.android.application", "com.android.library"].each { id ->
    plugins.withId(id) {
      android.defaultConfig.externalNativeBuild.cmake {
        cFlags "-ffile-prefix-map=${homedir()}=/build"
        cppFlags "-ffile-prefix-map=${homedir()}=/build"
      }
    }
  }
}
`,
);
run("./gradlew", ["assembleRelease", "-q", "--init-script", hide, "-PreactNativeArchitectures=arm64-v8a,armeabi-v7a"], { cwd: join(APP, "android"), env });
rmSync(temp, { recursive: true, force: true });

const built = join(APP, "android/app/build/outputs/apk/release/app-release.apk");
const bundle = spawnSync("unzip", ["-p", built, "assets/index.android.bundle"], { maxBuffer: 1 << 28 }).stdout;
if (!bundle?.length) stop("The built file has no app code in it.");
const local = existsSync(join(APP, ".env")) ? pairs(join(APP, ".env")) : {};
for (const [name, value] of Object.entries(local)) {
  const bare = value.replace(/^["']|["']$/g, "").replace(/^https?:\/\//, "");
  if (bare.length > 5 && bundle.includes(bare)) stop(`The built file contains ${name} from app/.env. It was not signed.`);
}
const everything = spawnSync("unzip", ["-p", built], { maxBuffer: 1 << 30 }).stdout;
if (!everything?.length) stop("The built file could not be read back.");
if (everything.includes(homedir())) stop(`The built file contains the path of your home folder, ${homedir()}. It was not signed.`);
// Its libraries report to Google, and the app promises that it contacts only the owner's server and GitHub.
if (/libbarhopper|mlkit/i.test(spawnSync("unzip", ["-l", built], { encoding: "utf8" }).stdout)) stop("The built file contains Google's ML Kit, which reports to Google. It was not signed.");
console.log("\nNothing from app/.env, and no path from this computer, is in the build, and Google's ML Kit is not.");

const out = join(APP, "dist");
mkdirSync(out, { recursive: true });
const file = join(out, trial ? "unsigned-check.apk" : "make-me-fit-please.apk");
if (trial) {
  copyFileSync(built, file);
} else {
  const key = pairs(signingFile);
  // Passwords go through the environment, so they never show in the list of running programs.
  run(apksigner, ["sign", "--ks", key.storeFile, "--ks-key-alias", key.keyAlias, "--ks-pass", "env:MMF_STORE", "--key-pass", "env:MMF_KEY", "--v4-signing-enabled", "false", "--out", file, built], {
    env: { ...process.env, MMF_STORE: key.storePassword, MMF_KEY: key.keyPassword },
  });
}
const texts = join(out, "make-me-fit-please-licences.txt");
writeFileSync(texts, licences(APP));
const { version, android } = JSON.parse(readFileSync(join(APP, "app.json"), "utf8")).expo;
const certs = spawnSync(apksigner, ["verify", "--print-certs", file], { encoding: "utf8" }).stdout;
console.log(`\n${file}\n${texts}`);
console.log(`Version ${version} (${android.versionCode})`);
console.log(`SHA-256 of the file:        ${createHash("sha256").update(readFileSync(file)).digest("hex")}`);
console.log(`SHA-256 of the certificate: ${/SHA-256 digest: (\w+)/.exec(certs)?.[1] ?? "not found"}${trial ? " (a debug key; do not publish this file)" : ""}`);
