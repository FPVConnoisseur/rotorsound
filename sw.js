const CACHE='rotorsound-v0.6.1';
const APP=['./','./index.html','./style.css?v=0.6.1','./engine.js?v=0.6.1','./app.js?v=0.6.1','./worker.js?v=0.6.1','./camera.js?v=0.6.1','./camera-worker.js?v=0.6.1','./flow.js?v=0.6.1','./flow-worker.js?v=0.6.1','./manifest.webmanifest','./icons/icon-192.png','./icons/icon-512.png'];
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(APP)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('rotorsound-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{
 const u=new URL(event.request.url);
 if(event.request.method!=='GET'||u.origin!==self.location.origin||!u.pathname.startsWith(new URL('./',self.location.href).pathname))return;
 if(event.request.mode==='navigate'){event.respondWith(fetch(event.request).catch(()=>caches.match('./index.html')));return;}
 event.respondWith(caches.match(event.request).then(hit=>hit||fetch(event.request)));
});
