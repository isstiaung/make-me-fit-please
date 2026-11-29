// The link to the watch, as one value. Sleep and steps are one permission and workouts are
// another, asked for later; this says where the two together stand.

/** What Health Connect says about one group of permissions. */
export type HealthState = "unsupported" | "needs_permission" | "connected";

/**
 * unsupported     no Health Connect on this device
 * needs_basics    sleep and steps not allowed yet; workouts are not offered before that
 * needs_workouts  sleep and steps flow; runs, walks and games are not allowed yet
 * connected       everything flows
 */
export type WatchLink = "unsupported" | "needs_basics" | "needs_workouts" | "connected";

export function watchLink(basics: HealthState, workouts: HealthState): WatchLink {
  if (basics === "unsupported") return "unsupported";
  if (basics === "needs_permission") return "needs_basics";
  return workouts === "connected" ? "connected" : "needs_workouts";
}
