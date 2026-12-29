// Settings, What the coach knows: how it talks, and everything it is told, word for word.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { api, type CoachTold, type Settings } from "./api";
import { c, f } from "./theme";
import { LoadNotice, Tap } from "./ui";
import { useLoad } from "./useLoad";
import { say } from "./text";

const PARTS: { id: keyof CoachTold; title: string }[] = [
  { id: "about", title: say.coachSettings.aboutYou },
  { id: "note", title: say.coachSettings.forTheMorningNote },
  { id: "review", title: say.coachSettings.forTheSundayReview },
  { id: "food", title: say.coachSettings.forFoodFromASentence },
];

/** The instructions as they are sent, to read. Loaded only once someone asks to see them. */
export function ToldList() {
  const { state, data, reload } = useLoad(api.coachTold);
  const [open, setOpen] = useState<keyof CoachTold | null>(null);
  if (!data) return <LoadNotice state={state} onRetry={reload} compact />;
  return (
    <View style={t.list}>
      {PARTS.map((p) => (
        <View key={p.id} style={t.part}>
          <Tap onPress={() => setOpen(open === p.id ? null : p.id)} accessibilityState={{ expanded: open === p.id }}>
            <Text style={t.title}>{say.coachSettings.openAndIdAndTitle({ open, id: p.id, title: p.title })}</Text>
          </Tap>
          {open === p.id && (
            <Text style={t.text} selectable>
              {data[p.id] || say.coachSettings.nothingYetFillInThe}
            </Text>
          )}
        </View>
      ))}
    </View>
  );
}

/** What is saved for a voice typed in the box: nothing when it is the usual one, so that improvements to it still arrive. */
export const voiceToSave = (typed: string, usual: string): string => (typed.trim() === usual.trim() ? "" : typed.trim());
export const voiceShown = (voice: NonNullable<Settings["voice"]>): string => voice.text || voice.usual;

const t = StyleSheet.create({
  list: { gap: 4 },
  part: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: c.line, paddingVertical: 12, gap: 8 },
  title: { fontFamily: f.semi, color: c.accent, fontSize: 16 },
  text: { fontFamily: f.regular, color: c.dim, fontSize: 14, lineHeight: 21 },
});
