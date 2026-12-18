export type VideoStyle = 'live_action' | 'anime_2d' | 'animation_3d' | 'mixed' | 'unknown';
export type ShotType = 'full_body' | 'upper_body' | 'lower_body' | 'hand_closeup' | 'torso_closeup' | 'face_closeup' | 'wide_scene' | 'unknown';

export interface PerceptionSegment {
  validity?: {audio: boolean; visual: boolean; pose: boolean; interaction: boolean};
  provenance?: Record<string, string>;
  start: number;
  end: number;
  style: VideoStyle;
  shot_type: ShotType;
  confidence: number;
  visual: {
    motion_intensity: number;
    body_motion_overall: number;
    upper_body_motion: number;
    lower_body_motion: number;
    hand_motion: number;
    leg_motion: number;
    hip_motion: number;
    torso_motion: number;
    scene_change: boolean;
  };
  interaction: {
    person_count: number;
    interaction_intensity: number;
    proximity: number;
    sync_motion: number;
    contact_likelihood: number;
  };
  audio: {
    mode: string;
    beat_strength: number;
    onset_strength: number;
    transient_strength: number;
    clap_likelihood: number;
    tempo_confidence: number;
  };
  suggested_motion: {
    intensity: number;
    rhythm_density: number;
    smoothness: number;
    accent: number;
  };
  explain?: string[];
}

export interface PerceptionTimeline {
  id?: string;
  perceptionPath?: string;
  version: string;
  extractor_version?: string;
  duration: number;
  style: { style: VideoStyle; confidence: number; reason: string };
  summary: {
    duration: number;
    style: VideoStyle;
    avgMotion: number;
    avgInteraction: number;
    audioMode: string;
    confidence: number;
  };
  segments: PerceptionSegment[];
  raw?: Record<string, unknown>;
  errors?: string[];
}

export interface PerceptionAnalyzeResult {
  ok: boolean;
  id: string;
  perceptionPath: string;
  summary: PerceptionTimeline['summary'];
}
