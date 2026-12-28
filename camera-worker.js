importScripts('camera.js?v=0.6.1');
self.onmessage=async e=>{
 const {files,data}=e.data,matched=[],ignored=[];
 for(let i=0;i<files.length;i++){
  const file=files[i];try{
   const camera=await RotorCamera.readDJI(file,p=>self.postMessage({type:'progress',progress:(i+p)/files.length,name:file.name}));
   const match=RotorCamera.matchFlight(data,camera);
   if(match.ok)matched.push({...match,name:file.name,fileIndex:i,frames:camera.frames});else ignored.push({name:file.name,reason:match.reason});
  }catch(err){ignored.push({name:file.name,reason:err?.message||String(err)});}
 }
 // Prefer the denser original metadata if it independently matches. Never combine separate clips blindly.
 const choice=RotorCamera.chooseMatch(matched);
 self.postMessage({type:'done',match:choice.match,ignored:[...ignored,...choice.ignored]});
};
