import type { AxisName, FunscriptAction } from './types';

export const deviceAxes: AxisName[] = ['stroke', 'surge', 'sway', 'twist', 'roll', 'pitch'];
export const axisToTCode: Record<AxisName, string> = { stroke: 'L0', surge: 'L1', sway: 'L2', twist: 'R0', roll: 'R1', pitch: 'R2' };
export type AxisLimit = { min: number; max: number };
export type AxisLimits = Record<AxisName, AxisLimit>;
export type Positions = Partial<Record<AxisName, number>>;
export type OutputMode = 'pchip' | 'editor';
export const MIN_LIMIT_SPAN = 5;
export const UPDATE_MS = 10;
export const clamp = (value: number, min = 0, max = 100) => Math.max(min, Math.min(max, Number.isFinite(value) ? value : (min + max) / 2));
export const defaultLimits = (): AxisLimits => Object.fromEntries(deviceAxes.map(axis => [axis, { min: 20, max: 80 }])) as AxisLimits;
export function normalizeLimit(limit: AxisLimit): AxisLimit {
  let min = Math.round(clamp(limit.min, 0, 95));
  let max = Math.round(clamp(limit.max, 5, 100));
  if (max - min < MIN_LIMIT_SPAN) {
    min = Math.round(clamp((min + max) / 2 - MIN_LIMIT_SPAN / 2, 0, 95));
    max = min + MIN_LIMIT_SPAN;
  }
  return { min, max };
}
export function updateLimitEdge(current: AxisLimit, edge: keyof AxisLimit, value: number): AxisLimit {
  if (edge === 'min') { const min = clamp(value, 0, 95); return normalizeLimit({ min, max: Math.max(current.max, min + 5) }); }
  const max = clamp(value, 5, 100);
  return normalizeLimit({ min: Math.min(current.min, max - 5), max });
}
export function mapLimit(pos: number, limit: AxisLimit): number {
  const { min, max } = normalizeLimit(limit);
  return min + clamp(pos) * (max - min) / 100;
}

/** Validate once when scripts change, not in the 100 Hz loop. Last duplicate wins. */
export function prepareActions(actions: FunscriptAction[]): FunscriptAction[] {
  const sorted = actions.filter(a => Number.isFinite(a.at) && a.at >= 0 && Number.isFinite(a.pos))
    .map(a => ({ ...a, pos: clamp(a.pos) })).sort((a, b) => a.at - b.at);
  const result: FunscriptAction[] = [];
  for (const action of sorted) {
    if (result.at(-1)?.at === action.at) result[result.length - 1] = action;
    else result.push(action);
  }
  return result;
}

// Fritsch-Butland weighted harmonic slopes. MFP 1.31.3 uses flat ghost points at
// the ends, hence zero endpoint derivatives (not SciPy's default endpoint rule).
function slope(a: FunscriptAction, b: FunscriptAction, c: FunscriptAction): number {
  const h0 = b.at - a.at, h1 = c.at - b.at;
  const d0 = (b.pos - a.pos) / h0, d1 = (c.pos - b.pos) / h1;
  if (d0 * d1 <= 0) return 0;
  const w0 = 2 * h1 + h0, w1 = h1 + 2 * h0;
  return (w0 + w1) / (w0 / d0 + w1 / d1);
}
export function sampleActions(actions: FunscriptAction[], timeMs: number, mode: OutputMode): number {
  if (!actions.length) return 50;
  if (timeMs <= actions[0].at) return actions[0].pos;
  if (timeMs >= actions[actions.length - 1].at) return actions[actions.length - 1].pos;
  let low = 0, high = actions.length - 1;
  while (high - low > 1) {
    const mid = (low + high) >>> 1;
    if (actions[mid].at <= timeMs) low = mid; else high = mid;
  }
  const a = actions[low], b = actions[high], h = b.at - a.at;
  const t = clamp((timeMs - a.at) / h, 0, 1);
  if (mode === 'editor') {
    const eased = a.easing === 'smooth' ? t * t * (3 - 2 * t)
      : a.easing === 'bezier' ? (t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2) : t;
    return a.pos + (b.pos - a.pos) * eased;
  }
  const m0 = low ? slope(actions[low - 1], a, b) : 0;
  const m1 = high < actions.length - 1 ? slope(a, b, actions[high + 1]) : 0;
  return clamp((2 * t ** 3 - 3 * t ** 2 + 1) * a.pos + (t ** 3 - 2 * t ** 2 + t) * h * m0
    + (-2 * t ** 3 + 3 * t ** 2) * b.pos + (t ** 3 - t ** 2) * h * m1, Math.min(a.pos, b.pos), Math.max(a.pos, b.pos));
}
export const encodePosition = (pos: number) => Math.round(clamp(pos) / 100 * 9999);
export function encodeFrame(positions: Positions, intervalMs: number): string {
  // Per-axis suffix, separators and one newline: a complete multi-axis TCode 0.3 frame.
  const interval = Math.max(1, Math.min(50, Math.floor(intervalMs + .75)));
  const commands = deviceAxes.filter(axis => Number.isFinite(positions[axis])).map(axis =>
    `${axisToTCode[axis]}${String(encodePosition(positions[axis]!)).padStart(4, '0')}I${interval}`);
  return commands.length ? commands.join(' ') + '\n' : '';
}
