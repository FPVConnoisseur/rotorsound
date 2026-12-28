/* RotorSound optional DJI O4 motion analysis. Reads metadata via bounded Blob slices.
   No video decode, network, file persistence, raw gyro/RPM claims or dependencies. */
(function(root){
'use strict';
const MAX_SECONDS=1200, GRID=200, RATE=50, MAX_MOOV=48*1024*1024;
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const check=(ok,msg)=>{if(!ok)throw new Error(msg||'Invalid MP4 metadata.');};
const text=(v,p,n)=>String.fromCharCode(...new Uint8Array(v.buffer,v.byteOffset+p,n));
const u32=(v,p)=>v.getUint32(p), u64=(v,p)=>{const n=v.getUint32(p)*4294967296+v.getUint32(p+4);check(Number.isSafeInteger(n),'File offset is too large.');return n;};
function boxes(v,start,end){const out=[];for(let p=start;p+8<=end;){let size=u32(v,p),head=8;const type=text(v,p+4,4);if(size===1){check(p+16<=end);size=u64(v,p+8);head=16;}if(size===0)size=end-p;check(size>=head&&p+size<=end);out.push({type,p:p+head,end:p+size});p+=size;}return out;}
const child=(v,b,t)=>boxes(v,b.p,b.end).find(x=>x.type===t);
async function slice(file,start,end){check(start>=0&&end<=file.size&&end>=start);return new DataView(await file.slice(start,end).arrayBuffer());}
async function moov(file){for(let p=0;p+8<=file.size;){const h=await slice(file,p,Math.min(p+16,file.size));let n=u32(h,0),head=8;const type=text(h,4,4);if(n===1){check(h.byteLength>=16);n=u64(h,8);head=16;}if(n===0)n=file.size-p;check(n>=head&&p+n<=file.size,'Invalid MP4 container.');if(type==='moov'){check(n<=MAX_MOOV,'Camera metadata index is too large.');return slice(file,p+head,p+n);}p+=n;}throw new Error('No MP4 metadata index found.');}
function table(v,b,width){check(b&&b.p+8<=b.end);const count=u32(v,b.p+4);check(count<=180000&&b.p+8+count*width<=b.end,'Invalid or oversized camera sample table.');return {count,start:b.p+8};}
function sampleIndex(v,fileSize){
 for(const tr of boxes(v,0,v.byteLength).filter(b=>b.type==='trak')){
  const md=child(v,tr,'mdia');if(!md)continue;const mi=child(v,md,'minf');if(!mi)continue;const st=child(v,mi,'stbl');if(!st)continue;
  const sd=child(v,st,'stsd');if(!sd||sd.p+8>sd.end)continue;const entries=boxes(v,sd.p+8,sd.end);if(entries.length!==1||entries[0].type!=='djmd')continue;
  const mh=child(v,md,'mdhd');check(mh);const version=v.getUint8(mh.p);check(version===0||version===1);const scale=u32(v,mh.p+(version===1?20:12));check(scale>0);
  const sz=child(v,st,'stsz');check(sz&&sz.p+12<=sz.end);const fixed=u32(v,sz.p+4),n=u32(v,sz.p+8);check(n>0&&n<=180000&&(fixed||sz.p+12+4*n<=sz.end),'Too many camera samples.');
  const stts=table(v,child(v,st,'stts'),8),times=new Float64Array(n);let at=0,t=0;
  for(let i=0;i<stts.count;i++){const p=stts.start+8*i,c=u32(v,p),d=u32(v,p+4);check(d>0&&at+c<=n);for(let j=0;j<c;j++){times[at++]=t/scale;t+=d;}}
  check(at===n&&t/scale<=MAX_SECONDS+1,'Use an uncut camera clip up to 20 minutes.');
  const sc=table(v,child(v,st,'stsc'),12),co=child(v,st,'co64')||child(v,st,'stco');check(co);const wide=co.type==='co64',offsets=table(v,co,wide?8:4);check(sc.count>0&&u32(v,sc.start)===1);
  const pos=new Float64Array(n),sizes=new Uint32Array(n);let s=0,sci=0;
  for(let i=0;i<offsets.count;i++){
   while(sci+1<sc.count&&u32(v,sc.start+12*(sci+1))<=i+1)sci++;
   let off=wide?u64(v,offsets.start+i*8):u32(v,offsets.start+i*4);const count=u32(v,sc.start+12*sci+4);check(count>0&&s+count<=n);
   for(let k=0;k<count;k++){const size=fixed||u32(v,sz.p+12+s*4);check(size>0&&size<=65536&&off+size<=fileSize,'Invalid DJI metadata sample.');pos[s]=off;sizes[s++]=size;off+=size;}
  }check(s===n);
  return {times,pos,sizes,duration:t/scale};
 }throw new Error('No supported DJI motion track. Import the original unstabilized O4 MP4 or LRF.');
}
// Bounded, non-fragmented MP4 video index for WebCodecs. Unsupported layouts
// are handled by the browser's own video element instead of guessing.
async function videoIndex(file){
 const v=await moov(file);
 for(const tr of boxes(v,0,v.byteLength).filter(b=>b.type==='trak')){
  const md=child(v,tr,'mdia');if(!md)continue;const hd=child(v,md,'hdlr');
  if(!hd||hd.p+12>hd.end||text(v,hd.p+8,4)!=='vide')continue;
  const mi=child(v,md,'minf'),st=mi&&child(v,mi,'stbl');check(st,'No video sample table.');
  const sd=child(v,st,'stsd');check(sd&&sd.p+8<=sd.end);const entries=boxes(v,sd.p+8,sd.end);check(entries.length===1,'Multiple video sample descriptions.');
  const e=entries[0],avc=e.type==='avc1'||e.type==='avc3',hevc=e.type==='hvc1'||e.type==='hev1';
  check((avc||hevc)&&e.end-e.p>=78,'Unsupported WebCodecs video codec.');
  const width=v.getUint16(e.p+24),height=v.getUint16(e.p+26);
  check(width>0&&height>0&&width<=8192&&height<=8192,'Unsupported video dimensions.');
  const config=boxes(v,e.p+78,e.end).find(b=>b.type===(avc?'avcC':'hvcC'));
  check(config,'No codec configuration.');
  const desc=new Uint8Array(v.buffer,v.byteOffset+config.p,config.end-config.p).slice();
  let codec;
  if(avc){check(desc.length>=4);codec=e.type+'.'+Array.from(desc.slice(1,4),x=>x.toString(16).padStart(2,'0')).join('');}
  else{
   check(desc.length>=23);const profile=desc[1],space=['','A','B','C'][profile>>6];
   let compatibility=0;for(let j=0;j<32;j++)if(desc[2+(j>>3)]&(1<<(7-(j%8))))compatibility+=2**j;
   const constraint=Array.from(desc.slice(6,12));while(constraint.length&&constraint.at(-1)===0)constraint.pop();
   codec=e.type+'.'+space+(profile&31)+'.'+compatibility.toString(16)+'.'+(profile&32?'H':'L')+desc[12]+(constraint.length?'.'+constraint.map(x=>x.toString(16).padStart(2,'0')).join('.'):'');
  }
  const mh=child(v,md,'mdhd');check(mh);const ver=v.getUint8(mh.p);check(ver===0||ver===1);
  const scale=u32(v,mh.p+(ver===1?20:12));check(scale>0);
  const sz=child(v,st,'stsz');check(sz&&sz.p+12<=sz.end);const fixed=u32(v,sz.p+4),n=u32(v,sz.p+8);
  check(n>0&&n<=180000&&(fixed||sz.p+12+4*n<=sz.end),'Video sample index too large.');
  const tt=table(v,child(v,st,'stts'),8),pts=new Float64Array(n);let at=0,t=0;
  for(let i=0;i<tt.count;i++){const p=tt.start+8*i,count=u32(v,p),delta=u32(v,p+4);check(delta>0&&at+count<=n);for(let j=0;j<count;j++){pts[at++]=t;t+=delta;}}
  check(at===n&&t/scale>0&&t/scale<=MAX_SECONDS,'Video exceeds the 20-minute analysis limit.');
  const ct=child(v,st,'ctts');if(ct){const tab=table(v,ct,8),signed=v.getUint8(ct.p)===1;at=0;for(let i=0;i<tab.count;i++){const p=tab.start+8*i,count=u32(v,p),d=signed?v.getInt32(p+4):u32(v,p+4);check(at+count<=n);for(let j=0;j<count;j++)pts[at++]+=d;}check(at===n);}
  let min=Infinity;for(const x of pts)min=Math.min(min,x);
  for(let i=0;i<n;i++)pts[i]=Math.round((pts[i]-min)*1e6/scale);
  const sc=table(v,child(v,st,'stsc'),12),co=child(v,st,'co64')||child(v,st,'stco');check(co);const wide=co.type==='co64',offsets=table(v,co,wide?8:4);check(sc.count>0&&u32(v,sc.start)===1);
  const pos=new Float64Array(n),sizes=new Uint32Array(n);let s=0,sci=0;
  for(let i=0;i<offsets.count;i++){
   while(sci+1<sc.count&&u32(v,sc.start+12*(sci+1))<=i+1)sci++;
   let off=wide?u64(v,offsets.start+i*8):u32(v,offsets.start+i*4);const count=u32(v,sc.start+12*sci+4);check(count>0&&s+count<=n&&u32(v,sc.start+12*sci+8)===1);
   for(let k=0;k<count;k++){const size=fixed||u32(v,sz.p+12+s*4);check(size>0&&size<=32*1024*1024&&off+size<=file.size,'Invalid video sample.');pos[s]=off;sizes[s++]=size;off+=size;}
  }check(s===n);
  const ss=child(v,st,'stss'),key=new Uint8Array(n);if(ss){const tab=table(v,ss,4);for(let i=0;i<tab.count;i++){const x=u32(v,tab.start+4*i);check(x>0&&x<=n);key[x-1]=1;}}else key.fill(1);
  check(key[0],'Video does not start at a keyframe.');
  return {codec,width,height,description:desc,pts,pos,sizes,key,duration:t/scale};
 }throw Error('No supported video track.');
}

function pb(b){const out=[];let p=0;const varint=()=>{let n=0,m=1;for(let i=0;i<10;i++){check(p<b.length);const a=b[p++];n+=(a&127)*m;if(a<128)return n;m*=128;}throw new Error('Invalid DJI protobuf.');};
 while(p<b.length){const key=varint(),field=Math.floor(key/8),wire=key%8;check(field>0);let value;if(wire===0)value=varint();else{const n=wire===2?varint():wire===5?4:wire===1?8:-1;check(n>=0&&p+n<=b.length);value=b.subarray(p,p+n);p+=n;}out.push({field,wire,value});}return out;
}
function field(b,id,wire=2){return pb(b).find(x=>x.field===id&&x.wire===wire)?.value;}
function packet(v,first){const b=new Uint8Array(v.buffer,v.byteOffset,v.byteLength);let model=null,sampleRate=0;
 if(first){const clip=field(b,1),header=clip&&field(clip,1),schema=header&&field(header,1);check(schema,'DJI clip metadata missing.');const name=new TextDecoder().decode(schema);check(/^dvtm_O4P?\.proto$/i.test(name),'Only original DJI O4/O4 Pro camera motion is supported so far.');model=/O4P/i.test(name)?'DJI O4 Pro':'DJI O4';const sr=field(clip,10);sampleRate=sr&&field(sr,1,0)||2000;check(sampleRate>=500&&sampleRate<=4000,'Unsupported motion sample rate.');}
 const frame=field(b,3),imu=frame&&field(frame,3),att=imu&&field(imu,2);if(!att)return {model,sampleRate,q:[]};const q=[];
 for(const entry of pb(att))if(entry.field===3&&entry.wire===2){const f=pb(entry.value);if(f.length!==4||f.some((x,i)=>x.field!==i+1||x.wire!==5))continue;const a=f.map(x=>new DataView(x.value.buffer,x.value.byteOffset,4).getFloat32(0,true));const norm=Math.hypot(...a);if(norm>.98&&norm<1.02)q.push(a.map(x=>x/norm));else q.push(null);}
 return {model,sampleRate,q};
}
// Normalized linear interpolation for small quaternion increments, correcting sign ambiguity.
function lerpQ(a,b,f){const sign=a.reduce((s,x,i)=>s+x*b[i],0)<0?-1:1;const q=a.map((x,i)=>x*(1-f)+b[i]*sign*f),n=Math.hypot(...q);return q.map(x=>x/n);}
function rateBetween(a,b,dt){const s=a[0]*b[0]+a[1]*b[1]+a[2]*b[2]+a[3]*b[3]<0?-1:1;
 const [w,x,y,z]=a,[W,X,Y,Z]=b;const vx=s*(w*X-x*W-y*Z+z*Y),vy=s*(w*Y+x*Z-y*W-z*X),vz=s*(w*Z-x*Y+y*X-z*W);const n=Math.hypot(vx,vy,vz);const k=n>1e-10?2*Math.asin(Math.min(1,n))/n*180/Math.PI/dt:2*180/Math.PI/dt;return [vx*k,vy*k,vz*k];}
// Fixed 200 Hz zero-phase Butterworth filters; 3 Hz command motion, 5–25 Hz wash evidence.
const LOW=[[.00009544250842372811,.00019088501684745622,.00009544250842372811,-.9099299881777375,0],[1,1,0,-1.9016436891469515,.9101208731945848]];
const BAND=[[.018098933007514445,.03619786601502889,.018098933007514445,-1.414213562373095,.5095254494944287],[1,0,-1,-1.1806963731726474,.6129150984178919],[1,-2,1,-1.8645814807134728,.8903734251581089]];
function zeroPhase(input,coeff){const a=Float64Array.from(input);for(let pass=0;pass<2;pass++){for(const [b0,b1,b2,a1,a2] of coeff){let z1=0,z2=0;for(let i=0;i<a.length;i++){const x=a[i],y=b0*x+z1;z1=b1*x-a1*y+z2;z2=b2*x-a2*y;a[i]=y;}}a.reverse();}return a;}
function boxSmooth(a,r){const b=new Float64Array(a.length);let sum=0;for(let i=0;i<=Math.min(r,a.length-1);i++)sum+=a[i];for(let i=0;i<a.length;i++){const lo=Math.max(0,i-r),hi=Math.min(a.length-1,i+r);b[i]=sum/(hi-lo+1);if(i-r>=0)sum-=a[i-r];if(i+r+1<a.length)sum+=a[i+r+1];}return b;}
function median(a){if(!a.length)return 0;const s=Array.from(a).sort((x,y)=>x-y);return s[Math.floor(s.length/2)];}
// Ignore isolated one-frame outliers: median over 25 ms then filter the residual. A sustained noisy region is still not proof of prop wash.
function median5(a){const b=Float64Array.from(a);for(let i=2;i<a.length-2;i++){const s=[a[i-2],a[i-1],a[i],a[i+1],a[i+2]].sort((x,y)=>x-y);b[i]=s[2];}return b;}
function features(qGrid,valid,duration,model,coverage,frames){const n=valid.length,raw=[new Float64Array(n),new Float64Array(n),new Float64Array(n)];
 for(let i=1;i<n-1;i++)if(valid[i-1]&&valid[i+1]){const a=qGrid.subarray((i-1)*4,(i-1)*4+4),b=qGrid.subarray((i+1)*4,(i+1)*4+4),r=rateBetween(a,b,2/GRID);for(let k=0;k<3;k++)raw[k][i]=clamp(r[k],-2000,2000);}
 const slow=raw.map(a=>zeroPhase(median5(a),LOW)),fast=raw.map(a=>zeroPhase(median5(a),BAND));let power=new Float64Array(n);for(let i=0;i<n;i++)power[i]=fast[0][i]**2+fast[1][i]**2+fast[2][i]**2;
 // Approximate Gaussian RMS envelope (150 ms sigma) in linear time.
 const brief=boxSmooth(power,5);power=boxSmooth(boxSmooth(boxSmooth(power,30),30),30);const len=Math.floor(n/(GRID/RATE)),angular=new Float32Array(len*3),jitter=new Float32Array(len),motion=new Float32Array(len),texture=new Float32Array(len),usable=new Uint8Array(len);
 const prefix=new Uint32Array(n+1);for(let i=0;i<n;i++)prefix[i+1]=prefix[i]+(valid[i]?0:1);
 for(let i=0;i<len;i++){const k=i*(GRID/RATE);for(let j=0;j<3;j++)angular[3*i+j]=slow[j][k];jitter[i]=Math.sqrt(Math.max(0,power[k]));motion[i]=Math.hypot(...angular.subarray(3*i,3*i+3));const short=[];for(let j=-24;j<=24;j+=4)if(k+j>=0&&k+j<n)short.push(Math.sqrt(Math.max(0,brief[k+j])));texture[i]=median(short);const a=k-80,b=k+81;usable[i]=a>=0&&b<=n&&prefix[b]===prefix[a]?1:0;}
 return {rate:RATE,duration,model,coverage,frames,angular,jitter,motion,texture,usable};
}
async function readDJI(file,progress=()=>{}){const v=await moov(file),idx=sampleIndex(v,file.size),n=Math.ceil(idx.duration*GRID);check(n>GRID*6,'Camera clip is too short to match reliably.');const qGrid=new Float32Array(n*4),valid=new Uint8Array(n);let prev=null,pt=-1,gi=0,sampleRate=0,model='',total=0;
 for(let base=0;base<idx.times.length;base+=32){const end=Math.min(base+32,idx.times.length);const samples=await Promise.all(Array.from({length:end-base},(_,j)=>{const i=base+j;return slice(file,idx.pos[i],idx.pos[i]+idx.sizes[i]);}));
  for(let k=0;k<samples.length;k++){const i=base+k,f=packet(samples[k],i===0);if(i===0){model=f.model;sampleRate=f.sampleRate;}const count=f.q.length;if(!count)continue;const frameTime=idx.times[i];
   // A 30 fps LRF keeps every other 60 fps metadata packet. Use the stated IMU rate, not the proxy frame duration.
   const span=Math.min(count/sampleRate,(i+1<idx.times.length?idx.times[i+1]-frameTime:count/sampleRate));
   for(let j=0;j<count;j++){const a=f.q[j],tm=frameTime+j*span/count;if(!a)continue;total++;if(prev&&tm>pt){while(gi<n&&gi/GRID<=tm+1e-8){const gt=gi/GRID;if(gt>=pt-1e-8&&tm-pt<=.055){const q=lerpQ(prev,a,clamp((gt-pt)/(tm-pt),0,1));qGrid.set(q,gi*4);valid[gi]=1;}gi++;}}prev=a;pt=tm;}
  }progress(end/idx.times.length);
 }
 const coverage=valid.reduce((s,x)=>s+x,0)/n;check(total>=1000&&coverage>=.85,'Camera motion is incomplete or unsupported.');return features(qGrid,valid,idx.duration,model,coverage,idx.times.length);
}
// Motion matching: regularized signed acro rate curves, with held-out time blocks.
// No file timestamps, labels, or candidate prop wash events used in the fit.
function solve(a,b,k){const m=a.map((r,i)=>[...r,...b[i]]);for(let i=0;i<k;i++){let pivot=i;for(let j=i+1;j<k;j++)if(Math.abs(m[j][i])>Math.abs(m[pivot][i]))pivot=j;[m[i],m[pivot]]=[m[pivot],m[i]];const d=m[i][i];if(Math.abs(d)<1e-10)return null;for(let j=i;j<k+3;j++)m[i][j]/=d;for(let row=0;row<k;row++)if(row!==i){const f=m[row][i];for(let j=i;j<k+3;j++)m[row][j]-=f*m[i][j];}}return m.map(r=>r.slice(k));}
function interp(data,t,j){const ts=data.times;while(j+1<ts.length-1&&ts[j+1]<t)j++;while(j>0&&ts[j]>t)j--;if(t<ts[0]||t>ts.at(-1)||ts[j+1]-ts[j]>.35||!data.arm[j]||!data.arm[j+1])return [j,null];const f=clamp((t-ts[j])/(ts[j+1]-ts[j]),0,1);return [j,[data.roll,data.pitch,data.yaw].map(a=>a[j]+(a[j+1]-a[j])*f)];}
function matchFlight(data,camera){
 if(!data?.armed||!camera||camera.duration<12||Math.abs(data.duration-camera.duration)>6)return {ok:false,reason:'Flight lengths differ or are too short for a reliable match.'};
 const k=7,groups=4,start=5,end=Math.min(camera.duration,data.duration)-5,range=5;const step=Math.max(2,Math.floor(camera.rate/20),Math.ceil((end-start)*camera.rate/5000));const candidates=[];let camPower=0,camActive=0;
 for(let i=Math.ceil(start*camera.rate);i<end*camera.rate;i+=step)if(camera.usable[i]){const y=Array.from(camera.angular.subarray(i*3,i*3+3)),t=i/camera.rate;camPower+=y.reduce((s,x)=>s+x*x,0);if(Math.hypot(...y)>25)camActive++;candidates.push({t,y,g:Math.floor(t/4)%groups});}
 if(candidates.length<120||camActive<25||camPower/candidates.length<150)return {ok:false,reason:'Not enough distinct camera maneuvers to verify this flight.'};
 const cache=new Map();
 function score(offset){const key=Math.round(offset*1000);if(cache.has(key))return cache.get(key);const rows=[];let j=0;const act=[0,0,0],counts=[0,0,0,0];
  for(const row of candidates){let u;[j,u]=interp(data,row.t+offset,j);if(!u)continue;counts[row.g]++;for(let a=0;a<3;a++)if(Math.abs(u[a])>.15)act[a]++;rows.push({...row,x:[...u,...u.map(x=>x*Math.abs(x)),1]});}
  // Require overlap across multiple independently held-out intervals, and distinguishable input movement.
  if(rows.length<candidates.length*.85||counts.some(n=>n<15)||act.reduce((s,x)=>s+(x>=12),0)<2){const r={offset,r2:-Infinity,folds:[]};cache.set(key,r);return r;}
  const folds=[];let error=0,base=0;
  for(let fold=0;fold<groups;fold++){const A=Array.from({length:k},(_,i)=>Array.from({length:k},(_,j)=>i===j&&i<6?.25:0)),B=Array.from({length:k},()=>[0,0,0]);const mean=[0,0,0];let count=0;
   for(const r of rows)if(r.g!==fold){count++;for(let q=0;q<3;q++)mean[q]+=r.y[q];for(let a=0;a<k;a++){for(let b=0;b<k;b++)A[a][b]+=r.x[a]*r.x[b];for(let q=0;q<3;q++)B[a][q]+=r.x[a]*r.y[q];}}
   const coef=solve(A,B,k);if(!coef){const r={offset,r2:-Infinity,folds:[]};cache.set(key,r);return r;}for(let q=0;q<3;q++)mean[q]/=count;let er=0,ba=0;
   for(const r of rows)if(r.g===fold){for(let a=0;a<3;a++){let pred=0;for(let b=0;b<k;b++)pred+=r.x[b]*coef[b][a];er+=(r.y[a]-pred)**2;ba+=(r.y[a]-mean[a])**2;}}folds.push(ba>0?1-er/ba:-1);error+=er;base+=ba;
  }
  const r={offset,r2:base>0?1-error/base:-Infinity,folds};cache.set(key,r);return r;
 }
 let best={r2:-Infinity,offset:0};for(let i=-range*10;i<=range*10;i+=2){const s=score(i/10);if(s.r2>best.r2)best=s;}
 if(!Number.isFinite(best.r2))return {ok:false,reason:'Not enough overlapping armed, continuous radio data.'};const coarse=best.offset;for(let i=-20;i<=20;i+=2){const o=coarse+i/100;if(Math.abs(o)<=range){const s=score(o);if(s.r2>best.r2)best=s;}}
 const distinct=[...cache.values()].filter(x=>Math.abs(x.offset-best.offset)>=.45).sort((a,b)=>b.r2-a.r2)[0];const margin=best.r2-(distinct?.r2??-1);const goodFolds=best.folds.filter(x=>x>.3).length;
 if(best.r2<.58||margin<.08||goodFolds<3||Math.abs(best.offset)>4.91||Math.abs(data.duration-best.offset-camera.duration)>2.5)return {ok:false,reason:'Camera motion does not uniquely match the radio flight. Check that the files are from the same complete recording.',score:best.r2};
 return {ok:true,offsetMs:Math.round(best.offset*1000),score:best.r2,margin,goodFolds,camera:{duration:camera.duration,rate:camera.rate,model:camera.model,coverage:camera.coverage,jitter:camera.jitter,motion:camera.motion,texture:camera.texture,usable:camera.usable}};
}
// Independently matched variants of the same recording should agree in duration,
// offset and rotation envelope. If they disagree, do not silently choose one.
function chooseMatch(matches){
 if(!matches.length)return {match:null,ignored:[]};
 const ranked=[...matches].sort((a,b)=>b.frames-a.frames||b.score-a.score),best=ranked[0];
 for(const other of ranked.slice(1)){
  const a=best.camera,b=other.camera;let sx=0,sy=0,sxx=0,syy=0,sxy=0,n=0;
  for(let i=0;i<Math.min(a.motion.length,b.motion.length);i+=5)if(a.usable[i]&&b.usable[i]){const x=a.motion[i],y=b.motion[i];sx+=x;sy+=y;sxx+=x*x;syy+=y*y;sxy+=x*y;n++;}
  const corr=(n*sxy-sx*sy)/Math.sqrt(Math.max(1,(n*sxx-sx*sx)*(n*syy-sy*sy)));
  if(Math.abs(best.offsetMs-other.offsetMs)>120||Math.abs(a.duration-b.duration)>.25||!Number.isFinite(corr)||corr<.80)return {match:null,ignored:ranked.map(m=>({name:m.name,reason:'Accepted camera files disagree with each other. Select one complete camera recording from this flight.'}))};
 }
 return {match:best,ignored:ranked.slice(1).map(m=>({name:m.name,reason:'Matching recording verified; denser metadata track preferred.'}))};
}
const api={readDJI,matchFlight,chooseMatch,videoIndex};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.RotorCamera=api;
})(typeof self!=='undefined'?self:globalThis);
