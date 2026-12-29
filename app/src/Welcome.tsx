// The first screens: connecting to a server, then setting it up. Shown only until both are done;
// a phone that connects to a server already set up goes straight in.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { ActivityIndicator, BackHandler, Linking, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { api, ApiError, tryConnection, type Equipment, type Pace, type Person, type Proposal, type StarterId } from "./api";
import { cleanAddress, readPaste } from "./address";
import { connect, markReady, serverReady } from "./connection";
import { EQUIPMENT_LIST, EQUIPMENT_NAME } from "./exerciseLibrary";
import { FOOD_GROUPS, type Food } from "./foods";
import { currencyFor } from "./money";
import { leaveServer } from "./leave";
import { Scanner } from "./Scanner";
import { STARTER_LIST } from "./starters";
import { c, f } from "./theme";
import { Tap } from "./ui";
import { useAction } from "./useAction";
import { heightText, readBodyWeight, readHeight, setUnits, type Units, unitsFor, weightText, weightUnit, weightWords } from "./units";
import { say } from "./text";

const GUIDE = "https://github.com/isstiaung/make-me-fit-please#readme";
const toNum = (v: string): number | null => {
  const n = Number(v.trim().replace(",", "."));
  return v.trim() && Number.isFinite(n) ? n : null;
};

function Field(props: { label: string; value: string; onChange: (v: string) => void; hint?: string; numeric?: boolean; secret?: boolean }) {
  return (
    <View style={w.field}>
      <Text style={w.label}>{props.label}</Text>
      <TextInput
        style={w.input}
        value={props.value}
        onChangeText={props.onChange}
        placeholder={props.hint}
        placeholderTextColor={c.dim}
        keyboardType={props.numeric ? "decimal-pad" : "default"}
        autoCapitalize={props.secret ? "none" : "sentences"}
        autoCorrect={!props.secret}
        accessibilityLabel={props.label}
      />
    </View>
  );
}

function Chip(props: { label: string; on: boolean; onPress: () => void; detail?: string; many?: boolean }) {
  return (
    <Tap style={[w.chip, props.on && w.chipOn]} onPress={props.onPress} accessibilityRole={props.many ? "checkbox" : "radio"} accessibilityState={{ checked: props.on }}>
      <Text style={[w.chipText, props.on && w.chipTextOn]}>{props.label}</Text>
      {props.detail && <Text style={[w.chipDetail, props.on && w.chipTextOn]}>{props.detail}</Text>}
    </Tap>
  );
}

const Button = (props: { label: string; onPress: () => void; disabled?: boolean; busy?: boolean; ghost?: boolean }) => (
  <Tap style={[w.button, props.ghost && w.ghost, props.disabled && w.off]} disabled={props.disabled || props.busy} onPress={props.onPress} accessibilityRole="button">
    {props.busy ? <ActivityIndicator color={props.ghost ? c.text : c.accentInk} /> : <Text style={props.ghost ? w.ghostText : w.buttonText}>{props.label}</Text>}
  </Tap>
);

export function ConnectScreen() {
  const [address, setAddress] = useState("");
  const [key, setKey] = useState("");
  const [scanning, setScanning] = useState(false);
  const { busy, error, run } = useAction();
  // Pasting everything the setup command printed into either box fills in both.
  const take = (set: (v: string) => void) => (text: string) => {
    const both = readPaste(text);
    if (!both) return set(text);
    setAddress(both.url);
    setKey(both.key);
  };
  const url = cleanAddress(address);
  const go = (to = { url, key: key.trim() }) =>
    run(async () => {
      const problem = await tryConnection(to);
      if (problem) throw new Error(problem);
      connect(to);
    });
  return (
    <ScrollView contentContainerStyle={w.scroll} keyboardShouldPersistTaps="handled">
      <Text style={w.hero}>{say.welcome.makeMeFitPlease}</Text>
      <Text style={w.body}>{say.welcome.thisAppTalksToA}</Text>
      <Tap onPress={() => Linking.openURL(GUIDE)} accessibilityRole="link">
        <Text style={w.link}>{say.welcome.iDoNotHaveA}</Text>
      </Tap>
      <View style={w.card}>
        <Text style={w.title}>{say.welcome.connectToYourServer}</Text>
        <Text style={w.dim}>{say.welcome.theSetupCommandDrawsA}</Text>
        <Button label={say.welcome.scanTheCode} onPress={() => setScanning(true)} disabled={busy} />
        {scanning && (
          <Scanner
            onClose={() => setScanning(false)}
            onRead={(found) => {
              setScanning(false);
              setAddress(found.url);
              setKey(found.key);
              void go(found);
            }}
          />
        )}
        <Field label={say.welcome.serverAddress} value={address} onChange={take(setAddress)} hint={say.welcome.makeMeFitYournameWorkers} secret />
        <Field label={say.welcome.appKey} value={key} onChange={take(setKey)} hint={say.welcome.aLongLineOfLetters} secret />
        <Button label={say.welcome.connect} ghost onPress={() => go()} busy={busy} disabled={!url || key.trim().length < 8} />
        {/* Under the button, so it never moves the button that is being pressed. */}
        {error && <Text style={w.warn}>{error}</Text>}
      </View>
      <Text style={w.dim}>{say.welcome.thisIsAPersonalTool}</Text>
    </ScrollView>
  );
}

/**
 * checking  asking the server whether it has been set up
 * failed    it could not be asked, with the reason
 * setup     it is new: the questions are on screen
 * ready     in use
 */
type Gate = { status: "checking" } | { status: "failed"; error: string } | { status: "setup" } | { status: "ready" };

/** Shows `children` once the server is known to be set up, and setup until then. */
export function SetupGate({ children }: { children: ReactNode }) {
  const [gate, setGate] = useState<Gate>({ status: serverReady() ? "ready" : "checking" });
  const ready = () => {
    markReady();
    setGate({ status: "ready" });
  };
  useEffect(() => {
    if (gate.status !== "checking") return;
    api
      .settings()
      // A server from before setup existed has no person, and is in use already.
      .then((s) => (s.person && !s.person.set_up ? setGate({ status: "setup" }) : ready()))
      .catch((e) =>
        // Settings cannot be reached from here, so its advice to go there would lead nowhere.
        setGate({ status: "failed", error: e instanceof ApiError && e.status === 401 ? say.welcome.yourServerDoesNotAccept : (e as Error).message }),
      );
  }, [gate.status]);
  if (gate.status === "ready") return children;
  if (gate.status === "setup") return <Setup onDone={ready} />;
  return (
    <View style={w.center}>
      {gate.status === "failed" ? (
        <>
          <Text style={w.warn}>{gate.error}</Text>
          <Button label={say.common.tryAgain} onPress={() => setGate({ status: "checking" })} />
          <Button label={say.common.connectToADifferentServer} ghost onPress={() => void leaveServer()} />
        </>
      ) : (
        <ActivityIndicator color={c.dim} />
      )}
    </View>
  );
}

const DAYS = [
  { n: 1, name: say.welcome.mon },
  { n: 2, name: say.welcome.tue },
  { n: 3, name: say.welcome.wed },
  { n: 4, name: say.welcome.thu },
  { n: 5, name: say.welcome.fri },
  { n: 6, name: say.welcome.sat },
  { n: 0, name: say.welcome.sun },
];
const PACES: { id: Pace; label: string; detail: string }[] = [
  { id: "gentle", label: say.welcome.gentle, detail: say.welcome.easiestToLiveWith },
  { id: "steady", label: say.welcome.steady, detail: say.welcome.aGoodStartForMost },
  { id: "fast", label: say.welcome.fast, detail: say.welcome.takesTheMostEffort },
];
const STEPS = [say.common.you, say.welcome.goal, say.welcome.training, say.welcome.food, say.welcome.yourDay, say.welcome.yourNumbers];
const MAX_FOODS = 10;

function Setup({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState(0);
  const zone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", []);
  const [name, setName] = useState("");
  const [height, setHeight] = useState("");
  const [year, setYear] = useState("");
  const [sex, setSex] = useState<Person["sex"]>(null);
  const [weight, setWeight] = useState("");
  const [losing, setLosing] = useState(true);
  const [goal, setGoal] = useState("");
  const [pace, setPace] = useState<Pace>("steady");
  const [equipment, setEquipment] = useState<Equipment[]>([]);
  const [units, setPicked] = useState<Units>(() => {
    const guess = unitsFor(Intl.DateTimeFormat().resolvedOptions().locale);
    setUnits(guess);
    return guess;
  });
  const [plan, setPlan] = useState<StarterId>("home");
  const [days, setDays] = useState([1, 2, 4, 6]);
  const [foods, setFoods] = useState<Food[]>([]);
  const [find, setFind] = useState("");
  const [own, setOwn] = useState({ label: "", protein: "", kcal: "" });
  const [wake, setWake] = useState("07:00");
  const [evening, setEvening] = useState(false);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [numbers, setNumbers] = useState({ kcal: "", protein: "", steps: "" });
  const [shown, setShown] = useState<string | null>(null);
  const { busy, error, run, fail, clear } = useAction();
  const goBack = useCallback(() => {
    clear();
    setStep((n) => Math.max(0, n - 1));
  }, [clear]);
  // Android's back button goes back one question. Leaving the app here would lose every answer.
  useEffect(() => {
    if (step === 0) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!busy) goBack();
      return true;
    });
    return () => subscription.remove();
  }, [step, busy, goBack]);

  /** Changes the units, and says what is already typed again in the new ones. */
  const changeUnits = (next: Units) => {
    const [tall, now, aim] = [readHeight(height), readBodyWeight(weight), readBodyWeight(goal)];
    setUnits(next);
    setPicked(next);
    setHeight(heightText(tall));
    setWeight(weightText(now));
    setGoal(weightText(aim));
  };
  const person: Partial<Person> = { name: name.trim(), height_cm: readHeight(height), birth_year: toNum(year), sex, time_zone: zone, currency: currencyFor(zone), units };
  const time = wake.trim().match(/^([01]?\d|2[0-3])[:.]([0-5]\d)$/);
  const flip = <T,>(list: T[], x: T) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);

  /** What is missing on this step, or null. The server checks everything again. */
  const missing = (): string | null => {
    const thisYear = new Date().getFullYear();
    if (step === 0) {
      if (height.trim() && !(readHeight(height)! >= 100 && readHeight(height)! <= 230)) return units === "imperial" ? say.welcome.writeYourHeightLike57 : say.welcome.heightIsInCentimetres100;
      if (year.trim() && !(toNum(year)! >= 1900 && toNum(year)! <= thisYear)) return say.welcome.enterTheYearYouWere;
      if (year.trim() && thisYear - toNum(year)! < 18) return say.welcome.thisAppIsForAdults;
    }
    if (step === 1) {
      const now = readBodyWeight(weight);
      const aim = readBodyWeight(goal);
      if (now == null || now < 35 || now > 250) return say.welcome.enterYourWeightNowIn(units);
      if (losing && !(aim != null && aim < now)) return say.welcome.enterAGoalBelowYour;
      // The same limit as the server's, said here and not four steps later.
      const tall = readHeight(height);
      if (losing && tall && aim! / (tall / 100) ** 2 < 18.5) return say.welcome.thatGoalIsBelowA;
    }
    if (step === 2 && plan !== "empty" && !days.length) return say.welcome.pickAtLeastOneTraining;
    if (step === 3 && foods.length < 3) return say.welcome.pickMoreOnABad(3 - foods.length);
    if (step === 4 && !time) return say.welcome.writeTheTimeLike07;
    return null;
  };
  const next = () => {
    const problem = missing();
    if (problem) return fail(problem);
    run(async () => {
      if (step === 4) {
        const p = await api.propose({ weight_kg: readBodyWeight(weight)!, pace: losing ? pace : null, person });
        setProposal(p);
        setNumbers({ kcal: String(p.targets.kcal), protein: String(p.targets.protein_g), steps: String(p.targets.steps) });
      }
      setStep(step + 1);
    });
  };
  const finish = () =>
    run(async () => {
      await api.setup({
        person,
        weight_kg: readBodyWeight(weight)!,
        ...(losing ? { goal_kg: readBodyWeight(goal)!, pace } : {}),
        equipment,
        plan,
        days,
        foods,
        wake: { hour: Number(time![1]), minute: Number(time![2]) },
        evening,
        targets: { kcal: toNum(numbers.kcal) ?? 0, protein_g: toNum(numbers.protein) ?? 0, steps: toNum(numbers.steps) ?? 0 },
      }).catch((e) => {
        // Set up already: the answer to an earlier press was lost on the way.
        if (!(e instanceof ApiError && e.status === 409)) throw e;
      });
      onDone();
    });
  const picked = (x: Food) => foods.some((y) => y.label === x.label);
  const pick = (x: Food) => {
    if (picked(x)) return setFoods(foods.filter((y) => y.label !== x.label));
    if (foods.length >= MAX_FOODS) return fail(say.welcome.upToTapOneTo(MAX_FOODS));
    setFoods([...foods, x]);
  };
  const addOwn = () => {
    const protein = toNum(own.protein);
    const kcal = toNum(own.kcal);
    if (!own.label.trim() || protein == null || kcal == null || protein < 0 || protein > 100 || kcal < 0 || kcal > 1500) return fail(say.welcome.giveYourFoodAName);
    pick({ label: own.label.trim().slice(0, 40), quantity: "", protein_g: protein, kcal: Math.round(kcal) });
    setOwn({ label: "", protein: "", kcal: "" });
  };
  const mine = foods.filter((x) => !FOOD_GROUPS.some((g) => g.foods.some((y) => y.label === x.label)));
  const why = (id: "kcal" | "protein_g" | "steps") =>
    proposal && (
      <>
        <Tap onPress={() => setShown(shown === id ? null : id)} accessibilityRole="button">
          <Text style={w.link}>{shown === id ? say.welcome.hideTheSum : say.welcome.howIsThisWorkedOut}</Text>
        </Tap>
        {shown === id && <Text style={w.dim}>{proposal.how[id]}</Text>}
      </>
    );

  return (
    <ScrollView key={step} contentContainerStyle={w.scroll} keyboardShouldPersistTaps="handled">
      <View style={w.bar} accessibilityLabel={say.welcome.stepOf({ step: step + 1, steps: STEPS.length })}>
        {STEPS.map((x, n) => (
          <View key={x} style={[w.barPart, n <= step && w.barOn]} />
        ))}
      </View>
      <Text style={w.h1}>{STEPS[step]}</Text>

      {step === 0 && (
        <View style={w.card}>
          <Text style={w.dim}>{say.welcome.everythingHereCanBeLeft}</Text>
          <Field label={say.welcome.whatShouldTheAppCall} value={name} onChange={setName} hint={say.welcome.yourName} />
          <Text style={w.label}>{say.welcome.weightsAndLengths}</Text>
          <View style={w.chips}>
            <Chip label={say.welcome.kilogramsCentimetres} on={units === "metric"} onPress={() => changeUnits("metric")} />
            <Chip label={say.welcome.poundsInches} on={units === "imperial"} onPress={() => changeUnits("imperial")} />
          </View>
          <View style={w.row}>
            {units === "imperial" ? <Field label={say.welcome.heightFeetAndInches} value={height} onChange={setHeight} hint={heightText(170)} /> : <Field label={say.welcome.heightCm} value={height} onChange={setHeight} hint="170" numeric />}
            <Field label={say.welcome.yearOfBirth} value={year} onChange={setYear} hint="1990" numeric />
          </View>
          <Text style={w.label}>{say.welcome.sexForTheFormulas}</Text>
          <View style={w.chips}>
            <Chip label={say.welcome.female} on={sex === "female"} onPress={() => setSex("female")} />
            <Chip label={say.welcome.male} on={sex === "male"} onPress={() => setSex("male")} />
            <Chip label={say.welcome.ratherNotSay} on={sex === null} onPress={() => setSex(null)} />
          </View>
          <Text style={w.dim}>{say.welcome.yourDaysStartAndEnd(zone.replace(/_/g, " "))}</Text>
        </View>
      )}

      {step === 1 && (
        <View style={w.card}>
          <Field label={say.welcome.yourWeightNow(weightUnit())} value={weight} onChange={setWeight} hint={String(Math.round(Number(weightText(75))))} numeric />
          <Text style={w.label}>{say.welcome.whatDoYouWant}</Text>
          <View style={w.chips}>
            <Chip label={say.welcome.loseWeight} on={losing} onPress={() => setLosing(true)} />
            <Chip label={say.welcome.holdMyWeight} on={!losing} onPress={() => setLosing(false)} />
          </View>
          {losing && (
            <>
              <Field label={say.welcome.goalWeight(weightUnit())} value={goal} onChange={setGoal} hint={String(Math.round(Number(weightText(68))))} numeric />
              <Text style={w.label}>{say.welcome.howFast}</Text>
              <View style={w.chips}>
                {PACES.map((p) => (
                  <Chip key={p.id} label={p.label} detail={p.detail} on={pace === p.id} onPress={() => setPace(p.id)} />
                ))}
              </View>
              <Text style={w.dim}>{say.welcome.neverMoreThanAWeek(weightWords(1))}</Text>
            </>
          )}
        </View>
      )}

      {step === 2 && (
        <View style={w.card}>
          <Text style={w.label}>{say.welcome.whichPlanDoYouWant}</Text>
          <View style={w.chips}>
            {STARTER_LIST.map((x) => (
              <Chip
                key={x.id}
                label={x.title}
                detail={x.detail}
                on={plan === x.id}
                onPress={() => {
                  setPlan(x.id);
                  setDays(x.days);
                }}
              />
            ))}
          </View>
          <Text style={w.dim}>{say.welcome.eachOneStartsEasyAnd}</Text>
          {plan !== "bodyweight" && (
            <>
              <Text style={w.label}>{plan === "gym" ? say.welcome.whatDoYouHaveAt : say.welcome.whatDoYouHaveTo}</Text>
              <View style={w.chips}>
                {EQUIPMENT_LIST.filter((x) => x !== "other").map((x) => (
                  <Chip key={x} many label={EQUIPMENT_NAME[x]} on={equipment.includes(x)} onPress={() => setEquipment(flip(equipment, x))} />
                ))}
              </View>
              <Text style={w.dim}>{plan === "gym" ? say.welcome.leaveThisEmptyIfIt : equipment.length ? say.welcome.thePlanUsesWhatYou : say.welcome.nothingIsFineEverySession}</Text>
            </>
          )}
          {plan !== "empty" && (
            <>
              <Text style={w.label}>{say.welcome.whichDaysWillYouTrain}</Text>
              <View style={w.chips}>
                {DAYS.map((d) => (
                  <Chip key={d.n} many label={d.name} on={days.includes(d.n)} onPress={() => setDays(flip(days, d.n))} />
                ))}
              </View>
              <Text style={w.dim}>{say.welcome.daysAWeekSuitsThis(STARTER_LIST.find((x) => x.id === plan)!.days.length)}</Text>
            </>
          )}
        </View>
      )}

      {step === 3 && (
        <>
          <Text style={w.body}>{say.welcome.pickTheProteinFoodsYou(MAX_FOODS)}</Text>
          <Text style={w.count}>{say.welcome.picked(foods.length)}</Text>
          <Field label={say.welcome.findAFood} value={find} onChange={setFind} hint={say.welcome.tofuEggsChicken} />
          {FOOD_GROUPS.map((g) => {
            const list = g.foods.filter((x) => x.label.toLowerCase().includes(find.trim().toLowerCase()));
            if (!list.length) return null;
            return (
              <View key={g.title} style={w.card}>
                <Text style={w.title}>{g.title}</Text>
                <View style={w.chips}>
                  {list.map((x) => (
                    <Chip key={x.label} many label={x.label} detail={`${x.quantity} · ${x.protein_g}g`} on={picked(x)} onPress={() => pick(x)} />
                  ))}
                </View>
              </View>
            );
          })}
          <View style={w.card}>
            <Text style={w.title}>{say.welcome.somethingElse}</Text>
            {mine.length > 0 && (
              <View style={w.chips}>
                {mine.map((x) => (
                  <Chip key={x.label} many label={x.label} detail={`${x.protein_g}g`} on onPress={() => pick(x)} />
                ))}
              </View>
            )}
            <Field label={say.welcome.food} value={own.label} onChange={(label) => setOwn({ ...own, label })} hint={say.welcome.nameAndAmount} />
            <View style={w.row}>
              <Field label={say.welcome.proteinG} value={own.protein} onChange={(protein) => setOwn({ ...own, protein })} numeric />
              <Field label={say.common.calories} value={own.kcal} onChange={(kcal) => setOwn({ ...own, kcal })} numeric />
            </View>
            <Button ghost label={say.welcome.addIt} onPress={addOwn} />
          </View>
        </>
      )}

      {step === 4 && (
        <View style={w.card}>
          <Field label={say.welcome.whenDoYouWantTo} value={wake} onChange={setWake} hint="07:00" />
          <Text style={w.dim}>{say.welcome.anAlarmRingsThenUntil}</Text>
          <Text style={w.label}>{say.welcome.whenDoYouLikeTo}</Text>
          <View style={w.chips}>
            <Chip label={say.welcome.inTheMorning} on={!evening} onPress={() => setEvening(false)} />
            <Chip label={say.welcome.inTheEvening} detail={say.welcome.reminderAt1900} on={evening} onPress={() => setEvening(true)} />
          </View>
        </View>
      )}

      {step === 5 && proposal && (
        <>
          <View style={w.card}>
            <Field label={say.welcome.caloriesADay} value={numbers.kcal} onChange={(kcal) => setNumbers({ ...numbers, kcal })} numeric />
            {why("kcal")}
          </View>
          <View style={w.card}>
            <Field label={say.welcome.proteinADayG} value={numbers.protein} onChange={(protein) => setNumbers({ ...numbers, protein })} numeric />
            {why("protein_g")}
          </View>
          <View style={w.card}>
            <Field label={say.welcome.stepsADay} value={numbers.steps} onChange={(steps) => setNumbers({ ...numbers, steps })} numeric />
            {why("steps")}
          </View>
          <View style={w.card}>
            <Text style={w.title}>{say.welcome.theOneRule}</Text>
            <Text style={w.body}>{say.welcome.neverMissTwoDaysIn}</Text>
          </View>
        </>
      )}

      <View style={w.row}>
        {step > 0 && <Button ghost label={say.common.back} onPress={goBack} disabled={busy} />}
        <View style={w.flex}>
          <Button label={step === STEPS.length - 1 ? say.common.start : say.common.next} busy={busy} onPress={step === STEPS.length - 1 ? finish : next} />
        </View>
      </View>
      {error && <Text style={w.warn}>{error}</Text>}
      {step === 0 && <Text style={w.dim}>{say.welcome.thisIsAPersonalToolNot}</Text>}
    </ScrollView>
  );
}

const w = StyleSheet.create({
  scroll: { padding: 20, paddingBottom: 56, gap: 16 },
  center: { flex: 1, justifyContent: "center", padding: 24, gap: 12 },
  flex: { flex: 1 },
  hero: { color: c.text, fontSize: 60, lineHeight: 62, fontFamily: f.display, letterSpacing: 0.3, paddingTop: 24 },
  h1: { color: c.text, fontSize: 48, lineHeight: 52, fontFamily: f.display, letterSpacing: 0.3 },
  body: { color: c.text, fontSize: 16, lineHeight: 23, fontFamily: f.regular },
  dim: { color: c.dim, fontSize: 14, lineHeight: 20, fontFamily: f.regular },
  link: { color: c.accent, fontSize: 15, lineHeight: 24, fontFamily: f.semi },
  warn: { color: c.warn, fontSize: 15, lineHeight: 21, fontFamily: f.semi },
  count: { color: c.accent, fontSize: 15, fontFamily: f.bold },
  card: { backgroundColor: c.card, borderRadius: 22, padding: 18, gap: 12 },
  title: { color: c.text, fontSize: 18, fontFamily: f.bold },
  label: { color: c.text, fontSize: 15, fontFamily: f.semi },
  field: { flex: 1, gap: 6 },
  input: { backgroundColor: c.bg, borderColor: c.line, borderWidth: 1, borderRadius: 12, color: c.text, fontSize: 17, minHeight: 50, paddingHorizontal: 14, fontFamily: f.medium },
  row: { flexDirection: "row", gap: 12, alignItems: "flex-end" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { borderColor: c.line, borderWidth: 1, borderRadius: 12, minHeight: 48, justifyContent: "center", paddingHorizontal: 14, paddingVertical: 8 },
  chipOn: { backgroundColor: c.accent, borderColor: c.accent },
  chipText: { color: c.text, fontSize: 15, fontFamily: f.semi },
  chipDetail: { color: c.dim, fontSize: 12, fontFamily: f.regular },
  chipTextOn: { color: c.accentInk },
  button: { backgroundColor: c.accent, borderRadius: 14, minHeight: 52, paddingHorizontal: 20, alignItems: "center", justifyContent: "center" },
  buttonText: { color: c.accentInk, fontSize: 17, fontFamily: f.bold },
  ghost: { backgroundColor: "transparent", borderColor: c.line, borderWidth: 1 },
  ghostText: { color: c.text, fontSize: 16, fontFamily: f.semi },
  off: { opacity: 0.5 },
  bar: { flexDirection: "row", gap: 6 },
  barPart: { flex: 1, height: 4, borderRadius: 2, backgroundColor: c.line },
  barOn: { backgroundColor: c.accent },
});
