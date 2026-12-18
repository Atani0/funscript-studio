/// <reference types="vite/client" />

interface Window {
  desktopAPI: {
    deviceOpen(mode: string):Promise<{token:number;port:string}|null>;
    deviceClose(token:number):Promise<unknown>;
    deviceSend(token:number,msg:import('./app/output_scheduler').OutputMessage):void;
    onDeviceEvent(callback:(event:{token:number;type:string;data:any})=>void):()=>void;
    learningLibrary(action: string, payload: Record<string, unknown>): Promise<import('./learning/libraryTypes').LibraryCatalog & { taskId?: string }>;
    learningBackupDialog(mode: string, datasetName: string): Promise<{ canceled: boolean; taskId?: string }>;
    learningHelp(): Promise<{ ok: boolean }>;
    getPathForFile(file: File): string;
    media?(p:Record<string,unknown>):Promise<unknown>;
    scriptRating(p:Record<string,unknown>):Promise<unknown>;
    styleLibrary(p:Record<string,unknown>):Promise<import('./learning/StylePanel').StyleData>;
    studioTask(p:Record<string,unknown>):Promise<import('./app/review').TaskResult>;
    cacheStats():Promise<Record<string,number>>;
    cancelTask():Promise<void>;
    onProgress(callback:(data:{progress:number;label:string})=>void):()=>void;
    analyzeVideo(path: string, durationMs: number): Promise<import('./core/types').GeneratedScript>;
    analyzePerception(payload: Record<string, unknown>): Promise<import('./core/perceptionTypes').PerceptionAnalyzeResult>;
    generateFromPerception(payload: Record<string, unknown>): Promise<import('./core/types').GeneratedScript>;
    generateHybrid(payload: Record<string, unknown>): Promise<{ ok: boolean; funscript: import('./core/types').GeneratedScript; summary: Record<string, unknown> }>;
    learningDatasetAdd(payload: Record<string, unknown>): Promise<unknown>;
    learningDatasetScan(payload: Record<string, unknown>): Promise<unknown>;
    learningTrain(payload: Record<string, unknown>): Promise<{ ok: boolean; report?: unknown; segments?: number; examples?: number; perceptionErrors?: string[] }>;
    learningStatus(payload: Record<string, unknown>): Promise<{ ok: boolean; examples: number; trained: boolean; indexed: boolean; directory: string }>;
    learningExport(payload: Record<string, unknown>): Promise<{ canceled: boolean; file?: string; files?: string[] }>;
    learningImport(payload: Record<string, unknown>): Promise<{ canceled: boolean; imported?: string[]; directory?: string }>;
    pickDirectory(payload: Record<string, unknown>): Promise<{ canceled: boolean; directory: string }>;
    loadPerceptionFile(path: string, videoPath:string): Promise<import('./core/perceptionTypes').PerceptionTimeline>;
    savePerceptionFile(perception: unknown): Promise<{ canceled: boolean; file?: string }>;
    backendHealth(): Promise<unknown>;
    loadAppState(): Promise<unknown>;
    saveAppState(state: unknown): Promise<{ ok: boolean }>;
    pathToFileUrl(path: string): Promise<string>;
    stepFrame(path:string,ms:number,step:number):Promise<number>;
    getVideoFileInfo(path: string): Promise<{ name: string; path: string; url: string; previewPath?: string; converted?: boolean; previewReason?: string }>;
    loadSiblingScripts(path: string): Promise<Array<{ name: string; path: string; content: string }>>;
    listSiblingVideos(path: string): Promise<string[]>;
    openVideoPreview(payload: Record<string, unknown>): Promise<{ ok: boolean }>;
    sendPreviewState(payload: Record<string, unknown>): void;
    sendPreviewControl(payload: Record<string, unknown>): void;
    onPreviewState(callback: (payload: Record<string, unknown>) => void): () => void;
    onPreviewControl(callback: (payload: Record<string, unknown>) => void): () => void;
    exportScripts(payload: Record<string, unknown>): Promise<{ canceled: boolean; directory?: string; file?: string; backup?: string; files?: string[] }>;
    batchGenerateScripts(payload: Record<string, unknown>): Promise<{ canceled: boolean; directory?: string; successCount?: number; failedCount?: number; reportFile?:string; audits?:Array<{name:string;audit:import('./learning/ScriptRatings').Audit}>; skipped?:string[]; files?: string[]; failures?: Array<{ video: string; error: string }> }>;
  };
}
