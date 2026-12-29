import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { useCallback, useState, type ReactNode } from "react";
import { Alert, Linking, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { api, tryConnection, type ChecklistDef, type Equipment, type ReminderId, type Rules, type StarterId, type Settings } from "./api";
import { openAppSettings, setPhoneAlarm } from "./alarm";
import { useDay } from "./DayContext";
import { fromKey, shift, todayKey, toKey } from "./dates";
import { EQUIPMENT_LIST, EQUIPMENT_NAME, loadLibrary } from "./exerciseLibrary";
import { c, f } from "./theme";
import { readPaste } from "./address";
import { Scanner } from "./Scanner";
import { ToldList, voiceShown, voiceToSave } from "./CoachSettings";
import { STARTER_LIST } from "./starters";
import { connect, connection } from "./connection";
import { leaveServer } from "./leave";
import { money } from "./money";
import { SupplementsSettings } from "./SupplementsSettings";
import { useAction } from "./useAction";
import { RELEASES, useUpdates, VERSION } from "./updates";
import { useLoad } from "./useLoad";
import { closeDay, flush, outbox } from "./workoutSync";
import type { SettingsSection } from "./nav";
import { Icon, IconButton, LoadNotice, Notice, Tap, type IconName } from "./ui";
import { bodyNumber, bodyWeight, heightText, readHeight, readWeight, weightText, weightUnit, weightWords } from "./units";

const day = (key: string) =>
  fromKey(key).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
const shortDay = (key: string) => fromKey(key).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
const num = (v: string) => (v.trim() && !Number.isNaN(Number(v.replace(",", "."))) ? Number(v.replace(",", ".")) : NaN);
const pad = (n: number) => String(n).padStart(2, "0");

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const REMINDER_LABEL: Record<ReminderId, string> = {
  wake: "Wake up and weigh in",
  session: "Time to train (training days)",
  whey: "Protein after training",
  meal: "First meal",
  check: "Protein and steps check",
  window: "Last food of the day",
  close: "Close the day",
  sunday: "Sunday review (Sundays only)",
};

const SECTIONS: { id: SettingsSection; title: string; icon: IconName; group: string; summary: (d: Settings) => string }[] = [
  {
    id: "away",
    title: "Away",
    icon: "airplane",
    group: "Your plan",
    summary: (d) => (d.kit_now ? `Sessions fitted to ${kitWords(d.kit_now.has)}${d.kit_now.until ? ` until ${shortDate(d.kit_now.until)}` : ""}` : "Days off, and workouts for the kit you have"),
  },
  {
    id: "targets",
    title: "Daily targets",
    icon: "target",
    group: "Your plan",
    summary: (d) => `${d.targets.kcal.toLocaleString()} kcal, ${d.targets.protein_g}g protein, ${d.targets.steps.toLocaleString()} steps`,
  },
  { id: "goal", title: "Goal", icon: "flag-checkered", group: "Your plan", summary: (d) => (d.goal.weight_kg == null ? "Not set" : `${weightWords(d.goal.weight_kg)}${d.goal.body_fat_pct != null ? ` and ${d.goal.body_fat_pct}% body fat` : ""}${d.goal.date ? ` by ${shortDay(d.goal.date)}` : ""}`) },
  {
    id: "program",
    title: "Program and maintenance",
    icon: "calendar-start",
    group: "Your plan",
    summary: (d) =>
      d.maintenance
        ? `Maintaining ${bodyNumber(d.maintenance.low_kg)} to ${bodyWeight(d.maintenance.high_kg)}`
        : d.program_started
          ? `Started ${shortDay(d.program.start)}, losing weight`
          : `Starts ${shortDay(d.program.start)}`,
  },
  {
    id: "training",
    title: "Training plan",
    icon: "dumbbell",
    group: "Your plan",
    summary: (d) =>
      !d.training.order.length ? "Nothing planned: put your routines in an order" : `${d.training.order.length} sessions in order, on ${d.training.days.map((n) => WEEKDAYS[n].slice(0, 3)).join(", ")}`,
  },
  { id: "checklist", title: "Protein checklist", icon: "food-drumstick-outline", group: "Your day", summary: (d) => `${d.checklist.length} items you tick on the Eat tab` },
  { id: "habits", title: "Daily habits", icon: "checkbox-marked-circle-outline", group: "Your day", summary: (d) => `${d.habits.length} habits you tick on Home` },
  {
    id: "supplements",
    title: "Supplements",
    icon: "pill",
    group: "Your day",
    summary: (d) => `${d.supplements.items.length} taken at ${d.supplements.moments.length} moments of the day`,
  },
  {
    id: "reminders",
    title: "Reminders and alarm",
    icon: "bell-outline",
    group: "Your day",
    summary: (d) => {
      const on = Object.values(d.reminders).filter((r) => r.enabled).length;
      return `${on} on. Wake-up at ${pad(d.reminders.wake.hour)}:${pad(d.reminders.wake.minute)}${d.evening_since ? ", training in the evening" : ""}`;
    },
  },
  { id: "coach", title: "What the coach knows", icon: "account-voice", group: "Coach and rules", summary: (d) => `You, your equipment, food and schedule${d.voice ? (d.voice.text ? ", and the voice you gave it" : ", and how it talks") : ""}` },
  {
    id: "rules",
    title: "Rules and stake",
    icon: "scale-balance",
    group: "Coach and rules",
    summary: (d) => (d.rules.stake_second_miss_inr > 0 ? `Second miss ${money(d.rules.stake_second_miss_inr, d.person?.currency)}, at most ${money(d.rules.stake_weekly_cap_inr, d.person?.currency)} a week` : "What a day needs. No fines"),
  },
  { id: "person", title: "About you", icon: "account-outline", group: "You and your server", summary: (d) => [d.person?.name || "No name", d.person?.time_zone?.replace(/_/g, " "), d.person?.partner && `partner ${d.person.partner}`].filter(Boolean).join(", ") },
  { id: "server", title: "Server", icon: "server-network", group: "You and your server", summary: () => connection()?.url.replace(/^https?:\/\//, "") ?? "" },
  { id: "backup", title: "Backup", icon: "cloud-download-outline", group: "Your data", summary: () => "A weekly copy, and export everything as one file" },
];

/**
 * Settings is a short list of sections; each opens as its own page. Everything is loaded once
 * here, so moving between the list and a page never reloads or loses what was saved.
 */
export function SettingsScreen(props: {
  section: SettingsSection | null;
  openSection: (section: SettingsSection) => void;
  onBack: () => void;
  onClose: () => void;
}) {
  const { section, openSection, onBack, onClose } = props;
  const { reload, refreshReminders } = useDay();
  const { state, data, error, reload: loadSettings, run } = useLoad(api.settings);
  // A "saved" note belongs to the page it was made on, and goes when that page does.
  const [note, setNote] = useState<{ section: SettingsSection | null; text: string } | null>(null);
  const saved = note?.section === section ? note.text : null;
  const setSaved = useCallback((text: string | null) => setNote(text ? { section, text } : null), [section]);

  /** Saves one section, then refreshes whatever else depends on it. */
  const save = useCallback(
    async (key: Parameters<typeof api.saveSetting>[0], body: unknown, note: string) => {
      const ok = await run(() => api.saveSetting(key, body));
      setSaved(ok ? note : null);
      if (!ok) return;
      // The day is read again first: reminders are rebuilt from it, and a supplement list that
      // has just changed must not be scheduled from what was due before the change.
      if (key === "targets" || key === "checklist" || key === "habits" || key === "supplements" || key === "training" || key === "person") await reload();
      if (key === "reminders" || key === "supplements" || key === "person") await refreshReminders();
    },
    [reload, refreshReminders, run, setSaved],
  );
  const current = SECTIONS.find((x) => x.id === section);

  return (
    <View style={s.flex}>
    {/* Keyed by page, so each one opens at its top. */}
    <ScrollView key={section ?? "list"} contentContainerStyle={s.scroll} keyboardShouldPersistTaps="handled">
      <View style={s.header}>
        {current && <IconButton name="arrow-left" label="Back to Settings" onPress={onBack} />}
        <Text style={[s.h1, current && s.h1Page]} numberOfLines={2}>
          {current?.title ?? "Settings"}
        </Text>
        {!current && <IconButton name="close" label="Close settings" onPress={onClose} />}
      </View>
      {!data && <LoadNotice state={state} onRetry={loadSettings} />}
      {!current && (data || state.status === "failed") && <SectionList data={data} open={openSection} />}
      {/* Each form is keyed by what it shows, so it starts again from the stored values after a save or a cancelled change. */}
      {data && section === "targets" && <Targets key={`targets-${data.targets_pending?.effective_from ?? data.targets.effective_from}`} data={data} save={save} />}
      {data && section === "goal" && <GoalCard key={`goal-${JSON.stringify(data.goal)}`} data={data} save={save} />}
      {data && section === "reminders" && (
        <EveningCard
          data={data}
          onChange={async (on) => {
            const ok = await run(() => api.setEvening(on));
            setSaved(ok ? (on ? "Evening training is on. Your reminders have moved." : "Back to mornings. Your reminders are where they were.") : null);
            if (!ok) return;
            await reload();
            await refreshReminders();
          }}
        />
      )}
      {data && section === "reminders" && <RemindersCard key={`reminders-${JSON.stringify(data.reminders)}`} data={data} save={save} />}
      {data && section === "coach" && <ProfileCard key={`profile-${JSON.stringify(data.profile)}`} data={data} save={save} />}
      {data?.voice && section === "coach" && <VoiceCard key={`voice-${data.voice.text}`} data={data} save={save} />}
      {data?.voice && section === "coach" && <ToldCard />}
      {data && section === "checklist" && <ChecklistCard key={`checklist-${JSON.stringify(data.checklist_pending ?? data.checklist)}`} data={data} save={save} />}
      {data && section === "supplements" && (
        <SupplementsSettings
          key={`supplements-${JSON.stringify(data.supplements)}`}
          data={data}
          onSave={(value) => save("supplements", value, "Supplements saved. Reminders follow the new times.")}
        />
      )}
      {data && section === "habits" && <HabitsCard key={`habits-${JSON.stringify(data.habits)}`} data={data} save={save} />}
      {data && section === "rules" && (
        <RulesCard key={`rules-${data.rules_pending?.from ?? "current"}`} data={data} save={save} onCancel={() => run(api.cancelRuleChange)} />
      )}
      {data && section === "program" && (
        <>
          <ProgramCard
            key={`program-${data.program.start}`}
            data={data}
            save={save}
            onRestart={async (start) => {
              const ok = await run(() => api.restart(start));
              setSaved(ok ? `Counting starts again on ${day(start)}.` : null);
              if (ok) await reload();
            }}
          />
          {data.program_started && (
            <MaintenanceCard
              data={data}
              onChange={async (on) => {
                const ok = await run(() => api.setMaintenance(on));
                setSaved(ok ? (on ? "Maintenance started. Calories change tomorrow." : "Back to losing weight. Calories change tomorrow.") : null);
                if (ok) await reload();
              }}
            />
          )}
        </>
      )}
      {data && section === "away" && (
        <AwayPage
          data={data}
          onMark={async (date, off) => {
            // The page's data is settings, so they are read again after the day is marked.
            const ok = await run(async () => {
              await closeDay(date, off ? "off" : null);
              return api.settings();
            });
            setSaved(ok ? (off ? "Marked as a day off." : "No longer a day off.") : null);
            // Also after a refusal, so the page shows what is really marked.
            await reload();
            if (ok) await refreshReminders();
          }}
          onKit={async (body) => {
            const ok = await run(() => api.setKitNow(body));
            setSaved(ok ? (body.on ? "Your sessions are fitted to what you have. The coach knows too." : "Back to your usual kit.") : null);
            if (!ok) return;
            // Today's plan and what fits where have both changed.
            await Promise.all([reload(), loadLibrary(true)]);
          }}
        />
      )}
      {data && section === "training" && <TrainingCard key={`training-${JSON.stringify([data.training.days, data.training.order])}`} data={data} save={save} />}
      {data?.voice && section === "training" && (
        <StarterCard
          key={`starter-${JSON.stringify(data.training.order)}`}
          onChoose={async (plan, title) => {
            const ok = await run(() => api.chooseStarter(plan));
            setSaved(ok ? `Your plan is now ${title}. Today keeps the session it has.` : null);
            if (ok) await reload();
          }}
        />
      )}
      {section === "backup" && <BackupCard />}
      {data?.person && section === "person" && <PersonCard key={`person-${JSON.stringify(data.person)}`} data={data} save={save} />}
      {section === "server" && (
        <ServerCard
          settings={data}
          onNewKey={async () => {
            setSaved("This phone now uses the new key.");
            await Promise.all([loadSettings(), reload(), refreshReminders(), flush()]);
          }}
        />
      )}
    </ScrollView>
    {/* Down here it is seen from any part of a long form, and nothing in the form moves. */}
    {data && error && <Notice text={error} hint="What you see is the last saved version. Tap to reload." onPress={loadSettings} />}
    {saved && !error && (
      <Tap style={s.savedBar} onPress={() => setNote(null)} accessibilityLiveRegion="polite" accessibilityHint="Dismisses this message">
        <Text style={s.saved}>{saved}</Text>
      </Tap>
    )}
    </View>
  );
}

/** The front page of Settings: every section as a row that says what it is set to now. */
/** Without settings, because the server cannot be reached or refuses the key, the page that can put that right is still there. */
function SectionList({ data, open }: { data: Settings | null; open: (section: SettingsSection) => void }) {
  const shown = SECTIONS.filter((x) => data || x.id === "server");
  const groups = [...new Set(shown.map((x) => x.group))];
  return (
    <>
      {groups.map((group) => (
        <View key={group} style={s.group}>
          <Text style={s.groupTitle}>{group}</Text>
          <View style={s.groupCard}>
            {shown.filter((x) => x.group === group).map((x, n) => (
              <Tap key={x.id} style={[s.sectionRow, n > 0 && s.sectionRule]} onPress={() => open(x.id)} accessibilityRole="button">
                <Icon name={x.icon} size={22} color={c.accent} />
                <View style={s.flex}>
                  <Text style={s.sectionTitle}>{x.title}</Text>
                  <Text style={s.dim} numberOfLines={2}>
                    {data ? x.summary(data) : "Its address and this phone's key"}
                  </Text>
                </View>
                <Icon name="chevron-right" size={20} color={c.dim} />
              </Tap>
            ))}
          </View>
        </View>
      ))}
    </>
  );
}

type Save = (key: Parameters<typeof api.saveSetting>[0], body: unknown, note: string) => Promise<void>;
type CardProps = { data: Settings; save: Save };

function Card(props: { title: string; hint?: string; children: ReactNode; onSave?: () => unknown; saveLabel?: string }) {
  const saving = useAction();
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>{props.title}</Text>
      {props.hint && <Text style={s.dim}>{props.hint}</Text>}
      {props.children}
      {props.onSave && (
        // The label stays while it saves, so the button keeps its size.
        <Tap style={[s.button, saving.busy && s.buttonOff]} disabled={saving.busy} accessibilityState={{ busy: saving.busy }} onPress={() => saving.run(async () => void (await props.onSave!()))}>
          <Text style={s.buttonText}>{props.saveLabel ?? "Save"}</Text>
        </Tap>
      )}
    </View>
  );
}

function Num(props: { label: string; value: string; onChange: (v: string) => void; unit?: string; words?: boolean }) {
  return (
    <View style={s.field}>
      <Text style={s.dim}>{props.label}</Text>
      <TextInput
        style={s.input}
        value={props.value}
        onChangeText={props.onChange}
        placeholder={props.unit}
        placeholderTextColor={c.dim}
        keyboardType={props.words ? "default" : "decimal-pad"}
      />
    </View>
  );
}

function Targets({ data, save }: CardProps) {
  const shown = data.targets_pending ?? data.targets;
  const [v, setV] = useState({
    kcal: String(shown.kcal),
    protein_g: String(shown.protein_g),
    steps: String(shown.steps),
  });
  return (
    <Card
      title="Daily targets"
      hint="The coach adjusts these every Sunday. A change you make here starts tomorrow, because today is judged against today's targets."
      onSave={() => save("targets", { kcal: num(v.kcal), protein_g: num(v.protein_g), steps: num(v.steps) }, `Targets saved. They start on ${day(data.next_day)}.`)}
    >
      <View style={s.row}>
        <Num label="Calories" value={v.kcal} onChange={(kcal) => setV({ ...v, kcal })} unit="kcal" />
        <Num label="Protein" value={v.protein_g} onChange={(protein_g) => setV({ ...v, protein_g })} unit="g" />
        <Num label="Steps" value={v.steps} onChange={(steps) => setV({ ...v, steps })} />
      </View>
      {data.targets_pending ? (
        <Text style={s.dim}>
          Today: {data.targets.kcal.toLocaleString()} kcal, {data.targets.protein_g}g protein, {data.targets.steps.toLocaleString()} steps. The
          numbers above start on {day(data.targets_pending.effective_from)}.
        </Text>
      ) : (
        data.targets.reason && <Text style={s.dim}>Last change: {data.targets.reason}</Text>
      )}
    </Card>
  );
}

/** A number that may be left empty. */
const optional = (text: string) => (text.trim() ? num(text) : null);

function PersonCard({ data, save }: CardProps) {
  const p = data.person;
  const [v, setV] = useState({ ...p, units: p.units ?? "metric", height_cm: heightText(p.height_cm), birth_year: String(p.birth_year ?? "") });
  const set = (k: keyof typeof v) => (value: string) => setV({ ...v, [k]: value });
  /** The height in the box, or exactly as it was if nobody changed it: feet and inches are shown rounded. */
  const height = () => (v.height_cm === heightText(p.height_cm, v.units) ? p.height_cm : readHeight(v.height_cm, v.units));
  const words = (label: string, key: "name" | "time_zone" | "currency" | "partner" | "paid_to", placeholder: string, capitals: "words" | "none" | "characters" = "words") => (
    <View style={s.field}>
      <Text style={s.label}>{label}</Text>
      <TextInput style={s.input} value={v[key]} onChangeText={set(key)} placeholder={placeholder} placeholderTextColor={c.dim} autoCapitalize={capitals} autoCorrect={false} maxLength={60} accessibilityLabel={label} />
    </View>
  );
  return (
    <Card
      title="About you"
      hint="Kept on your own server. Your birth year and height make the calorie sums closer, and your height and sex the body-fat estimate."
      onSave={() =>
        v.height_cm.trim() && height() == null
          ? Alert.alert("Check the height", "Write it like 5'7\".")
          : save(
          "person",
          { ...v, height_cm: height(), birth_year: optional(v.birth_year), currency: v.currency.trim().toUpperCase(), time_zone: v.time_zone.trim() },
          "Saved.",
        )
      }
    >
      {words("Name", "name", "Your name")}
      <View style={s.row}>
        <Num label="Height" value={v.height_cm} onChange={set("height_cm")} unit={v.units === "imperial" ? "5'7\"" : "cm"} words={v.units === "imperial"} />
        <Num label="Year of birth" value={v.birth_year} onChange={set("birth_year")} />
      </View>
      <Text style={s.label}>Weights and lengths</Text>
      <View style={s.chips}>
        {([["metric", "Kilograms, centimetres"], ["imperial", "Pounds, inches"]] as const).map(([id, label]) => (
          <Tap
            key={id}
            style={[s.chip, v.units === id && s.chipOn]}
            onPress={() => {
              // The height in the box is said again in the new units; nothing else here has any.
              setV({ ...v, units: id, height_cm: heightText(height(), id) });
            }}
            accessibilityRole="radio"
            accessibilityState={{ checked: v.units === id }}
          >
            <Text style={[s.chipText, v.units === id && s.chipTextOn]}>{label}</Text>
          </Tap>
        ))}
      </View>
      <Text style={s.label}>Sex, for the formulas</Text>
      <View style={s.chips}>
        {([["female", "Female"], ["male", "Male"], [null, "Rather not say"]] as const).map(([id, label]) => (
          <Tap key={label} style={[s.chip, v.sex === id && s.chipOn]} onPress={() => setV({ ...v, sex: id })} accessibilityRole="radio" accessibilityState={{ checked: v.sex === id }}>
            <Text style={[s.chipText, v.sex === id && s.chipTextOn]}>{label}</Text>
          </Tap>
        ))}
      </View>
      {words("Time zone", "time_zone", "Europe/London", "none")}
      <Text style={s.dim}>Your days start and end at midnight here, wherever your phone is.</Text>
      {words("Currency", "currency", "USD", "characters")}
      {words("Partner", "partner", "Nobody")}
      <Text style={s.dim}>Someone who follows your progress. With a name here you can send them your day and your week. Their private page is made with npm run partner on your computer.</Text>
      {words("Fines are paid to", "paid_to", "A person, a charity, a jar")}
    </Card>
  );
}

function ServerCard({ settings, onNewKey }: { settings: Settings | null; onNewKey: () => Promise<void> }) {
  const leave = () => {
    const waiting = outbox.get().entries.length;
    const lost = waiting ? ` ${waiting} workout ${waiting === 1 ? "change has" : "changes have"} not reached your server yet and will be lost. To keep ${waiting === 1 ? "it" : "them"}, open the app with a connection first.` : "";
    Alert.alert("Connect to a different server?", `This phone forgets the address and the key, and asks for new ones. Nothing on your server changes. Progress photos stay on this phone.${lost}`, [
      { text: "Cancel", style: "cancel" },
      { text: waiting ? `Forget it and lose ${waiting}` : "Forget this server", style: "destructive", onPress: () => void leaveServer() },
    ]);
  };
  const [key, setKey] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  // Same server, so the changes still waiting on this phone are kept and sent with the new key.
  const [scanning, setScanning] = useState(false);
  // The address stays the one in use: a code may name the same server another way.
  const saveKey = (fresh = key!.trim()) =>
    run(async () => {
      const to = { url: connection()!.url, key: fresh };
      const problem = await tryConnection(to);
      if (problem) throw new Error(problem);
      connect(to);
      setKey(null);
      await onNewKey();
    });
  const updates = useUpdates();
  return (
    <>
    <Card title="Server" hint={connection()?.url}>
      {settings && <Text style={s.body}>{settings.coach === false ? "No AI key is set up, so there is no morning note and food is typed in by hand. Add one with npm run ai-key on your computer." : "The AI coach is on."}</Text>}
      {key == null ? (
        <Tap style={s.ghost} onPress={() => setKey("")}>
          <Text style={s.ghostText}>Enter a new key</Text>
        </Tap>
      ) : (
        <>
          <Tap style={s.ghost} onPress={() => setScanning(true)} disabled={busy}>
            <Text style={s.ghostText}>Scan the code</Text>
          </Tap>
          {scanning && (
            <Scanner
              onClose={() => setScanning(false)}
              onRead={(found) => {
                setScanning(false);
                setKey(found.key);
                void saveKey(found.key);
              }}
            />
          )}
          <TextInput
            style={s.input}
            value={key}
            onChangeText={(text) => setKey(readPaste(text)?.key ?? text)}
            placeholder="The new app key"
            placeholderTextColor={c.dim}
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel="New app key"
          />
          <Tap style={[s.button, (busy || key.trim().length < 8) && s.buttonOff]} onPress={() => saveKey()} disabled={busy || key.trim().length < 8}>
            <Text style={s.buttonText}>{busy ? "Checking the key" : "Use this key"}</Text>
          </Tap>
          <Tap style={s.ghost} onPress={() => setKey(null)} disabled={busy}>
            <Text style={s.ghostText}>Keep the old key</Text>
          </Tap>
          {error && <Text style={s.errorText}>{error}</Text>}
        </>
      )}
      <Tap style={s.ghost} onPress={leave}>
        <Text style={s.ghostText}>Connect to a different server</Text>
      </Tap>
    </Card>
    <Card title="This app" hint={`Version ${VERSION}`}>
      {updates.available ? (
        <>
          <Text style={s.body}>Version {updates.available.replace(/^v/, "")} is out. Update your server first with npm run update, then the app.</Text>
          <Tap style={s.button} onPress={() => Linking.openURL(RELEASES)}>
            <Text style={s.buttonText}>See what is new</Text>
          </Tap>
        </>
      ) : (
        <Text style={s.dim}>{updates.on ? "You will see a line here when a newer version is out. The app asks GitHub once a day and sends nothing about you." : "The app does not look for new versions."}</Text>
      )}
      <Tap style={s.ghost} onPress={() => updates.setOn(!updates.on)}>
        <Text style={s.ghostText}>{updates.on ? "Stop looking for updates" : "Look for updates"}</Text>
      </Tap>
    </Card>
    </>
  );
}

/** A weight as typed, or as it was if nobody changed it: pounds are shown rounded. */
const kept = (text: string, was: number | null): number | null => (text === weightText(was) ? was : readWeight(text));

function GoalCard({ data, save }: CardProps) {
  const [v, setV] = useState({
    weight_kg: weightText(data.goal.weight_kg),
    body_fat_pct: String(data.goal.body_fat_pct ?? ""),
    weekly_loss_kg: weightText(data.goal.weekly_loss_kg),
    date: data.goal.date ?? "",
  });
  return (
    <Card
      title="Goal"
      hint="Body fat and the date can be left empty."
      onSave={() =>
        save(
          "goal",
          { weight_kg: kept(v.weight_kg, data.goal.weight_kg), body_fat_pct: optional(v.body_fat_pct), weekly_loss_kg: kept(v.weekly_loss_kg, data.goal.weekly_loss_kg) ?? 0, date: v.date.trim() || null },
          "Goal saved. The coach uses it from the next brief.",
        )
      }
    >
      <View style={s.row}>
        <Num label="Weight" value={v.weight_kg} onChange={(weight_kg) => setV({ ...v, weight_kg })} unit={weightUnit()} />
        <Num label="Body fat" value={v.body_fat_pct} onChange={(body_fat_pct) => setV({ ...v, body_fat_pct })} unit="%" />
        <Num label="Loss a week" value={v.weekly_loss_kg} onChange={(weekly_loss_kg) => setV({ ...v, weekly_loss_kg })} unit={weightUnit()} />
      </View>
      <View style={s.field}>
        <Text style={s.dim}>By (year-month-day), if you have a date in mind</Text>
        <TextInput style={s.input} value={v.date} onChangeText={(date) => setV({ ...v, date })} placeholder="2027-04-30" placeholderTextColor={c.dim} />
      </View>
    </Card>
  );
}

const hhmm = (t: { hour: number; minute: number }) => `${pad(t.hour)}:${pad(t.minute)}`;

/** One switch for a stretch of short nights: up later, train after work, and everything after training moves with it. */
function EveningCard({ data, onChange }: { data: Settings; onChange: (on: boolean) => Promise<void> }) {
  const { busy, run } = useAction();
  const on = data.evening_since != null;
  const t = data.evening_times;
  return (
    <Card
      title="Evening training"
      hint={
        on
          ? `On since ${day(data.evening_since!)}. You wake at ${hhmm(data.reminders.wake)} and train at ${hhmm(data.reminders.session)}. Switching it off puts your morning times back.`
          : `For when you are sleeping under seven hours. The wake-up moves to ${hhmm(t.wake)}, a reminder to train comes at ${hhmm(t.session)}, and your protein and supplements after training move to ${hhmm(t.after)}. The coach plans around it.`
      }
    >
      <Tap style={on ? s.ghost : s.button} disabled={busy} onPress={() => run(() => onChange(!on))}>
        <Text style={on ? s.ghostText : s.buttonText}>{busy ? "Moving your reminders" : on ? "Go back to mornings" : "Train in the evening"}</Text>
      </Tap>
      <Text style={s.dim}>An alarm you set in the Clock app does not move with it. Change that one there too.</Text>
    </Card>
  );
}

/** "no equipment" or "dumbbells and a band", for a sentence. */
const kitWords = (has: Equipment[]) => {
  const list = has.map((x) => EQUIPMENT_NAME[x].toLowerCase());
  return list.length === 0 ? "no equipment" : list.length === 1 ? list[0] : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
};

/** "Sun 3 Jan" */
const shortDate = (key: string) => fromKey(key).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
const monthName = (key: string) => fromKey(key).toLocaleDateString(undefined, { month: "long" });

type KitBody = { on: true; has: Equipment[]; until: string | null } | { on: false };

/**
 * Everything about being away, in one place: which days are days off, and what
 * the person has to train with on the others. Opened from the Away row on Home.
 */
function AwayPage({ data, onMark, onKit }: { data: Settings; onMark: (date: string, off: boolean) => Promise<void>; onKit: (body: KitBody) => Promise<void> }) {
  return (
    <>
      <DaysOffCard today={data.today} onMark={onMark} />
      <KitNowCard key={`kit-${JSON.stringify(data.kit_now)}`} data={data} onChange={onKit} />
    </>
  );
}

/** How many days the card shows before "Show more": yesterday, today and the fortnight ahead. */
const AWAY_DAYS = 16;

function DaysOffCard({ today, onMark }: { today: string; onMark: (date: string, off: boolean) => Promise<void> }) {
  const { day } = useDay();
  const { busy, run } = useAction();
  const [all, setAll] = useState(false);
  const away = day?.away;
  if (!away) return null;
  const days: string[] = [];
  for (let d = away.from; d <= away.until && (all || days.length < AWAY_DAYS); d = shift(d, 1)) days.push(d);
  const months = [...new Set(days.map((d) => d.slice(0, 7)))];
  const used = (month: string) => away.days_off.filter((d) => d.startsWith(month)).length;
  return (
    <Card
      title="Days off"
      hint="For a day you cannot do any of it, like a long drive. A day off expects nothing: no weigh-in, no food log, no training. It is not a miss, your streak waits where it was, and the phone stays quiet that day. Tap a day to mark it, and again to undo it."
    >
      <View style={s.chips}>
        {days.map((d) => {
          const off = away.days_off.includes(d);
          const kept = !off && away.kept.includes(d);
          const full = !off && used(d.slice(0, 7)) >= away.max_days_off_per_month;
          return (
            <Tap
              key={d}
              style={[s.chip, s.dayChip, off && s.chipOn, (kept || full) && s.chipOff]}
              disabled={busy || kept || full}
              onPress={() => run(() => onMark(d, !off))}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: off, disabled: kept || full }}
              accessibilityLabel={`${shortDate(d)}${off ? ", day off" : kept ? ", already kept" : ""}`}
            >
              <Text style={[s.chipSmall, off && s.chipTextOn]}>{d === today ? "Today" : d === shift(today, -1) ? "Yesterday" : fromKey(d).toLocaleDateString(undefined, { weekday: "short" })}</Text>
              <Text style={[s.chipText, off && s.chipTextOn]}>{kept ? "Kept" : fromKey(d).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</Text>
            </Tap>
          );
        })}
      </View>
      {!all && (
        <Tap style={s.ghost} onPress={() => setAll(true)}>
          <Text style={s.ghostText}>Show the next 30 days</Text>
        </Tap>
      )}
      <Text style={s.dim}>
        {months.map((m) => `${monthName(`${m}-01`)}: ${used(m)} of ${away.max_days_off_per_month} used`).join(". ")}. The number allowed each month is in Settings, Rules.
      </Text>
    </Card>
  );
}

/**
 * What the person has to train with while away, when that is not their usual kit. While it is on, each
 * session swaps what the person cannot do for something the person can, and the coach is told. The last day
 * moves with the two buttons either side of it, so a longer trip is one tap and Save.
 */
function KitNowCard({ data, onChange }: { data: Settings; onChange: (body: KitBody) => Promise<void> }) {
  const { busy, run } = useAction();
  const now = data.kit_now;
  const [has, setHas] = useState<Equipment[]>(now?.has ?? []);
  // A week by default, counting today.
  const [until, setUntil] = useState<string | null>(now ? now.until : shift(data.today, 6));
  const toggle = (x: Equipment) => setHas(has.includes(x) ? has.filter((y) => y !== x) : [...has, x]);
  const changed = !now || JSON.stringify([...has].sort()) !== JSON.stringify([...now.has].sort()) || until !== now.until;
  const lastDay = until ?? shift(data.today, 6);
  return (
    <Card
      title="What you have with you"
      hint={
        now
          ? `On${now.until ? ` until ${day(now.until)}` : ", until you switch it off"}: your sessions are fitted to ${kitWords(now.has)}, and the coach knows.${now.until ? " It ends by itself after that day." : ""}`
          : "For days away when you can still train. Tick what you have with you, or nothing for bodyweight only. Each session then swaps what you cannot do for something you can, with the same number of sets, and the coach is told."
      }
    >
      <Text style={s.label}>I have</Text>
      <View style={s.chips}>
        {EQUIPMENT_LIST.filter((x) => x !== "other").map((x) => (
          <Tap key={x} style={[s.chip, has.includes(x) && s.chipOn]} onPress={() => toggle(x)} accessibilityRole="checkbox" accessibilityState={{ checked: has.includes(x) }}>
            <Text style={[s.chipText, has.includes(x) && s.chipTextOn]}>{EQUIPMENT_NAME[x]}</Text>
          </Tap>
        ))}
      </View>
      <Text style={s.dim}>{has.length ? `You have ${kitWords(has)}.` : "Nothing ticked: bodyweight only."}</Text>
      <Text style={s.label}>Last day away</Text>
      <View style={s.stepper}>
        <IconButton name="minus" label="A day earlier" disabled={until == null || until <= data.today} onPress={() => setUntil(shift(lastDay, -1))} />
        <Text style={[s.stepperText, until == null && s.stepperOff]}>{until == null ? "No end date" : shortDate(until)}</Text>
        <IconButton name="plus" label="A day later" disabled={until == null || until >= shift(data.today, 90)} onPress={() => setUntil(shift(lastDay, 1))} />
      </View>
      <Tap style={[s.chip, s.chipWide, until == null && s.chipOn]} onPress={() => setUntil(until == null ? shift(data.today, 6) : null)} accessibilityRole="checkbox" accessibilityState={{ checked: until == null }}>
        <Text style={[s.chipText, until == null && s.chipTextOn]}>No end date: until I switch it off</Text>
      </Tap>
      <Tap style={[s.button, !changed && s.buttonOff]} disabled={busy || !changed} onPress={() => run(() => onChange({ on: true, has, until }))}>
        <Text style={s.buttonText}>{busy ? "Fitting your sessions" : now ? (changed ? "Save changes" : "Saved") : until ? `Start, until ${shortDate(until)}` : "Start"}</Text>
      </Tap>
      {now && (
        <Tap style={s.ghost} disabled={busy} onPress={() => run(() => onChange({ on: false }))}>
          <Text style={s.ghostText}>I am back: use my usual kit</Text>
        </Tap>
      )}
      <Text style={s.dim}>A workout you have already started today stays as it is.</Text>
    </Card>
  );
}

function RemindersCard({ data, save }: CardProps) {
  const [v, setV] = useState(() =>
    Object.fromEntries(
      (Object.keys(data.reminders) as ReminderId[]).map((id) => [
        id,
        { enabled: data.reminders[id].enabled, time: `${pad(data.reminders[id].hour)}:${pad(data.reminders[id].minute)}` },
      ]),
    ) as Record<ReminderId, { enabled: boolean; time: string }>,
  );
  const ids = Object.keys(REMINDER_LABEL) as ReminderId[];
  const submit = () => {
    const out: Record<string, { enabled: boolean; hour: number; minute: number }> = {};
    for (const id of ids) {
      const match = v[id].time.trim().match(/^(\d{1,2})[:.](\d{2})$/);
      out[id] = { enabled: v[id].enabled, hour: match ? Number(match[1]) : NaN, minute: match ? Number(match[2]) : NaN };
    }
    save("reminders", out, "Reminders saved and rescheduled.");
  };
  return (
    <Card
      title="Reminders"
      hint="24-hour times. Each reminder comes once at its time. Whatever is still open is then gathered into one nudge every two hours until it is done, stopping at 23:00. The wake-up rings as an alarm for its first four hours."
      onSave={submit}
    >
      <View style={s.pending}>
        <Text style={s.label}>Make the wake-up a real alarm</Text>
        <Text style={s.dim}>
          For its first four hours the wake-up reminder plays on your alarm volume, so it sounds on silent and vibrate. Only a Clock alarm is
          certain to ring through Do Not Disturb and keep ringing until you turn it off, so set one as well.
        </Text>
        <Tap
          style={s.ghost}
          onPress={async () => {
            const match = v.wake.time.trim().match(/^(\d{1,2})[:.](\d{2})$/);
            const ok = match && (await setPhoneAlarm(Number(match[1]), Number(match[2])));
            if (!ok) Alert.alert("Could not open the Clock app", `Set an alarm for ${v.wake.time} in your Clock app by hand.`);
          }}
        >
          <Text style={s.ghostText}>Set a Clock alarm for {v.wake.time}</Text>
        </Tap>
        <Tap style={s.ghost} onPress={openAppSettings}>
          <Text style={s.ghostText}>Allow it through Do Not Disturb</Text>
        </Tap>
        <Text style={s.dim}>
          In the settings that open: Notifications, then Wake-up alarm, then turn on Override Do Not Disturb.
        </Text>
      </View>
      {ids.map((id) => (
        <View key={id} style={s.reminder}>
          <Switch
            value={v[id].enabled}
            onValueChange={(enabled) => setV({ ...v, [id]: { ...v[id], enabled } })}
            trackColor={{ true: c.accent, false: c.line }}
            thumbColor={c.text}
          />
          <Text style={[s.body, s.flex, !v[id].enabled && s.off]}>{REMINDER_LABEL[id]}</Text>
          <TextInput
            style={[s.input, s.time]}
            value={v[id].time}
            onChangeText={(time) => setV({ ...v, [id]: { ...v[id], time } })}
            keyboardType="numbers-and-punctuation"
            editable={v[id].enabled}
          />
        </View>
      ))}
    </Card>
  );
}

function ProfileCard({ data, save }: CardProps) {
  const [v, setV] = useState(data.profile);
  const fields: { key: keyof typeof v; label: string; hint: string }[] = [
    { key: "notes", label: "Right now", hint: "Anything temporary: a sore knee, travel on Thursday, a heavy work week. Clear it when it passes." },
    { key: "equipment", label: "Equipment", hint: "What you can train with, and where." },
    { key: "diet", label: "Food", hint: "What you eat and where your protein comes from." },
    { key: "schedule", label: "Your day", hint: "Wake time, training slot, work hours, lights-out target, eating window." },
    { key: "about", label: "About you", hint: "Age, height, training background." },
  ];
  return (
    <Card
      title="What the coach knows"
      hint="The coach reads this before every brief, food estimate and review."
      onSave={() => save("profile", v, "Saved. The coach uses it from the next thing it writes.")}
    >
      {fields.map((f) => (
        <View key={f.key} style={s.field}>
          <Text style={s.label}>{f.label}</Text>
          <Text style={s.dim}>{f.hint}</Text>
          <TextInput
            style={[s.input, s.multiline]}
            value={v[f.key]}
            onChangeText={(text) => setV({ ...v, [f.key]: text })}
            multiline
            maxLength={600}
          />
        </View>
      ))}
    </Card>
  );
}

/** How the coach talks, in the person's own words. */
function VoiceCard({ data, save }: CardProps) {
  const voice = data.voice!;
  const [v, setV] = useState(voiceShown(voice));
  return (
    <Card
      title="How the coach talks"
      hint="Write it as you would say it to a person: gentler, funnier, shorter, in another language. It changes how the note and the review sound, never the rules or the limits."
      onSave={() => save("voice", { text: voiceToSave(v, voice.usual) }, voiceToSave(v, voice.usual) ? "Saved. You will hear it in the next thing the coach writes." : "The coach is back to its usual voice.")}
    >
      <TextInput style={[s.input, s.multiline]} value={v} onChangeText={setV} multiline maxLength={voice.max} accessibilityLabel="How the coach talks" />
      {v.trim() !== voice.usual.trim() && (
        <Tap style={s.ghost} onPress={() => setV(voice.usual)}>
          <Text style={s.ghostText}>Put the usual voice back</Text>
        </Tap>
      )}
    </Card>
  );
}

/** Everything the coach is told, to read. */
function ToldCard() {
  const [open, setOpen] = useState(false);
  return (
    <Card title="Everything the coach is told" hint="Word for word, apart from the numbers of the day. Only its voice and what you write about yourself can be changed.">
      {open ? (
        <ToldList />
      ) : (
        <Tap style={s.ghost} onPress={() => setOpen(true)}>
          <Text style={s.ghostText}>Show it</Text>
        </Tap>
      )}
    </Card>
  );
}

function ChecklistCard({ data, save }: CardProps) {
  type Row = { key: string; label: string; quantity: string; protein_g: string; kcal: string };
  const toRow = (i: ChecklistDef): Row => ({ key: i.key, label: i.label, quantity: i.quantity, protein_g: String(i.protein_g), kcal: String(i.kcal) });
  const [rows, setRows] = useState<Row[]>((data.checklist_pending?.checklist ?? data.checklist).map(toRow));
  const update = (n: number, patch: Partial<Row>) => setRows(rows.map((r, i) => (i === n ? { ...r, ...patch } : r)));
  return (
    <Card
      title="Protein checklist"
      hint={
        data.checklist_pending
          ? `The one-tap items on the Eat tab. This edited list starts on ${day(data.checklist_pending.from)}; today keeps the list it had.`
          : "The one-tap items on the Eat tab. A change starts tomorrow, because ticks count towards closing today."
      }
      onSave={() =>
        save(
          "checklist",
          rows.map((r) => ({ key: r.key, label: r.label, quantity: r.quantity, protein_g: num(r.protein_g), kcal: num(r.kcal) })),
          `Checklist saved. It starts on ${day(data.next_day)}.`,
        )
      }
    >
      {rows.map((r, n) => (
        <View key={n} style={s.item}>
          <View style={s.row}>
            <TextInput style={[s.input, s.flex]} value={r.label} onChangeText={(label) => update(n, { label })} placeholder="Name" placeholderTextColor={c.dim} />
            <Tap hitSlop={8} onPress={() => setRows(rows.filter((_, i) => i !== n))} accessibilityLabel={`Remove ${r.label}`}>
              <Text style={s.remove}>×</Text>
            </Tap>
          </View>
          <View style={s.row}>
            <View style={s.flex2}>
              <TextInput style={s.input} value={r.quantity} onChangeText={(quantity) => update(n, { quantity })} placeholder="Amount" placeholderTextColor={c.dim} />
            </View>
            <Num label="" value={r.protein_g} onChange={(protein_g) => update(n, { protein_g })} unit="g protein" />
            <Num label="" value={r.kcal} onChange={(kcal) => update(n, { kcal })} unit="kcal" />
          </View>
        </View>
      ))}
      {rows.length < 10 && (
        <Tap style={s.ghost} onPress={() => setRows([...rows, { key: "", label: "", quantity: "", protein_g: "", kcal: "" }])}>
          <Text style={s.ghostText}>Add an item</Text>
        </Tap>
      )}
    </Card>
  );
}

function HabitsCard({ data, save }: CardProps) {
  const [rows, setRows] = useState(data.habits);
  const update = (n: number, patch: Partial<(typeof rows)[number]>) => setRows(rows.map((r, i) => (i === n ? { ...r, ...patch } : r)));
  return (
    <Card
      title="Daily habits"
      hint="The one-tap list on Home: anything small you want to tick each day, such as stretching. Supplements have their own section. The coach sees how many you ticked; they do not decide whether a day counts."
      onSave={() => save("habits", rows, "Habits saved.")}
    >
      {rows.map((r, n) => (
        <View key={n} style={s.item}>
          <View style={s.row}>
            <TextInput style={[s.input, s.flex]} value={r.label} onChangeText={(label) => update(n, { label })} placeholder="Name" placeholderTextColor={c.dim} />
            <Tap hitSlop={8} onPress={() => setRows(rows.filter((_, i) => i !== n))} accessibilityLabel={`Remove ${r.label}`}>
              <Text style={s.remove}>×</Text>
            </Tap>
          </View>
          <TextInput style={s.input} value={r.detail} onChangeText={(detail) => update(n, { detail })} placeholder="Detail, for example what to take" placeholderTextColor={c.dim} />
        </View>
      ))}
      {rows.length < 12 && (
        <Tap style={s.ghost} onPress={() => setRows([...rows, { key: "", label: "", detail: "" }])}>
          <Text style={s.ghostText}>Add a habit</Text>
        </Tap>
      )}
    </Card>
  );
}

function BackupCard() {
  const { busy, error, run: runAction } = useAction();
  const run = () =>
    runAction(async () => {
      const data = await api.exportAll();
      const file = new File(Paths.cache, `fit-export-${todayKey()}.json`);
      if (file.exists) file.delete();
      file.create();
      await file.write(JSON.stringify(data));
      await Sharing.shareAsync(file.uri, { mimeType: "application/json", dialogTitle: "Save your backup" });
    });
  return (
    <Card
      title="Backup"
      hint="Everything on record as one file: days, food, sessions, measurements, reviews, settings and your imported workout history. Save it to Drive or email it to yourself. Progress photos are not included; copy those out from the Progress tab."
    >
      <Tap style={s.ghost} onPress={run} disabled={busy}>
        <Text style={s.ghostText}>{busy ? "Preparing the file" : "Export my data"}</Text>
      </Tap>
      {error && <Text style={s.errorText}>The export did not finish. Check your connection and try again.</Text>}
      <WeeklyCopies />
    </Card>
  );
}

/** A weekly copy older than this means the last one was missed. */
const COPY_LATE_DAYS = 8;

/** Whether the copy made every Monday is still happening. */
function WeeklyCopies() {
  const { state, data, reload } = useLoad(api.backups);
  const age = data?.last ? (Date.now() - Date.parse(data.last.saved_at)) / 86_400_000 : null;
  const late = age != null && age > COPY_LATE_DAYS;
  return (
    <View style={s.pending}>
      <Text style={s.label}>Weekly copy</Text>
      <LoadNotice state={state} onRetry={reload} />
      {data && !data.on && <Text style={s.dim}>Weekly copies are not switched on, so export one yourself now and then.</Text>}
      {data?.on && !data.last && <Text style={s.dim}>A copy of the same file is kept in your Cloudflare account every Monday. The first is made next Monday.</Text>}
      {data?.last && (
        <Text style={late ? s.errorText : s.dim}>
          {late ? "The last weekly copy was missed. " : "A copy of the same file is kept in your Cloudflare account every Monday. "}
          Last one: {shortDay(toKey(new Date(data.last.saved_at)))}, {Math.max(1, Math.round(data.last.size / 1024)).toLocaleString()} KB. {data.count} kept.
          {late ? " Export one yourself to be safe." : ""}
        </Text>
      )}
    </View>
  );
}

function RulesCard({ data, save, onCancel }: CardProps & { onCancel: () => void }) {
  const shown = data.rules_pending?.rules ?? data.rules;
  const toForm = (r: Rules) => ({
    protein: String(r.protein_floor_g ?? Math.ceil(data.targets.protein_g * r.protein_share)),
    sets: String(Math.round(r.set_share * 100)),
    ticks: String(r.floor_ticks),
    floors: String(r.max_floors_per_week),
    stake: String(r.stake_second_miss_inr),
    cap: String(r.stake_weekly_cap_inr),
    steps: String(r.auto_light_steps),
    off: String(r.max_days_off_per_month ?? 4),
  });
  const [v, setV] = useState(toForm(shown));
  const set = (k: keyof typeof v) => (value: string) => setV({ ...v, [k]: value });
  return (
    <Card
      title="Rules"
      hint={`These are the accountability, so a change never applies straight away. Anything saved now starts on ${day(data.rules_change_from)}.`}
      saveLabel={`Save, starting ${fromKey(data.rules_change_from).toLocaleDateString(undefined, { day: "numeric", month: "short" })}`}
      onSave={() =>
        !(num(v.protein) >= 40 && num(v.protein) <= 200)
          ? Alert.alert("Check the protein", "Protein to close a day needs to be a number of grams from 40 to 200, such as 80.")
          : save(
          "rules",
          {
            protein_share: shown.protein_share,
            protein_floor_g: num(v.protein),
            set_share: num(v.sets) / 100,
            floor_ticks: num(v.ticks),
            max_floors_per_week: num(v.floors),
            stake_second_miss_inr: num(v.stake),
            stake_weekly_cap_inr: num(v.cap),
            auto_light_steps: num(v.steps),
            max_days_off_per_month: num(v.off),
          },
          `Rule change saved. It starts on ${day(data.rules_change_from)}.`,
        )
      }
    >
      {data.rules_pending && (
        <View style={s.pending}>
          <Text style={s.body}>A change is waiting and starts on {day(data.rules_pending.from)}. The numbers below are the new ones.</Text>
          <Tap style={s.ghost} onPress={onCancel}>
            <Text style={s.ghostText}>Cancel the change</Text>
          </Tap>
        </View>
      )}
      <Text style={s.label}>To close a day</Text>
      <View style={s.row}>
        <Num label="Protein, full or light" value={v.protein} onChange={set("protein")} unit="g" />
        <Num label="Sets, full day" value={v.sets} onChange={set("sets")} unit="%" />
      </View>
      <View style={s.row}>
        <Num label="Checklist ticks for a floor" value={v.ticks} onChange={set("ticks")} />
        <Num label="Floors allowed a week" value={v.floors} onChange={set("floors")} />
      </View>
      <Num label="Steps for a light day to close itself" value={v.steps} onChange={set("steps")} />
      <Text style={s.dim}>
        A day left open closes itself as light only if something shows you moved: a ticked set, a watch session, or this many steps. Closing it yourself never needs that.
      </Text>
      <Text style={s.label}>Days off</Text>
      <Num label="Days off allowed a month" value={v.off} onChange={set("off")} />
      <Text style={s.dim}>
        For a day spent travelling or away. A day off needs nothing, is neither kept nor missed, and costs nothing: your streak and the stake ladder wait where they were. Mark it on the day or the day after, under Close the day. 0 switches days off away.
      </Text>
      <Text style={s.label}>Stake</Text>
      <View style={s.row}>
        <Num label="Second miss in a row" value={v.stake} onChange={set("stake")} unit={data.person?.currency} />
        <Num label="Most in one week" value={v.cap} onChange={set("cap")} unit={data.person?.currency} />
      </View>
      <Text style={s.dim}>Optional, and not for everyone: 0 switches fines off. The first miss is always free, and each further miss in a row costs double the one before. The app only keeps count; it never moves money.</Text>
    </Card>
  );
}

function ProgramCard({ data, save, onRestart }: CardProps & { onRestart: (start: string) => Promise<void> }) {
  const [start, setStart] = useState(data.program.start);
  if (data.program_started) {
    const tomorrow = shift(data.today, 1);
    const restart = () =>
      Alert.alert(
        "Restart counting from tomorrow?",
        `Every day before ${day(tomorrow)} becomes practice: its misses, and what they cost, stop counting. Your weigh-ins, food and workouts are kept.`,
        [
          { text: "Keep counting", style: "cancel" },
          { text: "Restart", style: "destructive", onPress: () => onRestart(tomorrow) },
        ],
      );
    return (
      <Card title="Program">
        <Text style={s.body}>Started on {day(data.program.start)}{data.program.start.slice(0, 4) === data.today.slice(0, 4) ? "" : `, ${data.program.start.slice(0, 4)}`}. Every day since then counts, so the start date can no longer be moved.</Text>
        {!data.maintenance && (
          <Tap style={s.ghost} onPress={restart}>
            <Text style={s.ghostText}>Restart counting from tomorrow</Text>
          </Tap>
        )}
      </Card>
    );
  }
  return (
    <Card
      title="Program start"
      hint="Days before this are practice and never count. From this date, every day you do not close is a miss. It cannot be moved once it arrives."
      onSave={() => save("program", { start: start.trim() }, "Start date saved.")}
    >
      <View style={s.field}>
        <Text style={s.dim}>Start date (year-month-day)</Text>
        <TextInput style={s.input} value={start} onChangeText={setStart} placeholder="2027-01-04" placeholderTextColor={c.dim} />
      </View>
    </Card>
  );
}

/**
 * The training plan: which weekdays sessions fall on, and every session in its order. Sessions
 * are read here; the days can be changed. The plan itself lives in the backend (plan.ts).
 */
function TrainingCard({ data, save }: CardProps) {
  const t = data.training;
  const [days, setDays] = useState<number[]>(t.days);
  const toggle = (n: number) => setDays(days.includes(n) ? days.filter((d) => d !== n) : [...days, n].sort());
  const byKey = new Map(t.sessions.map((x) => [x.key, x]));
  const listed = [
    // A session done several times in a block is shown once.
    ...[...new Set(t.order)].map((key) => {
      const at = t.order.flatMap((k, i) => (k === key ? [i + 1] : []));
      const week = byKey.get(key)?.week;
      return { key, heading: `${week ? `Week ${week}, ` : ""}session ${at.join(", ")} of ${t.order.length}` };
    }),
    ...t.optional.map((key) => ({ key, heading: "Optional, any day" })),
    { key: "rest", heading: "Every other day" },
  ];
  return (
    <>
      <Card
        title="Training days"
        hint={t.order.length ? `Sessions are laid onto these days in order. One time through all ${t.order.length} is a block; each block steps up. A skipped session moves to the next one of these days.` : "Nothing is planned yet, so every day is a walk. Put your routines in an order below, then pick your days."}
        onSave={() => (days.length ? save("training", { ...t, days }, "Training days saved.") : Alert.alert("Pick at least one day."))}
      >
        <View style={s.chips}>
          {[1, 2, 3, 4, 5, 6, 0].map((n) => (
            <Tap key={n} style={[s.chip, days.includes(n) && s.chipOn]} onPress={() => toggle(n)} accessibilityRole="checkbox" accessibilityState={{ checked: days.includes(n) }}>
              <Text style={[s.chipText, days.includes(n) && s.chipTextOn]}>{WEEKDAYS[n].slice(0, 3)}</Text>
            </Tap>
          ))}
        </View>
      </Card>
      <OrderCard data={data} save={save} days={days} />
      {listed.map(({ key, heading }) => {
        const session = byKey.get(key);
        if (!session) return null;
        return (
          <Card key={key} title={session.title} hint={`${heading}. About ${session.minutes} minutes.`}>
            {session.exercises.map((e, i) => (
              <Text key={i} style={s.body}>
                {e.name}: {e.sets > 1 ? `${e.sets} x ` : ""}
                {e.target}
                {e.note ? <Text style={s.dim}>{`. ${e.note}`}</Text> : null}
                {e.ramp?.sets ? <Text style={s.dim}>{`. Sets by block: ${e.ramp.sets.join(", ")}`}</Text> : null}
                {e.ramp?.target ? <Text style={s.dim}>{`. By block: ${e.ramp.target.join("; ")}`}</Text> : null}
              </Text>
            ))}
          </Card>
        );
      })}
    </>
  );
}

/** Which routines the plan goes through, and in what order. */
function OrderCard({ data, save, days }: CardProps & { days: number[] }) {
  const t = data.training;
  const [order, setOrder] = useState(t.order);
  const [adding, setAdding] = useState(false);
  const title = (key: string) => t.sessions.find((x) => x.key === key)?.title ?? key;
  const routines = t.sessions.filter((x) => x.key !== "rest");
  const move = (from: number, to: number) => {
    const next = [...order];
    next.splice(to, 0, ...next.splice(from, 1));
    setOrder(next);
  };
  const changed = JSON.stringify(order) !== JSON.stringify(t.order);
  const submit = () => {
    if (order.length && !days.length) return Alert.alert("Pick at least one training day.");
    // One that can be done on any day is not also in the order.
    return save("training", { ...t, days, order, optional: t.optional.filter((k) => !order.includes(k)) }, order.length ? "Order saved. The plan goes on from here." : "Nothing is planned now. Every day is a walk.");
  };
  return (
    <Card title="The order" hint="The plan goes through these one training day at a time, then starts again. A routine can be in it more than once." onSave={changed ? submit : undefined} saveLabel="Save the order">
      {!order.length && <Text style={s.body}>{routines.length ? "Nothing yet. Add a routine to begin." : "You have no routines yet. Build one, or copy yours from Hevy, under Train, Routines."}</Text>}
      {order.map((key, n) => (
        <View key={`${n}-${key}`} style={s.row}>
          <Text style={[s.body, s.flex]}>{`${n + 1}. ${title(key)}`}</Text>
          <IconButton name="arrow-up" label={`Move ${title(key)} up`} disabled={n === 0} onPress={() => move(n, n - 1)} />
          <IconButton name="arrow-down" label={`Move ${title(key)} down`} disabled={n === order.length - 1} onPress={() => move(n, n + 1)} />
          <IconButton name="close" label={`Take ${title(key)} out`} onPress={() => setOrder(order.filter((_, i) => i !== n))} />
        </View>
      ))}
      {routines.length > 0 && (
        <Tap style={s.ghost} onPress={() => setAdding(!adding)} accessibilityState={{ expanded: adding }}>
          <Text style={s.ghostText}>{adding ? "Done adding" : "Add a routine"}</Text>
        </Tap>
      )}
      {adding && (
        <View style={s.chips}>
          {routines.map((x) => (
            <Tap key={x.key} style={s.chip} onPress={() => setOrder([...order, x.key])} accessibilityLabel={`Add ${x.title} to the end`}>
              <Text style={s.chipText}>{x.title}</Text>
            </Tap>
          ))}
        </View>
      )}
    </Card>
  );
}

/** The plans to start from, each to read in full before switching to it. */
function StarterCard({ onChoose }: { onChoose: (plan: StarterId, title: string) => Promise<void> }) {
  const { state, data, reload } = useLoad(api.starters);
  const [open, setOpen] = useState<StarterId | null>(null);
  const choosing = useAction();
  const ask = (id: StarterId, title: string) =>
    Alert.alert(`Switch to ${title}?`, "It begins with your next training day. Every routine you have stays, and if you come back to a plan it carries on where you left it.", [
      { text: "Cancel", style: "cancel" },
      { text: "Switch", onPress: () => void choosing.run(() => onChoose(id, title)) },
    ]);
  return (
    <Card title="Other plans" hint="Read one through, and switch if it suits you better.">
      {!data && <LoadNotice state={state} onRetry={reload} compact />}
      {data?.starters.map((plan) => {
        const about = STARTER_LIST.find((x) => x.id === plan.id);
        if (!about) return null;
        const shown = open === plan.id;
        return (
          <View key={plan.id} style={s.item}>
            <Tap onPress={() => setOpen(shown ? null : plan.id)} accessibilityState={{ expanded: shown }}>
              <Text style={s.sectionTitle}>{plan.current ? `${about.title} (your plan now)` : about.title}</Text>
              <Text style={s.dim}>{about.detail}</Text>
            </Tap>
            {shown &&
              [...new Set(plan.order)].map((key) => {
                const x = plan.sessions.find((y) => y.key === key);
                return (
                  x && (
                    <View key={key}>
                      <Text style={s.label}>{`${x.title}, about ${x.minutes} minutes`}</Text>
                      {x.exercises.map((e, i) => (
                        <Text key={i} style={s.dim}>{`${e.name}: ${e.ramp?.target ? e.ramp.target.join("; then ") : `${e.ramp?.sets ? [...new Set(e.ramp.sets)].join(", then ") : e.sets} x ${e.target}`}`}</Text>
                      ))}
                    </View>
                  )
                );
              })}
            {shown && !plan.current && (
              <Tap style={[s.ghost, choosing.busy && s.buttonOff]} disabled={choosing.busy} onPress={() => ask(plan.id, about.title)}>
                <Text style={s.ghostText}>Switch to this plan</Text>
              </Tap>
            )}
          </View>
        );
      })}
    </Card>
  );
}

/** Starts or ends the maintenance phase. Both ask first, because calories change with it. */
function MaintenanceCard({ data, onChange }: { data: Settings; onChange: (on: boolean) => Promise<void> }) {
  const m = data.maintenance;
  const estimate = data.maintenance_kcal_estimate;
  const ask = (on: boolean) =>
    Alert.alert(
      on ? "Start maintenance?" : "Go back to losing weight?",
      on
        ? `From tomorrow calories go to about ${estimate?.toLocaleString()} kcal, and the aim becomes holding your weight within ${weightWords(1)} either side of today's 7-day average. The day rules, streak and stake do not change.`
        : "From tomorrow calories return to what they were before maintenance began, and the coach goes back to judging your rate of loss.",
      [
        { text: "Cancel", style: "cancel" },
        { text: on ? "Start maintenance" : "Go back", onPress: () => onChange(on) },
      ],
    );
  if (m) {
    return (
      <Card title="Maintenance">
        <Text style={s.body}>
          Maintaining since {day(m.since)}. The aim is to keep your 7-day average between {bodyNumber(m.low_kg)} and {bodyWeight(m.high_kg)}. The coach
          adjusts calories on Sundays to keep it there.
        </Text>
        <Text style={s.dim}>Days still have to be closed, and misses still cost what they did.</Text>
        <Tap style={s.ghost} onPress={() => ask(false)}>
          <Text style={s.ghostText}>Go back to losing weight</Text>
        </Tap>
      </Card>
    );
  }
  return (
    <Card
      title="Maintenance"
      hint={
        data.goal_reached
          ? `Your 7-day average has reached ${weightWords(data.goal.weight_kg ?? 0)}. When your waist and photos agree, start holding here.`
          : `For when you reach ${weightWords(data.goal.weight_kg ?? 0)}. Calories rise to maintenance and the aim becomes holding your weight, with the same daily rules.`
      }
    >
      {estimate == null ? (
        <Text style={s.dim}>Weigh in first: maintenance holds the weight you are at.</Text>
      ) : (
        <Tap style={data.goal_reached ? s.button : s.ghost} onPress={() => ask(true)}>
          <Text style={data.goal_reached ? s.buttonText : s.ghostText}>Start maintenance</Text>
        </Tap>
      )}
    </Card>
  );
}

const s = StyleSheet.create({
  scroll: { padding: 16, paddingBottom: 48, gap: 12 },
  flex: { flex: 1 },
  flex2: { flex: 2 },
  header: { flexDirection: "row", alignItems: "center", paddingVertical: 8 },
  back: { color: c.text, fontSize: 34, paddingHorizontal: 12, lineHeight: 38, fontFamily: f.regular },
  backSpace: { width: 44 },
  h1: { color: c.text, fontSize: 44, lineHeight: 46, fontFamily: f.display, letterSpacing: 0.3, flex: 1 },
  loading: { marginTop: 48 },
  card: { backgroundColor: c.card, borderRadius: 22, padding: 18, gap: 10 },
  cardTitle: { color: c.dim, fontSize: 14, fontFamily: f.semi },
  dim: { color: c.dim, fontSize: 13, lineHeight: 18, fontFamily: f.regular },
  body: { color: c.text, fontSize: 15, lineHeight: 22, fontFamily: f.regular },
  label: { color: c.text, fontSize: 14, marginTop: 4, fontFamily: f.semi },
  off: { color: c.dim },
  row: { flexDirection: "row", gap: 10, alignItems: "flex-end" },
  field: { flex: 1, gap: 4 },
  input: {
    backgroundColor: c.bg,
    borderColor: c.line,
    borderWidth: 1,
    borderRadius: 12,
    color: c.text,
    fontSize: 16,
    paddingHorizontal: 12,
    minHeight: 48,
    fontFamily: f.regular,
  },
  multiline: { minHeight: 88, paddingVertical: 10, textAlignVertical: "top" },
  time: { width: 76, textAlign: "center" },
  reminder: { flexDirection: "row", alignItems: "center", gap: 10 },
  item: { gap: 8, paddingBottom: 12, borderBottomColor: c.line, borderBottomWidth: StyleSheet.hairlineWidth },
  remove: { color: c.dim, fontSize: 26, paddingHorizontal: 8, fontFamily: f.regular },
  pending: { backgroundColor: c.bg, borderRadius: 12, padding: 12, gap: 8 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { borderColor: c.line, borderWidth: 1, borderRadius: 12, minWidth: 52, minHeight: 44, alignItems: "center", justifyContent: "center", paddingHorizontal: 10 },
  chipOn: { backgroundColor: c.accent, borderColor: c.accent },
  chipText: { color: c.text, fontSize: 15, fontFamily: f.semi },
  chipTextOn: { color: c.accentInk },
  chipSmall: { color: c.dim, fontSize: 12, fontFamily: f.medium },
  dayChip: { minWidth: 76, paddingVertical: 6 },
  chipOff: { opacity: 0.4 },
  chipWide: { alignSelf: "flex-start", paddingHorizontal: 14 },
  stepper: { flexDirection: "row", alignItems: "center", gap: 12 },
  stepperText: { color: c.text, fontSize: 20, fontFamily: f.bold, minWidth: 130, textAlign: "center" },
  stepperOff: { color: c.dim },
  buttonOff: { opacity: 0.5 },
  button: { backgroundColor: c.accent, borderRadius: 12, paddingHorizontal: 18, minHeight: 48, alignItems: "center", justifyContent: "center" },
  buttonText: { color: c.accentInk, fontSize: 16, fontFamily: f.bold },
  ghost: { borderColor: c.line, borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, minHeight: 44, alignItems: "center", justifyContent: "center", alignSelf: "flex-start" },
  ghostText: { color: c.text, fontSize: 15, fontFamily: f.semi },
  savedBar: { backgroundColor: c.card, paddingHorizontal: 16, paddingVertical: 14 },
  saved: { color: c.accent, fontSize: 14, textAlign: "center", fontFamily: f.semi },
  h1Page: { fontSize: 34, lineHeight: 36 },
  group: { gap: 6, marginTop: 4 },
  groupTitle: { color: c.dim, fontSize: 14, fontFamily: f.semi, paddingHorizontal: 4 },
  groupCard: { backgroundColor: c.card, borderRadius: 22, paddingHorizontal: 18 },
  sectionRow: { flexDirection: "row", alignItems: "center", gap: 14, paddingVertical: 16 },
  sectionRule: { borderTopColor: c.line, borderTopWidth: StyleSheet.hairlineWidth },
  sectionTitle: { color: c.text, fontSize: 17, fontFamily: f.semi },
  error: { backgroundColor: c.warnBg, borderRadius: 12, padding: 14 },
  errorText: { color: c.warn, fontSize: 14, fontFamily: f.semi },
});
