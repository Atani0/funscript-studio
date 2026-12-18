import type { CurveMode, Funscript, FunscriptAction } from './types';

export const emptyScript = (): Funscript => ({ version: '1.0', actions: [], inverted: false, range: 100 });

export const sanitizeActions = (actions: FunscriptAction[], durationMs = Number.POSITIVE_INFINITY): FunscriptAction[] =>
  actions
    .filter(a=>Number.isFinite(a.at) && Number.isFinite(a.pos))
    .map(action => ({
      ...action,
      at: Math.max(0, Math.min(durationMs, Math.round(action.at))),
      pos: Math.max(0, Math.min(100, Math.round(action.pos))),
    }))
    .sort((a, b) => a.at - b.at)
    .filter((a,i,all)=>a.at!==all[i+1]?.at);

export const addAction = (actions: FunscriptAction[], action: FunscriptAction, durationMs: number): FunscriptAction[] =>
  sanitizeActions([...actions, action], durationMs);

export const deleteSelectedActions = (actions: FunscriptAction[]): FunscriptAction[] =>
  actions.filter(action => !action.selected);

export const setCurveMode = (actions: FunscriptAction[], mode: CurveMode): FunscriptAction[] =>
  actions.map(action => (action.selected ? { ...action, easing: mode } : action));

export const interpolatePos = (actions: FunscriptAction[], at: number): number => {
  if (!actions.length) return 50;
  const sorted = sanitizeActions(actions);
  if (at <= sorted[0].at) return sorted[0].pos;
  if (at >= sorted.at(-1)!.at) return sorted.at(-1)!.pos;
  const nextIndex = sorted.findIndex(action => action.at >= at);
  const previous = sorted[nextIndex - 1];
  const next = sorted[nextIndex];
  const t = (at - previous.at) / Math.max(1, next.at - previous.at);
  const mode = previous.easing ?? 'linear';
  const eased = mode === 'linear' ? t : mode === 'bezier' ? cubicEaseInOut(t) : smoothStep(t);
  return Math.round(previous.pos + (next.pos - previous.pos) * eased);
};

const smoothStep = (t: number) => t * t * (3 - 2 * t);
const cubicEaseInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
