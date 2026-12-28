const assert=require('node:assert/strict');
const C=require('../camera.js'),R=require('../engine.js');
const U=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b;};
const F=n=>{const b=Buffer.alloc(4);b.writeFloatLE(n);return b;};
const box=(type,...parts)=>{const b=Buffer.concat(parts);return Buffer.concat([U(b.length+8),Buffer.from(type),b]);};
const vi=n=>{const a=[];do{a.push((n&127)|(n>=128?128:0));n=Math.floor(n/128);}while(n);return Buffer.from(a);};
const message=(id,...parts)=>{const b=Buffer.concat(parts);return Buffer.concat([vi(id*8+2),vi(b.length),b]);};
const int=(id,n)=>Buffer.concat([vi(id*8),vi(n)]);
const fl=(id,n)=>Buffer.concat([vi(id*8+5),F(n)]);
function clipFixture(schema='dvtm_O4P.proto'){
 const count=360,period=1001,sampleRate=2000,packets=[],offsets=[];let offset=8;
 for(let i=0;i<count;i++){
  const qs=[];for(let q=0;q<33;q++){
   const t=i*period/30000+q/sampleRate,a=.08*Math.sin(t*9),w=Math.cos(a/2),x=Math.sin(a/2);
   qs.push(message(3,fl(1,w),fl(2,x),fl(3,0),fl(4,0)));
  }
  const frame=message(3,message(3,message(2,...qs)));const header=i===0?message(1,message(1,message(1,Buffer.from(schema))),message(10,int(1,sampleRate))):Buffer.alloc(0);
  const p=Buffer.concat([header,frame]);packets.push(p);offsets.push(offset);offset+=p.length;
 }
 const mdat=box('mdat',...packets),stbl=box('stbl',box('stsd',U(0),U(1),box('djmd')),box('stts',U(0),U(1),U(count),U(period)),box('stsc',U(0),U(1),U(1),U(1),U(1)),box('stsz',U(0),U(0),U(count),...packets.map(p=>U(p.length))),box('stco',U(0),U(count),...offsets.map(U)));
 return new Blob([mdat,box('moov',box('trak',box('mdia',box('mdhd',U(0),U(0),U(0),U(30000),U(count*period)),box('minf',stbl))))]);
}
function synthetic(duration=64,phase=0){const rate=10,n=duration*rate,times=Float64Array.from({length:n},(_,i)=>i/rate),cmd=times=>Array.from(times,t=>.45*Math.sin(.89*t+phase)*Math.sin(.143*t*t+phase));const roll=Float32Array.from(cmd(times)),pitch=Float32Array.from(times,t=>.51*Math.sin(.46*t+phase)*Math.cos(.065*t*t)),yaw=Float32Array.from(times,t=>.32*Math.sin(.21*t*t+phase)*Math.sin(.15*t));return {times,rate,duration,armed:n,roll,pitch,yaw,throttle:new Float32Array(n).fill(.35),arm:new Float32Array(n).fill(1)};}
function motion(data,offset=1.04){const rate=50,duration=data.duration-1,n=Math.floor(duration*rate),angular=new Float32Array(n*3),jitter=new Float32Array(n).fill(1),motion=new Float32Array(n),texture=new Float32Array(n).fill(1),usable=new Uint8Array(n).fill(1);for(let i=0;i<n;i++){const x=(i/rate+offset)*data.rate,k=Math.min(data.times.length-2,Math.floor(x)),f=Math.max(0,Math.min(1,x-k)),a=[data.roll,data.pitch,data.yaw].map(u=>u[k]*(1-f)+u[k+1]*f);angular[3*i]=550*a[0]+90*a[1];angular[3*i+1]=600*a[1]-40*a[2];angular[3*i+2]=500*a[2]-60*a[0];motion[i]=Math.hypot(...angular.subarray(3*i,3*i+3));}return {rate,duration,model:'Synthetic orientation',coverage:1,angular,jitter,motion,texture,usable};}
(async()=>{
 // Tiny genuine eight-frame H.264 MP4 generated with FFmpeg testsrc2 (64x64,
 // 30 fps, B frames). Stored as base64 to keep tests self-contained and avoid
 // dependencies or private recordings. Independent ffprobe results below.
 const mp4=Buffer.from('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','base64');
 const index=await C.videoIndex(new Blob([mp4]));
 assert.equal(index.codec,'avc1.64000a');assert.equal(index.width,64);assert.equal(index.height,64);
 assert.ok(Math.abs(index.duration-8/30)<1e-8);
 assert.deepEqual(Array.from(index.pts),[0,100000,33333,66667,200000,133333,166667,233333],'presentation order, including B frames');
 assert.deepEqual(Array.from(index.pos),[953,2092,2175,2205,2221,2297,2334,2364]);
 assert.deepEqual(Array.from(index.sizes),[1139,83,30,16,76,37,30,44]);
 assert.deepEqual(Array.from(index.key),[1,0,0,0,0,0,0,0]);
 assert.equal(index.description[0],1);
 for(let i=0;i<index.pos.length;i++)assert.ok(index.pos[i]+index.sizes[i]<=mp4.length);
 await assert.rejects(()=>C.videoIndex(new Blob([mp4.subarray(0,-10)])),/Invalid/,'truncated video rejected');
 const unsupported=Buffer.from(mp4),codecAt=unsupported.indexOf(Buffer.from('avc1'),unsupported.indexOf(Buffer.from('stsd')));
 assert.ok(codecAt>0);unsupported.write('vp09',codecAt,'ascii');
 await assert.rejects(()=>C.videoIndex(new Blob([unsupported])),/Unsupported WebCodecs/);
 await assert.rejects(()=>C.videoIndex(new Blob(['not a video'])));
 const parsed=await C.readDJI(clipFixture());assert.equal(parsed.model,'DJI O4 Pro');assert.equal(parsed.frames,360);assert.ok(parsed.coverage>.98);assert.ok(parsed.motion.some(x=>x>10));
 await assert.rejects(()=>C.readDJI(clipFixture('unknown.proto')),/Only original DJI/);
 await assert.rejects(()=>C.readDJI(new Blob(['not a camera file'])));
 const data=synthetic(),camera=motion(data),matched=C.matchFlight(data,camera);console.log('synthetic match:',matched.ok,matched.offsetMs,matched.score);assert.ok(matched.ok);assert.ok(Math.abs(matched.offsetMs-1040)<=40);
 assert.equal(C.matchFlight(synthetic(64,1.9),camera).ok,false,'same-duration wrong-flight maneuvers rejected');
 assert.equal(C.matchFlight(synthetic(44),camera).ok,false,'duration mismatch rejected');
 const m1={...matched,name:'low.LRF',frames:1800},m2={...matched,name:'full.MP4',frames:3600};
 assert.equal(C.chooseMatch([m1,m2]).match.name,'full.MP4');
 assert.equal(C.chooseMatch([m1,{...m2,offsetMs:1300}]).match,null,'conflicting camera variants rejected');
 assert.equal(C.matchFlight({...data,roll:new Float32Array(data.roll.length),pitch:new Float32Array(data.pitch.length),yaw:new Float32Array(data.yaw.length)},camera).ok,false,'stationary radio input rejected');
 // Large gyro-only vibrations must NEVER create candidates.
 const noisy={...matched,camera:{...matched.camera,jitter:new Float32Array(camera.jitter.length).fill(200),texture:new Float32Array(camera.jitter.length).fill(200)}};
 assert.equal(R.analyzeFlight(data,{cameraMatch:noisy}).events.length,0);
 const radio=R.prepare(R.parseCSV(R.demoCSV())),base=R.analyzeFlight(radio),n=Math.ceil(radio.duration*50);
 const c={...matched,offsetMs:0,camera:{rate:50,duration:radio.duration,coverage:1,model:'Synthetic',jitter:new Float32Array(n),texture:new Float32Array(n),motion:new Float32Array(n),usable:new Uint8Array(n).fill(1)}};
 const missing=R.analyzeFlight(radio,{cameraMatch:c});assert.deepEqual(missing.wash,base.wash,'no positive camera evidence means no change');
 const incorrect=R.analyzeFlight(radio,{cameraMatch:{...c,ok:false}});assert.deepEqual(incorrect.wash,base.wash,'unmatched camera never affects synthesis');
 // A one-sample camera spike has no persistent texture; no refinement.
 if(base.events.length){const i=Math.round(base.events[0].peak*50);c.camera.jitter[i]=200;assert.deepEqual(R.analyzeFlight(radio,{cameraMatch:c}).wash,base.wash);}
 console.log('Camera tests passed: real MP4 sample index, metadata parser, exact sync, mismatched files, quiet/invalid motion, and no camera-only prop wash.');
})().catch(e=>{console.error(e);process.exitCode=1;});
