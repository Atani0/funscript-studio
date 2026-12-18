// Types only. No listeners or capture permissions are registered by Studio 5.x.
export type FutureSource='game-event'|'live-stream'|'window'|'camera'|'speech'|'text'|'narration';
export type PlaybackIntent={kind:'play'|'pause'|'resume'|'stop'|'seek';clipId:string;timeMs:number};
export interface SourceAdapter {
  readonly source:FutureSource;
  readonly permissions:'disabled'|'simulation';
  read(signal:AbortSignal):AsyncIterable<Readonly<{stamp:number;intent:PlaybackIntent}>>;
  close():Promise<void>;
}

// Future boundary: observations may inform an editorial draft, never actuators.
// Intentionally no provider, event loop, capture or runtime permission in 6.0.
export interface TimedObservation {
  readonly source:FutureSource;
  readonly streamId:string;
  readonly timeMs:number;
  readonly validUntilMs:number;
  readonly confidence:number;
  readonly features:Readonly<Record<string,number>>;
}
export interface DraftProvider {
  readonly permissions:'disabled'|'simulation';
  propose(observations:readonly TimedObservation[],signal:AbortSignal):
    Promise<ReadonlyArray<Readonly<{startMs:number;endMs:number;emphasis:number;reason:string}>>>;
}

