// Geometry for the line chart, kept apart from the drawing so it can be tested without a phone.

import { distance, load } from "./units";
import { say } from "./text";

export type Segment = { left: number; top: number; length: number; angle: number };
export type Plot = { points: { x: number; y: number }[]; segments: Segment[]; min: number; max: number };

/**
 * Places `values` left to right across `width` and bottom to top across `height`, and returns
 * the straight pieces that join them. A flat series sits on the middle line.
 */
export function plot(values: number[], width: number, height: number): Plot {
  if (!values.length || width <= 0 || height <= 0) return { points: [], segments: [], min: 0, max: 0 };
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min;
  const points = values.map((v, i) => ({
    x: values.length === 1 ? width / 2 : (i / (values.length - 1)) * width,
    y: span === 0 ? height / 2 : height - ((v - min) / span) * height,
  }));
  const segments = points.slice(1).map((b, i) => {
    const a = points[i];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    // A view is turned about its centre, so it is placed by the midpoint of the two points.
    return { left: (a.x + b.x) / 2 - length / 2, top: (a.y + b.y) / 2, length, angle: Math.atan2(b.y - a.y, b.x - a.x) };
  });
  return { points, segments, min, max };
}

type SetLike = { weight_kg: number | null; reps: number | null; seconds?: number | null; distance_m?: number | null };

const clock = (seconds: number) =>
  // Rounded to whole minutes before splitting, so 119.6 minutes is "2 h 0 min", not "1 h 60 min".
  Math.round(seconds / 60) >= 60
    ? say.chart.hMin({ seconds: Math.floor(Math.round(seconds / 60) / 60), seconds2: Math.round(seconds / 60) % 60 })
    : seconds >= 60
      ? `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}`
      : `${Math.round(seconds)} s`;

/** One set as it was done: load and reps, reps alone, a hold, or a distance. */
export function describeSet(s: SetLike): string {
  if (s.weight_kg && s.reps) return `${load(s.weight_kg)} × ${s.reps}`;
  if (s.reps) return say.chart.reps(s.reps);
  if (s.distance_m && s.seconds) return say.chart.distanceInTime({ distance: distance(s.distance_m), time: clock(s.seconds) });
  if (s.distance_m) return distance(s.distance_m);
  if (s.seconds) return clock(s.seconds);
  return say.common.done;
}

/** A value on the chart's axis, in the unit the exercise is measured by. */
export const describeMeasure = (measure: "weight_kg" | "reps" | "seconds", value: number): string =>
  measure === "weight_kg" ? load(value) : measure === "reps" ? say.chart.reps2(value) : clock(value);
