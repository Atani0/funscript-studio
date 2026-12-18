import type { FunscriptAction } from './types';

export const smoothActions = (actions: FunscriptAction[], alpha = 0.35): FunscriptAction[] => {
  if (!actions.length) return [];
  let value = actions[0].pos;
  return actions.map(action => {
    value = alpha * action.pos + (1 - alpha) * value;
    return { ...action, pos: Math.round(value) };
  });
};

export const clampAction = (action: FunscriptAction, durationMs: number): FunscriptAction => ({
  ...action,
  at: Math.max(0, Math.min(durationMs, Math.round(action.at))),
  pos: Math.max(0, Math.min(100, Math.round(action.pos)))
});
