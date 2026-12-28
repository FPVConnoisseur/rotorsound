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
// A matched recording and high jitter alone are NOT a calibrated signal.
// Slow proxy = 80 is usable for tracking but never eligible as a quiet sample.
const limited=count=>{
 const motion=new Float32Array(n).fill(80);
 motion.fill(0,200,200+count); // eligible, steady throttle, no stick command
 return {...v,camera:{...v.camera,motion}};
};
const noQuiet=limited(0),almostQuiet=limited(29),enoughQuiet=limited(30);
for(const source of [noQuiet,almostQuiet]){
 assert.equal(R.refineMotion(data,base,{visualMatch:source}),base,'insufficient quiet reference ignores visual evidence');
 assert.deepEqual(R.analyzeFlight(data,{mode:'auto',visualMatch:source}).wash,R.analyzeFlight(data).wash,'auto falls back to recovery when neither source qualifies');
 assert.deepEqual(R.analyzeFlight(data,{mode:'continuous',visualMatch:source}).wash,base.wash,'explicit continuous is not changed by missing baseline');
}
assert.ok(R.refineMotion(data,base,{visualMatch:enoughQuiet}).cameraAssisted.length>0,'30 eligible quiet samples allow corroboration');
const gyro={...v,camera:{...v.camera,jitter:new Float32Array(n),texture:new Float32Array(n),motion:new Float32Array(n)}};
for(let i=0;i<n;i++)if(Math.abs(i/50-e.peak)<.4){gyro.camera.jitter[i]=60;gyro.camera.texture[i]=60;}
const noQuietGyro={...gyro,camera:{...gyro.camera,motion:new Float32Array(n).fill(80)}};
assert.equal(R.refineMotion(data,base,{cameraMatch:noQuietGyro}),base);
assert.equal(R.cameraAssist(data,base,noQuietGyro),base,'legacy recovery camera path requires same baseline');
assert.ok(R.refineMotion(data,base,{cameraMatch:gyro}).cameraAssisted.length>0);
for(const [qualified,ignored] of [[{visualMatch:v},{cameraMatch:noQuietGyro}],[{cameraMatch:gyro},{visualMatch:noQuiet}]]){
 const one=R.refineMotion(data,base,qualified),mixed=R.refineMotion(data,base,{...qualified,...ignored});
 assert.deepEqual(mixed.wash,one.wash,'uncalibrated second source cannot change a calibrated source');
 assert.deepEqual(mixed.motionSources,one.motionSources);
}
// Absence of a calibration cannot suppress an event either.
const quietButUncalibrated={...noQuiet,camera:{...noQuiet.camera,score:new Float32Array(n)}};
assert.equal(R.refineMotion(data,base,{visualMatch:quietButUncalibrated}),base);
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
// Real pixel input, not precomputed motion. A reproducible textured plane
// serves as a known-displacement reference. No footage from pilots.
const w=480,h=320;let seed=1234;
const rnd=()=>((seed=Math.imul(seed,1664525)+1013904223|0)>>>24);
const pixels=new Uint8Array(w*h),noise=Uint8Array.from({length:w*h},rnd);
for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
 const k=y*w+x,avg=(noise[k]+noise[k-1]+noise[k+1]+noise[k-w]+noise[k+w])/5;
 pixels[k]=Math.min(255,Math.max(0,128+(avg-128)*2.5));
}
function transform(dx,dy,theta=0){
 const out=new Uint8Array(w*h),cs=Math.cos(theta),sn=Math.sin(theta);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const X=x-w/2-dx,Y=y-h/2-dy;
  const sx=Math.max(0,Math.min(w-1,Math.round(cs*X+sn*Y+w/2)));
  const sy=Math.max(0,Math.min(h-1,Math.round(-sn*X+cs*Y+h/2)));
  out[y*w+x]=pixels[sy*w+sx];
 }
 return out;
}
function measure(a,b){return Flow.flow(a,b,w,h,Flow.half(a,w,h),Flow.half(b,w,h));}
for(const [dx,dy] of [[0,0],[4,-6],[12,8],[28,0]]){
 const measured=measure(pixels,transform(dx,dy));assert.ok(measured,'valid textured patch motion');
 assert.ok(Math.abs(measured[0]*w-dx)<.8&&Math.abs(measured[1]*w-dy)<.8,'known subpixel displacement');
}
assert.equal(measure(pixels,transform(40,0)),null,'out-of-range jump rejected');
const rotated=measure(pixels,transform(0,0,.03));
assert.ok(rotated&&Math.abs(rotated[2]-.015)<.004,'small global rotation tracked');
// Heavy defocus: smear texture by averaging 33x33 neighborhoods.
const integral=new Float64Array((w+1)*(h+1)),stride=w+1;
for(let y=1;y<=h;y++)for(let x=1;x<=w;x++)integral[y*stride+x]=pixels[(y-1)*w+x-1]+integral[(y-1)*stride+x]+integral[y*stride+x-1]-integral[(y-1)*stride+x-1];
const blurred=new Uint8Array(w*h);
for(let y=0;y<h;y++)for(let x=0;x<w;x++){
 const l=Math.max(0,x-16),r=Math.min(w,x+17),t=Math.max(0,y-16),b=Math.min(h,y+17);
 blurred[y*w+x]=(integral[b*stride+r]-integral[t*stride+r]-integral[b*stride+l]+integral[t*stride+l])/((r-l)*(b-t));
}
assert.equal(measure(blurred,blurred),null,'heavy blur is unknown, not zero motion evidence');
function rgba(im){const a=new Uint8ClampedArray(im.length*4);for(let i=0,k=0;i<im.length;i++,k+=4){a[k]=a[k+1]=a[k+2]=im[i];a[k+3]=255;}return a;}
const tr=new Flow.Tracker(w,h);
for(let i=0;i<240;i++){
 const t=i/30,dx=Math.round(1.5*Math.sin(t*2)+(t>=3.2&&t<4.6?5*Math.sin(2*Math.PI*8*t):0));
 tr.add(rgba(transform(dx,0)),t);
}
const pixelMotion=tr.finish(8),pixelPeak=pixelMotion.score.indexOf(Math.max(...pixelMotion.score))/50;
assert.ok(pixelMotion.coverage>.9&&pixelPeak>=3.2&&pixelPeak<=4.6,'pixel-to-motion pipeline locates shake');
assert.ok(Math.max(...pixelMotion.score.slice(160,230))>8*Math.max(...pixelMotion.score.slice(100,130)),'rapid shake stands out over smooth pan');
console.log('Optical motion tests passed: 30/60 fps, shake localization, invalid coverage, matched evidence, radio fallback, deterministic motor corrections.');
