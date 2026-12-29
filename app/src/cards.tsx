// The cards that make up the Home, Train and Eat screens.
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { duration } from "./clock";
import { choosePlan } from "./workoutSync";
import { api, type Day, type DayType, type KeptType } from "./api";
import { fromKey, longDate, todayKey } from "./dates";
import type { HealthState } from "./health";
import { sendOnWhatsApp } from "./share";
import { briefPhase } from "./briefPhase";
import { c, f } from "./theme";
import { useDay } from "./DayContext";
import { closeCardOpen } from "./fold";
import type { Focus } from "./links";
import type { Tab } from "./nav";
import { newId } from "./outbox";
import { skippable } from "./notifications";
import { useAction } from "./useAction";
import { Icon, Meter, Pop, Tap } from "./ui";
import { TodayWorkout, type TrainLinks } from "./TrainTab";
import { bodyNumber, bodyWeight, distance, readBodyWeight, weightText, weightUnit } from "./units";

export function Restart({ day }: { day: Day }) {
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
export function Body(props: { day: Day; health: HealthState; onConnect: () => void; sleepOnly?: boolean }) {
  const { day, health, onConnect, sleepOnly } = props;
  if (health === "unsupported") return null;
  // On Home the connect prompt and the step count live in the tiles.
  if (sleepOnly && health === "needs_permission") return null;
  if (health === "needs_permission") {
    return (
      <View style={s.card}>
        <Text style={s.cardTitle}>Sleep and steps</Text>
        <Text style={s.body}>
          Connect Health Connect to bring in sleep and steps from your watch, so you never type them.
        </Text>
        <Tap style={s.button} onPress={onConnect}>
          <Text style={s.buttonText}>Connect</Text>
        </Tap>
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
          <Text style={s.dim}>{day.lights_out ? `Lights out ${day.lights_out}` : day.sleep_hours != null ? "" : "Nothing recorded. It fills in when the watch is worn to bed."}</Text>
        </View>
        {!sleepOnly && <View style={s.right}>
          <Text style={s.cardTitle}>Steps</Text>
          <Text style={s.mid}>
            {day.steps != null ? day.steps.toLocaleString() : "–"}
            <Text style={s.unit}> / {day.targets.steps.toLocaleString()}</Text>
          </Text>
          <Text style={s.dim}>
            {stepsLeft == null ? "Nothing from the watch yet" : stepsLeft > 0 ? `${stepsLeft.toLocaleString()} to go` : "Target hit"}
          </Text>
        </View>}
      </View>
    </View>
  );
}

/** Runs, walks and games the watch recorded on this day, or the offer to bring them in. */
export function FromWatch({ day, canAsk, onConnect }: { day: Day; canAsk: boolean; onConnect: () => void }) {
  if (!day.activities.length) {
    if (!canAsk) return null;
    return (
      <View style={s.card}>
        <Text style={s.cardTitle}>Runs, walks and games</Text>
        <Text style={s.body}>Bring in what your watch records. A run or walk then ticks itself off in the day's plan.</Text>
        <Tap style={s.button} onPress={onConnect}>
          <Text style={s.buttonText}>Allow workouts from your watch</Text>
        </Tap>
      </View>
    );
  }
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>From your watch</Text>
      {day.activities.map((a) => (
        <View key={a.id}>
          <Text style={s.body}>{a.title}</Text>
          <Text style={s.avg}>
            {a.distance_m ? `${distance(a.distance_m)} · ` : ""}
            {duration(a.minutes)}
          </Text>
        </View>
      ))}
    </View>
  );
}

export function Standing({ day }: { day: Day }) {
  const { streak, misses_before_today, started } = day.standing;
  if (day.status === "practice") {
    return <Text style={s.standing}>Practice day. Counting starts {longDate(day.program_start)}.</Text>;
  }
  if (!started) return null;
  if (day.status === "off") return <Text style={s.standing}>Day off. Nothing is expected, and it is not a miss.</Text>;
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

export const PLACE = { gym: "Gym", home: "Home", park: "Park", anywhere: "Anywhere" } as const;

const WEEKDAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const dayName = (key: string) => WEEKDAY[new Date(`${key}T00:00:00`).getDay()];
/** "Home A: push and legs" reads as "Home A" inside a sentence or on a button. */
const short = (title: string) => title.split(":")[0].trim();

/**
 * Today's plan, from the training plan: the session to do, ways to change it (skip it, train on
 * a rest day, do the optional gym session instead) and the coach's note once it is written.
 */
export function BriefCard(props: { day: Day; isToday: boolean; onLoaded: (day: Day) => void; links: TrainLinks }) {
  const { day, isToday, onLoaded, links } = props;
  // Changing the plan. A workout that fails to save reports here too.
  const { busy, error: failed, run: runAction, fail: setFailed } = useAction();
  // The coach's note, asked for once the weigh-in is in.
  const note = useAction();
  const askNote = note.run;
  const askedFor = useRef<string | null>(null);
  const b = day.brief;
  // Without an AI key on the server there is no note to ask for.
  const wantsNote = day.coach !== false && isToday && !!b && !b.opening && day.weight_kg != null && !day.day_type && !day.locked;
  useEffect(() => {
    if (!wantsNote || askedFor.current === day.date) return;
    askedFor.current = day.date;
    askNote(async () => onLoaded(await api.brief(day.date)));
  }, [wantsNote, day.date, askNote, onLoaded]);

  const phase = briefPhase(day, isToday, busy);
  if (phase === "hidden") return null;
  if (!b) {
    return (
      <View style={[s.card, s.row]}>
        <ActivityIndicator color={c.dim} />
        <Text style={s.dim}>Loading today's plan.</Text>
      </View>
    );
  }

  const plan = day.plan;
  const choose = (key: string) => {
    const go = () => runAction(async () => onLoaded(await choosePlan(day.date, key)));
    if (day.session_progress.done === 0 && day.workout.status === "planned") return go();
    Alert.alert("Change today's plan?", "The sets you have ticked off today will be cleared.", [
      { text: "Keep this one", style: "cancel" },
      { text: "Change", style: "destructive", onPress: go },
    ]);
  };
  // Today's plan is the next session in the order (not rest, not the optional one).
  const fromOrder = plan.key != null && plan.key === plan.next.key;
  // Where a skipped session lands: the first training day ahead.
  const nextTrainingDay = plan.ahead.find((d) => d.round != null);
  const label = (choice: Day["plan"]["choices"][number]) => {
    if (choice.key === "rest") return fromOrder ? "Skip today" : "Rest instead";
    if (choice.optional) return `${short(choice.title)} instead`;
    return plan.is_rest ? `Train today: ${short(choice.title)}` : `Back to ${short(choice.title)}`;
  };

  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>
        {plan.label ?? "Today"}
      </Text>
      {!!b.opening && <Text style={s.body}>{b.opening}</Text>}
      {note.busy && (
        <View style={s.row}>
          <ActivityIndicator color={c.dim} size="small" />
          <Text style={s.dim}>Your coach is writing today's note.</Text>
        </View>
      )}
      <View style={s.session}>
        <TodayWorkout day={day} links={links} onError={setFailed} />
      </View>
      {plan.is_rest && (
        <Text style={s.dim}>
          Next up: {short(plan.next.title)}
          {nextTrainingDay ? ` on ${dayName(nextTrainingDay.date)}` : ""}. Rest days are a walk; nothing else is asked.
        </Text>
      )}
      {(phase === "ready" || phase === "changing") && plan.choices.length > 0 && (
        <View>
          <Text style={s.label}>
            {fromOrder && nextTrainingDay
              ? `Can't today? Skip it and ${short(b.session.title)} moves to ${dayName(nextTrainingDay.date)}`
              : plan.is_rest
                ? "Feel like training?"
                : "Change today's plan"}
          </Text>
          {phase === "changing" ? (
            <View style={[s.row, s.swapRow]}>
              <ActivityIndicator color={c.dim} />
              <Text style={s.dim}>Changing today's plan.</Text>
            </View>
          ) : (
            <View style={[s.chips, s.swapRow]}>
              {plan.choices.map((choice) => (
                <Tap key={choice.key} style={s.swapChip} onPress={() => choose(choice.key)}>
                  <Text style={s.chipText}>{label(choice)}</Text>
                </Tap>
              ))}
            </View>
          )}
        </View>
      )}
      {!!b.protein_plan && (
        <>
          <Text style={s.label}>Protein</Text>
          <Text style={s.body}>{b.protein_plan}</Text>
        </>
      )}
      {!!b.focus && (
        <>
          <Text style={s.label}>Focus</Text>
          <Text style={s.focus}>{b.focus}</Text>
        </>
      )}
      {failed && <Text style={s.warnText}>{failed}</Text>}
      {note.error && <Text style={s.dim}>The coach's note did not come through: {note.error}</Text>}
    </View>
  );
}

/**
 * The next two weeks of the plan. A day opens to show its exercises. Sessions are a forecast:
 * skipping one moves the rest back a training day, training on a rest day pulls them forward.
 */
export function PlanAhead({ day }: { day: Day }) {
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const days = day.plan.ahead.slice(0, all ? 14 : 7);
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>Coming up</Text>
      <Text style={s.dim}>Sessions keep their order. Skip one and the rest move back a training day; train on a rest day and they move forward.</Text>
      {days.map((d, i) => {
        const rest = d.round == null;
        const isOpen = open === d.date;
        // A new block steps up: the first training day of one gets a marker.
        const lastRound = days.slice(0, i).map((x) => x.round).filter((r) => r != null).at(-1) ?? day.plan.round;
        const newBlock = !rest && d.round !== lastRound;
        return (
          <View key={d.date}>
            {newBlock && <Text style={s.blockMark}>Block {d.round} starts: more sets and longer runs</Text>}
            <Tap style={s.aheadRow} onPress={() => setOpen(isOpen ? null : d.date)} accessibilityState={{ expanded: isOpen }}>
              <View style={s.aheadDate}>
                <Text style={[s.aheadDay, rest && s.aheadRest]}>{dayName(d.date).slice(0, 3)}</Text>
                <Text style={s.dim}>{new Date(`${d.date}T00:00:00`).getDate()}</Text>
              </View>
              <View style={s.flex}>
                <Text style={[s.aheadTitle, rest && s.aheadRest]}>{d.title}</Text>
                <Text style={s.dim}>
                  {rest ? "30 minutes, or your step target" : `${d.week ? `Week ${d.week}, ` : ""}${PLACE[d.place].toLowerCase()}, about ${d.minutes} minutes`}
                </Text>
              </View>
              <Icon name={isOpen ? "chevron-up" : "chevron-down"} size={20} color={c.dim} />
            </Tap>
            {isOpen && (
              <View style={s.aheadList}>
                {d.exercises.map((e, i) => (
                  <Text key={i} style={s.body}>
                    {e.name}: {e.sets > 1 ? `${e.sets} x ` : ""}
                    {e.target}
                    {e.note ? <Text style={s.dim}>{`. ${e.note}`}</Text> : null}
                  </Text>
                ))}
              </View>
            )}
          </View>
        );
      })}
      <Tap style={[s.button, s.buttonGhost]} onPress={() => setAll(!all)}>
        <Text style={s.buttonGhostText}>{all ? "Show one week" : "Show two weeks"}</Text>
      </Tap>
      {day.plan.choices.some((x) => x.optional) && (
        <Text style={s.dim}>
          The gym session is optional: on any day you reach the gym, pick it on Today's card. It does not move the order.
        </Text>
      )}
    </View>
  );
}

const DAY_OPTIONS: { type: KeptType; title: string; detail: string }[] = [
  { type: "full", title: "Full day", detail: "Did the coach's plan" },
  { type: "light", title: "Light day", detail: "Yoga, push-ups, abs, calf raises, 20-min walk" },
  { type: "floor", title: "Emergency floor", detail: "Weigh-in, protein, 10-minute circuit" },
];

function dayMessage(day: Day): string {
  const type = day.day_type === "off" ? "Day off" : (DAY_OPTIONS.find((o) => o.type === day.day_type)?.title ?? "Open");
  const p = day.session_progress;
  if (day.day_type === "off") {
    const left = Math.max(day.day_off.max_per_month - day.day_off.used_this_month - 1, 0);
    return `${longDate(day.date)}: ${type}. Travelling or away, so nothing was expected. ${left} left this month.`;
  }
  return [
    `${longDate(day.date)}: ${type}.`,
    day.weight_kg != null ? `Weight ${bodyWeight(day.weight_kg)}${day.weight_avg_7d != null ? ` (7-day average ${bodyNumber(day.weight_avg_7d)})` : ""}.` : null,
    `Protein ${day.totals.protein_g}/${day.targets.protein_g}g, ${day.totals.kcal} kcal.`,
    p.planned ? `Session: ${p.done} of ${p.planned} sets.` : null,
    day.standing.streak ? `${day.standing.streak} day${day.standing.streak === 1 ? "" : "s"} in a row.` : null,
  ]
    .filter(Boolean)
    .join("\n");
}

/** "Sun 3 Jan" */
const shortDay = (key: string) => fromKey(key).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });

/**
 * The one way into everything about being away: days off and what the person has to
 * train with. Always under the week strip, and it says what is in force.
 */
export function AwayRow({ day, onPress }: { day: Day; onPress: () => void }) {
  // An older backend does not send it.
  if (!day.away) return null;
  const today = todayKey();
  const offToday = day.away.days_off.includes(today);
  const next = day.away.days_off.filter((d) => d > today).sort()[0];
  const kit = day.date === today ? day.kit_now : null;
  const parts = [
    offToday ? "Day off today" : null,
    kit ? `${kit.text}${kit.until ? ` until ${shortDay(kit.until)}` : ""}` : null,
    !offToday && next ? `day off ${shortDay(next)}` : null,
  ].filter(Boolean) as string[];
  const on = parts.length > 0;
  return (
    <Tap style={[s.away, on && s.awayOn]} onPress={onPress} accessibilityRole="button" accessibilityLabel={on ? `Away: ${parts.join(", ")}. Change it` : "Travelling or away? Set days off and what you have"}>
      <Icon name="airplane" size={20} color={on ? c.accent : c.dim} />
      <View style={s.flex}>
        <Text style={s.awayTitle}>{on ? "Away" : "Travelling or away?"}</Text>
        <Text style={s.dim}>{on ? parts.join(" · ").replace(/^./, (ch) => ch.toUpperCase()) : "Days off, and workouts for the kit you have"}</Text>
      </View>
      <Icon name="chevron-right" size={22} color={c.dim} />
    </Tap>
  );
}

export function CloseDay({ day, isToday, onPick, onAway }: { day: Day; isToday: boolean; onPick: (type: DayType | null) => void; onAway: () => void }) {
  const floorsLeft = day.max_floors_per_week - day.standing.floors_this_week;
  const { focus } = useDay();
  const [opened, setOpened] = useState(false);
  // A reminder or the Next headline that leads here opens it, and it stays open after that.
  useEffect(() => {
    if (focus?.target === "close") setOpened(true);
  }, [focus]);
  // Folded on a fresh morning. A tap, a link here, or the evening opens it.
  const open = opened || focus?.target === "close" || closeCardOpen(day, isToday, new Date().getHours());
  if (!open) {
    return (
      <Tap style={[s.card, s.folded]} onPress={() => setOpened(true)} accessibilityRole="button" accessibilityLabel="Close the day. Show what each kind of day needs">
        <View style={s.flex}>
          <Text style={s.foldedTitle}>Close the day</Text>
          <Text style={s.dim}>
            {day.auto_close?.held_back ?? "At midnight it closes itself as the best it qualifies for."} Tap to see what each kind of day needs.
          </Text>
        </View>
        <Icon name="chevron-down" size={22} color={c.dim} />
      </Tap>
    );
  }
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>{day.locked ? "This day is locked" : "Close the day"}</Text>
      {day.reopened_note && !day.locked && (
        <View style={s.reopened}>
          <Icon name="alert-circle-outline" size={22} color={c.warn} />
          <Text style={[s.body, s.flex]}>
            {day.reopened_note} Close it again once it qualifies, or it becomes a miss when the day locks.
          </Text>
        </View>
      )}
      {DAY_OPTIONS.map((o) => {
        const on = day.day_type === o.type;
        // The backend says which types this day qualifies for and, if not, what is missing.
        const rule = day.close_options.find((c) => c.type === o.type);
        const blocked = !on && rule != null && !rule.allowed;
        return (
          <Tap
            key={`${day.date} ${o.type}`}
            style={[s.option, on && s.optionOn, blocked && s.optionBlocked]}
            disabled={blocked || day.locked}
            onPress={() => onPick(on ? null : o.type)}
          >
            <Pop on={on} style={s.optionMark}>
              <Icon name="check-bold" size={22} color={c.accentInk} />
            </Pop>
            <Text style={[s.optionTitle, on && s.chipTextOn, blocked && s.optionTitleBlocked]}>{o.title}</Text>
            <Text style={[s.dim, on && s.chipTextOn]}>
              {blocked && !day.locked
                ? rule?.blocked_by
                : o.type === "floor"
                  ? `${o.detail} · ${Math.max(floorsLeft, 0)} left this week`
                  : o.detail}
            </Text>
          </Tap>
        );
      })}
      {day.status === "off" ? (
        <Tap style={[s.option, s.optionOn]} onPress={onAway} disabled={day.locked} accessibilityRole="button">
          <Text style={[s.optionTitle, s.chipTextOn]}>Day off</Text>
          <Text style={[s.dim, s.chipTextOn]}>Nothing is expected, and it is not a miss.{day.locked ? "" : " Tap to change it in Away."}</Text>
        </Tap>
      ) : (
        !day.locked && (
          <Tap style={s.swapChip} onPress={onAway} accessibilityRole="button">
            <Text style={s.chipText}>Travelling or away? Mark a day off</Text>
          </Tap>
        )
      )}
      {day.closed_by === "auto" && !day.locked && (
        <Text style={s.dim}>Closed for you at midnight, as the best this day qualified for. You can change it until midnight tonight, when it locks.</Text>
      )}
      {day.status === "kept" && day.closed_by !== "auto" && !day.locked && (
        <Text style={s.dim}>Closed. Tap it again to undo. You can change it until midnight {isToday ? "tomorrow" : "tonight"}, when it locks.</Text>
      )}
      {day.status === "open" && (
        <Text style={s.dim}>At midnight it closes itself as the best it qualifies for. {day.auto_close?.held_back ?? "If it qualifies for nothing, it is a miss."}</Text>
      )}
      {day.status === "late" && (
        <Text style={[s.dim, s.warnText]}>Still open. You can close it until midnight tonight, when it locks; if it qualifies by then, it closes itself just before.{day.auto_close?.held_back ? ` ${day.auto_close.held_back}` : ""}</Text>
      )}
      {day.status === "miss" && <Text style={[s.dim, s.warnText]}>Counted as a miss.</Text>}
      {day.day_type && !!day.person?.partner && (
        <Tap style={s.swapChip} onPress={() => sendOnWhatsApp(dayMessage(day))}>
          <Text style={s.chipText}>Send today to {day.person!.partner}</Text>
        </Tap>
      )}
    </View>
  );
}

export function Weight({ day, onSave }: { day: Day; onSave: (kg: number) => void }) {
  const [editing, setEditing] = useState(false);
  // Kept after saving, so a weigh-in that fails to save is still in the box to try again.
  const [value, setValue] = useState("");

  const save = () => {
    const kg = readBodyWeight(value);
    if (kg == null || !(kg > 30 && kg < 250)) {
      Alert.alert("Check the weight", `Enter your weight in ${weightUnit()}, for example ${weightText(70.5)}.`);
      return;
    }
    onSave(kg);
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
            placeholder={weightUnit()}
            placeholderTextColor={c.dim}
            keyboardType="decimal-pad"
            returnKeyType="done"
            onSubmitEditing={save}
            autoFocus={editing}
          />
          <Tap style={s.button} onPress={save}>
            <Text style={s.buttonText}>Save</Text>
          </Tap>
        </View>
      </View>
    );
  }

  return (
    <Tap
      style={s.card}
      onPress={() => {
        setValue(weightText(day.weight_kg));
        setEditing(true);
      }}
    >
      <Text style={s.cardTitle}>Weigh-in</Text>
      <View style={s.rowBetween}>
        <Text style={s.big}>
          {bodyNumber(day.weight_kg)}
          <Text style={s.unit}> {weightUnit()}</Text>
        </Text>
        {day.weight_avg_7d != null && (
          <View style={s.right}>
            <Text style={s.avg}>{bodyWeight(day.weight_avg_7d)}</Text>
            <Text style={s.dim}>
              {day.weight_days_in_avg >= 7 ? "7-day average" : `average of ${day.weight_days_in_avg}`}
            </Text>
          </View>
        )}
      </View>
      {day.maintenance && (
        <Text style={[s.dim, (day.maintenance.position === "above" || day.maintenance.position === "below") && s.warnText]}>
          Maintaining: hold {bodyNumber(day.maintenance.low_kg)} to {bodyWeight(day.maintenance.high_kg)}.
          {day.maintenance.position === "above"
            ? " Your average is above it."
            : day.maintenance.position === "below"
              ? " Your average is below it."
              : day.maintenance.position === "inside"
                ? " You are inside it."
                : ""}
        </Text>
      )}
    </Tap>
  );
}

export function Progress({ day, kcalTarget }: { day: Day; kcalTarget: number }) {
  const proteinLeft = day.targets.protein_g - day.totals.protein_g;
  const kcalLeft = kcalTarget - day.totals.kcal;
  return (
    <View style={[s.card, s.sheet]}>
      <Meter
        icon="food-drumstick-outline"
        label="Protein"
        value={day.totals.protein_g}
        target={day.targets.protein_g}
        display={`${day.totals.protein_g} / ${day.targets.protein_g}g`}
        caption={proteinLeft > 0 ? `${proteinLeft}g to go` : "Target hit"}
      />
      <View style={s.sheetRule} />
      <Meter
        icon="fire"
        label="Calories"
        value={day.totals.kcal}
        target={kcalTarget}
        display={`${day.totals.kcal.toLocaleString()} / ${kcalTarget.toLocaleString()}`}
        caption={kcalLeft >= 0 ? `${kcalLeft.toLocaleString()} left today` : `${(-kcalLeft).toLocaleString()} over today`}
        capIsLimit
      />
    </View>
  );
}

export function Checklist({ day, onToggle }: { day: Day; onToggle: (key: string) => void }) {
  // Two columns leave too little room for a word once the phone's text is much larger.
  const large = useWindowDimensions().fontScale > 1.3;
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>Protein checklist</Text>
      <View style={s.grid}>
        {day.checklist.map((item) => (
          <Tap
            key={item.key}
            style={[s.gridItem, large && s.gridWide, item.done && s.chipOn]}
            disabled={day.locked}
            onPress={() => onToggle(item.key)}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: item.done }}
          >
            <View style={s.flex}>
              <Text style={[s.chipText, item.done && s.chipTextOn]} numberOfLines={2}>
                {item.label}
              </Text>
              <Text style={[s.chipSub, item.done && s.chipTextOn]}>{item.protein_g}g protein</Text>
            </View>
            <Icon
              name={item.done ? "check-circle" : "plus-circle-outline"}
              size={22}
              color={item.done ? c.accentInk : c.dim}
            />
          </Tap>
        ))}
      </View>
    </View>
  );
}

/** The daily habits: one tap each. */
export function Habits({ day, onToggle, onSkip }: { day: Day; onToggle: (key: string) => void; onSkip: (key: string, skipped: boolean) => void }) {
  if (!day.habits.length) return null;
  const done = day.habits.filter((h) => h.done).length;
  const skipped = day.habits.filter((h) => h.skipped).length;
  return (
    <View style={s.card}>
      <View style={s.rowBetween}>
        <Text style={s.cardTitle}>Daily habits</Text>
        <Text style={s.dim}>
          {done} of {day.habits.length}
          {skipped ? `, ${skipped} skipped` : ""}
        </Text>
      </View>
      {day.habits.map((h, n) => (
        <View key={h.key} style={[s.habitRow, n > 0 && s.habitRule]}>
          <Tap
            style={s.habit}
            // A skipped habit is cleared by a tap; anything else is ticked or unticked.
            onPress={() => (h.skipped ? onSkip(h.key, false) : onToggle(h.key))}
            disabled={day.locked}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: h.done }}
            accessibilityLabel={`${h.label}${h.skipped ? ", skipped" : ""}`}
          >
            <Icon
              name={h.done ? "check-circle" : h.skipped ? "minus-circle-outline" : "checkbox-blank-circle-outline"}
              size={26}
              color={h.done ? c.accent : c.dim}
            />
            <View style={s.flex}>
              <Text style={[s.entryName, h.skipped && s.skippedName]}>{h.label}</Text>
              {(h.skipped || !!h.detail) && <Text style={s.dim}>{h.skipped ? "Skipped today" : h.detail}</Text>}
            </View>
          </Tap>
          {!h.done && !h.skipped && !day.locked && (
            <Tap style={s.skip} onPress={() => onSkip(h.key, true)} accessibilityRole="button" accessibilityLabel={`Skip ${h.label} today`}>
              <Text style={s.skipText}>Skip</Text>
            </Tap>
          )}
        </View>
      ))}
    </View>
  );
}

/**
 * The reminders that have already come today and are still unanswered, each with a way to say
 * "not today". Skipping is recorded and stops that reminder. Shown only when there is one.
 */
export function StillOpen({ day, go, onSkip }: { day: Day; go: (link: { tab: Tab; focus?: Focus }) => void; onSkip: (thing: string, skipped: boolean) => void }) {
  const items = skippable(day, new Date());
  if (!items.length || day.locked) return null;
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>Reminded, not done</Text>
      {items.map((item, n) => (
        <View key={item.id} style={[s.habitRow, n > 0 && s.habitRule]}>
          <Tap style={s.habit} onPress={() => (item.skipped ? onSkip(item.id, false) : go(item.link))} accessibilityRole="button" accessibilityLabel={item.skipped ? `${item.label}, skipped. Undo` : `${item.label}. Go there`}>
            <Icon name={item.skipped ? "minus-circle-outline" : "bell-ring-outline"} size={24} color={item.skipped ? c.dim : c.accent} />
            <View style={s.flex}>
              <Text style={[s.entryName, item.skipped && s.skippedName]}>{item.label}</Text>
              {item.skipped && <Text style={s.dim}>Skipped today. Tap to undo.</Text>}
            </View>
          </Tap>
          {!item.skipped && (
            <Tap style={s.skip} onPress={() => onSkip(item.id, true)} accessibilityRole="button" accessibilityLabel={`Skip ${item.label} today`}>
              <Text style={s.skipText}>Skip</Text>
            </Tap>
          )}
        </View>
      ))}
    </View>
  );
}

/** Food typed in with its own numbers. The whole card when the server has no AI key; a second way in otherwise. */
function ByHand(props: { date: string; onLogged: (day: Day) => void; onFailed: () => void; onDone?: () => void }) {
  const [v, setV] = useState({ name: "", quantity: "", protein: "", kcal: "" });
  const { busy, error, run, fail } = useAction();
  const set = (k: keyof typeof v) => (value: string) => setV({ ...v, [k]: value });
  // The same food sent again after a lost answer keeps its id, so it is saved once. Changed, it is new.
  const sent = useRef<{ food: string; id: string } | null>(null);
  const save = () => {
    const kcal = Number(v.kcal);
    const protein = Number(v.protein.replace(",", "."));
    if (!v.name.trim()) return fail("What was it?");
    if (!v.kcal.trim() || !v.protein.trim() || !(kcal >= 0 && kcal <= 5000) || !(protein >= 0 && protein <= 300)) return fail("Protein needs to be 0 to 300g and calories 0 to 5,000.");
    run(async () => {
      const body = { description: v.name.trim(), quantity: v.quantity.trim() || null, kcal: Math.round(kcal), protein_g: protein };
      const food = JSON.stringify([props.date, body]);
      if (sent.current?.food !== food) sent.current = { food, id: newId() };
      try {
        props.onLogged(await api.addFood(props.date, { id: sent.current.id, ...body }));
      } catch (e) {
        // It may have been saved with only the reply lost: show what is stored.
        props.onFailed();
        throw e;
      }
      sent.current = null;
      setV({ name: "", quantity: "", protein: "", kcal: "" });
      props.onDone?.();
    });
  };
  return (
    <>
      <TextInput style={s.input} value={v.name} onChangeText={set("name")} placeholder="What it was" placeholderTextColor={c.dim} maxLength={120} accessibilityLabel="Name" />
      <TextInput style={s.input} value={v.quantity} onChangeText={set("quantity")} placeholder="How much, if you like" placeholderTextColor={c.dim} maxLength={60} accessibilityLabel="Quantity" />
      <View style={s.row}>
        <View style={s.flex}>
          <Text style={s.dim}>Protein, g</Text>
          <TextInput style={s.input} value={v.protein} onChangeText={set("protein")} keyboardType="decimal-pad" accessibilityLabel="Protein in grams" />
        </View>
        <View style={s.flex}>
          <Text style={s.dim}>Calories</Text>
          <TextInput style={s.input} value={v.kcal} onChangeText={set("kcal")} keyboardType="number-pad" returnKeyType="done" onSubmitEditing={save} accessibilityLabel="Calories" />
        </View>
      </View>
      {error && <Text style={[s.dim, s.warnText]}>{error}</Text>}
      <Tap style={[s.button, busy && s.buttonOff]} disabled={busy} onPress={save}>
        <Text style={s.buttonText}>Add</Text>
      </Tap>
    </>
  );
}

export function LogBox(props: {
  date: string;
  /** False when the server has no AI key: food is typed in with its own numbers. */
  coach: boolean;
  onLogged: (day: Day) => void;
  onError: (message: string) => void;
  /** Called after a failed log, to reload the day. */
  onFailed: () => void;
}) {
  const [text, setText] = useState("");
  const [byHand, setByHand] = useState(false);
  // idle: waiting for input. sending: the coach is estimating. logged: done, with what it assumed.
  const [state, setState] = useState<{ status: "idle" } | { status: "sending" } | { status: "logged"; note: string | null }>({
    status: "idle",
  });
  const busy = state.status === "sending";
  const note = state.status === "logged" ? state.note : null;

  const send = async (input: Parameters<typeof api.log>[1]) => {
    setState({ status: "sending" });
    try {
      const result = await api.log(props.date, input);
      props.onLogged(result.day);
      setText("");
      setState({
        status: "logged",
        note: result.added.length ? result.note || null : result.note || "Nothing to log in that. Try describing the food.",
      });
    } catch (e) {
      props.onError((e as Error).message);
      setState({ status: "idle" });
      // The entries may have been saved even though the reply was lost; show what is stored
      // before the person sends the same meal again.
      props.onFailed();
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
    // Busy from here, not from the upload: getting a big photo ready takes a moment too.
    setState({ status: "sending" });
    let data: string | undefined;
    try {
      // Shrink before upload: a full-size photo is slow on mobile data and adds nothing to the estimate.
      const rendered = await ImageManipulator.manipulate(shot.assets[0].uri)
        .resize({ width: 1280 })
        .renderAsync();
      data = (await rendered.saveAsync({ base64: true, compress: 0.7, format: SaveFormat.JPEG })).base64;
    } catch {
      // Said below, the same as a photo that comes out empty.
    }
    if (!data) {
      setState({ status: "idle" });
      props.onError("Could not read the photo. Try again.");
      return;
    }
    await send({ text: text.trim() || undefined, image: { media_type: "image/jpeg", data } });
  };

  if (!props.coach || byHand) {
    return (
      <View style={s.card}>
        <Text style={s.cardTitle}>Log food</Text>
        <ByHand date={props.date} onLogged={props.onLogged} onFailed={props.onFailed} onDone={() => setByHand(false)} />
        {props.coach && (
          <Tap onPress={() => setByHand(false)} accessibilityRole="button">
            <Text style={s.dim}>Describe it to the coach instead</Text>
          </Tap>
        )}
      </View>
    );
  }
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>Log food</Text>
      <TextInput
        style={[s.input, s.multiline]}
        value={text}
        onChangeText={setText}
        placeholder="What did you eat? e.g. 2 eggs on toast and a banana"
        placeholderTextColor={c.dim}
        multiline
        editable={!busy}
      />
      <View style={s.row}>
        <Tap style={[s.button, s.buttonGhost]} onPress={photo} disabled={busy}>
          <Text style={s.buttonGhostText}>Photo</Text>
        </Tap>
        <Tap
          style={[s.button, s.flex, (!text.trim() || busy) && s.buttonOff]}
          onPress={() => send({ text: text.trim() })}
          disabled={!text.trim() || busy}
        >
          {busy ? (
            <ActivityIndicator color={c.dim} />
          ) : (
            <Text style={[s.buttonText, !text.trim() && s.buttonTextOff]}>Log</Text>
          )}
        </Tap>
      </View>
      {note && <Text style={s.note}>{note}</Text>}
      <Tap onPress={() => setByHand(true)} accessibilityRole="button">
        <Text style={s.dim}>I know the numbers: type them in</Text>
      </Tap>
    </View>
  );
}

type EntryEdit = { description: string; quantity: string | null; kcal: number; protein_g: number };
type EntryForm = { id: number; name: string; quantity: string; protein: string; kcal: string };

export function Entries(props: { day: Day; onDelete: (id: number) => void; onEdit: (id: number, body: EntryEdit) => void }) {
  const { day, onDelete } = props;
  const [editing, setEditing] = useState<EntryForm | null>(null);
  const entries = day.entries.filter((e) => e.source !== "checklist");
  if (!entries.length) return null;
  const set = (k: keyof Omit<EntryForm, "id">) => (v: string) => editing && setEditing({ ...editing, [k]: v });
  const save = () => {
    if (!editing) return;
    const kcal = Number(editing.kcal);
    const protein = Number(editing.protein.replace(",", "."));
    const name = editing.name.trim();
    if (!name) return Alert.alert("Name it", "The entry needs a name.");
    if (!editing.kcal.trim() || !editing.protein.trim() || !(kcal >= 0 && kcal <= 5000) || !(protein >= 0 && protein <= 300)) {
      return Alert.alert("Check the numbers", "Protein needs to be 0 to 300g and calories 0 to 5,000.");
    }
    props.onEdit(editing.id, { description: name, quantity: editing.quantity.trim() || null, kcal: Math.round(kcal), protein_g: protein });
    setEditing(null);
  };
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>Logged</Text>
      {!day.locked && <Text style={s.dim}>Tap an entry to change its name, amount or numbers.</Text>}
      {entries.map((e) =>
        editing?.id === e.id ? (
          <View key={e.id} style={[s.entryEdit, s.habitRule]}>
            <TextInput
              style={s.input}
              value={editing.name}
              onChangeText={set("name")}
              placeholder="What it was"
              placeholderTextColor={c.dim}
              maxLength={120}
              accessibilityLabel="Name"
            />
            <TextInput
              style={s.input}
              value={editing.quantity}
              onChangeText={set("quantity")}
              placeholder="How much, e.g. 2 slices"
              placeholderTextColor={c.dim}
              maxLength={60}
              accessibilityLabel="Quantity"
            />
            <View style={s.row}>
              <View style={s.flex}>
                <Text style={s.dim}>Protein, g</Text>
                <TextInput
                  style={s.input}
                  value={editing.protein}
                  onChangeText={set("protein")}
                  keyboardType="decimal-pad"
                  accessibilityLabel="Protein in grams"
                />
              </View>
              <View style={s.flex}>
                <Text style={s.dim}>Calories</Text>
                <TextInput
                  style={s.input}
                  value={editing.kcal}
                  onChangeText={set("kcal")}
                  keyboardType="number-pad"
                  returnKeyType="done"
                  onSubmitEditing={save}
                  accessibilityLabel="Calories"
                />
              </View>
            </View>
            <View style={s.row}>
              <Tap style={[s.button, s.buttonGhost, s.flex]} onPress={() => setEditing(null)}>
                <Text style={s.buttonGhostText}>Cancel</Text>
              </Tap>
              <Tap style={[s.button, s.flex]} onPress={save}>
                <Text style={s.buttonText}>Save</Text>
              </Tap>
            </View>
          </View>
        ) : (
          <View key={e.id} style={s.entry}>
            <Tap
              style={[s.flex, s.row]}
              disabled={day.locked}
              onPress={() =>
                setEditing({
                  id: e.id,
                  name: e.description,
                  quantity: e.quantity ?? "",
                  protein: String(Math.round(e.protein_g * 10) / 10),
                  kcal: String(e.kcal),
                })
              }
              accessibilityRole="button"
              accessibilityLabel={`Edit ${e.description}`}
            >
              <View style={s.flex}>
                <Text style={s.entryName}>{e.description}</Text>
                {e.quantity && <Text style={s.dim}>{e.quantity}</Text>}
              </View>
              <View style={s.right}>
                <Text style={s.entryName}>{Math.round(e.protein_g)}g</Text>
                <Text style={s.dim}>{e.kcal.toLocaleString()} kcal</Text>
              </View>
            </Tap>
            <Tap
              hitSlop={10}
              disabled={day.locked}
              accessibilityLabel={`Remove ${e.description}`}
              onPress={() =>
                Alert.alert("Remove entry?", e.description, [
                  { text: "Keep", style: "cancel" },
                  { text: "Remove", style: "destructive", onPress: () => onDelete(e.id) },
                ])
              }
            >
              <Text style={s.remove}>×</Text>
            </Tap>
          </View>
        ),
      )}
    </View>
  );
}

export const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: c.bg },
  flex: { flex: 1 },
  hidden: { display: "none" },
  tabs: { flexDirection: "row", borderTopColor: c.line, borderTopWidth: StyleSheet.hairlineWidth, backgroundColor: c.bg },
  tab: { flex: 1, alignItems: "center", justifyContent: "center", minHeight: 52 },
  tabText: { color: c.dim, fontSize: 15, fontFamily: f.semi },
  tabTextOn: { color: c.accent },
  restart: { borderColor: c.accent, borderWidth: 1 },
  restartTitle: { color: c.accent, fontSize: 28, lineHeight: 30, fontFamily: f.display },
  scroll: { padding: 16, paddingBottom: 48, gap: 12 },
  center: { flex: 1, justifyContent: "center", padding: 24, gap: 8 },
  loading: { marginTop: 48 },
  header: { flexDirection: "row", alignItems: "center", paddingVertical: 8 },
  headerText: { flex: 1, alignItems: "center" },
  nav: { color: c.text, fontSize: 34, paddingHorizontal: 12, lineHeight: 38, fontFamily: f.regular },
  navOff: { color: c.line },
  h1: { color: c.text, fontSize: 34, lineHeight: 36, fontFamily: f.display, letterSpacing: 0.3 },
  dim: { color: c.dim, fontSize: 13, fontFamily: f.regular },
  standing: { color: c.accent, fontSize: 14, textAlign: "center", fontFamily: f.semi },
  body: { color: c.text, fontSize: 15, lineHeight: 22, fontFamily: f.regular },
  label: { color: c.dim, fontSize: 12, marginTop: 4, fontFamily: f.semi },
  focus: { color: c.accent, fontSize: 15, lineHeight: 22, fontFamily: f.semi },
  session: { paddingTop: 4 },
  sessionTitle: { color: c.text, fontSize: 26, lineHeight: 28, fontFamily: f.display, letterSpacing: 0.3 },
  swapRow: { marginTop: 8 },
  aheadRow: { flexDirection: "row", alignItems: "center", gap: 14, paddingVertical: 12, borderTopColor: c.line, borderTopWidth: StyleSheet.hairlineWidth },
  aheadDate: { minWidth: 40, alignItems: "center" },
  aheadDay: { color: c.text, fontSize: 15, fontFamily: f.bold },
  aheadTitle: { color: c.text, fontSize: 16, fontFamily: f.semi },
  aheadRest: { color: c.dim },
  blockMark: { color: c.accent, fontSize: 14, fontFamily: f.semi, paddingTop: 12 },
  aheadList: { gap: 6, paddingLeft: 54, paddingBottom: 12 },
  swapChip: {
    borderColor: c.line,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 14,
    minHeight: 44,
    justifyContent: "center",
  },
  sessionProgress: { color: c.accent, fontSize: 13, marginTop: 6, fontFamily: f.semi },
  exercises: { marginTop: 4 },
  exerciseRow: {
    paddingVertical: 12,
    gap: 4,
    borderTopColor: c.line,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  exerciseName: { color: c.text, fontSize: 16, fontFamily: f.semi },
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
    fontFamily: f.regular,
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
  setChipText: { color: c.text, fontSize: 15, fontFamily: f.bold },
  reopened: { flexDirection: "row", gap: 10, backgroundColor: c.warnBg, borderRadius: 12, padding: 12 },
  habitRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  habit: { flex: 1, flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48 },
  skip: { minHeight: 44, minWidth: 56, paddingHorizontal: 10, alignItems: "center", justifyContent: "center" },
  skipText: { color: c.dim, fontSize: 14, fontFamily: f.semi },
  skippedName: { color: c.dim },
  habitRule: { borderTopColor: c.line, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10 },
  option: {
    borderColor: c.line,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 2,
  },
  optionMark: { position: "absolute", top: 12, right: 14 },
  optionOn: { backgroundColor: c.accent, borderColor: c.accent },
  optionBlocked: { borderStyle: "dashed" },
  optionTitleBlocked: { color: c.dim },
  optionTitle: { color: c.text, fontSize: 16, fontFamily: f.bold },
  card: { backgroundColor: c.card, borderRadius: 22, padding: 18, gap: 10 },
  folded: { flexDirection: "row", alignItems: "center", gap: 12 },
  away: { flexDirection: "row", alignItems: "center", gap: 12, borderColor: c.line, borderWidth: 1, borderRadius: 16, paddingVertical: 12, paddingHorizontal: 16, minHeight: 56 },
  awayOn: { borderColor: c.accent },
  awayTitle: { color: c.text, fontSize: 16, fontFamily: f.semi },
  foldedTitle: { color: c.text, fontSize: 17, fontFamily: f.semi },
  cardTitle: {
    color: c.dim,
    fontSize: 14,
    fontFamily: f.semi,
  },
  row: { flexDirection: "row", gap: 10, alignItems: "center" },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end" },
  right: { alignItems: "flex-end" },
  gap: { height: 8 },
  big: { color: c.text, fontSize: 68, lineHeight: 68, fontVariant: ["tabular-nums"], fontFamily: f.display },
  mid: { color: c.text, fontSize: 38, lineHeight: 40, fontVariant: ["tabular-nums"], fontFamily: f.display, letterSpacing: 0.3 },
  unit: { color: c.dim, fontSize: 16, fontFamily: f.medium },
  avg: { color: c.text, fontSize: 18, fontVariant: ["tabular-nums"], fontFamily: f.semi },
  track: { height: 8, borderRadius: 4, backgroundColor: c.line, overflow: "hidden", marginTop: 8 },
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
    fontFamily: f.regular,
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
  // A disabled button is a quiet outline, not a faded marigold, which reads as muddy on indigo.
  buttonOff: { backgroundColor: c.line },
  buttonTextOff: { color: c.dim },
  sheet: { gap: 0, paddingVertical: 6 },
  sheetRule: { height: StyleSheet.hairlineWidth, backgroundColor: c.line },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  gridWide: { width: "100%" },
  gridItem: {
    width: "48%",
    flexGrow: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderColor: c.line,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    minHeight: 60,
  },
  buttonText: { color: c.accentInk, fontSize: 16, fontFamily: f.bold },
  buttonGhost: { backgroundColor: "transparent", borderColor: c.line, borderWidth: 1 },
  buttonGhostText: { color: c.text, fontSize: 16, fontFamily: f.semi },
  note: { color: c.dim, fontSize: 13, lineHeight: 18, fontFamily: f.regular },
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
  chipText: { color: c.text, fontSize: 15, fontFamily: f.semi },
  chipSub: { color: c.dim, fontSize: 12, fontFamily: f.regular },
  chipTextOn: { color: c.accentInk },
  entry: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 8,
    borderTopColor: c.line,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  entryName: { color: c.text, fontSize: 15, fontFamily: f.semi },
  entryEdit: { gap: 10, paddingTop: 12 },
  remove: { color: c.dim, fontSize: 24, paddingLeft: 4, fontFamily: f.regular },
  error: { backgroundColor: c.warnBg, borderRadius: 12, padding: 14, gap: 2 },
  errorText: { color: c.warn, fontSize: 14, fontFamily: f.semi },
  errorHint: { color: c.dim, fontSize: 12, fontFamily: f.regular },
});
