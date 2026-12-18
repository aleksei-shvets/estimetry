import { isExcluded, type PlanExclusions } from './plan-exclusions.js';
import type { ChangeProgress } from './progress-records.js';

/**
 * How far the changes of the estimate's groups are by a checkpoint's plan:
 * `below` — some group is missing or has unticked items; `ticked` — every one
 * is ticked in full or archived, but not all are archived; `archived` — all are archived.
 */
export type PlanCompletion = 'below' | 'ticked' | 'archived';

/**
 * Whether the plan of a task is 100% done by a checkpoint (task-closing spec,
 * "Предложение закрыть задачу"). A change archived and then taken out of the
 * plan by a revision does not count. Undefined without groups or without a plan.
 */
export function planCompletion(input: {
  readonly groups: readonly string[];
  readonly plan: readonly ChangeProgress[] | undefined;
  /** The project the plan was read in, for the exclusions of revisions. */
  readonly project: string;
  readonly exclusions?: PlanExclusions;
}): PlanCompletion | undefined {
  const { groups, plan } = input;
  if (groups.length === 0 || plan === undefined) {
    return undefined;
  }
  let allArchived = true;
  for (const group of groups) {
    const changes = plan.filter((change) => change.change === group && !excluded(input, change));
    if (changes.length === 0 || !changes.every((change) => change.archived || (change.total > 0 && change.done === change.total))) {
      return 'below';
    }
    allArchived &&= changes.every((change) => change.archived);
  }
  return allArchived ? 'archived' : 'ticked';
}

function excluded(input: { readonly project: string; readonly exclusions?: PlanExclusions }, change: ChangeProgress): boolean {
  return (
    change.archived &&
    change.archivedOn !== undefined &&
    input.exclusions !== undefined &&
    isExcluded(input.exclusions, input.project, change.change, change.archivedOn, change.changedAt)
  );
}
