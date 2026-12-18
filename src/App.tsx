import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {useRatings,QuickRating,RatingPanel,AuditCard,type Audit} from './learning/ScriptRatings';
import {StylePanel, ClipRange, type StyleData} from './learning/StylePanel';
import {stage,type Review} from './app/review';
import {DirectorPanel} from './ui/DirectorPanel';
import {ReviewStrip} from './ui/ReviewStrip';
import { applyCurveMode } from './app/timeline_controller';
import { ProjectHistory, ProjectSession } from './app/project_session';
import { importGroup } from './app/import_group';
import { formatTime } from './app/video_controller';
import { axisDisplayName, axes, createAxisScripts, updateAxisScript } from './core/axis_manager';
import { sanitizeActions } from './core/funscript_model';
import { serializeFunscript } from './core/funscript_parser';
import { smoothActions } from './core/motion_model';
import type { PerceptionAnalyzeResult, PerceptionTimeline as PerceptionTimelineData } from './core/perceptionTypes';
import type { AxisName, AxisScripts, CurveMode, FunscriptAction, VideoSource } from './core/types';
import { PerceptionDebugPanel } from './perception/PerceptionDebugPanel';
import { PerceptionOverlay } from './perception/PerceptionOverlay';
import { PerceptionTimeline } from './perception/PerceptionTimeline';
import { HybridGeneratePanel, type HybridGenerateOptions } from './learning/HybridGeneratePanel';
import { TrainingDatasetPanel } from './learning/TrainingDatasetPanel';
import { commitDrag, type LinkedMove } from './app/linked_edit';
import { DevicePanel,type OutputView } from './ui/DevicePanel';
import {MediaLibrary} from './ui/MediaLibrary';
import {PlayQueue,Icon} from './ui/MediaRow';
import {media,useMediaCatalog,useWatchLog,type Receipt,type MediaItem} from './app/media_catalog';
import { ScriptEditor } from './ui/ScriptEditor';
import { TimelineEditor } from './ui/TimelineEditor';
import { VideoPlayer, type VideoPlayerHandle } from './ui/VideoPlayer';

const createAxisFlags = (value = false): Record<AxisName, boolean> =>
  Object.fromEntries(axes.map(name => [name, value])) as Record<AxisName, boolean>;

type PersistedState = {
  axis?: AxisName;
  zoom?: number;
  timelineViewStart?: number;
  curveMode?: CurveMode;
  locked?: Record<AxisName, boolean>;
  axisEnabled?: Record<AxisName, boolean>;
  batchMode?: string;
  learningDataset?: string;
};

type BatchPreset = { mode: string; style: string; label: string; intensifyRounds?: number; smoothRounds?: number };
type PlaybackMode = 'single' | 'folder' | 'loop' | 'shuffle';
type Page='首页'|'媒体库'|'播放器'|'工作台'|'风格库';
const pages:Page[]=['首页','媒体库','播放器','工作台','风格库'];
type PreviewMenu = { x: number; y: number } | null;
type PreviewControl = { type?: 'play' | 'pause' | 'toggle' | 'seek' | 'time' | 'importVideo' | 'previewClosed' | 'emergencyStop'; timeMs?: number; videoPath?: string };

const batchPresets: Record<string, BatchPreset> = {
  hybrid: { mode: 'hybrid', style: 'balanced', label: '混合生成' },
  beat_matched: { mode: 'hybrid', style: 'beat_matched', label: '节拍优先' },
  hybrid_plus3:{mode:'hybrid_plus3',style:'balanced',label:'混合模式 +3'},
  energetic: { mode: 'hybrid', style: 'energetic', label: '高能模式' },
};

const legacyBatchModes: Record<string, string> = {
  hybrid_plus2: 'hybrid_plus3',
};

const safeDuration = (durationMs: unknown, fallback = 10_000) =>
  typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs > 0 ? durationMs : fallback;

const clampTime = (timeMs: number, durationMs: number) =>
  Math.max(0, Math.min(safeDuration(durationMs, 1), Number.isFinite(timeMs) ? timeMs : 0));

const cloneActions = (actions: FunscriptAction[]) => actions.map(action => ({ ...action }));

const intensifyActions = (actions: FunscriptAction[], factor = 1.28): FunscriptAction[] =>
  actions.map(action => ({
    ...action,
    pos: Math.max(0, Math.min(100, Math.round(50 + (action.pos - 50) * factor))),
  }));

export default function App() {
  const videoRef = useRef<VideoPlayerHandle>(null);
  const playerCardRef = useRef<HTMLDivElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const scriptInputRef = useRef<HTMLInputElement>(null);
  const perceptionInputRef = useRef<HTMLInputElement>(null);
  const restoredRef = useRef(false);
  const previewStateRef = useRef<Record<string, unknown> | null>(null);
  const previewActiveRef = useRef(false);

  const [video, setVideo] = useState<VideoSource>();
  const [videoRevision,bumpVideo]=useState(0);
  const [scripts, setScripts] = useState<AxisScripts>(createAxisScripts);
  const session = useRef(new ProjectSession()).current;
  const history = useRef(new ProjectHistory()).current;
  const [draft,setDraft]=useState<{axis:AxisName;actions:FunscriptAction[]}|null>(null);
  const [opening,setOpening]=useState(false);
  const [autoplay,setAutoplay]=useState(false);
  const [axis, setAxis] = useState<AxisName>('stroke');
  const [locked, setLocked] = useState<Record<AxisName, boolean>>(() => createAxisFlags(false));
  const [axisEnabled, setAxisEnabled] = useState<Record<AxisName, boolean>>(() => createAxisFlags(true));
  const [curveMode, setCurveMode] = useState<CurveMode>('smooth');
  const [currentTimeMs, setCurrentTimeMs] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [playbackMode, setPlaybackMode] = useState<PlaybackMode>('single');
  const [folderVideos, setFolderVideos] = useState<string[]>([]);
  const [previewMenu, setPreviewMenu] = useState<PreviewMenu>(null);
  const [zoom, setZoom] = useState(1);
  const [timelineViewStart, setTimelineViewStart] = useState(0);
  const [batchMode, setBatchMode] = useState('hybrid');
  const [batchCustomStyle, setBatchCustomStyle] = useState('balanced');
  const [batchCustomIntensify, setBatchCustomIntensify] = useState(2);
  const [batchCustomSmooth, setBatchCustomSmooth] = useState(1);
  const [analyzing, setAnalyzing] = useState(false);
  const [perceptionAnalyzing, setPerceptionAnalyzing] = useState(false);
  const [perception, setPerception] = useState<PerceptionTimelineData | null>(null);
  const [hybridSummary, setHybridSummary] = useState<Record<string, unknown> | null>(null);
  const [learnedTrained, setLearnedTrained] = useState(false);
  const [learningDataset, setLearningDataset] = useState('default');
  const [overlayEnabled, setOverlayEnabled] = useState(false);
  const [page,setPage]=useState<Page>(()=>window.desktopAPI.media?'首页':'工作台');
  const browsing=page==='首页'||page==='媒体库';
  const [savedQueue,setSavedQueue]=useState(false);
  const [receipt,remember]=useState<Receipt>();
  const [batchIds,batchPick]=useState<string[]>();
  const [dirty,markDirty]=useState(false);
  const [idle,setIdle]=useState(false);
  const idleTimer=useRef(0);
  const jumpTo=useRef(0);
  const [fold,foldTo]=useState(()=>localStorage.getItem('studio.fold')==='1');
  const [layout,setLayout]=useState(()=>{
    const value=localStorage.getItem('studio.playLayout');
    return value==='观影'||value==='精修'?value:'六轨';
  });
  const [dock,setDock]=useState(layout==='观影'?'':'编辑');
  const [output,setOutput]=useState<OutputView>();
  const [linked,setLinked]=useState(()=>createAxisFlags());
  const [rate,setRate]=useState(1);
  const [previewSize,setPreviewSize]=useState({w:340,h:0});
  const compact=fold&&axis==='stroke'&&layout!=='观影';
  const priorAxis=useRef<AxisName>('stroke');
  function changeFold(){
    if(review&&axis!=='stroke')return setStatus('先完成当前候选预览');
    if(layout==='观影')setLayout('六轨');
    setDraft(null);
    setPreviewSize(prev=>({...prev,h:0}));
    localStorage.setItem('studio.fold',compact?'0':'1');
    if(!compact){priorAxis.current=axis;setAxis('stroke');}
    else if(!review)setAxis(priorAxis.current);
    foldTo(!compact);
  }
  const layoutTools=<div className="layout-picker" role="group" aria-label="工作区布局">
    {['观影','六轨','精修'].map((name,i)=><button key={name} aria-pressed={layout===name}
      title={['收起侧栏和时间轴，保留播放控制','紧凑显示全部轨道','加大曲线编辑区域'][i]}
      onClick={()=>{
        if(name!=='观影'){foldTo(false);localStorage.setItem('studio.fold','0');}
        setLayout(name);localStorage.setItem('studio.playLayout',name);
        setPreviewSize({w:340,h:0});
        if(name==='观影')setDock('');
        else if(!dock&&page!=='播放器')setDock('编辑');
      }}>{name}</button>)}
  </div>;
  const stop=()=>{window.dispatchEvent(new Event('studio-stop'));videoRef.current?.pause();setStatus('已请求停止输出与播放');};
  const [review,setReview]=useState<Review|null>(null);
  const [progress,progressTo]=useState({label:'',progress:0});
  const [busy,busyTo]=useState(false);
  const [styleRef,pickStyle]=useState('');
  const [styleData,showStyle]=useState<StyleData>({favorites:[],history:[]});
  const [clip,setClip]=useState<[number,number]>([0,0]);
  const [ratingClip,setRatingClip]=useState<[number,number]>([0,0]);
  const baseline=useRef(scripts);
  const baselineTime=useRef(performance.now());
  const styleTicket=useRef(0);
  async function styleRequest(action:string,payload:Record<string,unknown>={}){
    const token=++styleTicket.current;
    try{
      const data=await window.desktopAPI.styleLibrary({datasetName:learningDataset,action,...payload});
      if(styleTicket.current===token)showStyle(data);
      if(action==='delete'&&payload.id===styleRef)pickStyle('');
      if(action==='evaluate')setStatus('完成整片留出验证 · 统计误差不等于实际体验');
      if(payload.kind==='favorite'||payload.kind==='edit')setStatus('已写入本地风格库');
    }catch(e){if(action!=='list')setStatus('风格记录失败：'+String(e));}
  }
  useEffect(()=>{
    showStyle({favorites:[],history:[]});
    void styleRequest('list');
  },[learningDataset]);
  useEffect(()=>pickStyle(''),[axis,learningDataset,video?.url]);
  useEffect(()=>{
    const end=Math.round(video?.durationMs||0);
    setClip([0,end]);setRatingClip([0,end]);
  },[video?.url,video?.durationMs]);
  const [cache,setCache]=useState('');
  const [batchAudit,setBatchAudit]=useState<{name:string;audit:Audit}[]>([]);
  const [batchReport,setBatchReport]=useState('');
  useEffect(()=>window.desktopAPI.onProgress?.(progressTo),[]);
  const [status, setStatus] = useState('准备就绪');

  const shelf=useMediaCatalog(learningDataset,browsing,setStatus);
  const endWatch=useWatchLog(receipt,playing,currentTimeMs,video?.durationMs||0);
  const byPath=useMemo(()=>new Map(shelf.data.items.map(x=>[x.path,x])),[shelf.data]);
  const listed=useMemo(()=>shelf.data.items.filter(x=>x.queue&&!x.hidden).sort((a,b)=>a.queue-b.queue).map(x=>x.path),[shelf.data]);
  const queue=savedQueue?listed:folderVideos;
  const loadedItem=video&&byPath.get(video.path);
  function wake(){
    setIdle(false);clearTimeout(idleTimer.current);
    if(playing&&page==='播放器')idleTimer.current=window.setTimeout(()=>setIdle(true),2800);
  }
  useEffect(()=>{wake();return ()=>clearTimeout(idleTimer.current);},[playing,page]);
  function visit(next:Page){
    if(opening)return;
    if(next==='首页'||next==='媒体库'){
      if(review||busy)return setStatus('请先完成当前任务或候选预览');
      window.dispatchEvent(new Event('studio-suspend'));
      videoRef.current?.pause();setPlaying(false);setPreviewMenu(null);
    }else if(next==='播放器'){
      setDock('');
    }else setDock(next==='风格库'?'风格':'编辑');
    setPage(next);
  }
  function closeMedia(){
    if(!canLeave())return;
    stop();session.open();setVideo(undefined);remember(undefined);setPlaying(false);
    setFolderVideos([]);setScripts(createAxisScripts());setPerception(null);setCurrentTimeMs(0);
    history.clear();markDirty(false);setDraft(null);setReview(null);
  }
  function canLeave(){
    if(review||opening||busy){setStatus('请先结束任务、载入或候选预览');return false;}
    return !dirty||confirm('当前脚本有未导出的更改，确定放弃并切换影片？');
  }
  const ratings=useRatings({dataset:learningDataset,video,scripts,axis,clip:ratingClip,perception,
    disabled:opening||!!draft||!!review,notify:setStatus});
  const reviewing=review?.axis===axis;
  const staged=reviewing&&!review.original?review.variants[review.selected].actions:undefined;
  const currentScript = draft?.axis===axis ? {...scripts[axis],actions:draft.actions}:scripts[axis];
  const effectiveDurationMs = safeDuration(video?.durationMs, Math.max(10_000,...axes.map(a=>scripts[a].actions.at(-1)?.at??0)));

  useEffect(() => () => {
    if (video?.url?.startsWith('blob:')) URL.revokeObjectURL(video.url);
  }, [video?.url]);

  useEffect(() => {
    void window.desktopAPI.loadAppState().then(raw => {
      const state = raw as PersistedState | null;
      if (restoredRef.current) return;
      restoredRef.current = true;
      if (state?.axis) setAxis(state.axis);
      if (state?.learningDataset) setLearningDataset(state.learningDataset);
      if (typeof state?.zoom === 'number' && Number.isFinite(state.zoom)) setZoom(state.zoom);
      if (typeof state?.timelineViewStart === 'number' && Number.isFinite(state.timelineViewStart)) setTimelineViewStart(state.timelineViewStart);
      if (state?.curveMode) setCurveMode(state.curveMode);
      if (state?.locked) setLocked(state.locked);
      if (state?.axisEnabled) setAxisEnabled({ ...createAxisFlags(true), ...state.axisEnabled });
      if (state?.batchMode && legacyBatchModes[state.batchMode]) setBatchMode(legacyBatchModes[state.batchMode]);
      else if (state?.batchMode && (state.batchMode === 'custom' || batchPresets[state.batchMode])) setBatchMode(state.batchMode);
      if (!session.id) setStatus('已打开空白项目');
    });
  }, []);

  useEffect(() => {
    if (!restoredRef.current) return;
    const timer = window.setTimeout(() => {
      void window.desktopAPI.saveAppState({ axis, zoom, timelineViewStart, curveMode, locked, axisEnabled, batchMode, learningDataset });
    }, 500);
    return () => window.clearTimeout(timer);
  }, [axis, zoom, timelineViewStart, curveMode, locked, axisEnabled, batchMode, learningDataset]);

  useEffect(() => {
    setLearnedTrained(false);
    let active = true;
    void window.desktopAPI.learningStatus({ datasetName: learningDataset })
      .then(result => { if (active) setLearnedTrained(Boolean(result?.trained)); })
      .catch(() => { if (active) setLearnedTrained(false); });
    return () => { active = false; };
  }, [learningDataset]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (browsing)return;
      if (event.target instanceof Element && event.target.closest('.learning-workbench,select,.rating-panel,.quick-rating,.layout-picker,.play-queue,.page-tabs')) return;
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
      const key = event.key.toLowerCase();
      if (event.code === 'Space') {
        event.preventDefault();
        videoRef.current?.toggle();
      }
      if (event.code === 'ArrowLeft') videoRef.current?.step(event.shiftKey ? -10 : -1);
      if (event.code === 'ArrowRight') videoRef.current?.step(event.shiftKey ? 10 : 1);
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && key === 'z') {
        event.preventDefault();
        undo();
      }
      if ((event.ctrlKey || event.metaKey) && (key === 'y' || (event.shiftKey && key === 'z'))) {
        event.preventDefault();
        redo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const publish = (next: AxisScripts, focus:AxisName=axis) => {
    if(history.commit({scripts,axis:focus},next)){session.edited();markDirty(true);}
    setDraft(null);
    setScripts(next);
    setAxis(focus);
  };
  const applyActions = (actions:FunscriptAction[],commit:boolean,move?:LinkedMove) => {
    if(review)return setStatus('先采用或舍弃预览稿');
    if(locked[axis])return setStatus('先解除本轨编辑锁');
    if(!commit){setDraft({axis,actions});return;}
    publish(commitDrag(scripts,axis,actions,linked,locked,effectiveDurationMs,move));
  };
  const navigate = (forward:boolean)=>{
    if(review)return;
    const state=history.navigate({scripts,axis},forward);
    if(!state)return;
    session.edited();markDirty(true);
    setDraft(null);setScripts(state.scripts);setAxis(state.axis);
  };
  const undo=()=>navigate(false);
  const redo=()=>navigate(true);

  const openVideoPicker = () => videoInputRef.current?.click();

  const startPreviewResize = (mode: 'right' | 'bottom' | 'corner', event: ReactPointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const r=playerCardRef.current?.getBoundingClientRect();if(!r)return;
    const onMove=(e:PointerEvent)=>{
      setPreviewSize(prev=>({
        w:mode==='bottom'?prev.w:Math.max(330,Math.min(window.innerWidth*.52,window.innerWidth-e.clientX-14)),
        h:mode==='right'?prev.h:Math.max(172,e.clientY-r.top+46)
      }));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      document.body.classList.remove('resizing-preview');
    };
    document.body.classList.add('resizing-preview');
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  useEffect(()=>{
    if(video?.durationMs&&!opening&&jumpTo.current>0){
      const target=jumpTo.current;
      jumpTo.current=0;
      if(target<video.durationMs)videoRef.current?.seek(target);
    }
    if(autoplay && video?.durationMs && !opening) {
      setAutoplay(false);
      videoRef.current?.play();
    }
  },[video?.durationMs,autoplay,opening]);

  const openVideoPath = async (filePath:string, playAfter=false, blob?:File, target?:Page, start?:number) => {
    if(!canLeave())return;
    const next=target||(browsing?'播放器':page);
    window.dispatchEvent(new Event('studio-suspend'));
    if(busy)void window.desktopAPI.cancelTask();
    setReview(null);
    const ticket=session.open();
    videoRef.current?.pause();
    setOpening(true);setLinked(createAxisFlags());
    setPlaying(false);
    setAnalyzing(false);
    setPerceptionAnalyzing(false);
    setAutoplay(false);
    setDraft(null);
    setStatus('正在检查视频和同名脚本…');
    try {
      const info=blob ? {path:'',name:blob.name,url:URL.createObjectURL(blob),converted:false,previewReason:''}
                      : await window.desktopAPI.getVideoFileInfo(filePath);
      if(!ticket.current())return;
      const [siblings,list,entry]=filePath ? await Promise.allSettled([window.desktopAPI.loadSiblingScripts(filePath),
        window.desktopAPI.listSiblingVideos(filePath),window.desktopAPI.media?media<Receipt>('touch',{path:filePath}):Promise.resolve(undefined)]) : [] as const;
      if(!ticket.current())return;
      let loaded=createAxisScripts(),focus:AxisName='stroke',warning='',count=0;
      try {
        if(siblings?.status==='rejected')throw siblings.reason;
        if(siblings?.value.length){
          const group=importGroup(siblings.value,loaded,info.name.replace(/\.[^.]+$/,''));
          loaded=group.next;
          focus=group.changed[0];
          count=group.changed.length;
        }
      } catch(e){warning='同名脚本无法载入：'+String(e);}
      const record=entry?.status==='fulfilled'?entry.value:undefined;
      remember(record);
      jumpTo.current=start??(record&&!record.finished?record.position:0);
      markDirty(false);
      if(record)void shelf.refresh();
      if(target||browsing)visitLoaded(next);
      history.clear();
      bumpVideo(n=>n+1);
      setVideo({...info,durationMs:0});
      setFolderVideos(list?.status==='fulfilled'?list.value:[]);
      baseline.current=loaded;baselineTime.current=performance.now();
      setScripts(loaded);setAxis(fold&&layout!=='观影'?'stroke':focus);setDraft(null);
      setTimelineViewStart(0);setCurrentTimeMs(0);
      setPerception(null);setHybridSummary(null);setOverlayEnabled(false);
      setStatus(warning || '已载入 '+info.name+' · '+count+' 条同名轨道'+(info.converted?' · 本地兼容预览':''));
      setAutoplay(playAfter && !warning);
    } catch(e) {
      if(ticket.current())setStatus('视频准备失败：'+String(e));
    } finally {if(ticket.current())setOpening(false);}
  };
  function visitLoaded(next:Page){
    setPage(next);
    if(next==='播放器')setDock('');
    else if(next==='工作台')setDock('编辑');
  }
  const openFilm=(item:MediaItem,edit=false,at?:number)=>{
    if(!item.online)return shelf.tell('文件离线，请连接磁盘后刷新');
    const next=edit?'工作台':'播放器';
    if(item.path===video?.path){
      visit(next);
      if(at!==undefined)seek(at);
      if(!edit&&!output?.active)videoRef.current?.play();
      return;
    }
    void openVideoPath(item.path,!edit&&!output?.active,undefined,next,at);
  };
  const importVideo = (file:File)=>{
    const path=window.desktopAPI.getPathForFile(file);
    void openVideoPath(path,false,path?undefined:file);
  };
  const importScripts = async (files: File[]) => {
    if(!files.length || opening||review||busy)return;
    const ticket=session.begin('import');
    try {
      const items=await Promise.all(files.map(async file=>({name:file.name,content:await file.text()})));
      if(!ticket.current())return;
      if(!ticket.unchanged())return setStatus('导入期间曲线已修改，已保留修改，请重新导入');
      const {next,changed}=importGroup(items,scripts,video?.name.replace(/\.[^.]+$/,''));
      if(changed.some(key=>locked[key]))throw new Error('包含已锁定轨道，请先解锁');
      for(const a of changed)baseline.current={...baseline.current,[a]:next[a]};
      baselineTime.current=performance.now();
      publish(next,changed[0]);
      setStatus('已导入 '+changed.length+' 条轨道，可撤销');
    } catch(e){ if(ticket.current())setStatus('脚本未导入：'+String(e)); }
  };

  const runTask=async(kind:'quick'|'hybrid'|'analyze'|'director',options:Record<string,unknown>={})=>{
    if(!video?.path||!video.durationMs||busy||opening||review)return setStatus('请先载入视频或完成上一项预览');
    const name=kind==='quick'?'stroke':axis;
    if(kind!=='analyze'&&locked[name])return setStatus('请先解除编辑锁');
    const ticket=session.begin('work');
    busyTo(true);progressTo({progress:0,label:'准备任务'});
    setAnalyzing(kind!=='analyze');setPerceptionAnalyzing(kind==='analyze');
    try{
      const result=await window.desktopAPI.studioTask({...options,kind,...(kind==='director'||kind==='hybrid'&&options.mode==='hybrid'?{styleRef,datasetName:learningDataset}:{}),videoPath:video.path,
        durationMs:Math.round(video.durationMs),axis:name,perceptionPath:kind==='analyze'?'':perception?.perceptionPath});
      if(!ticket.current())return;
      if(result.perceptionPath&&result.perceptionPath!==perception?.perceptionPath){
        const data=await window.desktopAPI.loadPerceptionFile(result.perceptionPath,video.path);
        if(!ticket.current())return;
        setPerception({...data,id:result.id,perceptionPath:result.perceptionPath});
      }
      if(kind==='analyze'){
        setStatus('分析完成 · '+(result.summary.poseAvailable?'有可用姿态':'无可靠姿态，使用局部运动及音频'));
        return;
      }
      if(!ticket.unchanged())return setStatus('任务运行期间轨道已修改，已丢弃旧结果');
      const candidate=stage(result,name,scripts[name]);
      window.dispatchEvent(new Event('studio-review'));
      videoRef.current?.pause();
      setDraft(null);setReview(candidate);setAxis(name);
      if(candidate.range){
        const [a,b]=candidate.range;seek(a);
        setZoom(Math.max(1,effectiveDurationMs/(b-a)));setTimelineViewStart(a);
      }
      setHybridSummary(result.summary);
      setStatus(result.summary.fallbackReason?'降级为预览稿，请确认原因：'+String(result.summary.fallbackReason):'已生成预览稿，点击采用后才会修改脚本');
    }catch(error){if(ticket.current())setStatus('任务未完成：'+String(error));}
    finally{busyTo(false);setAnalyzing(false);setPerceptionAnalyzing(false);}
  };
  const generate=()=>runTask('quick');
  const analyzePerception=()=>runTask('analyze');
  const finishReview=(accept:boolean)=>{
    if(!review)return;
    const name=review.axis;
    if(accept&&(locked[name]||scripts[name]!==review.base))return setStatus('原轨已修改或锁定，不能采用');
    const selected=review.variants[review.selected];
    if(video?.path)void styleRequest('record',{kind:accept?'accept':'reject',axis:name,
      videoPath:video.path,start:review.range?.[0]??0,end:review.range?.[1]??Math.ceil(video.durationMs)+1,
      label:selected.name,after:selected.actions,seconds:(performance.now()-review.started)/1000,
      alternatives:review.variants.map(v=>({name:v.name,metrics:v.metrics})),blind:review.blind&&!review.everRevealed});
    if(accept){
      baseline.current={...baseline.current,[name]:{...review.base,actions:selected.actions}};
      baselineTime.current=performance.now();
      window.dispatchEvent(new Event('studio-suspend'));
      videoRef.current?.pause();
      publish(updateAxisScript(scripts,name,{...review.base,actions:review.variants[review.selected].actions}),name);
    }
    setReview(null);setStatus(accept?'已采用 '+review.variants[review.selected].name+' · 可撤销，原文件未修改':'已舍弃候选，保留原稿');
  };

  const importPerception = async (file: File) => {
    if(!video?.path || opening)return setStatus('请先导入视频');
    if(busy||review)return setStatus('请先完成当前任务');
    const task=session.begin('perception');
    setPerceptionAnalyzing(false);
    try {
      const path = window.desktopAPI.getPathForFile(file);
      const loaded = await window.desktopAPI.loadPerceptionFile(path,video.path) as PerceptionTimelineData;
      if(!task.current())return;
      setPerception({ ...loaded, perceptionPath: path });
      setOverlayEnabled(true);
      setStatus(`已导入感知数据：${file.name}`);
    } catch (error) {
      if(task.current())setStatus(error instanceof Error ? error.message : '感知数据导入失败');
    }
  };

  const exportPerception = async () => {
    if (!perception) return;
    const result = await window.desktopAPI.savePerceptionFile(perception);
    setStatus(result.canceled ? '已取消导出感知数据' : `已导出感知数据：${result.file}`);
  };

  const generateHybrid=(opts:HybridGenerateOptions)=>runTask('hybrid',{...opts});

  const exportAll = async () => {
    if(review)return setStatus('请先采用候选或舍弃，当前仍是原稿');
    if (!video?.path) {
      setStatus('请先导入视频，脚本会导出到视频所在文件夹');
      return;
    }
    const payload = {
      baseName: video.name,
      videoPath: video.path,
      scripts: Object.fromEntries(axes.map(name => [name, serializeFunscript(scripts[name])])),
    };
    try {
    const done=session.begin('export');
    const result = await window.desktopAPI.exportScripts(payload);
    if(!result.canceled&&done.unchanged()){
      markDirty(false);
      if(window.desktopAPI.media)void media('touch',{path:video.path}).then(shelf.refresh).catch(()=>{});
    }
    setStatus(result.canceled ? '已取消导出' : `已导出脚本：${result.file ?? result.directory}${result.backup?" · 原稿备份："+result.backup:""}`);
    }catch(e){setStatus("导出未完成："+String(e));}
  };

  const batchGenerate = async () => {
    const preset: BatchPreset | null = batchMode === 'custom'
      ? {
          mode: 'hybrid',
          style: batchCustomStyle,
          label: `自定义（${batchCustomStyle} · 加剧${batchCustomIntensify} · 平滑${batchCustomSmooth}）`,
          intensifyRounds: batchCustomIntensify,
          smoothRounds: batchCustomSmooth,
        }
      : (batchPresets[batchMode] ?? batchPresets.hybrid);
    if (!preset) {
      setStatus('批量生成已取消：模式无效');
      return;
    }
    setBatchAudit([]);setBatchReport('');
    setAnalyzing(true);
    busyTo(true);progressTo({progress:0,label:"选择文件夹"});
    setStatus(`正在打开文件夹选择器：${preset.label}`);
    try {
      const result = await window.desktopAPI.batchGenerateScripts({...preset,mediaIds:batchIds});
      if(result.successCount&&!batchIds&&shelf.data.roots.length)void shelf.run('scan',{},true);
      setBatchAudit(result.audits??[]);
      setBatchReport([result.reportFile?'报告：'+result.reportFile:'', '跳过已有：'+(result.skipped?.length??0),...(result.failures??[]).map(f=>f.video+'：'+f.error)].join('\n'));
      if (result.canceled) {
        setStatus('已取消批量生成；已完成的文件保留。重选文件夹将跳过已有文件');
      } else {
        setStatus(`批量生成完成：成功 ${result.successCount ?? 0} 个，失败 ${result.failedCount ?? 0} 个 · ${result.directory ?? ''}`);
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : '批量生成失败');
    } finally {
      busyTo(false);setAnalyzing(false);
    }
  };

  const applyMode = (mode: CurveMode) => {
    setCurveMode(mode);
    const keys=currentScript.actions;
    applyActions(keys.some(a=>a.selected)?applyCurveMode(keys,mode):keys.map(k=>({...k,easing:mode})),true);
  };

  const seek = useCallback((ms: number) => {
    const next = clampTime(ms, effectiveDurationMs);
    setCurrentTimeMs(next);
    videoRef.current?.seek(next);
  }, [effectiveDurationMs]);

  useEffect(() => {
    previewStateRef.current = video ? {
      videoPath: video.path,
      videoUrl: video.url,
      currentTimeMs,
      durationMs: effectiveDurationMs,
      playing,
    } : null;
  }, [video, currentTimeMs, effectiveDurationMs, playing]);

  useEffect(() => {
    const dispose = window.desktopAPI.onPreviewControl((payload: Record<string, unknown>) => {
      const control = payload as PreviewControl;
      if (control.type === 'emergencyStop') { window.dispatchEvent(new Event('studio-stop'));videoRef.current?.pause();return; }
      if (control.type === 'previewClosed') {
        previewActiveRef.current = false;
        return;
      }
      if (browsing&&['play','toggle','seek'].includes(control.type||''))return;
      if (control.type === 'seek' && typeof control.timeMs === 'number') {
        seek(control.timeMs);
        return;
      }
      if (control.type === 'importVideo' && typeof control.videoPath === 'string') {
        void openVideoPath(control.videoPath,false,undefined,browsing?'工作台':undefined);
        return;
      }
      if (control.type === 'play') {
        setPlaying(true);
        videoRef.current?.play();
        return;
      }
      if (control.type === 'pause') {
        setPlaying(false);
        videoRef.current?.pause();
        return;
      }
      if (control.type === 'toggle') {
        videoRef.current?.toggle();
      }
    });
    return dispose;
  });

  useEffect(() => {
    let frame = 0;
    const pushPreviewState = () => {
      if (previewActiveRef.current && previewStateRef.current) {
        // Read the authoritative media element, not a React render one or two frames behind.
        window.desktopAPI.sendPreviewState({ ...previewStateRef.current, ...videoRef.current?.snapshot() });
      }
      frame = requestAnimationFrame(pushPreviewState);
    };
    frame = requestAnimationFrame(pushPreviewState);
    return () => cancelAnimationFrame(frame);
  }, []);

  const openPreview = async (fullscreen: boolean) => {
    setPreviewMenu(null);
    if (!video?.path) {
      setStatus('请先导入视频');
      return;
    }
    try {
      await window.desktopAPI.openVideoPreview({
        videoPath: video.path,
        fullscreen,
        currentTimeMs,
      });
      previewActiveRef.current = true;
      setStatus(fullscreen ? '已打开全屏视频预览窗口' : '已打开窗口化视频预览');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : '打开视频预览失败');
    }
  };

  const changeVideo=(delta:number,auto=false)=>{
    const files=queue.filter(path=>byPath.get(path)?.online!==0);
    if(!video||!files.length)return;
    const index=files.indexOf(video.path);
    let i=index+delta;
    if(auto&&playbackMode==='shuffle'&&files.length>1)i=(Math.max(0,index)+1+Math.floor(Math.random()*(files.length-1)))%files.length;
    if(!files[i])return setStatus('已经到达播放列表边界');
    void openVideoPath(files[i],true,undefined,undefined,0);
  };
  const playNextInFolder = () => {
    endWatch();
    if(dirty||review||busy||browsing||playbackMode==='single')return;
    if(playbackMode==='loop'){seek(0);videoRef.current?.play();return;}
    changeVideo(1,true);
  };
  // Playback time changes every frame. Keep the queue stable until its data changes.
  const queueAction=useRef<(file:string)=>void>(()=>{});
  queueAction.current=path=>{
    if(path===video?.path)videoRef.current?.play();
    else void openVideoPath(path,true);
  };
  const queueView=useMemo(()=><PlayQueue paths={queue} items={byPath} current={video?.path} kind={savedQueue} change={setSavedQueue}
    remove={item=>void shelf.run('update',{ids:[item.id],field:'queue',value:false})}
    play={path=>queueAction.current(path)}/>,[queue,byPath,video?.path,savedQueue,shelf.run]);
  const full=()=>{if(document.fullscreenElement)void document.exitFullscreen();
    else void playerCardRef.current?.requestFullscreen().catch(()=>setStatus('无法进入全屏'));};

  return (
    <main className="app studio" data-page={page} data-idle={idle&&playing} onMouseMove={wake} onClick={() => setPreviewMenu(null)}
      onDragOver={e=>{if(browsing)e.preventDefault();}} onDrop={e=>{
        if(!browsing)return;
        e.preventDefault();
        const file=Array.from(e.dataTransfer.files).find(f=>/\.(mp4|mkv|webm|mov|avi|m4v|flv|ts|m2ts|mts|vob|mpg|mpeg|wmv|asf)$/i.test(f.name));
        if(file)importVideo(file);
      }}>
      <header className="topbar">
        <div className="brand">
          <img className="logo" src={import.meta.env.BASE_URL + 'studio-icon.svg'} alt="" />
          <div>
            <strong>Funscript Studio</strong>
            <span>个人版　/　6.0</span>
          </div>
        </div>
        <nav className="page-tabs">{pages.map(k=><button key={k} aria-current={page===k?'page':undefined} onClick={()=>visit(k)}>{k}</button>)}</nav>
        <div className="top-actions">
          <input ref={videoInputRef} hidden type="file" accept="video/*,.mkv,.webm,.mov,.avi,.m4v,.flv,.ts,.m2ts,.mts,.vob,.mpg,.mpeg,.wmv,.asf" onChange={event => {
            const file = event.target.files?.[0];
            if (file) importVideo(file);
            event.target.value = '';
          }} />
          <input ref={scriptInputRef} hidden type="file" multiple accept=".funscript,application/json" onChange={event => {
            const files = Array.from(event.target.files ?? []);
            if (files.length) void importScripts(files);
            event.target.value = '';
          }} />
          <input ref={perceptionInputRef} hidden type="file" accept=".json,application/json" onChange={event => {
            const file = event.target.files?.[0];
            if (file) void importPerception(file);
            event.target.value = '';
          }} />
          <button className="output-indicator" onClick={()=>{if(browsing)setPage('播放器');setDock('输出');}}><i className={output?.active?'online':''}/>{output?.active?(output.type==='simulation'?'模拟输出':output.device)+(output.sync?' · 同步':' · 待命'):'仅预览'}</button>
          <button className="button secondary" title="选择本地视频" onClick={openVideoPicker}>导入视频</button>
          <button hidden={browsing||page==='播放器'} className="button secondary" disabled={!!review} onClick={() => scriptInputRef.current?.click()}>导入脚本</button>
          <button hidden={browsing||page==='播放器'} className="button export" onClick={() => void exportAll()}>导出脚本</button>

          <button className="button batch" onClick={()=>{batchPick(undefined);setPage('工作台');setDock(!browsing&&dock==='批量'?'编辑':'批量');}}>批量生成</button>
          <button className="button halt" onClick={stop} title="停止输出并暂停播放（Esc 可立即断开）">■　停止</button>
        </div>
      </header>
      {review&&<ReviewStrip data={review} change={setReview} accept={()=>finishReview(true)} reject={()=>finishReview(false)} locked={locked[review.axis]}/>}
      {busy&&<div className="review-strip"><progress max={1} value={progress.progress}/><span>{Math.round(progress.progress*100)}%　{progress.label}</span>
         <button onClick={()=>void window.desktopAPI.cancelTask()}>取消任务</button></div>}
      <MediaLibrary show={browsing} home={page==='首页'} shelf={shelf} library={()=>visit('媒体库')}
        open={openFilm} dataset={learningDataset} loaded={video?.path} closeMedia={closeMedia} blocked={busy||opening||!!review}
        batch={ids=>{batchPick(ids);setPage('工作台');setDock('批量');}}/>
      <div className="desk" hidden={browsing} data-fold={compact} data-layout={layout} style={{'--panel':previewSize.w+'px','--split':previewSize.h?previewSize.h+'px':undefined} as React.CSSProperties}>
        <div className={'monitors'+(dock?'':' wide')}>
          <div
            ref={playerCardRef}
            className="player-card resizable-player"

          >
            <div className="video-stage">
              <VideoPlayer
                key={videoRevision}
                onFullscreen={page==='播放器'?full:undefined}
                ref={videoRef}
                src={video?.url}
                playing={playing}
                onPlayingChange={setPlaying}
                onTime={ms => setCurrentTimeMs(clampTime(ms, effectiveDurationMs))}
                onDuration={durationMs => setVideo(previous => previous ? { ...previous, durationMs: safeDuration(durationMs, 0) } : previous)}
                file={video?.previewPath||video?.path} rate={rate} notify={setStatus}
                onImportVideo={openVideoPicker}
                onVideoFileDrop={importVideo}
                onVideoContextMenu={(x, y) => setPreviewMenu({ x, y })}
                onEndedPlayback={playNextInFolder}
              />
              {page==='播放器'&&video&&<div className="film-hud"><b>{video.name}</b>
                {loadedItem&&<><button title="收藏视频" className={loadedItem.favorite?'loved':''} onClick={()=>void shelf.run('update',{ids:[loadedItem.id],field:'favorite',value:!loadedItem.favorite})}><Icon name="heart"/></button>
                <span>影片</span>{[1,2,3,4,5].map(n=><button key={n} aria-pressed={n<=loadedItem.score} title={'影片 '+n+' 星'} onClick={()=>void shelf.run('update',{ids:[loadedItem.id],field:'score',value:n})}>★</button>)}</>}
                <button title="设备与输出" onClick={()=>setDock('输出')}>输出</button></div>}
              <PerceptionOverlay perception={perception} currentTimeMs={currentTimeMs} enabled={overlayEnabled} />
              <button
                className="resize-handle resize-handle-right"
                type="button"
                title="左右拖动调整预览窗口宽度"
                onPointerDown={event => startPreviewResize('right', event)}
              />
              <button
                className="resize-handle resize-handle-bottom"
                type="button"
                title="上下拖动调整预览窗口高度"
                onPointerDown={event => startPreviewResize('bottom', event)}
              />
              <button
                className="resize-handle resize-handle-corner"
                type="button"
                title="拖动同时调整预览窗口宽度和高度"
                onPointerDown={event => startPreviewResize('corner', event)}
              />
            </div>
            <div className="transport">
              {page==='播放器'&&<button title="上一部" onClick={()=>changeVideo(-1)}>⏮</button>}
              <button className="frame-button" onClick={() => videoRef.current?.step(-1)}>◀|</button>
              <button className="play" onClick={() => videoRef.current?.toggle()}>{playing ? '暂停' : '播放'}</button>
              <button className="frame-button" onClick={() => videoRef.current?.step(1)}>|▶</button>
              {page==='播放器'&&<button title="下一部" onClick={()=>changeVideo(1)}>⏭</button>}
              <select className="playback-mode" aria-label="播放方式" value={playbackMode} onChange={e=>setPlaybackMode(e.target.value as PlaybackMode)}>
                <option value="single">单个停止</option><option value="folder">{savedQueue?'列表顺播':'文件夹顺播'}</option>
                <option value="loop">单片循环</option><option value="shuffle">随机播放</option>
              </select>
              <button className="queue-toggle" title="播放列表" onClick={()=>setDock(dock==='列表'?'':'列表')}><Icon name="queue" size={17}/></button>
              <button className="full-toggle" title="全屏" onClick={full}><Icon name="expand"/></button>
              <span className="transport-time">{formatTime(currentTimeMs)} / {formatTime(video?.durationMs ?? 0)}</span>
              <select aria-label="播放倍速" value={rate} onChange={e=>setRate(+e.target.value)}>{[0.25,0.5,0.75,1,1.25,1.5,2].map(n=><option key={n} value={n}>{n}×</option>)}</select>
              <input
                type="range"
                min="0"
                max={effectiveDurationMs}
                value={clampTime(currentTimeMs, effectiveDurationMs)}
                onChange={event => seek(Number(event.target.value))}
              />
            </div>
          </div>


          <div className="dock" hidden={!dock}>
            <nav>{(page==='播放器'?['列表','输出','评价']:['编辑','输出','评价','生成','风格','导演']).map(item=><button key={item} aria-selected={dock===item} onClick={()=>setDock(item)}>{item}</button>)}
              <button title="折叠检查器" onClick={()=>setDock('')}>›</button>
            </nav>
            {dock==='列表'&&<div className="dock-body queue-body">
              {queueView}
            </div>}
            <div inert={!!review} className="dock-body edit-area" hidden={dock!=='编辑'}>
        <ScriptEditor key={axis} locked={locked[axis]} title={axisDisplayName(axis)}
          actions={staged||currentScript.actions}
          currentTimeMs={currentTimeMs}
          curveMode={curveMode}
          canUndo={history.canUndo}
          canRedo={history.canRedo}
          onUndo={undo}
          onRedo={redo}
          onCurveMode={applyMode}
          onSmooth={() => applyActions(smoothActions(currentScript.actions), true)}
          onIntensify={() => applyActions(intensifyActions(currentScript.actions), true)}
          onChange={actions => applyActions(actions, true)}
          onSeek={seek}
        />

            </div>
            <div className="dock-body" hidden={dock!=='输出'}>
          <DevicePanel reviewing={!!review} onOutputChange={setOutput}
            scripts={scripts}
            enabledAxes={axisEnabled}
            onToggleAxis={target=>setAxisEnabled(prev=>({...prev,[target]:!prev[target]}))}
            getClock={() => {
              const snapshot = videoRef.current?.snapshot();
              return !browsing && !opening && !review && snapshot && snapshot.source === video?.url ? snapshot : null;
            }}
          />


            </div>
            <div className="dock-body" hidden={dock!=='评价'}>
              <RatingPanel state={ratings} dataset={learningDataset} axis={axis} seek={seek}
                range={<>
                  <ClipRange key={video?.url} range={ratingClip} onSet={setRatingClip} now={currentTimeMs} duration={Math.round(video?.durationMs||0)}/>
                  <button type="button" disabled={!video?.durationMs||currentTimeMs<=0}
                    title="固定播放头之前最多 15 秒，之后可修改起点和终点"
                    onClick={()=>{
                      const end=Math.round(Math.min(videoRef.current?.snapshot()?.currentTimeMs??currentTimeMs,video?.durationMs||0));
                      setRatingClip([Math.max(0,end-15000),end]);
                    }}>刚才 15 秒</button>
                </>}/>
            </div>
            <div className="dock-body" hidden={dock!=='生成'}>
          {styleRef&&<p className="evidence">个人风格已选 · 适用于普通混合生成，不与旧模板叠加</p>}
          <HybridGeneratePanel
            datasetName={learningDataset}
            disabled={!video || busy || !!review}
            trained={learnedTrained}
            onGenerate={generateHybrid}
            summary={hybridSummary}
          />
          <div className="quick-generate-panel">
            <button className="button quick" disabled={!video || !safeDuration(video.durationMs, 0) || busy || !!review} onClick={() => void generate()}>
              {analyzing ? '生成中…' : '快速生成（不推荐）'}
            </button>
            <span>基础音视频节奏生成，只生成主轴；推荐优先使用下方混合生成。</span>
          </div>

          {perception&&<p className="evidence">{(perception.summary as any).poseAvailable?'姿态可用':'无可靠姿态 · 不推测骨架'}　{(perception.summary as any).axisEvidence?.[axis]?.source}<br/>{perception.errors?.join('、')}</p>}
          <PerceptionTimeline
            perception={perception}
            currentTimeMs={currentTimeMs}
            onSeek={seek}
          />

          <PerceptionDebugPanel
            perception={perception}
            currentTimeMs={currentTimeMs}
            analyzing={perceptionAnalyzing}
            onAnalyze={() => void analyzePerception()}
            onImport={() => perceptionInputRef.current?.click()}
            onExport={() => void exportPerception()}
            onToggleOverlay={() => setOverlayEnabled(previous => !previous)}
            overlayEnabled={overlayEnabled}
          />




            </div>
            <div className="dock-body" hidden={dock!=='风格'}>
          <StylePanel visible={dock==='风格'} dataset={learningDataset} axis={axis} data={styleData} value={styleRef} select={pickStyle}
            disabled={!video||!!review||busy||!currentScript.actions.length}
            action={async(kind,params={})=>{
              if(kind==='delete'||kind==='evaluate')return styleRequest(kind,params);
              if(!video||clip[0]>=clip[1])return setStatus('请选有效区间');
              await styleRequest('record',{...params,kind,axis,videoPath:video.path,before:baseline.current[axis].actions,
                after:scripts[axis].actions,start:clip[0],end:clip[1]+1,seconds:(performance.now()-baselineTime.current)/1000});
            }}
            range={<ClipRange range={clip} onSet={setClip} now={currentTimeMs} duration={Math.round(video?.durationMs||0)}/>}>
          <TrainingDatasetPanel
            datasetName={learningDataset}
            onDatasetChange={setLearningDataset}
            onStatus={setStatus}
            onModelChange={setLearnedTrained}
          />
          </StylePanel>



            </div>
            <div className="dock-body batch-view" hidden={dock!=='批量'}>
              <h3>批量生成脚本</h3><p>选择模式后指定文件夹。已有同名脚本会跳过。</p>
          <select
            className="batch-mode-select"
            value={batchMode}
            disabled={busy || !!review}
            title="批量生成模式"
            onChange={event => setBatchMode(event.target.value)}
          >
            <option value="hybrid">混合生成</option>
            <option value="beat_matched">节拍优先</option>
            <option value="energetic">高能模式 +2</option>
            <option value="hybrid_plus3">混合模式 +3</option>
            <option value="custom">自定义模式</option>
          </select>
          {batchMode === 'custom' ? (
            <span className="batch-custom">
              <select
                value={batchCustomStyle}
                disabled={analyzing || perceptionAnalyzing}
                title="自定义风格"
                onChange={event => setBatchCustomStyle(event.target.value)}
              >
                <option value="balanced">均衡</option>
                <option value="beat_matched">节拍优先</option>
                <option value="energetic">高能</option>
                <option value="smooth">平滑</option>
              </select>
              <label title="加剧次数（0-5）">
                加剧
                <input
                  type="number"
                  min={0}
                  max={5}
                  value={batchCustomIntensify}
                  onChange={event => setBatchCustomIntensify(Math.max(0, Math.min(5, Number(event.target.value) || 0)))}
                />
              </label>
              <label title="平滑次数（0-5）">
                平滑
                <input
                  type="number"
                  min={0}
                  max={5}
                  value={batchCustomSmooth}
                  onChange={event => setBatchCustomSmooth(Math.max(0, Math.min(5, Number(event.target.value) || 0)))}
                />
              </label>
            </span>
          ) : null}
          {batchIds&&<p>已选 {batchIds.length} 部。请选择独立的候选输出目录，已存在的稿件将跳过。<button onClick={()=>batchPick(undefined)}>改选目录</button></p>}
          <button className="button batch" disabled={busy||!!review||opening} onClick={() => void batchGenerate()}>批量生成脚本</button><pre>{batchReport}</pre>
          {!!batchAudit.length&&<div className="choice-panel">
            <h3>技术复核 · {batchAudit.filter(x=>x.audit.cues.length).length} / {batchAudit.length} 份有提示</h3>
            <p>仅检查结构和节奏线索，不代替你的评分。完整结果随批量报告保存。</p>
            {batchAudit.filter(x=>x.audit.cues.length).slice(0,20).map(x=>
              <AuditCard key={x.name} name={x.name} report={x.audit}/>)}
          </div>}

            </div>
            <div className="dock-body" hidden={dock!=='导演'}>
              <DirectorPanel key={video?.url||'blank'} disabled={axis!=='stroke'||!video||busy||!!review}
                range={<ClipRange range={clip} onSet={setClip} now={currentTimeMs} duration={Math.round(video?.durationMs||0)}/>}
                usingStyle={!!styleRef} seek={seek} review={review} notify={setStatus}
                run={proposal=>void runTask('director',{proposal,range:clip})}/>
            </div>
          </div>
          {!dock&&<button className="unfold" onClick={()=>setDock(page==='播放器'?'列表':'编辑')}>{page==='播放器'?'‹ 播放列表':'‹ 侧栏'}</button>}
        </div>
          <TimelineEditor
            compact={compact} onCompact={changeFold} disabled={browsing} layout={layout} tools={layoutTools} rating={<QuickRating state={ratings} open={()=>setDock('评价')}/>}
            reference={staged?scripts[axis].actions:undefined}
            actions={staged||currentScript.actions}
            durationMs={effectiveDurationMs}
            currentTimeMs={clampTime(currentTimeMs, effectiveDurationMs)}
            zoom={zoom}
            viewStartMs={timelineViewStart}
            curveMode={curveMode}
            onZoom={setZoom}
            onViewStart={setTimelineViewStart}
            onSeek={seek}
            active={axis} scripts={scripts} output={output} linked={linked} enabled={axisEnabled} locked={review?createAxisFlags(true):locked}
            onFocus={name=>{if(review)return;setDraft(null);setAxis(name);}}
            onLock={name=>!review&&setLocked(s=>({...s,[name]:!s[name]}))}
            onLink={name=>setLinked(s=>({...s,[name]:!s[name]}))}
            key={'-'+(video?.url||'')}
            onCancel={()=>setDraft(null)}
            onPreview={actions => applyActions(actions, false)}
            onCommit={(actions,move)=>applyActions(actions,true,move)}
            onDeleteSelected={() => applyActions(currentScript.actions.filter(action => !action.selected), true)}
          />

      </div>
      {previewMenu ? (
        <div
          className="preview-context-menu"
          style={{ left: previewMenu.x, top: previewMenu.y }}
          onClick={event => event.stopPropagation()}
        >
          <button type="button" onClick={() => void openPreview(false)}>窗口化视频预览</button>
          <button type="button" onClick={() => void openPreview(true)}>全屏视频预览</button>
        </div>
      ) : null}

      <footer className="statusbar">
        <span className={(analyzing || perceptionAnalyzing) ? 'status-dot busy' : 'status-dot'} />
        <span>{status}</span>
        <div className="status-spacer" />
        <button title={cache} onClick={async()=>{const info=await window.desktopAPI.cacheStats();const message=Object.entries(info).map(([label,size])=>label+' '+(size/1048576).toFixed(1)+' MB').join(' · ');setCache(message);setStatus(message);}}>缓存用量</button>
        <button disabled={!currentScript.actions.length} onClick={() => applyActions(currentScript.actions.map(action => ({ ...action, selected: false })), true)}>清除选择</button>
        <span>{video?.name ?? '未选择视频'}</span>
      </footer>
    </main>
  );
}
