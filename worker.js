importScripts('engine.js?v=0.3.0');
self.onmessage=e=>{
  try{
    const {data,settings,duration}=e.data;
    const result=RotorSound.synthesize(data,settings,duration,p=>self.postMessage({type:'progress',progress:p}));
    const transfers=[result.header,...result.chunks];
    self.postMessage({type:'done',...result},transfers);
  }catch(err){self.postMessage({type:'error',message:err?.message||String(err)});}
};
