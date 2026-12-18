import { memo, useCallback, useEffect, useRef, useState } from 'react';
import type { LibraryCatalog } from './libraryTypes';

interface Props {
  datasetName: string;
  onDatasetChange(name: string): void;
  onStatus(message: string): void;
  onModelChange(trained: boolean): void;
}

const axes: Record<string,string> = {stroke:'升降',surge:'前后',sway:'左右',twist:'旋转',roll:'侧倾',pitch:'俯仰'};
const states: Record<string,string> = {queued:'排队中',running:'进行中',succeeded:'已完成',failed:'失败',canceled:'已取消',interrupted:'上次中断'};
const kinds: Record<string,string> = {scan:'导入样本',validate:'校验样本',analyze:'感知分析',train:'训练与索引',backup:'备份',restore:'恢复'};
const tabs = ['样本库','任务进度','训练结果','备份与说明'] as const;
const basename = (path: string) => path.split(/[\\/]/).at(-1) || path;

export const TrainingDatasetPanel = memo(function TrainingDatasetPanel({datasetName,onDatasetChange,onStatus,onModelChange}: Props) {
  const [tab,setTab]=useState<typeof tabs[number]>('样本库');
  const [catalog,setCatalog]=useState<LibraryCatalog|null>(null);
  const [error,setError]=useState('');
  const [newName,setNewName]=useState('');
  const [offset,setOffset]=useState(0);
  const [sending,setSending]=useState(false);
  const [removeId,setRemoveId]=useState('');
  const current=useRef(datasetName);current.current=datasetName;
  const handlers=useRef({onStatus,onModelChange});handlers.current={onStatus,onModelChange};
  const refresh=useCallback(async () => {
    try {
      const result=await window.desktopAPI.learningLibrary('catalog',{datasetName,offset,limit:25});
      if(current.current!==datasetName)return;
      setCatalog(result);setError('');
      handlers.current.onModelChange(Boolean(result.usableAxes?.includes('stroke')));
    } catch(e) { if(current.current===datasetName)setError(String(e)); }
  },[datasetName,offset]);
  useEffect(() => {
    let stopped=false;let timer:ReturnType<typeof setTimeout>;
    const poll=async()=>{await refresh();if(!stopped)timer=setTimeout(poll,1500);};
    void poll();return()=>{stopped=true;clearTimeout(timer);};
  },[refresh]);
  const busy=sending || Boolean(catalog?.tasks.some(t=>t.dataset===datasetName && ['queued','running'].includes(t.status)));
  const act=async(operation:()=>Promise<unknown>,message='操作完成')=>{
    setSending(true);setError('');
    try {await operation();await refresh();handlers.current.onStatus(message);}
    catch(e){setError(String(e));handlers.current.onStatus(String(e));}
    finally{setSending(false);}
  };
  const submit=(kind:string)=>act(async()=>{
    await window.desktopAPI.learningLibrary('submit',{datasetName,kind});setTab('任务进度');
  },'任务已加入本地队列');
  const scan=()=>act(async()=>{
    const folder=await window.desktopAPI.pickDirectory({title:'选择优质视频与同名脚本所在文件夹（含子文件夹）'});
    if(folder.canceled)return;
    await window.desktopAPI.learningLibrary('submit',{datasetName,kind:'scan',directory:folder.directory});setTab('任务进度');
  },'请在任务进度中查看导入结果');
  const changeDataset=(name:string)=>{setCatalog(null);setOffset(0);onDatasetChange(name);};
  return <section className="learning-card learning-workbench" aria-label="本地学习工作台">
    <div className="perception-heading"><strong>本地学习工作台</strong><span>① 添加样本 → ② 校验 → ③ 分析 / 训练 → ④ 学习增强生成</span></div>
    <div className="library-toolbar">
      <label>当前样本库 <select aria-label="当前样本库" value={datasetName} disabled={sending} onChange={e=>changeDataset(e.target.value)}>
        {(catalog?.datasets || [datasetName]).map(name=><option key={name}>{name}</option>)}
      </select></label>
      <input aria-label="新样本库名称" placeholder="新样本库名称，如 舞蹈_1" value={newName} maxLength={80} onChange={e=>setNewName(e.target.value)}/>
      <button disabled={sending || !newName.trim()} onClick={()=>void act(async()=>{
        const name=newName.trim();await window.desktopAPI.learningLibrary('create',{datasetName:name});setNewName('');changeDataset(name);
      },'已创建样本库')}>新建</button>
      <span>{catalog ? `${catalog.total} 项配对 · 训练 ${catalog.counts.train} / 验证 ${catalog.counts.validation}`:'正在读取本地数据库…'}</span>
    </div>
    <div className="library-tabs" role="tablist">{tabs.map(name=><button key={name} role="tab" aria-selected={tab===name} className={tab===name?'active':''} onClick={()=>setTab(name)}>{name}</button>)}</div>
    {error && <p className="library-error" role="alert">{error}</p>}
    {tab==='样本库' && <div className="library-page">
      <p>先准备少量你认可的「视频 + 同名脚本」。每个方向单独登记；相同内容重复导入不增加副本，文件搬家后重新扫描新文件夹即可。</p>
      <div className="library-toolbar">
        <button disabled={busy} onClick={()=>void scan()}>添加样本文件夹</button>
        <button disabled={busy || !catalog?.total} onClick={()=>void submit('validate')}>重新校验样本</button>
        <button disabled={busy || !catalog?.total} onClick={()=>void submit('analyze')}>分析感知数据</button>
        <button className="primary" disabled={busy || !catalog?.counts.train} onClick={()=>void submit('train')}>训练与建立索引</button>
      </div>
      <small>「训练与建立索引」会补做缺失或过期的感知分析。验证用途按完整视频分组，包括所有多轴及其他样本库的同一视频；验证样本不参与训练。当前尚不计算验证集效果。</small>
      <div className="library-table-wrap"><table className="library-table">
        <thead><tr><th>视频 / 脚本</th><th>方向</th><th>状态</th><th>用途（整段视频）</th><th>操作</th></tr></thead>
        <tbody>{catalog?.examples.map(ex=><tr key={ex.id}>
          <td><strong title={ex.video_path}>{basename(ex.video_path)}</strong><small title={ex.funscript_path}>{basename(ex.funscript_path)}</small></td>
          <td>{axes[ex.axis] || ex.axis}</td>
          <td>{({ready:'已校验',analyzed:'感知就绪',error:'需处理',pending:'待校验'} as Record<string,string>)[ex.status || 'pending']}<small className={ex.error?'library-error':''}>{ex.error || (ex.perception_path?'已有感知文件':'尚未分析')}</small></td>
          <td><select aria-label={basename(ex.funscript_path)+' 用途'} disabled={busy || !ex.video_hash} value={ex.split || 'train'} onChange={e=>void act(()=>window.desktopAPI.learningLibrary('split',{videoHash:ex.video_hash,split:e.target.value}), '已同步同一视频的所有分轴用途')}>
            <option value="train">训练</option><option value="validation">验证（留出）</option>
          </select></td>
          <td><button disabled={busy} onClick={()=>{if(removeId!==ex.id){setRemoveId(ex.id);return;}void act(async()=>{await window.desktopAPI.learningLibrary('remove',{datasetName,exampleId:ex.id});setRemoveId('');},'已移出样本库；原文件未删除');}}>{removeId===ex.id?'确认移出':'移出'}</button></td>
        </tr>)}</tbody>
      </table>{catalog?.total===0 && <p className="library-empty">暂无样本。添加样本只登记和校验文件，不会自动生成脚本，也不会控制设备。</p>}</div>
      <div className="library-toolbar">
        <button disabled={offset===0} onClick={()=>setOffset(Math.max(0,offset-25))}>上一页</button><span>第 {Math.floor(offset/25)+1} 页</span>
        <button disabled={!catalog || offset+25>=catalog.total} onClick={()=>setOffset(offset+25)}>下一页</button>
      </div>
    </div>}
    {tab==='任务进度' && <div className="library-page">
      <p>任务在独立本地进程中执行。取消会停止该任务的分析进程，不影响视频播放器；关闭软件后未完成任务会标记为中断，需要手动重试。</p>
      {!catalog?.tasks.length && <p className="library-empty">暂无任务</p>}
      {catalog?.tasks.map(task=><div className="library-task" key={task.id}>
        <div className="library-toolbar"><strong>{kinds[task.kind] || task.kind} · {task.dataset}</strong><span>{states[task.status] || task.status}{task.cancel_requested && task.status==='running'?'（正在停止…）':''}</span><small>{new Date(task.created*1000).toLocaleString('zh-CN')}</small>
          {['queued','running'].includes(task.status) && <button disabled={Boolean(task.cancel_requested)} onClick={()=>void act(()=>window.desktopAPI.learningLibrary('cancel',{taskId:task.id}),'已请求取消')}>取消任务</button>}
          {['failed','canceled','interrupted'].includes(task.status) && <button disabled={sending} onClick={()=>void act(()=>window.desktopAPI.learningLibrary('retry',{taskId:task.id}),'已加入重试队列')}>重试</button>}
          {typeof task.result?.datasetName==='string' && task.kind==='restore' && <button onClick={()=>changeDataset(String(task.result?.datasetName))}>打开恢复的样本库</button>}
        </div>
        <progress max={1} value={task.kind==='scan' && task.status==='running' ? undefined : task.progress}/>
        <small>{task.message} {task.status==='running' && task.kind!=='scan'?`· 阶段进度 ${Math.round(task.progress*100)}%`:''}</small>
        {task.error && <p className="library-error">{task.error}</p>}
        {task.result && <details><summary>查看任务结果</summary><pre>{JSON.stringify(task.result,null,2)}</pre></details>}
      </div>)}
      <small>仅显示最近 30 个任务。扫描总量未知时显示活动进度；音频分析阶段暂不提供逐秒百分比。</small>
    </div>}
    {tab==='训练结果' && <div className="library-page">
      <h3>{catalog?.model?'已有统计基线 / 相似片段索引':'尚未训练'}</h3>
      <p>“学习增强生成”是使用已保存的参数和相似片段生成，不是把当前脚本自动加入训练。请先导出满意的脚本，再把它与对应视频加入样本库。</p>
      {catalog?.model && <>
        {catalog.usableAxes.length<catalog.model.manifest.axes.length && <p className="library-error">部分模型文件缺失，请恢复完整备份或重新训练；缺失轴不会用于学习增强生成。</p>}
        <p>模型方向：{catalog.model.manifest.axes.map(a=>axes[a] || a).join('、')} · 训练配对 {catalog.model.manifest.training_examples ?? '旧版未记录'} · 验证配对 {catalog.model.manifest.validation_examples ?? '旧版未记录'}</p>
        {catalog.stale && <p className="library-warning">样本库在训练后发生变化，或此模型来自恢复/旧版迁移。重新校验并训练后才会使用新样本；目前保留原模型。</p>}
        <details><summary>查看统计报告（不是验证集评分）</summary><pre>{JSON.stringify(catalog.model.manifest.reports || catalog.model.manifest,null,2)}</pre></details>
        <small>当前版本 {catalog.model.run}。可在风格页做整片留出验证。个人评分不会自动变成训练样本。</small>
      </>}
      <p>上方混合生成器会使用这里选中的样本库：<strong>{datasetName}</strong>。目前编辑器的学习增强生成为升降主轴，其他轴的训练结果保留在库内。</p>
    </div>}
    {tab==='备份与说明' && <div className="library-page">
      <div className="library-toolbar">
        <button disabled={busy || !catalog} onClick={()=>void act(async()=>{const r=await window.desktopAPI.learningBackupDialog('backup',datasetName);if(!r.canceled)setTab('任务进度');},'请在任务进度查看备份结果')}>备份当前样本库</button>
        <button disabled={busy} onClick={()=>void act(async()=>{const r=await window.desktopAPI.learningBackupDialog('restore',datasetName);if(!r.canceled)setTab('任务进度');},'恢复任务已提交；现有库不会被覆盖')}>恢复为新样本库</button>
        <button onClick={()=>void act(()=>window.desktopAPI.learningHelp(),'已打开中文操作说明')}>打开中文操作说明</button>
      </div>
      <p>备份包含评分、标签、备注、样本目录、感知数据、当前模型与索引，不包含原始视频和完整原始脚本。请另外备份源文件；备份中的路径及脚本训练片段也属于私人数据，请勿随意上传。</p>
      <p>恢复会建立新样本库，不覆盖原库。换盘或搬动文件后，先扫描新文件夹（按内容指纹识别），再重新校验、分析和训练。</p>
      <details><summary>数据保存位置与版本</summary><p className="library-path">{catalog?.database}</p><p>SQLite 目录版本 1 · 训练标签 2.0。数据放在用户目录，升级或删除便携软件文件夹不会删除样本库。不要只复制正在运行中的 sqlite 文件，应使用上面的备份按钮。</p></details>
    </div>}
  </section>;
});
