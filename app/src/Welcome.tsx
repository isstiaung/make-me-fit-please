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
      <Text style={w.hero}>Make me fit,{"\n"}please.</Text>
      <Text style={w.body}>This app talks to a server of your own, so your data is yours alone. Making one takes one command and a Cloudflare account.</Text>
      <Tap onPress={() => Linking.openURL(GUIDE)} accessibilityRole="link">
        <Text style={w.link}>I do not have a server yet. Show me how</Text>
      </Tap>
      <View style={w.card}>
        <Text style={w.title}>Connect to your server</Text>
        <Text style={w.dim}>The setup command draws a code at the end, with these two under it.</Text>
        <Button label="Scan the code" onPress={() => setScanning(true)} disabled={busy} />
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
        <Field label="Server address" value={address} onChange={take(setAddress)} hint="make-me-fit.yourname.workers.dev" secret />
        <Field label="App key" value={key} onChange={take(setKey)} hint="A long line of letters and numbers" secret />
        <Button label="Connect" ghost onPress={() => go()} busy={busy} disabled={!url || key.trim().length < 8} />
        {/* Under the button, so it never moves the button that is being pressed. */}
        {error && <Text style={w.warn}>{error}</Text>}
      </View>
      <Text style={w.dim}>This is a personal tool, not medical advice. Talk to a doctor before changing how you eat or train if you are pregnant, have a medical condition, or have had an eating disorder.</Text>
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
        setGate({ status: "failed", error: e instanceof ApiError && e.status === 401 ? "Your server does not accept this app key. A new one can take a minute or two to work, so wait a moment and try again. If it still fails, connect again with the right key." : (e as Error).message }),
      );
  }, [gate.status]);
  if (gate.status === "ready") return children;
  if (gate.status === "setup") return <Setup onDone={ready} />;
  return (
    <View style={w.center}>
      {gate.status === "failed" ? (
        <>
          <Text style={w.warn}>{gate.error}</Text>
          <Button label="Try again" onPress={() => setGate({ status: "checking" })} />
          <Button label="Connect to a different server" ghost onPress={() => void leaveServer()} />
        </>
      ) : (
        <ActivityIndicator color={c.dim} />
      )}
    </View>
  );
}

const DAYS = [
  { n: 1, name: "Mon" },
  { n: 2, name: "Tue" },
  { n: 3, name: "Wed" },
  { n: 4, name: "Thu" },
  { n: 5, name: "Fri" },
  { n: 6, name: "Sat" },
  { n: 0, name: "Sun" },
];
const PACES: { id: Pace; label: string; detail: string }[] = [
  { id: "gentle", label: "Gentle", detail: "Easiest to live with" },
  { id: "steady", label: "Steady", detail: "A good start for most" },
  { id: "fast", label: "Fast", detail: "Takes the most effort" },
];
const STEPS = ["You", "Goal", "Training", "Food", "Your day", "Your numbers"];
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
      if (height.trim() && !(readHeight(height)! >= 100 && readHeight(height)! <= 230)) return units === "imperial" ? "Write your height like 5'7\"." : "Height is in centimetres, 100 to 230.";
      if (year.trim() && !(toNum(year)! >= 1900 && toNum(year)! <= thisYear)) return "Enter the year you were born, such as 1990.";
      if (year.trim() && thisYear - toNum(year)! < 18) return "This app is for adults only.";
    }
    if (step === 1) {
      const now = readBodyWeight(weight);
      const aim = readBodyWeight(goal);
      if (now == null || now < 35 || now > 250) return `Enter your weight now in ${units === "imperial" ? "pounds" : "kilograms"}.`;
      if (losing && !(aim != null && aim < now)) return "Enter a goal below your weight now, or choose to hold your weight.";
      // The same limit as the server's, said here and not four steps later.
      const tall = readHeight(height);
      if (losing && tall && aim! / (tall / 100) ** 2 < 18.5) return "That goal is below a healthy weight for your height. Pick a higher one.";
    }
    if (step === 2 && plan !== "empty" && !days.length) return "Pick at least one training day.";
    if (step === 3 && foods.length < 3) return `Pick ${3 - foods.length} more. On a bad day, ticking three of these still counts.`;
    if (step === 4 && !time) return "Write the time like 07:00.";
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
    if (foods.length >= MAX_FOODS) return fail(`Up to ${MAX_FOODS}. Tap one to take it off first.`);
    setFoods([...foods, x]);
  };
  const addOwn = () => {
    const protein = toNum(own.protein);
    const kcal = toNum(own.kcal);
    if (!own.label.trim() || protein == null || kcal == null || protein < 0 || protein > 100 || kcal < 0 || kcal > 1500) return fail("Give your food a name, its protein in grams and its calories.");
    pick({ label: own.label.trim().slice(0, 40), quantity: "", protein_g: protein, kcal: Math.round(kcal) });
    setOwn({ label: "", protein: "", kcal: "" });
  };
  const mine = foods.filter((x) => !FOOD_GROUPS.some((g) => g.foods.some((y) => y.label === x.label)));
  const why = (id: "kcal" | "protein_g" | "steps") =>
    proposal && (
      <>
        <Tap onPress={() => setShown(shown === id ? null : id)} accessibilityRole="button">
          <Text style={w.link}>{shown === id ? "Hide the sum" : "How is this worked out?"}</Text>
        </Tap>
        {shown === id && <Text style={w.dim}>{proposal.how[id]}</Text>}
      </>
    );

  return (
    <ScrollView key={step} contentContainerStyle={w.scroll} keyboardShouldPersistTaps="handled">
      <View style={w.bar} accessibilityLabel={`Step ${step + 1} of ${STEPS.length}`}>
        {STEPS.map((x, n) => (
          <View key={x} style={[w.barPart, n <= step && w.barOn]} />
        ))}
      </View>
      <Text style={w.h1}>{STEPS[step]}</Text>

      {step === 0 && (
        <View style={w.card}>
          <Text style={w.dim}>Everything here can be left empty. Height, birth year and sex make the calorie and body-fat sums closer. They stay on your own server.</Text>
          <Field label="What should the app call you?" value={name} onChange={setName} hint="Your name" />
          <Text style={w.label}>Weights and lengths</Text>
          <View style={w.chips}>
            <Chip label="Kilograms, centimetres" on={units === "metric"} onPress={() => changeUnits("metric")} />
            <Chip label="Pounds, inches" on={units === "imperial"} onPress={() => changeUnits("imperial")} />
          </View>
          <View style={w.row}>
            {units === "imperial" ? <Field label="Height, feet and inches" value={height} onChange={setHeight} hint={heightText(170)} /> : <Field label="Height, cm" value={height} onChange={setHeight} hint="170" numeric />}
            <Field label="Year of birth" value={year} onChange={setYear} hint="1990" numeric />
          </View>
          <Text style={w.label}>Sex, for the formulas</Text>
          <View style={w.chips}>
            <Chip label="Female" on={sex === "female"} onPress={() => setSex("female")} />
            <Chip label="Male" on={sex === "male"} onPress={() => setSex("male")} />
            <Chip label="Rather not say" on={sex === null} onPress={() => setSex(null)} />
          </View>
          <Text style={w.dim}>Your days start and end in {zone.replace(/_/g, " ")} time.</Text>
        </View>
      )}

      {step === 1 && (
        <View style={w.card}>
          <Field label={`Your weight now, ${weightUnit()}`} value={weight} onChange={setWeight} hint={String(Math.round(Number(weightText(75))))} numeric />
          <Text style={w.label}>What do you want?</Text>
          <View style={w.chips}>
            <Chip label="Lose weight" on={losing} onPress={() => setLosing(true)} />
            <Chip label="Hold my weight" on={!losing} onPress={() => setLosing(false)} />
          </View>
          {losing && (
            <>
              <Field label={`Goal weight, ${weightUnit()}`} value={goal} onChange={setGoal} hint={String(Math.round(Number(weightText(68))))} numeric />
              <Text style={w.label}>How fast?</Text>
              <View style={w.chips}>
                {PACES.map((p) => (
                  <Chip key={p.id} label={p.label} detail={p.detail} on={pace === p.id} onPress={() => setPace(p.id)} />
                ))}
              </View>
              <Text style={w.dim}>Never more than {weightWords(1)} a week, and calories never go below a safe floor, whatever you pick.</Text>
            </>
          )}
        </View>
      )}

      {step === 2 && (
        <View style={w.card}>
          <Text style={w.label}>Which plan do you want to start with?</Text>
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
          <Text style={w.dim}>Each one starts easy and adds a little at a time. You can switch, or change any session, later.</Text>
          {plan !== "bodyweight" && (
            <>
              <Text style={w.label}>{plan === "gym" ? "What do you have at home as well?" : "What do you have to train with?"}</Text>
              <View style={w.chips}>
                {EQUIPMENT_LIST.filter((x) => x !== "other").map((x) => (
                  <Chip key={x} many label={EQUIPMENT_NAME[x]} on={equipment.includes(x)} onPress={() => setEquipment(flip(equipment, x))} />
                ))}
              </View>
              <Text style={w.dim}>{plan === "gym" ? "Leave this empty if it is nothing. The plan itself needs a barbell, a rack, a bench and dumbbells." : equipment.length ? "The plan uses what you have and swaps the rest." : "Nothing is fine: every session has a version that needs no equipment."}</Text>
            </>
          )}
          {plan !== "empty" && (
            <>
              <Text style={w.label}>Which days will you train?</Text>
              <View style={w.chips}>
                {DAYS.map((d) => (
                  <Chip key={d.n} many label={d.name} on={days.includes(d.n)} onPress={() => setDays(flip(days, d.n))} />
                ))}
              </View>
              <Text style={w.dim}>{STARTER_LIST.find((x) => x.id === plan)!.days.length === 3 ? "Three" : "Four"} days a week suits this plan best. The other days are a walk.</Text>
            </>
          )}
        </View>
      )}

      {step === 3 && (
        <>
          <Text style={w.body}>Pick the protein foods you eat often, 3 to {MAX_FOODS}. They become a list you tick with one tap.</Text>
          <Text style={w.count}>{foods.length} picked</Text>
          <Field label="Find a food" value={find} onChange={setFind} hint="Tofu, eggs, chicken" />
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
            <Text style={w.title}>Something else</Text>
            {mine.length > 0 && (
              <View style={w.chips}>
                {mine.map((x) => (
                  <Chip key={x.label} many label={x.label} detail={`${x.protein_g}g`} on onPress={() => pick(x)} />
                ))}
              </View>
            )}
            <Field label="Food" value={own.label} onChange={(label) => setOwn({ ...own, label })} hint="Name and amount" />
            <View style={w.row}>
              <Field label="Protein, g" value={own.protein} onChange={(protein) => setOwn({ ...own, protein })} numeric />
              <Field label="Calories" value={own.kcal} onChange={(kcal) => setOwn({ ...own, kcal })} numeric />
            </View>
            <Button ghost label="Add it" onPress={addOwn} />
          </View>
        </>
      )}

      {step === 4 && (
        <View style={w.card}>
          <Field label="When do you want to wake up?" value={wake} onChange={setWake} hint="07:00" />
          <Text style={w.dim}>An alarm rings then, until you weigh in. You can switch it off in Settings.</Text>
          <Text style={w.label}>When do you like to train?</Text>
          <View style={w.chips}>
            <Chip label="In the morning" on={!evening} onPress={() => setEvening(false)} />
            <Chip label="In the evening" detail="Reminder at 19:00" on={evening} onPress={() => setEvening(true)} />
          </View>
        </View>
      )}

      {step === 5 && proposal && (
        <>
          <View style={w.card}>
            <Field label="Calories a day" value={numbers.kcal} onChange={(kcal) => setNumbers({ ...numbers, kcal })} numeric />
            {why("kcal")}
          </View>
          <View style={w.card}>
            <Field label="Protein a day, g" value={numbers.protein} onChange={(protein) => setNumbers({ ...numbers, protein })} numeric />
            {why("protein_g")}
          </View>
          <View style={w.card}>
            <Field label="Steps a day" value={numbers.steps} onChange={(steps) => setNumbers({ ...numbers, steps })} numeric />
            {why("steps")}
          </View>
          <View style={w.card}>
            <Text style={w.title}>The one rule</Text>
            <Text style={w.body}>Never miss two days in a row. A day counts when you weigh in and do the plan, or a lighter version, or just tick three foods and move for ten minutes. For travel there are days off.</Text>
          </View>
        </>
      )}

      <View style={w.row}>
        {step > 0 && <Button ghost label="Back" onPress={goBack} disabled={busy} />}
        <View style={w.flex}>
          <Button label={step === STEPS.length - 1 ? "Start" : "Next"} busy={busy} onPress={step === STEPS.length - 1 ? finish : next} />
        </View>
      </View>
      {error && <Text style={w.warn}>{error}</Text>}
      {step === 0 && <Text style={w.dim}>This is a personal tool, not medical advice.</Text>}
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
