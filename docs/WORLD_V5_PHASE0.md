# العالم الخارجي — المرحلة 0: التدقيق وحدود الحماية

المرجع: الفرع `arena/f4fca11b-cloud` عند `6eb4af5`.
نسخة احتياطية قابلة للاسترجاع خارج المستودع: `pre-world-6eb4af5.zip` (تحتوي المشروع كاملًا عند هذه الحالة).

## الإصدار
- Three.js المدمج: `three.min.js` = r160 (UMD). تحذير الملف يذكر أن r160 هي آخر إصدار يحتوي هذه الصيغة.
- لا تعديل على Three.js ولا على المكتبات المدمجة في هذه المرحلة.

## العالم الخارجي الحالي (الكرة الأرضية)
- `city3d.js`: `buildGlobe` و`mountMap` و`mapEffect` و`mapView` و`addGraticule` و`earthTextures`
  والقارات (`CONTINENTS`) والجبال والأنهار والجزر، وتحويل المدن `cityLatLon` و`latLonToVec3`.
- `index.html`: عرض الكرة (`#worldMap.globe`)، نصوص `globeHint` و`globeBadge`، `setMapMode`، واستدعاء `City3D.mountMap`.
- `server.js`: `GET /api/map` وإحداثيات `map_x/map_y` (53 موضعًا) و`WORLD_W/WORLD_H = 10000`.
- `db.js`: جداول المدن (`cities`) والقواعد العسكرية والمعارك (لا يوجد جدول دول أو عواصم حاليًا).

## المدينة الداخلية — محمية
الملفات التالية لا تُعدَّل في المراحل القادمة:
- `city-world.js`, `city-scene.js`, `city-worker.js`, `city-addons.min.js`, `basis_transcoder.*`, `meshopt_decoder.js`
- مجلد `city/` كاملًا، و`tools/city/`، و`docs/CITY_V4.md`، و`docs/city-v4/`
- دوال المدينة داخل `city3d.js`: `mountCity`، `mountWorld`، `dropCity`، وكل ما يخص `cityView`.
- `db.js`, `ui-icons.js`, `load.mjs`, `three.min.js`

## نقاط مشتركة تحتاج حذرًا (ليست محمية بالكامل)
- `window.City3D.focusSelf` و`window.City3D.setQuality` تتعاملان مع **الكرة** (`mapView`) وليس مع المدينة. أي تغيير يجب أن يبقي اسميهما وتوقيعهما؛ وإن غيّرنا الكرة نحدّث كل المستدعين ونختبرهم.
- `index.html`: خانات مشتركة بين الكرة والمدينة مثل `cityCard` و`worldMap`.
- `server.js`: مسارات الكرة و`/api/map` مرتبطة بقواعد اللعب (القتال والنقل) — لا تُغيَّر منطقيًا.

## بصمات الملفات المحمية (SHA-256، أول 16 حرفًا) عند `6eb4af5`
```
a28322b99c7e84c7  city-world.js
25bc4620bf0b5e65  city-scene.js
739c065014a6e247  city-worker.js
00412bc502262cb8  city-addons.min.js
77274e7ea2d121bb  db.js
c245cce4905b366e  ui-icons.js
c40797db344874c6  load.mjs
170c6789f43217c9  three.min.js
```
الملفات المختلطة (`city3d.js`، `index.html`، `server.js`) تُقارن بالجزء الخاص بالمدينة فقط عند الاختبار النهائي.

## الخطوات التالية
1. المرحلة 1: فصل كود الكرة في `city3d.js` في وحدة منفصلة (`world-globe.js`) دون تغيير السلوك، ثم التحقق بالاختبارات الحالية (`smoke.mjs`, `e2e.mjs`).
2. المرحلة 2: سطح أرض متصل بتضاريس وغابات وأنهار على نفس الإحداثيات.
3. المراحل اللاحقة: الدول والعواصم وجدول قاعدة البيانات والـAOI، بعد اعتماد تصميمها.
