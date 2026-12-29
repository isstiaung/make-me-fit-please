// A finished workout as one picture to send, like Hevy's: a photo the person takes or picks (or none),
// with the workout's name, time, sets, kilograms lifted, best sets and records on top.
import * as ImagePicker from "expo-image-picker";
import * as Sharing from "expo-sharing";
import { useRef, useState, type ElementRef } from "react";
import { Alert, Image, Modal, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { captureRef } from "react-native-view-shot";
import type { Workout } from "./api";
import { bestSet, shareFacts } from "./shareFacts";
import { describeSet } from "./chart";
import { longDate } from "./dates";
import { c, f, headline } from "./theme";
import { Icon, IconButton, Tap } from "./ui";
import { useAction } from "./useAction";
import { say } from "./text";

/** A Share button that opens the picture maker for one workout. */
export function ShareWorkoutButton({ workout, elapsedMinutes, style }: { workout: Workout; elapsedMinutes?: number | null; style?: object }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Tap style={[s.shareButton, style]} onPress={() => setOpen(true)} accessibilityRole="button">
        <Icon name="camera-outline" size={20} color={c.text} />
        <Text style={s.shareButtonText}>{say.workoutShare.shareWithAPhoto}</Text>
      </Tap>
      {open && <ShareSheet workout={workout} elapsedMinutes={elapsedMinutes} onClose={() => setOpen(false)} />}
    </>
  );
}

function ShareSheet({ workout, elapsedMinutes, onClose }: { workout: Workout; elapsedMinutes?: number | null; onClose: () => void }) {
  const { width } = useWindowDimensions();
  const size = Math.min(width - 32, 440);
  const picture = useRef<ElementRef<typeof View>>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const share = useAction((message) => Alert.alert(say.workoutShare.couldNotMakeThePicture, message));

  // One picker at a time; a failure says so instead of doing nothing.
  const picking = useAction((message) => Alert.alert(say.workoutShare.couldNotGetThePhoto, message));
  const pick = (from: "camera" | "library") =>
    picking.run(async () => {
      if (from === "camera") {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (!permission.granted) {
          Alert.alert(say.workoutShare.cameraIsOff, say.workoutShare.allowTheCameraForMake);
          return;
        }
      }
      const options: ImagePicker.ImagePickerOptions = { mediaTypes: ["images"], allowsEditing: true, aspect: [4, 5], quality: 0.85 };
      const result = from === "camera" ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
      if (!result.canceled && result.assets[0]) setPhoto(result.assets[0].uri);
    });

  const send = () =>
    share.run(async () => {
      const uri = await captureRef(picture, { format: "jpg", quality: 0.92, result: "tmpfile", width: 1080, height: 1350 });
      await Sharing.shareAsync(uri, { mimeType: "image/jpeg", dialogTitle: say.workoutShare.shareYourWorkout });
    });

  return (
    <Modal visible animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <ScrollView style={s.sheet} contentContainerStyle={s.sheetContent}>
        <View style={s.sheetTop}>
          <IconButton name="close" label={say.common.close} onPress={onClose} />
          <Text style={s.sheetTitle}>{say.workoutShare.shareWorkout}</Text>
        </View>
        {/* Not collapsed away by Android, so it can be photographed exactly as drawn. */}
        <View style={[s.frame, { width: size, height: (size * 5) / 4 }]}>
          {/* The captured view has square corners: a JPEG has no transparency, so rounded ones come out black. */}
          <View ref={picture} collapsable={false} style={s.picture}>
            <Picture workout={workout} photo={photo} elapsedMinutes={elapsedMinutes} scale={size / 360} />
          </View>
        </View>
        <View style={s.row}>
          <Tap style={s.choice} onPress={() => pick("camera")} accessibilityRole="button">
            <Icon name="camera" size={22} color={c.text} />
            <Text style={s.choiceText}>{say.workoutShare.takeAPhoto}</Text>
          </Tap>
          <Tap style={s.choice} onPress={() => pick("library")} accessibilityRole="button">
            <Icon name="image-multiple" size={22} color={c.text} />
            <Text style={s.choiceText}>{say.workoutShare.chooseOne}</Text>
          </Tap>
        </View>
        {photo && (
          <Tap style={s.plain} onPress={() => setPhoto(null)} accessibilityRole="button">
            <Text style={s.plainText}>{say.workoutShare.useNoPhoto}</Text>
          </Tap>
        )}
        <Tap style={[s.primary, share.busy && s.faded]} onPress={send} disabled={share.busy} accessibilityRole="button">
          <Icon name="share-variant" size={20} color={c.accentInk} />
          <Text style={s.primaryText}>{share.busy ? say.workoutShare.makingThePicture : say.workoutShare.share}</Text>
        </Tap>
      </ScrollView>
    </Modal>
  );
}

/** The picture itself, drawn for a 360-point-wide frame and scaled to fit. */
function Picture({ workout, photo, elapsedMinutes, scale }: { workout: Workout; photo: string | null; elapsedMinutes?: number | null; scale: number }) {
  const z = (n: number) => Math.round(n * scale);
  const facts = shareFacts(workout, elapsedMinutes);
  const shown = workout.exercises.filter((e) => e.sets.length).slice(0, 5);
  const more = workout.exercises.length - shown.length;
  const records = workout.records.length;
  return (
    <View style={StyleSheet.absoluteFill}>
      {/* React Native's own Image, not expo-image: the capture draws in software, which cannot draw the hardware bitmaps expo-image uses. */}
      {photo ? <Image source={{ uri: photo }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : <View style={[StyleSheet.absoluteFill, s.plate]} />}
      {/* Dark fades over the photo so the text reads over any picture: a light one under the
          name and date at the top, a deep one under everything at the bottom. */}
      {photo && (
        <Svg style={StyleSheet.absoluteFill} pointerEvents="none" preserveAspectRatio="none" viewBox="0 0 100 100">
          <Defs>
            <LinearGradient id="top" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={c.bg} stopOpacity={0.6} />
              <Stop offset="1" stopColor={c.bg} stopOpacity={0} />
            </LinearGradient>
            <LinearGradient id="bottom" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={c.bg} stopOpacity={0} />
              <Stop offset="0.45" stopColor={c.bg} stopOpacity={0.7} />
              <Stop offset="1" stopColor={c.bg} stopOpacity={0.95} />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="100" height="22" fill="url(#top)" />
          <Rect x="0" y="28" width="100" height="72" fill="url(#bottom)" />
        </Svg>
      )}
      <View style={[s.pictureInner, { padding: z(20) }]}>
        <View style={s.brandRow}>
          <Text style={[s.brand, { fontSize: z(22) }]}>{say.workoutShare.makeMeFit}</Text>
          <Text style={[s.when, { fontSize: z(12) }]}>{longDate(workout.date)}</Text>
        </View>
        <View style={s.flex} />
        <Text style={[s.title, { fontSize: z(34), lineHeight: z(headline(34).lineHeight) }]} numberOfLines={2}>
          {workout.title}
        </Text>
        <View style={[s.facts, { gap: z(18), marginTop: z(10) }]}>
          {facts.map((x) => (
            <View key={x.label}>
              <Text style={[s.factValue, { fontSize: z(26), lineHeight: z(headline(26).lineHeight) }]}>{x.value}</Text>
              <Text style={[s.factLabel, { fontSize: z(11) }]}>{x.label}</Text>
            </View>
          ))}
        </View>
        <View style={[s.rule, { marginVertical: z(12) }]} />
        {shown.map((e, i) => {
          const best = bestSet(e.sets);
          return (
            <View key={`${e.name}-${i}`} style={[s.exRow, { marginBottom: z(4) }]}>
              <Text style={[s.exName, { fontSize: z(13) }]} numberOfLines={1}>
                {e.sets.length} × {e.name}
              </Text>
              {best && <Text style={[s.exBest, { fontSize: z(13) }]}>{describeSet(best)}</Text>}
            </View>
          );
        })}
        {more > 0 && <Text style={[s.more, { fontSize: z(12) }]}>{say.workoutShare.andMore(more)}</Text>}
        {records > 0 && (
          <View style={[s.recordRow, { marginTop: z(8), gap: z(6) }]}>
            <Icon name="trophy" size={z(16)} color={c.accent} />
            <Text style={[s.record, { fontSize: z(13) }]}>{records === 1 ? say.workoutShare.aPersonalRecord : say.workoutShare.personalRecords(records)}</Text>
          </View>
        )}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  faded: { opacity: 0.6 },
  row: { flexDirection: "row", gap: 12, alignSelf: "stretch" },
  shareButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    minHeight: 48,
    borderRadius: 14,
    borderColor: c.line,
    borderWidth: 1,
    paddingHorizontal: 16,
  },
  shareButtonText: { color: c.text, fontSize: 16, fontFamily: f.semi },
  sheet: { flex: 1, backgroundColor: c.bg },
  sheetContent: { padding: 16, paddingTop: 44, gap: 14, alignItems: "center" },
  sheetTop: { flexDirection: "row", alignItems: "center", gap: 8, alignSelf: "stretch" },
  sheetTitle: { color: c.text, fontSize: 24, fontFamily: f.display },
  frame: { borderRadius: 18, overflow: "hidden" },
  picture: { flex: 1, backgroundColor: c.card },
  plate: { backgroundColor: c.card },
  pictureInner: { flex: 1 },
  brandRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  brand: { color: c.accent, fontFamily: f.display, letterSpacing: 1 },
  when: { color: c.text, fontFamily: f.semi },
  title: { color: c.text, fontFamily: f.display },
  facts: { flexDirection: "row" },
  factValue: { color: c.accent, fontFamily: f.display, fontVariant: ["tabular-nums"] },
  factLabel: { color: c.dim, fontFamily: f.semi },
  rule: { height: StyleSheet.hairlineWidth, backgroundColor: c.dim, alignSelf: "stretch" },
  exRow: { flexDirection: "row", gap: 10, alignItems: "baseline" },
  exName: { color: c.text, fontFamily: f.medium, flex: 1 },
  exBest: { color: c.text, fontFamily: f.bold, fontVariant: ["tabular-nums"] },
  more: { color: c.dim, fontFamily: f.regular },
  recordRow: { flexDirection: "row", alignItems: "center" },
  record: { color: c.accent, fontFamily: f.semi },
  choice: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    minHeight: 52,
    borderRadius: 14,
    backgroundColor: c.card,
  },
  choiceText: { color: c.text, fontSize: 15, fontFamily: f.semi },
  plain: { minHeight: 44, justifyContent: "center", paddingHorizontal: 12 },
  plainText: { color: c.dim, fontSize: 15, fontFamily: f.semi },
  primary: {
    flexDirection: "row",
    gap: 8,
    alignSelf: "stretch",
    backgroundColor: c.accent,
    borderRadius: 18,
    minHeight: 58,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryText: { color: c.accentInk, fontSize: 18, fontFamily: f.bold },
});
