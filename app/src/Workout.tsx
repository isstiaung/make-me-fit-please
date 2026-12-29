// The rest timer's bar: at the bottom of the workout, and over the tabs while the workout is
// closed, so a rest is never lost by looking elsewhere and never moves what is above it.
import { useEffect, useRef } from "react";
import { Animated, Easing, StyleSheet, Text, View } from "react-native";
import { clock, useSecondsUntil } from "./clock";
import { adjustRest, stopRest, useRest } from "./rest";
import { c, f } from "./theme";
import { Tap } from "./ui";

export function RestBar() {
  const rest = useRest();
  const left = useSecondsUntil(rest?.endsAt ?? null);
  // The line runs down smoothly on its own; only the clock is drawn again each second.
  const share = useRef(new Animated.Value(1)).current;
  const endsAt = rest?.endsAt;
  const total = rest?.total;
  useEffect(() => {
    if (endsAt == null || total == null) return;
    const ms = Math.max(0, endsAt - Date.now());
    share.setValue(Math.min(1, ms / 1000 / total));
    const run = Animated.timing(share, { toValue: 0, duration: ms, easing: Easing.linear, useNativeDriver: true });
    run.start();
    return () => run.stop();
  }, [endsAt, total, share]);
  if (!rest) return null;
  return (
    <View style={s.rest}>
      <View style={s.track}>
        <Animated.View style={[s.fill, { transform: [{ scaleX: share }] }]} />
      </View>
      <View style={s.row}>
        <View style={s.flex}>
          <Text style={s.clock}>{clock(left)}</Text>
          <Text style={s.label} numberOfLines={1}>
            Rest, then {rest.label}
          </Text>
        </View>
        <Tap style={s.button} onPress={() => adjustRest(-15)} accessibilityRole="button" accessibilityLabel="15 seconds less">
          <Text style={s.buttonText}>−15</Text>
        </Tap>
        <Tap style={s.button} onPress={() => adjustRest(15)} accessibilityRole="button" accessibilityLabel="15 seconds more">
          <Text style={s.buttonText}>+15</Text>
        </Tap>
        <Tap style={[s.button, s.skip]} onPress={stopRest} accessibilityRole="button" accessibilityLabel="Skip the rest">
          <Text style={[s.buttonText, s.skipText]}>Skip</Text>
        </Tap>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  rest: { backgroundColor: c.accent, paddingHorizontal: 16, paddingBottom: 10 },
  track: { height: 6, backgroundColor: c.accentMid, marginHorizontal: -16 },
  fill: { height: 6, backgroundColor: c.accentInk, transformOrigin: "left" },
  row: { flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 8 },
  clock: { color: c.accentInk, fontSize: 48, lineHeight: 50, fontFamily: f.display, fontVariant: ["tabular-nums"] },
  label: { color: c.accentInk, fontSize: 13, fontFamily: f.semi },
  button: { minWidth: 54, height: 52, borderRadius: 14, borderColor: c.accentInk, borderWidth: 1.5, alignItems: "center", justifyContent: "center", paddingHorizontal: 10 },
  buttonText: { color: c.accentInk, fontSize: 16, fontFamily: f.bold },
  skip: { backgroundColor: c.accentInk },
  skipText: { color: c.accent },
});
