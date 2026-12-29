import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ElementRef, type ReactNode } from "react";
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { openAppSettings } from "./alarm";
import { api, type Day } from "./api";
import {
  FromWatch,
  StillOpen,
  BriefCard,
  PlanAhead,
  Checklist,
  AwayRow,
  CloseDay,
  Entries,
  Habits,
  LogBox,
  Progress,
  Restart,
  s,
  Standing,
  Weight,
} from "./cards";
import { closeDay } from "./workoutSync";
import { useDay } from "./DayContext";
import { label, longDate, shift } from "./dates";
import { guessChecklist, guessHabit, guessSkip, guessWeight } from "./guess";
import type { Focus } from "./links";
import { MinimumDay } from "./MinimumDay";
import type { Tab } from "./nav";
import { guessMoment, guessSupplement } from "./supplements";
import { FastingCard } from "./Fasting";
import { SupplementsCard } from "./SupplementsCard";
import { Extras, Routines, TrainLinksCard, useRunningFromDay, type TrainLinks } from "./TrainTab";
import { nextStep } from "./next";
import { c, f } from "./theme";
import { useReducedMotion } from "./motion";
import { Icon, IconButton, Meter, WeekStrip, Tap } from "./ui";
import { say } from "./text";

export type { Tab } from "./nav";

/** The frame every day screen shares: date header, pull to refresh, error and loading states. */
/** Lets a card inside a day screen say where it is, so the screen can scroll to it. */
const Positions = createContext<{ set: (id: Focus, y: number) => void } | null>(null);

/** Marks a card as something a notification or the "Next" headline can scroll to. */
export function FocusPoint({ id, children }: { id: Focus; children: ReactNode }) {
  const positions = useContext(Positions);
  return <View onLayout={(e) => positions?.set(id, e.nativeEvent.layout.y)}>{children}</View>;
}

function DayScreen(props: { title?: string; right?: ReactNode; children: (day: Day) => ReactNode }) {
  const { date, setDate, isToday, day, error, reload, focus, focusDone } = useDay();
  const [refreshing, setRefreshing] = useState(false);
  const scroll = useRef<ElementRef<typeof ScrollView>>(null);
  const still = useReducedMotion();
  const where = useRef<Partial<Record<Focus, number>>>({});
  // The request still waiting for its card to appear. A tap that starts the app arrives before
  // the day has loaded, and a hidden tab only learns where its cards are once it is shown.
  const waiting = useRef<{ target: Focus; n: number } | null>(null);
  const go = useCallback(() => {
    const want = waiting.current;
    if (!want) return;
    const y = where.current[want.target];
    if (y == null) return;
    scroll.current?.scrollTo({ y: Math.max(0, y - 12), animated: !still });
  }, [still]);
  const positions = useMemo(
    () => ({
      set: (id: Focus, y: number) => {
        where.current[id] = y;
        // The card being waited for has just been laid out (or moved): go to it.
        if (waiting.current?.target === id) go();
      },
    }),
    [go],
  );
  useEffect(() => {
    waiting.current = focus;
    if (!focus) return;
    go();
    // Once the card is known the request is finished a moment later, after late layout has
    // settled, so coming back to this screen does not scroll to it again.
    const timers = [250, 700, 1500, 4000].map((ms) =>
      setTimeout(() => {
        go();
        if (where.current[focus.target] != null && ms >= 1500) focusDone(focus.n);
      }, ms),
    );
    return () => timers.forEach(clearTimeout);
  }, [focus, go, focusDone]);
  return (
    <Positions.Provider value={positions}>
      <ScrollView
        ref={scroll}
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
        <View style={h.header}>
          <View style={s.flex}>
            <Text style={h.title}>{props.title ?? label(date)}</Text>
            <Text style={h.date}>{props.title ? `${label(date)}, ${longDate(date)}` : longDate(date)}</Text>
          </View>
          <IconButton name="chevron-left" label={say.screens.previousDay} onPress={() => setDate(shift(date, -1))} />
          <IconButton name="chevron-right" label={say.screens.nextDay} disabled={isToday} onPress={() => setDate(shift(date, 1))} />
          {props.right}
        </View>
        {error && !day && (
          <Tap style={s.error} onPress={reload}>
            <Text style={s.errorText}>{error}</Text>
            <Text style={s.errorHint}>{say.screens.tapToRetry}</Text>
          </Tap>
        )}
        {day ? props.children(day) : !error && <ActivityIndicator color={c.dim} style={s.loading} />}
      </ScrollView>
    </Positions.Provider>
  );
}

export function HomeScreen({ go, openSettings, openAway }: { go: (tab: Tab) => void; openSettings: () => void; openAway: () => void }) {
  const { date, setDate, isToday, run, health, connectHealth, reminders, watch, connectWatchWorkouts, focusOn } = useDay();
  return (
    <DayScreen right={<IconButton name="cog-outline" label={say.screens.settings} onPress={openSettings} />}>
      {(day) => {
        const next = nextStep(day, new Date());
        const p = day.session_progress;
        const proteinLeft = day.targets.protein_g - day.totals.protein_g;
        // Today's calories take the week so far into account; a past day is shown against its plain target.
        const kcalTarget = isToday ? day.week_budget.suggested_today_kcal : day.targets.kcal;
        const kcalLeft = kcalTarget - day.totals.kcal;
        const carried = day.week_budget.carried_kcal;
        const weekNote =
          !isToday || Math.abs(carried) < 50
            ? ""
            : carried < 0
              ? say.screens.overEarlierThisWeekSpread({ carried: (-carried), daysLeft: day.week_budget.days_left })
              : say.screens.spareFromEarlierThisWeek(carried);
        return (
          <>
            <View style={h.strip}>
              <WeekStrip week={day.week} selected={date} onSelect={setDate} />
              <Standing day={day} />
            </View>

            <AwayRow day={day} onPress={openAway} />

            {isToday && <Restart day={day} />}

            {reminders === "denied" && (
              <Tap style={[s.card, h.sunday]} onPress={openAppSettings}>
                <Icon name="bell-off-outline" size={22} color={c.warn} />
                <View style={s.flex}>
                  <Text style={h.connectTitle}>{say.screens.remindersAreSwitchedOff}</Text>
                  <Text style={s.dim}>
                    {say.screens.notificationsAreNotAllowedFor}
                  </Text>
                </View>
              </Tap>
            )}

            {isToday && day.due.is_sunday && (day.due.measurements || day.due.review || day.due.benchmarks) && (
              <Tap style={[s.card, h.sunday]} onPress={() => go("progress")}>
                <View style={s.flex}>
                  <Text style={h.connectTitle}>{say.common.sundayReview}</Text>
                  <Text style={s.dim}>
                    {say.screens.itAllLivesInProgress([
                      day.due.measurements && say.screens.waistAndNeck,
                      say.screens.frontAndSidePhotos,
                      day.due.benchmarks && say.screens.strengthBenchmarks,
                      day.due.review && say.screens.theCoachsReview,
                    ]
                      .filter(Boolean)
                      .join(", ")
                      .replace(/^./, (ch) => ch.toUpperCase()))}
                  </Text>
                </View>
                <Icon name="chevron-right" size={22} color={c.accent} />
              </Tap>
            )}

            {isToday && (
              <Tap
                style={h.hero}
                onPress={() => (next.go !== "home" ? go(next.go) : next.focus && focusOn(next.focus))}
                disabled={next.go === "home" && !next.focus}
              >
                <View style={s.flex}>
                  <Text style={h.heroLabel}>{day.day_type ? say.common.today : say.common.next}</Text>
                  <Text style={h.heroText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5}>
                    {next.text}
                  </Text>
                  <Text style={h.heroDetail} numberOfLines={2}>
                    {next.detail}
                  </Text>
                </View>
                {next.go !== "home" && (
                  <IconButton filled name="arrow-right" label={say.screens.goTo(next.go)} onPress={() => go(next.go)} />
                )}
              </Tap>
            )}

            <FocusPoint id="weigh_in">
              {/* Keyed by day: yesterday's number must never be one tap from being saved again. */}
              <Weight key={date} day={day} onSave={(kg) => run(() => api.setWeight(date, kg), (d) => guessWeight(d, kg))} />
            </FocusPoint>

            {isToday && (
              <StillOpen
                day={day}
                go={(link) => (link.tab === "home" ? link.focus && focusOn(link.focus) : (go(link.tab), link.focus && focusOn(link.focus)))}
                onSkip={(thing, skipped) => run(() => api.setSkip(date, thing, skipped), (d) => guessSkip(d, thing, skipped))}
              />
            )}

            {isToday && <FastingCard compact />}

            <MinimumDay
              day={day}
              isToday={isToday}
              onTick={(key) => run(() => api.tickChecklist(date, key, !day.checklist.find((i) => i.key === key)?.done), (d) => guessChecklist(d, key))}
              onClose={() => run(() => closeDay(date, "floor"))}
            />

            <View style={[s.card, h.sheet]}>
              <Meter
                icon="food-drumstick-outline"
                label={say.common.protein}
                value={day.totals.protein_g}
                target={day.targets.protein_g}
                display={`${day.totals.protein_g} / ${day.targets.protein_g}g`}
                caption={proteinLeft > 0 ? say.screens.gToGo(proteinLeft) : say.screens.targetHit}
                onPress={() => go("eat")}
              />
              <View style={h.rule} />
              <Meter
                icon="fire"
                label={say.common.calories}
                value={day.totals.kcal}
                target={kcalTarget}
                display={`${day.totals.kcal.toLocaleString()} / ${kcalTarget.toLocaleString()}`}
                caption={say.screens.kcalLeftAndKcalLeft2AndWeekNote({ kcalLeft, kcalLeft2: (-kcalLeft), weekNote })}
                capIsLimit
                onPress={() => go("eat")}
              />
              <View style={h.rule} />
              <Meter
                icon="dumbbell"
                label={say.screens.session}
                value={day.brief ? p.done : null}
                target={Math.max(p.planned, 1)}
                display={day.brief ? say.screens.sets({ done: p.done, planned: p.planned }) : say.screens.noPlan}
                caption={day.brief ? day.brief.session.title : undefined}
                onPress={() => go("train")}
              />
              <View style={h.rule} />
              {health === "needs_permission" && isToday ? (
                <Tap style={h.connect} onPress={connectHealth}>
                  <Icon name="watch-variant" size={20} color={c.accent} />
                  <View style={s.flex}>
                    <Text style={h.connectTitle}>{say.screens.connectYourWatch}</Text>
                    <Text style={s.dim}>{say.screens.bringsInSleepAndSteps}</Text>
                  </View>
                  <Icon name="chevron-right" size={20} color={c.dim} />
                </Tap>
              ) : (
                <>
                  <Meter
                    icon="shoe-print"
                    label={say.common.steps}
                    value={day.steps}
                    target={day.targets.steps}
                    display={day.steps != null ? `${day.steps.toLocaleString()} / ${day.targets.steps.toLocaleString()}` : say.screens.noData}
                  />
                  <View style={h.rule} />
                  <Meter
                    icon="weather-night"
                    label={say.screens.sleep}
                    value={day.sleep_hours}
                    target={7}
                    display={day.sleep_hours != null ? `${day.sleep_hours.toFixed(1)} h` : say.screens.noData}
                    // No sleep is not a sync problem: the watch only knows about a night it was worn for.
                    caption={day.lights_out ? say.screens.lightsOut(day.lights_out) : day.sleep_hours != null ? undefined : say.screens.nothingRecordedForLastNight}
                  />
                </>
              )}
            </View>

            <FromWatch day={day} canAsk={isToday && watch === "needs_workouts"} onConnect={connectWatchWorkouts} />

            <FocusPoint id="supplements">
            <SupplementsCard
              day={day}
              onSet={(moment, supplement, status) =>
                run(
                  () => api.setSupplement(date, { moment, supplement, status }),
                  (d) => (supplement ? guessSupplement(d, moment, supplement, status) : guessMoment(d, moment, status)),
                )
              }
              onEdit={openSettings}
            />
            </FocusPoint>

            <Habits
              day={day}
              onToggle={(key) => run(() => api.tickHabit(date, key, !day.habits.find((h) => h.key === key)?.done), (d) => guessHabit(d, key))}
              onSkip={(key, skipped) => run(() => api.setSkip(date, `habit:${key}`, skipped), (d) => guessSkip(d, `habit:${key}`, skipped))}
            />

            <FocusPoint id="close">
              <CloseDay day={day} isToday={isToday} onPick={(type) => run(() => closeDay(date, type))} onAway={openAway} />
            </FocusPoint>
          </>
        );
      }}
    </DayScreen>
  );
}

export function TrainScreen(links: TrainLinks) {
  const { isToday, setDay } = useDay();
  return (
    <DayScreen title={say.common.train}>
      {(day) => <TrainDay day={day} isToday={isToday} setDay={setDay} links={links} />}
    </DayScreen>
  );
}

function TrainDay({ day, isToday, setDay, links }: { day: Day; isToday: boolean; setDay: (d: Day) => void; links: TrainLinks }) {
  const [error, setError] = useState<string | null>(null);
  useRunningFromDay(day, isToday);
  return (
    <>
      <BriefCard day={day} isToday={isToday} onLoaded={setDay} links={links} />
      {!day.brief && !isToday && (
        <View style={s.card}>
          <Text style={s.body}>{say.screens.noSessionWasPlannedOn}</Text>
        </View>
      )}
      <Extras day={day} links={links} />
      <TrainLinksCard links={links} />
      {error && <Text style={s.warnText}>{error}</Text>}
      {!day.locked && <Routines day={day} links={links} onError={setError} />}
      {isToday && day.plan && <PlanAhead day={day} />}
    </>
  );
}

export function EatScreen() {
  const { date, isToday, run, setDay, setError, reload } = useDay();
  return (
    <DayScreen title={say.screens.eat}>
      {(day) => (
        <>
          <Progress day={day} kcalTarget={isToday ? day.week_budget.suggested_today_kcal : day.targets.kcal} />
          <FocusPoint id="checklist">
            <Checklist day={day} onToggle={(key) => run(() => api.tickChecklist(date, key, !day.checklist.find((i) => i.key === key)?.done), (d) => guessChecklist(d, key))} />
          </FocusPoint>
          {!day.locked && (
            <FocusPoint id="log">
              <LogBox date={date} coach={day.coach !== false} onLogged={setDay} onError={setError} onFailed={reload} />
            </FocusPoint>
          )}
          <Entries
            day={day}
            onDelete={(id) => run(() => api.deleteEntry(id))}
            onEdit={(id, body) => run(() => api.editEntry(id, body))}
          />
          {isToday && (
            <FocusPoint id="fast">
              <FastingCard />
            </FocusPoint>
          )}
        </>
      )}
    </DayScreen>
  );
}

const h = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", paddingTop: 4, paddingBottom: 8 },
  title: { color: c.text, fontSize: 44, lineHeight: 46, fontFamily: f.display, letterSpacing: 0.3 },
  date: { color: c.dim, fontSize: 14, fontFamily: f.medium },
  strip: { gap: 10, alignItems: "stretch", paddingBottom: 4 },
  hero: { flexDirection: "row", alignItems: "center", gap: 12, paddingTop: 12, paddingBottom: 16 },
  heroLabel: { color: c.accent, fontSize: 15, fontFamily: f.bold },
  // The line height leaves room for descenders, so the headline never runs into what is below it.
  heroText: { color: c.text, fontSize: 60, lineHeight: 68, fontFamily: f.display, letterSpacing: 0.2 },
  heroDetail: { color: c.dim, fontSize: 15, lineHeight: 20, fontFamily: f.medium },
  sheet: { gap: 0, paddingVertical: 6 },
  sunday: { flexDirection: "row", alignItems: "center", gap: 12, borderColor: c.accent, borderWidth: 1 },
  rule: { height: StyleSheet.hairlineWidth, backgroundColor: c.line },
  connect: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 14 },
  connectTitle: { color: c.text, fontSize: 16, fontFamily: f.semi },
});
