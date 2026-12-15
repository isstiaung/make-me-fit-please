// The rest timer's bar over the tabs: shown while a rest runs and the workout screen is closed,
// so a rest is never lost by looking elsewhere. The workout itself is Player.tsx.
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { adjustRest, stopRest, useRest } from "./rest";
import { c, f } from "./theme";
import { Tap } from "./ui";

const clock = (totalSeconds: number) => {
  const s = Math.max(0, Math.round(totalSeconds));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
};

/** Floats above the tab bar while a rest is running. */
export function RestBar() {
  const rest = useRest();
  const [, tick] = useState(0);
  useEffect(() => {
    if (!rest) return;
    const id = setInterval(() => tick((n) => n + 1), 250);
    return () => clearInterval(id);
  }, [rest]);
  if (!rest) return null;
  const left = Math.max(0, (rest.endsAt - Date.now()) / 1000);
  return (
    <View style={s.rest}>
      <View style={s.restTrack}>
        <View style={[s.restFill, { width: `${Math.min(100, (left / rest.total) * 100)}%` }]} />
      </View>
      <View style={s.restRow}>
        <View style={s.flex}>
          <Text style={s.restClock}>{clock(left)}</Text>
          <Text style={s.restLabel} numberOfLines={1}>
            Rest, then {rest.label}
          </Text>
        </View>
        <Tap style={s.restButton} onPress={() => adjustRest(-15)} accessibilityLabel="15 seconds less">
          <Text style={s.restButtonText}>-15</Text>
        </Tap>
        <Tap style={s.restButton} onPress={() => adjustRest(15)} accessibilityLabel="15 seconds more">
          <Text style={s.restButtonText}>+15</Text>
        </Tap>
        <Tap style={[s.restButton, s.restSkip]} onPress={stopRest}>
          <Text style={[s.restButtonText, s.restSkipText]}>Skip</Text>
        </Tap>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  rest: { backgroundColor: c.accent, paddingHorizontal: 16, paddingBottom: 10 },
  restTrack: { height: 4, backgroundColor: c.accentInk, opacity: 0.25, marginHorizontal: -16 },
  restFill: { height: 4, backgroundColor: c.accentInk },
  restRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 8 },
  restClock: { color: c.accentInk, fontSize: 40, lineHeight: 40, fontFamily: f.display, fontVariant: ["tabular-nums"] },
  restLabel: { color: c.accentInk, fontSize: 13, fontFamily: f.semi },
  restButton: { minWidth: 52, height: 48, borderRadius: 12, borderColor: c.accentInk, borderWidth: 1.5, alignItems: "center", justifyContent: "center", paddingHorizontal: 10 },
  restButtonText: { color: c.accentInk, fontSize: 15, fontFamily: f.bold },
  restSkip: { backgroundColor: c.accentInk },
  restSkipText: { color: c.accent },
});
