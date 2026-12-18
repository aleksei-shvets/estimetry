import type { SessionId } from '../../domain/measurement/session-id.js';
import type { Timestamp } from '../../domain/shared/timestamp.js';
import type { Checkpoints } from './checkpoints.js';
import { cut, lengthOf, MAX_CONTEXT_LENGTH } from './context-limit.js';
import { EXTRA_REMINDER, outsidePlanText } from './hook-context.js';
import type { PendingProposal } from './pending-proposal.js';
import type { SessionTaskResult } from './session-task.js';

/**
 * The context a prompt gives the agent, if any, in this order: a proposal to
 * close the task, the question about changes outside its plan, the reminder of extra work.
 */
export class PromptContext {
  constructor(
    private readonly checkpoints: Pick<Checkpoints, 'takeReminder' | 'takeOutsideQuestion'>,
    private readonly proposal: Pick<PendingProposal, 'take'>,
  ) {}

  async text(session: SessionId, resolved: SessionTaskResult, now: Timestamp): Promise<string | undefined> {
    const task = resolved.task;
    const proposal = task === undefined ? undefined : await this.proposal.take(task.id, session, resolved.project.root, now);
    const outside = task === undefined ? [] : this.checkpoints.takeOutsideQuestion(session, task.id);
    const reminder = this.checkpoints.takeReminder(session);
    const before = proposal === undefined ? [] : [proposal];
    const after = reminder ? [EXTRA_REMINDER] : [];
    // The question gets what the proposal and the reminder leave of the limit, so neither is cut.
    const budget = MAX_CONTEXT_LENGTH - lengthOf([...before, ...after]);
    const question =
      task === undefined || outside.length === 0 ? [] : [outsidePlanText({ task: task.id.toString(), changes: outside, session, budget })];
    const lines = [...before, ...question, ...after];
    return lines.length === 0 ? undefined : cut(lines.join('\n'));
  }
}
