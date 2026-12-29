import { FlexWidget, TextWidget } from "react-native-android-widget";
import type { Day } from "../api";
import { nextAction, standingLine } from "../next";
import { c, f } from "../theme";
import { say } from "../text";

export function FitWidget({ day, error }: { day: Day | null; error?: string }) {
  const standing = day ? standingLine(day) : null;
  return (
    <FlexWidget
      clickAction="OPEN_APP"
      style={{
        height: "match_parent",
        width: "match_parent",
        backgroundColor: c.card as `#${string}`,
        borderRadius: 24,
        padding: 16,
        flexDirection: "column",
        justifyContent: "space-between",
      }}
    >
      <TextWidget
        text={standing?.text ?? say.widget.fit}
        style={{
          fontSize: 13,
          fontFamily: f.semi,
          color: (standing?.warn ? c.warn : c.accent) as `#${string}`,
        }}
        maxLines={1}
      />
      <TextWidget
        text={day ? nextAction(day, new Date()) : (error ?? say.widget.openTheAppToLoad)}
        style={{ fontSize: 30, fontFamily: f.display, color: c.text as `#${string}` }}
        maxLines={2}
      />
      <TextWidget
        text={
          day
            ? say.widget.proteinGKcal({ proteinG: day.totals.protein_g, proteinG2: day.targets.protein_g, kcal: day.totals.kcal, kcal2: day.targets.kcal })
            : ""
        }
        style={{ fontSize: 13, fontFamily: f.medium, color: c.dim as `#${string}` }}
        maxLines={1}
      />
    </FlexWidget>
  );
}
