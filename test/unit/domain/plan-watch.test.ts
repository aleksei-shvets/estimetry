import { describe, expect, it } from 'vitest';
import { outsidePlan, planTicks } from '../../../src/domain/progress/outside-plan.js';
import { planCompletion } from '../../../src/domain/progress/plan-completion.js';
import type { ChangeProgress } from '../../../src/domain/progress/progress-records.js';
import { exclusionsOf } from '../../../src/domain/progress/plan-exclusions.js';

const change = (name: string, done: number, total: number, archived = false, archivedOn?: string): ChangeProgress => ({
  change: name,
  archived,
  done,
  total,
  ...(archivedOn === undefined ? {} : { archivedOn }),
});

describe('work outside the plan of a task', () => {
  const own = ['regulations-out-of-catalog'];

  it('the first checkpoint only remembers the plan', () => {
    expect(outsidePlan(undefined, [change('fixes', 5, 9)], own)).toEqual([]);
  });

  it('a change of another task with more ticked items, or a new one, has moved outside the plan', () => {
    const before = planTicks([change('regulations-out-of-catalog', 3, 33), change('onec-route-validation', 0, 9)]);
    const now = [
      change('regulations-out-of-catalog', 9, 33),
      change('onec-route-validation', 5, 9),
      change('constructor-template-editor-fixes', 0, 4),
    ];
    expect(outsidePlan(before, now, own)).toEqual(['onec-route-validation', 'constructor-template-editor-fixes']);
  });

  it('own changes, archived ones and changes that did not move are not asked about', () => {
    const before = planTicks([change('hotfix', 1, 3), change('idle', 2, 5), change('old', 1, 1, true)]);
    const now = [change('hotfix', 3, 3), change('idle', 2, 5), change('done-elsewhere', 4, 4, true)];
    expect(outsidePlan(before, now, [...own, 'hotfix'])).toEqual([]);
    expect(planTicks(now)).toEqual({ hotfix: 3, idle: 2 });
  });

  it('a change named like a property of an object is a change all the same', () => {
    expect(outsidePlan({}, [change('constructor', 1, 2)], own)).toEqual(['constructor']);
  });
});

describe('the plan of a task done by a checkpoint', () => {
  const groups = ['regulations-out-of-catalog'];

  it('every group ticked in full and not archived: ticked', () => {
    expect(planCompletion({ groups, plan: [change('regulations-out-of-catalog', 33, 33)], project: 'core' })).toBe('ticked');
  });

  it('a group with unticked items, missing or empty: below', () => {
    expect(planCompletion({ groups, plan: [change('regulations-out-of-catalog', 32, 33)], project: 'core' })).toBe('below');
    expect(planCompletion({ groups: [...groups, 'b'], plan: [change('regulations-out-of-catalog', 33, 33)], project: 'core' })).toBe('below');
    expect(planCompletion({ groups, plan: [change('regulations-out-of-catalog', 0, 0)], project: 'core' })).toBe('below');
  });

  it('archived groups count as done; all archived is told apart', () => {
    const plan = [change('regulations-out-of-catalog', 2, 33, true), change('b', 4, 4)];
    expect(planCompletion({ groups: [...groups, 'b'], plan, project: 'core' })).toBe('ticked');
    expect(planCompletion({ groups, plan, project: 'core' })).toBe('archived');
  });

  it('an archive a revision took out of the plan does not count', () => {
    const exclusions = exclusionsOf([
      {
        at: '2026-12-15T10:00:00.000Z',
        spent: 'exclude',
        excluded: [{ project: 'core', archives: [{ change: 'b', archivedOn: '2026-12-14' }] }],
      },
    ]);
    const plan = [change('regulations-out-of-catalog', 33, 33), change('b', 4, 4, true, '2026-12-14')];
    expect(planCompletion({ groups: [...groups, 'b'], plan, project: 'core', exclusions })).toBe('below');
    expect(planCompletion({ groups: [...groups, 'b'], plan, project: 'core' })).toBe('ticked');
  });

  it('without groups or a plan there is nothing to tell', () => {
    expect(planCompletion({ groups: [], plan: [change('a', 1, 1)], project: 'core' })).toBeUndefined();
    expect(planCompletion({ groups, plan: undefined, project: 'core' })).toBeUndefined();
  });
});
