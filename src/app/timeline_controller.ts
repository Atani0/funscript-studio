import { addAction, deleteSelectedActions, sanitizeActions, setCurveMode } from '../core/funscript_model';
import type { CurveMode, FunscriptAction } from '../core/types';

export interface TimelineHistory {
  past: FunscriptAction[][];
  present: FunscriptAction[];
  future: FunscriptAction[][];
}

export const createTimelineHistory = (actions: FunscriptAction[] = []): TimelineHistory => ({
  past: [],
  present: sanitizeActions(actions),
  future: [],
});

export const commitTimeline = (history: TimelineHistory, actions: FunscriptAction[]): TimelineHistory => ({
  past: [...history.past, history.present].slice(-80),
  present: sanitizeActions(actions),
  future: [],
});

export const replaceTimeline = (history: TimelineHistory, actions: FunscriptAction[]): TimelineHistory => ({
  ...history,
  present: sanitizeActions(actions),
});

export const undoTimeline = (history: TimelineHistory): TimelineHistory => {
  const previous = history.past.at(-1);
  if (!previous) return history;
  return {
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future].slice(0, 80),
  };
};

export const redoTimeline = (history: TimelineHistory): TimelineHistory => {
  const next = history.future[0];
  if (!next) return history;
  return {
    past: [...history.past, history.present].slice(-80),
    present: next,
    future: history.future.slice(1),
  };
};

export const selectAction = (
  actions: FunscriptAction[],
  index: number,
  additive = false,
): FunscriptAction[] => actions.map((action, itemIndex) => ({
  ...action,
  selected: additive ? Boolean(action.selected || itemIndex === index) : itemIndex === index,
}));

export const boxSelectActions = (
  actions: FunscriptAction[],
  startMs: number,
  endMs: number,
  minPos: number,
  maxPos: number,
  additive = false,
): FunscriptAction[] => {
  const left = Math.min(startMs, endMs);
  const right = Math.max(startMs, endMs);
  const bottom = Math.min(minPos, maxPos);
  const top = Math.max(minPos, maxPos);
  return actions.map(action => {
    const inside = action.at >= left && action.at <= right && action.pos >= bottom && action.pos <= top;
    return { ...action, selected: additive ? Boolean(action.selected || inside) : inside };
  });
};

export const moveSelectedActions = (
  actions: FunscriptAction[],
  deltaMs: number,
  deltaPos: number,
  durationMs: number,
  moveTime = true,
): FunscriptAction[] => sanitizeActions(actions.map(action => {
  if (!action.selected) return action;
  return {
    ...action,
    at: moveTime ? action.at + deltaMs : action.at,
    pos: action.pos + deltaPos,
  };
}), durationMs);

export const timelineCommands = {
  add: addAction,
  deleteSelected: deleteSelectedActions,
  setCurveMode,
};

export const applyCurveMode = (actions: FunscriptAction[], mode: CurveMode): FunscriptAction[] =>
  setCurveMode(actions, mode);
