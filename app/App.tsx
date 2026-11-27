import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { api, isConfigured, type Day, type DayType } from "./src/api";
import { label, longDate, shift, toKey } from "./src/dates";
import { connectHealth, healthState, syncHealth, type HealthState } from "./src/health";
import { setupNotifications, syncNotifications } from "./src/notifications";
import { ProgressScreen } from "./src/Progress";
import { sendOnWhatsApp } from "./src/share";
import { refreshWidget } from "./src/widget/task-handler";
import { briefPhase } from "./src/briefPhase";
import { c } from "./src/theme";

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <SafeAreaView style={s.safe}>{isConfigured ? <Tabs /> : <NotConfigured />}</SafeAreaView>
    </SafeAreaProvider>
  );
}

function Tabs() {
  const [tab, setTab] = useState<"today" | "progress">("today");
  return (
    <View style={s.flex}>
      {/* Today stays mounted so a half-typed log or weight survives a look at Progress. */}
      <View style={[s.flex, tab !== "today" && s.hidden]}>
        <Today />
      </View>
      {tab === "progress" && <ProgressScreen />}
      <View style={s.tabs}>
        {(["today", "progress"] as const).map((t) => (
          <Pressable key={t} style={s.tab} onPress={() => setTab(t)}>
            <Text style={[s.tabText, tab === t && s.tabTextOn]}>{t === "today" ? "Today" : "Progress"}</Text>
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

function Today() {
  const [date, setDate] = useState(() => toKey(new Date()));
  const [day, setDay] = useState<Day | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const isToday = date === toKey(new Date());

  const load = useCallback(async (d: string) => {
    try {
      setDay(await api.day(d));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    setDay(null);
    load(date);
  }, [date, load]);

  useEffect(() => {
    setupNotifications();
  }, []);

  // Pull sleep and steps from the watch whenever today is loaded or the app is reopened.
  const [health, setHealth] = useState<HealthState>("unsupported");
  const pullHealth = useCallback(async (current: Day) => {
    const state = await healthState();
    setHealth(state);
    if (state !== "connected") return;
    const updated = await syncHealth(current).catch(() => null);
    if (updated) setDay(updated);
  }, []);
  const loadedDate = day?.date;
  useEffect(() => {
    if (day && isToday) pullHealth(day);
    // Runs once per loaded day; a sync that changes the day must not start another.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadedDate, isToday]);

  // Keep the reminders and the home-screen widget in step with what is on screen.
  useEffect(() => {
    if (!day) return;
    syncNotifications(day).catch(() => {});
    refreshWidget(day);
  }, [day]);

  // Runs a change against the backend and shows its failure, keeping the last good day on screen.
  const run = useCallback(async (action: () => Promise<Day>) => {
    try {
      setDay(await action());
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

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
              await load(date);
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
            <Text style={s.h1}>{label(date)}</Text>
            <Text style={s.dim}>{longDate(date)}</Text>
            {day && <Standing day={day} />}
          </View>
          <Pressable hitSlop={12} disabled={isToday} onPress={() => setDate(shift(date, 1))}>
            <Text style={[s.nav, isToday && s.navOff]}>›</Text>
          </Pressable>
        </View>

        {error && (
          <Pressable style={s.error} onPress={() => load(date)}>
            <Text style={s.errorText}>{error}</Text>
            <Text style={s.errorHint}>Tap to retry</Text>
          </Pressable>
        )}

        {!day ? (
          !error && <ActivityIndicator color={c.dim} style={s.loading} />
        ) : (
          <>
            {isToday && <Restart day={day} />}
            <Weight day={day} onSave={(kg) => run(() => api.setWeight(date, kg))} />
            <Body
              day={day}
              health={isToday ? health : "connected"}
              onConnect={async () => {
                if (await connectHealth()) await pullHealth(day);
                else setHealth(await healthState());
              }}
            />
            <BriefCard day={day} isToday={isToday} onLoaded={setDay} />
            <Progress day={day} />
            <Checklist day={day} onToggle={(key) => run(() => api.toggleChecklist(date, key))} />
            <LogBox date={date} onLogged={setDay} onError={setError} />
            <Entries day={day} onDelete={(id) => run(() => api.deleteEntry(id))} />
            <CloseDay day={day} onPick={(type) => run(() => api.closeDay(date, type))} />
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

/** After two or more missed days the only thing shown is the way back in. */
function Restart({ day }: { day: Day }) {
  if (day.day_type || day.standing.misses_before_today < 2) return null;
  return (
    <View style={[s.card, s.restart]}>
      <Text style={s.restartTitle}>Start again today</Text>
      <Text style={s.body}>
        The gap is done. One emergency floor gets you back: weigh in, tick three protein items, do a
        10-minute circuit, then close the day. The stake ladder resets the moment you do.
      </Text>
    </View>
  );
}

/** Sleep and steps from the watch. */
function Body({ day, health, onConnect }: { day: Day; health: HealthState; onConnect: () => void }) {
  if (health === "unsupported") return null;
  if (health === "needs_permission") {
    return (
      <View style={s.card}>
        <Text style={s.cardTitle}>Sleep and steps</Text>
        <Text style={s.body}>
          Connect Health Connect to bring in sleep and steps from your watch, so you never type them.
        </Text>
        <Pressable style={s.button} onPress={onConnect}>
          <Text style={s.buttonText}>Connect</Text>
        </Pressable>
      </View>
    );
  }
  const stepsLeft = day.steps != null ? day.targets.steps - day.steps : null;
  const short = day.sleep_hours != null && day.sleep_hours < 7;
  return (
    <View style={s.card}>
      <View style={s.rowBetween}>
        <View>
          <Text style={s.cardTitle}>Sleep</Text>
          <Text style={[s.mid, short && s.warnText]}>
            {day.sleep_hours != null ? day.sleep_hours.toFixed(1) : "–"}
            <Text style={s.unit}> h</Text>
          </Text>
          <Text style={s.dim}>{day.lights_out ? `Lights out ${day.lights_out}` : "Not synced yet"}</Text>
        </View>
        <View style={s.right}>
          <Text style={s.cardTitle}>Steps</Text>
          <Text style={s.mid}>
            {day.steps != null ? day.steps.toLocaleString() : "–"}
            <Text style={s.unit}> / {day.targets.steps.toLocaleString()}</Text>
          </Text>
          <Text style={s.dim}>
            {stepsLeft == null ? "Not synced yet" : stepsLeft > 0 ? `${stepsLeft.toLocaleString()} to go` : "Target hit"}
          </Text>
        </View>
      </View>
    </View>
  );
}

function Standing({ day }: { day: Day }) {
  const { streak, misses_before_today, started } = day.standing;
  if (day.status === "practice") {
    return <Text style={s.standing}>Practice day. Counting starts {longDate(day.program_start)}.</Text>;
  }
  if (!started) return null;
  if (!day.day_type && misses_before_today >= 2) return null;
  if (!day.day_type && misses_before_today > 0) {
    return (
      <Text style={[s.standing, s.warnText]}>
        {misses_before_today === 1
          ? "Missed yesterday. Today has to count."
          : `${misses_before_today} misses in a row. Get one floor day in.`}
      </Text>
    );
  }
  if (streak === 0) return null;
  return <Text style={s.standing}>{streak === 1 ? "1 day kept" : `${streak} days in a row`}</Text>;
}

const PLACE = { gym: "Gym", home: "Home", park: "Park", anywhere: "Anywhere" } as const;

function BriefCard(props: { day: Day; isToday: boolean; onLoaded: (day: Day) => void }) {
  const { day, isToday, onLoaded } = props;
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  const fetchBrief = useCallback(
    async (swap?: Parameters<typeof api.brief>[1]) => {
      setBusy(true);
      setFailed(null);
      try {
        onLoaded(await api.brief(day.date, swap));
      } catch (e) {
        setFailed((e as Error).message);
      } finally {
        setBusy(false);
      }
    },
    [day.date, onLoaded],
  );


  const phase = briefPhase(day, isToday, busy);
  if (phase === "hidden") return null;
  if (!day.brief) {
    return (
      <View style={s.card}>
        <Text style={s.cardTitle}>Today's brief</Text>
        {phase === "writing" ? (
          <View style={s.row}>
            <ActivityIndicator color={c.dim} />
            <Text style={s.dim}>Your coach is writing today's plan.</Text>
          </View>
        ) : phase === "needs_weigh_in" ? (
          <Text style={s.body}>Weigh in to get today's plan.</Text>
        ) : (
          <>
            {failed && <Text style={s.warnText}>{failed}</Text>}
            <Text style={s.body}>Where are you training today?</Text>
            <View style={s.chips}>
              {(["gym", "home", "park"] as const).map((place) => (
                <Pressable key={place} style={s.swapChip} onPress={() => fetchBrief({ place })}>
                  <Text style={s.chipText}>{PLACE[place]}</Text>
                </Pressable>
              ))}
            </View>
          </>
        )}
      </View>
    );
  }

  const b = day.brief;
  const confirmSwap = (swap: NonNullable<Parameters<typeof api.brief>[1]>) => {
    if (day.session_progress.done === 0) {
      fetchBrief(swap);
      return;
    }
    Alert.alert("Swap the session?", "The sets you have ticked off today will be cleared.", [
      { text: "Keep this one", style: "cancel" },
      { text: "Swap", style: "destructive", onPress: () => fetchBrief(swap) },
    ]);
  };
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>Today's brief</Text>
      <Text style={s.body}>{b.opening}</Text>
      <View style={s.session}>
        <Text style={s.sessionTitle}>{b.session.title}</Text>
        <Text style={s.dim}>
          {PLACE[b.session.place]} · {b.session.minutes} min
        </Text>
        <Text style={s.sessionProgress}>
          {day.session_progress.done} of {day.session_progress.planned} sets done
          {day.session_progress.done >= day.session_progress.needed_for_full
            ? " · counts as a full day"
            : ` · ${day.session_progress.needed_for_full} needed for a full day`}
        </Text>
        <View style={s.exercises}>
          {b.session.exercises.map((exercise, i) => (
            <ExerciseRow
              key={`${day.date}-${i}`}
              day={day}
              index={i}
              exercise={exercise}
              onChange={onLoaded}
              onError={setFailed}
            />
          ))}
        </View>
      </View>
      {(phase === "ready" || phase === "swapping") && (
        <View>
          <Text style={s.label}>Can't do this one? Swap it</Text>
          {phase === "swapping" ? (
            <View style={[s.row, s.swapRow]}>
              <ActivityIndicator color={c.dim} />
              <Text style={s.dim}>Rewriting today's session.</Text>
            </View>
          ) : (
            <View style={[s.chips, s.swapRow]}>
              {(["home", "gym", "park"] as const)
                .filter((place) => place !== b.session.place)
                .map((place) => (
                  <Pressable key={place} style={s.swapChip} onPress={() => confirmSwap({ place })}>
                    <Text style={s.chipText}>{PLACE[place]}</Text>
                  </Pressable>
                ))}
              <Pressable style={s.swapChip} onPress={() => confirmSwap({ short: true })}>
                <Text style={s.chipText}>30 minutes</Text>
              </Pressable>
            </View>
          )}
        </View>
      )}
      <Text style={s.label}>Protein</Text>
      <Text style={s.body}>{b.protein_plan}</Text>
      <Text style={s.label}>Focus</Text>
      <Text style={s.focus}>{b.focus}</Text>
      {failed && <Text style={s.warnText}>{failed}</Text>}
    </View>
  );
}

type Exercise = NonNullable<Day["brief"]>["session"]["exercises"][number];

/** One exercise of today's session: enter the weight and reps once, then tap each set as it is done. */
function ExerciseRow(props: {
  day: Day;
  index: number;
  exercise: Exercise;
  onChange: (day: Day) => void;
  onError: (message: string) => void;
}) {
  const { day, index, exercise } = props;
  const logged = day.session_sets.filter((r) => r.exercise_idx === index);
  const last = logged[logged.length - 1];
  // Reps default to the number in the target ("6 reps"); timed work ("30 sec") has no reps to enter.
  const counted = /rep/i.test(exercise.target);
  const [reps, setReps] = useState(
    last?.reps != null ? String(last.reps) : counted ? (exercise.target.match(/\d+/)?.[0] ?? "") : "",
  );
  const [kg, setKg] = useState(last?.weight_kg != null ? String(last.weight_kg) : "");
  const num = (v: string) => (v.trim() && !Number.isNaN(Number(v.replace(",", "."))) ? Number(v.replace(",", ".")) : null);

  const toggle = async (set: number, done: boolean) => {
    try {
      props.onChange(
        await api.setDone(day.date, { exercise: index, set, done, reps: num(reps), weight_kg: num(kg) }),
      );
    } catch (e) {
      props.onError((e as Error).message);
    }
  };

  return (
    <View style={s.exerciseRow}>
      <Text style={s.exerciseName}>{exercise.name}</Text>
      <Text style={s.dim}>
        {exercise.sets > 1 ? `${exercise.sets} x ` : ""}
        {exercise.target}
        {exercise.note ? ` · ${exercise.note}` : ""}
      </Text>
      <View style={s.setRow}>
        {counted && (
          <>
            <TextInput
              style={s.setInput}
              value={kg}
              onChangeText={setKg}
              placeholder="kg"
              placeholderTextColor={c.dim}
              keyboardType="decimal-pad"
            />
            <TextInput
              style={s.setInput}
              value={reps}
              onChangeText={setReps}
              placeholder="reps"
              placeholderTextColor={c.dim}
              keyboardType="number-pad"
            />
          </>
        )}
        {Array.from({ length: exercise.sets }, (_, n) => {
          const done = logged.some((r) => r.set_idx === n);
          return (
            <Pressable
              key={n}
              style={[s.setChip, done && s.chipOn]}
              hitSlop={4}
              onPress={() => toggle(n, !done)}
            >
              <Text style={[s.setChipText, done && s.chipTextOn]}>
                {exercise.sets > 1 ? n + 1 : "Done"}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const DAY_OPTIONS: { type: DayType; title: string; detail: string }[] = [
  { type: "full", title: "Full day", detail: "Did the coach's plan" },
  { type: "light", title: "Light day", detail: "Yoga, push-ups, abs, calf raises, 20-min walk" },
  { type: "floor", title: "Emergency floor", detail: "Weigh-in, protein, 10-minute circuit" },
];

function dayMessage(day: Day): string {
  const type = DAY_OPTIONS.find((o) => o.type === day.day_type)?.title ?? "Open";
  const p = day.session_progress;
  return [
    `${longDate(day.date)}: ${type}.`,
    day.weight_kg != null ? `Weight ${day.weight_kg.toFixed(1)} kg${day.weight_avg_7d != null ? ` (7-day average ${day.weight_avg_7d.toFixed(1)})` : ""}.` : null,
    `Protein ${day.totals.protein_g}/${day.targets.protein_g}g, ${day.totals.kcal} kcal.`,
    p.planned ? `Session: ${p.done} of ${p.planned} sets.` : null,
    day.standing.streak ? `${day.standing.streak} day${day.standing.streak === 1 ? "" : "s"} in a row.` : null,
  ]
    .filter(Boolean)
    .join("\n");
}

function CloseDay({ day, onPick }: { day: Day; onPick: (type: DayType | null) => void }) {
  const floorsLeft = day.max_floors_per_week - day.standing.floors_this_week;
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>{day.locked ? "This day is locked" : "Close the day"}</Text>
      {DAY_OPTIONS.map((o) => {
        const on = day.day_type === o.type;
        // The backend says which types this day qualifies for and, if not, what is missing.
        const rule = day.close_options.find((c) => c.type === o.type);
        const blocked = !on && rule != null && !rule.allowed;
        return (
          <Pressable
            key={o.type}
            style={[s.option, on && s.optionOn, blocked && s.optionBlocked]}
            disabled={blocked || day.locked}
            onPress={() => onPick(on ? null : o.type)}
          >
            <Text style={[s.optionTitle, on && s.chipTextOn, blocked && s.optionTitleBlocked]}>{o.title}</Text>
            <Text style={[s.dim, on && s.chipTextOn]}>
              {blocked && !day.locked
                ? rule?.blocked_by
                : o.type === "floor"
                  ? `${o.detail} · ${Math.max(floorsLeft, 0)} left this week`
                  : o.detail}
            </Text>
          </Pressable>
        );
      })}
      {day.status === "open" && <Text style={s.dim}>Anything less than the emergency floor is a miss.</Text>}
      {day.status === "late" && (
        <Text style={[s.dim, s.warnText]}>This day closes for good at midnight tonight.</Text>
      )}
      {day.status === "miss" && <Text style={[s.dim, s.warnText]}>Counted as a miss.</Text>}
      {day.day_type && (
        <Pressable style={s.swapChip} onPress={() => sendOnWhatsApp(dayMessage(day))}>
          <Text style={s.chipText}>Send today to the partner</Text>
        </Pressable>
      )}
    </View>
  );
}

function Weight({ day, onSave }: { day: Day; onSave: (kg: number) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");

  useEffect(() => setEditing(false), [day.date]);

  const save = async () => {
    const kg = Number(value.replace(",", "."));
    if (!(kg > 30 && kg < 250)) {
      Alert.alert("Check the weight", "Enter your weight in kg, for example 70.5.");
      return;
    }
    await onSave(Math.round(kg * 10) / 10);
    setEditing(false);
  };

  if (day.weight_kg == null || editing) {
    return (
      <View style={s.card}>
        <Text style={s.cardTitle}>Weigh-in</Text>
        <View style={s.row}>
          <TextInput
            style={[s.input, s.flex]}
            value={value}
            onChangeText={setValue}
            placeholder="kg"
            placeholderTextColor={c.dim}
            keyboardType="decimal-pad"
            returnKeyType="done"
            onSubmitEditing={save}
            autoFocus={editing}
          />
          <Pressable style={s.button} onPress={save}>
            <Text style={s.buttonText}>Save</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <Pressable
      style={s.card}
      onPress={() => {
        setValue(String(day.weight_kg));
        setEditing(true);
      }}
    >
      <Text style={s.cardTitle}>Weigh-in</Text>
      <View style={s.rowBetween}>
        <Text style={s.big}>
          {day.weight_kg.toFixed(1)}
          <Text style={s.unit}> kg</Text>
        </Text>
        {day.weight_avg_7d != null && (
          <View style={s.right}>
            <Text style={s.avg}>{day.weight_avg_7d.toFixed(1)} kg</Text>
            <Text style={s.dim}>
              {day.weight_days_in_avg >= 7 ? "7-day average" : `average of ${day.weight_days_in_avg}`}
            </Text>
          </View>
        )}
      </View>
    </Pressable>
  );
}

function Progress({ day }: { day: Day }) {
  const proteinLeft = day.targets.protein_g - day.totals.protein_g;
  const kcalLeft = day.targets.kcal - day.totals.kcal;
  return (
    <View style={s.card}>
      <Bar
        title="Protein"
        value={day.totals.protein_g}
        target={day.targets.protein_g}
        unit="g"
        caption={proteinLeft > 0 ? `${proteinLeft}g to go` : "Target hit"}
        over={false}
      />
      <View style={s.gap} />
      <Bar
        title="Calories"
        value={day.totals.kcal}
        target={day.targets.kcal}
        unit=""
        caption={kcalLeft >= 0 ? `${kcalLeft} left` : `${-kcalLeft} over`}
        over={kcalLeft < 0}
      />
    </View>
  );
}

function Bar(props: {
  title: string;
  value: number;
  target: number;
  unit: string;
  caption: string;
  over: boolean;
}) {
  const pct = Math.min(100, Math.round((props.value / props.target) * 100));
  return (
    <View>
      <View style={s.rowBetween}>
        <Text style={s.cardTitle}>{props.title}</Text>
        <Text style={[s.dim, props.over && s.warnText]}>{props.caption}</Text>
      </View>
      <Text style={s.mid}>
        {props.value}
        <Text style={s.unit}>
          {" "}
          / {props.target}
          {props.unit}
        </Text>
      </Text>
      <View style={s.track}>
        <View style={[s.fill, { width: `${pct}%` }, props.over && s.fillOver]} />
      </View>
    </View>
  );
}

function Checklist({ day, onToggle }: { day: Day; onToggle: (key: string) => void }) {
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>Protein checklist</Text>
      <View style={s.chips}>
        {day.checklist.map((item) => (
          <Pressable
            key={item.key}
            style={[s.chip, item.done && s.chipOn]}
            onPress={() => onToggle(item.key)}
          >
            <Text style={[s.chipText, item.done && s.chipTextOn]}>{item.label}</Text>
            <Text style={[s.chipSub, item.done && s.chipTextOn]}>{item.protein_g}g</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function LogBox(props: {
  date: string;
  onLogged: (day: Day) => void;
  onError: (message: string) => void;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const send = async (input: Parameters<typeof api.log>[1]) => {
    setBusy(true);
    setNote(null);
    try {
      const result = await api.log(props.date, input);
      props.onLogged(result.day);
      setText("");
      setNote(
        result.added.length
          ? result.note || null
          : result.note || "Nothing to log in that. Try describing the food.",
      );
    } catch (e) {
      props.onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const photo = async () => {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      Alert.alert("Camera needed", "Allow camera access in settings to log food by photo.");
      return;
    }
    const shot = await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 1 });
    if (shot.canceled) return;
    // Shrink before upload: a full-size photo is slow on mobile data and adds nothing to the estimate.
    const rendered = await ImageManipulator.manipulate(shot.assets[0].uri)
      .resize({ width: 1280 })
      .renderAsync();
    const saved = await rendered.saveAsync({ base64: true, compress: 0.7, format: SaveFormat.JPEG });
    if (!saved.base64) {
      props.onError("Could not read the photo. Try again.");
      return;
    }
    await send({ text: text.trim() || undefined, image: { media_type: "image/jpeg", data: saved.base64 } });
  };

  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>Log food</Text>
      <TextInput
        style={[s.input, s.multiline]}
        value={text}
        onChangeText={setText}
        placeholder="What did you eat? e.g. 2 eggs, toast and yoghurt"
        placeholderTextColor={c.dim}
        multiline
        editable={!busy}
      />
      <View style={s.row}>
        <Pressable style={[s.button, s.buttonGhost]} onPress={photo} disabled={busy}>
          <Text style={s.buttonGhostText}>Photo</Text>
        </Pressable>
        <Pressable
          style={[s.button, s.flex, (!text.trim() || busy) && s.buttonOff]}
          onPress={() => send({ text: text.trim() })}
          disabled={!text.trim() || busy}
        >
          {busy ? <ActivityIndicator color={c.accentInk} /> : <Text style={s.buttonText}>Log</Text>}
        </Pressable>
      </View>
      {note && <Text style={s.note}>{note}</Text>}
    </View>
  );
}

function Entries({ day, onDelete }: { day: Day; onDelete: (id: number) => void }) {
  const entries = day.entries.filter((e) => e.source !== "checklist");
  if (!entries.length) return null;
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>Logged</Text>
      {entries.map((e) => (
        <View key={e.id} style={s.entry}>
          <View style={s.flex}>
            <Text style={s.entryName}>{e.description}</Text>
            {e.quantity && <Text style={s.dim}>{e.quantity}</Text>}
          </View>
          <View style={s.right}>
            <Text style={s.entryName}>{Math.round(e.protein_g)}g</Text>
            <Text style={s.dim}>{e.kcal} kcal</Text>
          </View>
          <Pressable
            hitSlop={10}
            onPress={() =>
              Alert.alert("Remove entry?", e.description, [
                { text: "Keep", style: "cancel" },
                { text: "Remove", style: "destructive", onPress: () => onDelete(e.id) },
              ])
            }
          >
            <Text style={s.remove}>×</Text>
          </Pressable>
        </View>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: c.bg },
  flex: { flex: 1 },
  hidden: { display: "none" },
  tabs: { flexDirection: "row", borderTopColor: c.line, borderTopWidth: StyleSheet.hairlineWidth, backgroundColor: c.bg },
  tab: { flex: 1, alignItems: "center", justifyContent: "center", minHeight: 52 },
  tabText: { color: c.dim, fontSize: 15, fontWeight: "600" },
  tabTextOn: { color: c.accent },
  restart: { borderColor: c.accent, borderWidth: 1 },
  restartTitle: { color: c.accent, fontSize: 20, fontWeight: "700" },
  scroll: { padding: 16, paddingBottom: 48, gap: 12 },
  center: { flex: 1, justifyContent: "center", padding: 24, gap: 8 },
  loading: { marginTop: 48 },
  header: { flexDirection: "row", alignItems: "center", paddingVertical: 8 },
  headerText: { flex: 1, alignItems: "center" },
  nav: { color: c.text, fontSize: 34, paddingHorizontal: 12, lineHeight: 38 },
  navOff: { color: c.line },
  h1: { color: c.text, fontSize: 26, fontWeight: "700" },
  dim: { color: c.dim, fontSize: 13 },
  standing: { color: c.accent, fontSize: 13, fontWeight: "600", marginTop: 4 },
  body: { color: c.text, fontSize: 15, lineHeight: 22 },
  label: { color: c.dim, fontSize: 12, fontWeight: "600", marginTop: 4 },
  focus: { color: c.accent, fontSize: 15, lineHeight: 22, fontWeight: "600" },
  session: { backgroundColor: c.bg, borderRadius: 12, padding: 14, gap: 2 },
  sessionTitle: { color: c.text, fontSize: 18, fontWeight: "700" },
  swapRow: { marginTop: 8 },
  swapChip: {
    borderColor: c.line,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 14,
    minHeight: 44,
    justifyContent: "center",
  },
  sessionProgress: { color: c.accent, fontSize: 13, fontWeight: "600", marginTop: 6 },
  exercises: { marginTop: 4 },
  exerciseRow: {
    paddingVertical: 12,
    gap: 4,
    borderTopColor: c.line,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  exerciseName: { color: c.text, fontSize: 16, fontWeight: "600" },
  setRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 6, alignItems: "center" },
  setInput: {
    backgroundColor: c.card,
    borderColor: c.line,
    borderWidth: 1,
    borderRadius: 10,
    color: c.text,
    fontSize: 15,
    width: 64,
    height: 44,
    paddingHorizontal: 10,
  },
  setChip: {
    minWidth: 44,
    height: 44,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderColor: c.line,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  setChipText: { color: c.text, fontSize: 15, fontWeight: "700" },
  option: {
    borderColor: c.line,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 2,
  },
  optionOn: { backgroundColor: c.accent, borderColor: c.accent },
  optionBlocked: { borderStyle: "dashed" },
  optionTitleBlocked: { color: c.dim },
  optionTitle: { color: c.text, fontSize: 16, fontWeight: "700" },
  card: { backgroundColor: c.card, borderRadius: 16, padding: 16, gap: 10 },
  cardTitle: {
    color: c.dim,
    fontSize: 12,
    fontWeight: "600",
    letterSpacing: 0.8,
    textTransform: "uppercase",
  },
  row: { flexDirection: "row", gap: 10, alignItems: "center" },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end" },
  right: { alignItems: "flex-end" },
  gap: { height: 8 },
  big: { color: c.text, fontSize: 44, fontWeight: "700", fontVariant: ["tabular-nums"] },
  mid: { color: c.text, fontSize: 28, fontWeight: "700", fontVariant: ["tabular-nums"] },
  unit: { color: c.dim, fontSize: 16, fontWeight: "500" },
  avg: { color: c.text, fontSize: 18, fontWeight: "600", fontVariant: ["tabular-nums"] },
  track: { height: 8, borderRadius: 4, backgroundColor: c.line, overflow: "hidden" },
  fill: { height: 8, borderRadius: 4, backgroundColor: c.accent },
  fillOver: { backgroundColor: c.warn },
  warnText: { color: c.warn },
  input: {
    backgroundColor: c.bg,
    borderColor: c.line,
    borderWidth: 1,
    borderRadius: 12,
    color: c.text,
    fontSize: 17,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  multiline: { minHeight: 72, textAlignVertical: "top" },
  button: {
    backgroundColor: c.accent,
    borderRadius: 12,
    paddingHorizontal: 20,
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  buttonOff: { opacity: 0.4 },
  buttonText: { color: c.accentInk, fontSize: 16, fontWeight: "700" },
  buttonGhost: { backgroundColor: "transparent", borderColor: c.line, borderWidth: 1 },
  buttonGhostText: { color: c.text, fontSize: 16, fontWeight: "600" },
  note: { color: c.dim, fontSize: 13, lineHeight: 18 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: {
    borderColor: c.line,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 48,
    justifyContent: "center",
  },
  chipOn: { backgroundColor: c.accent, borderColor: c.accent },
  chipText: { color: c.text, fontSize: 15, fontWeight: "600" },
  chipSub: { color: c.dim, fontSize: 12 },
  chipTextOn: { color: c.accentInk },
  entry: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 8,
    borderTopColor: c.line,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  entryName: { color: c.text, fontSize: 15, fontWeight: "600" },
  remove: { color: c.dim, fontSize: 24, paddingLeft: 4 },
  error: { backgroundColor: "#2A1712", borderRadius: 12, padding: 14, gap: 2 },
  errorText: { color: c.warn, fontSize: 14, fontWeight: "600" },
  errorHint: { color: c.dim, fontSize: 12 },
});
