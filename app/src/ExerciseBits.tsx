// Small pieces that show an exercise: its photos played as a loop, the muscles it works on a
// body, and muscle labels.
import { Image } from "expo-image";
import { useEffect, useRef, useState } from "react";
import { Animated, StyleSheet, Text, View } from "react-native";
import Body, { type ExtendedBodyPart, type Slug } from "react-native-body-highlighter";
import { exerciseImage, type Muscle } from "./api";
import { MUSCLE_NAME } from "./exerciseLibrary";
import { ease, ms, useReducedMotion } from "./motion";
import { c, f } from "./theme";
import { Icon } from "./ui";

/**
 * The start and end photos, crossfading back and forth so the movement reads like a short
 * clip. When the phone asks for less motion, the start photo stays still.
 */
export function ExercisePhotos({ id, images, height = 220, rounded = 18 }: { id: string | null; images: number; height?: number; rounded?: number }) {
  const fade = useRef(new Animated.Value(0)).current;
  const [failed, setFailed] = useState(false);
  const still = useReducedMotion();
  useEffect(() => {
    if (!id || images < 2 || still) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.delay(700),
        Animated.timing(fade, { toValue: 1, duration: ms.photo, easing: ease.inOut, useNativeDriver: true }),
        Animated.delay(700),
        Animated.timing(fade, { toValue: 0, duration: ms.photo, easing: ease.inOut, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => {
      loop.stop();
      fade.setValue(0);
    };
  }, [id, images, still, fade]);
  if (!id || images < 2 || failed) {
    return (
      <View style={[b.photoEmpty, { height: Math.min(height, 96), borderRadius: rounded }]}>
        <Icon name="dumbbell" size={40} color={c.line} />
        <Text style={b.dim}>{failed ? "The photos did not load." : "No photos for this one."}</Text>
      </View>
    );
  }
  return (
    <View style={[b.photo, { height, borderRadius: rounded }]} accessible accessibilityLabel="Photos of the start and end of the movement">
      <Image source={exerciseImage(id, 0)} style={StyleSheet.absoluteFill} contentFit="contain" cachePolicy="disk" onError={() => setFailed(true)} />
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: fade }]}>
        <Image source={exerciseImage(id, 1)} style={StyleSheet.absoluteFill} contentFit="contain" cachePolicy="disk" />
      </Animated.View>
    </View>
  );
}

/** A small still of the start position, for list rows. */
export function ExerciseThumb({ id, images, size = 52 }: { id: string | null; images: number; size?: number }) {
  // Which photo did not load, not just that one did not: a list row is used again for another exercise.
  const [failed, setFailed] = useState<string | null>(null);
  if (!id || images < 1 || failed === id) {
    return (
      <View style={[b.thumb, b.thumbEmpty, { width: size, height: size }]}>
        <Icon name="dumbbell" size={size * 0.45} color={c.dim} />
      </View>
    );
  }
  return <Image source={exerciseImage(id, 0)} style={[b.thumb, { width: size, height: size }]} contentFit="cover" cachePolicy="disk" recyclingKey={id} onError={() => setFailed(id)} />;
}

const SLUGS: Record<Muscle, Slug[]> = {
  chest: ["chest"],
  shoulders: ["deltoids"],
  triceps: ["triceps"],
  biceps: ["biceps"],
  forearms: ["forearm"],
  lats: ["upper-back"],
  middle_back: ["upper-back"],
  traps: ["trapezius"],
  lower_back: ["lower-back"],
  abdominals: ["abs", "obliques"],
  glutes: ["gluteal"],
  quadriceps: ["quadriceps"],
  hamstrings: ["hamstring"],
  calves: ["calves"],
  adductors: ["adductors"],
  abductors: ["gluteal"],
  neck: ["neck"],
};
// Faint, middling and full marigold.
const SHADES = [c.accentFaint, c.accentMid, c.accent];

/**
 * The body front and back with muscles shaded by `levels` (1 faint to 3 full). Several of their
 * muscles share one drawn region (lats and upper back); the region takes the strongest.
 */
export function BodyMap({ levels, scale = 0.62 }: { levels: Partial<Record<Muscle, number>>; scale?: number }) {
  const bySlug = new Map<Slug, number>();
  for (const [m, level] of Object.entries(levels) as [Muscle, number][]) {
    if (!level) continue;
    for (const slug of SLUGS[m]) bySlug.set(slug, Math.max(bySlug.get(slug) ?? 0, Math.min(3, Math.max(1, Math.round(level)))));
  }
  const data: ExtendedBodyPart[] = [...bySlug].map(([slug, intensity]) => ({ slug, intensity }));
  const shown = (Object.entries(levels) as [Muscle, number][]).filter(([, l]) => l > 0).map(([m]) => MUSCLE_NAME[m]);
  return (
    <View style={b.bodies} accessible accessibilityLabel={shown.length ? `Muscles worked: ${shown.join(", ")}` : "No muscles recorded"}>
      <Body data={data} side="front" scale={scale} colors={SHADES} defaultFill={c.line} border="none" />
      <Body data={data} side="back" scale={scale} colors={SHADES} defaultFill={c.line} border="none" />
    </View>
  );
}

/** Muscle counts as levels for the body: the busiest muscle is full, a third of it or less is faint. */
export function levelsFrom(counts: Partial<Record<Muscle, number>>): Partial<Record<Muscle, number>> {
  const top = Math.max(0, ...Object.values(counts).map((n) => n ?? 0));
  if (!top) return {};
  return Object.fromEntries((Object.entries(counts) as [Muscle, number][]).filter(([, n]) => n > 0).map(([m, n]) => [m, n >= top * 0.67 ? 3 : n >= top * 0.34 ? 2 : 1]));
}

/** The muscles an exercise works, main ones bright and secondary ones quiet. */
export function MuscleChips({ primary, secondary }: { primary: Muscle[]; secondary: Muscle[] }) {
  if (!primary.length && !secondary.length) return null;
  return (
    <View style={b.chips}>
      {primary.map((m) => (
        <View key={m} style={[b.chip, b.chipMain]}>
          <Text style={[b.chipText, b.chipMainText]}>{MUSCLE_NAME[m]}</Text>
        </View>
      ))}
      {secondary.map((m) => (
        <View key={m} style={b.chip}>
          <Text style={b.chipText}>{MUSCLE_NAME[m]}</Text>
        </View>
      ))}
    </View>
  );
}

const b = StyleSheet.create({
  dim: { color: c.dim, fontSize: 13, fontFamily: f.regular },
  // The photos are shot on white; a white plate keeps them from looking cut out.
  photo: { backgroundColor: c.plate, overflow: "hidden" },
  photoEmpty: { backgroundColor: c.bg, alignItems: "center", justifyContent: "center", gap: 6 },
  thumb: { borderRadius: 12, backgroundColor: c.plate, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  thumbEmpty: { backgroundColor: c.bg },
  bodies: { flexDirection: "row", justifyContent: "center", gap: 4 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: { borderColor: c.line, borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  chipMain: { backgroundColor: c.accent, borderColor: c.accent },
  chipText: { color: c.dim, fontSize: 13, fontFamily: f.semi },
  chipMainText: { color: c.accentInk },
});
