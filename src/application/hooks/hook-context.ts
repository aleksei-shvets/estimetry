import type { SessionId } from '../../domain/measurement/session-id.js';
import type { TaskSummary } from '../ports/task-status-reader.js';
import { skillMention } from '../contracts/skill-mention.js';
import { cut, MAX_CONTEXT_LENGTH } from './context-limit.js';

/**
 * Texts for the agent name skills with `skillMention`: the receiver names them the way the tool calls them.
 * A mention is longer than any name it becomes, so a text cut to the limit stays within it.
 */
export const EXTRA_REMINDER = `estimetry: if the work has gone beyond the plan, record it with ${skillMention('emt-extra')}.`;

/** First line of every session start: estimates go through the protocol, never a guess (estimate mode, design §5.1). */
export const ESTIMATE_REMINDER = `estimetry: before you name an effort or a deadline for a task, run ${skillMention('emt-estimate')}.`;

const START = skillMention('emt-start');
const CLOSE = skillMention('emt-close');
const EXTRA = skillMention('emt-extra');
const NO_TASK = `estimetry: no task is in progress in this project, so the time of this session is not counted. Start one with ${START}.`;

/** The copy of the session was set up by an older estimetry (claude-code-hooks spec): the agent suggests, never runs, `emt upgrade`. */
export function upgradeText(current: string, installed: string | undefined): string {
  return (
    `estimetry: estimetry ${current} is installed, but this project was set up by ${installed ?? 'an older version'}. ` +
    'Suggest that the user runs `emt upgrade`; do not run it yourself.'
  );
}

export interface TaskFact {
  readonly minutes: number;
  /** "Most likely" of the estimate, in hours. */
  readonly likelyHours?: number;
  /** Percent of the plan done, when it can be counted. */
  readonly planDone?: number;
}

/** Status line at the start of a session (claude-code-hooks spec, "Контекст для агента"). */
export function sessionStartContext(input: {
  readonly session: SessionId;
  readonly task?: TaskSummary;
  readonly fact?: TaskFact;
  readonly candidates: readonly TaskSummary[];
  /** Characters left for this text when other lines go before it. */
  readonly budget?: number;
}): string {
  const budget = input.budget ?? MAX_CONTEXT_LENGTH;
  if (input.task) {
    const fact = input.fact;
    const progress = fact === undefined ? '' : progressText(fact.minutes, fact.likelyHours);
    const plan = fact?.planDone === undefined ? '' : `, plan ${fact.planDone}% done`;
    return cut(
      `estimetry: task ${input.task.id} "${input.task.title}"${progress}${plan}. ${EXTRA_REMINDER.replace('estimetry: if', 'If')}`,
      budget,
    );
  }
  const [only, ...others] = input.candidates;
  if (only !== undefined && others.length === 0) {
    // The command goes last and must survive the limit: a long title is shortened instead.
    const ask =
      '" is in progress in this project, but this session is not counted for it. ' +
      `Ask the user whether this session works on it; if it does, run: emt attach ${only.id} --session ${input.session.value}`;
    const head = `estimetry: task ${only.id} "`;
    const room = budget - head.length - ask.length;
    const title = only.title.length <= room ? only.title : `${only.title.slice(0, Math.max(0, room - 1))}…`;
    return cut(`${head}${title}${ask}`, budget);
  }
  if (input.candidates.length > 1) {
    // The command goes last and must survive the limit: the list of tasks is shortened instead.
    const ask = `. Ask the user which one this session serves, then run: emt attach <task> --session ${input.session.value}`;
    const head = 'estimetry: several tasks are in progress in this project: ';
    const list = shortList(
      input.candidates.map((task) => `${task.id} "${task.title}"`),
      budget - head.length - ask.length,
      ' (emt task list)',
    );
    return cut(`${head}${list}${ask}`, budget);
  }
  return NO_TASK;
}

/** Items joined with commas, as many as fit in `room`, at least one; the rest are counted (`and N more`). */
function shortList(all: readonly string[], room: number, more = ''): string {
  let shown = all.length;
  const list = () => `${all.slice(0, shown).join(', ')}${shown < all.length ? ` and ${all.length - shown} more${more}` : ''}`;
  while (shown > 1 && list().length > room) {
    shown -= 1;
  }
  return list();
}

/**
 * A change of the task was completed (task-closing spec). The agent asks; the
 * text has no ready closing command, so an agent on autopilot cannot close the task by itself.
 */
export function closeProposalText(input: {
  readonly task: string;
  readonly change: string;
  readonly completedAt: string;
  readonly planDone?: number;
  readonly unfinished: readonly string[];
}): string {
  const when = `${input.completedAt.slice(0, 10)} ${input.completedAt.slice(11, 16)} UTC`;
  const plan = [
    ...(input.planDone === undefined ? [] : [`the plan is ${input.planDone}% done`]),
    ...(input.unfinished.length === 0 ? [] : [`unfinished: ${input.unfinished.join(', ')}`]),
  ];
  return cut(
    `estimetry: change ${input.change} of task ${input.task} was completed at ${when}` +
      (plan.length === 0 ? '' : `; ${plan.join(', ')}`) +
      `. If it was the last change of the task, ask the user whether to close it (${CLOSE}); close only after they agree.`,
  );
}

/**
 * The plan of the task is 100% done by a checkpoint, though not all its changes
 * are archived (task-closing spec). No fact: a prompt does not read the journal.
 */
export function planDoneText(task: string): string {
  return cut(
    `estimetry: the plan of task ${task} is 100% done: every change of its estimate has all its checkboxes ticked, though not all are archived. ` +
      `Ask the user whether the task is finished (${CLOSE}); close only after they agree. If work goes on beyond the plan, record it with ${EXTRA}.`,
  );
}

/**
 * The session moves changes outside the plan of its task (session-binding spec,
 * "Работа вне плана задачи"). The commands go last and survive the limit: the list of changes is shortened instead.
 */
export function outsidePlanText(input: {
  readonly task: string;
  readonly changes: readonly string[];
  readonly session: SessionId;
  /** Characters left for this text when other lines go with it. */
  readonly budget?: number;
}): string {
  const budget = input.budget ?? MAX_CONTEXT_LENGTH;
  const head = 'estimetry: this session is moving change ';
  const ask =
    `, which is not in the plan of task ${input.task}. Ask the user: if it is part of ${input.task}, record it with ${EXTRA}; ` +
    `if it is separate work, start a task for it (${START}) and run: emt attach <task> --session ${input.session.value}.`;
  return cut(`${head}${shortList(input.changes, budget - head.length - ask.length)}${ask}`, budget);
}

function duration(minutes: number): string {
  const whole = Math.round(minutes);
  const hours = Math.floor(whole / 60);
  const rest = whole % 60;
  return hours === 0 ? `${rest}m` : rest === 0 ? `${hours}h` : `${hours}h ${rest}m`;
}

/** The fact so far, and against the estimate when there is one. */
function progressText(minutes: number, likelyHours: number | undefined): string {
  if (likelyHours === undefined) {
    return ` — ${duration(minutes)} so far`;
  }
  const share = Math.round((minutes / (likelyHours * 60)) * 100);
  return ` — ${duration(minutes)} of ${duration(likelyHours * 60)} (${share}%)`;
}
