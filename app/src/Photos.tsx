import { Directory, File, Paths } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import { useCallback, useState } from "react";
import { Alert, Image, Platform, StyleSheet, Text, View } from "react-native";
import { fromKey } from "./dates";
import { c, f } from "./theme";
import { Tap } from "./ui";
import { useAction } from "./useAction";

// Progress photos never leave the phone unless the person copies them out: they are kept in the app's
// private folder and are not uploaded, backed up to the server or shown on the partner page.
// Android's own cloud backup is off for the app (`allowBackup` in app.json).
type Angle = "front" | "side";
type Photo = { date: string; angle: Angle; uri: string; saved: number };

const folder = () => new Directory(Paths.document, "photos");

function listPhotos(): Photo[] {
  const dir = folder();
  if (!dir.exists) return [];
  finishKept(dir);
  return dir
    .list()
    .filter((f): f is File => f instanceof File)
    .map((f) => {
      const match = f.name.match(/^(\d{4}-\d{2}-\d{2})_(front|side)\.jpg$/);
      return match ? { date: match[1], angle: match[2] as Angle, uri: f.uri, saved: f.info().modificationTime ?? 0 } : null;
    })
    .filter((p): p is Photo => p !== null)
    .sort((a, b) => a.date.localeCompare(b.date));
}

const short = (key: string) => fromKey(key).toLocaleDateString(undefined, { day: "numeric", month: "short" });

/**
 * Copies every progress photo into a folder the person picks with Android's own folder chooser: the
 * phone's storage, an SD card or a cloud drive. Photos already there by name are left alone,
 * so it is safe to run again after each new photo. Returns how many were copied.
 */
async function copyPhotosOut(photos: Photo[]): Promise<{ copied: number; skipped: number } | null> {
  let target: Directory;
  try {
    target = await Directory.pickDirectoryAsync();
  } catch {
    // The person closed the chooser without picking a folder.
    return null;
  }
  // An empty file is a copy that was cut short, not a photo.
  const already = new Set(target.list().flatMap((entry) => (entry instanceof File && !entry.size ? [] : [entry.name])));
  let copied = 0;
  for (const photo of photos) {
    const name = `fit_${photo.date}_${photo.angle}.jpg`;
    if (already.has(name)) continue;
    const bytes = await new File(photo.uri).bytes();
    for (const entry of target.list()) if (entry instanceof File && entry.name === name) entry.delete();
    const copy = target.createFile(name, "image/jpeg");
    try {
      await copy.write(bytes);
    } catch (e) {
      // Nothing half written is left to be taken for a copy next time.
      copy.delete();
      throw e;
    }
    copied++;
  }
  return { copied, skipped: photos.length - copied };
}

/**
 * Brings back photos copied out before, from this phone or another: any file named as the copy
 * names them. One already here for that day and pose is left alone. Null if no folder was picked.
 */
async function bringPhotosIn(): Promise<{ added: number; skipped: number } | null> {
  let source: Directory;
  try {
    source = await Directory.pickDirectoryAsync();
  } catch {
    return null;
  }
  const dir = folder();
  if (!dir.exists) dir.create();
  let added = 0;
  let skipped = 0;
  for (const entry of source.list()) {
    const name = entry instanceof File ? entry.name.match(/^fit_(\d{4}-\d{2}-\d{2}_(?:front|side)\.jpg)$/)?.[1] : null;
    if (!name) continue;
    const target = new File(dir, name);
    if (target.exists) {
      skipped++;
      continue;
    }
    const bytes = await (entry as File).bytes();
    if (!bytes.length) continue;
    await keep(target, async (part) => {
      part.create();
      await part.write(bytes);
    });
    added++;
  }
  return { added, skipped };
}

/** A photo that is all there but has not taken its place yet. */
const WHOLE = ".new";
/** Puts in place any whole photo whose turn was cut off by the app closing. */
function finishKept(dir: Directory) {
  for (const entry of dir.list()) {
    if (!(entry instanceof File) || !entry.name.endsWith(WHOLE)) continue;
    entry.moveSync(new File(dir, entry.name.slice(0, -WHOLE.length)), { overwrite: true });
  }
}

/**
 * Puts a photo in place only once all of it is there: `fill` writes a file beside it, which is
 * renamed when it is whole, and then takes its place. Closing the app at any point leaves the
 * photo there was, or the new one.
 */
async function keep(target: File, fill: (part: File) => Promise<void>) {
  const part = new File(folder(), `${target.name}.part`);
  if (part.exists) part.delete();
  try {
    await fill(part);
    part.moveSync(new File(folder(), `${target.name}${WHOLE}`), { overwrite: true });
    finishKept(folder());
  } catch (e) {
    if (part.exists) part.delete();
    throw e;
  }
}

/** The photos on this phone, or none if they cannot be read. */
function saved(): Photo[] {
  try {
    return listPhotos();
  } catch {
    return [];
  }
}

export function Photos({ today }: { today: string }) {
  const { busy: copying, run: runAction } = useAction((message) => Alert.alert("That did not work", message));
  const [photos, setPhotos] = useState<Photo[]>(saved);
  // Bumped on every save so a photo retaken on the same day is redrawn, not served from cache.
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => {
    setPhotos(saved());
    setVersion((v) => v + 1);
  }, []);

  if (Platform.OS === "web") return null;

  const take = async (angle: Angle) => {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      Alert.alert("Camera needed", "Allow camera access in settings to take progress photos.");
      return;
    }
    const shot = await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.8 });
    if (shot.canceled) return;
    try {
      const dir = folder();
      if (!dir.exists) dir.create();
      const taken = new File(shot.assets[0].uri);
      await keep(new File(dir, `${today}_${angle}.jpg`), (part) => taken.copy(part));
      refresh();
    } catch (e) {
      Alert.alert("Could not save the photo", (e as Error).message);
    }
  };

  const copyOut = () =>
    runAction(async () => {
      const result = await copyPhotosOut(photos);
      if (result) {
        Alert.alert(
          result.copied ? `${result.copied} photo${result.copied === 1 ? "" : "s"} copied` : "Nothing new to copy",
          result.skipped ? `${result.skipped} already in that folder ${result.skipped === 1 ? "was" : "were"} left as ${result.skipped === 1 ? "it is" : "they are"}.` : undefined,
        );
      }
    });

  const bringIn = () =>
    runAction(async () => {
      const result = await bringPhotosIn();
      if (!result) return;
      refresh();
      Alert.alert(
        result.added ? `${result.added} photo${result.added === 1 ? "" : "s"} brought in` : "No new photos there",
        result.added || result.skipped ? (result.skipped ? `${result.skipped} already here ${result.skipped === 1 ? "was" : "were"} left alone.` : undefined) : "Pick the folder you copied your photos to. Their names start with fit_.",
      );
    });

  return (
    <View style={s.card}>
      <Text style={s.title}>Progress photos</Text>
      {(["front", "side"] as const).map((angle) => {
        const set = photos.filter((p) => p.angle === angle);
        const first = set[0];
        const last = set[set.length - 1];
        return (
          <View key={angle} style={s.block}>
            <View style={s.pair}>
              {first ? (
                <Frame key={`${first.uri}:${version}`} photo={first} caption={set.length > 1 ? "First" : "Latest"} />
              ) : (
                <View style={s.empty}>
                  <Text style={s.dim}>No {angle} photo yet</Text>
                </View>
              )}
              {set.length > 1 && last && <Frame key={`${last.uri}:${version}`} photo={last} caption="Latest" />}
            </View>
            <Tap style={s.button} onPress={() => take(angle)}>
              <Text style={s.buttonText}>Take {angle} photo</Text>
            </Tap>
          </View>
        );
      })}
      <Text style={s.dim}>
        Weekly, same pose, light and time of day. Stored inside this app only and not in the phone's Google backup, so
        they go if you uninstall the app or lose the phone. Copying them out puts a copy in a folder you choose; nothing is sent anywhere unless you pick a
        cloud folder.
      </Text>
      {photos.length > 0 && (
        <Tap style={[s.button, copying && s.busy]} disabled={copying} onPress={copyOut}>
          <Text style={s.buttonText}>Copy all {photos.length} to a folder</Text>
        </Tap>
      )}
      <Tap style={[s.button, copying && s.busy]} disabled={copying} onPress={bringIn}>
        <Text style={s.buttonText}>Bring photos in from a folder</Text>
      </Tap>
    </View>
  );
}

function Frame({ photo, caption }: { photo: Photo; caption: string }) {
  return (
    <View style={s.frameWrap}>
      {/* Android remembers a picture by its address, so one taken again needs a new one. */}
      <Image source={{ uri: `${photo.uri}?saved=${photo.saved}` }} style={s.frame} resizeMode="cover" />
      <Text style={s.dim}>
        {caption} · {short(photo.date)}
      </Text>
    </View>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: c.card, borderRadius: 22, padding: 18, gap: 12 },
  title: { color: c.dim, fontSize: 14, fontFamily: f.semi },
  dim: { color: c.dim, fontSize: 13, fontFamily: f.regular },
  block: { gap: 8 },
  pair: { flexDirection: "row", gap: 10 },
  frameWrap: { flex: 1, gap: 4 },
  frame: { flex: 1, aspectRatio: 3 / 4, borderRadius: 12, backgroundColor: c.bg },
  empty: {
    flex: 1,
    height: 72,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    borderColor: c.line,
    borderWidth: 1,
  },
  button: {
    borderColor: c.line,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "flex-start",
  },
  buttonText: { color: c.text, fontSize: 15, fontFamily: f.semi },
  busy: { opacity: 0.5 },
});
