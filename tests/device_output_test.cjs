const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, filename);
const { test } = require('node:test');
const assert = require('node:assert/strict');
const core = require('../src/core/device_output.ts');
const { DeviceController, LatestFrameWriter } = require('../src/app/device_controller.ts');
const { drainSerialInput } = require('../src/app/serial_input.ts');
const { deviceAxes: axes, sampleActions, prepareActions, mapLimit, defaultLimits, encodeFrame } = core;
const settle = () => new Promise(resolve => setImmediate(resolve));
const points = data => data.map(([at, pos]) => ({ at, pos }));
const scripts = actions => Object.fromEntries(axes.map(axis => [axis, { version: '1.0', actions: actions[axis] || [] }]));
const enabled = () => Object.fromEntries(axes.map(axis => [axis, true]));
function fixture(actions, writerFunction) {
  let now = 0;
  const writes = [];
  const writer = new LatestFrameWriter(writerFunction || (async text => { writes.push(text); }), () => now);
  const controller = new DeviceController(writer);
  const config = { scripts: scripts(actions), enabled: enabled(), limits: defaultLimits(), mode: 'pchip', sync: true };
  controller.configure(config, now);
  return { writer, controller, config, writes,
    async tick(timeMs, playing = true, wall = timeMs, extra = {}) { now = wall; controller.tick({ currentTimeMs: timeMs, playing, source: 'fixture', ...extra }, now); await settle(); },
    setNow(value) { now = value; },
  };
}

test('PCHIP against MultiFunPlayer 1.31.3.0 reference values', () => {
  const cases = [
    [[[0,0],[100,25],[400,75],[1000,100]],175,40.53648399014779],
    [[[0,10],[100,90],[200,20]],25,22.5],
    [[[0,10],[100,90],[200,20],[400,80]],140,65.36],
    [[[0,50],[100,50],[300,50],[700,50]],150,50],
    [[[0,0],[100,25],[400,75],[1000,100]],300,63.46013501185915],
    [[[0,20],[300,80],[900,10]],600,45],
  ];
  for (const [data, time, expected] of cases) assert.ok(Math.abs(sampleActions(points(data), time, 'pchip') - expected) < 1e-10);
});
test('PCHIP has no overshoot, reaches nodes and holds endpoints', () => {
  const data = points([[0,10],[220,90],[770,20],[850,21],[1200,100]]);
  assert.equal(sampleActions(data,-10,'pchip'),10); assert.equal(sampleActions(data,1300,'pchip'),100);
  for (const point of data) assert.equal(sampleActions(data,point.at,'pchip'),point.pos);
  for (let i=1;i<data.length;i++) for(let t=data[i-1].at;t<data[i].at;t++) {
    const v=sampleActions(data,t,'pchip'); assert.ok(v>=Math.min(data[i-1].pos,data[i].pos)-1e-9 && v<=Math.max(data[i-1].pos,data[i].pos)+1e-9);
  }
});
test('invalid/duplicate points normalized once, editor mode still honors easing', () => {
  assert.deepEqual(prepareActions(points([[10,30],[0,-20],[10,40],[-1,20],[NaN,5],[20,Infinity]])), points([[0,0],[10,40]]));
  assert.equal(sampleActions([{at:0,pos:0,easing:'linear'},{at:100,pos:100}],25,'editor'),25);
  assert.equal(sampleActions([{at:0,pos:0,easing:'smooth'},{at:100,pos:100}],25,'editor'),15.625);
});
test('limits, exact 4-digit axis mapping and interval suffix on EVERY axis', () => {
  assert.equal(mapLimit(0,{min:20,max:80}),20); assert.equal(mapLimit(100,{min:20,max:80}),80);
  assert.equal(mapLimit(50,{min:95,max:100}),97.5);
  for(let a=-10;a<111;a++) for(let b=-10;b<111;b++) { const r=core.normalizeLimit({min:a,max:b}); assert.ok(r.min>=0 && r.max<=100 && r.max-r.min>=5); }
  assert.equal(encodeFrame({stroke:0,surge:50,sway:100,twist:50,roll:50,pitch:100},10), 'L00000I10 L15000I10 L29999I10 R05000I10 R15000I10 R29999I10\n');
});
test('fixed output follows PCHIP instead of issuing long next-node trajectories', async () => {
  const data=points([[0,0],[6000,100],[6300,0],[7000,100]]);
  const f=fixture({stroke:data,pitch:data});
  for(let t=0;t<=6500;t+=10) await f.tick(t);
  for (const frame of f.writer.records.filter(r=>r.timeMs>=4000)) {
    assert.ok(Math.abs(frame.positions.stroke-mapLimit(sampleActions(data,frame.timeMs,'pchip'),f.config.limits.stroke))<1e-8);
    assert.ok(frame.command.includes('R2'));
    for (const match of frame.command.matchAll(/I(\d+)/g)) assert.ok(Number(match[1])<=50);
  }
  assert.ok(f.writer.records.length>400);
});
test('pause and axis mute cancel motion; disabled axes do not resume', async () => {
  const f=fixture({stroke:points([[0,0],[9000,100]]),pitch:points([[0,100],[9000,0]])});
  await f.tick(0); await f.tick(4000,true,4000);
  await f.tick(4010,true,4010);
  f.config.enabled={...f.config.enabled,pitch:false}; f.controller.configure(f.config,4015);
  await f.tick(4020,true,4020);
  const pitch=f.writer.last.pitch;
  for(let t=4030;t<4500;t+=10) await f.tick(t);
  assert.equal(f.writer.last.pitch,pitch);
  await f.tick(4500,false,4500);
  const held=f.writer.last.stroke;
  for(let t=4510;t<4700;t+=10) await f.tick(4500,false,t);
  assert.equal(f.writer.last.stroke,held);
});
test('paused seeks never chase targets; incompatible limits block instead of jumping to a boundary',async()=>{
  const f=fixture({stroke:points([[0,0],[5000,100],[9000,0]])});
  await f.tick(0,false);assert.equal(f.writes.length,0);
  await f.tick(0,true,10);await f.tick(4000,true,4010);
  await f.tick(4000,false,4020);
  const held=f.writes.length;
  for(let t=4030;t<=8100;t+=10)await f.tick(8000,false,t);
  assert.equal(f.writes.length,held);
  f.config.limits={...f.config.limits,stroke:{min:95,max:100}};
  f.controller.configure(f.config,8110);
  assert.ok(f.controller.blocked);
  await f.tick(8100,true,8200);
  assert.equal(f.writes.length,held);
});
test('selection does not change output sequence, and edits only resync affected axes',async()=>{
  const data=Array.from({length:60},(_,i)=>({at:i*250,pos:i%2?90:10}));
  const f=fixture({stroke:data,pitch:data}),ref=fixture({stroke:data,pitch:data});
  for(let t=0;t<=12000;t+=10){
    if(t>=5000&&t%250===0){
      f.config.scripts=scripts({stroke:data.map((p,i)=>({...p,selected:i===t/250})),pitch:data});
      f.controller.configure(f.config,t);
    }
    await f.tick(t);await ref.tick(t);
  }
  assert.deepEqual(f.writes,ref.writes);
  f.config.scripts=scripts({stroke:data,pitch:[{at:0,pos:0}]});
  f.controller.configure(f.config,12010);
  await f.tick(12190);await ref.tick(12190);
  assert.equal(f.writer.last.stroke,ref.writer.last.stroke);
});
test('empty scripts send no unsolicited centering; manual tests respect mute and mapping', async () => {
  const f=fixture({}); f.config.sync=false; f.config.enabled.pitch=false; f.controller.configure(f.config,0);
  await f.tick(0,false); assert.equal(f.writes.length,0);
  f.controller.manualPosition('pitch',100,0); f.controller.manualPosition('stroke',85,0);
  for(let t=0;t<=4100;t+=10) await f.tick(0,false,t);
  assert.equal(f.writer.last.pitch,undefined); assert.equal(f.writer.last.stroke,71);
});

test('stroke-only playback initializes unscripted axes inside their limits, not just the UI', async () => {
  const f=fixture({stroke:points([[0,0],[10000,100]])});
  f.config.limits={...f.config.limits,pitch:{min:95,max:100},roll:{min:30,max:60}};
  f.config.inverted={pitch:true}; f.controller.configure(f.config,0);
  await f.tick(0);
  assert.equal(f.writer.last.pitch,97.5);
  assert.equal(f.writer.last.roll,45);
  assert.ok(f.writes[0].includes('R29749I10'), 'real wire command must include the pitch hold');
  for(let t=10;t<=4500;t+=10) await f.tick(t);
  assert.ok(f.writer.records.every(r=>r.positions.pitch===97.5 && r.raw.pitch===50));
  assert.ok(f.writer.records.some(r=>r.timeMs>4000 && !r.command.includes('R2')), 'unchanged hold is not redundantly streamed');
});

test('unscripted hold follows compatible limits during active playback; paused edits and disarm never drive it', async()=>{
  const f=fixture({stroke:points([[0,0],[20000,100]])});
  await f.tick(0);
  f.config.limits={...f.config.limits,pitch:{min:45,max:85}};f.controller.configure(f.config,10);
  for(let t=10;t<=4110;t+=10)await f.tick(t);
  assert.equal(f.writer.last.pitch,65);
  await f.tick(4110,false,4120);
  f.config.limits={...f.config.limits,pitch:{min:60,max:80}};f.controller.configure(f.config,4130);
  for(let t=4130;t<=8230;t+=10)await f.tick(4110,false,t);
  assert.equal(f.writer.last.pitch,65);
  f.config.sync=false; f.controller.configure(f.config,8240);
  await f.tick(8310,true);
  assert.equal(f.writer.last.pitch,65);
});

test('no script, invalid clock, or unarmed connection never initializes unscripted axes', async () => {
  const empty=fixture({}); await empty.tick(0); assert.equal(empty.writes.length,0);
  const invalid=fixture({stroke:points([[0,0],[10000,100]])});
  invalid.controller.tick(null,0); await settle(); assert.equal(invalid.writes.length,0);
  await invalid.tick(0,true,10,{seeking:true}); assert.equal(invalid.writes.length,0);
  const f=fixture({stroke:points([[0,0],[10000,100]])});
  f.config.sync=false; f.controller.configure(f.config,0);
  await f.tick(0); assert.equal(f.writes.length,0);
});

test('muted missing axis stays unknown; enabling holds midpoint; restored track resumes scripting', async () => {
  const f=fixture({stroke:points([[0,0],[20000,100]])});
  f.config.enabled.pitch=false; f.config.limits.pitch={min:60,max:80}; f.controller.configure(f.config,0);
  await f.tick(0); assert.equal(f.writer.last.pitch,undefined);
  assert.ok(!f.writes[0].includes('R2'));
  f.config.enabled={...f.config.enabled,pitch:true}; f.controller.configure(f.config,10);
  await f.tick(10); assert.equal(f.writer.last.pitch,70);
  const pitch=points([[0,0],[20000,100]]);
  f.config.scripts=scripts({stroke:f.config.scripts.stroke.actions,pitch}); f.controller.configure(f.config,20);
  for(let t=20;t<=4100;t+=10) await f.tick(t);
  assert.ok(Math.abs(f.writer.last.pitch-mapLimit(sampleActions(pitch,4100,'pchip'),f.config.limits.pitch))<1e-8);
  f.config.scripts=scripts({stroke:f.config.scripts.stroke.actions}); f.controller.configure(f.config,4110);
  for(let t=4110;t<=8210;t+=10) await f.tick(t);
  assert.equal(f.writer.last.pitch,70);
});
test('backpressure keeps ONE latest frame, dedupe at wire precision, rejected writes not acknowledged', async () => {
  let now=0, release; const commands=[];
  const writer=new LatestFrameWriter(text=>{ commands.push(text); return commands.length===1 ? new Promise(resolve=>{release=resolve;}) : Promise.resolve(); },()=>now);
  const frame = p=>({timeMs:now,raw:{},positions:{stroke:p,pitch:p},reason:'test'});
  writer.submit(frame(10)); for(let n=20;n<90;n++) {now++;writer.submit(frame(n));}
  assert.equal(commands.length,1); release(); await settle(); await settle();
  assert.equal(commands.length,2); assert.equal(writer.last.stroke,89); assert.ok(writer.replaced>=68);
  now++; writer.submit(frame(89.02)); await settle(); assert.equal(commands.length,3,'must not quantize to whole percent');
  const bad=new LatestFrameWriter(async()=>{throw new Error('unplugged');}); bad.submit(frame(50)); await settle();
  assert.equal(bad.last.stroke,undefined); assert.equal(bad.failure,'unplugged'); bad.submit(frame(60)); assert.equal(bad.records.length,0);
});
test('playback speed uses media clock, inversion is applied once before limits', async () => {
  const f=fixture({roll:points([[0,0],[20000,100]])}); f.config.inverted={roll:true}; f.controller.configure(f.config,0);
  for(let t=0;t<=5000;t+=10) await f.tick(t*2,true,t,{playbackRate:2});
  assert.ok(Math.abs(f.writer.last.roll-mapLimit(100-sampleActions(f.config.scripts.roll.actions,10000,'pchip'),f.config.limits.roll))<1e-8);
});
test('source replacement with no script holds previous axes, no old script progression', async () => {
  const f=fixture({stroke:points([[0,0],[10000,100]])}); await f.tick(0); await f.tick(4000,true,4000);
  f.config.scripts=scripts({}); f.controller.configure(f.config,4010); await f.tick(0,false,4010,{source:'new'});
  const held=f.writer.last.stroke; for(let t=4020;t<=5000;t+=10) await f.tick(0,false,t,{source:'new'});
  assert.equal(f.writer.last.stroke,held);
});
test('serial firmware logs are drained without retention and reader lock released on stop/error', async () => {
  let chunks=0;
  const stream=new ReadableStream({pull(controller){ if(chunks++<1000) controller.enqueue(new Uint8Array(1024)); else controller.close(); }});
  await drainSerialInput(stream.getReader()); assert.equal(stream.locked,false); assert.equal(chunks,1001);
  const bad=new ReadableStream({pull(controller){controller.error(new Error('unplugged'));}});
  await assert.rejects(drainSerialInput(bad.getReader()),/unplugged/); assert.equal(bad.locked,false);
  const pending=new ReadableStream(); const reader=pending.getReader(); const task=drainSerialInput(reader);
  await reader.cancel(); await task; assert.equal(pending.locked,false);
});
test('unchanged plateau does not inflate next fixed-update interpolation interval', async () => {
  let now=0; const commands=[];
  const writer=new LatestFrameWriter(async command=>{commands.push(command);},()=>now);
  const send=async pos=>{ writer.submit({timeMs:now,raw:{stroke:pos},positions:{stroke:pos},reason:'test'}); await settle(); };
  await send(50);
  for(now=10;now<1000;now+=10) await send(50);
  await send(51);
  assert.equal(commands.length,2); assert.equal(commands[1],'L05099I10\n');
  assert.equal(writer.records[1].elapsedMs,10); assert.equal(writer.records[1].sendIntervalMs,1000);
});
