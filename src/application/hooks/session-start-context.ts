import type { SessionId } from '../../domain/measurement/session-id.js';
import type { Timestamp } from '../../domain/shared/timestamp.js';
import type { Checkpoints } from './checkpoints.js';
import { cut, lengthOf, MAX_CONTEXT_LENGTH } from './context-limit.js';
import { ESTIMATE_REMINDER, EXTRA_REMINDER, outsidePlanText, sessionStartContext, type TaskFact } from './hook-context.js';
import type { PendingProposal } from './pending-proposal.js';
import type { UpgradeNotice } from './upgrade-notice.js';
import type { SessionTaskResult } from './session-task.js';
import type { TaskId } from '../../domain/task/task-id.js';

/** Fact of a task for the status line; loaded only for the session start, where it is needed. */
export interface TaskFacts {
  /** `near` is the working copy of the session. */
  fact(task: TaskId, near?: string): TaskFact | undefined;
}

/**
 * The context a session start gives the agent: the reminder of estimate mode,
 * an outdated install, a proposal to close, the question about changes outside
 * the plan of the task, the status line.
 */
export class SessionStartContext {
  constructor(
    private readonly facts: () => Promise<TaskFacts>,
    private readonly checkpoints: Pick<Checkpoints, 'takeReminder' | 'takeOutsideQuestion'>,
    private readonly proposal: Pick<PendingProposal, 'take'>,
    private readonly upgrade: Pick<UpgradeNotice, 'text'>,
  ) {}

  async text(session: SessionId, resolved: SessionTaskResult, now: Timestamp): Promise<string> {
    const task = resolved.task;
    const fact = task === undefined ? undefined : (await this.facts()).fact(task.id, resolved.project.root);
    const reminder = this.checkpoints.takeReminder(session);
    const proposal = task === undefined ? undefined : await this.proposal.take(task.id, session, resolved.project.root, now);
    const upgrade = this.upgrade.text(resolved.project.root);
    const outside = task === undefined ? [] : this.checkpoints.takeOutsideQuestion(session, task.id);
    // The reminder of estimate mode, the upgrade, a proposal and the question go first; the status line gets what is left of the limit.
    const leading = [ESTIMATE_REMINDER, ...(upgrade === undefined ? [] : [upgrade]), ...(proposal === undefined ? [] : [proposal])];
    // The question takes at most half of what is left, so the status line keeps room.
    const half = Math.floor((MAX_CONTEXT_LENGTH - lengthOf(leading)) / 2);
    const question =
      task === undefined || outside.length === 0
        ? undefined
        : outsidePlanText({ task: task.id.toString(), changes: outside, session, budget: half });
    const first = [...leading, ...(question === undefined ? [] : [question])];
    const before = first.join('\n').length + 1;
    const status = sessionStartContext({
      budget: MAX_CONTEXT_LENGTH - before,
      session,
      ...(task === undefined ? {} : { task }),
      ...(fact === undefined ? {} : { fact }),
      candidates: resolved.candidates,
    });
    // The reminder of estimate mode goes first, so the length limit never cuts it.
    const lines = [
      ...first,
      status,
      ...(reminder && task === undefined ? [EXTRA_REMINDER] : []),
    ];
    return cut(lines.join('\n'));
  }
}
