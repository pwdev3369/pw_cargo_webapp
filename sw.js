// แอปต้องใช้เน็ตอยู่แล้ว จึงไม่แคชหน้าเว็บ (ได้เวอร์ชันล่าสุดเสมอ ไม่บันทึกข้อมูลลงเครื่องโดยไม่รู้ตัว)
// ตอนเน็ตหลุดแค่แสดงหน้า offline.html
const CACHE = 'pw-offline-v1';
self.addEventListener('install', (e)=>{
  e.waitUntil(caches.open(CACHE).then(c=>c.add(new Request('./offline.html', { cache:'reload' }))).then(()=>self.skipWaiting()));
});
self.addEventListener('activate', (e)=>{
  e.waitUntil(caches.keys()
    .then(keys=>Promise.all(keys.filter(k=>k.startsWith('pw-') && k !== CACHE).map(k=>caches.delete(k))))
    .then(()=>self.clients.claim()));
});
self.addEventListener('fetch', (e)=>{
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request).catch(()=>caches.match('./offline.html')));
});
