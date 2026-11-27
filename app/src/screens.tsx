import { useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { api, type Day } from "./api";
import {
  Body,
  BriefCard,
  Checklist,
  CloseDay,
  Entries,
  LogBox,
  Progress,
  Restart,
  s,
  Standing,
  Weight,
} from "./cards";
import { useDay } from "./DayContext";
import { label, longDate, shift } from "./dates";
import { nextStep } from "./next";
import { c } from "./theme";

export type Tab = "home" | "train" | "eat" | "progress";

/** The frame every day screen shares: date header, pull to refresh, error and loading states. */
function DayScreen(props: { title?: string; right?: ReactNode; children: (day: Day) => ReactNode }) {
  const { date, setDate, isToday, day, error, reload } = useDay();
  const [refreshing, setRefreshing] = useState(false);
  return (
    <KeyboardAvoidingView style={s.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView
        contentContainerStyle={s.scroll}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={c.dim}
            onRefresh={async () => {
              setRefreshing(true);
              await reload();
              setRefreshing(false);
            }}
          />
        }
      >
        <View style={s.header}>
          <Pressable hitSlop={12} onPress={() => setDate(shift(date, -1))}>
            <Text style={s.nav}>‹</Text>
          </Pressable>
          <View style={s.headerText}>
            <Text style={s.h1}>{props.title ?? label(date)}</Text>
            <Text style={s.dim}>
              {props.title ? `${label(date)} · ` : ""}
              {longDate(date)}
            </Text>
          </View>
          {props.right ?? (
            <Pressable hitSlop={12} disabled={isToday} onPress={() => setDate(shift(date, 1))}>
              <Text style={[s.nav, isToday && s.navOff]}>›</Text>
            </Pressable>
          )}
        </View>
        {error && (
          <Pressable style={s.error} onPress={reload}>
            <Text style={s.errorText}>{error}</Text>
            <Text style={s.errorHint}>Tap to retry</Text>
          </Pressable>
        )}
        {day ? props.children(day) : !error && <ActivityIndicator color={c.dim} style={s.loading} />}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

export function HomeScreen({ go, openSettings }: { go: (tab: Tab) => void; openSettings: () => void }) {
  const { date, setDate, isToday, run, health, connectHealth } = useDay();
  return (
    <DayScreen
      right={
        <View style={h.headerRight}>
          {!isToday && (
            <Pressable hitSlop={12} onPress={() => setDate(shift(date, 1))}>
              <Text style={s.nav}>›</Text>
            </Pressable>
          )}
          <Pressable hitSlop={12} onPress={openSettings} accessibilityLabel="Settings">
            <Text style={h.gear}>⚙</Text>
          </Pressable>
        </View>
      }
    >
      {(day) => {
        const next = nextStep(day, new Date());
        const p = day.session_progress;
        const proteinLeft = day.targets.protein_g - day.totals.protein_g;
        return (
          <>
            <View style={h.standing}>
              <Standing day={day} />
            </View>
            {isToday && <Restart day={day} />}
            {isToday && (
              <Pressable style={[s.card, h.next]} onPress={() => next.go !== "home" && go(next.go)}>
                <Text style={s.cardTitle}>Next</Text>
                <View style={s.rowBetween}>
                  <Text style={h.nextText}>{next.text}</Text>
                  {next.go !== "home" && <Text style={h.chevron}>›</Text>}
                </View>
              </Pressable>
            )}
            <Weight day={day} onSave={(kg) => run(() => api.setWeight(date, kg))} />
            <View style={h.tiles}>
              <Tile
                title="Protein"
                value={`${day.totals.protein_g}`}
                unit={` / ${day.targets.protein_g}g`}
                caption={proteinLeft > 0 ? `${proteinLeft}g to go` : "Target hit"}
                onPress={() => go("eat")}
              />
              <Tile
                title="Calories"
                value={`${day.totals.kcal}`}
                unit={` / ${day.targets.kcal}`}
                caption={day.targets.kcal - day.totals.kcal >= 0 ? `${day.targets.kcal - day.totals.kcal} left` : `${day.totals.kcal - day.targets.kcal} over`}
                warn={day.totals.kcal > day.targets.kcal}
                onPress={() => go("eat")}
              />
            </View>
            <View style={h.tiles}>
              <Tile
                title="Session"
                value={day.brief ? `${p.done}` : "–"}
                unit={day.brief ? ` / ${p.planned} sets` : ""}
                caption={day.brief ? day.brief.session.title : isToday ? "No plan yet" : "No plan that day"}
                onPress={() => go("train")}
              />
              {health === "needs_permission" && isToday ? (
                <Tile title="Sleep and steps" value="Connect" unit="" caption="Bring in your watch's data" onPress={connectHealth} />
              ) : (
                <Tile
                  title="Steps"
                  value={day.steps != null ? day.steps.toLocaleString() : "–"}
                  unit={` / ${day.targets.steps.toLocaleString()}`}
                  caption={day.steps != null ? "From your watch" : "Not synced yet"}
                />
              )}
            </View>
            <Body day={day} health={isToday ? health : "connected"} onConnect={connectHealth} sleepOnly />
            <CloseDay day={day} onPick={(type) => run(() => api.closeDay(date, type))} />
          </>
        );
      }}
    </DayScreen>
  );
}

function Tile(props: {
  title: string;
  value: string;
  unit: string;
  caption: string;
  warn?: boolean;
  onPress?: () => void;
}) {
  return (
    <Pressable style={[s.card, h.tile]} onPress={props.onPress} disabled={!props.onPress}>
      <Text style={s.cardTitle}>{props.title}</Text>
      <Text style={[h.tileValue, props.warn && s.warnText]} numberOfLines={1} adjustsFontSizeToFit>
        {props.value}
        <Text style={s.unit}>{props.unit}</Text>
      </Text>
      <Text style={s.dim} numberOfLines={1}>
        {props.caption}
      </Text>
    </Pressable>
  );
}

export function TrainScreen() {
  const { isToday, setDay } = useDay();
  return (
    <DayScreen title="Train">
      {(day) => (
        <>
          <BriefCard day={day} isToday={isToday} onLoaded={setDay} />
          {!day.brief && !isToday && (
            <View style={s.card}>
              <Text style={s.body}>No session was planned on this day.</Text>
            </View>
          )}
        </>
      )}
    </DayScreen>
  );
}

export function EatScreen() {
  const { date, run, setDay, setError } = useDay();
  return (
    <DayScreen title="Eat">
      {(day) => (
        <>
          <Progress day={day} />
          <Checklist day={day} onToggle={(key) => run(() => api.toggleChecklist(date, key))} />
          <LogBox date={date} onLogged={setDay} onError={setError} />
          <Entries day={day} onDelete={(id) => run(() => api.deleteEntry(id))} />
        </>
      )}
    </DayScreen>
  );
}

const h = StyleSheet.create({
  headerRight: { flexDirection: "row", alignItems: "center", gap: 4 },
  gear: { color: c.text, fontSize: 24, paddingHorizontal: 10 },
  standing: { alignItems: "center", marginTop: -8, minHeight: 20 },
  next: { borderColor: c.accent, borderWidth: 1 },
  nextText: { color: c.text, fontSize: 24, fontWeight: "700", flex: 1 },
  chevron: { color: c.accent, fontSize: 30, lineHeight: 32 },
  tiles: { flexDirection: "row", gap: 12 },
  tile: { flex: 1, gap: 4 },
  tileValue: { color: c.text, fontSize: 26, fontWeight: "700", fontVariant: ["tabular-nums"] },
});
