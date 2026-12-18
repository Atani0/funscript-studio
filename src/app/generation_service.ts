import type { GeneratedScript } from '../core/types';

export const generateFromBackend = async (path: string, durationMs: number): Promise<GeneratedScript> => {
  const generated = await window.desktopAPI.analyzeVideo(path, durationMs);
  return {
    ...generated,
    actions: generated.actions.map(action => ({ ...action, easing: action.easing ?? 'smooth' })),
    meta: {
      ...generated.meta,
      engine: generated.meta?.engine?.startsWith('event-driven') ? generated.meta.engine : `${generated.meta?.engine ?? 'python'} + event-layer`,
    },
  };
};
