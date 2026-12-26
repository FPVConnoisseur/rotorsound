const assert=require('node:assert/strict'),fs=require('node:fs'),R=require('../engine.js');
const demo=R.parseCSV(R.demoCSV());assert.equal(demo.times.length,240);assert.ok(Math.abs(demo.rate-10)<1e-7);
const data=R.prepare(demo);assert.equal(data.armed,240);assert.ok(Math.max(...data.throttle)>.8);
assert.equal(Math.round(R.rpmEstimate(R.DEFAULT)),38700);
const base=R.profile(R.DEFAULT),a=R.synthesize(data,base,2),b=R.synthesize(data,base,2);
assert.equal(a.frames,96000);assert.equal(a.channels,2);assert.equal(new DataView(a.header).getUint32(40,true),96000*4);
assert.equal(Buffer.compare(Buffer.from(a.chunks[0]),Buffer.from(b.chunks[0])),0);
assert.ok(a.peak<=.881&&a.peak>0);assert.ok(a.waveform.length>0);
const mono=R.synthesize(data,{...base,stereo:false},.25);assert.equal(mono.channels,1);assert.equal(mono.chunks[0].byteLength,24000);
const reversed=R.prepare(demo,{...R.autoMap(demo),armHigh:false});assert.equal(reversed.armed,0);assert.throws(()=>R.synthesize(reversed,base,1));
assert.throws(()=>R.parseCSV('invalid\n1\n2'));
assert.throws(()=>R.renderPlan(data,base,1201));
const custom=R.parseCSV('Time,CH1(us),CH2(us),CH3(us),CH4(us),CH5(us)\n23:59:59.900,1500,1500,988,1500,2012\n00:00:00.000,1500,1500,2012,1500,2012\n00:00:00.100,1500,1500,988,1500,2012');assert.ok(Math.abs(custom.duration-.3)<1e-6);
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
 const start=Date.now();const full=R.synthesize(actualData,{...base,wash:65},77.12705);console.log('Real Seeker flight:',actual.rate.toFixed(2)+' Hz',full.seconds.toFixed(3)+' sec',full.channels+' channels',full.peak.toFixed(3)+' peak','rendered in',Date.now()-start,'ms');
 const args=[Buffer.from(full.header),...full.chunks.map(x=>Buffer.from(x))];if(process.argv[3])fs.writeFileSync(process.argv[3],Buffer.concat(args));
}
console.log('All engine tests passed.');
