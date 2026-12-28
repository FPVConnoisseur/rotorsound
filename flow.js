/* Experimental bounded-resolution block optical flow.
   The score is image-space motion, not raw gyro, velocity, or a probability.
   No frames, locations, network calls, or audio are retained. */
(function(root){
'use strict';
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const WIDTH=480,MAX_SECONDS=1200,OUT_RATE=50;
function median(a){if(!a.length)return 0;const b=Array.from(a).sort((x,y)=>x-y);return b[Math.floor(b.length/2)];}
function gray(rgba){const a=new Uint8Array(rgba.length/4);for(let i=0,j=0;i<a.length;i++,j+=4)a[i]=(77*rgba[j]+150*rgba[j+1]+29*rgba[j+2])>>8;return a;}
function half(a,w,h){const W=w>>1,H=h>>1,b=new Uint8Array(W*H);for(let y=0;y<H;y++)for(let x=0;x<W;x++){let i=2*y*w+2*x;b[y*W+x]=(a[i]+a[i+1]+a[i+w]+a[i+w+1]+2)>>2;}return b;}
// Sparse coarse-to-fine patch search; low-texture, ambiguous, clipped and
// poorly matched patches cannot provide positive evidence.
function flow(prev,next,w,h,p0,p1){
 const W=w>>1,H=h>>1,r=16,pts=[];
 function sad(a,b,ww,x,y,dx,dy,rad,step){
  let err=0;
  for(let yy=-rad;yy<=rad;yy+=step){let i=(y+yy)*ww+x-rad,j=i+dy*ww+dx;for(let xx=-rad;xx<=rad;xx+=step,i+=step,j+=step)err+=Math.abs(a[i]-b[j]);}
  return err;
 }
 for(let gy=0;gy<7;gy++)for(let gx=0;gx<9;gx++){
  const x=Math.round((.13+.74*gx/8)*(W-1)),y=Math.round((.16+.68*gy/6)*(H-1));
  if(x<r+4||x>=W-r-4||y<r+4||y>=H-r-4)continue;
  let lo=255,hi=0;for(let yy=-3;yy<=3;yy++)for(let xx=-3;xx<=3;xx++){let v=p0[(y+yy)*W+x+xx];lo=Math.min(lo,v);hi=Math.max(hi,v);}
  if(hi-lo<22)continue;
  let best=Infinity,bx=0,by=0;
  for(let dy=-r;dy<=r;dy+=2)for(let dx=-r;dx<=r;dx+=2){const e=sad(p0,p1,W,x,y,dx,dy,4,2);if(e<best){best=e;bx=dx;by=dy;}}
  let coarseX=bx,coarseY=by;
  for(let dy=Math.max(-r,coarseY-2);dy<=Math.min(r,coarseY+2);dy++)for(let dx=Math.max(-r,coarseX-2);dx<=Math.min(r,coarseX+2);dx++){const e=sad(p0,p1,W,x,y,dx,dy,4,2);if(e<best){best=e;bx=dx;by=dy;}}
  if(Math.abs(bx)>=r||Math.abs(by)>=r)continue;
  // Verify at full reduced resolution and refine to fractional-pixel accuracy.
  const X=x*2,Y=y*2,cx=2*bx,cy=2*by;let fx=cx,fy=cy,err=Infinity;
  for(let dy=cy-2;dy<=cy+2;dy++)for(let dx=cx-2;dx<=cx+2;dx++){const e=sad(prev,next,w,X,Y,dx,dy,6,2);if(e<err){err=e;fx=dx;fy=dy;}}
  if(!Number.isFinite(err)||err/49>Math.max(9,(hi-lo)*.24))continue;
  const sub=(a,b,c)=>{const d=a+b-2*c;return d>1?clamp(.5*(a-b)/d,-.5,.5):0;};
  const sx=sub(sad(prev,next,w,X,Y,fx-1,fy,6,2),sad(prev,next,w,X,Y,fx+1,fy,6,2),err),
        sy=sub(sad(prev,next,w,X,Y,fx,fy-1,6,2),sad(prev,next,w,X,Y,fx,fy+1,6,2),err);
  pts.push({x:(X-w/2)/w,y:(Y-h/2)/w,u:(fx+sx)/w,v:(fy+sy)/w,weight:clamp((hi-lo)/90,.25,1)});
 }
 if(pts.length<8)return null;
 // IRLS global affine fit, robust to nearby independently moving objects.
 function fit(weights){
  const A=Array.from({length:3},()=>[0,0,0,0,0]);
  for(let k=0;k<pts.length;k++){const p=pts[k],q=[1,p.x,p.y],wt=weights[k];
   for(let i=0;i<3;i++){for(let j=0;j<3;j++)A[i][j]+=wt*q[i]*q[j];A[i][3]+=wt*q[i]*p.u;A[i][4]+=wt*q[i]*p.v;}}
  for(let i=0;i<3;i++){let b=i;for(let j=i+1;j<3;j++)if(Math.abs(A[j][i])>Math.abs(A[b][i]))b=j;[A[i],A[b]]=[A[b],A[i]];const d=A[i][i];if(Math.abs(d)<1e-8)return null;for(let j=i;j<5;j++)A[i][j]/=d;
   for(let k=0;k<3;k++)if(k!==i){const f=A[k][i];for(let j=i;j<5;j++)A[k][j]-=f*A[i][j];}}
  return A.map(r=>r.slice(3));
 }
 let weights=pts.map(p=>p.weight),B=null,errors=[];
 for(let k=0;k<4;k++){B=fit(weights);if(!B)return null;errors=pts.map(p=>Math.hypot(p.u-B[0][0]-B[1][0]*p.x-B[2][0]*p.y,p.v-B[0][1]-B[1][1]*p.x-B[2][1]*p.y));const scale=2*median(errors)+1/w;weights=pts.map((p,i)=>p.weight/(1+(errors[i]/scale)**2));}
 if(median(errors)>4/w||pts.filter((p,i)=>errors[i]<3/w).length<6)return null;
 return [B[0][0],B[0][1],(B[1][1]-B[2][0])/4];
}
class Tracker{
 constructor(width,height){this.w=width;this.h=height;this.prev=null;this.last=NaN;this.rows=[];}
 add(rgba,time){
  if(!Number.isFinite(time)||time<0||time>MAX_SECONDS+1||time<=this.last)return;
  const a=gray(rgba),p=half(a,this.w,this.h);
  let motion=null,dt=time-this.last;
  if(this.prev&&dt>=.009&&dt<=.075)motion=flow(this.prev,a,this.w,this.h,this.small,p);
  if(motion)this.rows.push([time,...motion.map(x=>x/dt),1]);else this.rows.push([time,0,0,0,0]);
  this.last=time;this.prev=a;this.small=p;
 }
 finish(duration){return features(this.rows,duration);}
}
// For regular 30/60fps streams, 4–12.75 / 4–20Hz zero-phase bandpass plus
// 3Hz lowpass. Invalid/dropped frames remain masked; do not bridge gaps.
const COEFF={"30":{"low":[[0.018098933007514428,0.036197866015028855,0.018098933007514428,-0.5095254494944288,0.0],[1.0,1.0,0.0,-1.2505164308487402,0.5457233155094579]],"band":[[0.24015194577256554,0.0,-0.24015194577256554,0.2599438070010963,-0.13165249758739592],[1.0,-2.0,1.0,-0.9823431473390852,0.5182101869261809],[1.0,2.0,1.0,1.4765606054431344,0.6727991898920362]]},"60":{"low":[[0.00289819463372143,0.00579638926744286,0.00289819463372143,-0.726542528005361,0.0],[1.0,1.0,0.0,-1.647552215703991,0.7323389172728038]],"band":[[0.194090139895181,0.0,-0.194090139895181,-0.43761576164100097,-0.052407779283041106],[1.0,2.0,1.0,0.6891041188403774,0.47397019868397505],[1.0,-2.0,1.0,-1.5482594170424226,0.7084253428583194]]}};
function filt(input,coeff){const a=Float64Array.from(input);for(let pass=0;pass<2;pass++){for(const [b0,b1,b2,a1,a2] of coeff){let z1=0,z2=0;for(let i=0;i<a.length;i++){const x=a[i],y=b0*x+z1;z1=b1*x-a1*y+z2;z2=b2*x-a2*y;a[i]=y;}}a.reverse();}return a;}
function smooth(a,r){const b=new Float64Array(a.length);let sum=0;for(let i=0;i<=Math.min(r,a.length-1);i++)sum+=a[i];for(let i=0;i<a.length;i++){const l=Math.max(0,i-r),h=Math.min(a.length-1,i+r);b[i]=sum/(h-l+1);if(i-r>=0)sum-=a[i-r];if(i+r+1<a.length)sum+=a[i+r+1];}return b;}
function features(rows,duration){
 if(!Number.isFinite(duration)||duration<6||duration>MAX_SECONDS||rows.length<120)throw Error('Video motion needs a complete, decodable clip (6 seconds to 20 minutes).');
 const gaps=[];for(let i=1;i<rows.length;i++)gaps.push(rows[i][0]-rows[i-1][0]);
 const fps=median(gaps)<.025?60:30,step=1/fps,n=Math.floor(duration*fps),raw=[new Float64Array(n),new Float64Array(n),new Float64Array(n)],good=new Uint8Array(n);
 let j=0;
 for(let i=0;i<n;i++){
  const t=i/fps;while(j<rows.length-2&&rows[j+1][0]<t)j++;
  const a=rows[j],b=rows[j+1],dt=b[0]-a[0];if(t<a[0]||t>b[0]||!a[4]||!b[4]||dt>1.7*step)continue;
  const f=clamp((t-a[0])/dt,0,1);for(let k=0;k<3;k++)raw[k][i]=a[k+1]+(b[k+1]-a[k+1])*f;good[i]=1;
 }
 const coverage=good.reduce((s,x)=>s+x,0)/n;
 if(coverage<.65)throw Error('Too many missing or unreliable visual frames; try a clearer original or a lower-resolution proxy.');
 // Fill invalid gaps *only* inside the filters to avoid artificial steps;
 // filtered samples near those gaps are explicitly invalidated afterward.
 for(let k=0;k<3;k++){let prev=-1;for(let i=0;i<n;i++)if(good[i]){if(prev<0)raw[k].fill(raw[k][i],0,i);else for(let z=prev+1;z<i;z++)raw[k][z]=raw[k][prev]+(raw[k][i]-raw[k][prev])*(z-prev)/(i-prev);prev=i;}if(prev>=0)raw[k].fill(raw[k][prev],prev+1);}
 const slow=raw.map(a=>filt(a,COEFF[fps].low)),fast=raw.map(a=>filt(a,COEFF[fps].band));
 let hi=new Float64Array(n),lo=new Float64Array(n);for(let i=0;i<n;i++){hi[i]=fast.reduce((s,a)=>s+a[i]*a[i],0);lo[i]=slow.reduce((s,a)=>s+a[i]*a[i],0);}
 const r=Math.round(.12*fps);hi=smooth(smooth(hi,r),r);lo=smooth(smooth(lo,r),r);
 const quiet=Array.from(lo,(x,i)=>good[i]?Math.sqrt(Math.max(0,x)):0).filter(x=>x>0).sort((a,b)=>a-b);
 const floor=Math.max(.1,quiet[Math.floor(quiet.length*.75)]||.1);
 const len=Math.floor(duration*OUT_RATE),angular=new Float32Array(len*3),jitter=new Float32Array(len),motion=new Float32Array(len),score=new Float32Array(len),usable=new Uint8Array(len);
 const prefix=new Uint32Array(n+1);for(let i=0;i<n;i++)prefix[i+1]=prefix[i]+(good[i]?0:1);
 for(let i=0;i<len;i++){
  const t=i/OUT_RATE,k=Math.min(n-1,Math.round(t*fps)),a=k-Math.round(.17*fps),b=k+Math.round(.17*fps)+1;
  if(t<2||t>duration-2||a<0||b>n||(prefix[b]-prefix[a])>(b-a)*.20||!good[k])continue;
  // Scaling only provides a rotation-like proxy for maneuver matching. It is
  // not a calibration in degrees/second; never display it as measured gyro.
  for(let j=0;j<3;j++)angular[3*i+j]=slow[j][k]*120;
  motion[i]=Math.sqrt(Math.max(0,lo[k]))*120;jitter[i]=Math.sqrt(Math.max(0,hi[k]));score[i]=jitter[i]/(1+Math.sqrt(Math.max(0,lo[k]))/floor);usable[i]=1;
 }
 return {duration,rate:OUT_RATE,sourceFPS:fps,model:'Optical flow (experimental)',coverage,frames:rows.length,angular,jitter,motion,score,usable};
}
const api={Tracker,features,gray,half,flow,WIDTH,MAX_SECONDS};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.RotorFlow=api;
})(typeof self!=='undefined'?self:globalThis);
