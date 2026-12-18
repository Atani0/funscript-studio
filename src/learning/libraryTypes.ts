export interface LibraryExample {
  id: string; video_path: string; funscript_path: string; perception_path?: string;
  axis: string; video_hash?: string; script_hash?: string; split?: string; status?: string; error?: string;
}
export interface LibraryTask {
  id: string; kind: string; dataset: string; status: string; progress: number;
  message: string; error: string; cancel_requested: number; created: number; updated: number;
  result?: Record<string, unknown> | null;
}
export interface LibraryCatalog {
  ok: boolean; datasets: string[]; datasetName: string; revision: number;
  examples: LibraryExample[]; total: number; counts: { train: number; validation: number };
  tasks: LibraryTask[]; stale: boolean; directory: string; database: string; usableAxes: string[];
  model?: { run: string; revision: number; manifest: { axes: string[]; reports?: Record<string, unknown>; training_examples?: number; validation_examples?: number } } | null;
}
