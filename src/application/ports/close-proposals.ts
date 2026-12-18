import type { SessionId } from '../../domain/measurement/session-id.js';
import type { ProjectId } from '../../domain/project/project-id.js';
import type { Timestamp } from '../../domain/shared/timestamp.js';
import type { TaskId } from '../../domain/task/task-id.js';

/** A change of the task was completed: the agent should ask whether to close the task. */
export interface ChangeCompletedProposal {
  readonly kind: 'change-completed';
  readonly change: string;
  /** The project of the change; absent in proposals written before it was recorded. */
  readonly project?: ProjectId;
  readonly completedAt: Timestamp;
  /** The session the completion was noticed in; it gets the proposal first. */
  readonly session: SessionId;
}

/** The plan of the task is 100% done by a checkpoint, though not all its changes are archived. */
export interface PlanDoneProposal {
  readonly kind: 'plan-done';
  /** When the checkpoint showed the plan done. */
  readonly completedAt: Timestamp;
  /** The session of that checkpoint; it gets the proposal first. */
  readonly session: SessionId;
}

/** What the agent is to ask about; a file written before kinds were kept is a completed change. */
export type CloseProposal = ChangeCompletedProposal | PlanDoneProposal;

/**
 * `progress/<task>.proposal.yaml`: one pending proposal per task, of either
 * kind, handed out exactly once. Written by the receiver of hooks when it notices a
 * completion or a done plan, taken on a prompt or session start, removed at closing and reopening.
 */
export interface CloseProposals {
  /** Replaces a pending proposal: the latest completion or done plan is the one to ask about. */
  put(task: TaskId, proposal: CloseProposal): void;
  peek(task: TaskId): CloseProposal | undefined;
  /** Takes the proposal atomically; undefined when there is none or another hook took it first. */
  take(task: TaskId): CloseProposal | undefined;
  remove(task: TaskId): void;
}
