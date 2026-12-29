// Shared pieces of the visual language: icons, the week strip and meters.
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import { useEffect, useRef, useState, type ComponentProps } from "react";
import { ActivityIndicator, Animated, Easing, Pressable, StyleSheet, Text, View, type PressableProps, type StyleProp, type ViewStyle } from "react-native";
import type { Day } from "./api";
import { fromKey } from "./dates";
import type { Load } from "./load";
import { c, f } from "./theme";

/** Every tappable thing: dims the instant it is pressed, so a tap is always acknowledged. */
export function Tap({ style, ...rest }: Omit<PressableProps, "style"> & { style?: StyleProp<ViewStyle> }) {
  return <Pressable {...rest} style={({ pressed }) => [style, pressed && !rest.disabled && tapPressed]} />;
}
const tapPressed: ViewStyle = { opacity: 0.55 };

/**
 * What every screen shows around its data: a spinner while there is nothing yet, and the
 * reason with a way to retry when a load or a save failed. Data already on screen stays.
 */
export function LoadNotice<T>({ state, onRetry, compact }: { state: Load<T>; onRetry: () => void; compact?: boolean }) {
  if (state.status === "ready") return null;
  if (state.status === "loading") {
    return <ActivityIndicator color={c.dim} style={compact ? undefined : u.loading} />;
  }
  return (
    <Tap style={u.notice} onPress={onRetry} accessibilityRole="button">
      <Text style={u.noticeText}>{state.error}</Text>
      <Text style={u.noticeHint}>
        {state.status === "stale" ? "What you see is the last saved version. Tap to reload." : "Tap to try again."}
      </Text>
    </Tap>
  );
}

/** Something that went wrong, said at the bottom of the screen so it never pushes what is above it. */
export function Notice({ text, hint, onPress }: { text: string; hint: string; onPress: () => void }) {
  return (
    <Tap style={u.bottomNotice} onPress={onPress} accessibilityRole="button" accessibilityLiveRegion="polite">
      <Text style={u.noticeText}>{text}</Text>
      <Text style={u.noticeHint}>{hint}</Text>
    </Tap>
  );
}

export type IconName = ComponentProps<typeof MaterialCommunityIcons>["name"];

export function Icon(props: { name: IconName; size?: number; color?: string }) {
  return <MaterialCommunityIcons name={props.name} size={props.size ?? 24} color={props.color ?? c.text} />;
}

/** A round button holding one icon. */
export function IconButton(props: { name: IconName; onPress: () => void; label: string; disabled?: boolean; filled?: boolean }) {
  return (
    <Tap
      style={[u.iconButton, props.filled && u.iconButtonFilled, props.disabled && u.faded]}
      onPress={props.onPress}
      disabled={props.disabled}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={props.label}
    >
      <Icon name={props.name} size={22} color={props.filled ? c.accentInk : c.text} />
    </Tap>
  );
}

/**
 * Monday to Sunday at a glance. A filled marigold disc is a kept day, coral is a miss, a
 * coral ring is yesterday still open, and the selected day carries a marker underneath.
 */
export function WeekStrip(props: { week: Day["week"]; selected: string; onSelect: (date: string) => void }) {
  return (
    <View style={u.week}>
      {props.week.map((d) => {
        const on = d.date === props.selected;
        const future = d.status === "future";
        return (
          <Tap
            key={d.date}
            style={u.weekDay}
            disabled={future}
            onPress={() => props.onSelect(d.date)}
            accessibilityLabel={`${fromKey(d.date).toLocaleDateString(undefined, { weekday: "long" })}, ${d.status === "off" ? "day off" : d.status}`}
          >
            <Text style={[u.weekLetter, on && u.weekLetterOn]}>
              {fromKey(d.date).toLocaleDateString(undefined, { weekday: "narrow" })}
            </Text>
            <View
              style={[
                u.disc,
                d.status === "kept" && u.discKept,
                d.status === "miss" && u.discMiss,
                d.status === "off" && u.discOff,
                d.status === "late" && u.discLate,
                d.status === "open" && u.discOpen,
                d.status === "practice" && u.discPractice,
              ]}
            >
              {d.status === "kept" && <Icon name="check-bold" size={16} color={c.accentInk} />}
              {d.status === "miss" && <Icon name="close-thick" size={14} color={c.bg} />}
              {d.status === "off" && <Icon name="minus" size={16} color={c.dim} />}
            </View>
            <View style={[u.marker, on && u.markerOn]} />
          </Tap>
        );
      })}
    </View>
  );
}

/** One row of the day's log: a name, the number against its target, and a bar that fills. */
export function Meter(props: {
  icon: IconName;
  label: string;
  value: number | null;
  target: number;
  display: string;
  caption?: string;
  /** Going past the target is bad (calories), not good (protein, steps). */
  capIsLimit?: boolean;
  onPress?: () => void;
}) {
  const share = props.value == null || props.target <= 0 ? 0 : Math.min(1, props.value / props.target);
  const over = !!props.capIsLimit && props.value != null && props.value > props.target;
  const done = !props.capIsLimit && props.value != null && props.value >= props.target;
  // The fill slides in from the left inside its track, which the phone can animate by itself
  // however busy the app is. That needs the track's width, so until then it is drawn in place.
  const [width, setWidth] = useState(0);
  const filled = useRef(new Animated.Value(share)).current;
  useEffect(() => {
    Animated.timing(filled, { toValue: share, duration: 250, easing: Easing.bezier(0.23, 1, 0.32, 1), useNativeDriver: true }).start();
  }, [share, filled]);
  return (
    <Tap style={u.meter} onPress={props.onPress} disabled={!props.onPress}>
      <View style={u.meterTop}>
        <Icon name={props.icon} size={20} color={done ? c.accent : c.dim} />
        <Text style={u.meterLabel}>{props.label}</Text>
        <Text style={[u.meterValue, over && u.warn]}>{props.display}</Text>
        {props.onPress && <Icon name="chevron-right" size={20} color={c.dim} />}
      </View>
      <View style={u.track} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
        <Animated.View
          style={[
            u.fill,
            over && u.fillOver,
            width ? { transform: [{ translateX: filled.interpolate({ inputRange: [0, 1], outputRange: [-width, 0] }) }] } : { width: `${share * 100}%` },
          ]}
        />
      </View>
      {props.caption && <Text style={[u.caption, over && u.warn]}>{props.caption}</Text>}
    </Tap>
  );
}

const u = StyleSheet.create({
  loading: { marginTop: 48 },
  notice: { backgroundColor: c.warnBg, borderRadius: 12, padding: 14, gap: 2 },
  bottomNotice: { backgroundColor: c.warnBg, paddingHorizontal: 16, paddingVertical: 12, gap: 2 },
  noticeText: { color: c.warn, fontSize: 14, fontFamily: f.semi },
  noticeHint: { color: c.dim, fontSize: 12, fontFamily: f.regular },
  iconButton: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  iconButtonFilled: { backgroundColor: c.accent, width: 52, height: 52, borderRadius: 26 },
  faded: { opacity: 0.25 },
  week: { flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 4 },
  weekDay: { alignItems: "center", gap: 6, minWidth: 40 },
  weekLetter: { color: c.dim, fontSize: 13, fontFamily: f.medium },
  weekLetterOn: { color: c.text, fontFamily: f.bold },
  disc: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: c.line,
    alignItems: "center",
    justifyContent: "center",
  },
  discKept: { backgroundColor: c.accent, borderColor: c.accent },
  discMiss: { backgroundColor: c.warn, borderColor: c.warn },
  /** A day off: filled quietly, neither the accent of a kept day nor the warning of a miss. */
  discOff: { backgroundColor: c.line, borderColor: c.line },
  discLate: { borderColor: c.warn },
  discOpen: { borderColor: c.text },
  discPractice: { borderStyle: "dashed" },
  marker: { width: 16, height: 3, borderRadius: 2 },
  markerOn: { backgroundColor: c.text },
  meter: { paddingVertical: 12, gap: 8 },
  meterTop: { flexDirection: "row", alignItems: "center", gap: 10 },
  meterLabel: { color: c.text, fontSize: 16, fontFamily: f.semi, flex: 1 },
  meterValue: { color: c.text, fontSize: 22, fontFamily: f.display, fontVariant: ["tabular-nums"], letterSpacing: 0.3 },
  track: { height: 6, borderRadius: 3, backgroundColor: c.line, overflow: "hidden" },
  fill: { height: 6, borderRadius: 3, backgroundColor: c.accent },
  fillOver: { backgroundColor: c.warn },
  caption: { color: c.dim, fontSize: 13, fontFamily: f.regular },
  warn: { color: c.warn },
});
