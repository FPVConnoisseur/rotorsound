'use strict';
const R=window.RotorSound,$=id=>document.getElementById(id);
const STORAGE='rotorsound.profiles.v1',DRAFT='rotorsound.draft.v1',SYNC='rotorsound.cameraOffset.v1',FLUTTER='rotorsound.flutter.v2',DETECTOR='rotorsound.detector.v2';
const builtin={id:'seeker-trial',builtIn:true,settings:{...R.DEFAULT},mapping:{...R.DEFAULT_MAP}};
const builtin2={id:'generic',builtIn:true,settings:{...R.DEFAULT,name:'Generic 5-inch · trial',cells:6,kv:1900,diam:5,pitch:4,blades:3,idle:2500,offset:0},mapping:{...R.DEFAULT_MAP}};
const builtins=[builtin,builtin2];
let custom=[],currentId=builtin.id,p=R.profile(builtin.settings),map={...R.DEFAULT_MAP};
let log=null,data=null,flightAnalysis=null,filename='',worker=null,busy=false,outputURL=null,outputBlob=null,outputName='',outputWave=null,renderToken=0;
let storageWorks=true,dirty=false;
let appliedAnalysis=null,feedbackOptions=null,feedbackInvalid=false,demoFlight=false;
let cameraFiles=[],cameraMatch=null,cameraWorker=null,cameraToken=0,importToken=0,cameraBusy=false,autoOffset=false,manualOffset=0;
let cameraIgnored=[];
let visualMatch=null,visualWorker=null,visualBusy=false,visualToken=0,visualNotice='',visualVideo=null,visualURL=null,visualTimer=null;
// A manual edit wins for this flight, including while a match is in progress.
let manualSyncOverride=false,preparedLog=null,preparedMapKey=null;
const controls={};
function loadJSON(key){try{return JSON.parse(localStorage.getItem(key)||'null');}catch{return null;}}
function saveJSON(key,value){try{localStorage.setItem(key,JSON.stringify(value));return true;}catch{storageWorks=false;$('savedLabel').textContent='Storage unavailable';return false;}}
function cleanMapping(v){
 const out={...R.DEFAULT_MAP};
 if(v&&typeof v==='object'){
  for(const k of ['roll','pitch','throttle','yaw','arm'])if(typeof v[k]==='string')out[k]=v[k].slice(0,100);
  out.armHigh=v.armHigh!==false;
  for(const k of ['low','mid','high'])if(Number.isFinite(Number(v[k])))out[k]=Number(v[k]);
  if(!(out.low<out.mid&&out.mid<out.high)){out.low=988;out.mid=1500;out.high=2012;}
 }return out;
}
function uid(){return (globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+Math.random().toString(36).slice(2));}
// Camera alignment belongs to recording setup, not the aircraft profile.
function droneSettings(settings){
 const {offset,...drone}=R.profile(settings);
 return drone;
}
function cleanSaved(s){return {id:typeof s.id==='string'?s.id.slice(0,100):uid(),settings:droneSettings(s.settings||s),mapping:cleanMapping(s.mapping)};}
function getProfiles(){return [...builtins,...custom];}
const saved=loadJSON(STORAGE);
if(Array.isArray(saved))custom=saved.filter(s=>s&&typeof s==='object').slice(0,100).map(cleanSaved).filter(s=>!builtins.some(b=>b.id===s.id));
const draft=loadJSON(DRAFT);
if(draft&&draft.settings){currentId=getProfiles().some(x=>x.id===draft.id)?draft.id:builtin.id;dirty=!!draft.dirty;p=R.profile(!dirty&&builtins.some(x=>x.id===currentId)?builtins.find(x=>x.id===currentId).settings:draft.settings);map=cleanMapping(draft.mapping);}
// Migrate the last used alignment from an older draft exactly once. New installs start at zero.
const savedOffset=loadJSON(SYNC);
const legacyOffset=draft?.settings?.offset;
p=R.profile({...p,offset:typeof savedOffset==='number'?savedOffset:(typeof legacyOffset==='number'?legacyOffset:0)});
if(typeof savedOffset!=='number'&&typeof legacyOffset==='number')saveJSON(SYNC,p.offset);
manualOffset=p.offset;
let flutter=['classic','irregular','fc'].includes(loadJSON(FLUTTER))?loadJSON(FLUTTER):'fc';
$('washFlutter').value=flutter;
let detector=['auto','recovery','continuous'].includes(loadJSON(DETECTOR))?loadJSON(DETECTOR):'auto';
$('washDetector').value=detector;
function persistDraft(){
 saveJSON(SYNC,manualOffset);
 saveJSON(DRAFT,{id:currentId,settings:droneSettings(p),mapping:map,dirty});
}
function status(id,text,err=false){const el=$(id);el.textContent=text||'';el.hidden=!text;el.classList.toggle('error',!!err);}
function formatTime(s){if(!Number.isFinite(s))return '—';const mins=Math.floor(s/60);return mins+':'+String(Math.floor(s%60)).padStart(2,'0');}
function formatExact(s){return formatTime(s)+' · '+s.toFixed(2)+'s';}
function profileOptions(){
 const sel=$('profileSelect');sel.replaceChildren();for(const x of getProfiles()){const o=document.createElement('option');o.value=x.id;o.textContent=x.settings.name+(x.builtIn?' (preset)':'');sel.append(o);}
 sel.value=currentId;$('deleteProfile').disabled=builtins.some(x=>x.id===currentId);
 $('savedLabel').textContent=!storageWorks?'Storage unavailable':dirty?'Edited · not saved':'On this device';
}
function invalidate(){
 if(busy)cancelRender(false);
 if(outputURL){$('audio').pause();$('audio').removeAttribute('src');$('audio').load();URL.revokeObjectURL(outputURL);outputURL=null;}
 outputBlob=null;outputWave=null;$('playerWrap').hidden=true;$('renderStatus').hidden=true;$('audioInfo').textContent='';
 status('renderError','');refreshFeedback();showWashStatus();$ ('outputHint').textContent=log?'Ready to generate from your flight.':'Import a log to begin.';
 draw();estimate();
}
function settingChanged(key,value){
 if(key==='offset'&&p.offset!==value)$('reviewedWash').checked=false;
 p=R.profile({...p,[key]:value});if(key==='offset'){manualOffset=p.offset;autoOffset=false;manualSyncOverride=true;recomputeAnalysis();showCamera();}if(key!=='offset')dirty=true;persistDraft();profileOptions();syncSettings();invalidate();
}
function makeSegments(id,values,key){
 const el=$(id);for(const [v,label] of values){const b=document.createElement('button');b.type='button';b.textContent=label;b.dataset.value=String(v);b.addEventListener('click',()=>settingChanged(key,v));el.append(b);}
}
makeSegments('cells',Array.from({length:8},(_,i)=>[i+1,(i+1)+'S']),'cells');
makeSegments('chem',[['lipo','LiPo'],['lihv','LiHV'],['liion','Li-ion']],'chem');
makeSegments('blades',[2,3,4,5,6].map(i=>[i,''+i]),'blades');
const specs=[
 ['kv','Motor KV',300,35000,100,v=>Math.round(v).toLocaleString()+' KV'],
 ['diam','Propeller diameter',1,10,.1,v=>v.toFixed(1)+'″'],
 ['pitch','Propeller pitch',.5,8,.1,v=>v.toFixed(1)+'″']
],sound=[
 ['air','Propeller air noise',0,100,1,v=>v+'%'],
 ['motor','Motor whine',0,100,1,v=>v+'%'],
 ['wash','Simulated prop wash',0,100,1,v=>v+'%'],
 ['response','Motor response',5,180,5,v=>v+' ms']
],advanced=[
 ['idle','Armed idle RPM',500,18000,100,v=>v.toLocaleString()+' RPM'],
 ['rpmScale','Estimated RPM trim',40,160,1,v=>v+'%'],
 ['mix','Stick mixer strength',0,200,1,v=>v+'%']
];
function createSliders(id,defs){
 for(const [k,label,min,max,step,fmt] of defs){
  const wrap=document.createElement('div');wrap.className='slider-row';
  const row=document.createElement('div');row.className='row';const lab=document.createElement('label');lab.htmlFor='slider-'+k;lab.textContent=label;
  const output=document.createElement('output');output.htmlFor='slider-'+k;output.id='val-'+k;
  row.append(lab,output);
  const input=document.createElement('input');input.type='range';input.id='slider-'+k;input.min=min;input.max=max;input.step=step;
  input.addEventListener('input',()=>settingChanged(k,Number(input.value)));
  wrap.append(row,input);$(id).append(wrap);controls[k]={input,output,fmt};
 }
}
createSliders('specSliders',specs);createSliders('soundSliders',sound);createSliders('advancedSliders',advanced);
function syncSettings(){
 for(const [k,c] of Object.entries(controls)){c.input.value=p[k];c.output.textContent=c.fmt(Number(p[k]));}
 for(const k of ['cells','chem','blades'])for(const b of $(k).children){const selected=b.dataset.value===String(p[k]);b.classList.toggle('selected',selected);b.setAttribute('aria-pressed',selected);}
 $('offset').value=p.offset;$('offsetRange').value=p.offset;$('stereo').value=String(p.stereo);
 const max=R.rpmEstimate(p);$('rpmValue').textContent=Math.round(max).toLocaleString()+' RPM';$('bpf').textContent=Math.round(max/60*p.blades).toLocaleString()+' Hz';
}
function selectProfile(id){
 const item=getProfiles().find(x=>x.id===id);if(!item)return;
 $('reviewedWash').checked=false;
 currentId=id;p=R.profile({...item.settings,offset:p.offset});map=cleanMapping(item.mapping);dirty=false;
 if(log){setMapControls(true);reprepare();}else invalidate();
 profileOptions();syncSettings();persistDraft();
 status('profileMsg','');
}
$('profileSelect').addEventListener('change',()=>selectProfile($('profileSelect').value));
$('saveProfile').addEventListener('click',()=>{
 if(builtins.some(x=>x.id===currentId)){openName();return;}
 const item=custom.find(x=>x.id===currentId);if(!item)return;
 item.settings=droneSettings({...p,name:item.settings.name});p=R.profile({...item.settings,offset:p.offset});item.mapping=cleanMapping(map);dirty=false;
 const ok=saveJSON(STORAGE,custom);persistDraft();profileOptions();status('profileMsg',ok?'Profile updated on this device.':'Profile updated for this session; browser storage is unavailable.',!ok);
});
function openName(){$('newName').value=p.name.replace(/ · trial$/,'');if(typeof $('nameDialog').showModal==='function')$('nameDialog').showModal();else $('nameDialog').setAttribute('open','');$('newName').focus();}
$('newProfile').addEventListener('click',openName);$('closeDialog').addEventListener('click',()=>{$('nameDialog').close();});
$('nameForm').addEventListener('submit',e=>{
 e.preventDefault();const name=$('newName').value.trim();if(!name)return;
 if(custom.length>=100){status('profileMsg','Profile limit reached. Delete or export older profiles.',true);$('nameDialog').close();return;}
 const item={id:uid(),settings:droneSettings({...p,name}),mapping:cleanMapping(map)};custom.push(item);currentId=item.id;p=R.profile({...item.settings,offset:p.offset});dirty=false;
 const ok=saveJSON(STORAGE,custom);persistDraft();profileOptions();$('nameDialog').close();status('profileMsg',ok?'Profile saved.':'Profile saved for this session only.',!ok);
});
$('deleteProfile').addEventListener('click',()=>{$('deleteDialog').returnValue='cancel';$('deleteDialog').showModal();});
$('deleteDialog').addEventListener('close',()=>{
 if($('deleteDialog').returnValue!=='delete'||builtins.some(x=>x.id===currentId))return;
 custom=custom.filter(x=>x.id!==currentId);saveJSON(STORAGE,custom);selectProfile(builtin.id);status('profileMsg','Saved profile deleted.');
});
$('resetSound').addEventListener('click',()=>{
 const selected=getProfiles().find(x=>x.id===currentId)||builtin;
 p=R.profile({...selected.settings,offset:p.offset,stereo:p.stereo});dirty=true;persistDraft();syncSettings();profileOptions();invalidate();
});
function downloadBlob(blob,name){const u=URL.createObjectURL(blob),a=document.createElement('a');a.href=u;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),30000);}
$('exportProfiles').addEventListener('click',()=>{
 const profiles=custom.length?custom:[{id:uid(),settings:droneSettings(p),mapping:map}];
 downloadBlob(new Blob([JSON.stringify({format:'RotorSound-profiles',version:1,profiles},null,2)],{type:'application/json'}),'RotorSound-profiles.json');
 status('profileMsg','Profile backup exported. Keep it in iCloud Drive to transfer between devices.');
});
$('importProfiles').addEventListener('change',async e=>{
 const file=e.target.files[0];if(!file)return;e.target.value='';
 try{
  if(file.size>1048576)throw new Error('Profile backup is too large.');
  const obj=JSON.parse(await file.text());
  if(obj.format!=='RotorSound-profiles'||obj.version!==1||!Array.isArray(obj.profiles)||!obj.profiles.length)throw new Error('This is not a RotorSound v1 profile backup.');
  let added=0;
  for(const raw of obj.profiles){
   if(custom.length>=100)break;
   if(!raw||typeof raw!=='object'||!raw.settings||typeof raw.settings!=='object')continue;
   const entry=cleanSaved(raw);entry.id=uid();const base=entry.settings.name;let k=2;
   while(getProfiles().some(x=>x.settings.name===entry.settings.name))entry.settings.name=base.slice(0,68)+' ('+k+++')';
   custom.push(entry);added++;
  }
  if(!added)throw new Error('No valid profiles or profile limit reached.');
  const ok=saveJSON(STORAGE,custom);profileOptions();status('profileMsg',added+' profile(s) imported'+(ok?'.':' for this session only.'),!ok);
 }catch(e){status('profileMsg',e.message,true);}
});
function setMapControls(preserve){
 const auto=R.autoMap(log);
 for(const k of ['roll','pitch','throttle','yaw','arm']){
  const sel=$('map-'+k);sel.replaceChildren();
  if(k==='arm'){const opt=document.createElement('option');opt.textContent='Always armed';opt.value='';sel.append(opt);}
  else{const opt=document.createElement('option');opt.textContent='Select column';opt.value='';sel.append(opt);}
  for(const c of log.columns){const o=document.createElement('option');o.value=c;o.textContent=c;sel.append(o);}
  const val=preserve&&((k==='arm'&&map[k]==='')||log.columns.includes(map[k]))?map[k]:auto[k];
  sel.value=val;map[k]=val;
 }
 $('map-armHigh').value=String(map.armHigh);for(const k of ['low','mid','high'])$('map-'+k).value=map[k];
}
function analysisOptions(){return {mode:detector,offsetMs:p.offset,cameraMatch,visualMatch};}
function recomputeAnalysis(){flightAnalysis=data?.armed?R.analyzeFlight(data,analysisOptions()):null;}
function showWashStatus(){
 const el=$('washStatus');
 if(!flightAnalysis){el.textContent='Prop wash is estimated automatically from your flight log.';return;}
 const a=flightAnalysis;
 const count=a.events.length, source=a.source==='steady'?'estimated from steady flight':'conservative estimate';
 const motion=a.motionSources?.visual?' · Video-assisted':a.motionSources?.camera||a.cameraAssisted?' · Camera-assisted':(visualMatch?.ok||cameraMatch?.ok)?' · Motion evidence unavailable':'';
 el.textContent='Auto reference: '+Math.round(a.reference*100)+'% throttle ('+source+'). '+count+' automatic '+(count===1?'event':'events')+motion+(a.cameraAssisted?.length?' ('+a.cameraAssisted.length+' corroborated)':'')+(detector==='continuous'?' · Experimental, not trained':'')+(p.wash===0?' · Effect off.':'.');
}
function reprepare(){
 if(!log)return;
 // Profile changes can change sound settings without changing the radio data.
 const mapKey=JSON.stringify(Object.keys(R.DEFAULT_MAP).map(k=>map[k]));
 if(data&&log===preparedLog&&mapKey===preparedMapKey){invalidate();return;}
 preparedLog=log;preparedMapKey=mapKey;
 try{
  data=R.prepare(log,map);recomputeAnalysis();status('logMsg',data.warnings.join('\n'));$('mappingStatus').textContent=data.armed?'Mapped':'Check arm';
  $('flightState').textContent=data.armed?'Log loaded':'Check arm mapping';
 }catch(e){data=null;flightAnalysis=null;status('logMsg',e.message,true);$('mappingStatus').textContent='Check mapping';}
 if(cameraFiles.length){startCameraMatch();}else invalidate();
}
for(const k of ['roll','pitch','throttle','yaw','arm','armHigh','low','mid','high']){
 $('map-'+k).addEventListener('change',()=>{
  const v=$('map-'+k).value;map[k]=k==='armHigh'?v==='true':['low','mid','high'].includes(k)?Number(v):v;dirty=true;persistDraft();profileOptions();reprepare();
 });
}
$('resetMap').addEventListener('click',()=>{map=R.autoMap(log);setMapControls(false);dirty=true;persistDraft();profileOptions();reprepare();});
function cameraStatus(message='',error=false){status('cameraMsg',message,error);}
function matchedCamera(){return cameraMatch||visualMatch;}
function visualFile(){
 if(cameraMatch){return cameraFiles[cameraMatch.fileIndex]||cameraFiles.find(f=>f.name===cameraMatch.name)||null;}
 return cameraFiles.length===1?cameraFiles[0]:null;
}
function showCamera(){
 const m=matchedCamera();
 $('removeCamera').hidden=!cameraFiles.length&&!m;
 $('duration').placeholder=m?'Auto · '+m.camera.duration.toFixed(2)+'s':'Auto';
 $('autoSync').hidden=!m||autoOffset;
 $('analyzeVideo').hidden=!data?.armed||demoFlight||!cameraFiles.length;
 $('analyzeVideo').disabled=cameraBusy||!visualFile();
 $('analyzeVideo').textContent=visualBusy?'Cancel video analysis':visualMatch?'Reanalyze video motion':'Analyze video motion (experimental)';
 if(cameraBusy||visualBusy)return;
 if(m){const number=m.offsetMs>=0?'+'+m.offsetMs:String(m.offsetMs);
  cameraStatus((cameraMatch?'Camera matched':'Video matched')+' · '+number+' ms'+(autoOffset?' auto sync':' suggested sync (manual offset active)')+' · '+m.camera.duration.toFixed(2)+'s. '+(visualMatch?'Video motion analyzed. ':visualNotice?visualNotice+' ':'')+(cameraIgnored.length&&cameraMatch?cameraIgnored.length+' other file(s) not used.':''));
  $('cameraFilesInfo').textContent=m.name+(cameraIgnored.length&&cameraMatch?' · '+cameraIgnored.map(x=>x.name+': '+x.reason).join(' · '):'');
 }else if(cameraFiles.length){
  cameraStatus('Camera not used. '+(visualNotice||cameraIgnored[0]?.reason||'No reliable motion match. Using the radio log only.')+(!visualFile()?' Select one video to try visual analysis.':''),true);
  $('cameraFilesInfo').textContent=cameraIgnored.map(x=>x.name+': '+x.reason).join(' · ');
 }else{cameraStatus('');$('cameraFilesInfo').textContent='';}
}
function stopCameraMatch(){cameraToken++;if(cameraWorker){cameraWorker.terminate();cameraWorker=null;}cameraBusy=false;}
function releaseVideo(){
 if(visualVideo){visualVideo.pause();visualVideo.removeAttribute('src');visualVideo.load();visualVideo.remove();visualVideo=null;}
 if(visualURL){URL.revokeObjectURL(visualURL);visualURL=null;}
}
function stopVisual(clear=true){
 visualToken++;if(visualWorker){visualWorker.terminate();visualWorker=null;}
 clearTimeout(visualTimer);releaseVideo();visualBusy=false;
 if(clear){visualMatch=null;visualNotice='';}
}
function clearCamera(restore=true){
 stopCameraMatch();stopVisual();cameraFiles=[];cameraMatch=null;cameraIgnored=[];
 if(restore&&autoOffset){p=R.profile({...p,offset:manualOffset});syncSettings();}
 autoOffset=false;showCamera();
}
function useAutoOffset(){
 const m=matchedCamera();if(!m)return;
 manualSyncOverride=false;autoOffset=true;if(p.offset!==m.offsetMs)$('reviewedWash').checked=false;
 p=R.profile({...p,offset:m.offsetMs});syncSettings();recomputeAnalysis();showCamera();
}
$('autoSync').addEventListener('click',()=>{useAutoOffset();invalidate();});
$('removeCamera').addEventListener('click',()=>{clearCamera();recomputeAnalysis();$('reviewedWash').checked=false;invalidate();});
function startCameraMatch(){
 stopCameraMatch();stopVisual();cameraMatch=null;cameraIgnored=[];
 if(autoOffset){p=R.profile({...p,offset:manualOffset});autoOffset=false;syncSettings();}
 recomputeAnalysis();
 if(!cameraFiles.length||!data?.armed||demoFlight){cameraIgnored=cameraFiles.map(f=>({name:f.name,reason:'Import a real, armed radio flight log first.'}));showCamera();invalidate();return;}
 cameraBusy=true;const token=++cameraToken;showCamera();cameraStatus('Reading camera motion locally…');$('cameraFilesInfo').textContent='Checking flight duration and maneuvers.';invalidate();
 try{cameraWorker=new Worker('./camera-worker.js?v=0.6.1');
  cameraWorker.onmessage=e=>{if(token!==cameraToken)return;const msg=e.data;
   if(msg.type==='progress'){cameraStatus('Checking camera motion… '+Math.round(msg.progress*100)+'%');return;}
   if(msg.type!=='done')return;stopCameraMatch();cameraMatch=msg.match;cameraIgnored=msg.ignored||[];
   if(cameraMatch&&!manualSyncOverride)useAutoOffset();
   recomputeAnalysis();$('reviewedWash').checked=false;showCamera();invalidate();
  };
  cameraWorker.onerror=()=>{if(token!==cameraToken)return;stopCameraMatch();cameraIgnored=[{name:'Camera',reason:'Motion analysis could not run in this browser.'}];showCamera();invalidate();};
  cameraWorker.postMessage({files:cameraFiles,data});
 }catch(e){stopCameraMatch();cameraIgnored=[{name:'Camera',reason:'Camera analysis is unavailable. Radio-only mode still works.'}];showCamera();invalidate();}
}
// Video pixels stay on the device. Decode in a worker if possible; otherwise
// sample a muted local playback at its native pace. Never queue raw frames.
function startVisual(){
 const file=visualFile();if(!file||cameraBusy||visualBusy||!data?.armed)return;
 stopVisual();visualBusy=true;const token=++visualToken;
 if(autoOffset&&!cameraMatch){autoOffset=false;p=R.profile({...p,offset:manualOffset});syncSettings();}
 recomputeAnalysis();showCamera();cameraStatus('Analyzing video motion locally… Keep this app open.');invalidate();
 const active=()=>visualBusy&&token===visualToken;
 function fail(message){
  if(!active())return;stopVisual();visualNotice='Video motion not used: '+message;recomputeAnalysis();showCamera();invalidate();
 }
 function accept(match){
  if(!active())return;
  stopVisual(false);visualMatch={...match,name:file.name};visualNotice='';
  if(!manualSyncOverride)useAutoOffset();
  recomputeAnalysis();$('reviewedWash').checked=false;showCamera();invalidate();
 }
 function watchdog(ms){clearTimeout(visualTimer);visualTimer=setTimeout(()=>fail('Analysis timed out. Try a shorter or lower-resolution original.'),ms);}
 function playback(){
  if(!active())return;releaseVideo();
  try{
   const v=document.createElement('video');visualVideo=v;
   if(typeof v.requestVideoFrameCallback!=='function')throw Error('This browser does not provide decoded video frames.');
   v.muted=true;v.playsInline=true;v.preload='auto';v.style.cssText='position:fixed;width:1px;height:1px;left:0;bottom:0;opacity:0.01;pointer-events:none';
   visualURL=URL.createObjectURL(/\.lrf$/i.test(file.name)?new Blob([file],{type:'video/mp4'}):file);
   document.body.append(v);let pending=false,ended=false;
   v.onerror=()=>fail('This video codec could not be played.');
   v.onloadedmetadata=()=>{
    if(!active())return;
    if(!Number.isFinite(v.duration)||v.duration<6||v.duration>1200||!v.videoWidth){fail('Use a complete video between 6 seconds and 20 minutes.');return;}
    const c=document.createElement('canvas');c.width=480;c.height=Math.max(96,Math.round(480*v.videoHeight/v.videoWidth/2)*2);
    if(c.height>640){fail('Unsupported video aspect ratio.');return;}
    const ctx=c.getContext('2d',{willReadFrequently:true});if(!ctx){fail('Video frames are unavailable.');return;}
    visualWorker.postMessage({type:'start',width:c.width,height:c.height});
    visualWorker.onmessage=e=>{if(e.data.type==='frameReady'){pending=false;return;}receive(e);};
    const frame=(_,md)=>{
     if(!active()||ended)return;
     try{if(!pending){ctx.drawImage(v,0,0,c.width,c.height);const rgba=ctx.getImageData(0,0,c.width,c.height).data.buffer;pending=true;visualWorker.postMessage({type:'frame',rgba,time:md.mediaTime},[rgba]);}
      cameraStatus('Analyzing video motion · '+Math.min(99,Math.round(md.mediaTime/v.duration*100))+'% · Keep app open.');v.requestVideoFrameCallback(frame);
     }catch(e){fail(e.message);}
    };
    v.onended=()=>{if(active()){ended=true;visualWorker.postMessage({type:'finish',duration:v.duration});watchdog(30000);}};
    watchdog((v.duration+60)*1000);
    v.requestVideoFrameCallback(frame);v.play().catch(()=>fail('Browser blocked local video playback. Try in Safari or a supported desktop browser.'));
   };
   v.src=visualURL;watchdog(20000);cameraStatus('Analyzing video via local playback… This may take the clip duration.');
  }catch(e){fail(e.message);}
 }
 function receive(e){
  if(!active())return;const m=e.data;
  if(m.type==='progress'){cameraStatus('Analyzing video motion · '+Math.round(m.progress*100)+'% · Keep app open.');watchdog(45000);}
  else if(m.type==='decodeFallback')playback();
  else if(m.type==='error')fail(m.message);
  else if(m.type==='done'){
   releaseVideo();watchdog(30000);const visual=m.camera;
   if(cameraMatch&&Math.abs(visual.duration-cameraMatch.camera.duration)<=.5){
    accept({ok:true,score:cameraMatch.score,offsetMs:cameraMatch.offsetMs,camera:visual});return;
   }
   cameraStatus('Checking visual motion against the radio log…');visualWorker.postMessage({type:'match',camera:visual,data});
  }else if(m.type==='matched'){
   if(m.match.ok)accept(m.match);else fail(m.match.reason||'No reliable radio/video match.');
  }
 }
 try{visualWorker=new Worker('./flow-worker.js?v=0.6.1');visualWorker.onmessage=receive;visualWorker.onerror=()=>fail('Video analysis could not run in this browser.');watchdog(45000);visualWorker.postMessage({type:'decode',file});}
 catch(e){fail(e.message);}
}
$('analyzeVideo').addEventListener('click',()=>{
 if(visualBusy){stopVisual();visualNotice='Video analysis cancelled.';recomputeAnalysis();showCamera();invalidate();}
 else startVisual();
});
async function importFiles(files){
 const chosen=Array.from(files||[]);if(!chosen.length)return;const token=++importToken;
 const csv=chosen.filter(f=>/\.csv$/i.test(f.name)),cameras=chosen.filter(f=>/\.(mp4|lrf|mov)$/i.test(f.name));
 if(csv.length>1){status('logMsg','Select one radio CSV per flight, plus its optional camera file(s). No files were changed.',true);return;}
 if(cameras.length>6){status('logMsg','Select up to six camera files from the same flight. No files were changed.',true);return;}
 if(chosen.length!==csv.length+cameras.length){status('logMsg','Select an EdgeTX CSV and optional original DJI MP4/LRF. Other file types are not supported.',true);return;}
 if(csv.length){const file=csv[0];try{
   if(file.size>40*1024*1024)throw new Error('CSV is larger than 40 MB. Export a shorter log.');
   const text=await file.text();if(token!==importToken)return;
   const pending=!log&&!cameras.length?cameraFiles:[];const success=await loadFlight(text,file.name,false);if(!success||token!==importToken)return;
   if(pending.length){cameraFiles=pending;startCameraMatch();}
  }catch(e){status('logMsg',e.message,true);return;}
 }
 if(cameras.length){cameraFiles=cameras;startCameraMatch();}
}
// Existing radio-only workflow remains unchanged, including a failed import retaining the last valid flight.
async function loadFlight(text,name,isDemo=false){
 try{
  const next=R.parseCSV(text);if(next.duration>3600)throw new Error('Logs longer than 1 hour are not supported.');
  clearCamera();manualSyncOverride=false;log=next;filename=name;demoFlight=isDemo;$('duration').value='';resetFeedback();$('fileName').textContent=name;$('fileDesc').textContent='EdgeTX flight log imported · optional camera files welcome';
  $('metrics').hidden=false;$('logDuration').textContent=formatTime(log.duration);$('logRate').textContent=log.rate.toFixed(1)+' Hz';$('logSamples').textContent=log.times.length.toLocaleString();$('mappingDetails').hidden=false;
  setMapControls(true);reprepare();persistDraft();return true;
 }catch(err){status('logMsg',err.message,true);$('flightState').textContent=log?'Previous log retained':'Import failed';return false;}
}
$('fileInput').addEventListener('change',e=>{const chosen=Array.from(e.target.files);e.target.value='';importFiles(chosen);});
$('demoBtn').addEventListener('click',()=>{importToken++;loadFlight(R.demoCSV(),'Demo flight.csv',true);});
for(const name of ['dragover','dragenter'])$('dropZone').addEventListener(name,e=>{e.preventDefault();$('dropZone').classList.add('drag');});
for(const name of ['dragleave','drop'])$('dropZone').addEventListener(name,e=>{e.preventDefault();$('dropZone').classList.remove('drag');});
$('dropZone').addEventListener('drop',e=>importFiles(e.dataTransfer.files));
$('offsetRange').addEventListener('input',()=>settingChanged('offset',Number($('offsetRange').value)));
$('offset').addEventListener('change',()=>settingChanged('offset',Number($('offset').value)));
$('offsetMinus').addEventListener('click',()=>settingChanged('offset',p.offset-10));
$('offsetPlus').addEventListener('click',()=>settingChanged('offset',p.offset+10));
$('seekerOffset').addEventListener('click',()=>settingChanged('offset',1040));
$('zeroOffset').addEventListener('click',()=>settingChanged('offset',0));
$('stereo').addEventListener('change',()=>settingChanged('stereo',$('stereo').value==='true'));
$('duration').addEventListener('input',()=>{$('reviewedWash').checked=false;invalidate();});
function readDuration(){
 const val=$('duration').value;
 if(val==='')return matchedCamera()?.camera.duration||0;const n=Number(val);if(!Number.isFinite(n)||n<=0||n>R.MAX_SECONDS)throw new Error('Enter an output length between 0.01 and 1200 seconds, or leave blank for auto.');return n;
}
function resetFeedback(){
 $('confirmedWash').value='';$('rejectedWash').value='';$('reviewedWash').checked=false;status('trainingMsg','');$('predictionDetails').open=false;
}
function readFeedback(){
 const plan=R.renderPlan(data,p,readDuration());
 const confirmed=R.parseMarkers($('confirmedWash').value),rejected=R.parseMarkers($('rejectedWash').value);
 for(const t of [...confirmed,...rejected])if(t>plan.seconds)throw new Error('Timestamp '+t+'s is beyond the current output length.');
 return {mode:detector,flutter,assist:$('feedbackAssist').value,offsetMs:p.offset,confirmed,rejected,reviewed:$('reviewedWash').checked,duration:readDuration(),demo:demoFlight,cameraMatch,visualMatch};
}
function refreshFeedback(){
 appliedAnalysis=null;feedbackOptions=null;feedbackInvalid=false;
 $('feedbackPanel').hidden=!data||!data.armed;
 $('exportTraining').disabled=true;
 if(!data||!flightAnalysis)return;
 $('predictionList').replaceChildren();
 // Predictions are shown on the video timeline; do not label padding or cut-off audio.
 let plan;
 try{plan=R.renderPlan(data,p,readDuration());}catch(e){feedbackInvalid=true;status('feedbackError',e.message,true);return;}
 const start=p.offset/1000;
 const events=flightAnalysis.events.filter(e=>e.peak>=start&&e.peak-start<=plan.seconds);
 $('predictionCount').textContent=events.length?String(events.length):'None';
 for(const e of events.slice(0,100)){
  const t=e.peak-start, row=document.createElement('div');row.className='prediction-row';
  const label=document.createElement('div'), strong=document.createElement('strong');
  strong.textContent=t.toFixed(2)+'s';const detail=document.createElement('span');detail.textContent=' · '+Math.max(0,e.start-start).toFixed(2)+'–'+Math.min(plan.seconds,e.end-start).toFixed(2)+'s';
  label.append(strong,detail);
  const btn=document.createElement('button');btn.type='button';btn.className='small-btn';btn.textContent='Reject';btn.setAttribute('aria-label','Mark '+t.toFixed(2)+' seconds as incorrect');
  btn.addEventListener('click',()=>{let current=$('rejectedWash').value.trim();$('rejectedWash').value=(current?current+', ':'')+t.toFixed(2);invalidate();});
  row.append(label,btn);$('predictionList').append(row);
 }
 if(events.length>100){const note=document.createElement('p');note.className='hint';note.textContent='First 100 events shown; all are included in the export.';$('predictionList').append(note);}
 if(!events.length){const note=document.createElement('p');note.className='hint';note.textContent='No automatic events in the output interval.';$('predictionList').append(note);}
 try{
  feedbackOptions=readFeedback();
  appliedAnalysis=R.feedbackPlan(data,flightAnalysis,feedbackOptions);
  const n=feedbackOptions.confirmed.length,m=feedbackOptions.rejected.length;
  $('feedbackSummary').textContent=n+' confirmed · '+m+' incorrect'+(feedbackOptions.assist==='off'?' · Annotation only':n+m?' · Audio changes on next render':'')+(demoFlight?' · Demo (not real training data)':'');
  const timing=appliedAnalysis.applied.filter(a=>a.kind==='confirmed').slice(0,6).map(a=>a.video.toFixed(2)+'s → '+(a.logTime-p.offset/1000).toFixed(2)+'s');
  if(timing.length)$('feedbackSummary').textContent+=' · Flutter peaks: '+timing.join(', ')+(n>6?' …':'');
  if(feedbackOptions.reviewed){
   const range=[Math.max(0,-plan.start),Math.min(plan.seconds,data.duration-plan.start)];
   const review=R.reviewedPredictions(flightAnalysis,feedbackOptions,range);
   $('feedbackSummary').textContent+=' · '+review.inferredRejected.length+' unlisted predictions marked negative for training';
  }
  status('feedbackError','');$('exportTraining').disabled=cameraBusy||visualBusy;
 }catch(e){feedbackInvalid=true;status('feedbackError',e.message,true);$('feedbackSummary').textContent='Correct feedback timestamps before rendering or exporting.';}
}
$('washFlutter').addEventListener('change',()=>{
 flutter=['classic','irregular','fc'].includes($('washFlutter').value)?$('washFlutter').value:'fc';
 saveJSON(FLUTTER,flutter);
 invalidate();
});
$('washDetector').addEventListener('change',()=>{
 detector=$('washDetector').value;saveJSON(DETECTOR,detector);
 recomputeAnalysis();
 invalidate();
});
for(const id of ['confirmedWash','rejectedWash','feedbackAssist'])$(id).addEventListener(id==='feedbackAssist'?'change':'input',()=>{status('trainingMsg','');invalidate();});
$('reviewedWash').addEventListener('change',()=>{status('trainingMsg','');refreshFeedback();});
$('exportTraining').addEventListener('click',()=>{
 if(!data||!flightAnalysis||feedbackInvalid||cameraBusy||visualBusy)return;
 try{
  const opts=readFeedback(),applied=R.feedbackPlan(data,flightAnalysis,opts);
  const record=R.trainingRecord(data,p,map,flightAnalysis,applied,opts);
  const safe=filename.replace(/\.csv$/i,'').replace(/[^a-zA-Z0-9_ -]/g,'').trim()||'flight';
  downloadBlob(new Blob([JSON.stringify(record)],{type:'application/json'}),'RotorSound-training-'+safe+'.json');
  status('trainingMsg','Training file exported. Share it only if you want to contribute feedback.');
 }catch(e){status('trainingMsg',e.message,true);}
});
function estimate(){
 $('render').disabled=busy||cameraBusy||visualBusy||!data||!data.armed||feedbackInvalid;
 if(!data){$('estimate').textContent='Select a flight first.';return;}
 try{const plan=R.renderPlan(data,p,readDuration());const mb=44+plan.frames*plan.channels*2;
  $('estimate').textContent=formatExact(plan.seconds)+' · '+(mb/1e6).toFixed(1)+' MB WAV'+(plan.seconds>300?' · Long render; keep app open.':'');
  $('endTime').textContent=formatTime(plan.seconds);
 }catch(e){$('estimate').textContent=e.message;$('render').disabled=true;}
}
function draw(){
 const cvs=$('trace'),ctx=cvs.getContext('2d');const w=cvs.clientWidth||320,h=cvs.clientHeight||120,dpr=Math.min(2,window.devicePixelRatio||1);
 cvs.width=Math.round(w*dpr);cvs.height=Math.round(h*dpr);ctx.scale(dpr,dpr);ctx.clearRect(0,0,w,h);const top=8,bottom=h-8;
 ctx.strokeStyle='#263a2b';ctx.lineWidth=1;for(let i=0;i<=4;i++){const y=top+(bottom-top)*i/4;ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(w,y);ctx.stroke();}
 if(outputWave){$('graphLabel').textContent='GENERATED WAVEFORM';const a=outputWave,mid=h/2;ctx.strokeStyle='#a9f371';ctx.lineWidth=Math.max(1,w/a.length*.60);for(let i=0;i<a.length;i++){const x=(i+.5)/a.length*w,k=Math.max(1,a[i]*(h*.43));ctx.beginPath();ctx.moveTo(x,mid-k);ctx.lineTo(x,mid+k);ctx.stroke();}return;}
 $('graphLabel').textContent=flightAnalysis&&p.wash>0&&flightAnalysis.events.length?'THROTTLE · WASH EVENTS':'THROTTLE TRACE';
 if(!data){$('graphTime').textContent='—';$('endTime').textContent='—';ctx.strokeStyle='#50634e';ctx.setLineDash([4,5]);ctx.beginPath();ctx.moveTo(0,h/2);ctx.lineTo(w,h/2);ctx.stroke();return;}
 $('graphTime').textContent=log.rate.toFixed(1)+' Hz';$('endTime').textContent=formatTime(data.duration);ctx.beginPath();
 const step=Math.max(1,Math.floor(data.times.length/1000));
 ctx.moveTo(0,bottom);
 for(let i=0;i<data.times.length;i+=step){ctx.lineTo(data.times[i]/data.duration*w,bottom-data.throttle[i]*(bottom-top));}
 ctx.lineTo(w,bottom);ctx.closePath();const grad=ctx.createLinearGradient(0,top,0,bottom);grad.addColorStop(0,'#9cea644d');grad.addColorStop(1,'#9cea6407');ctx.fillStyle=grad;ctx.fill();
 ctx.beginPath();for(let i=0;i<data.times.length;i+=step){const x=data.times[i]/data.duration*w,y=bottom-data.throttle[i]*(bottom-top);if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);}
 ctx.strokeStyle='#b1f66b';ctx.lineWidth=1.4;ctx.stroke();
 if(flightAnalysis&&p.wash>0){
  // Amber marks indicate model predictions, not measured prop wash.
  for(const event of flightAnalysis.events){
   const left=event.start/data.duration*w,right=event.end/data.duration*w;
   ctx.fillStyle='rgba(255,181,71,.22)';ctx.fillRect(left,top,Math.max(2,right-left),bottom-top);
   ctx.fillStyle='#ffb547';ctx.fillRect(event.peak/data.duration*w,top,Math.max(1,1.5),bottom-top);
  }
 }
 if(feedbackOptions&&p.wash>0){
  for(const [arr,color] of [[feedbackOptions.confirmed,'#68d9e8'],[feedbackOptions.rejected,'#ef877e']])for(const t of arr){
   const x=(t+p.offset/1000)/data.duration*w;
   if(x>=0&&x<=w){ctx.fillStyle=color;ctx.fillRect(x-1,top,3,bottom-top);}
  }
 }
 if(p.offset>0){const x=Math.min(w,p.offset/1000/data.duration*w);ctx.fillStyle='#ffffff20';ctx.fillRect(0,0,x,h);ctx.strokeStyle='#edf8d2';ctx.setLineDash([3,3]);ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,h);ctx.stroke();}
}
window.addEventListener('resize',draw);
function setBusy(v){busy=v;$('cancel').hidden=!v;$('render').disabled=v||cameraBusy||visualBusy||!data||!data.armed||feedbackInvalid;$('render').textContent=v?'Rendering…':'✳ Generate audio';}
function cancelRender(show=true){renderToken++;if(worker){worker.terminate();worker=null;}setBusy(false);$('renderStatus').hidden=true;if(show)status('renderError','Render cancelled.');estimate();}
$('cancel').addEventListener('click',()=>cancelRender());
$('render').addEventListener('click',()=>{
 if(!data||busy||cameraBusy||visualBusy||feedbackInvalid)return;
 let dur,opts;try{dur=readDuration();R.renderPlan(data,p,dur);opts=readFeedback();}catch(e){status('renderError',e.message,true);return;}
 invalidate();setBusy(true);$('renderStatus').hidden=false;$('progress').value=0;$('progressText').textContent='Synthesizing four motors…';$('progressPct').textContent='0%';const token=++renderToken;
 try{
  worker=new Worker('./worker.js?v=0.6.1');
  worker.onmessage=e=>{
   if(token!==renderToken)return;
   const msg=e.data;
   if(msg.type==='progress'){const pct=Math.min(100,Math.round(msg.progress*100));$('progress').value=pct;$('progressPct').textContent=pct+'%';if(pct>=94)$('progressText').textContent='Preparing WAV…';return;}
   if(msg.type==='error'){cancelRender(false);status('renderError',msg.message,true);return;}
   if(msg.type==='done'){
    worker.terminate();worker=null;setBusy(false);$('renderStatus').hidden=true;outputBlob=new Blob([msg.header,...msg.chunks],{type:'audio/wav'});
    outputURL=URL.createObjectURL(outputBlob);outputName='RotorSound-'+filename.replace(/\.csv$/i,'').replace(/[^a-zA-Z0-9_ -]/g,'').trim()+'.wav';outputWave=msg.waveform;
    $('audio').src=outputURL;$('download').href=outputURL;$('download').download=outputName;
    $('audioInfo').textContent=msg.seconds.toFixed(2)+' s · 48 kHz · '+(msg.channels===2?'Stereo':'Mono')+' · '+(outputBlob.size/1e6).toFixed(1)+' MB';
    $('graphTime').textContent=msg.seconds.toFixed(2)+' s';$('outputHint').textContent='Preview before saving to your editor.';
    $('playerWrap').hidden=false;$('share').hidden=!(navigator.share&&navigator.canShare&&navigator.canShare({files:[new File(['x'],'test.wav',{type:'audio/wav'})]}));
    draw();estimate();
   }
  };
  worker.onerror=e=>{if(token===renderToken){cancelRender(false);status('renderError','Audio worker could not run. Open the app from its hosted HTTPS URL (or a local web server). '+(e.message||''),true);}};
  worker.postMessage({data,settings:p,duration:dur,options:opts});
 }catch(err){cancelRender(false);status('renderError',err.message,true);}
});
$('share').addEventListener('click',async()=>{
 if(!outputBlob)return;
 try{const f=new File([outputBlob],outputName,{type:'audio/wav'});if(!navigator.canShare({files:[f]}))throw new Error('Sharing this file is not supported. Use Save WAV instead.');await navigator.share({files:[f],title:'RotorSound audio'});}catch(e){if(e.name!=='AbortError')status('renderError',e.message,true);}
});
$('helpBtn').addEventListener('click',()=>{const open=$('help').hidden;$('help').hidden=!open;$('helpBtn').setAttribute('aria-expanded',String(open));});
function updateNetwork(){$('onlineState').textContent=navigator.onLine?'Local':'Offline';}
window.addEventListener('online',updateNetwork);window.addEventListener('offline',updateNetwork);
updateNetwork();showCamera();profileOptions();syncSettings();refreshFeedback();showWashStatus();draw();estimate();
if('serviceWorker'in navigator&&(location.protocol==='https:'||location.hostname==='localhost'||location.hostname==='127.0.0.1')){
 navigator.serviceWorker.register('./sw.js').then(()=>navigator.serviceWorker.ready).then(()=>{$('offlineStatus').textContent='App cached for offline use';}).catch(()=>{$('offlineStatus').textContent='Offline cache unavailable';});
}else $('offlineStatus').textContent='Host on HTTPS to enable offline use';
