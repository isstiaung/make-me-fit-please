// Small pieces that show an exercise: its pictures played as a loop, the muscles it works on a
// body, and muscle labels.
import { Image } from "expo-image";
import { useEffect, useRef, useState } from "react";
import { Animated, type StyleProp, StyleSheet, Text, type TextStyle, View } from "react-native";
import Body, { type ExtendedBodyPart, type Slug } from "react-native-body-highlighter";
import { exerciseImage, type Muscle } from "./api";
import { MUSCLE_NAME } from "./exerciseLibrary";
import { ease, ms, useReducedMotion } from "./motion";
import { c, f } from "./theme";
import { Icon } from "./ui";

/** What the picture needs to know about an exercise; the library and a workout both carry it. */
type Pictured = { picture: string | null; images: number; shown?: string; primary: Muscle[]; secondary: Muscle[] };

/** The muscles an exercise works as levels for the body: main ones full, the others faint. */
export const musclesOf = (e: { primary: Muscle[]; secondary: Muscle[] }): Partial<Record<Muscle, number>> =>
  Object.fromEntries([...e.secondary.map((m) => [m, 1]), ...e.primary.map((m) => [m, 3])]);

/**
 * The start and end pictures, crossfading back and forth so the movement reads like a short
 * clip. A hold has one, which stays still, and so does the start when the phone asks for less
 * motion. Without a picture the body shows the muscles worked, unless `map` is false because
 * the page already draws it.
 */
export function ExercisePicture({ exercise, height = 220, map = true }: { exercise: Pictured | null | undefined; height?: number; map?: boolean }) {
  const fade = useRef(new Animated.Value(0)).current;
  // Which picture did not load, not just that one did not: the player keeps this in place from one exercise to the next.
  const [failed, setFailed] = useState<string | null>(null);
  const still = useReducedMotion();
  const picture = exercise?.images && exercise.picture !== failed ? exercise.picture : null;
  const moves = !!picture && (exercise?.images ?? 0) > 1;
  useEffect(() => {
    if (!moves || still) return;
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
  }, [picture, moves, still, fade]);
  if (!exercise) return null;
  if (!picture) {
    if (!map || !exercise.primary.length) return null;
    // The body is drawn 400 high at full size.
    return <BodyMap levels={musclesOf(exercise)} scale={height / 400} />;
  }
  return (
    <View style={b.shown}>
      <View style={[b.picture, { height }]} accessible accessibilityLabel={`${moves ? "The start and end of the movement" : "The position to hold"}.${exercise.shown ? ` ${exercise.shown}` : ""}`}>
        <Image source={exerciseImage(picture, 0)} style={StyleSheet.absoluteFill} contentFit="contain" cachePolicy="disk" onError={() => setFailed(picture)} />
        {moves && (
          <Animated.View style={[StyleSheet.absoluteFill, b.over, { opacity: fade }]}>
            <Image source={exerciseImage(picture, 1)} style={StyleSheet.absoluteFill} contentFit="contain" cachePolicy="disk" />
          </Animated.View>
        )}
      </View>
      {!!exercise.shown && <Text style={b.dim}>{exercise.shown}</Text>}
    </View>
  );
}

/** A small still of the start position, for list rows. */
export function ExerciseThumb({ exercise, size = 52 }: { exercise: { picture: string | null; images: number } | null | undefined; size?: number }) {
  // Which picture did not load, not just that one did not: a list row is used again for another exercise.
  const [failed, setFailed] = useState<string | null>(null);
  const picture = exercise?.images ? exercise.picture : null;
  if (!picture || failed === picture) {
    return (
      <View style={[b.thumb, b.thumbEmpty, { width: size, height: size }]}>
        <Icon name="dumbbell" size={size * 0.45} color={c.dim} />
      </View>
    );
  }
  return <Image source={exerciseImage(picture, 0)} style={[b.thumb, { width: size, height: size }]} contentFit="contain" cachePolicy="disk" recyclingKey={picture} onError={() => setFailed(picture)} />;
}

/** The numbered steps, the mistake to avoid, and who wrote them. */
export function HowTo({ steps, tip, style }: { steps: string[]; tip?: string; style: StyleProp<TextStyle> }) {
  return (
    <>
      {steps.map((line, n) => (
        <Text key={n} style={style}>
          {n + 1}. {line}
        </Text>
      ))}
      {!!tip && <Text style={style}>Watch out: {tip}</Text>}
      <Text style={[style, b.dim]}>Written with AI and not checked by a coach. Stop if something hurts.</Text>
    </>
  );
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
  shown: { gap: 6 },
  // The pictures fade to black at their edges, so on black they have no visible frame.
  picture: { backgroundColor: c.plate, overflow: "hidden", borderRadius: 18 },
  // Covers the start picture, so the two never show at once at the end of the movement.
  over: { backgroundColor: c.plate },
  thumb: { borderRadius: 12, backgroundColor: c.plate, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  thumbEmpty: { backgroundColor: c.bg },
  bodies: { flexDirection: "row", justifyContent: "center", gap: 4 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: { borderColor: c.line, borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  chipMain: { backgroundColor: c.accent, borderColor: c.accent },
  chipText: { color: c.dim, fontSize: 13, fontFamily: f.semi },
  chipMainText: { color: c.accentInk },
});
