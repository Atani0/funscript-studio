const ts=require('typescript'),fs=require('node:fs'),io=fs.promises
const path=require('node:path'), os=require('node:os')
const {test}=require('node:test'),assert=require('node:assert/strict')
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,esModuleInterop:true,target:ts.ScriptTarget.ES2022}
}).outputText,f)
const {exportGroup}=require('../electron/script_export.ts')
const {verifyPerception}=require('../electron/perception_guard.ts')
const {ProjectHistory,ProjectSession}=require('../src/app/project_session.ts')
const {createAxisScripts}=require('../src/core/axis_manager.ts')
const {importGroup}=require('../src/app/import_group.ts')
const {serializeFunscript}=require('../src/core/funscript_parser.ts')
const source={metadata:{creator:'原作者',chapters:[1,2]},inverted:true,actions:[{at:3,pos:45},{at:3,pos:13},{at:10,pos:95}]}
const fixture=async t=>{
 const dir=await io.mkdtemp(path.join(os.tmpdir(),'studio-transaction-'))
 t.after(()=>io.rm(dir,{recursive:true,force:true}))
 return dir
}
test('empty master never overwrites existing reference; conflict versions keep original names',async t=>{
 const dir=await fixture(t),p=path.join(dir,'测试.funscript')
 await io.writeFile(p,'reference')
 await assert.rejects(exportGroup(dir,'测试',{}),/没有可导出/)
 const r=await exportGroup(dir,'测试',{pitch:source})
 assert.equal(r.files.length,1);assert.equal(await io.readFile(p,'utf8'),'reference')
 const version=await exportGroup(dir,'测试',{stroke:source,pitch:source},async conflicts=>{
  assert.equal(conflicts.length,2);return 'version'
 })
 assert.equal(path.basename(version.file),'测试.funscript')
 assert.notEqual(version.directory,dir)
 assert.equal(await io.readFile(p,'utf8'),'reference')
})
test('second publish interrupted: restore all originals and leave no mixed new files',async t=>{
 const dir=await fixture(t)
 const names=['a.funscript','a.pitch.funscript']
 for(const f of names)await io.writeFile(path.join(dir,f),'before '+f)
 let i=0
 await assert.rejects(exportGroup(dir,'a',{stroke:source,pitch:source},async()=>'replace',async(src,dst)=>{
  if(++i===2)throw Error('mock interrupt')
  await io.link(src,dst)
 }),/mock interrupt/)
 for(const f of names)assert.equal(await io.readFile(path.join(dir,f),'utf8'),'before '+f)
 const done=await exportGroup(dir,'a',{stroke:source,pitch:source},async()=>'replace')
 for(const f of names)assert.equal(await io.readFile(path.join(done.backup,f),'utf8'),'before '+f)
})
test('a racing writer and an unrecognized file must not be overwritten',async t=>{
 const dir=await fixture(t)
 const results=await Promise.allSettled(Array.from({length:3},()=>exportGroup(dir,'a',{stroke:source})))
 assert.equal(results.filter(x=>x.status==='fulfilled'&&!x.value.canceled).length,1)
 const p=path.join(dir,'a.funscript')
 await assert.rejects(exportGroup(dir,'a',{stroke:source},async()=>{await io.writeFile(p,'changed');return 'replace'}),/发生变化/)
 assert.equal(await io.readFile(p,'utf8'),'changed')
})
test('import/export agree on last duplicate, metadata, inversion; mixed groups fail atomically',async t=>{
 const inputs=['中文.funscript','中文.roll.funscript'].map(name=>({name,content:JSON.stringify(source)}))
 const original=createAxisScripts()
 assert.throws(()=>importGroup([...inputs,inputs[0]],original),/重复/)
 assert.throws(()=>importGroup([...inputs,{...inputs[0],name:'other.funscript'}],original),/同一视频/)
 assert.equal(original.stroke.actions.length,0)
 const {next}=importGroup(inputs,original)
 const saved=await exportGroup(await fixture(t),'中文',{stroke:serializeFunscript(next.stroke)})
 const result=JSON.parse(await io.readFile(saved.file,'utf8'))
 assert.deepEqual(result.metadata,source.metadata)
 assert.equal(result.inverted,true)
 assert.deepEqual(result.actions,source.actions.slice(1))
})
test('late jobs survive neither a new session nor a newer generation or manual edit',()=>{
 const s=new ProjectSession(), open=s.open(), first=s.begin('generate'),second=s.begin('generate')
 assert.equal(first.current(),false)
 s.edited();assert.equal(second.unchanged(),false)
 s.open();assert.equal(second.current(),false);assert.equal(open.current(),false)
})
test('one transaction restores all changed axes, selection alone is not an edit',()=>{
 const h=new ProjectHistory()
 const init=createAxisScripts(), {next}=importGroup(['a','a.roll'].map(n=>({name:n+'.funscript',content:JSON.stringify(source)})),init)
 assert.ok(h.commit({axis:'stroke',scripts:init},next))
 const select={...next,stroke:{...next.stroke,actions:next.stroke.actions.map(p=>({...p,selected:true}))}}
 assert.equal(h.commit({axis:'stroke',scripts:next},select),false)
 const undone=h.navigate({axis:'roll',scripts:select},false)
 assert.equal(undone.scripts,init)
 assert.deepEqual(h.navigate(undone,true).scripts,select)
})
test('perception is bound to the original video, rejects another input or modified file',async t=>{
 const dir=await fixture(t),p=path.join(dir,'1.mp4'),q=path.join(dir,'2.mp4')
 await io.writeFile(p,'123');await io.writeFile(q,'123')
 const stats=await io.stat(p,{bigint:true})
 const data={segments:[{start:0,end:100,visual:{},audio:{},interaction:{},suggested_motion:{}}],summary:{},style:{},source_fingerprint:{path:p,size:3,mtime_ns:Number(stats.mtimeNs)}}
 await verifyPerception(data,p)
 await assert.rejects(verifyPerception(data,q),/不匹配/)
 await io.writeFile(p,'new input')
 await assert.rejects(verifyPerception(data,p),/不匹配/)
})

test('group drag only changes linked unlocked axes; undo returns to the unmodified project',()=>{
 const {commitDrag}=require('../src/app/linked_edit.ts')
 const original=createAxisScripts()
 for(const name of ['stroke','pitch','roll','twist']){
   original[name].actions=[{at:100,pos:10},{at:500,pos:50},{at:900,pos:60}]
 }
 const linked={stroke:true,pitch:true,roll:true},locked={roll:true}
 const result=commitDrag(original,'stroke',[{at:100,pos:10},{at:510,pos:70},{at:900,pos:60}],
   linked,locked,1000,{from:400,to:600,time:10,pos:20})
 assert.equal(result.pitch.actions[1].pos,70)
 assert.equal(result.pitch.actions[1].at,510)
 assert.equal(result.pitch.actions[2].at,900)
 assert.equal(original.pitch.actions[1].pos,50)
 for (const name of ['roll','twist','surge','sway'])assert.deepEqual(result[name],original[name])
 const h=new ProjectHistory()
 assert.ok(h.commit({axis:'stroke',scripts:original},result))
 assert.deepEqual(h.navigate({axis:'stroke',scripts:result},false).scripts,original)
 assert.equal(h.canUndo,false)
})
test('local director edits keep boundary, metadata and unrelated keyframes intact until adoption',()=>{
 const {stage}=require('../src/app/review.ts')
 const base={metadata:{notes:'x'},inverted:true,actions:[{at:50,pos:40,easing:'bezier'},{at:100,pos:20},{at:115,pos:33},{at:200,pos:60}]}
 const copy=structuredClone(base)
 const variants=['one','two','three'].map(name=>({name,actions:[{at:0,pos:5},{at:101,pos:70},{at:101,pos:80},{at:200,pos:90}]}))
 const candidate=stage({summary:{},range:[100,200],variants},'stroke',base)
 assert.equal(candidate.blind,true)
 assert.deepEqual(candidate.variants[1].actions,[copy.actions[0],{at:101,pos:80},copy.actions[3]])
 assert.deepEqual(base,copy)
 assert.throws(()=>stage({summary:{},range:[100,200],funscript:{actions:[{at:250,pos:10}]}},'stroke',base),/区间/)
})
