/**
 * The order of the tabs, and what "next" and "previous" mean.
 *
 * Kept out of the shell because two things now depend on it and they must not
 * disagree: the dock draws them in this order, and a horizontal swipe moves
 * along it. A second copy of the list would eventually swipe to a different
 * tab than the one sitting next to it.
 *
 * Dashboard sits in the middle by design rather than at the left end. What is
 * to its right is the body — train, eat, recover, measure. What is to its left
 * is everything else being tracked. Opening on the middle means either side is
 * one swipe away, and neither is privileged by being the place the app starts.
 */

import type { TabId } from "./types.ts";

export const TAB_ORDER: TabId[] = [
  "mind",
  // Beside Mind rather than beside Home: a project is a thing you are thinking
  // about and working towards, which is the same side of the app as reading,
  // ideas and research — not the same side as the body.
  "projects",
  // Written beside what it is about: thoughts and projects.
  "notes",
  "looks",
  "money",
  "dashboard",
  "workout",
  "nutrition",
  "time",
  "insights",
  "settings",
];

/**
 * Tabs that used to have a place in the dock and no longer do.
 *
 * Body and Ahead are measurements and projections of the same training that
 * Stats reports on, so they are sub-tabs of it now. The mapping exists because
 * the last-open tab is PERSISTED: without it, anyone who closed the app on
 * Body would reopen to a tab that is not in the dock and see nothing at all.
 */
export const FOLDED_INTO: Partial<Record<TabId, TabId>> = {
  body: "insights",
  estimates: "insights",
  // The left side panel now, opened by swiping in from the left edge.
  habits: "dashboard",
};

/** The tab to actually show for a stored one. */
export function resolveTab(tab: TabId | undefined): TabId {
  if (!tab) return HOME_TAB;
  const folded = FOLDED_INTO[tab];
  if (folded) return folded;
  return TAB_ORDER.includes(tab) ? tab : HOME_TAB;
}

/** Where the app opens. */
export const HOME_TAB: TabId = "dashboard";

/**
 * The tab one step along, or null at the ends.
 *
 * Deliberately does NOT wrap. Wrapping would mean one swipe from Setup lands
 * on Mind, which is the far end of the app — a gesture that big should never
 * be an accident, and a hard stop is also the only feedback saying "this is
 * the edge".
 */
export function tabAt(current: TabId, step: number): TabId | null {
  const i = TAB_ORDER.indexOf(current);
  if (i < 0) return null;
  const next = i + step;
  return next >= 0 && next < TAB_ORDER.length ? TAB_ORDER[next]! : null;
}

