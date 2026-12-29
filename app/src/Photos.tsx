import { Directory, File, Paths } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import { useCallback, useEffect, useState } from "react";
import { Alert, Image, Platform, StyleSheet, Text, View } from "react-native";
import { fromKey } from "./dates";
import { c, f } from "./theme";
import { Tap } from "./ui";
import { useAction } from "./useAction";

// Progress photos never leave the phone unless the person copies them out: they are kept in the app's
// private folder and are not uploaded, backed up to the server or shown on the partner page.
// Android's own cloud backup is off for the app (`allowBackup` in app.json, decision 187).
type Angle = "front" | "side";
type Photo = { date: string; angle: Angle; uri: string };

const folder = () => new Directory(Paths.document, "photos");

function listPhotos(): Photo[] {
  const dir = folder();
  if (!dir.exists) return [];
  return dir
    .list()
    .filter((f): f is File => f instanceof File)
    .map((f) => {
      const match = f.name.match(/^(\d{4}-\d{2}-\d{2})_(front|side)\.jpg$/);
      return match ? { date: match[1], angle: match[2] as Angle, uri: f.uri } : null;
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
  const already = new Set(target.list().map((entry) => entry.name));
  let copied = 0;
  for (const photo of photos) {
    const name = `fit_${photo.date}_${photo.angle}.jpg`;
    if (already.has(name)) continue;
    target.createFile(name, "image/jpeg").write(await new File(photo.uri).bytes());
    copied++;
  }
  return { copied, skipped: photos.length - copied };
}

export function Photos({ today }: { today: string }) {
  const { busy: copying, run: runAction } = useAction((message) => Alert.alert("Could not copy the photos", message));
  const [photos, setPhotos] = useState<Photo[]>([]);
  // Bumped on every save so a photo retaken on the same day is redrawn, not served from cache.
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => {
    try {
      setPhotos(listPhotos());
      setVersion((v) => v + 1);
    } catch {
      setPhotos([]);
    }
  }, []);
  useEffect(refresh, [refresh]);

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
      const target = new File(dir, `${today}_${angle}.jpg`);
      if (target.exists) target.delete();
      new File(shot.assets[0].uri).copy(target);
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
    </View>
  );
}

function Frame({ photo, caption }: { photo: Photo; caption: string }) {
  return (
    <View style={s.frameWrap}>
      <Image source={{ uri: photo.uri }} style={s.frame} resizeMode="cover" />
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
