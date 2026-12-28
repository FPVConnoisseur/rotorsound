const assert=require('node:assert/strict');
const Flow=require('../flow.js'),R=require('../engine.js');
for(const fps of [30,60]){
 const duration=15,rows=Array.from({length:duration*fps},(_,i)=>{
  const t=i/fps,shake=t>7&&t<8?.28*Math.sin(2*Math.PI*8*t):0;
  return [t,.12*Math.sin(t)+shake,.04*Math.cos(t),.02*Math.sin(t),1];
 });
 const f=Flow.features(rows,duration);
 assert.ok(f.coverage>.98);
 const peak=f.score.indexOf(Math.max(...f.score))/f.rate;
 assert.ok(peak>6.8&&peak<8.2,'motion peak in shake interval');
 assert.ok(Math.max(...f.score.slice(350,400))>5*Math.max(...f.score.slice(200,270)));
 assert.throws(()=>Flow.features(rows.map(r=>[...r.slice(0,4),0]),duration),/unreliable/);
}
const data=R.prepare(R.parseCSV(R.demoCSV())),base=R.analyzeFlight(data,{mode:'continuous'});
assert.deepEqual(R.analyzeFlight(data,{mode:'auto'}).wash,R.analyzeFlight(data).wash);
const n=Math.floor(data.duration*50),v={ok:true,score:.9,offsetMs:0,camera:{duration:data.duration,rate:50,coverage:1,score:new Float32Array(n),motion:new Float32Array(n),usable:new Uint8Array(n).fill(1)}};
const e=base.events[0];assert.ok(e);
for(let i=0;i<n;i++)if(Math.abs(i/50-e.peak)<.4)v.camera.score[i]=.09;
const assisted=R.analyzeFlight(data,{mode:'auto',visualMatch:v});
assert.ok(assisted.cameraAssisted.length>0,'persistent visual evidence refines a stick candidate');
assert.ok(assisted.events.some(e=>e.strength>.25),'strong visual evidence can make a severe event');
const unmatched=R.analyzeFlight(data,{mode:'auto',visualMatch:{...v,ok:false}});
assert.deepEqual(unmatched.wash,R.analyzeFlight(data).wash);
const hover={...data,throttle:new Float32Array(data.throttle.length).fill(.35),roll:new Float32Array(data.roll.length),pitch:new Float32Array(data.pitch.length),yaw:new Float32Array(data.yaw.length)};
v.camera.score.fill(.50);
assert.equal(R.analyzeFlight(hover,{mode:'auto',visualMatch:v}).events.length,0,'visual vibration cannot create a candidate from hover');
const dry={...R.DEFAULT,wash:0};
const pack=(settings,options)=>Buffer.from(R.synthesize(data,settings,1,()=>{},options).chunks[0]);
assert.deepEqual(pack(dry,{flutter:'fc'}),pack(dry,{flutter:'classic'}),'new texture does not change dry sound');
const opts={flutter:'fc',assist:'exact',confirmed:[.4]};
assert.deepEqual(pack(R.DEFAULT,opts),pack(R.DEFAULT,opts),'FC corrections deterministic');
assert.notDeepEqual(pack(R.DEFAULT,opts),pack(R.DEFAULT,{...opts,flutter:'classic'}));
console.log('Optical motion tests passed: 30/60 fps, shake localization, invalid coverage, matched evidence, radio fallback, deterministic motor corrections.');
