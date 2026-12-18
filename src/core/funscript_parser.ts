import type { Funscript, FunscriptAction } from './types';

import {sanitizeActions} from './funscript_model';

const cleanAction = (action: unknown): FunscriptAction | null => {
  if (!action || typeof action !== 'object') return null;
  const raw = action as Record<string, unknown>;
  const at = Math.round(Number(raw.at));
  const pos = Math.round(Number(raw.pos));
  if (!Number.isFinite(at) || !Number.isFinite(pos) || at < 0) return null;
  const easing = raw.easing === 'smooth' || raw.easing === 'bezier' || raw.easing === 'linear' ? raw.easing : undefined;
  return { at, pos: Math.max(0, Math.min(100, pos)), easing };
};

export const parseFunscript = (text: string): Funscript => {
  const parsed = JSON.parse(text.replace(/^\uFEFF/, '')) as Record<string, unknown>;
  if (!Array.isArray(parsed.actions)) throw new Error('Invalid funscript: actions must be an array.');
  const actions = parsed.actions
    .map(cleanAction)
    .filter((action): action is FunscriptAction => action !== null)
    .sort((a, b) => a.at - b.at);
  return {
    version: typeof parsed.version === 'string' ? parsed.version : '1.0',
    actions: sanitizeActions(actions),
    metadata: parsed.metadata && typeof parsed.metadata==='object' ? parsed.metadata as Record<string, unknown> : {},
    inverted: parsed.inverted===true,
    range: Number.isFinite(Number(parsed.range)) ? Number(parsed.range) : 100
  };
};

export const serializeFunscript = (script: Funscript): Funscript => ({
  version: script.version || '1.0',
  inverted: script.inverted ?? false,
  range: script.range ?? 100,
  metadata: script.metadata ?? {},
  actions: sanitizeActions(script.actions)
    .map(({ at, pos, easing }) => ({
      at: Math.max(0, Math.round(at)),
      pos: Math.max(0, Math.min(100, Math.round(pos))),
      // easing 是编辑器扩展字段；标准 funscript 播放器会忽略未知键，保留它可让导出再导入不丢曲线模式。
      ...(easing ? { easing } : {}),
    }))
    .sort((a, b) => a.at - b.at)
});
