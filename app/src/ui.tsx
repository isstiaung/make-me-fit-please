// Shared pieces of the visual language: icons, the week strip and meters.
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { ActivityIndicator, Animated, Pressable, StyleSheet, Text, View, type PressableProps, type StyleProp, type ViewStyle } from "react-native";
import type { Day } from "./api";
import { fromKey } from "./dates";
import type { Load } from "./load";
import { ease, ms, tick, useReducedMotion } from "./motion";
import { c, f } from "./theme";

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/**
 * Every tappable thing: dims the instant it is pressed and gives a little under the finger, so a tap
 * is always acknowledged. `flat` is for what runs from edge to edge, which would show gaps at its sides.
 */
export function Tap({ style, flat, onPressIn, onPressOut, ...rest }: Omit<PressableProps, "style"> & { style?: StyleProp<ViewStyle>; flat?: boolean }) {
  const still = useReducedMotion() || !!flat;
  const [held, setHeld] = useState(false);
  const pressed = held && !rest.disabled;
  const scale = useRef(new Animated.Value(1)).current;
  const moved = useRef(false);
  useEffect(() => {
    // Most of what is on screen is never pressed, and costs nothing until it is.
    if (!moved.current && (!pressed || still)) return;
    moved.current = true;
    Animated.timing(scale, { toValue: pressed && !still ? 0.97 : 1, duration: ms.press, easing: ease.out, useNativeDriver: true }).start();
  }, [pressed, still, scale]);
  // A tab put away by the tap itself comes back at rest, not still pressed in.
  useEffect(() => () => scale.setValue(1), [scale]);
  return (
    <AnimatedPressable
      accessibilityRole="button"
      {...rest}
      onPressIn={(e) => {
        setHeld(true);
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        setHeld(false);
        onPressOut?.(e);
      }}
      style={[style, pressed && (still ? u.pressedStill : u.pressed), { transform: [{ scale }] }]}
    />
  );
}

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
    <Tap flat style={u.bottomNotice} onPress={onPress} accessibilityRole="button" accessibilityLiveRegion="polite">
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

/**
 * A mark that pops in, with a light buzz, when `on` becomes true in front of the person, and is simply
 * there when the screen opens with it already on. Give it a key for the thing it marks, so moving to another is not a pop.
 */
export function Pop({ on, style, children }: { on: boolean; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const still = useReducedMotion();
  const scale = useRef(new Animated.Value(1)).current;
  const was = useRef(on);
  useLayoutEffect(() => {
    const now = on && !was.current;
    was.current = on;
    if (!now) return;
    tick();
    if (still) return;
    scale.setValue(0.8);
    const pop = Animated.sequence([
      Animated.timing(scale, { toValue: 1.25, duration: ms.press, easing: ease.out, useNativeDriver: true }),
      Animated.timing(scale, { toValue: 1, duration: ms.bar, easing: ease.inOut, useNativeDriver: true }),
    ]);
    pop.start();
    return () => {
      pop.stop();
      scale.setValue(1);
    };
  }, [on, still, scale]);
  return on ? <Animated.View style={[style, { transform: [{ scale }] }]}>{children}</Animated.View> : null;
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
  const still = useReducedMotion();
  useEffect(() => {
    Animated.timing(filled, { toValue: share, duration: still ? 0 : ms.fill, easing: ease.out, useNativeDriver: true }).start();
  }, [share, still, filled]);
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
  pressed: { opacity: 0.8 },
  /** With no movement to show the press, the dimming has to say it alone. */
  pressedStill: { opacity: 0.55 },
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
