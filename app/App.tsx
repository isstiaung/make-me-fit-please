import { StatusBar } from "expo-status-bar";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { isConfigured } from "./src/api";
import { DayProvider } from "./src/DayContext";
import { ProgressScreen } from "./src/Progress";
import { EatScreen, HomeScreen, TrainScreen, type Tab } from "./src/screens";
import { SettingsScreen } from "./src/Settings";
import { c } from "./src/theme";

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <SafeAreaView style={s.safe}>
        {isConfigured ? (
          <DayProvider>
            <Tabs />
          </DayProvider>
        ) : (
          <NotConfigured />
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const TABS: { id: Tab; label: string }[] = [
  { id: "home", label: "Home" },
  { id: "train", label: "Train" },
  { id: "eat", label: "Eat" },
  { id: "progress", label: "Progress" },
];

function Tabs() {
  const [tab, setTab] = useState<Tab>("home");
  const [settings, setSettings] = useState(false);

  if (settings) return <SettingsScreen onClose={() => setSettings(false)} />;

  return (
    <View style={s.flex}>
      {/* The day tabs stay mounted so a half-typed log or weight survives a look elsewhere. */}
      <View style={[s.flex, tab !== "home" && s.hidden]}>
        <HomeScreen go={setTab} openSettings={() => setSettings(true)} />
      </View>
      <View style={[s.flex, tab !== "train" && s.hidden]}>
        <TrainScreen />
      </View>
      <View style={[s.flex, tab !== "eat" && s.hidden]}>
        <EatScreen />
      </View>
      {tab === "progress" && <ProgressScreen />}
      <View style={s.tabs}>
        {TABS.map((t) => (
          <Pressable key={t.id} style={s.tab} onPress={() => setTab(t.id)}>
            <Text style={[s.tabText, tab === t.id && s.tabTextOn]}>{t.label}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function NotConfigured() {
  return (
    <View style={s.center}>
      <Text style={s.h1}>Not set up</Text>
      <Text style={s.dim}>
        This build has no backend address. Set EXPO_PUBLIC_API_URL and EXPO_PUBLIC_APP_TOKEN in
        app/.env and rebuild.
      </Text>
    </View>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: c.bg },
  flex: { flex: 1 },
  hidden: { display: "none" },
  center: { flex: 1, justifyContent: "center", padding: 24, gap: 8 },
  h1: { color: c.text, fontSize: 26, fontWeight: "700" },
  dim: { color: c.dim, fontSize: 13 },
  tabs: { flexDirection: "row", borderTopColor: c.line, borderTopWidth: StyleSheet.hairlineWidth, backgroundColor: c.bg },
  tab: { flex: 1, alignItems: "center", justifyContent: "center", minHeight: 52 },
  tabText: { color: c.dim, fontSize: 15, fontWeight: "600" },
  tabTextOn: { color: c.accent },
});
