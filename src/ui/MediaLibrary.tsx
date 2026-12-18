import {useEffect,useMemo,useRef,useState, type MouseEvent} from 'react';
import {clock,media,short,sizeLabel,type MediaItem as Item,type ShelfState} from '../app/media_catalog';
import {axisDisplayName} from '../core/axis_manager';
import type {AxisName} from '../core/types';
import {Cover,Icon,type CoverInfo} from './MediaRow';


const smart:Record<string,(m:Item)=>boolean>={
  '全部视频':()=>true,'继续观看':m=>!!m.position&&!m.finished,'最近播放':m=>!!m.last,'我的收藏':m=>!!m.favorite,
  '播放列表':m=>!!m.queue,'未观看':m=>!m.plays,'未评视频':m=>!m.score,'未评脚本':m=>!!m.axes.length&&!m.scriptScore,
  '五星作品':m=>m.score===5,'无脚本':m=>!m.axes.length,'单轴脚本':m=>m.axes.length===1,'多轴脚本':m=>m.axes.length>1,
  '值得重做':m=>m.score>=4&&(!m.axes.includes('stroke')||m.scriptScore>0&&m.scriptScore<=2),
  '待复核':m=>!!m.issues.length,'学习样本':m=>m.sample,'重复文件':m=>m.duplicate,'离线':m=>!m.online,'已隐藏':m=>!!m.hidden
};
const mainFilters=['全部视频','继续观看','最近播放','我的收藏','播放列表'];
const names=new Intl.Collator('zh-Hans-CN',{numeric:true,sensitivity:'base'});
const axisText=(item:Item)=>item.axes.map(a=>axisDisplayName(a as AxisName)).join(' / ');
const label=(item:Item)=>!item.online?'离线':item.axes.length?item.axes.length+' 轴':'无脚本';
const date=(ms:number)=>new Date(ms).toLocaleDateString('zh-CN');
const trimExt=(s:string)=>s.replace(/\.[^.]+$/,'');
type View='封面'|'详细信息'|'文件夹';
type Props={
  home:boolean;show:boolean;shelf:ShelfState;library:()=>void;
  open:(item:Item,edit?:boolean,at?:number)=>void;batch:(ids:string[])=>void;
  dataset:string;loaded?:string;closeMedia:()=>void;blocked:boolean;
};
function Preferences({items,find}:{items:Item[];find:(s:string)=>void}){
  const high=new Map<string,number>();
  let video=0,script=0,both=0;
  for(const x of items){
    if(x.score)video++;
    if(x.scriptScore)script++;
    if(x.score>=4&&x.scriptScore>=4)both++;
    if(x.score>=4)for(const tag of x.tags)high.set(tag,(high.get(tag)||0)+1);
  }
  return <section className="film-preferences"><h3>我的偏好</h3>
    <p>已评视频 <b>{video}</b> 部　 已评整稿 <b>{script}</b> 部　 双项 4 星以上 <b>{both}</b> 部</p>
    {high.size?<><span>高分影片常用标签</span>{[...high].sort((a,b)=>b[1]-a[1]).slice(0,10).map(([tag,n])=>
      <button key={tag} onClick={()=>find(tag)}>{tag} · {n}</button>)}</>:<span>给喜欢的视频打 4–5 星并添加标签，这里将汇总你常看的类型。</span>}
  </section>;
}
function Details({m,run,close,open}:{m:Item;run:ShelfState['run'];close:()=>void;open:Props['open']}){
  const [tags,tag]=useState(m.tags.join('，'));
  const [note,write]=useState(m.note);
  const [info,meta]=useState<CoverInfo>();
  const patch=(field:string,value:unknown)=>run('update',{ids:[m.id],field,value});
  return <div className="media-shade" onClick={e=>{if(e.currentTarget===e.target)close();}}>
    <section role="dialog" aria-modal="true" className="media-modal">
      <header><b>影片详情</b><button onClick={close}>关闭 ×</button></header>
      <div className="properties"><Cover path={m.path} item={m} report={meta}/>
        <div><h2>{m.name}</h2><p>{m.path}</p><p>{sizeLabel(m.size)}　{info?.width?info.width+' × '+info.height+'　'+info.fps+' fps':''}</p>
        <p>播放 {m.plays} 次　{m.last?'上次 '+date(m.last):'未播放'}</p></div></div>
      <div className="film-stars"><strong>视频评分</strong>{[1,2,3,4,5].map(n=><button key={n} title={'视频 '+n+' 星'}
        aria-pressed={n<=m.score} onClick={()=>void patch('score',n)}>★</button>)}<button onClick={()=>void patch('score',0)}>清除</button>
        <button onClick={()=>void patch('favorite',!m.favorite)}>{m.favorite?'取消收藏':'收藏'}</button></div>
      <p>最近整稿评价：{m.scriptScore?m.scriptScore+' 星':'未评分'}　{axisText(m)||'无关联脚本'}　{m.sample?'已登记样本':''}</p>
      <p>整稿分来自当前风格库最近一次评分，未必是磁盘上的版本。可进入播放器对当前稿评分。</p>
      <label>标签<input value={tags} onChange={e=>tag(e.target.value)} placeholder="多个标签用逗号分隔"/></label>
      <label>备注<textarea rows={2} value={note} maxLength={500} onChange={e=>write(e.target.value)}/></label>
      <div className="film-tools"><button className="accent" onClick={async()=>{
        if(await patch('tags',split(tags))&&await patch('note',note))close();
      }}>保存标签与备注</button><button disabled={!m.online} onClick={()=>{close();open(m);}}>打开播放</button>
      <button disabled={!m.online} onClick={()=>{close();open(m,true);}}>进入工作台</button></div>
      {!!m.issues.length&&<div className="shelf-cues"><b>结构复核 · 点击定位</b>
        {m.issues.map(c=><button key={c.axis+c.text} disabled={!m.online} onClick={()=>{close();open(m,true,c.at);}}>
          {axisDisplayName(c.axis as AxisName)}　{clock(c.at)}　{c.text}</button>)}</div>}
    </section>
  </div>;
}
const split=(s:string)=>s.split(/[,，、]/).map(t=>t.trim()).filter(Boolean);

function Row({m,detail,chosen,pick,open,inspect,more,favorite}:{
  m:Item;detail:boolean;chosen:boolean;pick:(e:MouseEvent)=>void;open:()=>void;inspect:()=>void;more:(e:MouseEvent)=>void;favorite:()=>void;
}){
  const [info,meta]=useState<CoverInfo>();
  const w=info?.width||m.width,h=info?.height||m.height;
  return <article className="shelf-entry" data-chosen={chosen} tabIndex={0} title={m.path}
    onClick={pick} onDoubleClick={open} onKeyDown={e=>{if(e.target===e.currentTarget&&e.key==='Enter')open();}}
    onContextMenu={more}>
    <div className="art"><Cover path={m.path} item={m} report={meta} hover/>
      <button className="pick" title="选中" aria-pressed={chosen}>{chosen&&<Icon name="check" size={13}/>}</button>
      <button className="start" title="播放" disabled={!m.online} onClick={e=>{e.stopPropagation();open();}}><Icon name="play" size={20}/></button></div>
    <div className="entry-name"><button onClick={e=>{if(e.shiftKey||e.ctrlKey)return;e.stopPropagation();inspect();}}
      onDoubleClick={e=>e.stopPropagation()} title={'详情 · '+m.name}>{trimExt(m.name)}</button>
      {detail&&<small>{m.path}</small>}</div>
    {detail&&<div className="tech">{sizeLabel(m.size)}<small>{h?w+' × '+h+' · '+(info?.fps||m.fps)+' fps':'—'}</small></div>}
    <aside><span className={m.axes.length&&m.online?'axis-chip':''} title={axisText(m)}>{label(m)}</span>
      {m.issues.length>0&&<em title="存在复核提示">!</em>}
      <span>影片 <b>{m.score?'★ '+m.score:'—'}</b></span>
      <span title="最近一次整稿评分">稿 <b>{m.scriptScore?'★ '+m.scriptScore:'—'}</b></span></aside>
    {detail&&<div className="tech">{m.last?date(m.last):'未播放'}<small>{m.plays} 次 · {m.finished?'已看完':clock(m.position)}</small></div>}
    <div className="entry-actions" onClick={e=>e.stopPropagation()} onDoubleClick={e=>e.stopPropagation()}>
      <button title="视频收藏" className={m.favorite?'loved':''} onClick={favorite}><Icon name="heart"/></button>
      <button title="更多操作" onClick={more}><Icon name="dots"/></button>
    </div>
  </article>;
}

export function MediaLibrary({home,show,shelf,library,open,batch,dataset,loaded,closeMedia,blocked}:Props){
  const {data,notice,task,run,tell}=shelf;
  const [filter,setFilter]=useState('全部视频'),[folder,into]=useState('');
  const [view,mode]=useState<View>(()=>localStorage.getItem('shelfView') as View||'封面');
  const [query,search]=useState('');
  const [sort,order]=useState('最近添加');
  const [page,go]=useState(0);
  const [selection,choose]=useState<string[]>([]);
  const anchor=useRef('');
  const [detail,inspect]=useState('');
  const [menu,context]=useState<{id:string;x:number;y:number}>();
  const [tagBox,tag]=useState(false),[adding,tagInput]=useState('');
  const body=useRef<HTMLDivElement>(null);
  const scroll=useRef(0);
  const [tree,toggle]=useState(false);
  const [minVideo,minV]=useState(0),[minScript,minS]=useState(0);
  const all=useMemo(()=>data.items.filter(m=>!m.hidden),[data]);
  const recent=useMemo(()=>all.filter(m=>m.last&&m.online).sort((a,b)=>b.last-a.last),[all]);
  const hero=useMemo(()=>recent.find(m=>m.position&&!m.finished)||recent[0]||all.find(m=>m.online),[recent,all]);
  const status=useMemo(()=>Object.fromEntries(Object.keys(smart).map(k=>[k,(k==='已隐藏'?data.items:all).filter(smart[k]).length])),[data,all]);
  const folders=useMemo(()=>{
    const children=new Map<string,number>();
    if(folder)for(const m of all){
      const parts=m.path.slice(folder.length).replace(/^[\\/]/,'').split(/[\\/]/);
      if(!m.path.startsWith(folder+sep(folder))||parts.length<2)continue;
      const sub=folder+sep(folder)+parts[0];
      children.set(sub,(children.get(sub)||0)+1);
    }
    return [...children].sort((a,b)=>names.compare(a[0],b[0]));
  },[all,folder]);
  function sep(root:string){return /[\\/]$/.test(root)?'':root.includes('\\')?'\\':'/';}
  const items=useMemo(()=>{
    const words=query.trim().toLowerCase().split(/\s+/);
    const rows=(filter==='已隐藏'?data.items:all).filter(m=>{
      if(view==='文件夹'&&!folder&&!query&&filter==='全部视频'&&m.root)return false;
      if(!smart[filter](m)||m.score<minVideo||m.scriptScore<minScript)return false;
      if(folder&&(!m.path.startsWith(folder+sep(folder))||view==='文件夹'&&!query&&m.path.slice(folder.length+sep(folder).length).match(/[\\/]/)))return false;
      const text=[m.path,m.note,...m.tags].join(' ').toLowerCase();
      return words.every(q=>text.includes(q));
    });
    return rows.sort((a,b)=>{
      switch(sort){
        case '列表顺序':return a.queue-b.queue;
        case '最近播放':return b.last-a.last;
        case '视频评分':return b.score-a.score;
        case '脚本评分':return b.scriptScore-a.scriptScore;
        case '大小':return b.size-a.size;
        case '文件名':return names.compare(a.name,b.name);
        case '重复分组':return a.hash.localeCompare(b.hash);
        default:return b.added-a.added;
      }
    });
  },[folder,view,query,filter,minVideo,minScript,data,all,sort]);
  function select(k:string,dir=''){
    setFilter(k);into(dir);search('');minV(0);minS(0);library();
    order(dir?'文件名':k==='最近播放'||k==='继续观看'?'最近播放':k==='播放列表'?'列表顺序':k==='重复文件'?'重复分组':'最近添加');
  }
  useEffect(()=>{go(0);choose([]);anchor.current='';scroll.current=0;body.current?.scrollTo(0,0);},[folder,query,filter,sort,view,home,minVideo,minScript]);
  useEffect(()=>{if(show)body.current?.scrollTo(0,scroll.current);else context(undefined);},[show]);
  useEffect(()=>{
    const cancel=(e:KeyboardEvent)=>{if(e.key==='Escape'){inspect('');tag(false);context(undefined);choose([]);}};
    window.addEventListener('keydown',cancel);return ()=>window.removeEventListener('keydown',cancel);
  },[]);
  useEffect(()=>{
    if(!show||home)return;
    go(p=>Math.min(p,Math.max(0,Math.ceil(items.length/60)-1)));
    const visible=new Set(items.map(x=>x.id));
    choose(ids=>ids.some(id=>!visible.has(id))?ids.filter(id=>visible.has(id)):ids);
  },[items,show,home]);
  if(!show)return null;
  const editing=data.items.find(m=>m.id===detail);
  const target=data.items.find(m=>m.id===menu?.id);
  const working=!!task||blocked;
  const shown=home?all.slice(0,12):items.slice(page*60,page*60+60);
  const ids=selection;
  const patch=(field:string,value:unknown,list=ids)=>void run('update',{ids:list,field,value}).then(ok=>{if(ok)choose([]);});
  const mutate=(action:string)=>{
    if(ids.some(id=>data.items.find(m=>m.id===id)?.path===loaded))return tell('请先点击右上方「关闭影片」，再整理正在预览的文件。');
    void run(action,{ids}).then(ok=>{if(ok)choose([]);});
  };
  const details=(id:string)=>{inspect(id);context(undefined);};
  const chooseItem=(m:Item,e:MouseEvent)=>{
    const a=items.findIndex(x=>x.id===anchor.current),b=items.indexOf(m);
    if(!home&&e.shiftKey&&a>=0){
      choose([...new Set([...ids,...items.slice(Math.min(a,b),Math.max(a,b)+1).map(x=>x.id)])]);
    }else{
      const multi=e.ctrlKey||e.metaKey||(e.target as Element).closest('.pick');
      choose(multi?ids.includes(m.id)?ids.filter(id=>id!==m.id):[...ids,m.id]:ids.length===1&&ids[0]===m.id?[]:[m.id]);
      anchor.current=m.id;
    }
  };
  const commandBar=<div className="film-tools">
    <button disabled={working} className="accent" onClick={()=>batch(ids)}>生成候选</button>
    <button disabled={working} onClick={()=>void run('audit',{ids})}>复核脚本</button>
    <button disabled={working} onClick={()=>patch('queue',1)}>加入列表</button>
    <button disabled={working} onClick={()=>tag(true)}>加标签</button>
    <button disabled={working} onClick={()=>{if(confirm('将同名脚本登记到「'+dataset+'」？仅登记，不自动训练。'))void run('sample',{ids});}}>加入样本</button>
    <button disabled={working} onClick={()=>patch('hidden',filter!=='已隐藏')}>{filter==='已隐藏'?'恢复显示':'隐藏'}</button>
    <button disabled={working} onClick={()=>mutate('move')}>移动整组</button>
    <button disabled={working} className="risk" onClick={e=>{e.stopPropagation();context({id:ids[0],x:Math.min(e.clientX,window.innerWidth-230),y:90});}}>更多…</button>
  </div>;
  const rootView=view==='文件夹'&&!folder&&!query&&filter==='全部视频'&&!home;
  const splitAt=folder.lastIndexOf(folder.includes('\\')?'\\':'/');
  const parent=folder.slice(0,splitAt===0||splitAt===2&&folder[1]===':'?splitAt+1:splitAt);
  return <div className="media-library" onClick={()=>context(undefined)}>
    <nav className="shelf-nav">
      <h4>我的空间</h4>
      {mainFilters.map((k,i)=><button key={k} aria-pressed={!home&&!folder&&k===filter} onClick={()=>select(k)}>
        <Icon name={(['library','history','play','heart','queue'] as const)[i]}/>{k}<small>{status[k]}</small></button>)}
      <h4>媒体目录<button title="添加媒体目录" disabled={working} onClick={()=>void run('add')}><Icon name="plus"/></button></h4>
      {data.roots.map(r=><div key={r.path} className="source-row">
        <button title={r.path} aria-pressed={!home&&folder===r.path} onClick={()=>select('全部视频',r.path)}><Icon name="folder"/><span>{short(r.path)||r.path}</span>{!r.online&&<small>离线</small>}</button>
        <button title="移除目录索引" disabled={working} onClick={()=>{if(confirm('停止索引并隐藏此目录下的记录？不删除磁盘文件。'))void run('removeRoot',{root:r.path}).then(ok=>{if(ok)select('全部视频');});}}>×</button>
      </div>)}
      {!data.roots.length&&<button disabled={working} onClick={()=>void run('add')}><Icon name="plus"/>添加文件夹</button>}
      <h4>智能分类</h4>
      {Object.keys(smart).slice(5).map(k=><button key={k} aria-pressed={!home&&k===filter} onClick={()=>select(k)}><span className="side-dot"/>{k}<small>{status[k]}</small></button>)}
    </nav>
    <div className="shelf-main">
      <header className="shelf-bar">
        <h2 title={folder}>{home?'首页':folder?short(folder)||folder:filter}</h2>
        <label><Icon name="search"/><input type="search" value={query} onFocus={()=>{if(home)select('全部视频');}} placeholder="搜索片名、目录、标签、备注"
          onChange={e=>search(e.target.value)}/></label>
        {loaded&&<button disabled={working} onClick={closeMedia}>关闭影片</button>}
        <button disabled={working||!data.roots.length} onClick={()=>void run('scan')} title="刷新全部目录"><Icon name="refresh"/></button>
        <button disabled={working} className="accent" onClick={()=>void run('add')}><Icon name="plus"/>添加目录</button>
      </header>
      {(task||notice)&&<div className="shelf-msg"><span title={task||notice}>{task||notice}</span>
        {task&&task!=='正在更新…'?<button onClick={()=>void media('cancel')}>取消任务</button>:<button onClick={()=>tell('')}>×</button>}</div>}
      {ids.length>0&&<div className="shelf-select"><button onClick={()=>choose([])}>×　已选 {ids.length}</button>{commandBar}</div>}
      {!home&&<div className="shelf-sort">
        <div>{(['封面','详细信息','文件夹'] as const).map(v=><button aria-pressed={v===view} key={v} onClick={()=>{mode(v);localStorage.setItem('shelfView',v);}}>{v}</button>)}</div>
        <select aria-label="排序" value={sort} onChange={e=>order(e.target.value)}>{['最近添加','最近播放','文件名','视频评分','脚本评分','大小','重复分组','列表顺序'].map(k=><option key={k}>{k}</option>)}</select>
        {['影片','脚本'].map((title,i)=><select key={title} aria-label={title+'最低评分'} value={i?minScript:minVideo} onChange={e=>(i?minS:minV)(Number(e.target.value))}>
          {[0,5,4,3,2,1].map(n=><option key={n} value={n}>{title}{n?' ≥ '+n+' 星':'评分'}</option>)}</select>)}
        <button onClick={()=>choose(shown.map(x=>x.id))}>选本页</button>
        <button disabled={working} onClick={()=>void run('duplicates').then(ok=>{if(ok)select('重复文件');})}>查重</button>
      </div>}
      <div ref={body} className="shelf-scroll" onScroll={e=>{scroll.current=e.currentTarget.scrollTop;context(undefined);}}>
        {home&&<div className={'hero'+(!hero?' first':'')}>
          {hero?<><Cover key={hero.id} path={hero.path} item={hero}/>
            <section><small>{hero.position?'继续观看　/　'+clock(hero.position):'从这里开始'}</small>
              <h1>{trimExt(hero.name)}</h1><p>{label(hero)}　·　{sizeLabel(hero.size)} {hero.score?'　·　★ '+hero.score:''}</p>
              <button className="accent" onClick={()=>open(hero)}><Icon name="play"/>{hero.position?'继续播放':'打开影片'}</button>
              <button onClick={()=>details(hero.id)}>影片详情</button></section></>:
          <><section><small>本地媒体库　/　FUNSCRIPT STUDIO</small><h1>从一个文件夹开始</h1>
            <p>保留硬盘上的目录结构，自动匹配同名多轴脚本。<br/>也可以直接拖入一部视频，单独播放。</p>
            <button className="accent" disabled={working} onClick={()=>void run('add')}><Icon name="folder"/>添加媒体目录</button></section>
            <svg className="wave-art" viewBox="0 0 360 176" fill="none" aria-hidden="true">
             {Array.from({length:33},(_,i)=><path key={i} stroke={i%6===0?'#ffce91':'#7bf3d1'} strokeOpacity={.8-i*.016} d={'M0 '+(100+i*2)+' C 80 '+(96-i*2)+' 116 '+(12+i*5)+' 170 86 S 290 '+(180-i*6)+' 360 '+(42+i*2)}/>)}
            </svg></>}
        </div>}
        {home&&<div className="quick-stats">{['全部视频','我的收藏','值得重做','待复核'].map(k=><button key={k} onClick={()=>select(k)}>{k}<strong>{status[k]}</strong></button>)}</div>}
        {home&&recent.length>0&&<><h3>最近播放</h3><div className="recents">{recent.slice(0,4).map(m=><button key={m.id} onClick={()=>open(m)}>
          <Cover path={m.path} item={m}/><span>{trimExt(m.name)}<small>{m.finished?'已看完':clock(m.position)}　/　{clock(m.duration)}</small></span></button>)}</div></>}
        {!home&&folder&&<div className="crumb">
          <button title="上一级目录" onClick={()=>select('全部视频',data.roots.some(r=>r.path===folder)?'':parent)}><Icon name="back"/></button>
          <span>{folder}</span>{view!=='文件夹'&&<button onClick={()=>toggle(!tree)}>{tree?'收起子目录':'查看子目录'}</button>}</div>}
        {!home&&(rootView||folder&&(tree||view==='文件夹'))&&!query&&<div className="folder-grid">
          {(rootView?data.roots.map(r=>[r.path,all.filter(x=>x.root===r.path).length] as const):folders).map(([path,n])=>
            <button key={path} title={path} onClick={()=>select('全部视频',path)}><Icon name="folder"/><span>{short(path)||path}</span>{n}</button>)}</div>}
        <h3>{home?'最近添加':rootView?'未归入目录的单片':items.length+' 部视频'}
          {filter==='值得重做'&&!home&&<small>影片 ≥ 4 星，缺升降稿或最近整稿评分 ≤ 2 星</small>}
          {home&&<button onClick={()=>select('全部视频')}>查看全部　›</button>}</h3>
        <div className={!home&&view==='详细信息'?'film-table':'film-grid'}>
          {shown.map(m=><Row key={m.id} m={m} detail={!home&&view==='详细信息'} chosen={ids.includes(m.id)} pick={e=>chooseItem(m,e)}
            open={()=>{if(m.online)open(m);else tell('文件离线，请连接磁盘后刷新');}} inspect={()=>details(m.id)}
            more={e=>{e.preventDefault();e.stopPropagation();if(!ids.includes(m.id))choose([m.id]);context({id:m.id,x:Math.min(e.clientX,innerWidth-226),y:Math.min(e.clientY,innerHeight-392)});}}
            favorite={()=>patch('favorite',!m.favorite,[m.id])}/>)}
        </div>
        {home&&all.length>0&&<Preferences items={all} find={s=>{select('全部视频');search(s);minV(4);}}/>}
        {!shown.length&&!rootView&&<p className="no-items">{!data.items.length?'还没有影片。添加目录，或把视频拖到这里。':'此处没有匹配的视频。'}</p>}
        {!home&&items.length>60&&<div className="pagination"><button disabled={!page} onClick={()=>{go(page-1);body.current?.scrollTo(0,0);}}>上一页</button>{page+1} / {Math.ceil(items.length/60)}<button disabled={(page+1)*60>=items.length} onClick={()=>{go(page+1);body.current?.scrollTo(0,0);}}>下一页</button></div>}
      </div>
    </div>
    {menu&&target&&<div className="shelf-context" style={{left:menu.x,top:menu.y}}>
      <button onClick={()=>details(target.id)}>影片详情 / 评分</button>
      <button disabled={!target.online} onClick={()=>open(target,true)}>在工作台打开</button>
      <button disabled={!target.online} onClick={()=>void run('reveal',{id:target.id})}>在资源管理器中显示</button>
      <hr/><button disabled={working} onClick={()=>patch('favorite',!target.favorite)}>{target.favorite?'取消收藏':'设为收藏'} · {ids.length}</button>
      <button disabled={working} onClick={()=>patch('queue',!target.queue)}>{target.queue?'移出播放列表':'加入播放列表'}</button>
      <button disabled={working} onClick={()=>void run('metadata',{ids})}>读取详情与封面</button>
      <button disabled={working} onClick={()=>patch('hidden',!target.hidden)}>{target.hidden?'恢复显示':'仅隐藏记录'}</button>
      <hr/><button disabled={working} className="risk" onClick={()=>mutate('trash')}>回收视频，保留脚本…</button>
      <button disabled={working} className="risk" onClick={()=>mutate('trashGroup')}>回收视频及关联脚本…</button>
    </div>}
    {editing&&<Details key={detail} m={editing} run={run} close={()=>inspect('')} open={open}/>}
    {tagBox&&<div className="media-shade"><div className="media-modal"><h3>批量添加标签</h3>
      <input value={adding} autoFocus placeholder="多个标签用逗号分隔" onChange={e=>tagInput(e.target.value)}/>
      <div className="film-tools"><button onClick={()=>tag(false)}>取消</button>
        <button className="accent" onClick={()=>{patch('append',split(adding));tag(false);tagInput('');}}>添加至 {ids.length} 部</button></div></div></div>}
  </div>;
}
