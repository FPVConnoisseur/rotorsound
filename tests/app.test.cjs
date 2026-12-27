// Small DOM/state harness. No browser dependencies or private flight data.
// The live browser still needs separate smoke testing, especially on iOS.
const assert=require('node:assert/strict');
const fs=require('node:fs'), vm=require('node:vm'), path=require('node:path');
const R=require('../engine.js');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const script=fs.readFileSync(path.join(__dirname,'../app.js'),'utf8');
const nop=()=>{};
function createApp(initial={},cameraResponse=null){
 const entries={},storage=new Map(Object.entries(initial).map(([k,v])=>[k,JSON.stringify(v)])),downloads=[],blobs=new Map(),cameraRequests=[];
 function el(tag,def={}){
  const x={tagName:tag,hidden:!!def.hidden,value:def.value||'',checked:false,textContent:'',children:[],style:{},dataset:{},events:{},attributes:{},classList:{toggle:nop,add:nop,remove:nop},clientWidth:350,clientHeight:120,
   append(...a){this.children.push(...a)},appendChild(a){this.append(a)},replaceChildren(...a){this.children=[...a]},setAttribute(k,v){this.attributes[k]=v},removeAttribute(k){delete this.attributes[k]},addEventListener(k,fn){this.events[k]=fn},click(){if(tag==='a')downloads.push({filename:this.download,url:this.href});return this.events.click?.({target:this,preventDefault:nop})},fire(k){return this.events[k]?.({target:this,preventDefault:nop})},showModal(){this.open=true},close(){this.open=false},focus:nop,pause:nop,load:nop,remove:nop};
  x.getContext=()=>new Proxy({createLinearGradient:()=>({addColorStop:nop})},{get:(o,k)=>o[k]||nop,set:(o,k,v)=>(o[k]=v,true)});
  return x;
 }
 for(const m of html.matchAll(/<([\w-]+)\b([^>]*\bid="([^"]+)"[^>]*)>/g)){
  const [,tag,attrs,id]=m;
  entries[id]=el(tag,{hidden:/\bhidden\b/.test(attrs),value:attrs.match(/\bvalue="([^"]*)"/)?.[1]});
 }
 entries.feedbackAssist.value='snap';
 class FakeWorker{
  constructor(url){this.isCamera=url.includes('camera-worker');}
  terminate(){}
  postMessage(req){if(this.isCamera){cameraRequests.push(req);setImmediate(()=>this.onmessage({data:cameraResponse||{type:'done',match:null,ignored:[{name:req.files[0].name,reason:'Motion mismatch'}]}}));return;}setImmediate(()=>{try{const res=R.synthesize(req.data,req.settings,req.duration,()=>{},req.options);this.onmessage({data:{type:'done',...res}})}catch(e){this.onmessage({data:{type:'error',message:e.message}})}})}
 }
 const context={window:{RotorSound:R,addEventListener:nop,devicePixelRatio:1},document:{getElementById:id=>entries[id],createElement:el,body:el('body')},navigator:{onLine:true},location:{protocol:'http:',hostname:'localhost'},localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},Worker:FakeWorker,URL:{createObjectURL(b){const u='blob:'+blobs.size;blobs.set(u,b);return u},revokeObjectURL:nop},Blob,File,console,setTimeout:()=>0,clearTimeout,Math,Number,JSON,Map,Set,Date};
 vm.createContext(context);vm.runInContext(script,context);
 return {entries,storage,context,downloads,blobs,cameraRequests};
}
(async()=>{
 const app=createApp(),{entries:e,storage,context,downloads,blobs}=app;
 assert.equal(Number(e.offset.value),0,'new installation starts at zero');
 assert.equal(e.washFlutter.value,'classic');
 assert.equal(e.render.disabled,true);
 e.seekerOffset.click();
 assert.equal(Number(e.offset.value),1040);
 assert.equal(JSON.parse(storage.get('rotorsound.cameraOffset.v1')),1040);
 assert.equal(e.savedLabel.textContent,'On this device','camera offset does not mark aircraft dirty');
 e.profileSelect.value='generic';e.profileSelect.fire('change');
 assert.equal(Number(e.offset.value),1040,'switching profiles preserves camera alignment');
 e.newProfile.click();e.newName.value='Test quad';e.nameForm.fire('submit');
 const saved=JSON.parse(storage.get('rotorsound.profiles.v1'));
 assert.equal(saved[0].settings.name,'Test quad');
 assert.equal('offset' in saved[0].settings,false);
 e.offset.value='-520';e.offset.fire('change');e.saveProfile.click();
 assert.equal(Number(e.offset.value),-520);
 assert.equal('offset' in JSON.parse(storage.get('rotorsound.profiles.v1'))[0].settings,false);
 assert.equal(Number(createApp(Object.fromEntries([...storage].map(([k,v])=>[k,JSON.parse(v)]))).entries.offset.value),-520,'offset persists on reload');
 const old=createApp({'rotorsound.draft.v1':{id:'seeker-trial',settings:{...R.DEFAULT,offset:1040},mapping:R.DEFAULT_MAP,dirty:false}});
 assert.equal(Number(old.entries.offset.value),1040,'migrate legacy camera calibration');
 old.entries.profileSelect.value='generic';old.entries.profileSelect.fire('change');
 assert.equal(Number(old.entries.offset.value),1040);
 e.zeroOffset.click();await context.loadFlight(R.demoCSV(),'flight-a.csv');
 e.duration.value='3';e.duration.fire('input');e.confirmedWash.value='1.2';e.confirmedWash.fire('input');
 e.reviewedWash.checked=true;
 await context.loadFlight('invalid','invalid.csv');
 assert.equal(e.duration.value,'3','failed imports retain settings');
 await context.loadFlight(R.demoCSV(),'flight-b.csv');
 assert.equal(e.duration.value,'','new log clears stale output duration');
 assert.equal(e.confirmedWash.value,'');
 assert.equal(e.reviewedWash.checked,false);
 e.washFlutter.value='irregular';e.washFlutter.fire('change');
 assert.equal(JSON.parse(storage.get('rotorsound.flutter.v1')),'irregular');
 e.duration.value='3';e.duration.fire('input');e.confirmedWash.value='1.2';e.confirmedWash.fire('input');e.feedbackAssist.value='exact';e.feedbackAssist.fire('change');
 e.exportTraining.click();
 const payload=JSON.parse(await blobs.get(downloads.at(-1).url).text());
 assert.equal(payload.engineVersion,'0.5.0');assert.equal(payload.rendering.flutter,'irregular');
 assert.deepEqual(payload.annotations.confirmed,[1.2]);
 e.render.click();
 await new Promise(r=>setTimeout(r,1000));
 assert.equal(e.playerWrap.hidden,false);
 assert.equal(blobs.get(e.download.href).size,44+3*48000*4);

 // UI state test: multi-file import, matched sync, separate manual preference and clear on next flight.
 assert.match(html,/<input[^>]+id="fileInput"[^>]+multiple/);
 const m={type:'done',match:{ok:true,offsetMs:1040,name:'test.LRF',score:.9,camera:{duration:22.95,rate:50,model:'Synthetic',coverage:1,jitter:new Float32Array(1148),texture:new Float32Array(1148),motion:new Float32Array(1148),usable:new Uint8Array(1148).fill(1)}},ignored:[]};
 const camApp=createApp({},m),ce=camApp.entries;
 const radio=new File([R.demoCSV()],'flight.csv'),video=new File(['placeholder'],'test.LRF');
 await camApp.context.importFiles([radio,video]);await new Promise(r=>setTimeout(r,20));
 assert.equal(Number(ce.offset.value),1040);assert.match(ce.cameraMsg.textContent,/Camera matched/);assert.equal(camApp.context.readDuration(),22.95);
 assert.equal(JSON.parse(camApp.storage.get('rotorsound.cameraOffset.v1')),0,'automatic flight offset does not persist');
 // Identical profile mappings must retain the existing match, without starting a worker again.
 const waitCamera=()=>new Promise(setImmediate);
 assert.equal(camApp.cameraRequests.length,1);
 ce.profileSelect.value='generic';ce.profileSelect.fire('change');await waitCamera();
 assert.equal(camApp.cameraRequests.length,1,'unchanged mapping does not rematch camera');
 assert.equal(Number(ce.offset.value),1040);
 ce.offset.value='1200';ce.offset.fire('change');
 ce.profileSelect.value='seeker-trial';ce.profileSelect.fire('change');await waitCamera();
 assert.equal(Number(ce.offset.value),1200,'manual correction survives profile switch');
 assert.equal(camApp.cameraRequests.length,1);
 assert.match(ce.cameraMsg.textContent,/manual offset active/);
 assert.equal(ce.autoSync.hidden,false);
 // A genuinely changed mapping revalidates the camera, but never overwrites the manual choice.
 ce['map-roll'].value='CH2(us)';ce['map-roll'].fire('change');await waitCamera();
 assert.equal(camApp.cameraRequests.length,2);
 assert.equal(Number(ce.offset.value),1200,'manual correction survives changed mapping');
 assert.match(ce.cameraMsg.textContent,/manual offset active/);
 ce.profileSelect.value='generic';ce.profileSelect.fire('change');await waitCamera();
 assert.equal(camApp.cameraRequests.length,3,'profile with a different mapping rematches camera');
 assert.equal(Number(ce.offset.value),1200);
 ce.resetMap.click();await waitCamera();
 assert.equal(camApp.cameraRequests.length,3,'resetting to the same mapping does not rematch');
 // Explicitly enabling automatic sync restores the suggestion and normal auto-rematching.
 ce.autoSync.click();assert.equal(Number(ce.offset.value),1040);assert.equal(ce.autoSync.hidden,true);
 ce['map-roll'].value='CH2(us)';ce['map-roll'].fire('change');await waitCamera();
 assert.equal(camApp.cameraRequests.length,4);assert.equal(Number(ce.offset.value),1040);
 // A user edit while the camera worker is pending must also take priority.
 ce['map-roll'].value='CH1(us)';ce['map-roll'].fire('change');
 ce.offset.value='1350';ce.offset.fire('change');await waitCamera();
 assert.equal(Number(ce.offset.value),1350);
 assert.equal(camApp.cameraRequests.length,5);
 // Reinserting a camera on the same flight does not silently opt back into automatic sync.
 ce.removeCamera.click();assert.equal(Number(ce.offset.value),1350);
 await camApp.context.importFiles([video]);await waitCamera();
 assert.equal(Number(ce.offset.value),1350);assert.match(ce.cameraMsg.textContent,/manual offset active/);
 // Fresh flight resets the override (not the saved manual fallback).
 await camApp.context.importFiles([radio,video]);await waitCamera();
 assert.equal(Number(ce.offset.value),1040,'new flight starts in automatic sync mode');
 assert.equal(ce.autoSync.hidden,true);
 ce.removeCamera.click();assert.equal(Number(ce.offset.value),1350);assert.equal(ce.cameraMsg.hidden,true);
 await camApp.context.importFiles([radio,video]);await new Promise(r=>setTimeout(r,20));
 await camApp.context.importFiles([radio]);assert.equal(Number(ce.offset.value),1350);assert.equal(ce.cameraMsg.hidden,true);
 const wrong=createApp();await wrong.context.importFiles([radio,video]);await new Promise(r=>setTimeout(r,20));
 assert.match(wrong.entries.cameraMsg.textContent,/Camera not used/);assert.equal(wrong.entries.render.disabled,false);assert.equal(Number(wrong.entries.offset.value),0);
 await wrong.context.importFiles([radio,radio]);assert.match(wrong.entries.logMsg.textContent,/one radio CSV/);assert.equal(wrong.entries.render.disabled,false);
 console.log('App tests passed: defaults, migration, independent synchronization, profile persistence, duration reset, flutter selection, trainer JSON, WAV, manual camera override and rematch lifecycle.');
})().catch(e=>{console.error(e);process.exitCode=1});
