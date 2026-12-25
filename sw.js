/* البقاء للأقوى — Survival of the Strongest — Service Worker
   يخزّن هيكل التطبيق فقط (الواجهة والأيقونات) للعمل دون اتصال.
   لا يخزّن أبدًا ردود /api/ (حسابات، مدن، رسائل، جلسات) ولا أي بيانات حساسة.
   عند نشر نسخة جديدة ارفع رقم الإصدار هنا فتُحذف الذاكرة القديمة تلقائيًا. */
const VERSION = '3.6.102';
const CACHE = 'sots-shell-' + VERSION + '-ui5';
const CORE = [
  '/',
  '/index.html',
  '/offline.html',
  '/vendor/three.min.js',
  '/city3d.js',
  '/world-terrain.js',
  '/external-world.js',
  '/city-world.js',
  '/city-scene.js',
  '/vendor/city-addons.min.js',
  '/manifest.webmanifest',
  '/icons/icon-192-v3662.png',
  '/icons/icon-512-v3662.png',
  '/icons/icon-maskable-192-v3662.png',
  '/icons/icon-maskable-512-v3662.png',
  '/icons/apple-touch-icon-v3662.png',
  '/icons/favicon-32-v3662.png'
];
/* أصول اختيارية: غيابها (كالخطوط عند رفع نصي فقط) لا يجب أن يُفشل تثبيت SW */
const OPTIONAL = [
  '/fonts/noto-kufi-arabic-bold.woff2',
  '/fonts/noto-kufi-arabic-extrabold.woff2',
  '/fonts/noto-sans-arabic-regular.woff2',
  '/fonts/noto-sans-arabic-medium.woff2',
  '/fonts/noto-sans-arabic-bold.woff2',
  '/fonts/noto-sans-display-regular.woff2',
  '/fonts/noto-sans-display-bold.woff2',
  '/fonts/OFL-LICENSE.txt'
];
const SHELL = CORE.concat(OPTIONAL);
/* أصول المدينة (نماذج وخامات): مُعلّمة برقم إصدارها في الرابط ?v= فتُحفظ مرة
   واحدة عند أول استعمال، وتُحذف نسخها القديمة عند تغيّر الإصدار */
const CITY_CACHE = 'sots-city-4.0.0';

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      /* كل أصل على حدة: فشل أصل اختياري/مفقود لا يُفشل التثبيت كله */
      .then(cache => Promise.allSettled(SHELL.map(u => cache.add(u))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(k => (k.startsWith('sots-shell-') && k !== CACHE) ||
                         (k.startsWith('sots-city-') && k !== CITY_CACHE))
            .map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

/* تفعيل فوري لنسخة جديدة عند طلب الصفحة */
self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;               // لا نتدخل في POST/غيره
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // أصول خارجية: مباشرة
  if (url.pathname.startsWith('/api/')) return;    // بيانات الحسابات: شبكة فقط، بلا تخزين

  /* التنقّل بين الصفحات: الشبكة أولًا (أحدث نسخة)، وعند انقطاعها هيكل التطبيق ثم صفحة عدم الاتصال */
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req,{cache:'no-store'}).catch(async () => {
        const cache = await caches.open(CACHE);
        return (await cache.match('/index.html')) ||
               (await cache.match('/offline.html')) ||
               Response.error();
      })
    );
    return;
  }

  if (url.pathname.startsWith('/city/') || url.pathname === '/vendor/basis_transcoder.wasm') {
    event.respondWith(
      caches.open(CITY_CACHE).then(async cache => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res && res.ok) cache.put(req, res.clone()).catch(() => {});
        return res;
      })
    );
    return;
  }

  /* ملفات JS: الشبكة أولًا دائمًا حتى لا يعمل كود قديم من الذاكرة أبدًا */
  if (/\.js$/.test(url.pathname)) {
    event.respondWith(
      fetch(req,{cache:'no-store'}).then(async res => {
        if (res && res.ok) { const c = await caches.open(CACHE); c.put(req, res.clone()); }
        return res;
      }).catch(async () => (await caches.match(req)) || Response.error())
    );
    return;
  }
  /* 3.6.62: الأيقونات والـmanifest شبكة أولًا دائمًا حتى لا تعود صورة تطبيق قديمة
     من الذاكرة عند حذف التطبيق وإعادة تثبيته؛ الذاكرة احتياط عند انقطاع الشبكة فقط */
  if (url.pathname.startsWith('/icons/') || url.pathname === '/manifest.webmanifest') {
    event.respondWith(
      fetch(req,{cache:'no-store'}).then(async res => {
        if (res && res.ok) { const c = await caches.open(CACHE); c.put(req, res.clone()); }
        return res;
      }).catch(async () => (await caches.match(req)) || Response.error())
    );
    return;
  }
  /* بقية الأصول الثابتة: ذاكرة أولًا مع تحديث في الخلفية */
  const isShellAsset = SHELL.includes(url.pathname) ||
    /\.(?:png|ico|svg|webmanifest|css|woff2|txt)$/.test(url.pathname);
  if (!isShellAsset) return;
  event.respondWith(
    caches.open(CACHE).then(async cache => {
      const cached = await cache.match(req);
      const network = fetch(req).then(res => {
        if (res && res.ok) cache.put(req, res.clone());
        return res;
      }).catch(() => cached);
      return cached || network;
    })
  );
});
