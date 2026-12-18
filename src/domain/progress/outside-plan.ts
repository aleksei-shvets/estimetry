import type { ChangeProgress } from './progress-records.js';

/** Ticked items of each active change of a plan, by change, as a checkpoint saw them. */
export type PlanTicks = Readonly<Record<string, number>>;

/** The ticks of the active changes of a plan; archived changes are left out. */
export function planTicks(plan: readonly ChangeProgress[]): PlanTicks {
  return Object.fromEntries(plan.filter((change) => !change.archived).map((change) => [change.change, change.done]));
}

/**
 * Changes moved outside the plan of a task between two checkpoints of a
 * session (session-binding spec, "Работа вне плана задачи"): not its own, not
 * archived, and with more ticked items than before or not there before.
 * Without a previous plan nothing has moved: the first checkpoint only remembers.
 */
export function outsidePlan(previous: PlanTicks | undefined, current: readonly ChangeProgress[], own: readonly string[]): string[] {
  if (previous === undefined) {
    return [];
  }
  const moved = current.filter((change) => {
    if (change.archived || own.includes(change.change)) {
      return false;
    }
    const before = Object.hasOwn(previous, change.change) ? previous[change.change] : undefined;
    return before === undefined || change.done > before;
  });
  return [...new Set(moved.map((change) => change.change))];
}
