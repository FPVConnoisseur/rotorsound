importScripts('camera.js?v=0.6.1','flow.js?v=0.6.1');
let tracker=null,frames=0;
const delay=ms=>new Promise(r=>setTimeout(r,ms));
function dimensions(w,h){const width=RotorFlow.WIDTH,height=Math.max(96,Math.round(width*h/w/2)*2);if(height>640)throw Error('Unsupported video aspect ratio.');return [width,height];}
function finish(duration){const camera=tracker.finish(duration);tracker=null;self.postMessage({type:'done',camera});}
async function decode(file){
 if(typeof VideoDecoder==='undefined'||typeof OffscreenCanvas==='undefined')throw Error('Fast video decoder unavailable.');
 const idx=await RotorCamera.videoIndex(file),[w,h]=dimensions(idx.width,idx.height);
 const config={codec:idx.codec,codedWidth:idx.width,codedHeight:idx.height,description:idx.description,hardwareAcceleration:'prefer-hardware'};
 let support=await VideoDecoder.isConfigSupported(config);if(!support.supported){delete config.hardwareAcceleration;support=await VideoDecoder.isConfigSupported(config);}
 if(!support.supported)throw Error('This browser cannot decode the video codec in a worker.');
 const canvas=new OffscreenCanvas(w,h),ctx=canvas.getContext('2d',{willReadFrequently:true});
 tracker=new RotorFlow.Tracker(w,h);let failure=null,processed=0,lastProgress=0;
 const decoder=new VideoDecoder({output:frame=>{try{ctx.drawImage(frame,0,0,w,h);tracker.add(ctx.getImageData(0,0,w,h).data,frame.timestamp/1e6);processed++;if(processed-lastProgress>=30){lastProgress=processed;self.postMessage({type:'progress',progress:Math.min(.99,processed/idx.pts.length)});}}catch(e){failure=e;}finally{frame.close();}},error:e=>{failure=e;}});
 try{
  decoder.configure(support.config||config);
  for(let i=0;i<idx.pts.length;i++){
   let wait=0;while(decoder.decodeQueueSize>8){if(failure)throw failure;await delay(4);if(++wait>1250)throw Error('Video decoding stalled.');}
   if(failure)throw failure;
   const bytes=await file.slice(idx.pos[i],idx.pos[i]+idx.sizes[i]).arrayBuffer();
   decoder.decode(new EncodedVideoChunk({type:idx.key[i]?'key':'delta',timestamp:idx.pts[i],data:bytes}));
  }
  let timer;try{await Promise.race([decoder.flush(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Video decoding stalled.')),20000);})]);}finally{clearTimeout(timer);}
  if(failure)throw failure;finish(idx.duration);
 }finally{if(decoder.state!=='closed')decoder.close();}
}
self.onmessage=async e=>{
 const m=e.data;
 try{
  if(m.type==='decode')await decode(m.file);
  else if(m.type==='start'){tracker=new RotorFlow.Tracker(m.width,m.height);frames=0;}
  else if(m.type==='frame'){if(!tracker)return;tracker.add(new Uint8ClampedArray(m.rgba),m.time);frames++;self.postMessage({type:'frameReady'});}
  else if(m.type==='finish'&&tracker)finish(m.duration);
  else if(m.type==='match'){const res=RotorCamera.matchFlight(m.data,m.camera);self.postMessage({type:'matched',match:res.ok?{...res,camera:m.camera}:res});}
 }catch(err){tracker=null;self.postMessage({type:m.type==='decode'?'decodeFallback':'error',message:err?.message||String(err)});}
};
