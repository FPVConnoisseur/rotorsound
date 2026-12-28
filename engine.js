/* RotorSound DSP & EdgeTX CSV parsing. No external libraries. */
(function (root) {
  'use strict';
  const FS = 48000, MAX_SECONDS = 1200, TAU = 2 * Math.PI;
  const MIN_QUIET_SAMPLES = 30; // 0.6 s of eligible samples at the 50 Hz analysis rate
  const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n));
  const num=(v, fallback, lo, hi)=>Number.isFinite(Number(v))&&v!==''&&v!==null?clamp(Number(v),lo,hi):fallback;
  const DEFAULT = Object.freeze({name:'Seeker 3 · trial',cells:4,chem:'lipo',kv:4000,diam:3,pitch:3,blades:3,idle:4200,rpmScale:100,motor:50,air:65,wash:65,response:35,mix:100,offset:0,stereo:true});
  const DEFAULT_MAP = Object.freeze({roll:'CH1(us)',pitch:'CH2(us)',throttle:'CH3(us)',yaw:'CH4(us)',arm:'CH5(us)',armHigh:true,low:988,mid:1500,high:2012});
  function profile(p={}) {
    return {name:String(p.name||DEFAULT.name).slice(0,80),cells:Math.round(num(p.cells,4,1,8)),chem:['lipo','lihv','liion'].includes(p.chem)?p.chem:'lipo',
      kv:Math.round(num(p.kv,DEFAULT.kv,300,35000)),diam:num(p.diam,3,1,10),pitch:num(p.pitch,3,.5,8),blades:Math.round(num(p.blades,3,2,6)),idle:Math.round(num(p.idle,4200,500,18000)),
      rpmScale:num(p.rpmScale,100,40,160),motor:num(p.motor,50,0,100),air:num(p.air,65,0,100),wash:num(p.wash,DEFAULT.wash,0,100),response:num(p.response,35,5,180),
      mix:num(p.mix,100,0,200),offset:Math.round(num(p.offset,0,-5000,5000)),stereo:p.stereo!==false};
  }
  function rpmEstimate(p) {
    p=profile(p);
    const volts=p.cells*({lipo:3.7,lihv:3.8,liion:3.6}[p.chem]);
    // Calibrated to v0.1 (38,700 rpm at 4S/4800KV/3x3). Not a thrust or motor-load solver.
    const load=Math.pow(3/p.diam,.24)*Math.pow(3/p.pitch,.08)*Math.pow(3/p.blades,.07);
    return Math.max(p.idle+1000,clamp(38700*(volts/14.8)*(p.kv/4800)*load*p.rpmScale/100,1500,220000));
  }
  function csvRows(text, delimiter) {
    let rows=[],row=[],field='',quoted=false;
    for(let i=0;i<text.length;i++){
      const c=text[i]; 
      if(quoted){if(c==='"'&&text[i+1]==='"'){field+='"';i++;}else if(c==='"'){quoted=false;}else field+=c;}
      else if(c==='"'&&field==='')quoted=true;
      else if(c===delimiter){row.push(field.trim());field='';}
      else if(c==='\r'||c==='\n'){if(c==='\r'&&text[i+1]==='\n')i++;row.push(field.trim());if(row.some(Boolean))rows.push(row);row=[];field='';}
      else field+=c;
    }
    if(quoted)throw new Error('CSV has an unfinished quoted field.');
    row.push(field.trim());if(row.some(Boolean))rows.push(row);
    return rows;
  }
  function parseCSV(text) {
    text=String(text).replace(/^\uFEFF/,'');
    const first=text.split(/\r?\n/,1)[0];
    const delimiter=first.includes(';')&&!first.includes(',')?';':',';
    const rows=csvRows(text,delimiter); if(rows.length<3)throw new Error('The CSV needs a header and at least two data rows.');
    const headers=rows.shift(), lower=headers.map(h=>h.toLowerCase().replace(/\s/g,''));
    const find=(n)=>lower.indexOf(n), timeIndex=find('time'),dateIndex=find('date');
    if(timeIndex<0)throw new Error('No Time column found. Import the EdgeTX CSV from your radio’s LOGS folder.');
    const times=[],values=[], warnings=[];let start=null,last=-Infinity,lastDay=0,prevSec=null,skipped=0;
    for(const row of rows){
      const s=row[timeIndex]||'';
      let seconds;
      const match=s.match(/^(\d{1,2}):(\d{2}):(\d{2}(?:[.,]\d+)?)$/);
      if(match){
        const tod=Number(match[1])*3600+Number(match[2])*60+Number(match[3].replace(',','.'));
        if(dateIndex>=0&&/^\d{4}-\d{2}-\d{2}$/.test(row[dateIndex]))seconds=Date.parse(row[dateIndex]+'T00:00:00Z')/1000+tod;
        else{if(prevSec!==null&&tod<prevSec-43200)lastDay+=86400;seconds=lastDay+tod;prevSec=tod;}
      }else if(s!==''&&Number.isFinite(Number(s)))seconds=Number(s);
      else{skipped++;continue;}
      if(!Number.isFinite(seconds)){skipped++;continue;}
      if(start===null)start=seconds;
      const t=Math.round((seconds-start)*1e6)/1e6;
      if(t<=last){skipped++;continue;}
      times.push(t);values.push(row);last=t;
    }
    if(times.length<2)throw new Error('Could not read sufficient increasing timestamps.');
    const diffs=times.slice(1).map((v,i)=>v-times[i]).sort((a,b)=>a-b);
    const step=diffs[Math.floor(diffs.length/2)];
    if(step<=0||step>5)throw new Error('Timestamp interval is unsupported. Expected a sub-second EdgeTX log.');
    const columns=headers.filter((h,i)=>i!==dateIndex&&i!==timeIndex&&values.some(r=>r[i]!==''&&r[i]!=null&&Number.isFinite(Number(r[i]))));
    if(skipped)warnings.push(skipped+' invalid or duplicate timestamp row(s) skipped.');
    if(diffs[diffs.length-1]>Math.max(.5,step*4))warnings.push('Log contains gaps; short gaps are interpolated and gaps over 1 second are held then silenced.');
    if(step>.15)warnings.push('Log rate is below ~7 Hz; fast maneuvers may be less accurate.');
    return {headers,columns,times,values,duration:times.at(-1)+step,step,rate:1/step,warnings};
  }
  function autoMap(log) {
    const out={...DEFAULT_MAP}, find=n=>log.columns.find(h=>h.toLowerCase().replace(/\s/g,'')===n.toLowerCase());
    for(const [key,preferred,raw] of [['roll','CH1(us)','Ail'],['pitch','CH2(us)','Ele'],['throttle','CH3(us)','Thr'],['yaw','CH4(us)','Rud'],['arm','CH5(us)','SA']]) {
      out[key]=find(preferred)||find(raw)||'';
    }
    if(!find('CH5(us)')){out.arm='';}
    return out;
  }
  function prepare(log,map=autoMap(log)){
    const selectors=['roll','pitch','throttle','yaw','arm'];
    const idx=Object.fromEntries(selectors.map(k=>[k,log.headers.indexOf(map[k])]));
    for(const k of selectors.slice(0,4))if(idx[k]<0)throw new Error('Select the '+k+' column in Channel mapping.');
    const low=Number(map.low),mid=Number(map.mid),high=Number(map.high);
    if(!(Number.isFinite(low)&&Number.isFinite(mid)&&Number.isFinite(high)&&low<mid&&mid<high))throw new Error('Channel calibration must have minimum < center < maximum.');
    // Raw EdgeTX sticks are signed ±1024 (physical labels can depend on mode). Output channels use user calibration.
    function limits(k){return /^(ail|ele|thr|rud)$/i.test(map[k])?[-1024,0,1024]:[low,mid,high];}
    const channels=Object.fromEntries(selectors.map(k=>[k,new Float32Array(log.times.length)]));
    const prev={roll:0,pitch:0,throttle:0,yaw:0,arm:1};let missing=0,active=0;
    for(let i=0;i<log.values.length;i++)for(const k of selectors){
      const str=log.values[i][idx[k]],v=str===''||str==null?NaN:Number(str);
      let n=prev[k];
      if(k==='arm'){
        if(idx.arm<0)n=1;
        else if(Number.isFinite(v)){
          // Raw physical switch positions use a signed value, unlike channel outputs in µs.
          const pivot=/^S[A-Z]$/i.test(map.arm)?0:mid;
          n=map.armHigh!==false?+(v>pivot):+(v<pivot);
        }
        else missing++;
        active+=n;
      }else if(Number.isFinite(v)){
        const [a,b,c]=limits(k);
        n=k==='throttle'?clamp((v-a)/(c-a),0,1):clamp((v-b)/(v>=b?c-b:b-a),-1,1);
      }else missing++;
      channels[k][i]=prev[k]=n;
    }
    const warnings=[...log.warnings];if(missing)warnings.push(missing+' missing channel value(s) held at prior value.');
    if(!active)warnings.push('No armed samples found. Check arm channel/direction or choose Always armed if the recording was triggered by arming.');
    if(new Set(selectors.slice(0,4).map(k=>map[k])).size!==4)warnings.push('Multiple stick functions are using the same column.');
    return {times:Float64Array.from(log.times),...channels,duration:log.duration,rate:log.rate,warnings,armed:active};
  }
  // Resample the radio commands at 50 Hz, preserving arm boundaries and gaps.
  // This is an analysis grid, not extra measured data; EdgeTX may have logged at 10 Hz.
  function analysisTrace(data) {
    const rate=50,n=Math.max(1,Math.ceil(data.duration*rate)),time=data.times;
    if(n>180001)throw new Error('Flight analysis supports logs up to one hour.');
    const throttle=new Float32Array(n), motion=new Float32Array(n), tiltCommand=new Float32Array(n), armed=new Uint8Array(n);
    let j=0;
    for(let i=0;i<n;i++){
      const t=i/rate;
      while(j<time.length-2&&time[j+1]<=t)j++;
      if(t>=time[time.length-1]){
        const k=time.length-1;armed[i]=data.arm[k]>0?1:0;throttle[i]=data.throttle[k];
        tiltCommand[i]=Math.max(Math.abs(data.roll[k]),Math.abs(data.pitch[k]));motion[i]=Math.max(tiltCommand[i],Math.abs(data.yaw[k]));continue;
      }
      const gap=time[j+1]-time[j];
      if(gap>1&&t-time[j]>.15)continue;
      const f=gap>1?0:clamp((t-time[j])/Math.max(.000001,gap),0,1);
      // Do not interpolate commands across an arm transition.
      const a=data.arm[j]>0?1:0,b=data.arm[j+1]>0?1:0;
      const u=arr=>a===b?arr[j]+(arr[j+1]-arr[j])*f:arr[j];
      armed[i]=a;throttle[i]=u(data.throttle);
      tiltCommand[i]=Math.max(Math.abs(u(data.roll)),Math.abs(u(data.pitch)));motion[i]=Math.max(tiltCommand[i],Math.abs(u(data.yaw)));
    }
    return {rate,n,throttle,motion,tiltCommand,armed};
  }
  function quantile(arr,q) {
    if(!arr.length)return 0;
    const a=Array.from(arr).sort((x,y)=>x-y),x=(a.length-1)*q,k=Math.floor(x);
    return a[k]+(a[Math.min(k+1,a.length-1)]-a[k])*(x-k);
  }
  // Estimate a typical flight-throttle reference, not physical hover throttle.
  // Find sustained, armed, nearly neutral-axis/steady-throttle intervals, then
  // identify the dominant throttle cluster. Exclude idle and punches.
  function inferReference(trace) {
    const {rate,n,throttle,armed,motion}=trace;
    const candidates=[],active=[];const radius=Math.round(.30*rate),stride=Math.max(1,Math.round(rate/10));
    let airSeconds=0,steadySeconds=0;
    for(let i=0;i<n;i+=stride){
      const x=throttle[i];if(!armed[i]||x<.12||x>.80)continue;
      active.push(x);airSeconds+=stride/rate;
      if(i<radius||i+radius>=n||motion[i]>.18)continue;
      let lo=x,hi=x,quiet=true;
      for(let j=i-radius;j<=i+radius;j+=2){
        if(!armed[j]||motion[j]>.19){quiet=false;break;}
        lo=Math.min(lo,throttle[j]);hi=Math.max(hi,throttle[j]);
      }
      if(quiet&&hi-lo<=.055){candidates.push(x);steadySeconds+=stride/rate;}
    }
    if(steadySeconds>=1.6){
      // Density mode: a narrow recurring cruise cluster beats occasional fast passes.
      const bins=new Float32Array(41);for(const x of candidates){const b=Math.round(x/.025);for(let k=-2;k<=2;k++)if(b+k>=0&&b+k<bins.length)bins[b+k]+=[1,2,3,2,1][k+2];}
      let best=0;for(let i=1;i<bins.length;i++)if(bins[i]>bins[best])best=i;
      const center=best*.025,cluster=candidates.filter(x=>Math.abs(x-center)<=.085);
      const fraction=cluster.length/candidates.length;
      if(cluster.length>=12&&fraction>=.30){
        const reference=clamp(quantile(cluster,.5),.18,.68);
        return {reference,source:'steady',confidence:steadySeconds>=4&&fraction>=.55?'good':'limited',steadySeconds};
      }
    }
    // When stable flight is scarce, blend the non-extreme throttle median with
    // a conservative generic reference; avoid claiming an accurate hover value.
    if(active.length>=12&&airSeconds>=1.5)
      return {reference:clamp(.55*quantile(active,.5)+.45*.33,.20,.60),source:'fallback',confidence:'limited',steadySeconds};
    return {reference:.33,source:'default',confidence:'limited',steadySeconds};
  }
  // Recovery-triggered wash: low throttle merely establishes descent potential.
  // No sharp throttle drop is needed, and the effect starts ONLY on a rising
  // recovery command that exceeds the inferred reference by 22%, after
  // accumulating descent potential below that reference. This includes shallow
  // descents and rejects many low-throttle aerobatic returns to cruise.
  function analyzeRecovery(trace,est) {
    const {rate,n,throttle,armed,motion}=trace, h=est.reference, dt=1/rate;
    const wash=new Float32Array(n);let descent=0,airEvidence=0,airborne=false,lowTime=0,lastLow=-Infinity,quietIdle=0,catchActive=false,catchAge=0,level=0;
    for(let i=0;i<n;i++){
      const t=i/rate, th=throttle[i];
      if(!armed[i]){descent=0;airEvidence=0;airborne=false;lowTime=0;lastLow=-Infinity;quietIdle=0;catchActive=false;catchAge=0;level=0;continue;}
      if(th>h*.70)airEvidence+=dt;else if(!airborne)airEvidence=Math.max(0,airEvidence-dt);
      if(airEvidence>=.55)airborne=true;
      // Avoid a false catch after a long, quiet, near-zero-throttle ground idle.
      quietIdle=th<.035&&motion[i]<.10?quietIdle+dt:0;
      if(quietIdle>=10){airborne=false;airEvidence=0;descent=0;lowTime=0;lastLow=-Infinity;catchActive=false;catchAge=0;level=0;}
      if(!airborne)continue;
      const low=clamp((h-th)/h,0,1);
      if(low>.12){lowTime+=dt;lastLow=t;}
      else if(t-lastLow>1.1)lowTime=0;
      descent+=(low-descent)*(1-Math.exp(-dt/(low>.04?.72:.80)));
      const before=throttle[Math.max(0,i-Math.round(.20*rate))], rise=th-before;
      if(!catchActive&&lowTime>=.28&&descent>.12&&th>=1.22*h&&rise>=.12*h){
        catchActive=true;catchAge=0;lowTime=0;
      }
      if(catchActive){catchAge+=dt;if((th<h*.42&&rise<=0)||descent<.025||catchAge>3.5)catchActive=false;}
      const target=catchActive?descent*clamp((th-.48*h)/(.76*h),0,1):0;
      level+=(target-level)*(1-Math.exp(-dt/(target>level?.055:.24)));
      wash[i]=clamp(level,0,1);
    }
    return {...est,rate,wash,events:findWashEvents(wash,rate),detector:'recovery-v0.3'};
  }
  function findWashEvents(wash,rate) {
    const events=[];let current=null;
    for(let i=0;i<wash.length;i++){
      const strength=wash[i];
      if(strength>=.055){
        if(!current)current={start:i/rate,end:i/rate,peak:i/rate,strength};
        current.end=i/rate;
        if(strength>current.strength){current.strength=strength;current.peak=i/rate;}
      }else if(current){if(current.strength>=.09)events.push(current);current=null;}
    }
    if(current&&current.strength>=.09)events.push(current);
    return events;
  }
  // Physics-informed heuristic, NOT trained or calibrated as a probability or a
  // reconstruction of actual velocity. A powered rotor can encounter its wake
  // without a throttle increase. Accumulate a leaky thrust-deficit history and
  // a separate uncertainty penalty for recent roll/pitch commands (not attitude).
  // Keep the recovery path, but add a bounded, weaker sustained-descent path.
  function analyzeStickFlight(data,options={}) {
    const trace=analysisTrace(data),est=inferReference(trace);
    const legacy=analyzeRecovery(trace,est);
    if(options.mode!=='continuous')return legacy;
    const {n,rate,throttle,tiltCommand,motion,armed}=trace,h=est.reference,dt=1/rate;
    const wash=new Float32Array(n),continuous=new Float32Array(n);
    let descent=0,tilt=0,airEvidence=0,airborne=false,quietIdle=0,level=0,poweredTime=0;
    for(let i=0;i<n;i++){
      if(!armed[i]){descent=tilt=airEvidence=quietIdle=level=poweredTime=0;airborne=false;continue;}
      const th=throttle[i],relative=th/h;
      if(relative>.7)airEvidence+=dt;else if(!airborne)airEvidence=Math.max(0,airEvidence-dt);
      if(airEvidence>=.55)airborne=true;
      quietIdle=th<.035&&motion[i]<.10?quietIdle+dt:0;
      if(quietIdle>=10){descent=tilt=airEvidence=level=poweredTime=0;airborne=false;}
      if(!airborne)continue;
      tilt+=(tiltCommand[i]-tilt)*(1-Math.exp(-dt/(tiltCommand[i]>tilt?.13:.65)));
      // Squared command is only a crude relative thrust proxy. Saturate and leak
      // to avoid integrating unknown acceleration into an unbounded velocity.
      const deficit=clamp(1-relative*relative,0,1);
      descent+=(deficit-descent)*(1-Math.exp(-dt/(deficit>descent?1.05:.48)));
      const powered=clamp((relative-.30)/.38,0,1);
      const belowReference=clamp((1.02-relative)/.17,0,1);
      poweredTime=powered>.25&&belowReference>.20?poweredTime+dt:Math.max(0,poweredTime-3*dt);
      const persistence=clamp((poweredTime-.45)/.70,0,1);
      const calm=1-clamp((tilt-.09)/.30,0,1);
      const target=.40*clamp((descent-.22)/.58,0,1)*powered*belowReference*persistence*calm;
      level+=(target-level)*(1-Math.exp(-dt/(target>level?.11:.22)));
      continuous[i]=clamp(level,0,1);
      // Recovery remains a strong cue; the additional route is not gated on a spike.
      wash[i]=Math.max(continuous[i],legacy.wash[i]);
    }
    return {...est,rate,wash,events:findWashEvents(wash,rate),detector:'continuous-v0.4-experimental'};
  }
  // Camera motion is corroboration, not an independent trigger or a measured
  // acoustic intensity. A validated match may modestly shift/reweight an EXISTING
  // stick candidate; missing, noisy or inconclusive motion preserves the baseline.
  function cameraAssist(data,base,match) {
    const c=match?.camera,off=Number(match?.offsetMs)/1000;
    if(!match?.ok||!c||!Number.isFinite(off)||Math.abs(off)>5||match.score<.58||!c.jitter||!c.motion||!c.texture||!c.usable||c.rate!==50||c.coverage<.85||c.jitter.length!==c.motion.length||c.jitter.length!==c.usable.length||c.texture.length!==c.jitter.length)return base;
    const trace=analysisTrace(data),rate=base.rate,n=base.wash.length;
    const evidence=new Float32Array(n),texture=new Float32Array(n),valid=new Uint8Array(n),quiet=[];
    for(let i=0;i<n;i++){
      const k=Math.round((i/rate-off)*c.rate);if(k<0||k>=c.jitter.length||!c.usable[k]||!trace.armed[i]||!Number.isFinite(c.jitter[k]+c.motion[k]+c.texture[k]))continue;
      // Strong commanded acro rotation is not a prop-wash signature. Do not
      // use it as positive evidence, even if gyro-derived noise is high.
      const gate=clamp((.65-trace.motion[i])/.25,0,1)*clamp((250-c.motion[k])/100,0,1);
      valid[i]=gate>.5?1:0;evidence[i]=c.jitter[k]*gate;texture[i]=c.texture[k]*gate;
      if(valid[i]&&trace.motion[i]<.15&&c.motion[k]<70&&base.wash[i]<.055&&trace.throttle[i]>.15&&trace.throttle[i]<.8)quiet.push(evidence[i]);
    }
    // Conservative engineering starting points, NOT fitted thresholds. Use a
    // flight-specific noise floor and require a persistent corroborating burst.
    if(quiet.length<MIN_QUIET_SAMPLES)return base;
    const floor=Math.max(6,2.8*quantile(quiet,.5)),wash=Float32Array.from(base.wash),changed=new Uint8Array(n),overlay=new Float32Array(n),assisted=[];
    for(const event of base.events){
      const a=Math.max(0,Math.floor((event.start-.35)*rate)),b=Math.min(n-1,Math.ceil((event.end+.25)*rate));let peak=-1;
      for(let i=a;i<=b;i++)if(valid[i]&&texture[i]>=floor*.6&&(peak<0||evidence[i]>evidence[peak]))peak=i;
      if(peak<0||evidence[peak]<floor)continue;
      let left=peak,right=peak;const level=Math.max(floor,evidence[peak]*.50);
      while(left>a&&valid[left-1]&&evidence[left-1]>=level&&texture[left-1]>=floor*.6)left--;
      while(right<b&&valid[right+1]&&evidence[right+1]>=level&&texture[right+1]>=floor*.6)right++;
      if((right-left+1)/rate<.20)continue;
      const shift=clamp(peak/rate-event.peak,-.35,.35),strength=event.strength;
      const support=clamp((evidence[peak]-floor)/(evidence[peak]+floor),0,1);
      // Boost a weak but corroborated catch gently, bounded by 2x, with no
      // calibrated claim about acoustic amplitude. Strong catches stay strong.
      const gain=Math.max(1,Math.min(2,(.12+.32*support)/Math.max(.09,strength)));
      const first=Math.max(0,Math.floor((event.start-.36)*rate)),last=Math.min(n-1,Math.ceil((event.end+.36)*rate));
      const src=i=>i>=Math.ceil(event.start*rate-1e-6)&&i<=Math.floor(event.end*rate+1e-6)?base.wash[i]:0;
      for(let i=first;i<=last;i++){
        if(!trace.armed[i])continue;
        const x=i-shift*rate,k=Math.floor(x),f=x-k;
        const orig=src(i),moved=src(k)*(1-f)+src(k+1)*f;
        if(orig===0&&moved===0)continue;
        const local=valid[i]?clamp(evidence[i]/Math.max(floor,evidence[peak]),0,1):0;
        const refined=.25*orig+.75*moved*gain*(.70+.30*local);
        changed[i]=1;overlay[i]=Math.max(overlay[i],clamp(refined,0,1));
      }
      assisted.push({originalPeak:event.peak,cameraPeak:peak/rate,shift,observedRate:evidence[peak],gain,noiseFloor:floor});
    }
    for(let i=0;i<n;i++)if(changed[i])wash[i]=overlay[i];
    return {...base,wash,events:findWashEvents(wash,rate),detector:base.detector+'+camera-experimental',stickOnlyEvents:base.events,cameraAssisted:assisted};
  }
  // v0.6: the camera changes the envelope of stick-supported candidates, not
  // their underlying existence. Work in log time, honoring the active manual
  // alignment after the source has independently passed flight matching.
  function refineMotion(data,base,options={}){
    const cm=options.cameraMatch,vm=options.visualMatch,rate=base.rate,n=base.wash.length;
    const activeOffset=Number(options.offsetMs);
    const has=(m,visual)=>{const c=m?.camera;
      return !!(m?.ok&&m.score>=.58&&c&&c.rate===rate&&c.coverage>=.65&&
        c.motion&&c.usable?.length===c.motion.length&&(visual?c.score?.length===c.motion.length:c.jitter?.length===c.motion.length&&c.texture?.length===c.motion.length));
    };
    const gyro=has(cm,false),vision=has(vm,true);
    if(!gyro&&!vision)return base;
    const trace=analysisTrace(data);
    function sample(m,visual){
      if(!has(m,visual))return null;
      const c=m.camera,offset=(Number.isFinite(activeOffset)?activeOffset:m.offsetMs)/1000;
      if(!Number.isFinite(offset)||Math.abs(offset)>5)return null;
      const values=new Float32Array(n),valid=new Uint8Array(n),quiet=[];
      for(let i=0;i<n;i++){
        const k=Math.round((i/rate-offset)*c.rate);
        if(k<0||k>=c.usable.length||!c.usable[k]||!trace.armed[i])continue;
        const val=visual?c.score[k]:c.jitter[k],slow=c.motion[k];
        if(!Number.isFinite(val+slow)||val<0)continue;
        // A strong requested acro rotation is not positive wash evidence.
        const commandGate=clamp((.70-trace.motion[i])/.32,0,1);
        const rotationGate=clamp((260-slow)/120,0,1);
        const gate=commandGate*rotationGate;
        if(gate<.55)continue;
        valid[i]=1;values[i]=val*gate;
        if(trace.motion[i]<.16&&slow<70&&base.wash[i]<.055&&trace.throttle[i]>.12&&trace.throttle[i]<.8)quiet.push(values[i]);
      }
      // A noise floor without enough quiet observations is not a valid
      // calibration. Exclude this source from positive AND negative evidence.
      if(quiet.length<MIN_QUIET_SAMPLES)return null;
      const floor=Math.max(visual ? .010 : 6,(visual?2.0:2.8)*quantile(quiet,.5));
      return {values,valid,floor,quiet:quiet.length,visual};
    }
    const g=sample(cm,false),v=sample(vm,true);
    if(!g&&!v)return base;
    const wash=Float32Array.from(base.wash),assisted=[];
    // Nearby powered descent/catch candidates may describe one physical event.
    const groups=[];
    for(const e of base.events){
      const last=groups.at(-1);
      if(last&&e.start-last.end<=.50){last.end=e.end;last.events.push(e);if(e.strength>last.strength){last.strength=e.strength;last.peak=e.peak;}}
      else groups.push({...e,events:[e]});
    }
    const norm=(s,i)=>s&&s.valid[i]?clamp((s.values[i]-s.floor*(s.visual ? .65 : .42))/(s.floor*(s.visual?4.0:2.5)-s.floor*(s.visual ? .65 : .42)),0,1):0;
    for(const group of groups){
      const a=Math.max(0,Math.floor((group.start-.32)*rate)),b=Math.min(n-1,Math.ceil((group.end+.45)*rate));
      const len=b-a+1,target=new Float32Array(len),coverage=new Uint8Array(len);
      let peak=-1,highRun=0,maxRun=0,usable=0,agree=0,hasVisual=0,hasGyro=0;
      for(let i=a;i<=b;i++){
        const j=i-a,vg=!!g?.valid[i],vv=!!v?.valid[i],gn=norm(g,i),vn=norm(v,i);
        if(vg||vv){coverage[j]=1;usable++;}
        if(vg)hasGyro++;if(vv)hasVisual++;
        // If both signals are reliable, prefer agreement; reduce isolated gyro
        // spikes that have little corresponding high-frequency image motion.
        let s=vv&&vg ? .70*Math.sqrt(gn*vn)+.30*vn : vv ? .80*vn : vg ? .90*gn : 0;
        if(trace.throttle[i]<base.reference*.23)s=0; // rotors barely powered
        if(vv&&vg&&gn>.2&&vn>.2)agree++;
        target[j]=s;
        const supported=(vg&&g.values[i]>=g.floor&&cm.camera.texture[Math.round((i/rate-(Number.isFinite(activeOffset)?activeOffset:cm.offsetMs)/1000)*rate)]>=g.floor*.55&&(!vv||vn>.12))||(vv&&v.values[i]>=v.floor*1.4&&(!vg||gn>.08||vn>.40));
        highRun=supported?highRun+1:0;maxRun=Math.max(maxRun,highRun);
        if(peak<0||s>target[peak])peak=j;
      }
      const corroborated=peak>=0&&maxRun>=Math.round(.18*rate)&&target[peak]>.13;
      if(corroborated){
        // Smooth the observed envelope (roughly 60 ms), rather than shift a
        // guessed recovery peak by a fixed amount. Undercalibrated amplitude
        // is intentionally bounded; force zero at invalid / disarmed samples.
        let smooth=0;
        for(let j=0;j<len;j++){
          const i=a+j;
          smooth+=(target[j]-smooth)*(1-Math.exp(-1/(rate*.055)));
          const edge=clamp(Math.min(j,len-1-j)/(rate*.12),0,1);
          const observed=.70*smooth;
          if(!trace.armed[i]){wash[i]=0;continue;}
          if(coverage[j])wash[i]=clamp(base.wash[i]*(1-.86*edge)+observed*.86*edge,0,.78);
        }
        assisted.push({originalPeak:group.peak,motionPeak:(a+peak)/rate,source:hasVisual&&hasGyro?'camera+visual':hasVisual?'visual':'camera',observedStrength:target[peak],agreementSamples:agree,noiseFloor:g?.floor??null,visualFloor:v?.floor??null});
      }else if(usable/len>.75){
        // Silence is only tentative negative evidence, and only when a
        // properly matched signal is valid across the event. Never delete a
        // candidate due to missing data. Strong turns can invalidate it.
        const factor=hasVisual/len>.75&&v.quiet>=MIN_QUIET_SAMPLES?(hasGyro/len>.75 ? .45 : .62) : hasGyro/len>.75&&g.quiet>=MIN_QUIET_SAMPLES ? .72 : 1;
        for(let i=a;i<=b;i++){const edge=clamp(Math.min(i-a,b-i)/(rate*.12),0,1);if(coverage[i-a])wash[i]*=1-(1-factor)*edge;}
      }
    }
    return {...base,wash,events:findWashEvents(wash,rate),detector:base.detector+'+motion-v0.6',stickOnlyEvents:base.events,cameraAssisted:assisted,
      motionSources:{camera:!!g,visual:!!v}};
  }
  function analyzeFlight(data,options={}) {
    // Auto retains the conservative stick-only fallback. A verified motion
    // source enables powered-descent candidates and evidence-shaped timing.
    const mode=options.mode==='auto'?(options.cameraMatch?.ok||options.visualMatch?.ok?'continuous':'recovery'):options.mode;
    const base=analyzeStickFlight(data,{...options,mode});
    if(options.mode==='auto'||options.mode==='continuous'||options.visualMatch?.ok){
      const refined=refineMotion(data,base,options);
      // A matched recording can still lack usable quiet reference samples.
      // In automatic mode preserve the conservative radio-only detector if
      // neither source can participate; keep explicit continuous mode intact.
      if(options.mode==='auto'&&mode==='continuous'&&refined===base)
        return {...analyzeStickFlight(data,{...options,mode:'recovery'}),motionSources:{camera:false,visual:false}};
      return refined;
    }
    return options.cameraMatch?cameraAssist(data,base,{...options.cameraMatch,offsetMs:options.offsetMs??options.cameraMatch.offsetMs}):base;
  }
  // User marks video-relative times. Accept seconds or m:ss(.sss) and reject
  // ambiguous or out-of-range values rather than silently clipping them.
  function parseMarkers(text) {
    if(!String(text||'').trim())return [];
    const parts=String(text).split(',');
    if(parts.length>200)throw new Error('Enter at most 200 timestamps per field.');
    const values=parts.map(part=>{
      const s=part.trim();
      if(/^\d+(?:\.\d+)?$/.test(s))return Number(s);
      const m=s.match(/^(\d+):(\d{1,2}(?:\.\d+)?)$/);
      if(m&&Number(m[2])<60)return Number(m[1])*60+Number(m[2]);
      throw new Error('Invalid timestamp: '+(s||'(blank)')+'. Use seconds or m:ss, separated by commas.');
    });
    if(values.some(x=>!Number.isFinite(x)||x<0||x>3600))throw new Error('Timestamp is outside the supported range.');
    return [...new Set(values)].sort((a,b)=>a-b);
  }
  function feedbackPlan(data,automatic,options={}) {
    const offset=Number(options.offsetMs||0)/1000,confirmed=options.confirmed||[],rejected=options.rejected||[];
    const rate=automatic.rate,trace=analysisTrace(data),n=automatic.wash.length;
    const validate=arr=>arr.map(video=>{
      const t=video+offset,i=Math.round(t*rate);
      if(!Number.isFinite(video)||video<0||t<0||t>=data.duration||i>=n||!trace.armed[i])
        throw new Error('Timestamp '+video+'s is outside armed logged footage at this camera offset.');
      return {video,t,i};
    });
    const plus=validate(confirmed),minus=validate(rejected);
    for(const a of plus)if(minus.some(b=>Math.abs(a.t-b.t)<.45))throw new Error('A confirmed and incorrect timestamp are too close together.');
    const mode=options.assist==='exact'?'exact':options.assist==='off'?'off':'snap';
    if(mode==='off')return {...automatic,applied:[],assist:mode};
    const wash=Float32Array.from(automatic.wash),applied=[];
    const nearest=(t,limit=.85)=>automatic.events.filter(e=>t>=e.start-.15&&t<=e.end+.15||Math.abs(e.peak-t)<=limit)
      .sort((a,b)=>Math.abs(a.peak-t)-Math.abs(b.peak-t))[0];
    // Matching negatives remove the original whole event; unmatched negatives
    // suppress a short local window. Keep smooth margins on the audio envelope.
    const rejectedEvents=new Set();
    for(const a of minus){
      const e=nearest(a.t);if(e)rejectedEvents.add(e);
      applied.push({kind:'rejected',video:a.video,logTime:a.t,matched:!!e});
      const start=e?e.start-.16:a.t-.6,end=e?e.end+.25:a.t+.6;
      for(let i=Math.max(0,Math.floor((start-.18)*rate));i<Math.min(n,Math.ceil((end+.18)*rate));i++){
        const t=i/rate,f=clamp(Math.max(start-t,t-end)/.18,0,1);wash[i]*=f;
      }
    }
    if(mode==='exact')for(const a of plus){
      const e=nearest(a.t);
      if(e)for(let i=Math.max(0,Math.floor((e.start-.12)*rate));i<Math.min(n,Math.ceil((e.end+.25)*rate));i++)wash[i]=0;
    }
    for(const a of plus){
      const e=nearest(a.t);
      if(e&&rejectedEvents.has(e))throw new Error('Confirmed and incorrect timestamps match the same predicted event.');
      if(e&&mode==='snap'){applied.push({kind:'confirmed',video:a.video,logTime:e.peak,matched:true});continue;}
      let ix=a.i;
      // If no existing event is close, prefer a nearby powered recovery cue,
      // but use the marker itself when no distinct cue exists. Steady wash is valid.
      if(mode==='snap'){
        let best=0;
        for(let i=Math.max(0,a.i-Math.round(.65*rate));i<=Math.min(n-1,a.i+Math.round(.65*rate));i++){
          if(!trace.armed[i])continue;
          const rise=Math.max(0,trace.throttle[i]-trace.throttle[Math.max(0,i-Math.round(.18*rate))]);
          const score=rise*(1-Math.abs(i-a.i)/(.80*rate));
          if(score>best&&rise>.055){best=score;ix=i;}
        }
      }
      // Exact mode replaces the matched automatic event rather than layering a
      // second onset. The marker is the peak, not the beginning of the fade.
      const strength=clamp(e?e.strength:.18+automatic.wash[ix]*.40,.16,.75);
      for(let i=Math.max(0,ix-Math.round(.27*rate));i<Math.min(n,ix+Math.round(1.12*rate));i++){
        if(!trace.armed[i])continue;
        const delta=(i-ix)/rate,envelope=delta<0?Math.exp(delta/.065):Math.exp(-delta/.28);
        wash[i]=Math.max(wash[i],strength*envelope);
      }
      applied.push({kind:'confirmed',video:a.video,logTime:ix/rate,matched:!!e});
    }
    return {...automatic,wash,events:findWashEvents(wash,rate),applied,assist:mode};
  }
  function reviewedPredictions(automatic,options={},range=[0,Infinity]) {
    if(!options.reviewed)return {inferredRejected:[],uncertain:[]};
    const offset=Number(options.offsetMs||0)/1000,confirmed=options.confirmed||[],inferredRejected=[],uncertain=[];
    for(const e of automatic.events){
      const start=e.start-offset,end=e.end-offset,peak=e.peak-offset;
      if(peak<range[0]||peak>range[1])continue;
      // Approximate labels: don't treat the rest of a matching event as a
      // false positive just because a pilot marked its visible peak or tail.
      // Also exclude predictions very near a marker from automatic negatives.
      const nearby=confirmed.some(t=>t>=start-.65&&t<=end+.65||Math.abs(t-peak)<=1);
      const event={start:Math.max(range[0],start),end:Math.min(range[1],end),peak,strength:e.strength};
      (nearby?uncertain:inferredRejected).push(event);
    }
    return {inferredRejected,uncertain};
  }
  function trainingRecord(data,settings,mapping,automatic,feedback,options={}) {
    const plan=renderPlan(data,settings,options.duration||0),start=plan.start;
    const displayStart=Math.min(plan.seconds,Math.max(0,-start)),displayEnd=Math.min(plan.seconds,data.duration-start);
    // Deliberately export only normalized relative stick data, not the original
    // CSV's calendar time, GPS, radio serial or unrelated telemetry.
    const range=[displayStart,Math.max(displayStart,displayEnd)];
    const review=reviewedPredictions(automatic,{...options,offsetMs:Math.round(start*1000)},range);
    return {format:'RotorSound-training',version:1,engineVersion:'0.6.1',
      source:options.demo?'synthetic-demo':'user-flight',profile:profile(settings),mapping:{...mapping},
      log:{duration:data.duration,sampleRate:data.rate,columns:['logSeconds','throttle','roll','pitch','yaw','armed'],
        samples:Array.from(data.times,(t,i)=>[t,data.throttle[i],data.roll[i],data.pitch[i],data.yaw[i],data.arm[i]>0?1:0])},
      annotations:{timebase:'video-seconds',offsetMs:Math.round(start*1000),reviewed:!!options.reviewed,
        reviewRangeVideo:range,confirmed:[...(options.confirmed||[])],rejected:[...(options.rejected||[])],inferredRejected:review.inferredRejected,uncertainPredictions:review.uncertain},
      automatic:{detector:automatic.detector,reference:automatic.reference,source:automatic.source,confidence:automatic.confidence,events:automatic.events,...(automatic.motionSources?{motionSources:automatic.motionSources}:{}),...(automatic.stickOnlyEvents?{stickOnlyEvents:automatic.stickOnlyEvents,cameraAssisted:automatic.cameraAssisted}:{})},
      ...(options.cameraMatch?.ok?{camera:{model:options.cameraMatch.camera.model,offsetMs:options.cameraMatch.offsetMs,score:options.cameraMatch.score,duration:options.cameraMatch.camera.duration,rate:10,columns:['videoSeconds','oscillationDegPerSec','rotationDegPerSec','usable'],samples:Array.from({length:Math.floor(options.cameraMatch.camera.jitter.length/5)},(_,i)=>[i/10,options.cameraMatch.camera.jitter[i*5],options.cameraMatch.camera.motion[i*5],options.cameraMatch.camera.usable[i*5]])}}:{}),
      ...(options.visualMatch?.ok?{visual:{model:'Optical flow (experimental)',offsetMs:options.visualMatch.offsetMs,score:options.visualMatch.score,duration:options.visualMatch.camera.duration,rate:10,columns:['videoSeconds','relativeMotionScore','slowMotionProxy','usable'],samples:Array.from({length:Math.floor(options.visualMatch.camera.score.length/5)},(_,i)=>[i/10,options.visualMatch.camera.score[i*5],options.visualMatch.camera.motion[i*5],options.visualMatch.camera.usable[i*5]])}}:{}),
      rendering:{flutter:options.flutter==='fc'?'fc':options.flutter==='irregular'?'irregular':'classic',assist:feedback.assist,applied:feedback.applied,events:feedback.events}
    };
  }
  function renderPlan(data,p,requestedDuration=0) {
    p=profile(p);const start=p.offset/1000;
    const available=Math.max(0,data.duration-start);
    if(start>=data.duration)throw new Error('Offset is beyond the end of the flight log.');
    const seconds=requestedDuration>0?Number(requestedDuration):available;
    if(!Number.isFinite(seconds)||seconds<=0)throw new Error('Invalid output duration.');
    if(seconds>MAX_SECONDS)throw new Error('Output exceeds 20 minutes. Set a shorter output duration.');
    return {start,seconds,frames:Math.max(1,Math.round(seconds*FS)),channels:p.stereo?2:1};
  }
  function rng32(seed=294387){return ()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return (seed>>>0)/4294967296;};}
  function wavHeader(frames,channels=2) {
    const b=new ArrayBuffer(44),v=new DataView(b);const s=(i,t)=>{for(let j=0;j<t.length;j++)v.setUint8(i+j,t.charCodeAt(j));};
    const bytes=frames*channels*2;s(0,'RIFF');v.setUint32(4,36+bytes,true);s(8,'WAVE');s(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,channels,true);
    v.setUint32(24,FS,true);v.setUint32(28,FS*channels*2,true);v.setUint16(32,channels*2,true);v.setUint16(34,16,true);s(36,'data');v.setUint32(40,bytes,true);return b;
  }
  // Synthesize directly to bounded PCM chunks (no giant floating-point audio buffer).
  function synthesize(data,settings,duration=0,onProgress=()=>{},options={}) {
    const p=profile(settings),plan=renderPlan(data,p,duration);
    if(!data.armed)throw new Error('No armed samples in the selected mapping.');
    const {start,frames,channels}=plan, maxRPM=rpmEstimate(p), random=rng32();
    const powerAlpha=1-Math.exp(-1/(FS*p.response/1000)),envAlpha=1-Math.exp(-1/(FS*.025));
    // A/B synthesis mode only: do not change the wash envelope or detector.
    const irregular=options.flutter==='irregular', fc=options.flutter==='fc', flutterRandom=rng32(671623);
    const fcRandom=rng32(903127), correctionAlpha=1-Math.exp(-1/(FS*.006));
    const fcStates=Array.from({length:4},()=>({left:0,target:0,value:0}));
    const burstSmoothing=1-Math.exp(-1/(FS*.035));
    const jitterSmoothing=1-Math.exp(-1/(FS*.012));
    const harmonics=[1,p.blades,2*p.blades,3*p.blades,4*p.blades,7,14];
    const weights=[.11,1,.43,.20,.10,.12,.06], mixer=[[1,1,-1],[-1,1,1],[-1,-1,-1],[1,-1,1]];
    const motors=mixer.map((m,i)=>{
      const pan=i===0||i===3?-.35:.35;
      return {m,power:0,phase:random()*TAU,phases:harmonics.map(()=>random()*TAU),
        hp:0,lp:0,rough:0,washPhase:i*1.57,panLeft:Math.sqrt((1-pan)/2),
        panRight:Math.sqrt((1+pan)/2),jitter:0,burst:0,burstTarget:0,burstFrames:0,flutterHz:13+i*4};
    });
    const airFactor=p.air/65,motorFactor=p.motor/50,mix=p.mix/100;
    const hpA=1-Math.exp(-TAU*450/FS),lpA=1-Math.exp(-TAU*8500/FS);
    const chunkFrames=FS*2, chunks=[];let peak=0,ptr=0,env=0;
    const automatic=p.wash>0?analyzeFlight(data,options):null;
    const analysis=automatic?feedbackPlan(data,automatic,{...options,offsetMs:p.offset}):null;
    const washTrace=analysis?.wash, washRate=analysis?.rate||50;
    const t=data.times,n=t.length;
    while(ptr<n-2&&t[ptr+1]<start)ptr++;
    let count=0;
    for(let chunkStart=0;chunkStart<frames;chunkStart+=chunkFrames){
      const len=Math.min(chunkFrames,frames-chunkStart),out=new Int16Array(len*channels);
      for(let j=0;j<len;j++){
        const ix=chunkStart+j,ts=start+ix/FS;
        while(ptr<n-2&&t[ptr+1]<=ts)ptr++;
        let r=0,q=0,y=0,th=0,armed=0;
        if(ts>=0&&ts<data.duration){
          const gap=t[ptr+1]-t[ptr],f=clamp((ts-t[ptr])/Math.max(.000001,gap),0,1);
          const u=(arr)=>ts>=t[n-1]?arr[n-1]:gap>1?(ts-t[ptr]<.15?arr[ptr]:0):arr[ptr]+(arr[ptr+1]-arr[ptr])*f;
          r=u(data.roll);q=u(data.pitch);y=u(data.yaw);th=u(data.throttle);
          armed=ts>=t[n-1]?data.arm[n-1]:(gap>1&&ts-t[ptr]>.15)?0:data.arm[ptr];
        }
        env+=(armed-env)*envAlpha;
        // The complete log is analyzed before rendering. Positive offset trims the
        // resulting timeline, not the flight history that drives recovery prediction.
        let turbulence=0;
        if(washTrace&&ts>=0&&ts<data.duration){
          const wx=ts*washRate,wi=Math.min(washTrace.length-1,Math.floor(wx));
          turbulence=washTrace[wi]+(washTrace[Math.min(wi+1,washTrace.length-1)]-washTrace[wi])*(wx-wi);
        }
        let l=0,rr=0;
        const fcActive=fc&&turbulence>0&&env>0.00001;
        let fcMean=0,fcMax=1;
        if(fcActive){
          for(const state of fcStates){
            if(state.left--<=0){state.target=fcRandom()*2-1;state.left=Math.round(FS*(.012+fcRandom()*.032));}
            state.value+=(state.target-state.value)*correctionAlpha;fcMean+=state.value/4;
          }
          for(const state of fcStates)fcMax=Math.max(fcMax,Math.abs(state.value-fcMean)/1.2);
        }else if(fc){for(const state of fcStates){state.left=0;state.target=0;state.value=0;}}
        if(env>0.00001){
          for(let i=0;i<4;i++){
            const m=motors[i],cmd=clamp(th+mix*(.19*(m.m[0]*r+m.m[1]*q)+.12*m.m[2]*y),0,1);
            m.power+=(cmd-m.power)*powerAlpha;
            m.rough+=(random()*2-1-m.rough)*.003;
            const rough=p.wash/100*turbulence;
            m.washPhase=(m.washPhase+TAU*(13+i*4+m.rough*5)/FS)%TAU;
            let flutter=.075*Math.sin(m.washPhase)+.14*m.rough;
            let ampMod=rough*.20*Math.sin(m.washPhase+.9),noiseBoost=3;
            if(irregular&&rough>0){
              // Independent, deterministic per-motor bursts at irregular intervals.
              // Smooth changes so the experiment does not introduce clicks.
              if(m.burstFrames--<=0){
                m.burstTarget=.25+flutterRandom()*1.15;
                m.burstFrames=Math.round(FS*(.035+flutterRandom()*.16));
                m.flutterHz=8+i*3+flutterRandom()*18;
              }
              m.burst+=(m.burstTarget-m.burst)*burstSmoothing;
              m.jitter+=(flutterRandom()*2-1-m.jitter)*jitterSmoothing;
              m.washPhase=(m.washPhase+TAU*(m.flutterHz-(13+i*4+m.rough*5))/FS+TAU)%TAU;
              flutter=m.burst*(.026*Math.sin(m.washPhase)+1.65*m.jitter);
              ampMod=rough*m.burst*(.10*Math.sin(m.washPhase+.9)+3.2*m.jitter);
              noiseBoost=3*m.burst;
            }
            const local=fc?clamp(rough/.64,0,1):0;
            if(fc){flutter+=local*1.15*m.rough;ampMod+=local*rough*.85*m.rough;}
            // Independent, common-mode-removed motor corrections reproduce
            // the approved flutter experiment without changing mean RPM.
            const fcCorrection=fcActive?rough*.22*(fcStates[i].value-fcMean)/fcMax:0;
            const rpm=(p.idle+(maxRPM-p.idle)*Math.pow(m.power,.72))*(1+(i-1.5)*.009+rough*flutter+fcCorrection);
            const hz=rpm/60;m.phase=(m.phase+TAU*hz/FS)%TAU;
            let tone=0;
            for(let h=0;h<harmonics.length;h++){
              const hHz=harmonics[h]*hz;if(hHz>=FS*.49)continue;
              const aliasTaper=clamp((FS*.49-hHz)/(FS*.06),0,1);
              const fl=h===0||h>=5?motorFactor:1;
              tone+=weights[h]*fl*aliasTaper*Math.sin(harmonics[h]*m.phase+m.phases[h]);
            }
            const noise=(random()*2-1)*1.732;
            m.hp+=(noise-m.hp)*hpA; m.lp+=(noise-m.hp-m.lp)*lpA;
            const amp=.025+.24*Math.pow(m.power,.85);
            const v=amp*(tone*(1+ampMod)+.8*m.lp*(.25+m.power)*airFactor*(1+rough*noiseBoost));
            l+=v*m.panLeft;rr+=v*m.panRight;
          }
        }
        const fade=Math.min(1,(ix+1)/(FS*.045),(frames-ix)/(FS*.045)),amp=env*fade;
        const a=Math.tanh(l*1.4)*amp,b=Math.tanh(rr*1.4)*amp;
        if(channels===2){out[j*2]=Math.round(a*32767);out[j*2+1]=Math.round(b*32767);peak=Math.max(peak,Math.abs(out[j*2]),Math.abs(out[j*2+1]));}
        else{out[j]=Math.round((a+b)*.5*32767);peak=Math.max(peak,Math.abs(out[j]));}
      }
      chunks.push(out);count+=len;onProgress(.94*count/frames);
    }
    // Normalize consistently to v0.1's -1.1 dBFS peak without amplifying an almost silent export.
    const gain=peak>0?Math.min(5,.88*32767/peak):1;const waveform=[];
    const bucket=Math.max(1,Math.ceil(frames/220));let bucketPeak=0,frame=0;
    for(let ci=0;ci<chunks.length;ci++){
      const arr=chunks[ci];
      for(let i=0;i<arr.length;i+=channels){
        for(let c=0;c<channels;c++){arr[i+c]=clamp(Math.round(arr[i+c]*gain),-32767,32767);bucketPeak=Math.max(bucketPeak,Math.abs(arr[i+c])/32767);}
        if(++frame%bucket===0){waveform.push(bucketPeak);bucketPeak=0;}
      }
      onProgress(.94+.06*(ci+1)/chunks.length);
    }
    if(frame%bucket)waveform.push(bucketPeak);
    return {header:wavHeader(frames,channels),chunks:chunks.map(x=>x.buffer),waveform,frames,channels,seconds:frames/FS,peak:peak*gain/32767};
  }
  function demoCSV(){
    let s='Date,Time,CH1(us),CH2(us),CH3(us),CH4(us),CH5(us)\n';
    for(let i=0;i<240;i++){
      const x=i/10,th=x<1?0:x<4?(x-1)*.14:x<7?.38:x<8?.91:x<10?.27:x<11?.82:x<13?.15:x<19?.40+.10*Math.sin(x*2):Math.max(0,.4-(x-19)*.16);
      const r=x>11&&x<13?Math.sin((x-11)*Math.PI)*.85:0,q=x>14&&x<16?Math.sin((x-14)*Math.PI)*.9:0,y=x>16&&x<19?.3*Math.sin(x*2):0;
      const stamp='12:00:'+String(Math.floor(x)).padStart(2,'0')+'.'+String(i%10)+'00';
      s+='2026-01-01,'+stamp+','+[Math.round(1500+r*512),Math.round(1500+q*512),Math.round(988+th*1024),Math.round(1500+y*512),2012].join(',')+'\n';
    }return s;
  }
  const api={FS,MAX_SECONDS,DEFAULT,DEFAULT_MAP,profile,rpmEstimate,parseCSV,autoMap,prepare,analyzeFlight,cameraAssist,refineMotion,parseMarkers,feedbackPlan,reviewedPredictions,trainingRecord,renderPlan,synthesize,wavHeader,demoCSV};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.RotorSound=api;
})(typeof self!=='undefined'?self:globalThis);
