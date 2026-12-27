const assert=require('node:assert/strict'),fs=require('node:fs'),R=require('../engine.js');
const demo=R.parseCSV(R.demoCSV());assert.equal(demo.times.length,240);assert.ok(Math.abs(demo.rate-10)<1e-7);
const data=R.prepare(demo);assert.equal(data.armed,240);assert.ok(Math.max(...data.throttle)>.8);
assert.equal(Math.round(R.rpmEstimate(R.DEFAULT)),32250);
const base=R.profile(R.DEFAULT),a=R.synthesize(data,base,2),b=R.synthesize(data,base,2);
assert.equal(a.frames,96000);assert.equal(a.channels,2);assert.equal(new DataView(a.header).getUint32(40,true),96000*4);
assert.equal(Buffer.compare(Buffer.from(a.chunks[0]),Buffer.from(b.chunks[0])),0);
assert.ok(a.peak<=.881&&a.peak>0);assert.ok(a.waveform.length>0);
const mono=R.synthesize(data,{...base,stereo:false},.25);assert.equal(mono.channels,1);assert.equal(mono.chunks[0].byteLength,24000);
const reversed=R.prepare(demo,{...R.autoMap(demo),armHigh:false});assert.equal(reversed.armed,0);assert.throws(()=>R.synthesize(reversed,base,1));
assert.throws(()=>R.parseCSV('invalid\n1\n2'));
assert.throws(()=>R.renderPlan(data,base,1201));
const custom=R.parseCSV('Time,CH1(us),CH2(us),CH3(us),CH4(us),CH5(us)\n23:59:59.900,1500,1500,988,1500,2012\n00:00:00.000,1500,1500,2012,1500,2012\n00:00:00.100,1500,1500,988,1500,2012');assert.ok(Math.abs(custom.duration-.3)<1e-6);
// All raw physical switch names have a zero pivot; calibrated output channels do not.
assert.equal(R.DEFAULT.offset,0);
assert.equal(R.profile({}).offset,0);
assert.equal(R.profile({offset:1040}).offset,1040);
for(const name of ['SA','SB','SC','SD','SE','SF','SG','SH','SI','sh']){
 const raw=R.parseCSV('Time,CH1(us),CH2(us),CH3(us),CH4(us),'+name+'\n12:00:00.0,1500,1500,988,1500,-1024\n12:00:00.1,1500,1500,1200,1500,0\n12:00:00.2,1500,1500,1500,1500,1024');
 const mapping={...R.autoMap(raw),arm:name};
 assert.deepEqual(Array.from(R.prepare(raw,mapping).arm),[0,0,1],name+' high');
 assert.deepEqual(Array.from(R.prepare(raw,{...mapping,armHigh:false}).arm),[1,0,0],name+' low');
}
assert.deepEqual(Array.from(R.prepare(custom).arm),[1,1,1]);
// Simulated radio at 10 Hz: a stable reference, descent, then recovery.
function flight(segments){
 let t=0;const times=[],throttle=[],roll=[],pitch=[],yaw=[],arm=[];
 for(const [dur,start,end=start,armed=1,motion=0] of segments)
  for(let i=0;i<Math.round(dur*10);i++){
   times.push(t/10);throttle.push(start+(end-start)*i/(dur*10));
   roll.push(motion);pitch.push(0);yaw.push(0);arm.push(armed);t++;
  }
 return {times:Float64Array.from(times),throttle:Float32Array.from(throttle),roll:Float32Array.from(roll),pitch:Float32Array.from(pitch),yaw:Float32Array.from(yaw),arm:Float32Array.from(arm),armed:arm.reduce((a,b)=>a+b,0),duration:t/10,rate:10};
}
const scenarios={
 hover:{segments:[[3,0],[1,0,.35],[12,.35]],reference:.35,events:0},
 gradualDescent:{segments:[[1,0],[1,0,.35],[7,.35],[2,.35,.08],[2,.08],[.2,.08,.64],[2,.64],[6,.35]],reference:.35,events:1,earliest:13},
 dropNoRecovery:{segments:[[7,.35],[.3,.35,.01],[4,.01]],reference:.35,events:0},
 normalPunch:{segments:[[8,.35],[.2,.35,.92],[1,.92],[.2,.92,.35],[5,.35]],reference:.35,events:0},
 heavyDrone:{segments:[[1,0],[1,0,.53],[8,.53],[3,.15],[.2,.15,.81],[2,.81],[8,.53]],reference:.53,events:1,earliest:13},
 initialTakeoff:{segments:[[5,0],[.2,0,.45],[7,.45]],reference:.45,events:0},
 disarmBetween:{segments:[[6,.35],[2,.05],[1,0,0,0],[1,0],[1,0,.55],[6,.55]],reference:.35,events:0},
 shortDip:{segments:[[7,.35],[.1,.1],[.2,.55],[6,.35]],reference:.35,events:0},
 lowHover:{segments:[[6,.22],[2,.06],[.2,.06,.5],[6,.22]],reference:.22,events:1,earliest:8},
 gentleDescent:{segments:[[7,.35],[2.5,.26],[.5,.26,.35],[.3,.35,.54],[2,.54],[5,.35]],reference:.35,events:1,earliest:9,minStrength:.09},
 aerobaticReturn:{segments:[[7,.35],[.25,.75],[1,.10,.10,1,.85],[.25,.10,.40],[.3,.40,.35],[5,.35]],reference:.35,events:0},
 groundIdle:{segments:[[7,.35],[12,0],[.4,0,.55],[5,.35]],reference:.35,events:0}
};
for(const [name,s] of Object.entries(scenarios)){
 const a=R.analyzeFlight(flight(s.segments));
 assert.ok(Math.abs(a.reference-s.reference)<.03,name+' inferred reference');
 assert.equal(a.events.length,s.events,name+' event count');
 if(s.earliest!==undefined){assert.ok(a.events[0].start>=s.earliest,name+' begins on recovery');assert.ok(a.events[0].strength>(s.minStrength??.15));}
 console.log('Wash:',name,Math.round(a.reference*100)+'% reference',a.events.length+' recoveries');
}
const gapFlight=flight([[7,.35],[2,.05],[1,.6],[5,.35]]);
for(let i=90;i<gapFlight.times.length;i++)gapFlight.times[i]+=3;
gapFlight.duration+=3;
assert.equal(R.analyzeFlight(gapFlight).events.length,0,'gap clears descent state');
const ambiguous=R.analyzeFlight(flight([[1,.33,.8,1,.9],[.5,.8,.1,1,.8],[1,.1,.65,1,.8]]));
assert.notEqual(ambiguous.source,'steady');assert.ok(ambiguous.reference>=.18&&ambiguous.reference<=.68);
assert.equal(R.profile({wash:0}).wash,0,'existing disabled wash profile stays disabled');
assert.equal(R.profile({}).wash,65,'new profile enables conservative effect');
// v0.4 experimental path: a sustained powered descent, without any throttle rise.
const steadyDescent=flight([[7,.35],[1,.35,.19],[3,.19]]);
const recoveryOnly=R.analyzeFlight(steadyDescent,{mode:'recovery'});
const cont=R.analyzeFlight(steadyDescent,{mode:'continuous'});
assert.equal(recoveryOnly.events.length,0);
assert.ok(cont.events.some(e=>e.start>=8&&e.strength>=.09),'steady powered descent can trigger without a catch');
assert.equal(R.analyzeFlight(flight(scenarios.hover.segments),{mode:'continuous'}).events.length,0,'hover remains quiet');
assert.equal(R.analyzeFlight(flight(scenarios.dropNoRecovery.segments),{mode:'continuous'}).events.length,0,'unpowered fall remains quiet');
assert.equal(R.analyzeFlight(flight(scenarios.normalPunch.segments),{mode:'continuous'}).events.length,0,'ordinary punch stays quiet');
assert.equal(R.analyzeFlight(flight(scenarios.aerobaticReturn.segments),{mode:'continuous'}).events.length,0,'strong roll is down-weighted');
assert.equal(R.analyzeFlight(gapFlight,{mode:'continuous'}).events.length,0,'gap resets continuous state');
assert.deepEqual(R.parseMarkers('30, 1:02.5, 30, 0.25'),[.25,30,62.5]);
for(const invalid of ['1:60','1,','abc','-2','Infinity'])assert.throws(()=>R.parseMarkers(invalid),undefined,invalid);
const auto=R.analyzeFlight(steadyDescent,{mode:'continuous'});
const peak=auto.events[0].peak;
const neg=R.feedbackPlan(steadyDescent,auto,{offsetMs:1000,rejected:[peak-1],assist:'snap'});
assert.equal(neg.events.length,0,'negative removes full matching prediction');
assert.ok(auto.events.length>0,'automatic results remain unmodified');
const annotated=R.feedbackPlan(steadyDescent,auto,{offsetMs:1000,rejected:[peak-1],assist:'off'});
assert.deepEqual(annotated.events,auto.events);
const confirmed=R.feedbackPlan(steadyDescent,recoveryOnly,{offsetMs:1000,confirmed:[8],assist:'snap'});
assert.ok(confirmed.events.length>0,'can add a confirmed event without a spike');
assert.equal(confirmed.applied[0].logTime,9,'steady throttle keeps supplied time');
const exact=R.feedbackPlan(steadyDescent,recoveryOnly,{offsetMs:1040,confirmed:[8],assist:'exact'});
assert.equal(exact.events[0].peak,9.04,'manual peak uses camera offset');
const negativeOffset=R.feedbackPlan(steadyDescent,recoveryOnly,{offsetMs:-1000,confirmed:[9],assist:'exact'});
assert.equal(negativeOffset.events[0].peak,8);
assert.throws(()=>R.feedbackPlan(steadyDescent,auto,{offsetMs:1000,confirmed:[100],assist:'snap'}));
assert.throws(()=>R.feedbackPlan(steadyDescent,auto,{offsetMs:1000,confirmed:[8],rejected:[8.1],assist:'snap'}));
const record=R.trainingRecord(steadyDescent,{...base,offset:1000},R.DEFAULT_MAP,auto,neg,{reviewed:true,rejected:[peak-1],duration:10});
assert.equal(record.format,'RotorSound-training');assert.equal(record.log.samples.length,steadyDescent.times.length);
assert.deepEqual(record.annotations.reviewRangeVideo,[0,10]);assert.equal(record.annotations.offsetMs,1000);
assert.equal(record.automatic.events.length,1);assert.equal(record.rendering.events.length,0);
assert.equal(record.log.samples[0].length,6);
const reviews=R.reviewedPredictions({events:[{start:29,end:31,peak:29.1,strength:.3},{start:48,end:50,peak:49,strength:.2}]},{reviewed:true,offsetMs:1000,confirmed:[30]},[0,60]);
assert.equal(reviews.inferredRejected.length,1);assert.equal(reviews.inferredRejected[0].peak,48);assert.equal(reviews.uncertain.length,1);
assert.equal(R.reviewedPredictions(auto,{reviewed:false}).inferredRejected.length,0);

const manualAudio=R.synthesize(steadyDescent,{...base,offset:8000},2,()=>{},{mode:'recovery',assist:'exact',confirmed:[.5]});
const unmodifiedAudio=R.synthesize(steadyDescent,{...base,offset:8000},2);
assert.notEqual(Buffer.compare(Buffer.from(manualAudio.chunks[0]),Buffer.from(unmodifiedAudio.chunks[0])),0,'feedback reaches actual DSP');
// A/B texture is opt-in, reproducible and does not alter event timing.
const abSettings={...base,offset:8000};
const abOptions={mode:'recovery',assist:'exact',confirmed:[.5]};
const classic=R.synthesize(steadyDescent,abSettings,2,()=>{},{...abOptions,flutter:'classic'});
const irregular=R.synthesize(steadyDescent,abSettings,2,()=>{},{...abOptions,flutter:'irregular'});
const irregular2=R.synthesize(steadyDescent,abSettings,2,()=>{},{...abOptions,flutter:'irregular'});
assert.equal(Buffer.compare(Buffer.from(classic.chunks[0]),Buffer.from(manualAudio.chunks[0])),0);
assert.notEqual(Buffer.compare(Buffer.from(classic.chunks[0]),Buffer.from(irregular.chunks[0])),0);
assert.equal(Buffer.compare(Buffer.from(irregular.chunks[0]),Buffer.from(irregular2.chunks[0])),0);
assert.equal(classic.frames,irregular.frames);
assert.ok(irregular.peak<=.881&&irregular.peak>0);
assert.deepEqual(R.analyzeFlight(steadyDescent,{flutter:'classic'}).events,R.analyzeFlight(steadyDescent,{flutter:'irregular'}).events);
const dryClassic=R.synthesize(steadyDescent,{...abSettings,wash:0},.5,()=>{},{flutter:'classic'});
const dryIrregular=R.synthesize(steadyDescent,{...abSettings,wash:0},.5,()=>{},{flutter:'irregular'});
assert.equal(Buffer.compare(Buffer.from(dryClassic.chunks[0]),Buffer.from(dryIrregular.chunks[0])),0);
assert.equal(record.engineVersion,'0.5.0');
console.log('v0.4 steady-descent, timing, negative feedback, export and DSP tests passed.');
const file=process.argv[2];
if(file){
 const actual=R.parseCSV(fs.readFileSync(file,'utf8'));const actualData=R.prepare(actual);
 assert.equal(actual.times.length,781);assert.equal(actualData.armed,781);assert.ok(Math.abs(actual.duration-78.09)<.1);
 const analysis=R.analyzeFlight(actualData);
 assert.equal(analysis.events.length,2);
 assert.ok(Math.abs(analysis.reference-.3534)<.02);
 assert.ok(Math.abs(analysis.events[0].peak-1.04-28.78)<.15);
 assert.ok(Math.abs(analysis.events[1].peak-1.04-53.98)<.15);
 assert.ok(analysis.wash[Math.round((49.18+1.04)*analysis.rate)]<.03,'no wash at aerobatic return');
 assert.ok(analysis.wash[Math.round((25.43+1.04)*analysis.rate)]<.03,'no wash at throttle chop');
 console.log('Seeker automatic reference:',Math.round(analysis.reference*100)+'%; predicted video peaks:',analysis.events.map(x=>(x.peak-1.04).toFixed(2)).join(', '));
 const start=Date.now();const full=R.synthesize(actualData,{...base,offset:1040,wash:65},77.12705);console.log('Real Seeker flight:',actual.rate.toFixed(2)+' Hz',full.seconds.toFixed(3)+' sec',full.channels+' channels',full.peak.toFixed(3)+' peak','rendered in',Date.now()-start,'ms');
 const args=[Buffer.from(full.header),...full.chunks.map(x=>Buffer.from(x))];if(process.argv[3])fs.writeFileSync(process.argv[3],Buffer.concat(args));
}
console.log('All engine tests passed.');
