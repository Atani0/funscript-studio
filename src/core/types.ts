export type AxisName = 'stroke' | 'surge' | 'sway' | 'twist' | 'roll' | 'pitch';

export interface FunscriptAction {
  at: number;
  pos: number;
  selected?: boolean;
  easing?: CurveMode;
}

export interface Funscript {
  version: string;
  actions: FunscriptAction[];
  inverted?: boolean;
  range?: number;
  metadata?: Record<string, unknown>;
}

export interface GeneratedScript extends Funscript {
  meta?: {
    engine?: string;
    stepMs?: number;
    audioEvents?: number;
    videoEvents?: number;
    peaks?: number;
  };
}

export type AxisScripts = Record<AxisName, Funscript>;

export interface VideoSource {
  name: string;
  path: string;
  url: string;
  durationMs: number;
  previewPath?: string;
  converted?: boolean;
}

export type AudioEventType = 'beat' | 'peak' | 'onset';

export interface AudioEvent {
  time: number;
  type: AudioEventType;
  strength: number;
}

export interface VideoEvent {
  time: number;
  motion: number;
  scene_change: boolean;
}

export interface MotionSample {
  time: number;
  value: number;
  audio: number;
  video: number;
  beatBoost: number;
  peak: boolean;
}

export type CurveMode = 'linear' | 'smooth' | 'bezier';

export interface AxisState {
  active: AxisName;
  locked: Record<AxisName, boolean>;
}
