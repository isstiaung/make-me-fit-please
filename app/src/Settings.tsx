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
import { say } from "./text";

const day = (key: string) =>
  fromKey(key).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
const shortDay = (key: string) => fromKey(key).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
const num = (v: string) => (v.trim() && !Number.isNaN(Number(v.replace(",", "."))) ? Number(v.replace(",", ".")) : NaN);
const pad = (n: number) => String(n).padStart(2, "0");

const WEEKDAYS = [say.common.sunday, say.common.monday, say.common.tuesday, say.common.wednesday, say.common.thursday, say.common.friday, say.common.saturday];

const REMINDER_LABEL: Record<ReminderId, string> = {
  wake: say.settings.wakeUpAndWeighIn,
  session: say.settings.timeToTrainTrainingDays,
  whey: say.settings.proteinAfterTraining,
  meal: say.settings.firstMeal,
  check: say.settings.proteinAndStepsCheck,
  window: say.settings.lastFoodOfTheDay,
  close: say.common.closeTheDay,
  sunday: say.settings.sundayReviewSundaysOnly,
};

const SECTIONS: { id: SettingsSection; title: string; icon: IconName; group: string; summary: (d: Settings) => string }[] = [
  {
    id: "away",
    title: say.settings.away,
    icon: "airplane",
    group: say.settings.yourPlan,
    summary: (d) => (d.kit_now ? say.settings.sessionsFittedTo({ kit: kitWords(d.kit_now.has), until: d.kit_now.until && shortDate(d.kit_now.until) }) : say.settings.daysOffAndWorkoutsFor),
  },
  {
    id: "targets",
    title: say.settings.dailyTargets,
    icon: "target",
    group: say.settings.yourPlan,
    summary: (d) => say.settings.kcalGProteinSteps({ kcal: d.targets.kcal, proteinG: d.targets.protein_g, steps: d.targets.steps }),
  },
  { id: "goal", title: say.settings.goal, icon: "flag-checkered", group: say.settings.yourPlan, summary: (d) => (d.goal.weight_kg == null ? say.settings.notSet : say.settings.goalInShort({ weight: weightWords(d.goal.weight_kg), bodyFat: d.goal.body_fat_pct, date: d.goal.date && shortDay(d.goal.date) })) },
  {
    id: "program",
    title: say.settings.programAndMaintenance,
    icon: "calendar-start",
    group: say.settings.yourPlan,
    summary: (d) =>
      d.maintenance
        ? say.settings.maintainingTo({ low: bodyNumber(d.maintenance.low_kg), high: bodyWeight(d.maintenance.high_kg) })
        : d.program_started
          ? say.settings.startedLosingWeight(shortDay(d.program.start))
          : say.settings.starts(shortDay(d.program.start)),
  },
  {
    id: "training",
    title: say.settings.trainingPlan,
    icon: "dumbbell",
    group: say.settings.yourPlan,
    summary: (d) =>
      !d.training.order.length ? say.settings.nothingPlannedPutYourRoutines : say.settings.sessionsInOrderOn({ order: d.training.order.length, days: d.training.days.map((n) => WEEKDAYS[n].slice(0, 3)).join(", ") }),
  },
  { id: "checklist", title: say.settings.proteinChecklist, icon: "food-drumstick-outline", group: say.settings.yourDay, summary: (d) => say.settings.itemsYouTickOnThe(d.checklist.length) },
  { id: "habits", title: say.settings.dailyHabits, icon: "checkbox-marked-circle-outline", group: say.settings.yourDay, summary: (d) => say.settings.habitsYouTickOnHome(d.habits.length) },
  {
    id: "supplements",
    title: say.common.supplements,
    icon: "pill",
    group: say.settings.yourDay,
    summary: (d) => say.settings.takenAtMomentsOfThe({ items: d.supplements.items.length, moments: d.supplements.moments.length }),
  },
  {
    id: "reminders",
    title: say.settings.remindersAndAlarm,
    icon: "bell-outline",
    group: say.settings.yourDay,
    summary: (d) => {
      const on = Object.values(d.reminders).filter((r) => r.enabled).length;
      return say.settings.onWakeUpAt({ on, hour: pad(d.reminders.wake.hour), minute: pad(d.reminders.wake.minute), eveningSince: d.evening_since });
    },
  },
  { id: "coach", title: say.settings.whatTheCoachKnows, icon: "account-voice", group: say.settings.coachAndRules, summary: (d) => say.settings.youYourEquipmentFoodAnd(d.voice?.text) },
  {
    id: "rules",
    title: say.settings.rulesAndStake,
    icon: "scale-balance",
    group: say.settings.coachAndRules,
    summary: (d) => (d.rules.stake_second_miss_inr > 0 ? say.settings.secondMissAtMostA({ stakeSecondMissInr: money(d.rules.stake_second_miss_inr, d.person?.currency), stakeWeeklyCapInr: money(d.rules.stake_weekly_cap_inr, d.person?.currency) }) : say.settings.whatADayNeedsNo),
  },
  { id: "person", title: say.settings.aboutYou, icon: "account-outline", group: say.settings.youAndYourServer, summary: (d) => [d.person?.name || say.settings.noName, d.person?.time_zone?.replace(/_/g, " "), d.person?.partner && say.settings.partner(d.person.partner)].filter(Boolean).join(", ") },
  { id: "server", title: say.settings.server, icon: "server-network", group: say.settings.youAndYourServer, summary: () => connection()?.url.replace(/^https?:\/\//, "") ?? "" },
  { id: "backup", title: say.settings.backup, icon: "cloud-download-outline", group: say.settings.yourData, summary: () => say.settings.aWeeklyCopyAndExport },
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
        {current && <IconButton name="arrow-left" label={say.settings.backToSettings} onPress={onBack} />}
        <Text style={[s.h1, current && s.h1Page]} numberOfLines={2}>
          {current?.title ?? say.settings.settings}
        </Text>
        {!current && <IconButton name="close" label={say.settings.closeSettings} onPress={onClose} />}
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
            setSaved(ok ? (on ? say.settings.eveningTrainingIsOnYour : say.settings.backToMorningsYourReminders) : null);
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
          onSave={(value) => save("supplements", value, say.settings.supplementsSavedRemindersFollowThe)}
        />
      )}
      {data && section === "habits" && <HabitsCard key={`habits-${JSON.stringify(data.habits)}`} data={data} save={save} />}
      {data && section === "rules" && (
        <RulesCard key={say.settings.rules(data.rules_pending?.from)} data={data} save={save} onCancel={() => run(api.cancelRuleChange)} />
      )}
      {data && section === "program" && (
        <>
          <ProgramCard
            key={`program-${data.program.start}`}
            data={data}
            save={save}
            onRestart={async (start) => {
              const ok = await run(() => api.restart(start));
              setSaved(ok ? say.settings.countingStartsAgainOn(day(start)) : null);
              if (ok) await reload();
            }}
          />
          {data.program_started && (
            <MaintenanceCard
              data={data}
              onChange={async (on) => {
                const ok = await run(() => api.setMaintenance(on));
                setSaved(ok ? (on ? say.settings.maintenanceStartedCaloriesChangeTomorrow : say.settings.backToLosingWeightCalories) : null);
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
            setSaved(ok ? (off ? say.settings.markedAsADayOff : say.settings.noLongerADayOff) : null);
            // Also after a refusal, so the page shows what is really marked.
            await reload();
            if (ok) await refreshReminders();
          }}
          onKit={async (body) => {
            const ok = await run(() => api.setKitNow(body));
            setSaved(ok ? (body.on ? say.settings.yourSessionsAreFittedTo : say.settings.backToYourUsualKit) : null);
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
            setSaved(ok ? say.settings.yourPlanIsNowToday(title) : null);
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
            setSaved(say.settings.thisPhoneNowUsesThe);
            await Promise.all([loadSettings(), reload(), refreshReminders(), flush()]);
          }}
        />
      )}
    </ScrollView>
    {/* Down here it is seen from any part of a long form, and nothing in the form moves. */}
    {data && error && <Notice text={error} hint={say.settings.whatYouSeeIsThe} onPress={loadSettings} />}
    {saved && !error && (
      <Tap style={s.savedBar} onPress={() => setNote(null)} accessibilityLiveRegion="polite" accessibilityHint={say.settings.dismissesThisMessage}>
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
                    {data ? x.summary(data) : say.settings.itsAddressAndThisPhones}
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
          <Text style={s.buttonText}>{props.saveLabel ?? say.common.save}</Text>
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
      title={say.settings.dailyTargets}
      hint={say.settings.theCoachAdjustsTheseEvery}
      onSave={() => save("targets", { kcal: num(v.kcal), protein_g: num(v.protein_g), steps: num(v.steps) }, say.settings.targetsSavedTheyStartOn(day(data.next_day)))}
    >
      <View style={s.row}>
        <Num label={say.common.calories} value={v.kcal} onChange={(kcal) => setV({ ...v, kcal })} unit={say.settings.kcal} />
        <Num label={say.common.protein} value={v.protein_g} onChange={(protein_g) => setV({ ...v, protein_g })} unit={say.settings.g} />
        <Num label={say.common.steps} value={v.steps} onChange={(steps) => setV({ ...v, steps })} />
      </View>
      {data.targets_pending ? (
        <Text style={s.dim}>
          {say.settings.todayKcalGProteinSteps({ kcal: data.targets.kcal, proteinG: data.targets.protein_g, steps: data.targets.steps, effectiveFrom: day(data.targets_pending.effective_from) })}
        </Text>
      ) : (
        data.targets.reason && <Text style={s.dim}>{say.settings.lastChange(data.targets.reason)}</Text>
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
      title={say.settings.aboutYou}
      hint={say.settings.keptOnYourOwnServer}
      onSave={() =>
        v.height_cm.trim() && height() == null
          ? Alert.alert(say.settings.checkTheHeight, say.settings.writeItLike57)
          : save(
          "person",
          { ...v, height_cm: height(), birth_year: optional(v.birth_year), currency: v.currency.trim().toUpperCase(), time_zone: v.time_zone.trim() },
          say.settings.saved,
        )
      }
    >
      {words(say.common.name, "name", say.settings.yourName)}
      <View style={s.row}>
        <Num label={say.settings.height} value={v.height_cm} onChange={set("height_cm")} unit={v.units === "imperial" ? "5'7\"" : "cm"} words={v.units === "imperial"} />
        <Num label={say.settings.yearOfBirth} value={v.birth_year} onChange={set("birth_year")} />
      </View>
      <Text style={s.label}>{say.settings.weightsAndLengths}</Text>
      <View style={s.chips}>
        {([["metric", say.settings.kilogramsCentimetres], ["imperial", say.settings.poundsInches]] as const).map(([id, label]) => (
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
      <Text style={s.label}>{say.settings.sexForTheFormulas}</Text>
      <View style={s.chips}>
        {([["female", say.settings.female], ["male", say.settings.male], [null, say.settings.ratherNotSay]] as const).map(([id, label]) => (
          <Tap key={label} style={[s.chip, v.sex === id && s.chipOn]} onPress={() => setV({ ...v, sex: id })} accessibilityRole="radio" accessibilityState={{ checked: v.sex === id }}>
            <Text style={[s.chipText, v.sex === id && s.chipTextOn]}>{label}</Text>
          </Tap>
        ))}
      </View>
      {words(say.settings.timeZone, "time_zone", say.settings.europeLondon, "none")}
      <Text style={s.dim}>{say.settings.yourDaysStartAndEnd}</Text>
      {words(say.settings.currency, "currency", "USD", "characters")}
      {words(say.settings.partner2, "partner", say.settings.nobody)}
      <Text style={s.dim}>{say.settings.someoneWhoFollowsYourProgress}</Text>
      {words(say.settings.finesArePaidTo, "paid_to", say.settings.aPersonACharityA)}
    </Card>
  );
}

function ServerCard({ settings, onNewKey }: { settings: Settings | null; onNewKey: () => Promise<void> }) {
  const leave = () => {
    const waiting = outbox.get().entries.length;
    const lost = waiting ? say.settings.workoutNotReachedYourServer(waiting) : "";
    Alert.alert(say.settings.connectToADifferentServer, say.settings.thisPhoneForgetsTheAddress(lost), [
      { text: say.common.cancel, style: "cancel" },
      { text: waiting ? say.settings.forgetItAndLose(waiting) : say.settings.forgetThisServer, style: "destructive", onPress: () => void leaveServer() },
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
    <Card title={say.settings.server} hint={connection()?.url}>
      {settings && <Text style={s.body}>{settings.coach === false ? say.settings.noAiKeyIsSet : say.settings.theAiCoachIsOn}</Text>}
      {key == null ? (
        <Tap style={s.ghost} onPress={() => setKey("")}>
          <Text style={s.ghostText}>{say.settings.enterANewKey}</Text>
        </Tap>
      ) : (
        <>
          <Tap style={s.ghost} onPress={() => setScanning(true)} disabled={busy}>
            <Text style={s.ghostText}>{say.settings.scanTheCode}</Text>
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
            placeholder={say.settings.theNewAppKey}
            placeholderTextColor={c.dim}
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel={say.settings.newAppKey}
          />
          <Tap style={[s.button, (busy || key.trim().length < 8) && s.buttonOff]} onPress={() => saveKey()} disabled={busy || key.trim().length < 8}>
            <Text style={s.buttonText}>{busy ? say.settings.checkingTheKey : say.settings.useThisKey}</Text>
          </Tap>
          <Tap style={s.ghost} onPress={() => setKey(null)} disabled={busy}>
            <Text style={s.ghostText}>{say.settings.keepTheOldKey}</Text>
          </Tap>
          {error && <Text style={s.errorText}>{error}</Text>}
        </>
      )}
      <Tap style={s.ghost} onPress={leave}>
        <Text style={s.ghostText}>{say.common.connectToADifferentServer}</Text>
      </Tap>
    </Card>
    <Card title={say.settings.thisApp} hint={say.settings.version(VERSION)}>
      {updates.available ? (
        <>
          <Text style={s.body}>{say.settings.versionIsOutUpdateYour(updates.available.replace(/^v/, ""))}</Text>
          <Tap style={s.button} onPress={() => Linking.openURL(RELEASES)}>
            <Text style={s.buttonText}>{say.settings.seeWhatIsNew}</Text>
          </Tap>
        </>
      ) : (
        <Text style={s.dim}>{updates.on ? say.settings.youWillSeeALine : say.settings.theAppDoesNotLook}</Text>
      )}
      <Tap style={s.ghost} onPress={() => updates.setOn(!updates.on)}>
        <Text style={s.ghostText}>{updates.on ? say.settings.stopLookingForUpdates : say.settings.lookForUpdates}</Text>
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
      title={say.settings.goal}
      hint={say.settings.bodyFatAndTheDate}
      onSave={() =>
        save(
          "goal",
          { weight_kg: kept(v.weight_kg, data.goal.weight_kg), body_fat_pct: optional(v.body_fat_pct), weekly_loss_kg: kept(v.weekly_loss_kg, data.goal.weekly_loss_kg) ?? 0, date: v.date.trim() || null },
          say.settings.goalSavedTheCoachUses,
        )
      }
    >
      <View style={s.row}>
        <Num label={say.common.weight} value={v.weight_kg} onChange={(weight_kg) => setV({ ...v, weight_kg })} unit={weightUnit()} />
        <Num label={say.settings.bodyFat} value={v.body_fat_pct} onChange={(body_fat_pct) => setV({ ...v, body_fat_pct })} unit="%" />
        <Num label={say.settings.lossAWeek} value={v.weekly_loss_kg} onChange={(weekly_loss_kg) => setV({ ...v, weekly_loss_kg })} unit={weightUnit()} />
      </View>
      <View style={s.field}>
        <Text style={s.dim}>{say.settings.byYearMonthDayIf}</Text>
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
      title={say.settings.eveningTraining}
      hint={
        on
          ? say.settings.onSinceYouWakeAt({ since: day(data.evening_since!), wake: hhmm(data.reminders.wake), train: hhmm(data.reminders.session) })
          : say.settings.forWhenYouAreSleeping({ wake: hhmm(t.wake), train: hhmm(t.session), protein: hhmm(t.after) })
      }
    >
      <Tap style={on ? s.ghost : s.button} disabled={busy} onPress={() => run(() => onChange(!on))}>
        <Text style={on ? s.ghostText : s.buttonText}>{busy ? say.settings.movingYourReminders : on ? say.settings.goBackToMornings : say.settings.trainInTheEvening}</Text>
      </Tap>
      <Text style={s.dim}>{say.settings.anAlarmYouSetIn}</Text>
    </Card>
  );
}

/** "no equipment" or "dumbbells and a band", for a sentence. */
const kitWords = (has: Equipment[]) => {
  const list = has.map((x) => EQUIPMENT_NAME[x].toLowerCase());
  return list.length === 0 ? say.settings.noEquipment : list.length === 1 ? list[0] : say.settings.lastTwoOfAList({ before: list.slice(0, -1).join(", "), last: list[list.length - 1] });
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
      title={say.settings.daysOff}
      hint={say.settings.forADayYouCannot}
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
              accessibilityLabel={say.settings.dayAndWhatItIs({ day: shortDate(d), off, kept })}
            >
              <Text style={[s.chipSmall, off && s.chipTextOn]}>{d === today ? say.common.today : d === shift(today, -1) ? say.settings.yesterday : fromKey(d).toLocaleDateString(undefined, { weekday: "short" })}</Text>
              <Text style={[s.chipText, off && s.chipTextOn]}>{kept ? say.settings.kept : fromKey(d).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</Text>
            </Tap>
          );
        })}
      </View>
      {!all && (
        <Tap style={s.ghost} onPress={() => setAll(true)}>
          <Text style={s.ghostText}>{say.settings.showTheNext30Days}</Text>
        </Tap>
      )}
      <Text style={s.dim}>
        {say.settings.theNumberAllowedEachMonth(months.map((m) => `${monthName(`${m}-01`)}: ${used(m)} of ${away.max_days_off_per_month} used`).join(". "))}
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
      title={say.settings.whatYouHaveWithYou}
      hint={
        now
          ? say.settings.onYourSessionsAreFitted({ kit: kitWords(now.has), until: now.until && day(now.until) })
          : say.settings.forDaysAwayWhenYou
      }
    >
      <Text style={s.label}>{say.settings.iHave}</Text>
      <View style={s.chips}>
        {EQUIPMENT_LIST.filter((x) => x !== "other").map((x) => (
          <Tap key={x} style={[s.chip, has.includes(x) && s.chipOn]} onPress={() => toggle(x)} accessibilityRole="checkbox" accessibilityState={{ checked: has.includes(x) }}>
            <Text style={[s.chipText, has.includes(x) && s.chipTextOn]}>{EQUIPMENT_NAME[x]}</Text>
          </Tap>
        ))}
      </View>
      <Text style={s.dim}>{has.length ? say.settings.youHave(kitWords(has)) : say.settings.nothingTickedBodyweightOnly}</Text>
      <Text style={s.label}>{say.settings.lastDayAway}</Text>
      <View style={s.stepper}>
        <IconButton name="minus" label={say.settings.aDayEarlier} disabled={until == null || until <= data.today} onPress={() => setUntil(shift(lastDay, -1))} />
        <Text style={[s.stepperText, until == null && s.stepperOff]}>{until == null ? say.settings.noEndDate : shortDate(until)}</Text>
        <IconButton name="plus" label={say.settings.aDayLater} disabled={until == null || until >= shift(data.today, 90)} onPress={() => setUntil(shift(lastDay, 1))} />
      </View>
      <Tap style={[s.chip, s.chipWide, until == null && s.chipOn]} onPress={() => setUntil(until == null ? shift(data.today, 6) : null)} accessibilityRole="checkbox" accessibilityState={{ checked: until == null }}>
        <Text style={[s.chipText, until == null && s.chipTextOn]}>{say.settings.noEndDateUntilI}</Text>
      </Tap>
      <Tap style={[s.button, !changed && s.buttonOff]} disabled={busy || !changed} onPress={() => run(() => onChange({ on: true, has, until }))}>
        <Text style={s.buttonText}>{busy ? say.settings.fittingYourSessions : now ? (changed ? say.settings.saveChanges : say.settings.saved2) : until ? say.settings.startUntil(shortDate(until)) : say.common.start}</Text>
      </Tap>
      {now && (
        <Tap style={s.ghost} disabled={busy} onPress={() => run(() => onChange({ on: false }))}>
          <Text style={s.ghostText}>{say.settings.iAmBackUseMy}</Text>
        </Tap>
      )}
      <Text style={s.dim}>{say.settings.aWorkoutYouHaveAlready}</Text>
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
    save("reminders", out, say.settings.remindersSavedAndRescheduled);
  };
  return (
    <Card
      title={say.settings.reminders}
      hint={say.settings.n24HourTimesEachReminder}
      onSave={submit}
    >
      <View style={s.pending}>
        <Text style={s.label}>{say.settings.makeTheWakeUpA}</Text>
        <Text style={s.dim}>
          {say.settings.forItsFirstFourHours}
        </Text>
        <Tap
          style={s.ghost}
          onPress={async () => {
            const match = v.wake.time.trim().match(/^(\d{1,2})[:.](\d{2})$/);
            const ok = match && (await setPhoneAlarm(Number(match[1]), Number(match[2])));
            if (!ok) Alert.alert(say.settings.couldNotOpenTheClock, say.settings.setAnAlarmForIn(v.wake.time));
          }}
        >
          <Text style={s.ghostText}>{say.settings.setAClockAlarmFor(v.wake.time)}</Text>
        </Tap>
        <Tap style={s.ghost} onPress={openAppSettings}>
          <Text style={s.ghostText}>{say.settings.allowItThroughDoNot}</Text>
        </Tap>
        <Text style={s.dim}>
          {say.settings.inTheSettingsThatOpen}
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
    { key: "notes", label: say.settings.rightNow, hint: say.settings.anythingTemporaryASoreKnee },
    { key: "equipment", label: say.settings.equipment, hint: say.settings.whatYouCanTrainWith },
    { key: "diet", label: say.settings.food, hint: say.settings.whatYouEatAndWhere },
    { key: "schedule", label: say.settings.yourDay, hint: say.settings.wakeTimeTrainingSlotWork },
    { key: "about", label: say.settings.aboutYou, hint: say.settings.ageHeightTrainingBackground },
  ];
  return (
    <Card
      title={say.settings.whatTheCoachKnows}
      hint={say.settings.theCoachReadsThisBefore}
      onSave={() => save("profile", v, say.settings.savedTheCoachUsesIt)}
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
      title={say.settings.howTheCoachTalks}
      hint={say.settings.writeItAsYouWould}
      onSave={() => save("voice", { text: voiceToSave(v, voice.usual) }, voiceToSave(v, voice.usual) ? say.settings.savedYouWillHearIt : say.settings.theCoachIsBackTo)}
    >
      <TextInput style={[s.input, s.multiline]} value={v} onChangeText={setV} multiline maxLength={voice.max} accessibilityLabel={say.settings.howTheCoachTalks} />
      {v.trim() !== voice.usual.trim() && (
        <Tap
          style={s.ghost}
          onPress={() => {
            setV(voice.usual);
            void save("voice", { text: "" }, say.settings.theCoachIsBackTo);
          }}
        >
          <Text style={s.ghostText}>{say.settings.putTheUsualVoiceBack}</Text>
        </Tap>
      )}
    </Card>
  );
}

/** Everything the coach is told, to read. */
function ToldCard() {
  const [open, setOpen] = useState(false);
  return (
    <Card title={say.settings.everythingTheCoachIsTold} hint={say.settings.wordForWordApartFrom}>
      {open ? (
        <ToldList />
      ) : (
        <Tap style={s.ghost} onPress={() => setOpen(true)}>
          <Text style={s.ghostText}>{say.settings.showIt}</Text>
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
      title={say.settings.proteinChecklist}
      hint={
        data.checklist_pending
          ? say.settings.theOneTapItemsOn(day(data.checklist_pending.from))
          : say.settings.theOneTapItemsOnThe
      }
      onSave={() =>
        save(
          "checklist",
          rows.map((r) => ({ key: r.key, label: r.label, quantity: r.quantity, protein_g: num(r.protein_g), kcal: num(r.kcal) })),
          say.settings.checklistSavedItStartsOn(day(data.next_day)),
        )
      }
    >
      {rows.map((r, n) => (
        <View key={n} style={s.item}>
          <View style={s.row}>
            <TextInput style={[s.input, s.flex]} value={r.label} onChangeText={(label) => update(n, { label })} placeholder={say.common.name} placeholderTextColor={c.dim} />
            <Tap hitSlop={8} onPress={() => setRows(rows.filter((_, i) => i !== n))} accessibilityLabel={say.settings.remove(r.label)}>
              <Text style={s.remove}>×</Text>
            </Tap>
          </View>
          <View style={s.row}>
            <View style={s.flex2}>
              <TextInput style={s.input} value={r.quantity} onChangeText={(quantity) => update(n, { quantity })} placeholder={say.settings.amount} placeholderTextColor={c.dim} />
            </View>
            <Num label="" value={r.protein_g} onChange={(protein_g) => update(n, { protein_g })} unit={say.settings.gProtein} />
            <Num label="" value={r.kcal} onChange={(kcal) => update(n, { kcal })} unit={say.settings.kcal} />
          </View>
        </View>
      ))}
      {rows.length < 10 && (
        <Tap style={s.ghost} onPress={() => setRows([...rows, { key: "", label: "", quantity: "", protein_g: "", kcal: "" }])}>
          <Text style={s.ghostText}>{say.settings.addAnItem}</Text>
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
      title={say.settings.dailyHabits}
      hint={say.settings.theOneTapListOn}
      onSave={() => save("habits", rows, say.settings.habitsSaved)}
    >
      {rows.map((r, n) => (
        <View key={n} style={s.item}>
          <View style={s.row}>
            <TextInput style={[s.input, s.flex]} value={r.label} onChangeText={(label) => update(n, { label })} placeholder={say.common.name} placeholderTextColor={c.dim} />
            <Tap hitSlop={8} onPress={() => setRows(rows.filter((_, i) => i !== n))} accessibilityLabel={say.settings.remove(r.label)}>
              <Text style={s.remove}>×</Text>
            </Tap>
          </View>
          <TextInput style={s.input} value={r.detail} onChangeText={(detail) => update(n, { detail })} placeholder={say.settings.detailForExampleWhatTo} placeholderTextColor={c.dim} />
        </View>
      ))}
      {rows.length < 12 && (
        <Tap style={s.ghost} onPress={() => setRows([...rows, { key: "", label: "", detail: "" }])}>
          <Text style={s.ghostText}>{say.settings.addAHabit}</Text>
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
      await Sharing.shareAsync(file.uri, { mimeType: "application/json", dialogTitle: say.settings.saveYourBackup });
    });
  return (
    <Card
      title={say.settings.backup}
      hint={say.settings.everythingOnRecordAsOne}
    >
      <Tap style={s.ghost} onPress={run} disabled={busy}>
        <Text style={s.ghostText}>{busy ? say.settings.preparingTheFile : say.settings.exportMyData}</Text>
      </Tap>
      {error && <Text style={s.errorText}>{say.settings.theExportDidNotFinish}</Text>}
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
      <Text style={s.label}>{say.settings.weeklyCopy}</Text>
      <LoadNotice state={state} onRetry={reload} />
      {data && !data.on && <Text style={s.dim}>{say.settings.weeklyCopiesAreNotSwitched}</Text>}
      {data?.on && !data.last && <Text style={s.dim}>{say.settings.aCopyOfTheSame}</Text>}
      {data?.last && (
        <Text style={late ? s.errorText : s.dim}>
          {say.settings.lastOneKbKept({ late, toKey: shortDay(toKey(new Date(data.last.saved_at))), value: Math.max(1, Math.round(data.last.size / 1024)), count: data.count })}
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
      title={say.settings.rules2}
      hint={say.settings.theseAreTheAccountabilitySo(day(data.rules_change_from))}
      saveLabel={say.settings.saveStarting(fromKey(data.rules_change_from).toLocaleDateString(undefined, { day: "numeric", month: "short" }))}
      onSave={() =>
        !(num(v.protein) >= 40 && num(v.protein) <= 200)
          ? Alert.alert(say.settings.checkTheProtein, say.settings.proteinToCloseADay)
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
          say.settings.ruleChangeSavedItStarts(day(data.rules_change_from)),
        )
      }
    >
      {data.rules_pending && (
        <View style={s.pending}>
          <Text style={s.body}>{say.settings.aChangeIsWaitingAnd(day(data.rules_pending.from))}</Text>
          <Tap style={s.ghost} onPress={onCancel}>
            <Text style={s.ghostText}>{say.settings.cancelTheChange}</Text>
          </Tap>
        </View>
      )}
      <Text style={s.label}>{say.settings.toCloseADay}</Text>
      <View style={s.row}>
        <Num label={say.settings.proteinFullOrLight} value={v.protein} onChange={set("protein")} unit={say.settings.g} />
        <Num label={say.settings.setsFullDay} value={v.sets} onChange={set("sets")} unit="%" />
      </View>
      <View style={s.row}>
        <Num label={say.settings.checklistTicksForAFloor} value={v.ticks} onChange={set("ticks")} />
        <Num label={say.settings.floorsAllowedAWeek} value={v.floors} onChange={set("floors")} />
      </View>
      <Num label={say.settings.stepsForALightDay} value={v.steps} onChange={set("steps")} />
      <Text style={s.dim}>
        {say.settings.aDayLeftOpenCloses}
      </Text>
      <Text style={s.label}>{say.settings.daysOff}</Text>
      <Num label={say.settings.daysOffAllowedAMonth} value={v.off} onChange={set("off")} />
      <Text style={s.dim}>
        {say.settings.forADaySpentTravelling}
      </Text>
      <Text style={s.label}>{say.settings.stake}</Text>
      <View style={s.row}>
        <Num label={say.settings.secondMissInARow} value={v.stake} onChange={set("stake")} unit={data.person?.currency} />
        <Num label={say.settings.mostInOneWeek} value={v.cap} onChange={set("cap")} unit={data.person?.currency} />
      </View>
      <Text style={s.dim}>{say.settings.optionalAndNotForEveryone}</Text>
    </Card>
  );
}

function ProgramCard({ data, save, onRestart }: CardProps & { onRestart: (start: string) => Promise<void> }) {
  const [start, setStart] = useState(data.program.start);
  if (data.program_started) {
    const tomorrow = shift(data.today, 1);
    const restart = () =>
      Alert.alert(
        say.settings.restartCountingFromTomorrow,
        say.settings.everyDayBeforeBecomesPractice(day(tomorrow)),
        [
          { text: say.settings.keepCounting, style: "cancel" },
          { text: say.settings.restart, style: "destructive", onPress: () => onRestart(tomorrow) },
        ],
      );
    return (
      <Card title={say.settings.program}>
        <Text style={s.body}>{say.settings.startedOnEveryDaySince({ start: day(data.program.start), start2: data.program.start.slice(0, 4), today: data.today.slice(0, 4) })}</Text>
        {!data.maintenance && (
          <Tap style={s.ghost} onPress={restart}>
            <Text style={s.ghostText}>{say.settings.restartCountingFromTomorrow2}</Text>
          </Tap>
        )}
      </Card>
    );
  }
  return (
    <Card
      title={say.settings.programStart}
      hint={say.settings.daysBeforeThisArePractice}
      onSave={() => save("program", { start: start.trim() }, say.settings.startDateSaved)}
    >
      <View style={s.field}>
        <Text style={s.dim}>{say.settings.startDateYearMonthDay}</Text>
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
      return { key, heading: say.settings.sessionOf({ week, at: at.join(", "), order: t.order.length }) };
    }),
    ...t.optional.map((key) => ({ key, heading: say.settings.optionalAnyDay })),
    { key: "rest", heading: say.settings.everyOtherDay },
  ];
  return (
    <>
      <Card
        title={say.settings.trainingDays}
        hint={t.order.length ? say.settings.sessionsAreLaidOntoThese(t.order.length) : say.settings.nothingIsPlannedYetSo}
        onSave={() => (days.length ? save("training", { ...t, days }, say.settings.trainingDaysSaved) : Alert.alert(say.settings.pickAtLeastOneDay))}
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
          <Card key={key} title={session.title} hint={say.settings.aboutMinutes({ heading, minutes: session.minutes })}>
            {session.exercises.map((e, i) => (
              <Text key={i} style={s.body}>
                {e.name}: {e.sets > 1 ? `${e.sets} x ` : ""}
                {e.target}
                {e.note ? <Text style={s.dim}>{`. ${e.note}`}</Text> : null}
                {e.ramp?.sets ? <Text style={s.dim}>{say.settings.setsByBlock(e.ramp.sets.join(", "))}</Text> : null}
                {e.ramp?.target ? <Text style={s.dim}>{say.settings.eachBlock(e.ramp.target)}</Text> : null}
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
    if (order.length && !days.length) return Alert.alert(say.settings.pickAtLeastOneTraining);
    // One that can be done on any day is not also in the order.
    return save("training", { ...t, days, order, optional: t.optional.filter((k) => !order.includes(k)) }, order.length ? say.settings.orderSavedThePlanGoes : say.settings.nothingIsPlannedNowEvery);
  };
  return (
    <Card title={say.settings.theOrder} hint={say.settings.thePlanGoesThroughThese} onSave={changed ? submit : undefined} saveLabel={say.settings.saveTheOrder}>
      {!order.length && <Text style={s.body}>{routines.length ? say.settings.nothingYetAddARoutine : say.settings.youHaveNoRoutinesYet}</Text>}
      {order.map((key, n) => (
        <View key={`${n}-${key}`} style={[s.row, { alignItems: "center" }]}>
          <Text style={[s.body, s.flex]}>{`${n + 1}. ${title(key)}`}</Text>
          <IconButton name="arrow-up" label={say.settings.moveUp(title(key))} disabled={n === 0} onPress={() => move(n, n - 1)} />
          <IconButton name="arrow-down" label={say.settings.moveDown(title(key))} disabled={n === order.length - 1} onPress={() => move(n, n + 1)} />
          <IconButton name="close" label={say.settings.takeOut(title(key))} onPress={() => setOrder(order.filter((_, i) => i !== n))} />
        </View>
      ))}
      {routines.length > 0 && (
        <Tap style={s.ghost} onPress={() => setAdding(!adding)} accessibilityState={{ expanded: adding }}>
          <Text style={s.ghostText}>{adding ? say.settings.doneAdding : say.settings.addARoutine}</Text>
        </Tap>
      )}
      {adding && (
        <View style={s.chips}>
          {routines.map((x) => (
            <Tap key={x.key} style={s.chip} onPress={() => setOrder([...order, x.key])} accessibilityLabel={say.settings.addToTheEnd(x.title)}>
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
    Alert.alert(say.settings.switchTo(title), say.settings.itBeginsWithYourNext, [
      { text: say.common.cancel, style: "cancel" },
      { text: say.settings.switchText, onPress: () => void choosing.run(() => onChoose(id, title)) },
    ]);
  return (
    <Card title={say.settings.otherPlans} hint={say.settings.readOneThroughAndSwitch}>
      {!data && <LoadNotice state={state} onRetry={reload} compact />}
      {data?.starters.map((plan) => {
        const about = STARTER_LIST.find((x) => x.id === plan.id);
        if (!about) return null;
        const shown = open === plan.id;
        return (
          <View key={plan.id} style={s.item}>
            <Tap onPress={() => setOpen(shown ? null : plan.id)} accessibilityState={{ expanded: shown }}>
              <Text style={s.sectionTitle}>{plan.current ? say.settings.yourPlanNow(about.title) : about.title}</Text>
              <Text style={s.dim}>{about.detail}</Text>
            </Tap>
            {shown &&
              [...new Set(plan.order)].map((key) => {
                const x = plan.sessions.find((y) => y.key === key);
                return (
                  x && (
                    <View key={key}>
                      <Text style={s.label}>{say.settings.aboutMinutes2({ title: x.title, minutes: x.minutes })}</Text>
                      {x.exercises.map((e, i) => (
                        <Text key={i} style={s.dim}>{say.settings.exerciseSteps({ name: e.name, how: e.ramp?.target ? say.settings.eachBlock(e.ramp.target) : say.settings.setsInTurn({ sets: e.ramp?.sets ? [...new Set(e.ramp.sets)] : [e.sets], target: e.target }) })}</Text>
                      ))}
                    </View>
                  )
                );
              })}
            {shown && !plan.current && (
              <Tap style={[s.ghost, choosing.busy && s.buttonOff]} disabled={choosing.busy} onPress={() => ask(plan.id, about.title)}>
                <Text style={s.ghostText}>{say.settings.switchToThisPlan}</Text>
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
      on ? say.settings.startMaintenance : say.settings.goBackToLosingWeight,
      on
        ? say.settings.fromTomorrowCaloriesGoTo({ estimate: estimate?.toLocaleString(), value: weightWords(1) })
        : say.settings.fromTomorrowCaloriesReturnTo,
      [
        { text: say.common.cancel, style: "cancel" },
        { text: on ? say.settings.startMaintenance2 : say.settings.goBack, onPress: () => onChange(on) },
      ],
    );
  if (m) {
    return (
      <Card title={say.settings.maintenance}>
        <Text style={s.body}>
          {say.settings.maintainingSinceTheAimIs({ since: day(m.since), low: bodyNumber(m.low_kg), high: bodyWeight(m.high_kg) })}
        </Text>
        <Text style={s.dim}>{say.settings.daysStillHaveToBe}</Text>
        <Tap style={s.ghost} onPress={() => ask(false)}>
          <Text style={s.ghostText}>{say.settings.goBackToLosingWeight2}</Text>
        </Tap>
      </Card>
    );
  }
  return (
    <Card
      title={say.settings.maintenance}
      hint={
        data.goal_reached
          ? say.settings.your7DayAverageHas(weightWords(data.goal.weight_kg ?? 0))
          : say.settings.forWhenYouReachCalories(weightWords(data.goal.weight_kg ?? 0))
      }
    >
      {estimate == null ? (
        <Text style={s.dim}>{say.settings.weighInFirstMaintenanceHolds}</Text>
      ) : (
        <Tap style={data.goal_reached ? s.button : s.ghost} onPress={() => ask(true)}>
          <Text style={data.goal_reached ? s.buttonText : s.ghostText}>{say.settings.startMaintenance2}</Text>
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
