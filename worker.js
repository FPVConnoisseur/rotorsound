importScripts('engine.js?v=0.4.0');
self.onmessage=e=>{
  try{
    const {data,settings,duration,options}=e.data;
    const result=RotorSound.synthesize(data,settings,duration,p=>self.postMessage({type:'progress',progress:p}),options);
    const transfers=[result.header,...result.chunks];
    self.postMessage({type:'done',...result},transfers);
  }catch(err){self.postMessage({type:'error',message:err?.message||String(err)});}
};
