import { BigShoulders_600SemiBold, BigShoulders_800ExtraBold } from "@expo-google-fonts/big-shoulders";
import {
  HankenGrotesk_400Regular,
  HankenGrotesk_500Medium,
  HankenGrotesk_600SemiBold,
  HankenGrotesk_700Bold,
  useFonts,
} from "@expo-google-fonts/hanken-grotesk";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import { StatusBar } from "expo-status-bar";
import * as Notifications from "expo-notifications";
import { Activity, useEffect, useRef, useState } from "react";
import { BackHandler, Keyboard, KeyboardAvoidingView, StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { useConnection } from "./src/connection";
import { ConnectScreen, SetupGate } from "./src/Welcome";
import { DayProvider, useDay } from "./src/DayContext";
import { ErrorScreen } from "./src/ErrorScreen";
import { todayKey } from "./src/dates";
import { readTap } from "./src/links";
import { ExerciseScreen, ExercisesScreen, WorkoutScreen, WorkoutsScreen } from "./src/History";
import { ProfileScreen } from "./src/Profile";
import { ProgressScreen } from "./src/Progress";
import {
  back,
  closeSettings,
  openAnalytics,
  openExercise,
  openExercises,
  openPlayer,
  openRoutine,
  openAway,
  openSettings,
  openSettingsSection,
  openTab,
  openWorkout,
  openWorkouts,
  pageKey,
  START,
  tabOf,
  type Screen,
  type Tab,
} from "./src/nav";
import { EatScreen, HomeScreen, TrainScreen } from "./src/screens";
import { SettingsScreen } from "./src/Settings";
import { c, f } from "./src/theme";
import { RestBar } from "./src/Workout";
import { AnalyticsScreen } from "./src/Analytics";
import { OutboxNote, PlayerScreen, WorkoutBar } from "./src/Player";
import { RoutineScreen } from "./src/Routines";
import { Icon, type IconName, Notice, Tap } from "./src/ui";

export default function App() {
  const connected = useConnection();
  const [fontsReady] = useFonts({
    BigShoulders_600SemiBold,
    BigShoulders_800ExtraBold,
    HankenGrotesk_400Regular,
    HankenGrotesk_500Medium,
    HankenGrotesk_600SemiBold,
    HankenGrotesk_700Bold,
    // The icons are a font too: left out, they would arrive after the first screen and push things along.
    ...MaterialCommunityIcons.font,
  });
  // A plain indigo screen for the moment the fonts take to load, so text never flashes in a fallback
  // face. Android's launch screen is the same indigo (plugins/launch-colour.js).
  if (!fontsReady) return <View style={s.safe} />;
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      {/* The bottom edge is left to the tab bar, which runs down behind Android's own buttons so the two read as one. */}
      <SafeAreaView style={s.safe} edges={["top", "left", "right"]}>
        {/* The app draws edge to edge, so Android no longer shrinks the window for the keyboard.
            This does it once, for every screen: whatever is on screen ends where the keyboard begins. */}
        <KeyboardAvoidingView style={s.flex} behavior="padding">
          {connected ? (
            // Keyed by server, so nothing of one is ever shown for another.
            <ErrorScreen key={connected.url}>
              <SetupGate>
                <DayProvider>
                  <Tabs />
                </DayProvider>
              </SetupGate>
            </ErrorScreen>
          ) : (
            <ConnectScreen />
          )}
        </KeyboardAvoidingView>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const TABS: { id: Tab; label: string; icon: IconName; iconOn: IconName }[] = [
  { id: "home", label: "Home", icon: "home-variant-outline", iconOn: "home-variant" },
  { id: "train", label: "Train", icon: "dumbbell", iconOn: "dumbbell" },
  { id: "eat", label: "Eat", icon: "silverware-fork-knife", iconOn: "silverware-fork-knife" },
  { id: "progress", label: "Progress", icon: "chart-line", iconOn: "chart-line" },
  { id: "you", label: "You", icon: "account-circle-outline", iconOn: "account-circle" },
];

function Tabs() {
  const [screen, setScreen] = useState<Screen>(START);
  const { setDate, focusOn, day, error, reload, saveError, dismissSaveError } = useDay();
  // A tapped notification opens the place its job is done. The same response is seen on a cold
  // start and on every later render, so each is followed once.
  const response = Notifications.useLastNotificationResponse();
  const followed = useRef<string | null>(null);
  useEffect(() => {
    const tap = readTap(response);
    const key = tap && `${tap.id}@${tap.at}`;
    if (!tap || followed.current === key) return;
    followed.current = key;
    setDate(todayKey());
    setScreen(openTab(tap.link.tab));
    if (tap.link.focus) focusOn(tap.link.focus);
  }, [response, setDate, focusOn]);
  const insets = useSafeAreaInsets();
  const typing = useKeyboardOpen();
  const tab = tabOf(screen);
  const setTab = (next: Tab) => setScreen(openTab(next));
  /** The on-screen back arrow does exactly what Android's back button does. */
  const goBack = () => setScreen(back(screen) ?? START);
  const history = {
    onBack: goBack,
    openWorkout: (id: string) => setScreen(openWorkout(screen, id)),
    openExercise: (name: string, id?: string | null) => setScreen(openExercise(screen, name, id ?? null)),
  };
  /** What the Train tab and the workout screen open. */
  const train = {
    openPlayer: (date: string, wid: string) => setScreen(openPlayer(screen, date, wid)),
    openRoutine: (key: string | null) => setScreen(openRoutine(screen, key)),
    openLibrary: () => setScreen(openExercises(screen)),
    openAnalytics: () => setScreen(openAnalytics(screen)),
    openWorkouts: () => setScreen(openWorkouts(screen)),
  };

  // Back closes whatever is open over the tabs, then returns to Home, and only then leaves the app.
  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      const previous = back(screen);
      if (!previous) return false;
      setScreen(previous);
      return true;
    });
    return () => subscription.remove();
  }, [screen]);

  // Progress and You are made the first time they are opened, and kept from then on.
  const [opened, setOpened] = useState<Partial<Record<Tab, true>>>({});
  if ((tab === "progress" || tab === "you") && !opened[tab]) setOpened({ ...opened, [tab]: true });
  const page = screen.name === "tabs" ? null : pageKey(screen);
  // A page covers what was being typed into, so its keyboard goes too.
  useEffect(() => {
    if (page) Keyboard.dismiss();
  }, [page]);

  const pageView = page && (
      // Keyed by what is shown, so opening another workout or exercise starts from the top.
      <View key={page} style={[s.flex, { paddingBottom: typing ? 0 : insets.bottom }]}>
        {screen.name === "settings" && (
          <SettingsScreen
            section={screen.section ?? null}
            openSection={(section) => setScreen(openSettingsSection(screen, section))}
            onBack={goBack}
            onClose={() => setScreen(closeSettings(screen))}
          />
        )}
        {screen.name === "workouts" && <WorkoutsScreen {...history} />}
        {screen.name === "exercises" && <ExercisesScreen {...history} />}
        {screen.name === "workout" && <WorkoutScreen id={screen.id} {...history} />}
        {screen.name === "exercise" && <ExerciseScreen exercise={screen.exercise} id={screen.id ?? null} {...history} />}
        {screen.name === "player" && <PlayerScreen date={screen.date} wid={screen.wid} onClose={goBack} openExercise={history.openExercise} />}
        {screen.name === "routine" && <RoutineScreen routineKey={screen.key} onBack={goBack} />}
        {screen.name === "analytics" && <AnalyticsScreen onBack={goBack} openExercise={history.openExercise} />}
      </View>
  );

  return (
    <>
    {/* Under a page the tabs sleep: what was typed and how far they were scrolled is kept, but
        nothing in them runs. On top, they are just as they were left. */}
    <Activity mode={page ? "hidden" : "visible"}>
    <View style={s.flex}>
      {/* The day tabs stay mounted so a half-typed log or weight survives a look elsewhere. */}
      <View style={[s.flex, tab !== "home" && s.hidden]}>
        <HomeScreen go={setTab} openSettings={() => setScreen(openSettings(screen))} openAway={() => setScreen(openAway(screen))} />
      </View>
      <View style={[s.flex, tab !== "train" && s.hidden]}>
        <TrainScreen {...train} />
      </View>
      <View style={[s.flex, tab !== "eat" && s.hidden]}>
        <EatScreen />
      </View>
      {opened.progress && (
        <Activity mode={tab === "progress" ? "visible" : "hidden"}>
          <ProgressScreen />
        </Activity>
      )}
      {opened.you && (
        <Activity mode={tab === "you" ? "visible" : "hidden"}>
        <ProfileScreen
          openDay={(date) => {
            setDate(date);
            setTab("home");
          }}
          openWorkouts={() => setScreen(openWorkouts(screen))}
          openExercises={() => setScreen(openExercises(screen))}
          openWorkout={history.openWorkout}
          openExercise={history.openExercise}
        />
        </Activity>
      )}
      {/* Notices sit under the screen, never on top of it, so nothing moves as a finger comes down. */}
      {saveError && <Notice text={saveError} hint="That change was not saved. What you see is what is stored. Tap to dismiss." onPress={dismissSaveError} />}
      {error && day && !saveError && <Notice text={error} hint="What you see is the last version read. Tap to try again." onPress={reload} />}
      {/* Workout changes still on the phone, or refused, wherever the person is. */}
      <OutboxNote />
      {/* A running workout, minimised: tap to go back to it. */}
      <WorkoutBar onOpen={train.openPlayer} />
      {/* The rest timer sits above the tab bar on every tab, so a rest is never lost by looking elsewhere. */}
      <RestBar />
      {/* Hidden while typing, so the space above the keyboard goes to what is being typed into. */}
      <View style={[s.tabs, { paddingBottom: 6 + insets.bottom }, typing && s.hidden]}>
        {TABS.map((t) => {
          const on = tab === t.id;
          return (
            <Tap
              key={t.id}
              style={s.tab}
              onPress={() => setTab(t.id)}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
            >
              {/* Keyed so the pill is drawn afresh when it turns on; restyling it in place loses its rounded corners. */}
              <View key={on ? "on" : "off"} style={[s.tabPill, on && s.tabPillOn]}>
                <Icon name={on ? t.iconOn : t.icon} size={22} color={on ? c.accentInk : c.dim} />
              </View>
              <Text style={[s.tabText, on && s.tabTextOn]}>{t.label}</Text>
            </Tap>
          );
        })}
      </View>
    </View>
    </Activity>
    {pageView}
    </>
  );
}

/** True while the on-screen keyboard is showing. */
function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const shown = Keyboard.addListener("keyboardDidShow", () => setOpen(true));
    const hidden = Keyboard.addListener("keyboardDidHide", () => setOpen(false));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  return open;
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: c.bg },
  flex: { flex: 1 },
  hidden: { display: "none" },
  center: { flex: 1, justifyContent: "center", padding: 24, gap: 8 },
  h1: { color: c.text, fontSize: 26, fontFamily: f.display },
  dim: { color: c.dim, fontSize: 13, fontFamily: f.regular },
  tabs: { flexDirection: "row", backgroundColor: c.card, paddingTop: 8, paddingBottom: 6 },
  tab: { flex: 1, alignItems: "center", justifyContent: "center", gap: 4, minHeight: 56 },
  // The background is always set (clear when off) and clipped, so the rounded shape survives a tab change.
  tabPill: {
    width: 52,
    height: 30,
    borderRadius: 15,
    overflow: "hidden",
    backgroundColor: "transparent",
    alignItems: "center",
    justifyContent: "center",
  },
  tabPillOn: { backgroundColor: c.accent },
  tabText: { color: c.dim, fontSize: 12, fontFamily: f.medium },
  tabTextOn: { color: c.text, fontFamily: f.bold },
});
