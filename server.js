'use strict';
/* البقاء للأقوى (Survival of the Strongest) — لعبة حرب مدن، خادم جماعي server-authoritative. Node >= 22.5 (node:sqlite), بلا تبعيات خارجية. */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
/* العالم الخارجي: نفس حقل التضاريس الذي يرسمه المتصفح (world-terrain.js) —
   الخادم يستخدمه لفرض قاعدة «لا سكن فوق الجبل ولا في المحيط» */
const WorldTerrain = (() => { try { return require('./world-terrain.js'); } catch (e) { return null; } })();
function settleRejection(x, y){
  if (!WorldTerrain) return null;
  const w = WorldTerrain.gameToWorld(x, y);
  const env = WorldTerrain.sample(w.x, w.z);
  if (env.y < 16) return 'water'; /* waterline: heights x20 (0.8 at the old scale) — nobody settles in the sea/lakes (user) */
  if (env.mountain >= 0.30) return 'mountain';
  return null;
}
function isSettleableCell(x, y){ return !settleRejection(x, y); }
function settleCityError(kind){
  return kind === 'mountain'
    ? new HttpError(400, 'لا يمكن السكن فوق الجبل — اختر مكانًا أقل ارتفاعًا', 'relocate_unsettleable')
    : new HttpError(400, 'لا يمكن إنشاء مدينة أو قاعدة في المحيط — اختر يابسة', 'relocate_unsettleable');
}

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'city-war.db');
const SESSION_DAYS = Number(process.env.SESSION_DAYS || 30);
const REMEMBER_DAYS = Number(process.env.REMEMBER_DAYS || 180); /* حفظ الدخول: جلسة طويلة آمنة دون حفظ كلمة المرور */
const ATTACK_COOLDOWN_MS = Number(process.env.ATTACK_COOLDOWN_MS ?? 0); /* هجمات متتالية على مدن متعددة دون قفل؛ حد المعدل العام يمنع الإغراق */
/* زمن وصول الهجمات بطلب وليد: الصواريخ أقصى حد 5 دقائق من أقصى مدينة لأقصى مدينة،
   والطيران أقصى حد 10 دقائق، والأقرب أسرع بسلاسة. TRAVEL_TIME_SCALE للاختبارات فقط. */
const WORLD_W = 10000, WORLD_H = 10000; /* عالم مترامي الأطراف شرقًا وغربًا وشمالًا وجنوبًا بخطوات ضخمة */
const TRAVEL_TIME_SCALE = Math.min(1, Math.max(0.0001, Number(process.env.TRAVEL_TIME_SCALE || 1)));
function travelMs(mode, distanceKm, speedFactor=1){
  const capMin = 5; /* كل شيء 5 دقائق كحد أقصى بطلب وليد */
  const frac = Math.max(0, Math.min(1, distanceKm/20000)); /* أقصى مسافة على الكرة ~20,000 كم */
  const minutes = Math.min(capMin, capMin*(0.15+0.85*frac) / Math.max(.45,Math.min(1.8,speedFactor)));
  return Math.round(Math.max(20e3, minutes*60e3)*TRAVEL_TIME_SCALE);
}
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const AUTH_DEBUG = process.env.AUTH_DEBUG === '1'; /* تشخيص طلبات الدخول عند الحاجة: عناوين وحالات فقط، دون أسرار */
const MAX_SSE_TOTAL = Number(process.env.MAX_SSE_TOTAL || 20000);
const MAX_SSE_PER_USER = Number(process.env.MAX_SSE_PER_USER || 3);
const BODY_LIMIT = Number(process.env.BODY_LIMIT_BYTES || 131072); /* 3.6.66: بطاقات الموارد 45 خيارًا رفعت حجم إعدادات باقات المالك فوق 32KB */
if (Number(process.env.CLUSTER_WORKERS || 1) > 1) {
  // SQLite بكاتب واحد + SSE/rate-limit في الذاكرة: تشغيل عدة عمليات على نفس القاعدة غير آمن.
  // التوسع الأفقي يبدأ بعد PostgreSQL + Redis (docs/SCALING.md) — لا نفعّل cluster هنا بصمت.
  console.warn('[scale] CLUSTER_WORKERS>1 غير مفعّل مع SQLite؛ يعمل الخادم بعملية واحدة. انظر docs/SCALING.md');
}
const { openDatabase } = require('./db');
const EMBEDDED_ICONS = require('./icons');
const EMBEDDED_UNIT_ART = require('./units-art'); /* 3.6.74: صور عتاد واقعية بالذكاء الاصطناعي */
const db = openDatabase(DB_PATH);

/* ---------- ثوابت اللعبة ---------- */
const BUILDINGS = {
 palace:{ar:'قصر الحكم',en:'Ruling Palace',icon:'🏰',cost:10000,income:120,pop:0,hp:500,zone:'civic'},
 oil:{ar:'آبار النفط',en:'Oil Wells',icon:'🛢️',cost:10000,income:900,pop:0,hp:260,zone:'energy'},
 power:{ar:'محطة الكهرباء',en:'Power Plant',icon:'⚡',cost:9000,income:350,pop:0,hp:240,zone:'energy'},
 residential:{ar:'الأحياء السكنية',en:'Residential Districts',icon:'🏘️',cost:6000,income:180,pop:900,hp:200,zone:'residential'},
 market:{ar:'السوق التجاري',en:'Commercial Market',icon:'🏪',cost:7000,income:650,pop:80,hp:180,zone:'civic'},
 tank_factory:{ar:'مصنع الدبابات',en:'Tank Factory',icon:'🏭',cost:11000,income:250,pop:0,hp:300,zone:'military'},
 barracks:{ar:'الثكنات',en:'Barracks',icon:'🪖',cost:6000,income:0,pop:0,hp:220,zone:'military'},
 missile_silo:{ar:'صوامع ومنصات الصواريخ',en:'Missile Silos & Launchers',icon:'🚀',cost:14000,income:0,pop:0,hp:280,zone:'military'},
 air_defense:{ar:'الدفاع الجوي',en:'Air Defense',icon:'🛡️',cost:10000,income:0,pop:0,hp:240,zone:'military'},
 military_airport:{ar:'المطار الحربي',en:'Military Airport',icon:'✈️',cost:15000,income:150,pop:0,hp:300,zone:'military'},
 civil_airport:{ar:'المطار المدني',en:'Civil Airport',icon:'🛫',cost:13000,income:800,pop:250,hp:260,zone:'civic'},
 hospital:{ar:'المستشفى',en:'Hospital',icon:'🏥',cost:8000,income:120,pop:150,hp:220,zone:'service'},
 farms:{ar:'المزارع',en:'Farms',icon:'🌾',cost:5000,income:300,pop:120,hp:150,zone:'industry'},
 water:{ar:'محطة المياه',en:'Water Plant',icon:'💧',cost:6000,income:200,pop:200,hp:190,zone:'service'},
 missile_storage:{ar:'مخازن الصواريخ',en:'Missile Storage',icon:'📦',cost:7000,income:0,pop:0,hp:230,zone:'military'},
 equipment_storage:{ar:'مخازن العتاد والذخيرة',en:'Equipment & Ammo Storage',icon:'🧰',cost:7000,income:0,pop:0,hp:230,zone:'military'},
 radar_north:{ar:'رادار الشمال',en:'North Radar',icon:'📡',cost:9000,income:0,pop:0,hp:220,zone:'military',sector:'north'},
 radar_south:{ar:'رادار الجنوب',en:'South Radar',icon:'📡',cost:9000,income:0,pop:0,hp:220,zone:'military',sector:'south'},
 radar_east:{ar:'رادار الشرق',en:'East Radar',icon:'📡',cost:9000,income:0,pop:0,hp:220,zone:'military',sector:'east'},
 radar_west:{ar:'رادار الغرب',en:'West Radar',icon:'📡',cost:9000,income:0,pop:0,hp:220,zone:'military',sector:'west'},
 iron_mine:{ar:'منجم ومصنع الحديد',en:'Iron Mine & Steel Plant',icon:'⛏️',cost:10000,income:350,pop:80,hp:300,zone:'industry'},
 oil_refinery:{ar:'مصفاة النفط',en:'Oil Refinery',icon:'🏭',cost:14000,income:700,pop:80,hp:320,zone:'industry'},
 gas_plant:{ar:'مصنع الغاز',en:'Gas Plant',icon:'🔥',cost:11000,income:550,pop:60,hp:280,zone:'industry'},
 plastic_factory:{ar:'مصنع البلاستيك',en:'Plastics Factory',icon:'🧪',cost:9000,income:450,pop:70,hp:260,zone:'industry'},
 food_factory:{ar:'مصانع الغذاء',en:'Food Factories',icon:'🍞',cost:8000,income:500,pop:100,hp:240,zone:'industry'},
 naval_base:{ar:'الميناء والقاعدة البحرية',en:'Port & Naval Base',icon:'⚓',cost:16000,income:300,pop:100,hp:320,zone:'military'},
};
/* أراضٍ فارغة حول المدينة: يضغطها اللاعب ويبني عليها مصنعًا/منشأة.
   حد أقصى 4 نسخ من كل نوع إنتاجي/خدمي (القصر واحد دائمًا)، ولكل نسخة
   مستواها حتى 30 بسقف القصر. النسخ الإضافية ترفع الإنتاج وخطوط التصنيع. */
const MAX_COPIES=4;
const COPYABLE_TYPES=new Set(['oil','power','residential','market','tank_factory','barracks',
 'missile_silo','air_defense','military_airport','civil_airport','hospital','farms','water',
 'missile_storage','equipment_storage','radar_north','radar_south','radar_east','radar_west',
 'iron_mine','oil_refinery','gas_plant','plastic_factory','food_factory','naval_base']);
const LAND_PLOTS=[];
for(const x of [-102,-90,-78,78,90,102])for(const z of [-45,-30,-15,0,15,30])
  LAND_PLOTS.push({id:LAND_PLOTS.length+1,x,z});
function copyBuildCost(type,slot){return Math.round(BUILDINGS[type].cost*0.5*(1+0.6*Math.max(0,slot-2))/10)*10;}
const UNITS = {
 infantry:{ar:'مشاة',en:'Infantry',icon:'🪖',cost:40,power:1,speed:3,equip:1,branch:'ground',role:'ground',roleAr:'قتال بري',roleEn:'Ground combat',descAr:'جنود يحمون المدينة ويزحفون مع الدبابات.',descEn:'Soldiers who defend the city and advance with tanks.',visual:'infantry'},
 /* دبابات بأنواع مستوحاة من الحقيقية — المفتاح القديم tank هو النوع الأساسي (ترحيل تلقائي). */
 tank:{ar:'T-72 دبابة رئيسية',en:'T-72 Main Battle Tank',icon:'🛡️',cost:830,power:18,speed:4,equip:6,need:'tank_factory',needLevel:1,branch:'ground',role:'mbt',roleAr:'دبابة رئيسية',roleEn:'Main battle tank',descAr:'دبابة رئيسية متوازنة للزحف البري.',descEn:'Balanced main battle tank for ground invasions.',visual:'tank'},
 light_tank:{ar:'AMX-13 دبابة خفيفة',en:'AMX-13 Light Tank',icon:'🚙',cost:600,power:13,speed:7,equip:4,need:'tank_factory',needLevel:1,branch:'ground',role:'light_tank',roleAr:'دبابة خفيفة سريعة',roleEn:'Fast light tank',descAr:'خفيفة وسريعة للاستطلاع والمناورة.',descEn:'Light and fast for recon and maneuver.',visual:'light_tank'},
 leopard:{ar:'ليوبارد 2',en:'Leopard 2',icon:'🐆',cost:1730,power:34,speed:6,equip:9,need:'tank_factory',needLevel:2,branch:'ground',role:'mbt',roleAr:'دبابة رئيسية متقدمة',roleEn:'Advanced MBT',descAr:'دبابة رئيسية دقيقة وسريعة بمدفع قوي.',descEn:'Precise, fast MBT with a powerful gun.',visual:'leopard'},
 abrams:{ar:'M1 أبرامز',en:'M1 Abrams',icon:'🦏',cost:2270,power:44,speed:5,equip:11,need:'tank_factory',needLevel:3,branch:'ground',role:'heavy_tank',roleAr:'دبابة ثقيلة',roleEn:'Heavy tank',descAr:'درع ثقيل وقوة نار هائلة في مقدمة الزحف.',descEn:'Heavy armor and huge firepower at the front.',visual:'abrams'},
 merkava:{ar:'ميركافا Mk.4',en:'Merkava Mk.4',icon:'🏰',cost:2730,power:54,speed:5,equip:13,need:'tank_factory',needLevel:4,branch:'ground',role:'heavy_tank',roleAr:'دبابة ثقيلة محصنة',roleEn:'Fortified heavy tank',descAr:'أثقل دبابات اللعبة وأقواها تحصينًا ونارًا.',descEn:'The heaviest, best-protected tank in the game.',visual:'merkava'},
 armor:{ar:'مدرعات',en:'Armored Vehicles',icon:'🚙',cost:500,power:10,speed:5,equip:4,need:'barracks',branch:'ground',role:'ground',roleAr:'دعم بري سريع',roleEn:'Fast ground support',descAr:'مدرعات سريعة تدعم المشاة والدبابات.',descEn:'Fast armor supporting infantry and tanks.',visual:'armor'},
 /* طائرات مستوحاة من طائرات حقيقية عالمية — إحصاءات لعب مبسطة ومتوازنة فقط.
    المفاتيح القديمة fighter/helicopter/spy_plane/drone هي الأنواع الأساسية (ترحيل تلقائي للجيوش الحالية). */
 fighter:{ar:'F-16 فايتنغ فالكون',en:'F-16 Fighting Falcon',icon:'🛩️',cost:2330,power:45,speed:8,equip:10,need:'military_airport',needLevel:1,branch:'air',role:'strike',roleAr:'مقاتلة خفيفة',roleEn:'Light fighter',descAr:'مقاتلة خفيفة سريعة ومتوازنة للهجوم الجوي.',descEn:'Fast, balanced light fighter for air strikes.',visual:'fighter'},
 rafale:{ar:'رافال',en:'Rafale',icon:'✈️',cost:3670,power:68,speed:8,equip:12,need:'military_airport',needLevel:2,branch:'air',role:'multirole',roleAr:'متعددة مهام',roleEn:'Multirole',descAr:'طائرة متعددة مهام قوية في الهجوم والدفاع.',descEn:'Strong multirole jet for attack and defense.',visual:'rafale'},
 typhoon:{ar:'يوروفايتر تايفون',en:'Eurofighter Typhoon',icon:'🛫',cost:4000,power:72,speed:10,equip:12,need:'military_airport',needLevel:3,branch:'air',role:'interceptor',roleAr:'اعتراضية سريعة',roleEn:'Fast interceptor',descAr:'اعتراضية فائقة السرعة تصل أولًا وتضرب بقوة.',descEn:'Very fast interceptor that arrives first and hits hard.',visual:'typhoon'},
 f35:{ar:'F-35 لايتنينغ II',en:'F-35 Lightning II',icon:'🦅',cost:6000,power:105,speed:9,equip:14,need:'military_airport',needLevel:4,branch:'air',role:'stealth',roleAr:'شبحية',roleEn:'Stealth',descAr:'مقاتلة شبحية يصعب اعتراضها وتضرب بدقة.',descEn:'Stealth fighter that is hard to intercept and strikes precisely.',visual:'stealth',stealth:1},
 b52:{ar:'B-52 ستراتوفورتريس',en:'B-52 Stratofortress',icon:'🛬',cost:7330,power:140,speed:6,equip:20,need:'military_airport',needLevel:5,branch:'air',role:'bomber',roleAr:'قاذفة ثقيلة',roleEn:'Heavy bomber',descAr:'قاذفة عملاقة تحمل دمارًا هائلًا لكنها أبطأ.',descEn:'Giant bomber with huge destructive power, but slower.',visual:'bomber'},
 helicopter:{ar:'AH-64 أباتشي',en:'AH-64 Apache',icon:'🚁',cost:1330,power:26,speed:5,equip:8,need:'military_airport',needLevel:1,branch:'air',role:'helicopter',roleAr:'مروحية هجومية',roleEn:'Attack helicopter',descAr:'مروحية هجومية ممتازة ضد القوات البرية.',descEn:'Attack helicopter, excellent against ground forces.',visual:'helicopter'},
 spy_plane:{ar:'RQ-4 غلوبال هوك',en:'RQ-4 Global Hawk',icon:'🛰️',cost:1170,power:12,speed:7,equip:6,need:'military_airport',needLevel:1,branch:'air',role:'recon',roleAr:'تجسس واستطلاع',roleEn:'Spy & recon',descAr:'طائرة تجسس تكشف تفاصيل مدينة الخصم بدقة.',descEn:'Spy plane that reveals enemy city details accurately.',visual:'spy'},
 drone:{ar:'MQ-9 ريبر',en:'MQ-9 Reaper',icon:'🛸',cost:930,power:20,speed:6,equip:4,need:'military_airport',needLevel:1,branch:'air',role:'drone',roleAr:'مسيّرة هجومية واستطلاعية',roleEn:'Attack & recon drone',descAr:'مسيّرة للاستطلاع والضربات الخفيفة.',descEn:'Drone for recon and light strikes.',visual:'drone'},
 /* صواريخ مستوحاة من صواريخ حقيقية — المفتاح القديم missile هو النوع الأساسي قصير المدى. */
 missile:{ar:'ATACMS قصير المدى',en:'ATACMS Short-Range',icon:'🚀',cost:1000,power:60,speed:8,accuracy:80,intercept:20,rangeKm:80,equip:0,need:'missile_silo',needLevel:1,branch:'missile',role:'short',roleAr:'قصير المدى',roleEn:'Short-range',descAr:'صاروخ سريع ورخيص للمدن القريبة.',descEn:'Fast, affordable missile for nearby cities.',visual:'missile'},
 tomahawk:{ar:'توماهوك جوال',en:'Tomahawk Cruise',icon:'🎯',cost:2170,power:95,speed:6,accuracy:92,intercept:30,rangeKm:180,equip:0,need:'missile_silo',needLevel:2,branch:'missile',role:'cruise',roleAr:'جوال دقيق',roleEn:'Precision cruise',descAr:'صاروخ جوال دقيق جدًا يطير منخفضًا.',descEn:'Very precise cruise missile that flies low.',visual:'cruise'},
 iskander:{ar:'إسكندر-M',en:'Iskander-M',icon:'☄️',cost:3000,power:130,speed:9,accuracy:85,intercept:12,rangeKm:160,equip:0,need:'missile_silo',needLevel:3,branch:'missile',role:'ballistic',roleAr:'باليستي متوسط',roleEn:'Medium ballistic',descAr:'باليستي سريع يصعب اعتراضه.',descEn:'Fast ballistic missile that is hard to intercept.',visual:'ballistic'},
 minuteman:{ar:'مينيتمان III بعيد المدى',en:'Minuteman III ICBM',icon:'🌋',cost:6670,power:240,speed:10,accuracy:88,intercept:8,rangeKm:400,equip:0,need:'missile_silo',needLevel:5,branch:'missile',role:'icbm',roleAr:'بعيد المدى مدمر',roleEn:'Long-range destroyer',descAr:'أقوى صاروخ في اللعبة: دمار هائل لأي مدينة.',descEn:'The strongest missile in the game: huge destruction anywhere.',visual:'icbm'},
 patriot:{ar:'باتريوت PAC-3 دفاعي',en:'Patriot PAC-3 Defense',icon:'🛡️',cost:1670,power:55,speed:10,accuracy:90,intercept:0,rangeKm:60,equip:0,need:'air_defense',needLevel:1,branch:'missile',role:'defensive',roleAr:'مضاد للطائرات والصواريخ',roleEn:'Anti-air & anti-missile',descAr:'صاروخ دفاعي يُستهلك تلقائيًا لاعتراض هجوم قادم.',descEn:'Defensive missile auto-fired to intercept an incoming attack.',visual:'patriot',defensive:1},
 /* وحدات بحرية مستوحاة من الحقيقية — إحصاءات لعب مبسطة. تحتاج ميناءً وقاعدة بحرية. */
 patrol_boat:{ar:'زورق دورية ساحلي',en:'Coastal Patrol Boat',icon:'🛥️',cost:1500,power:35,speed:7,equip:8,need:'naval_base',needLevel:1,branch:'naval',role:'patrol',roleAr:'دورية ساحلية',roleEn:'Coastal patrol',descAr:'زورق سريع يحرس الساحل والبحيرات.',descEn:'Fast boat guarding coasts and lakes.',visual:'patrol'},
 destroyer:{ar:'مدمرة أرلي بيرك',en:'Arleigh Burke Destroyer',icon:'🚢',cost:6000,power:110,speed:6,equip:20,need:'naval_base',needLevel:1,branch:'naval',role:'destroyer',roleAr:'مدمرة صواريخ',roleEn:'Missile destroyer',descAr:'مدمرة قوية تضرب من البحر بصواريخها.',descEn:'Powerful destroyer striking from the sea.',visual:'destroyer'},
 submarine:{ar:'غواصة فيرجينيا',en:'Virginia-class Submarine',icon:'🐋',cost:7330,power:130,speed:5,equip:18,need:'naval_base',needLevel:2,branch:'naval',role:'submarine',roleAr:'غواصة هجومية شبحية',roleEn:'Stealth attack submarine',descAr:'غواصة خفية تعبر تحت الماء وتضرب فجأة.',descEn:'Stealth submarine crossing underwater to strike suddenly.',visual:'submarine'},
 carrier:{ar:'حاملة طائرات جيرالد فورد',en:'Gerald R. Ford Carrier',icon:'🛳️',cost:15000,power:260,speed:4,equip:45,need:'naval_base',needLevel:4,branch:'naval',role:'carrier',roleAr:'حاملة طائرات',roleEn:'Aircraft carrier',descAr:'مدينة عائمة تحمل الطائرات وقوة بحرية هائلة.',descEn:'Floating city carrying aircraft and immense naval power.',visual:'carrier'},
};
const AIRCRAFT_UNITS = Object.keys(UNITS).filter(u=>UNITS[u].branch==='air');
const STRIKE_AIR_UNITS = AIRCRAFT_UNITS.filter(u=>u!=='spy_plane');
const NAVAL_UNITS = ['patrol_boat','destroyer','submarine','carrier'];
const MISSILE_UNITS = Object.keys(UNITS).filter(u=>UNITS[u].branch==='missile');
const OFFENSIVE_MISSILES = MISSILE_UNITS.filter(u=>!UNITS[u].defensive);
const RADAR_TYPES = ['radar_north','radar_south','radar_east','radar_west'];
const GROUND_UNITS = Object.keys(UNITS).filter(u=>UNITS[u].branch==='ground');
const TANK_UNITS = ['tank','light_tank','leopard','abrams','merkava'];
/* مستوى السلاح مرتبط بمستوى منشأته: طائرات بالمطار الحربي، صواريخ بالصوامع
   (باتريوت بالدفاع الجوي)، دبابات بمصنع الدبابات، سفن بالميناء، مشاة/مدرعات بالثكنات.
   كل مستوى فوق الأول: +2٪ قوة (حتى +58٪ عند 30)، وسرعة ودقة إضافيتان بسقف واضح. */
function weaponFacility(unit){ return UNITS[unit]?.need || 'barracks'; }
function weaponStats(b, unit){
  const u = UNITS[unit], facility = weaponFacility(unit);
  const level = Math.max(0, Math.min(MAX_LEVEL, b?.[facility]?.highestLevel ?? b?.[facility]?.level ?? 0));
  const bonusPct = Math.min(58, Math.max(0, level-1) * 2);
  const speedBonusPct = Math.min(30, Math.max(0, level-1));
  const accuracyBonus = Math.min(10, Math.floor(Math.max(0, level-1)/3));
  return { facility, level, bonusPct, speedBonusPct, accuracyBonus,
    power: Math.round(u.power * (1+bonusPct/100) * 10)/10,
    speed: Math.round((u.speed||0) * (1+speedBonusPct/100) * 10)/10,
    accuracy: u.accuracy ? Math.min(99, u.accuracy + accuracyBonus) : null };
}
function armyPower(b, army, units){
  return units.reduce((s,un)=>s+(army[un]||0)*weaponStats(b,un).power,0);
}
/* اقتصاد موارد بسيط وواضح: حديد/نفط/غاز/بلاستيك/غذاء.
   النفط الخام مخزون للتصنيع والتشغيل، والوقود وقود مكرر من النفط للعمليات.
   الإنتاج بالساعة يزيد مع مستوى المنشأة، والسعة تزيد مع المخازن والقصر. */
const RESOURCES = {
 iron:{ar:'الحديد',en:'Iron',icon:'⛏️',col:'res_iron',facilities:[['iron_mine',14]],base:6,price:80},
 oil:{ar:'النفط',en:'Oil',icon:'🛢️',col:'res_oil',facilities:[['oil',16],['oil_refinery',22]],base:4,price:100},
 gas:{ar:'الغاز',en:'Gas',icon:'🔥',col:'res_gas',facilities:[['gas_plant',14]],base:4,price:90},
 plastic:{ar:'البلاستيك',en:'Plastic',icon:'🧪',col:'res_plastic',facilities:[['plastic_factory',11]],base:3,price:70},
 food:{ar:'الغذاء',en:'Food',icon:'🍞',col:'res_food',facilities:[['farms',18],['food_factory',24]],base:8,price:60},
};
const RESOURCE_KEYS=Object.keys(RESOURCES);
function facilityEff(b,type){
  const x=b?.[type]; if(!x?.level)return 0;
  return x.maxHp?Math.max(0,Math.min(1,x.hp/x.maxHp)):1;
}
function resourceProduction(b, resBoosts=null){
  const out={};
  for(const [key,meta] of Object.entries(RESOURCES)){
    let perHour=meta.base;
    for(const [facility,rate] of meta.facilities)
      perHour += (b?.[facility]?.productionLevel ?? ((b?.[facility]?.level||0)*facilityEff(b,facility)))*rate;
    /* 3.6.66 بطلب وليد: زيادة إنتاج كل مورد على حدة 25٪/50٪/100٪ بعدّاد مدته */
    const pct=resBoosts?.[key]||0;
    if(pct)perHour*=1+pct/100;
    out[key]=Math.round(perHour*10)/10;
  }
  return out;
}
function activeResourceBoosts(cityId){
  const out={}; for(const k of RESOURCE_KEYS)out[k]=0;
  try{ for(const r of db.prepare("SELECT * FROM city_boosts WHERE city_id=? AND kind LIKE 'res_%' AND expires_at>?").all(cityId,now()))
    out[r.kind.slice(4)]=r.percent; }catch{}
  return out;
}
/* نسبة فعّالة مرجحة بمدة التداخل حتى لا تضيع الزيادة إن انتهت أثناء غياب اللاعب */
function effectiveResourceBoosts(city, elapsedMs){
  const out={}; for(const k of RESOURCE_KEYS)out[k]=0;
  if(!elapsedMs)return out;
  const from=now()-elapsedMs;
  try{ for(const r of db.prepare("SELECT * FROM city_boosts WHERE city_id=? AND kind LIKE 'res_%' AND expires_at>?").all(city.id,from)){
    const overlap=Math.max(0,Math.min(now(),r.expires_at)-from);
    out[r.kind.slice(4)]=Math.round(r.percent*overlap/elapsedMs*10)/10;
  } }catch{}
  return out;
}
function resourceCapacity(b){
  return 1400 + (b?.missile_storage?.totalLevel ?? b?.missile_storage?.level ?? 0)*350
    + (b?.equipment_storage?.totalLevel ?? b?.equipment_storage?.level ?? 0)*500 + (b?.palace?.level||1)*120;
}
function resourceStock(city){
  const out={};
  for(const [key,meta] of Object.entries(RESOURCES))
    out[key]=Math.round((city?.[meta.col]??0)*10)/10;
  return out;
}
function foodConsumptionPerHour(city,army){
  const armyTotal=army?Object.values(army).reduce((s,n)=>s+(n||0),0):0;
  return Math.round(((city?.population||1200)/1000*2 + armyTotal/45)*10)/10;
}
function resourceWealth(b,city){
  const prod=resourceProduction(b),stock=resourceStock(city);
  const score=Math.round(RESOURCE_KEYS.reduce((s,k)=>s+prod[k]*2+Math.min(600,stock[k])/18,0));
  const oilGas=Math.round(prod.oil+prod.gas);
  const label=score>=520?['دولة غنية بالموارد','Resource-rich state']
    :score>=300?['موارد قوية','Strong resources']
    :score>=170?['موارد متوسطة','Moderate resources']
    :['فقيرة بالموارد — طوّر النفط والغاز والحديد','Resource-poor — upgrade oil, gas and iron'];
  return {score,oilGasPerHour:oilGas,labelAr:label[0],labelEn:label[1]};
}
function recipeFor(unit,count=1,mode='produce'){
  const u=UNITS[unit],p=u.power||1;let r={};
  if(unit==='infantry')r={food:2};
  else if(unit==='armor')r={iron:18,plastic:4,oil:3,food:1};
  else if(TANK_UNITS.includes(unit))r={iron:Math.round(p*1.05),plastic:Math.max(2,Math.round(p*.16)),oil:4,gas:2,food:1};
  else if(u.branch==='air')r={iron:Math.round(p*1.25),plastic:Math.max(4,Math.round(p*.32)),oil:unit==='b52'?22:12,gas:6,food:1};
  else if(u.branch==='missile')r={iron:Math.max(8,Math.round(p*.72)),plastic:Math.max(3,Math.round(p*.22)),oil:5,gas:Math.max(4,Math.round(p*.4))};
  else if(u.branch==='naval')r={iron:Math.round(p*2),plastic:Math.max(5,Math.round(p*.28)),oil:18,gas:8,food:3};
  else r={iron:10,plastic:3,oil:3,food:1};
  const factor=mode==='shop'?.5:1,out={};
  for(const [k,v] of Object.entries(r))out[k]=Math.max(1,Math.ceil(v*count*factor));
  return out;
}
function operationResources(kind){
  return {
    ground_recon:{food:3,oil:2},spy_recon:{oil:10,gas:3},drone_recon:{oil:7,gas:2},spy_drone_recon:{oil:8,gas:3},
    ground:{oil:8,gas:2,food:12},missile:{oil:5,gas:10,food:1},
    air:{oil:18,gas:4,food:4},naval:{oil:22,gas:3,food:8},
    combined:{oil:35,gas:14,food:20}
  }[kind]||{};
}
function checkResources(city,need){
  const stock=resourceStock(city);
  for(const [key,amount] of Object.entries(need||{})){
    if((stock[key]||0)<amount){
      const meta=RESOURCES[key];
      throw new HttpError(400,
        `لا يكفي ${meta.ar}: تحتاج ${amount} وعندك ${Math.floor(stock[key]||0)} — طوّر منشأة ${meta.ar} أو اشترِ موارد من المتجر`,
        'resource_insufficient',
        {resource:key,resourceAr:meta.ar,resourceEn:meta.en,need:amount,
         have:Math.floor(stock[key]||0),missing:Math.ceil(amount-(stock[key]||0))});
    }
  }
}
function deductResources(cityId,need){
  const sets=[],vals=[];
  for(const [key,amount] of Object.entries(need||{})){
    sets.push(`${RESOURCES[key].col}=MAX(0,${RESOURCES[key].col}-?)`);vals.push(amount);
  }
  if(sets.length)db.prepare(`UPDATE cities SET ${sets.join(',')} WHERE id=?`).run(...vals,cityId);
}
function addResources(cityId,add,cap){
  const city=db.prepare('SELECT * FROM cities WHERE id=?').get(cityId);
  const stock=resourceStock(city),sets=[],vals=[],added={};
  for(const [key,amount] of Object.entries(add||{})){
    const room=cap==null?amount:Math.max(0,cap-(stock[key]||0));
    const real=Math.max(0,Math.min(amount,room));added[key]=Math.round(real*10)/10;
    if(real>0){sets.push(`${RESOURCES[key].col}=${RESOURCES[key].col}+?`);vals.push(real);}
  }
  if(sets.length)db.prepare(`UPDATE cities SET ${sets.join(',')} WHERE id=?`).run(...vals,cityId);
  return added;
}
const PARTS = {
 main:{ar:'المبنى الرئيسي',en:'Main Building'}, dome:{ar:'القبة',en:'Dome'},
 tanks:{ar:'الخزانات',en:'Storage Tanks'}, floors:{ar:'الطوابق العليا',en:'Upper Floors'},
 base:{ar:'القاعدة',en:'Base'}, tower:{ar:'برج التحكم',en:'Control Tower'},
 runway:{ar:'المدرج',en:'Runway'}, gate:{ar:'البوابة',en:'Gate'},
};
const PART_BY_AR = Object.fromEntries(Object.entries(PARTS).map(([k,v])=>[v.ar,k]));
/* تطوير طويل الأمد: سقف 30، تكلفة ووقت تصاعديان. مستوى 30 هدف يقارب سنة لعب نشط.
   أمثلة وقت مستوى واحد: 5≈نصف ساعة، 10≈نصف يوم، 15≈يومان، 20≈أسبوع، 25≈شهر، 30≈3 أشهر.
   مع طابور يفتح تدريجيًا بمستوى القصر يصبح الوصول الشامل هدفًا سنويًا دون شراء. */
const MAX_LEVEL = 30;
const BUILD_TIME_SCALE = Number(process.env.BUILD_TIME_SCALE ?? 1);
/* أسعار واقعية صغيرة: بئر نفط 1→2 = 10,000 و2→3 = 15,000 ريال افتراضي،
   ثم تصاعد منطقي دون أرقام فلكية حتى مستوى 30. */
function buildCost(type, level){
  const factor=0.5+0.5*level+Math.pow(Math.max(0,level-5),1.35)*0.08;
  return Math.round(BUILDINGS[type].cost*factor/10)*10;
}
function buildTimeMs(targetLevel){
  if (targetLevel<=2) return 0; // بداية سريعة وممتعة
  const minutes = 12 * Math.pow(1.48, targetLevel-3);
  return Math.round(Math.min(100*86400e3, minutes*60e3) * BUILD_TIME_SCALE);
}
function buildSlots(b){ return Math.min(4, 1 + Math.floor((b.palace?.level||1)/8)); }
/* قاعدة سقف القصر: لا منشأة تتجاوز مستوى القصر أبدًا (القصر 15 = كل المباني ≤15).
   المدن القديمة التي تتجاوز منشآتها قصرها لا تُخفَض قسرًا؛ يُجمَّد تطويرها الإضافي
   حتى يلحق القصر بها، وبناء جارٍ بدأ قبل القاعدة يكمل كما هو. */
function palaceCap(b){ return Math.max(1, Math.min(MAX_LEVEL, b.palace?.level||1)); }
function instantPremium(type, targetLevel, remainingMs){
  const cfg = packConfig();
  const nominalMs = remainingMs==null ? buildTimeMs(targetLevel)/Math.max(BUILD_TIME_SCALE,0.0001) : remainingMs;
  const hours = nominalMs/3600e3;
  return Math.round(buildCost(type,targetLevel-1)*0.5
    + hours * cfg.instantRatePerHour * (1+targetLevel/10));
}
function instantUpgradeCost(type, currentLevel){
  const next = buildCost(type,currentLevel);
  const premium = instantPremium(type,currentLevel+1);
  return { nextCost:next, premium, total:next+premium };
}
function buildPrereq(type, targetLevel, b){
  const need=(t,l)=>({building:t,level:l,ar:BUILDINGS[t].ar,en:BUILDINGS[t].en,met:((b[t]?.highestLevel??b[t]?.level)||0)>=l});
  const list=[];
  if(type!=='palace') list.push(need('palace',targetLevel));
  if(['military_airport','missile_silo','air_defense'].includes(type) && targetLevel>5) list.push(need('power',5));
  if(type.startsWith('radar_') && targetLevel>10) list.push(need('air_defense',5));
  if(type==='palace' && targetLevel>10) list.push(need('power',5));
  if(type==='palace' && targetLevel>20) list.push(need('residential',10));
  return list;
}
function constructionOf(cityId){
  return db.prepare("SELECT * FROM construction_queue WHERE city_id=? AND status='building' ORDER BY finish_at").all(cityId)
    .map(r=>({id:r.id,type:r.type,slot:r.slot||1,plotId:r.plot_id||null,targetLevel:r.target_level,cost:r.cost,startedAt:r.started_at,finishAt:r.finish_at,
      instantFinishCost:instantPremium(r.type,r.target_level,Math.max(0,r.finish_at-now())/Math.max(BUILD_TIME_SCALE,0.0001)),
      ar:(BUILDINGS[r.type]?.ar||r.type)+((r.slot||1)>1?' '+r.slot:''),en:(BUILDINGS[r.type]?.en||r.type)+((r.slot||1)>1?' '+r.slot:'')}));
}
function processConstructions(cityId=null){
  const rows = cityId
    ? db.prepare("SELECT * FROM construction_queue WHERE city_id=? AND status='building' AND finish_at<=? ORDER BY finish_at").all(cityId,now())
    : db.prepare("SELECT * FROM construction_queue WHERE status='building' AND finish_at<=? ORDER BY finish_at LIMIT 200").all(now());
  for(const r of rows){
    tx(()=>{
      const cur=db.prepare('SELECT * FROM construction_queue WHERE id=? AND status=?').get(r.id,'building'); if(!cur)return;
      const slot=r.slot||1;
      const bAll=buildingsOf(r.city_id)[r.type];
      const curCopy=bAll.copies.find(c=>c.slot===slot)||{level:0,hp:0,maxHp:0};
      const lvl=Math.min(MAX_LEVEL,Math.max(curCopy.level,r.target_level));
      const frac=curCopy.level&&curCopy.maxHp?Math.max(0,Math.min(1,curCopy.hp/curCopy.maxHp)):1;
      const hp=Math.round(BUILDINGS[r.type].hp*lvl*frac);
      if(slot===1){
        db.prepare(`INSERT INTO buildings(city_id,type,level,hp) VALUES(?,?,?,?)
          ON CONFLICT(city_id,type) DO UPDATE SET level=excluded.level,hp=excluded.hp`)
          .run(r.city_id,r.type,lvl,hp);
      }else{
        db.prepare(`INSERT INTO facility_copies(city_id,type,slot,level,hp,plot_id) VALUES(?,?,?,?,?,?)
          ON CONFLICT(city_id,type,slot) DO UPDATE SET level=excluded.level,hp=excluded.hp,
            plot_id=COALESCE(excluded.plot_id,facility_copies.plot_id)`)
          .run(r.city_id,r.type,slot,lvl,hp,r.plot_id||curCopy.plotId||null);
      }
      db.prepare("UPDATE construction_queue SET status='done' WHERE id=?").run(r.id);
      gainXp(r.city_id,20+r.target_level*2);
      const city=db.prepare('SELECT user_id FROM cities WHERE id=?').get(r.city_id);
      if(city) notify(city.user_id,`🏗️ اكتمل بناء ${BUILDINGS[r.type].ar}${(r.slot||1)>1?' '+r.slot:''} مستوى ${lvl}`,`🏗️ ${BUILDINGS[r.type].en}${(r.slot||1)>1?' '+r.slot:''} reached level ${lvl}`);
    });
  }
  return rows.length;
}
/* إنتاج الأسلحة في المصانع: أرخص من المتجر الفوري بخصم يضبطه المالك، لكنه يأخذ وقتًا
   في طابور متسلسل لكل منشأة. كلما ارتفع مستوى المصنع قلّ الوقت وارتفع مستوى السلاح وقوته. */
function productionPrice(unit, count=1){
  const discount = packConfig().productionDiscountPct;
  return Math.round(UNITS[unit].cost * count * (1-discount/100));
}
function productionTimeMs(unit, count, facilityLevel){ // facilityLevel = مجموع مستويات النسخ الفعّال
  const baseMinutes = Math.max(2, UNITS[unit].cost/500) * count;
  const faster = 1 + Math.max(0,facilityLevel-1)*0.08;
  return Math.round(baseMinutes*60e3/faster * BUILD_TIME_SCALE);
}
function productionOf(cityId){
  return db.prepare("SELECT * FROM production_queue WHERE city_id=? AND status='producing' ORDER BY finish_at").all(cityId)
    .map(r=>({id:r.id,unit:r.unit,count:r.count,cost:r.cost,facility:r.facility,
      weaponLevel:r.weapon_level,recipe:JSON.parse(r.recipe||'{}'),startedAt:r.started_at,finishAt:r.finish_at,
      ar:UNITS[r.unit]?.ar||r.unit,en:UNITS[r.unit]?.en||r.unit,icon:UNITS[r.unit]?.icon||'🎖️'}));
}
function processProductions(cityId=null){
  const rows = cityId
    ? db.prepare("SELECT * FROM production_queue WHERE city_id=? AND status='producing' AND finish_at<=? ORDER BY finish_at").all(cityId,now())
    : db.prepare("SELECT * FROM production_queue WHERE status='producing' AND finish_at<=? ORDER BY finish_at LIMIT 200").all(now());
  for(const r of rows){
    tx(()=>{
      const cur=db.prepare('SELECT * FROM production_queue WHERE id=? AND status=?').get(r.id,'producing'); if(!cur)return;
      db.prepare(`INSERT INTO army(city_id,unit,count) VALUES(?,?,?)
        ON CONFLICT(city_id,unit) DO UPDATE SET count=count+excluded.count`).run(r.city_id,r.unit,r.count);
      db.prepare("UPDATE production_queue SET status='done' WHERE id=?").run(r.id);
      gainXp(r.city_id,Math.min(50,r.count));
      const city=db.prepare('SELECT user_id FROM cities WHERE id=?').get(r.city_id);
      if(city) notify(city.user_id,`🏭 اكتمل إنتاج ${r.count} × ${UNITS[r.unit].ar}`,
        `🏭 Production complete: ${r.count} × ${UNITS[r.unit].en}`);
    });
  }
  return rows.length;
}

/* سمات مدينة يختارها اللاعب: الأساسية مجانية، والمميزة ببطاقة سعرها يضبطه المالك.
   كل الخامات والتأثيرات مولّدة إجرائيًا داخل اللعبة — لا صور إنترنت دون ترخيص. */
const CITY_THEMES = {
 dubai:{ar:'دبي الحديثة',en:'Modern Dubai',icon:'🌆',premium:false},
 oasis:{ar:'واحة صحراوية',en:'Desert Oasis',icon:'🌴',premium:false},
 coastal:{ar:'ساحلية',en:'Coastal',icon:'🏖️',premium:false},
 mountain:{ar:'جبلية',en:'Mountain',icon:'🏔️',premium:true},
 classic:{ar:'عربية كلاسيكية',en:'Classic Arabian',icon:'🕌',premium:true},
 future:{ar:'مستقبلية',en:'Futuristic',icon:'🚀',premium:true},
};
const PALACE_STYLES={arabic:{ar:'عربي فخم',en:'Luxury Arabian',icon:'🕌'},
 modern:{ar:'حديث',en:'Modern',icon:'🌆'},future:{ar:'مستقبلي',en:'Futuristic',icon:'🚀'},
 coastal:{ar:'ساحلي',en:'Coastal',icon:'🏖️'}};
const PALACE_FLAGS=['👑','🦅','🦁','⚔️','🛡️','🌙','⭐','🔥','🌴','🚀'];
const RENAME_COOLDOWN_MS = Number(process.env.RENAME_COOLDOWN_MS ?? 7*86400e3);
const BANNED_NAME_WORDS = ['fuck','shit','bitch','sex','porn','nazi','hitler','كس','زب','شرموط','قحبة','منيوك'];
function validCityName(raw){
  const name=cleanText(raw,40).replace(/\s+/g,' ').trim();
  if(name.length<2||name.length>32) return null;
  if(/https?:|www\.|@|<|>|\/|\\/.test(name)) return null;
  const low=name.toLowerCase();
  if(BANNED_NAME_WORDS.some(w=>low.includes(w))) return null;
  return name;
}
const PEACE = { '1h':{ms:3600e3,cost:100,ar:'ساعة',en:'1 hour'}, '6h':{ms:6*3600e3,cost:300,ar:'6 ساعات',en:'6 hours'}, '24h':{ms:24*3600e3,cost:700,ar:'يوم كامل',en:'Full day'} };
const PACKS = [
 {id:'pack_small',ar:'حزمة رصيد صغيرة',en:'Small Credit Pack',amount:5000,price_ar:'يُحدَّد عند تفعيل الدفع',price_en:'Set when payments are enabled'},
 {id:'pack_medium',ar:'حزمة رصيد متوسطة',en:'Medium Credit Pack',amount:15000,price_ar:'يُحدَّد عند تفعيل الدفع',price_en:'Set when payments are enabled'},
 {id:'pack_large',ar:'حزمة رصيد كبيرة',en:'Large Credit Pack',amount:40000,price_ar:'يُحدَّد عند تفعيل الدفع',price_en:'Set when payments are enabled'},
 {id:'pack_peace',ar:'بطاقة حمامة السلام',en:'Peace Dove Card',amount:0,price_ar:'يُحدَّد عند تفعيل الدفع',price_en:'Set when payments are enabled'},
];
const BAN_DURATIONS = { '10m':10*60e3, '1h':3600e3, '1d':86400e3, '2d':2*86400e3, 'forever':100*365*86400e3 };
/* باقات تُشترى بالريال الافتراضي داخل اللعبة (المالك يضبط الأسعار من لوحته).
   باقات إعادة المدينة: تستعيد نسبة من الخسارة (الفرق بين لقطة ما قبل القصف والحالة الحالية)
   لصحة المنشآت والجيش والسكان والإمداد والمعنويات، ولا تتجاوز النتيجة أبدًا 90٪ من حالة اللقطة،
   ولا تُستعاد الخزينة (حتى لا تتضاعف الغنائم). كل باقة تُستهلك مرة واحدة وكل لقطة تُستخدم مرة واحدة. */
const GAME_PACKS = {
 restore25:{kind:'restore',percent:25,icon:'🏚️',price:300,
   ar:'باقة إعادة المدينة 25٪',en:'City Restore Pack 25%',
   descAr:'تستعيد 25٪ من خسائر مدينتك بعد القصف',descEn:'Restores 25% of your city losses after an attack'},
 restore50:{kind:'restore',percent:50,icon:'🏗️',price:500,
   ar:'باقة إعادة المدينة 50٪',en:'City Restore Pack 50%',
   descAr:'تستعيد 50٪ من خسائر مدينتك بعد القصف',descEn:'Restores 50% of your city losses after an attack'},
 restore75:{kind:'restore',percent:75,icon:'🏙️',price:700,
   ar:'باقة إعادة المدينة 75٪',en:'City Restore Pack 75%',
   descAr:'تستعيد 75٪ من خسائر مدينتك بعد القصف',descEn:'Restores 75% of your city losses after an attack'},
 restore90:{kind:'restore',percent:90,icon:'🌆',price:1000,
   ar:'باقة إعادة المدينة 90٪',en:'City Restore Pack 90%',
   descAr:'تستعيد 90٪ من خسائر مدينتك بعد القصف',descEn:'Restores 90% of your losses; the city never exceeds 90% of its pre-attack state'},
 repair50:{kind:'repair',percent:50,icon:'🔧',price:400,
   ar:'باقة إصلاح فوري 50٪',en:'Instant Repair Pack 50%',
   descAr:'تصلح فورًا 50٪ من الضرر الحالي في كل المنشآت',descEn:'Instantly repairs 50% of current damage to all facilities'},
 supply_pack:{kind:'supply',icon:'⛽',price:300,
   ar:'باقة إمداد كبرى',en:'Major Supply Pack',
   descAr:'+100 وقود و+100 ذخيرة فورًا',descEn:'+100 fuel and +100 ammo instantly'},
 morale_pack:{kind:'morale',icon:'🎖️',price:300,
   ar:'باقة رفع المعنويات',en:'Morale Boost Pack',
   descAr:'+25 معنويات لقواتك فورًا',descEn:'+25 morale for your forces instantly'},
 speedup_card:{kind:'speedup',icon:'⏩',price:500,
   ar:'لفافة تسريع الهجوم',en:'Attack Speedup Scroll',
   descAr:'تقلّص زمن وصول هجومك المنطلق إلى النصف فورًا. تُستهلك مرة واحدة لكل استخدام.',
   descEn:'Halves the remaining travel time of your launched attack instantly. Consumed once per use.'},
 build_speedup:{kind:'build_speedup',icon:'🏗️⏩',price:700,
   ar:'بطاقة تسريع البناء',en:'Construction Speedup Card',
   descAr:'تقلّص زمن بناء/تطوير جارٍ إلى النصف أو 24 ساعة أيهما أكبر. تُستهلك مرة واحدة، ولا تلغي حد زمن البناء الطويل لمستوى 30.',
   descEn:'Cuts one ongoing construction by half or 24 hours, whichever is greater. Consumed once; level 30 remains a long-term goal.'},
 theme_card:{kind:'theme',icon:'🎨',price:900,
   ar:'بطاقة سمة مدينة مميزة',en:'Premium City Theme Card',
   descAr:'تفتح سمة مدينة مميزة واحدة (جبلية/عربية كلاسيكية/مستقبلية) وتبقى ملكك. السمات الأساسية مجانية.',
   descEn:'Unlocks one premium city theme (mountain/classic Arabian/futuristic) permanently. Basic themes are free.'},
 rename_card:{kind:'rename',icon:'🏷️',price:500,
   ar:'بطاقة تغيير اسم الدولة',en:'State Rename Card',
   descAr:'تغيّر اسم دولتك/عاصمتك مرة واحدة. أول تسمية مجانية، وكل تغيير بعدها يحتاج بطاقة تُستهلك.',
   descEn:'Rename your state/capital once. First naming is free; every later change consumes one card.'},
 dove_card:{kind:'dove',icon:'🕊️',price:700,
   ar:'بطاقة حمامة السلام 24 ساعة',en:'Peace Dove Card 24h',
   descAr:'تمنع أي هجوم جديد على مدينتك 24 ساعة عند استخدامها. تُستهلك مرة واحدة.',
   descEn:'Blocks any new attack on your city for 24 hours when used. Consumed once.'},
 boost_attack25:{kind:'boost',boost:'attack25',icon:'⚔️⬆️',price:600,
   ar:'بطاقة تعزيز الهجوم +25٪ (24 ساعة)',en:'Attack Boost Card +25% (24h)',
   descAr:'ترفع قوة هجومك 25٪ لمدة 24 ساعة عند استخدامها.',descEn:'Raises your attack power 25% for 24 hours when used.'},
 boost_attack50:{kind:'boost',boost:'attack50',icon:'⚔️🔥',price:1200,
   ar:'بطاقة تعزيز الهجوم +50٪ (24 ساعة)',en:'Attack Boost Card +50% (24h)',
   descAr:'ترفع قوة هجومك 50٪ لمدة 24 ساعة عند استخدامها.',descEn:'Raises your attack power 50% for 24 hours when used.'},
 boost_attack100:{kind:'boost',boost:'attack100',icon:'⚔️💥',price:1500,
   ar:'بطاقة تعزيز الهجوم +100٪ (24 ساعة)',en:'Attack Boost Card +100% (24h)',
   descAr:'تضاعف قوة هجومك 100٪ لمدة 24 ساعة عند استخدامها.',descEn:'Doubles your attack power (+100%) for 24 hours when used.'},
 speed_attack25:{kind:'boost',boost:'speed25',icon:'🚀⬆️',price:500,
   ar:'بطاقة تسريع وصول الهجوم +25٪ (24 ساعة)',en:'Attack Arrival Speed Card +25% (24h)',
   descAr:'تزيد سرعة قواتك ومشهد الهجوم 25٪ ويقل زمن الوصول المخطط فعليًا لمدة 24 ساعة عند استخدامها.',descEn:'Increases your forces and attack-scene speed by 25% and really cuts planned arrival time for 24 hours when used.'},
 speed_attack50:{kind:'boost',boost:'speed50',icon:'🚀🔥',price:1000,
   ar:'بطاقة تسريع وصول الهجوم +50٪ (24 ساعة)',en:'Attack Arrival Speed Card +50% (24h)',
   descAr:'تزيد سرعة قواتك ومشهد الهجوم 50٪ ويقل زمن الوصول المخطط فعليًا لمدة 24 ساعة عند استخدامها.',descEn:'Increases your forces and attack-scene speed by 50% and really cuts planned arrival time for 24 hours when used.'},
 speed_attack100:{kind:'boost',boost:'speed100',icon:'🚀💥',price:1500,
   ar:'بطاقة تسريع وصول الهجوم +100٪ (24 ساعة)',en:'Attack Arrival Speed Card +100% (24h)',
   descAr:'تضاعف سرعة قواتك ومشهد الهجوم 100٪ ويقل زمن الوصول المخطط إلى النصف فعليًا لمدة 24 ساعة عند استخدامها.',descEn:'Doubles your forces and attack-scene speed (+100%) and really halves planned arrival time for 24 hours when used.'},
 boost_defense25:{kind:'boost',boost:'defense25',icon:'🛡️⬆️',price:600,
   ar:'بطاقة تعزيز الدفاع +25٪ (24 ساعة)',en:'Defense Boost Card +25% (24h)',
   descAr:'ترفع قوة دفاعك 25٪ لمدة 24 ساعة عند استخدامها.',descEn:'Raises your defense power 25% for 24 hours when used.'},
 boost_defense50:{kind:'boost',boost:'defense50',icon:'🛡️🔥',price:1200,
   ar:'بطاقة تعزيز الدفاع +50٪ (24 ساعة)',en:'Defense Boost Card +50% (24h)',
   descAr:'ترفع قوة دفاعك 50٪ لمدة 24 ساعة عند استخدامها.',descEn:'Raises your defense power 50% for 24 hours when used.'},
 boost_defense100:{kind:'boost',boost:'defense100',icon:'🛡️💥',price:1500,
   ar:'بطاقة تعزيز الدفاع +100٪ (24 ساعة)',en:'Defense Boost Card +100% (24h)',
   descAr:'تضاعف قوة دفاعك 100٪ لمدة 24 ساعة عند استخدامها، أو فعّلها من إشعار الرادار قبل وصول هجوم قادم.',descEn:'Doubles your defense power (+100%) for 24 hours when used, or activate it from the radar notification before an incoming attack arrives.'},
 relocate_advanced:{kind:'relocate_advanced',icon:'🎯🗺️',price:1500,
   ar:'بطاقة النقل المتقدم',en:'Advanced Relocation Card',
   descAr:'اضغط على الكرة الأرضية واختر أي مكان، فتنتقل مدينتك إليه فعليًا وتتغير إحداثياتها. تُستهلك مرة واحدة بعد التأكيد.',
   descEn:'Tap the globe and choose any spot; your city really moves there and its coordinates change. Consumed once after confirmation.'},
 relocate_random:{kind:'relocate_random',icon:'🎲🗺️',price:700,
   ar:'بطاقة النقل العشوائي',en:'Random Relocation Card',
   descAr:'تنقل مدينتك إلى مكان عشوائي جديد على خريطة الحرب وتتغير إحداثياتها. تُستهلك مرة واحدة بعد التأكيد.',
   descEn:'Moves your city to a random new spot on the war map and changes its coordinates. Consumed once after confirmation.'},
 relocate_card:{kind:'relocate',icon:'🗺️',price:1200,
   ar:'بطاقة نقل المدينة',en:'City Relocation Card',
   descAr:'انقل مدينتك إلى موقع جديد على خريطة الحرب بالاتجاه والمسافة اللذين تختارهما. تُستهلك مرة واحدة، وبين كل نقل وآخر فترة تهدئة يضبطها المالك. النقل مسموح أثناء حمامة السلام ولا يلغيها.',
   descEn:'Move your city to a new spot on the war map in the direction and distance you choose. Consumed once, with an owner-set cooldown between moves. Allowed during Peace Dove and does not cancel it.'},
 base_card:{kind:'base',icon:'🏕️🎖️',price:1000,
   ar:'بطاقة إنشاء قاعدة عسكرية',en:'Military Base Creation Card',
   descAr:'اضغط مكانًا فارغًا على الكرة الأرضية وأنشئ قاعدة عسكرية يتدرب فيها الجنود، وتهاجم منها أو من مدينتك، وتمددها أو تستدعيها. تُستهلك مرة واحدة عند الإنشاء، وسعرها يضبطه المالك.',
   descEn:'Tap an empty spot on the globe and establish a military base where soldiers train; attack from it or your city, supply it or recall it. Consumed once on creation; price set by the owner.'},
};
/* 3.6.66 بطلب وليد: الموارد كل مورد على حدة، وكل مورد له خيارات زيادة إنتاج
   25٪ و50٪ و100٪ لمدة 24 ساعة أو 5 أيام أو 10 أيام، أيقونة في الحقيبة/المتجر
   للموارد، وعند تفعيلها يزيد إنتاج ذلك المورد بعدّاد مدته */
for(const [key,meta] of Object.entries(RESOURCES))
  for(const pct of [25,50,100])
    for(const days of [1,5,10]){
      const price={25:{1:300,5:600,10:1000},50:{1:300,5:900,10:1300},100:{1:500,5:1200,10:1500}}[pct][days];
      const durAr=days===1?'24 ساعة':days+' أيام', durEn=days===1?'24h':days+' days';
      GAME_PACKS[`resboost_${key}_${pct}_${days}d`]={kind:'resource_boost',resource:key,percent:pct,days,
        icon:meta.icon+'⬆️',price,
        ar:`زيادة إنتاج ${meta.ar} +${pct}٪ (${durAr})`,en:`${meta.en} Production +${pct}% (${durEn})`,
        descAr:`يزيد إنتاج ${meta.ar} وحده ${pct}٪ لمدة ${durAr} عند تفعيلها، بعدّاد يظهر مدتها المتبقية.`,
        descEn:`Boosts ${meta.en} production alone by ${pct}% for ${durEn} when activated, with a remaining-time countdown.`};
    }
const RESTORE_CAP_PCT = 90; // لا تتجاوز الاستعادة 90٪ من حالة ما قبل القصف أبدًا
const SNAPSHOT_KEEP = { pre_attack:10, manual:5, periodic:3 };
/* تعزيزات مؤقتة: نسبة + مدة + تكلفة بالريال الافتراضي */
const BOOSTS = {
 attack25:{kind:'attack',percent:25,hours:24,cost:600}, attack50:{kind:'attack',percent:50,hours:24,cost:1200}, attack100:{kind:'attack',percent:100,hours:24,cost:1500},
 defense25:{kind:'defense',percent:25,hours:24,cost:600}, defense50:{kind:'defense',percent:50,hours:24,cost:1200}, defense100:{kind:'defense',percent:100,hours:24,cost:1500},
 speed25:{kind:'speed',percent:25,hours:24,cost:500}, speed50:{kind:'speed',percent:50,hours:24,cost:1000}, speed100:{kind:'speed',percent:100,hours:24,cost:1500},
};
/* قادة: جويون وبريون — bonus نسبة تأثير أساسية تزيد مع المستوى */
const COMMANDERS = {
 air_falcon:{branch:'air',ar:'الصقر الجوي',en:'Air Falcon',rankAr:'نقيب',rankEn:'Captain',unlockLevel:1,icon:'🦅',bg:'#1d4ed8',uniform:'#172554',skillAr:'ضربات صاروخية دقيقة',skillEn:'Precision missile strikes',bonus:8},
 ground_lion:{branch:'ground',ar:'أسد البر',en:'Land Lion',rankAr:'رائد',rankEn:'Major',unlockLevel:3,icon:'🦁',bg:'#92400e',uniform:'#451a03',skillAr:'هجوم بري كاسح',skillEn:'Crushing ground assault',bonus:8},
 air_shield:{branch:'air',ar:'حارس السماء',en:'Sky Guardian',rankAr:'مقدم',rankEn:'Lieutenant Colonel',unlockLevel:5,icon:'🛡️',bg:'#0369a1',uniform:'#082f49',skillAr:'اعتراض ودفاع جوي',skillEn:'Interception & air defense',bonus:9},
 ground_wall:{branch:'ground',ar:'جدار المدينة',en:'City Wall',rankAr:'عقيد',rankEn:'Colonel',unlockLevel:7,icon:'🏰',bg:'#57534e',uniform:'#1c1917',skillAr:'دفاع بري صلب',skillEn:'Solid ground defense',bonus:9},
 air_storm:{branch:'air',ar:'عاصفة الأجواء',en:'Sky Storm',rankAr:'عميد',rankEn:'Brigadier',unlockLevel:9,icon:'🌪️',bg:'#6d28d9',uniform:'#2e1065',skillAr:'هجوم جوي خاطف',skillEn:'Lightning air assault',bonus:10},
 ground_fox:{branch:'ground',ar:'ثعلب الصحراء',en:'Desert Fox',rankAr:'عميد',rankEn:'Brigadier',unlockLevel:11,icon:'🦊',bg:'#b45309',uniform:'#451a03',skillAr:'مناورة وكمائن',skillEn:'Maneuver & ambushes',bonus:10},
 air_eye:{branch:'air',ar:'عين الاستطلاع',en:'Recon Eye',rankAr:'لواء',rankEn:'Major General',unlockLevel:13,icon:'👁️',bg:'#0f766e',uniform:'#042f2e',skillAr:'رصد مبكر للهجمات',skillEn:'Early attack detection',bonus:11},
 ground_supply:{branch:'ground',ar:'قائد الإمداد',en:'Supply Chief',rankAr:'لواء',rankEn:'Major General',unlockLevel:16,icon:'📦',bg:'#15803d',uniform:'#052e16',skillAr:'لوجستيات ومعنويات',skillEn:'Logistics & morale',bonus:11},
 naval_admiral:{branch:'air',ar:'أميرال الأسطول',en:'Fleet Admiral',rankAr:'فريق',rankEn:'Lieutenant General',unlockLevel:20,icon:'⚓',bg:'#155e75',uniform:'#083344',skillAr:'قيادة بحرية وجوية مشتركة',skillEn:'Joint naval & air command',bonus:13},
 supreme_marshal:{branch:'ground',ar:'المشير الأعلى',en:'Supreme Marshal',rankAr:'مشير',rankEn:'Field Marshal',unlockLevel:25,icon:'👑',bg:'#a16207',uniform:'#422006',skillAr:'قيادة عليا لكل الجيوش',skillEn:'Supreme command of all armies',bonus:16},
};
const COMMANDER_SLOTS = ['air1','air2','ground1','ground2'];
const RANKS = [
 {xp:0,ar:'جندي',en:'Soldier',icon:'🎖️'},{xp:100,ar:'عريف',en:'Corporal',icon:'🎖️'},
 {xp:250,ar:'رقيب',en:'Sergeant',icon:'🎖️'},{xp:500,ar:'ملازم',en:'Lieutenant',icon:'⭐'},
 {xp:900,ar:'نقيب',en:'Captain',icon:'⭐'},{xp:1400,ar:'رائد',en:'Major',icon:'⭐⭐'},
 {xp:2000,ar:'مقدم',en:'Lieutenant Colonel',icon:'⭐⭐'},{xp:2800,ar:'عقيد',en:'Colonel',icon:'⭐⭐⭐'},
 {xp:3800,ar:'عميد',en:'Brigadier',icon:'🌟'},{xp:5000,ar:'لواء',en:'Major General',icon:'🌟🌟'},
 {xp:7000,ar:'فريق',en:'Lieutenant General',icon:'🌟🌟🌟'},{xp:10000,ar:'مشير',en:'Field Marshal',icon:'👑'},
];
function rankOf(xp){
  let i=0; RANKS.forEach((r,idx)=>{ if(xp>=r.xp) i=idx; });
  return { level:i+1, ar:RANKS[i].ar, en:RANKS[i].en, icon:RANKS[i].icon, xp,
    nextXp: RANKS[i+1]?.xp ?? null };
}

/* القصر هدف خاص: انخفاض سلامته يضع الملك في خطر ويضعف المعنويات والدفاع */
function palaceDanger(b){
  const p=b?.palace||{level:1,hp:500,maxHp:500};
  const integrity=p.maxHp?Math.max(0,Math.min(1,p.hp/p.maxHp)):0;
  const status=p.hp<=0?'fallen':integrity<.35?'danger':integrity<.65?'warning':'safe';
  return {level:p.level,hp:p.hp,maxHp:p.maxHp,integrityPct:Math.round(integrity*100),status,
    kingInDanger:status==='danger'||status==='fallen',
    moralePenalty:status==='fallen'?18:status==='danger'?12:status==='warning'?5:0,
    defensePenaltyPct:status==='fallen'?30:status==='danger'?20:status==='warning'?8:0};
}
function battleWins(cityId){
  return db.prepare('SELECT COUNT(*) c FROM battles WHERE attacker_city=? AND damage>0').get(cityId).c;
}
function achievementsOf(city,b,army){
  const wins=battleWins(city.id), wealth=resourceWealth(b,city).score;
  const power=basePower(b,army).base;
  const factories=Object.values(b).reduce((sum,x)=>sum+(x.count||0),0);
  const defs=[
    ['first_victory','🏅','أول انتصار','First Victory',wins>=1],
    ['warlord','⚔️','قائد الحرب','Warlord',wins>=10],
    ['palace_builder','🏰','باني القصور','Palace Builder',(b.palace?.level||0)>=10],
    ['royal_capital','👑','عاصمة ملكية','Royal Capital',(b.palace?.level||0)>=20],
    ['resource_king','⛏️','ملك الموارد','Resource King',wealth>=520],
    ['industrial','🏭','دولة صناعية','Industrial State',factories>=18],
    ['mighty','🦁','الأقوى','The Mighty',power>=20000],
    ['populous','🏙️','مدينة عظمى','Great City',(city.population||0)>=50000],
  ];
  const badges=defs.map(([id,icon,ar,en,earned])=>({id,icon,ar,en,earned}));
  const title=power>=20000?{ar:'🦁 الأقوى',en:'🦁 The Mighty'}
    :wins>=10?{ar:'⚔️ قائد الحرب',en:'⚔️ Warlord'}
    :wealth>=520?{ar:'⛏️ ملك الموارد',en:'⛏️ Resource King'}
    :(b.palace?.level||0)>=20?{ar:'👑 ملك العاصمة',en:'👑 Capital King'}
    :(b.palace?.level||0)>=10?{ar:'🏰 باني القصور',en:'🏰 Palace Builder'}
    :{ar:'🎖️ قائد صاعد',en:'🎖️ Rising Commander'};
  return {wins,wealthScore:wealth,factories,title,badges,
    earnedCount:badges.filter(x=>x.earned).length};
}
/* خطط هجوم منظمة وتكتيكات دفاع ذكية */
const ATTACK_PLANS={
 direct:{ar:'هجوم مباشر',en:'Direct attack',modes:['missile','air','ground','naval','combined']},
 waves:{ar:'موجات متتابعة: رادار/دفاع ثم ضربة رئيسية',en:'Waves: radar/defense first, then main strike',modes:['missile','air','combined'],targets:['radar_north','radar_south','radar_east','radar_west','air_defense']},
 ground_organized:{ar:'هجوم بري منظم',en:'Organized ground assault',modes:['ground','combined']},
 naval_siege:{ar:'حصار بحري',en:'Naval siege',modes:['naval','combined'],targets:['naval_base','oil','oil_refinery','market']},
 combined_coordinated:{ar:'هجوم مشترك منسق',en:'Coordinated combined attack',modes:['combined']},
};
const DEFENSE_TACTICS={
 balanced:{ar:'دفاع متوازن',en:'Balanced defense'},
 anti_air:{ar:'تصدٍّ جوي وصاروخي',en:'Anti-air & missile shield',modes:['missile','air','combined']},
 ground_wall:{ar:'جدار بري',en:'Ground wall',modes:['ground','combined']},
 naval_guard:{ar:'حرس بحري',en:'Naval guard',modes:['naval','combined']},
 counterattack:{ar:'هجوم مضاد',en:'Counterattack',modes:['missile','air','ground','naval','combined']},
};
function planAssessment(plan,mode,targetType){
  const p=ATTACK_PLANS[plan]||ATTACK_PLANS.direct;
  const modeOk=p.modes.includes(mode);
  const targetOk=!p.targets||p.targets.includes(targetType);
  const good=plan!=='direct'&&modeOk&&targetOk;
  const bad=!modeOk||(plan==='waves'&&!targetOk);
  return {plan:ATTACK_PLANS[plan]?plan:'direct',good,bad,
    bonusPct:good?(plan==='combined_coordinated'?15:12):bad?-10:0,
    ar:p.ar,en:p.en};
}
/* طقس يومي حتمي (نفسه لكل اللاعبين في اليوم) يؤثر على الصواريخ */
const WEATHERS = [
 {type:'clear',ar:'صافي',en:'Clear',icon:'☀️',missilePct:0},
 {type:'wind',ar:'رياح قوية',en:'Strong wind',icon:'💨',missilePct:-5},
 {type:'storm',ar:'عاصفة رملية',en:'Sandstorm',icon:'🌪️',missilePct:-15},
 {type:'heat',ar:'حر شديد',en:'Extreme heat',icon:'🥵',missilePct:-5},
];
function weatherToday(){
  const d = new Date(); const seed = d.getUTCFullYear()*372 + (d.getUTCMonth()+1)*31 + d.getUTCDate();
  return WEATHERS[seed % WEATHERS.length];
}
const ATTACK_FUEL = 10, ATTACK_AMMO = 5;
const RECON_COOLDOWN_MS = Number(process.env.RECON_COOLDOWN_MS ?? 60000);
/* الاستطلاع: تكلفة ووقود ودقة واحتمال اكتشاف أساسي (يزيد مع الدفاع الجوي للهدف) */
const RECON = {
 ground:{cost:50,fuel:5,ammo:0,accuracy:'low',detectBase:12,detectPerAirDef:2,unit:null,ar:'استطلاع أرضي',en:'Ground reconnaissance'},
 spy:{cost:100,fuel:15,ammo:0,accuracy:'high',detectBase:20,detectPerAirDef:6,unit:'spy_plane',ar:'طائرة تجسس',en:'Spy plane'},
 drone:{cost:75,fuel:8,ammo:2,accuracy:'medium',detectBase:45,detectPerAirDef:10,unit:'drone',ar:'مسيّرة استطلاع',en:'Recon drone'},
 spy_drone:{cost:90,fuel:10,ammo:0,accuracy:'high',detectBase:35,detectPerAirDef:8,unit:'drone',ar:'مسيّرة تجسسية',en:'Spy drone'},
};
/* أنماط الغزو: إمداد وغنيمة وخبرة لكل نمط */
const INVASION = {
 ground:{fuel:20,ammo:15,lootFactor:14,xp:45,ar:'غزو بري',en:'Ground invasion'},
 missile:{fuel:10,ammo:5,lootFactor:6,xp:30,ar:'غزو صاروخي',en:'Missile invasion'},
 air:{fuel:25,ammo:10,lootFactor:8,xp:40,ar:'غزو جوي',en:'Air invasion'},
 naval:{fuel:30,ammo:18,lootFactor:11,xp:55,ar:'غزو بحري',en:'Naval invasion'},
 combined:{fuel:45,ammo:28,lootFactor:13,xp:75,ar:'غزو مشترك',en:'Combined invasion'},
};

/* ---------- أدوات ---------- */
const now = () => Date.now();
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function cleanText(v, max) { return String(v ?? '').replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0, max); }
const scryptAsync = require('node:util').promisify(crypto.scrypt);
function hashPasswordSync(pw) { // لإنشاء المالك عند الإقلاع فقط
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return `scrypt$16384$8$1$${salt}$${hash}`;
}
async function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = await scryptAsync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt}$${hash.toString('hex')}`;
}
async function verifyPassword(pw, stored) {
  try {
    const [, N, r, p, salt, hash] = stored.split('$');
    const calc = await scryptAsync(pw, salt, 64, { N:+N, r:+r, p:+p });
    return crypto.timingSafeEqual(calc, Buffer.from(hash, 'hex'));
  } catch { return false; }
}
const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');
function tx(fn) { db.exec('BEGIN IMMEDIATE'); try { const r = fn(); db.exec('COMMIT'); return r; } catch(e){ try{db.exec('ROLLBACK')}catch{} throw e; } }

/* حدّ المعدل */
const buckets = new Map();
function rateLimit(key, limit, windowMs) {
  const t = now(); let b = buckets.get(key);
  if (!b || t - b.start >= windowMs) { b = { start:t, count:0 }; buckets.set(key, b); }
  b.count++; return b.count <= limit;
}
setInterval(() => { const t = now(); for (const [k,b] of buckets) if (t-b.start > 3600e3) buckets.delete(k); }, 600e3).unref();

/* SSE */
const sseClients = new Map(); // userId -> Set<res>
let sseTotal = 0;
function sseSend(userId, event, data) {
  const set = sseClients.get(userId); if (!set) return;
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of set) {
    // عميل بطيء يراكم البيانات في الذاكرة: اقطع الاتصال بدل إغراق الخادم
    if (res.writableLength > 262144) { try{res.destroy();}catch{} continue; }
    try { res.write(payload); } catch {}
  }
}
function sseBroadcast(event, data) { for (const uid of sseClients.keys()) sseSend(uid, event, data); }
setInterval(() => { for (const set of sseClients.values()) for (const res of set) { try{res.write(': ping\n\n')}catch{} } }, 25000).unref();

/* ---------- إنشاء المالك من البيئة ---------- */
(function bootstrapOwner(){
  const u = process.env.OWNER_USERNAME, p = process.env.OWNER_PASSWORD;
  if (!u || !p) return;
  const existing = db.prepare('SELECT * FROM users WHERE username=? COLLATE NOCASE').get(u);
  if (!existing) {
    db.prepare('INSERT INTO users(username,pass_hash,role,created_at) VALUES(?,?,?,?)').run(u, hashPasswordSync(p), 'owner', now());
    console.log(`[owner] تم إنشاء حساب المالك: ${u}`);
  } else if (existing.role !== 'owner') {
    db.prepare("UPDATE users SET role='owner' WHERE id=?").run(existing.id);
    console.log(`[owner] تمت ترقية ${u} إلى مالك`);
  }
})();

/* ---------- منطق المدينة ---------- */
function getCityByUser(userId){ return db.prepare('SELECT * FROM cities WHERE user_id=?').get(userId); }
function blankBuilding(t){return {type:t,level:0,hp:0,maxHp:0,...BUILDINGS[t],
  copies:[{slot:1,level:0,hp:0,maxHp:0,plotId:null}],count:0,totalLevel:0,
  highestLevel:0,productionLevel:0,maxCopies:COPYABLE_TYPES.has(t)?MAX_COPIES:1};}
function finalizeBuilding(x){
  x.copies.sort((a,b)=>a.slot-b.slot);
  const built=x.copies.filter(c=>c.level>0);
  x.count=built.length;
  x.totalLevel=built.reduce((sum,c)=>sum+c.level,0);
  x.highestLevel=built.reduce((m,c)=>Math.max(m,c.level),0);
  x.productionLevel=Math.round(built.reduce((sum,c)=>
    sum+c.level*(c.maxHp?Math.max(0,Math.min(1,c.hp/c.maxHp)):1),0)*10)/10;
  return x;
}
function buildingsOf(cityId){
  const rows = db.prepare('SELECT * FROM buildings WHERE city_id=?').all(cityId);
  const map = {}; for (const t of Object.keys(BUILDINGS)) map[t]=blankBuilding(t);
  for (const r of rows) { if(!map[r.type])continue;
    map[r.type].level=r.level; map[r.type].hp=r.hp;
    map[r.type].maxHp=BUILDINGS[r.type].hp*Math.max(1,r.level);
    map[r.type].copies[0]={slot:1,level:r.level,hp:r.hp,maxHp:map[r.type].maxHp,plotId:null}; }
  const copies=db.prepare('SELECT * FROM facility_copies WHERE city_id=? ORDER BY type,slot').all(cityId);
  for(const r of copies){ if(!map[r.type])continue;
    map[r.type].copies.push({slot:r.slot,level:r.level,hp:r.hp,
      maxHp:BUILDINGS[r.type].hp*Math.max(1,r.level),plotId:r.plot_id}); }
  for(const t of Object.keys(map))finalizeBuilding(map[t]);
  return map;
}
function landPlotsOf(cityId,b){
  const occupied=new Map();
  for(const x of Object.values(b))for(const c of x.copies)
    if(c.slot>1&&c.plotId)occupied.set(c.plotId,{type:x.type,slot:c.slot,level:c.level,
      ar:`${x.ar} ${c.slot}`,en:`${x.en} ${c.slot}`,icon:x.icon});
  const queued=constructionOf(cityId).filter(q=>q.plotId);
  for(const q of queued)if(!occupied.has(q.plotId))
    occupied.set(q.plotId,{type:q.type,slot:q.slot,level:0,building:true,
      ar:`${BUILDINGS[q.type].ar} ${q.slot}`,en:`${BUILDINGS[q.type].en} ${q.slot}`,icon:BUILDINGS[q.type].icon});
  return LAND_PLOTS.map(plot=>({id:plot.id,x:plot.x,z:plot.z,
    occupied:occupied.get(plot.id)||null,empty:!occupied.has(plot.id)}));
}
function dailyProduction(b,city,army){
  const prod=resourceProduction(b);
  const perDay=Object.fromEntries(RESOURCE_KEYS.map(k=>[k,Math.round(prod[k]*24)]));
  const cap=(facility,unit)=>{
    const x=b[facility]; if(!x?.count)return {count:0,lines:0,perDay:0,highestLevel:0,totalLevel:0};
    const baseMinutes=Math.max(2,UNITS[unit].cost/500);
    const faster=1+Math.max(0,(x.productionLevel||x.level)-1)*0.08;
    return {count:x.count,lines:x.count,highestLevel:x.highestLevel,totalLevel:x.totalLevel,
      perDay:Math.round(1440/baseMinutes*faster*x.count)};
  };
  return {resourcesPerHour:prod,resourcesPerDay:perDay,
    foodConsumptionPerDay:Math.round(foodConsumptionPerHour(city,army)*24),
    aircraft:cap('military_airport','fighter'),missiles:cap('missile_silo','missile'),
    tanks:cap('tank_factory','tank'),ships:cap('naval_base','patrol_boat')};
}
function armyOf(cityId){
  const rows = db.prepare('SELECT * FROM army WHERE city_id=?').all(cityId);
  const map = {}; for (const u of Object.keys(UNITS)) map[u] = 0;
  for (const r of rows) map[r.unit] = r.count; return map;
}
function capacities(b){
  return {
    missiles: 10 + b.missile_silo.totalLevel*8 + b.missile_storage.totalLevel*25,
    equipment: 80 + b.equipment_storage.totalLevel*120 + b.barracks.totalLevel*30,
    launchPlatforms: b.missile_silo.totalLevel * 2,
    airDefense: b.air_defense.totalLevel,
    spyPlanes: 5 + b.military_airport.totalLevel*5 + b.equipment_storage.totalLevel*3,
    drones: 8 + b.military_airport.totalLevel*8 + b.equipment_storage.totalLevel*4,
  };
}
function missileTotal(army){ return MISSILE_UNITS.reduce((s,u)=>s+(army[u]||0),0); }
/* دفاعات جوية بعدد فعلي: سعتها من مستوى الدفاع الجوي (30 لكل مستوى، فمستوى 30 ≈ 900)،
   وتنقص تدريجيًا مع كل هجمة مخترقة حتى تُسحق، ثم يبدأ الضرر الكبير. تتجدد ببطء. */
function airDefenseState(city,b){
  const capacity=Math.round((b?.air_defense?.totalLevel||0)*30);
  const current=capacity<=0?0:Math.max(0,Math.min(capacity,
    city?.air_defense_units==null?capacity:city.air_defense_units));
  return {capacity,current,pct:capacity?current/capacity:0};
}
/* ستة أنواع مضادات مشتركة بأفضلية لكل هدف، تُفتح تدريجيًا مع مستوى الدفاع:
   ليفل 1-2 نوع واحد، وكل تقدم يضيف نوعًا، وعند ليفل 15 تكتمل الستة،
   وتقوى جميعها حتى ليفل 30. كل نوع بعدد ومستوى على حدة، يتصدى لهدفه
   المفضل بكامل قوته ويدعم بقية الأهداف بنسبة أقل، ويتناقص مع الهجمات. */
const DEFENSE_SYSTEMS=[
 {id:'anti_air',ar:'مضادات الطائرات',en:'Anti-Aircraft',icon:'✈️🛡️',col:'def_anti_air_units',unlock:1,factor:30,pref:{air:1,drone:.4,missile:.25}},
 {id:'anti_missile',ar:'الدفاعات الصاروخية',en:'Anti-Missile',icon:'🚀🛡️',col:'def_anti_missile_units',unlock:3,factor:22,pref:{missile:1,air:.35,drone:.2}},
 {id:'anti_armor',ar:'المضادة للمدرعات',en:'Anti-Armor',icon:'🛡️💥',col:'def_anti_armor_units',unlock:5,factor:22,pref:{armor:1,naval:.2}},
 {id:'anti_drone',ar:'المضادة للمسيّرات',en:'Anti-Drone',icon:'🛸🛡️',col:'def_anti_drone_units',unlock:8,factor:16,pref:{drone:1,air:.5,missile:.2}},
 {id:'anti_naval',ar:'الدفاعات الساحلية',en:'Coastal Defenses',icon:'🚢🛡️',col:'def_anti_naval_units',unlock:11,factor:16,pref:{naval:1,armor:.25,missile:.2}},
 {id:'integrated',ar:'الدرع المتكامل',en:'Integrated Shield',icon:'🌐🛡️',col:'def_integrated_units',unlock:15,factor:14,pref:{air:.55,missile:.55,armor:.55,drone:.55,naval:.55}}];
function defenseSystems(city,b){
 const ad=b?.air_defense||{};
 const defLevel=ad.highestLevel||0, total=ad.totalLevel||0;
 return DEFENSE_SYSTEMS.map(d=>{
  const unlocked=defLevel>=d.unlock;
  /* السعة تنمو مع المستوى حتى 30: عند الفتح صغيرة وتكتمل قوتها عند 30 */
  const growth=unlocked?Math.min(1,(defLevel-d.unlock+1)/(31-d.unlock)):0;
  const cap=unlocked?Math.max(10,Math.round(total*d.factor*(0.35+0.65*growth))):0;
  const raw=city?.[d.col]!=null?city[d.col]:(d.id==='anti_air'?city?.air_defense_units:null);
  const current=cap<=0?0:Math.max(0,Math.min(cap,raw==null?cap:raw));
  return {...d,capacity:cap,current,level:unlocked?defLevel:0,unlocked,defenseLevel:defLevel,
   pct:cap?current/cap:0};});
}
/* شبكة الرادار: أربعة قطاعات حول المدينة. مستوى القطاع المواجه للمهاجم هو الأهم،
   وبقية القطاعات تدعم. النتيجة: مدى كشف (كم) ومستوى معلومات 0..3 ورفع اعتراض. */
function radarSummary(b){
  const levels = {}; let total=0, max=0;
  for (const t of RADAR_TYPES){
    const effLevel=b[t]?.productionLevel||0, high=b[t]?.highestLevel||0;
    levels[BUILDINGS[t].sector]=Math.round((high+Math.max(0,effLevel-high)*0.35)*10)/10; total+=levels[BUILDINGS[t].sector];
    max=Math.max(max,levels[BUILDINGS[t].sector]); }
  const score = max*2 + total;
  const tier = score<=0?0:score<5?1:score<12?2:3;
  return { levels, total:Math.round(total*10)/10, max, score:Math.round(score*10)/10, tier,
    rangeKm: tier? 35 + Math.round(score*18) : 12,
    interceptBonus: Math.min(22, Math.round(score*1.6)) };
}
function radarForDirection(b, directionEn){
  const sum = radarSummary(b);
  const sector = /North/.test(directionEn)?'north':/South/.test(directionEn)?'south'
    :/East/.test(directionEn)?'east':'west';
  const facing = sum.levels[sector]||0;
  const score = facing*2.4 + sum.total;
  const tier = score<=0?0:score<5?1:score<12?2:3;
  return { ...sum, sector, facing, score:Math.round(score*10)/10, tier,
    rangeKm: tier? 35+Math.round(score*18) : 12,
    interceptBonus: Math.min(25, Math.round(score*1.7)) };
}
function incomePerHour(b){
  let inc = 0; for (const t of Object.keys(BUILDINGS)) {
    inc += BUILDINGS[t].income * (b[t].productionLevel||0);
  }
  if (b.power.level && b.power.hp <= 0) inc *= 0.4; // انقطاع الكهرباء
  return Math.round(inc/6);
}
function accrue(city){
  const t = now(), elapsedH = Math.min(24, (t - city.last_income_at) / 3600e3);
  if (t - city.last_income_at < 60e3) return city;
  const b = buildingsOf(city.id), army = armyOf(city.id);
  const gain = Math.floor(incomePerHour(b) * elapsedH);
  const popCap = 1200 + Object.keys(BUILDINGS).reduce((sum,k)=>sum+BUILDINGS[k].pop*b[k].totalLevel,0);
  const prod = resourceProduction(b, effectiveResourceBoosts(city, elapsedH*3600e3)), cap = resourceCapacity(b), stock = resourceStock(city);
  const foodUse = foodConsumptionPerHour(city,army);
  const foodNet = prod.food - foodUse;
  const foodAfter = Math.max(0, Math.min(cap, stock.food + foodNet*elapsedH));
  const hungry = foodAfter<=0 && foodNet<0;
  const popGrowth = Math.floor(elapsedH * (20 + b.residential.totalLevel*15 + b.civil_airport.totalLevel*10)
    * (hungry?.45:foodNet>0?1.15:1));
  const pop = Math.min(popCap, city.population + popGrowth);
  const fuelGain = Math.floor(elapsedH * (2 + b.oil.productionLevel*3 + b.oil_refinery.productionLevel*5));
  const ammoGain = Math.floor(elapsedH * (2 + b.tank_factory.productionLevel*2 + b.barracks.productionLevel));
  let morale = city.morale ?? 50;
  const danger=palaceDanger(b);
  if(danger.kingInDanger)morale=Math.max(15,morale-elapsedH*2);
  else if(danger.status==='warning')morale=Math.max(25,morale-elapsedH*.7);
  if (hungry) morale = Math.max(20, morale - elapsedH*1.2);
  else if (foodNet>0 && foodAfter>foodUse*12) morale = Math.min(78, morale + elapsedH*.25);
  const nextStock={};
  for(const key of RESOURCE_KEYS){
    const delta=(key==='food'?foodNet:prod[key])*elapsedH;
    nextStock[key]=Math.max(0,Math.min(cap,stock[key]+delta));
  }
  const adState=airDefenseState(city,b);
  const adRegen=Math.min(adState.capacity,adState.current+adState.capacity*.05*elapsedH);
  const dsRegen=defenseSystems(city,b).map(d=>Math.round(Math.min(d.capacity,d.current+d.capacity*.05*elapsedH)));
  db.prepare(`UPDATE cities SET treasury=treasury+?, population=?, morale=?, last_income_at=?,
    fuel=MIN(1000,fuel+?), ammo=MIN(1000,ammo+?), air_defense_units=?,
    def_anti_air_units=?,def_anti_missile_units=?,def_anti_armor_units=?,def_anti_drone_units=?,def_anti_naval_units=?,def_integrated_units=?,
    res_iron=?,res_oil=?,res_gas=?,res_plastic=?,res_food=? WHERE id=?`)
    .run(gain, pop, Math.round(morale*10)/10, t, fuelGain, ammoGain, Math.round(adRegen),dsRegen[0],dsRegen[1],dsRegen[2],dsRegen[3],dsRegen[4],dsRegen[5],
      nextStock.iron,nextStock.oil,nextStock.gas,nextStock.plastic,nextStock.food, city.id);
  return db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
}
function buildingsOfMany(cityIds){
  const out = new Map(cityIds.map(id=>[id, Object.fromEntries(Object.keys(BUILDINGS).map(t=>[t,blankBuilding(t)]))]));
  if (!cityIds.length) return out;
  const marks=cityIds.map(()=>'?').join(',');
  const rows = db.prepare(`SELECT * FROM buildings WHERE city_id IN (${marks})`).all(...cityIds);
  for (const r of rows) { const m=out.get(r.city_id)?.[r.type]; if(!m)continue;
    m.level=r.level; m.hp=r.hp; m.maxHp=BUILDINGS[r.type].hp*Math.max(1,r.level);
    m.copies[0]={slot:1,level:r.level,hp:r.hp,maxHp:m.maxHp,plotId:null}; }
  const copies=db.prepare(`SELECT * FROM facility_copies WHERE city_id IN (${marks}) ORDER BY type,slot`).all(...cityIds);
  for(const r of copies){const m=out.get(r.city_id)?.[r.type];if(!m)continue;
    m.copies.push({slot:r.slot,level:r.level,hp:r.hp,
      maxHp:BUILDINGS[r.type].hp*Math.max(1,r.level),plotId:r.plot_id});}
  for(const map of out.values())for(const t of Object.keys(map))finalizeBuilding(map[t]);
  return out;
}
function armyOfMany(cityIds){
  const out = new Map(cityIds.map(id=>[id, Object.fromEntries(Object.keys(UNITS).map(u=>[u,0]))]));
  if (!cityIds.length) return out;
  const rows = db.prepare(`SELECT * FROM army WHERE city_id IN (${cityIds.map(()=>'?').join(',')})`).all(...cityIds);
  for (const r of rows) out.get(r.city_id)[r.unit]=r.count;
  return out;
}
function activeBoosts(cityId){
  const rows = db.prepare('SELECT * FROM city_boosts WHERE city_id=? AND expires_at>?').all(cityId, now());
  const out = { attack:0, defense:0, speed:0, resource:activeResourceBoosts(cityId), list:[] };
  for (const r of rows) { out[r.kind] = r.percent; out.list.push({ kind:r.kind, percent:r.percent, expiresAt:r.expires_at }); }
  return out;
}
function commandersOf(cityId,palaceLevel=null){
  if(palaceLevel==null){try{palaceLevel=buildingsOf(cityId).palace.level||1;}catch{palaceLevel=1;}}
  const rows = db.prepare('SELECT * FROM city_commanders WHERE city_id=?').all(cityId);
  const assigned = {};
  for (const slot of COMMANDER_SLOTS) assigned[slot] = null;
  let airBonus = 0, groundBonus = 0;
  for (const r of rows) {
    const c = COMMANDERS[r.commander_id]; if (!c) continue;
    const level = Math.min(10, 1 + Math.floor(r.xp/100));
    const bonus = c.bonus + (level-1)*0.5;
    assigned[r.slot] = { slot:r.slot, id:r.commander_id, ar:c.ar, en:c.en, branch:c.branch,
      rankAr:c.rankAr, rankEn:c.rankEn, unlockLevel:c.unlockLevel, icon:c.icon, bg:c.bg, uniform:c.uniform,
      skillAr:c.skillAr, skillEn:c.skillEn, level, xp:r.xp, bonus };
    if (c.branch==='air') airBonus += bonus; else groundBonus += bonus;
  }
  return { assigned, airBonus, groundBonus,
    catalog: Object.entries(COMMANDERS).map(([id,c])=>({ id, ...c, unlocked:palaceLevel>=c.unlockLevel, palaceLevel })) };
}
function gainXp(cityId, xp, moraleDelta=0){
  db.prepare('UPDATE cities SET xp=xp+?, morale=MIN(100,MAX(0,morale+?)) WHERE id=?').run(xp, moraleDelta, cityId);
  db.prepare('UPDATE city_commanders SET xp=xp+? WHERE city_id=?').run(xp, cityId);
}
/* القوة الحربية: بلا سقف. بري+جوي+صاروخي من الوحدات (العدد×قوة الوحدة)،
   + دفاعي من المنشآت العسكرية بمستواها وسلامتها، ثم مكافآت التعزيزات والقادة والمعنويات. */
function basePower(b, army){
  const comp = { ground:0, air:0, missile:0, naval:0, defense:0 };
  for (const u of Object.keys(UNITS)) comp[UNITS[u].branch] += (army[u]||0) * weaponStats(b,u).power;
  const mil = { air_defense:120, barracks:40, missile_silo:50, tank_factory:60,
    military_airport:80, missile_storage:30, equipment_storage:30, palace:30, naval_base:70,
    radar_north:45, radar_south:45, radar_east:45, radar_west:45 };
  for (const [t,w] of Object.entries(mil))
    if (b[t].count) comp.defense += Math.round(w * b[t].productionLevel);
  comp.defense=Math.round(comp.defense*(1-palaceDanger(b).defensePenaltyPct/100));
  comp.base = comp.ground + comp.air + comp.missile + comp.naval + comp.defense;
  return comp;
}
function warPower(city, b, army, boosts, cmds){
  const c = basePower(b, army);
  const offensive = c.ground + c.air + c.missile + c.naval;
  const boostBonus = Math.round(offensive * boosts.attack/100 + c.defense * boosts.defense/100);
  const commanderBonus = Math.round(c.ground * cmds.groundBonus/100 + (c.air+c.missile) * cmds.airBonus/100);
  const moraleFactor = 1 + ((city.morale??50)-50)/500; // 0.9 .. 1.1
  const total = Math.round((c.base + boostBonus + commanderBonus) * moraleFactor);
  return { total, ground:c.ground, air:c.air, missile:c.missile, naval:c.naval, defense:c.defense,
    base:c.base, boostBonus, commanderBonus, moralePct:Math.round((moraleFactor-1)*100) };
}
/* موازين القوة: دوريات واضحة من مبتدئ إلى أسطورة، حماية للضعفاء
   من فرق قوة ضخم، ومكافأة مخاطرة عند تحدي الأقوى. */
function powerLeague(power,palaceLevel){
  const score=Math.round((power||0)+(palaceLevel||1)*350);
  const tiers=[
    {id:'beginner',icon:'🌱',ar:'مبتدئ',en:'Beginner',min:0},
    {id:'growing',icon:'🌿',ar:'نامٍ',en:'Growing',min:1800},
    {id:'strong',icon:'⚔️',ar:'قوي',en:'Strong',min:7000},
    {id:'elite',icon:'🦅',ar:'نخبة',en:'Elite',min:22000},
    {id:'legend',icon:'👑',ar:'أسطورة',en:'Legend',min:65000}];
  let tier=tiers[0];
  for(const t of tiers)if(score>=t.min)tier=t;
  const idx=tiers.indexOf(tier);
  return {...tier,score,tierIndex:idx,
    nextAt:idx<tiers.length-1?tiers[idx+1].min:null};
}
function balanceFactor(atkPower,defPower,atkPalace,defPalace){
  const ratio=(atkPower+250)/Math.max(250,defPower+250);
  const beginnerShield=(defPalace||1)<=3&&((atkPalace||1)>=8||ratio>5);
  if(beginnerShield)return {ratio:Math.round(ratio*100)/100,damageFactor:.25,lootFactor:.2,
    xpFactor:.5,protected:true,riskBonus:false,
    ar:'🛡️ حماية المبتدئين: ضرر وغنائم أقل بكثير لفرق القوة الضخم',
    en:'🛡️ Beginner shield: far less damage and loot for a huge power gap'};
  if(ratio>3)return {ratio:Math.round(ratio*100)/100,damageFactor:.55,lootFactor:.45,
    xpFactor:.7,protected:true,riskBonus:false,
    ar:'⚖️ موازنة قوة: هجوم الأقوى على الأضعف يسبب ضررًا وغنائم أقل',
    en:'⚖️ Power balance: a far stronger attacker deals less damage and loot'};
  if(ratio<.4)return {ratio:Math.round(ratio*100)/100,damageFactor:1.1,lootFactor:1.8,
    xpFactor:2,protected:false,riskBonus:true,
    ar:'🔥 مكافأة مخاطرة: تحدّيت الأقوى بكثير فغنائمك وخبرتك مضاعفة',
    en:'🔥 Risk bonus: you challenged a far stronger foe, loot and XP doubled'};
  if(ratio<.7)return {ratio:Math.round(ratio*100)/100,damageFactor:1.05,lootFactor:1.4,
    xpFactor:1.5,protected:false,riskBonus:true,
    ar:'🔥 مكافأة مخاطرة: تحدي الأقوى يرفع الغنائم والخبرة',
    en:'🔥 Risk bonus: challenging a stronger foe raises loot and XP'};
  return {ratio:Math.round(ratio*100)/100,damageFactor:1,lootFactor:1,xpFactor:1,
    protected:false,riskBonus:false,
    ar:'⚖️ قوى متقاربة: معركة عادلة بلا تعديل',en:'⚖️ Even powers: a fair fight, no adjustment'};
}
function positionFor(cityId){
  // موضع حتمي مشتق من رقم المدينة على خريطة 10000×10000 — لكن لا مدينة فوق
  // قمة جبلية ولا في المحيط: المحاولة الأولى هي الاشتقاق الأصلي نفسه، وإن
  // وقعت على جبل/ماء نعيد التجزئة حتى نهبط على أرض صالحة للسكن.
  let h = (cityId * 2654435761) >>> 0;
  /* العواصم صارت مربعة وضخمة: لا موضع جديد يلتصق بمدينة قائمة (أسوار لا تتداخل) */
  let others = [];
  try { others = db.prepare('SELECT map_x,map_y FROM cities WHERE map_x IS NOT NULL AND id<>?').all(cityId); } catch (e) { others = []; }
  const tooClose = (x, y) => others.some(o => { const dx = x - o.map_x, dy = y - o.map_y; return dx * dx + dy * dy < 240 * 240; });
  for (let attempt = 0; attempt < 1200; attempt++){
    let x, y;
    if (attempt === 0){
      x = h % WORLD_W;
      const h2 = ((h >>> 10) ^ (h << 7)) >>> 0;
      y = h2 % WORLD_H;
    } else {
      const s2 = (Math.imul(cityId + attempt * 101, 2654435761)) >>> 0;
      x = s2 % WORLD_W;
      const s3 = ((s2 >>> 10) ^ (s2 << 7)) >>> 0;
      y = s3 % WORLD_H;
    }
    if (attempt === 1199) return { x, y };
    if (isSettleableCell(x, y) && !tooClose(x, y)) return { x, y };
  }
}
function ensurePosition(city){
  if (city.map_x != null && city.map_y != null) return { x:city.map_x, y:city.map_y };
  const pos = positionFor(city.id);
  db.prepare('UPDATE cities SET map_x=?, map_y=? WHERE id=?').run(pos.x, pos.y, city.id);
  city.map_x = pos.x; city.map_y = pos.y;
  return pos;
}
const COMPASS = [['شمال','North'],['شمال شرق','Northeast'],['شرق','East'],['جنوب شرق','Southeast'],
  ['جنوب','South'],['جنوب غرب','Southwest'],['غرب','West'],['شمال غرب','Northwest']];
function distanceDirection(from, to){
  /* مسافة حقيقية بالكيلومتر على الكرة الأرضية (هافرساين) بين خطي الطول والعرض */
  const lon1=from.x/WORLD_W*360-180, lat1=90-from.y/WORLD_H*180;
  const lon2=to.x/WORLD_W*360-180, lat2=90-to.y/WORLD_H*180;
  const rad=d=>d*Math.PI/180;
  const dLat=rad(lat2-lat1); let dLonDeg=lon2-lon1;
  if(dLonDeg>180)dLonDeg-=360; if(dLonDeg<-180)dLonDeg+=360;
  const dLon=rad(dLonDeg);
  const a=Math.sin(dLat/2)**2+Math.cos(rad(lat1))*Math.cos(rad(lat2))*Math.sin(dLon/2)**2;
  const distKm=6371*2*Math.atan2(Math.sqrt(a),Math.sqrt(1-a));
  const dx=dLonDeg*Math.cos(rad((lat1+lat2)/2)), dy=lat2-lat1;
  let idx = Math.round(((Math.atan2(dx, dy) * 180/Math.PI) + 360) % 360 / 45) % 8;
  if (distKm < 1) idx = 0;
  return { distanceKm: Math.round(distKm), directionAr: COMPASS[idx][0], directionEn: COMPASS[idx][1] };
}
function coordsOf(pos){
  return { x:pos.x, y:pos.y,
    lon:Math.round((pos.x/WORLD_W*360-180)*100)/100,
    lat:Math.round((90-pos.y/WORLD_H*180)*100)/100 };
}
function citySummary(city, b, army, selfCity){
  const pos = ensurePosition(city);
  const approx = Math.round(basePower(b, army).base / 50) * 50; // تقريبية فقط قبل الاستطلاع
  const owner = city.username || db.prepare('SELECT username FROM users WHERE id=?').get(city.user_id)?.username;
  const out = { id:city.id, userId:city.user_id, owner, name:city.name, color:city.color,
    population:city.population, theme:city.theme||'dubai', underPeace: city.peace_until > now(), peaceUntil: city.peace_until,
    rank: rankOf(city.xp||0), warPowerApprox: approx, league: powerLeague(approx,b.palace.level), palaceLevel:b.palace.level, position: pos, coords: coordsOf(pos),
    title:achievementsOf(city,b,army).title,
    badges:achievementsOf(city,b,army).badges.filter(x=>x.earned),
    isOwner:(db.prepare('SELECT role FROM users WHERE id=?').get(city.user_id)?.role==='owner'),
    wins:battleWins(city.id), isNpc:city.is_npc!=null?!!city.is_npc:!!db.prepare('SELECT is_npc FROM users WHERE id=?').get(city.user_id)?.is_npc,
    beautyVotes:db.prepare('SELECT COUNT(*) c FROM city_votes WHERE city_id=?').get(city.id).c,
    palaceDanger:palaceDanger(b),
    /* مؤشر ضرر واضح على الخريطة: نسبة تضرر المنشآت المبنية + آخر ضربة + هجوم قادم */
    damagePct:(()=>{const built=Object.values(b).filter(x=>x.count>0&&x.maxHp>0);
      return built.length?Math.round(100-built.reduce((a,x)=>a+x.hp/x.maxHp*100,0)/built.length):0;})(),
    airDefenseUnits:airDefenseState(city,b).current, airDefenseCapacity:airDefenseState(city,b).capacity,
    airDefensePct:Math.round(airDefenseState(city,b).pct*100), defenseSystems:defenseSystems(city,b),
    recentHitAt:db.prepare(`SELECT MAX(created_at) m FROM battles WHERE defender_city=? AND report LIKE '%"fireStarted":true%'`).get(city.id).m||null, /* نار قليلة دقيقة عند أي إصابة مخترقة، ولا نار عند الصد الكامل */
    inboundAttack:(()=>{const row=db.prepare(`SELECT id,depart_at,arrive_at,mode,attacker_city,speed_boost_pct,from_x,from_y,from_base_id FROM attacks
        WHERE defender_city=? AND status='inbound' ORDER BY arrive_at LIMIT 1`).get(city.id);
      if(!row)return null;
      const mine=selfCity&&(row.attacker_city===selfCity.id||city.id===selfCity.id);
      /* departAt+arriveAt لمزامنة مشهد الاقتراب مع عدّاد الوصول والتسريع */
      const atkCity=mine?db.prepare('SELECT map_x,map_y FROM cities WHERE id=?').get(row.attacker_city):null;
      return mine?{attackId:row.id,departAt:row.depart_at,arriveAt:row.arrive_at,mode:row.mode,
        attackerCityId:row.attacker_city,fromBaseId:row.from_base_id||null,attackerPosition:row.from_x!=null?{x:row.from_x,y:row.from_y}:(atkCity?{x:atkCity.map_x,y:atkCity.map_y}:null),
        speedBoostPct:row.speed_boost_pct||0}:null;})(),
    /* 3.6.56 ببلاغ وليد: الطائرتان على الخط المتقطع متوافقتان مع عدّاد
       العودة الفعلي حتى الوصول، لا عودة سريعة في ثوانٍ */
    returningAttack:(()=>{if(!selfCity)return null;
      const row=db.prepare(`SELECT id,mode,attacker_city,from_x,from_y,from_base_id,return_depart_at,return_arrive_at FROM attacks
        WHERE defender_city=? AND attacker_city=? AND return_arrive_at>? AND returned_at=0
        ORDER BY return_arrive_at LIMIT 1`).get(city.id,selfCity.id,now());
      if(!row)return null;
      const atkCity=db.prepare('SELECT map_x,map_y FROM cities WHERE id=?').get(row.attacker_city);
      return {attackId:row.id,departAt:row.return_depart_at,arriveAt:row.return_arrive_at,mode:row.mode,
        attackerCityId:row.attacker_city,fromBaseId:row.from_base_id||null,
        attackerPosition:row.from_x!=null?{x:row.from_x,y:row.from_y}:(atkCity?{x:atkCity.map_x,y:atkCity.map_y}:null)};})(),
    resourceWealth: resourceWealth(b,city),
    stateCityCount:1+db.prepare('SELECT COUNT(*) c FROM satellite_cities WHERE user_id=?')
      .get(city.user_id).c,
    alliance:(()=>{try{const a=allianceOf(city.user_id);
      return a?{id:a.id,name:a.name,emblem:a.emblem,role:a.role}:null}catch(e){return null}})() };
  if (selfCity) Object.assign(out, distanceDirection(ensurePosition(selfCity), pos));
  return out;
}

const STOCKS={
  oilco:{ar:'شركة النفط الملكية',en:'Royal Oil Co',base:120,vol:.08,phase:1},
  skyair:{ar:'طيران السماء',en:'Sky Air',base:75,vol:.11,phase:2},
  tech:{ar:'تقنية المستقبل',en:'Future Tech',base:210,vol:.14,phase:3},
  foodco:{ar:'غذاء المملكة',en:'Kingdom Food',base:55,vol:.06,phase:4},
};
function marketFactor(phase,vol,at=now()){
  const h=at/3600000;
  return 1+Math.sin(h/7+phase)*vol+Math.sin(h/29+phase*2)*vol*.6;
}
function metalPrices(at=now()){
  const gold=+(240*marketFactor(0.5,.045,at)).toFixed(2);
  const silver=+(3.1*marketFactor(1.7,.07,at)).toFixed(3);
  return {gold:{buy:+(gold*1.02).toFixed(2),sell:+(gold*.98).toFixed(2),mid:gold},
    silver:{buy:+(silver*1.03).toFixed(3),sell:+(silver*.97).toFixed(3),mid:silver}};
}
function stockPrices(at=now()){
  return Object.entries(STOCKS).map(([symbol,st])=>({symbol,ar:st.ar,en:st.en,
    price:+(st.base*marketFactor(st.phase,st.vol,at)).toFixed(2)}));
}
function marketHistory(){
  const out=[];
  for(let i=23;i>=0;i--){const at=now()-i*3600000,p=metalPrices(at);
    out.push({at,gold:p.gold.mid,silver:p.silver.mid});}
  return out;
}
function financeView(city){
  const holdings=db.prepare('SELECT * FROM stock_holdings WHERE city_id=?').all(city.id);
  const prices=Object.fromEntries(stockPrices().map(x=>[x.symbol,x.price]));
  return {gold:city.gold||0,silver:city.silver||0,
    bank:{balance:city.bank_balance||0,gold:city.bank_gold||0,silver:city.bank_silver||0},
    metals:metalPrices(),history:marketHistory(),stocks:stockPrices(),
    holdings:holdings.map(h=>({symbol:h.symbol,shares:h.shares,avgCost:h.avg_cost,
      price:prices[h.symbol],value:Math.round(h.shares*prices[h.symbol]),
      profit:Math.round(h.shares*(prices[h.symbol]-h.avg_cost))}))};
}
function cityView(city, { full=false, preloaded=null } = {}){
  const b = preloaded?.buildings || buildingsOf(city.id), army = preloaded?.army || armyOf(city.id), caps = capacities(b);
  const owner = city.username ? { username: city.username } : db.prepare('SELECT username FROM users WHERE id=?').get(city.user_id);
  const view = {
    id: city.id, userId: city.user_id, owner: owner?.username, name: city.name, color: city.color,
    population: city.population, theme:city.theme||'dubai', peaceUntil: city.peace_until, underPeace: city.peace_until > now(),
    incomePerHour: incomePerHour(b),
    buildings: Object.values(b).map(x => { const cap=palaceCap(b);
      const inst=x.level>=MAX_LEVEL?null:instantUpgradeCost(x.type,x.level);
      return { type:x.type, ar:x.ar, en:x.en, icon:x.icon, zone:x.zone||'civic', sector:x.sector||null, level:x.level, hp:x.hp, maxHp:x.maxHp,
      maxLevel:MAX_LEVEL, palaceCap:cap,
      capBlocked: x.type!=='palace' && x.level>=cap && x.level<MAX_LEVEL,
      overPalaceCap: x.type!=='palace' && x.level>cap,
      nextCost: x.level>=MAX_LEVEL?null:buildCost(x.type,x.level),
      instantCost: inst?.total??null, instantPremium: inst?.premium??null,
      buildTimeMs: x.level>=MAX_LEVEL?null:buildTimeMs(x.level+1),
      prereq: x.level>=MAX_LEVEL?[]:buildPrereq(x.type,x.level+1,b),
      incomeNext: Math.round((x.income||0)*(Math.pow(x.level+1,1.12)-Math.pow(x.level,1.12))),
      count:x.count, maxCopies:x.maxCopies, totalLevel:x.totalLevel,
      highestLevel:x.highestLevel, productionLevel:x.productionLevel,
      canBuildCopy:COPYABLE_TYPES.has(x.type)&&x.level>0&&x.count<MAX_COPIES,
      nextCopySlot:x.count<MAX_COPIES?Math.max(2,x.count+1):null,
      copyCost:COPYABLE_TYPES.has(x.type)&&x.count<MAX_COPIES?copyBuildCost(x.type,Math.max(2,x.count+1)):null,
      copyInstantCost:COPYABLE_TYPES.has(x.type)&&x.count<MAX_COPIES
        ?copyBuildCost(x.type,Math.max(2,x.count+1))+instantPremium(x.type,1):null,
      copies:x.copies.map(c=>{const ci=c.level>=MAX_LEVEL?null:instantUpgradeCost(x.type,c.level);
        return {slot:c.slot,level:c.level,hp:c.hp,maxHp:c.maxHp,plotId:c.plotId,
          nameAr:`${x.ar} ${c.slot}`,nameEn:`${x.en} ${c.slot}`,
          nextCost:c.level>=MAX_LEVEL?null:buildCost(x.type,c.level),
          instantCost:ci?.total??null,instantPremium:ci?.premium??null,
          buildTimeMs:c.level>=MAX_LEVEL?null:buildTimeMs(c.level+1),
          capBlocked:x.type!=='palace'&&c.level>=cap&&c.level<MAX_LEVEL,
          repairCost:c.level&&c.hp<c.maxHp?Math.max(50,Math.round((c.maxHp-c.hp)*0.5)):0};}),
      repairCost: x.level && x.hp < x.maxHp ? Math.max(50, Math.round((x.maxHp-x.hp)*0.5)) : 0 }; }),
    army: Object.keys(UNITS).map(u => { const ws=weaponStats(b,u);
      return { unit:u, ar:UNITS[u].ar, en:UNITS[u].en, icon:UNITS[u].icon, count:army[u],
      cost:UNITS[u].cost, productionCost:productionPrice(u), productionTimeMs:productionTimeMs(u,1,b[ws.facility]?.productionLevel||ws.level), productionLines:b[ws.facility]?.count||0, facilityCount:b[ws.facility]?.count||0, facilityTotalLevel:b[ws.facility]?.totalLevel||0,
      power:UNITS[u].power, effectivePower:ws.power, speed:UNITS[u].speed||0, effectiveSpeed:ws.speed,
      branch:UNITS[u].branch, weaponLevel:ws.level, weaponBonusPct:ws.bonusPct, weaponFacility:ws.facility,
      role:UNITS[u].role||'', roleAr:UNITS[u].roleAr||'', roleEn:UNITS[u].roleEn||'',
      descAr:UNITS[u].descAr||'', descEn:UNITS[u].descEn||'', visual:UNITS[u].visual||u,
      accuracy:ws.accuracy, baseAccuracy:UNITS[u].accuracy||null, rangeKm:UNITS[u].rangeKm||null, defensive:!!UNITS[u].defensive,
      need:UNITS[u].need||null, needLevel:UNITS[u].needLevel||1,
      recipe:recipeFor(u,1,'produce'), shopRecipe:recipeFor(u,1,'shop') }; }),
    radar: radarSummary(b),
    airDefenseUnits:airDefenseState(city,b).current, airDefenseCapacity:airDefenseState(city,b).capacity,
    airDefensePct:Math.round(airDefenseState(city,b).pct*100), defenseSystems:defenseSystems(city,b),
    capacities: caps,
    equipmentUsed: Object.keys(UNITS).reduce((s,u)=>s+army[u]*(UNITS[u].equip||0),0),
  };
  const boosts = activeBoosts(city.id), cmds = commandersOf(city.id);
  view.boosts = boosts.list; view.boostAttack = boosts.attack; view.boostDefense = boosts.defense; view.boostSpeed = boosts.speed;
  { const cfg=packConfig().packs, inv=packInventory(city.id);
    view.boostCards=[25,50,100].map(pct=>({ packId:'boost_attack'+pct, boost:'attack'+pct, percent:pct,
      price:cfg['boost_attack'+pct]?.price??({25:600,50:1200,100:1500}[pct]), owned:inv['boost_attack'+pct]||0,
      active:boosts.attack>=pct }));
    view.speedCards=[25,50,100].map(pct=>({ packId:'speed_attack'+pct, boost:'speed'+pct, percent:pct,
      price:cfg['speed_attack'+pct]?.price??({25:500,50:1000,100:1500}[pct]), owned:inv['speed_attack'+pct]||0,
      active:boosts.speed>=pct }));
    view.defenseCards=[25,50,100].map(pct=>({ packId:'boost_defense'+pct, boost:'defense'+pct, percent:pct,
      price:cfg['boost_defense'+pct]?.price??({25:600,50:1200,100:1500}[pct]), owned:inv['boost_defense'+pct]||0,
      active:boosts.defense>=pct }));
    const pc=packConfig();
    view.readiness={ cost:pc.readinessCost, minutes:pc.readinessMinutes,
      active:(city.defense_ready_until||0)>now(), until:city.defense_ready_until||0 }; }
  view.commanders = cmds.assigned; view.commanderCatalog = cmds.catalog;
  view.airBonus = cmds.airBonus; view.groundBonus = cmds.groundBonus;
  view.rank = rankOf(city.xp||0); view.morale = city.morale ?? 50;
  view.warPower = warPower(city, b, army, boosts, cmds);
  view.league = powerLeague(view.warPower.total, b.palace.level);
  view.position = ensurePosition(city);
  view.coords = coordsOf(view.position);
  view.themeCatalog = Object.entries(CITY_THEMES).map(([id,t])=>({id,...t,
    owned:!t.premium || (JSON.parse(city.owned_themes||'[]').includes(id))}));
  view.ownedThemes = JSON.parse(city.owned_themes||'[]');
  view.palaceDanger=palaceDanger(b); view.finance=financeView(city);
  view.kingInDanger=view.palaceDanger.kingInDanger;
  view.achievements=achievementsOf(city,b,army);
  view.title=view.achievements.title;
  view.defenseTactic=city.defense_tactic||'balanced';
  view.defenseTactics=Object.entries(DEFENSE_TACTICS).map(([id,x])=>({id,ar:x.ar,en:x.en}));
  view.attackPlans=Object.entries(ATTACK_PLANS).map(([id,x])=>({id,ar:x.ar,en:x.en,modes:x.modes}));
  view.palace = { name:city.palace_name||'', style:city.palace_style||'arabic',
    flag:city.palace_flag||'👑', level:b.palace?.level||1, danger:view.palaceDanger,
    styles:Object.entries(PALACE_STYLES).map(([id,x])=>({id,...x})), flags:PALACE_FLAGS };
  view.renameCooldownUntil = (city.last_rename_at||0)+RENAME_COOLDOWN_MS;
  view.cityLevel = b.palace?.level||1; view.maxLevel = MAX_LEVEL;
  view.construction = constructionOf(city.id); view.buildSlots = buildSlots(b);
  view.production = productionOf(city.id);
  view.landPlots = landPlotsOf(city.id,b);
  view.emptyPlots = view.landPlots.filter(x=>x.empty).length;
  view.maxCopies = MAX_COPIES;
  view.dailyProduction = dailyProduction(b,city,army);
  view.productionDiscountPct = packConfig().productionDiscountPct;
  view.instantRatePerHour = packConfig().instantRatePerHour;
  view.defenseReadyUntil = city.defense_ready_until||0;
  view.defenseReady = view.defenseReadyUntil > now();
  view.fuel = city.fuel ?? 100; view.ammo = city.ammo ?? 100;
  const oilEff = b.oil.level && b.oil.maxHp ? Math.max(0,b.oil.hp/b.oil.maxHp) : 0;
  const resBoosts=activeResourceBoosts(city.id);
  const resProd=resourceProduction(b,resBoosts),resStock=resourceStock(city),resCap=resourceCapacity(b);
  const foodUse=foodConsumptionPerHour(city,army);
  view.resources = {
    fuel:view.fuel, ammo:view.ammo, fuelCap:1000, ammoCap:1000,
    stock:resStock, production:resProd, productionPerDay:Object.fromEntries(RESOURCE_KEYS.map(k=>[k,Math.round(resProd[k]*24)])), capacity:resCap,
    catalog:RESOURCE_KEYS.map(k=>({key:k,ar:RESOURCES[k].ar,en:RESOURCES[k].en,icon:RESOURCES[k].icon,
      stock:resStock[k],production:resProd[k],productionPerDay:Math.round(resProd[k]*24),capacity:resCap,
      boostPct:resBoosts[k]||0,boostExpiresAt:(boosts.list.find(x=>x.kind==='res_'+k)||{}).expiresAt||0,
      facilities:RESOURCES[k].facilities.map(([f])=>f),price:packConfig().resourcePrices[k]})),
    foodConsumptionPerHour:foodUse, foodNetPerHour:Math.round((resProd.food-foodUse)*10)/10,
    hungry:resStock.food<=0&&resProd.food<foodUse,
    wealth:resourceWealth(b,city),
    oilLevel:b.oil.level, oilCount:b.oil.count, refineryLevel:b.oil_refinery.level, refineryCount:b.oil_refinery.count,
    oilIncomePerHour:Math.round(BUILDINGS.oil.income*b.oil.productionLevel
      + BUILDINGS.oil_refinery.income*b.oil_refinery.productionLevel),
    fuelPerHour:2+b.oil.productionLevel*3+b.oil_refinery.productionLevel*5,
    ammoPerHour:2+b.tank_factory.productionLevel*2+b.barracks.productionLevel,
    missilesUsed:missileTotal(army), missileCapacity:caps.missiles,
    equipmentUsed:view.equipmentUsed, equipmentCapacity:caps.equipment,
    spyPlanes:army.spy_plane||0, spyCapacity:caps.spyPlanes,
    drones:army.drone||0, droneCapacity:caps.drones,
    fuelStation:{ fuel:view.fuel, fuelCap:1000, oil:resStock.oil,
      fuelPerHour:2+b.oil.productionLevel*3+b.oil_refinery.productionLevel*5, oilLevel:b.oil.level, oilCount:b.oil.count }
  };
  view.weather = weatherToday();
  if (full) {
    view.treasury = city.treasury;
    const cfg = packConfig();
    view.packInventory = packInventory(city.id);
    view.snapshots = snapshotsOf(city.id, cfg);
    view.restoreCooldownUntil = (city.last_restore_at||0) + cfg.restoreCooldownHours*3600e3;
    view.restoreCooldownHours = cfg.restoreCooldownHours;
    view.relocateCooldownUntil = (city.last_relocate_at||0) + cfg.relocateCooldownHours*3600e3;
    view.relocateCooldownHours = cfg.relocateCooldownHours;
    view.snapshotMaxAgeDays = cfg.snapshotMaxAgeDays;
  }
  return view;
}
function notify(userId, text, textEn='', opts={}){
  const kind = opts.kind||'', refId = opts.refId??null;
  const r = db.prepare('INSERT INTO notifications(user_id,text,text_en,kind,ref_id,created_at) VALUES(?,?,?,?,?,?)')
    .run(userId, text, textEn, kind, refId, now());
  sseSend(userId, 'notification', { id:Number(r.lastInsertRowid), text, textEn, kind, refId, createdAt: now() });
}

/* ترقية قواعد موجودة: صفوف وحدات جديدة ومواضع خريطة لكل مدينة */
(function backfillCities(){
  for (const t of Object.keys(BUILDINGS))
    db.prepare('INSERT OR IGNORE INTO buildings(city_id,type,level,hp) SELECT id,?,0,0 FROM cities').run(t);
  for (const u of Object.keys(UNITS))
    db.prepare('INSERT OR IGNORE INTO army(city_id,unit,count) SELECT id,?,0 FROM cities').run(u);
  const missing = db.prepare('SELECT id FROM cities WHERE map_x IS NULL OR map_y IS NULL').all();
  for (const r of missing) { const p = positionFor(r.id);
    db.prepare('UPDATE cities SET map_x=?, map_y=? WHERE id=?').run(p.x, p.y, r.id); }
  /* توسيع العالم مرة واحدة: إحداثيات 1000×1000 القديمة تصبح 10000×10000 بنفس المكان على الكرة */
  const scaled=db.prepare("SELECT value FROM settings WHERE key='world_scale'").get();
  if(!scaled || scaled.value!=='10000'){
    db.prepare('UPDATE cities SET map_x=map_x*10, map_y=map_y*10 WHERE map_x IS NOT NULL AND map_x<=1000 AND map_y<=1000').run();
    db.prepare("INSERT INTO settings(key,value) VALUES('world_scale','10000') ON CONFLICT(key) DO UPDATE SET value='10000'").run();
  }
})();

/* مدن منافسة ذكية NPC: تدافع بخطط، وترد على من يهاجمها إن كان قصره 5+
   (حماية للجدد)، وتتعلم من نتائج المعارك في npc_memory. */
(function seedNpcCities(){
  if(process.env.NPC_CITIES==='0')return;
  const npcs=[
    ['npc_falcon','مدينة الصقر الذكية','#c0392b',6200,3600,8,'anti_air'],
    ['npc_wave','مدينة الموجة الذكية','#0e7490',3000,6200,9,'naval_guard'],
    ['npc_wall','مدينة الجدار الذكية','#4d7c0f',7600,6400,10,'ground_wall'],
    ['npc_sprout','مدينة البرعم الضعيفة','#65a30d',1800,2400,3,'balanced'],
    ['npc_titan','مدينة العملاق الأسطورية','#7c2d12',8600,1800,16,'counterattack'],
    ['npc_rival','دولة المنافس التجريبية','#7c3aed',5000,4700,12,'balanced']];
  for(const [username,name,color,x,y,palaceLv,tactic] of npcs){
    let user=db.prepare('SELECT * FROM users WHERE username=? COLLATE NOCASE').get(username);
    if(!user){
      const r=db.prepare("INSERT INTO users(username,pass_hash,role,created_at,is_npc) VALUES(?,?, 'player',?,1)")
        .run(username,hashPasswordSync(crypto.randomBytes(24).toString('hex')),now());
      user=db.prepare('SELECT * FROM users WHERE id=?').get(Number(r.lastInsertRowid));
    }
    let city=db.prepare('SELECT * FROM cities WHERE user_id=?').get(user.id);
    if(!city){
      const r=db.prepare(`INSERT INTO cities(user_id,name,color,treasury,population,last_income_at,created_at,
        map_x,map_y,xp,morale,fuel,ammo,defense_tactic,palace_name)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(user.id,name,color,250000,30000,now(),now(),x,y,2500,65,500,500,tactic,name);
      city=db.prepare('SELECT * FROM cities WHERE id=?').get(Number(r.lastInsertRowid));
      for(const t of Object.keys(BUILDINGS)){
        const lv=t==='palace'?palaceLv:['residential','market','power','water','barracks','missile_silo',
          'iron_mine','gas_plant','plastic_factory','farms','oil','oil_refinery','food_factory',
          'tank_factory','military_airport','air_defense','naval_base','missile_storage',
          'equipment_storage','radar_north','radar_south','radar_east','radar_west'].includes(t)
          ?Math.max(1,palaceLv-2):0;
        db.prepare('INSERT OR IGNORE INTO buildings(city_id,type,level,hp) VALUES(?,?,?,?)')
          .run(city.id,t,lv,BUILDINGS[t].hp*lv);
      }
      const army={infantry:220,armor:35,tank:24,leopard:10,fighter:14,helicopter:10,drone:8,
        missile:16,tomahawk:6,patrol_boat:6,destroyer:3,patriot:4};
      for(const u of Object.keys(UNITS))
        db.prepare('INSERT OR IGNORE INTO army(city_id,unit,count) VALUES(?,?,?)')
          .run(city.id,u,army[u]||0);
    }
  }
})();

/* مدينة المالك مكتملة المستويات للتجربة — للمالك فقط لا للاعبين */
function ensureOwnerMaxed(user){
  if(!user||user.role!=='owner')return;
  const city=getCityByUser(user.id); if(!city)return;
  /* تعبئة دائمة: حتى لو اكتملت المباني سابقًا يبقى مخزون الهجوم جاهزًا ظاهرًا */
  tx(()=>{
    for(const t of Object.keys(BUILDINGS))
      db.prepare(`INSERT INTO buildings(city_id,type,level,hp) VALUES(?,?,30,?)
        ON CONFLICT(city_id,type) DO UPDATE SET level=30,hp=excluded.hp`)
        .run(city.id,t,BUILDINGS[t].hp*30);
    const army={infantry:2000,armor:300,tank:200,leopard:120,abrams:80,merkava:50,
      fighter:120,rafale:80,typhoon:60,f35:40,b52:20,helicopter:100,spy_plane:20,
      drone:80,missile:200,tomahawk:100,iskander:60,minuteman:20,patriot:100,
      patrol_boat:60,destroyer:30,submarine:20,carrier:5};
    for(const u of Object.keys(UNITS))
      db.prepare(`INSERT INTO army(city_id,unit,count) VALUES(?,?,?)
        ON CONFLICT(city_id,unit) DO UPDATE SET count=MAX(count,excluded.count)`)
        .run(city.id,u,army[u]||50);
    db.prepare(`UPDATE cities SET treasury=MAX(treasury,5000000),
      population=MAX(population,500000),morale=100,fuel=1000,ammo=1000,
      res_iron=MAX(res_iron,50000),res_oil=MAX(res_oil,50000),
      res_gas=MAX(res_gas,50000),res_plastic=MAX(res_plastic,50000),
      res_food=MAX(res_food,50000) WHERE id=?`).run(city.id);
  });
}
/* دولة المنافس التجريبية تتعافى دوريًا ليعيد وليد تجربة الهجوم عليها */
function healRivalState(){
  const user=db.prepare("SELECT * FROM users WHERE username='npc_rival'").get();
  if(!user)return;
  const city=getCityByUser(user.id); if(!city)return;
  tx(()=>{
    for(const t of Object.keys(BUILDINGS)){
      const lv=t==='palace'?12:10;
      db.prepare(`INSERT INTO buildings(city_id,type,level,hp) VALUES(?,?,?,?)
        ON CONFLICT(city_id,type) DO UPDATE SET level=excluded.level,hp=excluded.hp`)
        .run(city.id,t,lv,BUILDINGS[t].hp*lv);
    }
    const army={infantry:600,armor:90,tank:60,light_tank:30,leopard:28,abrams:16,merkava:10,
      fighter:40,rafale:24,typhoon:16,f35:8,b52:6,helicopter:28,drone:24,
      missile:48,tomahawk:24,iskander:14,minuteman:6,patrol_boat:16,destroyer:8,submarine:4,carrier:1,patriot:80};
    for(const u of Object.keys(UNITS))
      db.prepare(`INSERT INTO army(city_id,unit,count) VALUES(?,?,?)
        ON CONFLICT(city_id,unit) DO UPDATE SET count=excluded.count`)
        .run(city.id,u,army[u]||0);
    db.prepare(`UPDATE cities SET treasury=MAX(treasury,300000),morale=80,
      fuel=800,ammo=800,peace_until=0,air_defense_units=NULL,def_anti_air_units=NULL,
      def_anti_missile_units=NULL,def_anti_armor_units=NULL,def_anti_drone_units=NULL,
      def_anti_naval_units=NULL,def_integrated_units=NULL WHERE id=?`).run(city.id);
  });
}
healRivalState();
setInterval(healRivalState,10*60000).unref();

/* ---------- HTTP ---------- */
class HttpError extends Error {
  constructor(status, msg, code=null, params=null){ super(msg); this.status=status; this.code=code; this.params=params; }
}
function sendJson(res, status, obj, extraHeaders={}){
  const body = Buffer.from(JSON.stringify(obj));
  const headers = { 'Content-Type':'application/json; charset=utf-8', 'Vary':'Accept-Encoding', ...extraHeaders };
  if (body.length > 1024 && res._acceptGzip) {
    const gz = zlib.gzipSync(body, { level: 6 });
    if (gz.length < body.length) {
      headers['Content-Encoding'] = 'gzip'; headers['Content-Length'] = gz.length;
      res.writeHead(status, headers); return res.end(gz);
    }
  }
  headers['Content-Length'] = body.length;
  res.writeHead(status, headers); res.end(body);
}
function readBody(req){
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > BODY_LIMIT) { reject(new HttpError(413,'الطلب كبير جدًا','request_too_large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new HttpError(400,'JSON غير صالح','invalid_json')); }
    });
    req.on('error', reject);
  });
}
function clientIp(req){ return TRUST_PROXY ? String(req.headers['x-forwarded-for']||'').split(',')[0].trim() || req.socket.remoteAddress : req.socket.remoteAddress; }
function parseCookies(req){
  const out = {}; for (const part of String(req.headers.cookie||'').split(';')) {
    const i = part.indexOf('='); if (i>0) out[part.slice(0,i).trim()] = decodeURIComponent(part.slice(i+1).trim());
  } return out;
}
/* جلسة موقّعة تصمد بعد إعادة نشر الخطة المجانية (تُمسح قاعدة الجلسات ويُعاد إنشاء
   المالك من متغيرات البيئة، فكان يُطلب الدخول كل مرة). السر من SESSION_SECRET
   أو يُشتق من بيانات المالك في البيئة دون كشفها؛ كلمة المرور لا تُحفظ عند العميل. */
function sessionSecret(){
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const u=process.env.OWNER_USERNAME, pw=process.env.OWNER_PASSWORD;
  if (u && pw) return sha256(`cw-session:${u}:${pw}`);
  if (!sessionSecret._ephemeral) sessionSecret._ephemeral = crypto.randomBytes(32).toString('hex');
  return sessionSecret._ephemeral;
}
function signSession(payload){
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', sessionSecret()).update(body).digest('base64url');
  return `v2.${body}.${sig}`;
}
function verifySessionToken(token){
  const parts = String(token||'').split('.');
  if (parts.length!==3 || parts[0]!=='v2') return null;
  const expected = crypto.createHmac('sha256', sessionSecret()).update(parts[1]).digest('base64url');
  const a=Buffer.from(parts[2]), b=Buffer.from(expected);
  if (a.length!==b.length || !crypto.timingSafeEqual(a,b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1],'base64url').toString('utf8'));
    if (!payload || !payload.un || !(payload.exp>now())) return null;
    return payload;
  } catch { return null; }
}
/* توكن الجلسة: كوكي، أو ترويسة Bearer، أو ?token= (للاتصال الحي SSE).
   داخل إطار المعاينة قد يرفض المتصفح كوكي الطرف الثالث فلا يُعتمد عليه وحده */
function sessionToken(req){
  const c = parseCookies(req).cw_session; if (c) return c;
  const ah = String(req.headers.authorization||'');
  if (ah.startsWith('Bearer ')) { const t = ah.slice(7).trim(); if (t) return t; }
  const xct = String(req.headers['x-cw-token']||'');
  if (xct) return xct;
  try { return new URL(req.url, 'http://localhost').searchParams.get('token') || ''; } catch { return ''; }
}
function authUser(req){
  const token = sessionToken(req); if (!token) return null;
  const payload = verifySessionToken(token);
  if (payload) {
    if (db.prepare('SELECT 1 FROM revoked_sessions WHERE token_hash=?').get(sha256(token))) return null;
    /* خروج صريح من المدينة: الجلسة محفوظة 5 دقائق فقط، بعدها خروج تلقائي نهائي */
    const graceRow = db.prepare('SELECT grace_until FROM sessions WHERE token_hash=?').get(sha256(token));
    if (graceRow && graceRow.grace_until>0 && graceRow.grace_until<now()) {
      db.prepare('DELETE FROM sessions WHERE token_hash=?').run(sha256(token));
      db.prepare('INSERT OR IGNORE INTO revoked_sessions(token_hash,expires_at) VALUES(?,?)')
        .run(sha256(token), now()+REMEMBER_DAYS*86400e3);
      return null;
    }
    const user = db.prepare('SELECT * FROM users WHERE username=? COLLATE NOCASE').get(payload.un);
    if (!user || Number(user.session_epoch||0)!==Number(payload.ep||0)) return null;
    /* أعد إنشاء صف الجلسة بعد إعادة النشر حتى تعمل إعادة المصادقة وغيرها */
    db.prepare('INSERT OR IGNORE INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)')
      .run(sha256(token), user.id, payload.exp);
    return user;
  }
  const row = db.prepare(`SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id
    WHERE s.token_hash=? AND s.expires_at>?`).get(sha256(token), now());
  return row || null;
}
function bannedError(u){
  return new HttpError(403,
    `حسابك محظور${u.ban_reason?`: ${u.ban_reason}`:''} حتى ${new Date(u.banned_until).toLocaleString('ar-SA')}`,
    'account_banned', { reason: u.ban_reason||'', until: u.banned_until });
}
function requireUser(req){
  const u = authUser(req); if (!u) throw new HttpError(401,'سجّل الدخول أولًا','login_required');
  if (u.banned_until > now()) throw bannedError(u);
  /* كلمة مؤقتة من المالك: لا لعب قبل تغييرها (يُسمح فقط بالتغيير/الدخول/الخروج) */
  if (u.must_change_password) {
    const path = String(req.url||'').split('?')[0];
    if (!['/api/auth/change-password','/api/me','/api/logout','/api/session/exit'].includes(path))
      throw new HttpError(403,'غيّر كلمتك المؤقتة أولًا قبل اللعب','password_change_required');
  }
  if (!rateLimit(`u:${u.id}`, Number(process.env.USER_RATE_PER_MIN || 600), 60e3))
    throw new HttpError(429,'طلبات كثيرة، انتظر قليلًا','rate_limited');
  return u;
}

/* ---- أمان: TOTP وقفل دخول وإعادة مصادقة ---- */
const B32='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32Encode(buf){
  let bits=0,value=0,out='';
  for(const byte of buf){value=(value<<8)|byte;bits+=8;
    while(bits>=5){out+=B32[(value>>>(bits-5))&31];bits-=5;}}
  if(bits>0)out+=B32[(value<<(5-bits))&31];
  return out;
}
function base32Decode(str){
  let bits=0,value=0;const out=[];
  for(const ch of String(str).toUpperCase().replace(/[^A-Z2-7]/g,'')){
    value=(value<<5)|B32.indexOf(ch);bits+=5;
    if(bits>=8){out.push((value>>>(bits-8))&255);bits-=8;}
  }
  return Buffer.from(out);
}
function totpCode(secret,at=now()){
  const counter=Math.floor(at/30000);
  const msg=Buffer.alloc(8);msg.writeBigUInt64BE(BigInt(counter));
  const hash=crypto.createHmac('sha1',base32Decode(secret)).update(msg).digest();
  const offset=hash[hash.length-1]&15;
  const code=((hash[offset]&127)<<24)|((hash[offset+1]&255)<<16)
    |((hash[offset+2]&255)<<8)|(hash[offset+3]&255);
  return String(code%1000000).padStart(6,'0');
}
function verifyTotp(user,code){
  if(!user.totp_enabled||!user.totp_secret)return true;
  const clean=String(code||'').trim();
  for(const drift of [-30000,0,30000])
    if(totpCode(user.totp_secret,now()+drift)===clean)return true;
  // رمز استرداد لمرة واحدة
  const hashes=JSON.parse(user.recovery_hashes||'[]');
  const idx=hashes.indexOf(sha256(clean.toUpperCase()));
  if(idx>=0){
    hashes.splice(idx,1);
    db.prepare('UPDATE users SET recovery_hashes=? WHERE id=?')
      .run(JSON.stringify(hashes),user.id);
    return true;
  }
  return false;
}
function securityEvent(userId,event,detail=''){
  try{db.prepare('INSERT INTO security_events(user_id,event,detail,created_at) VALUES(?,?,?,?)')
    .run(userId,event,String(detail).slice(0,300),now());}catch(e){}
}
/* ---- التحقق بخطوتين بالإيميل/الجوال ----
   الإرسال الفعلي يحتاج مزودًا يربطه المالك بمتغيرات البيئة في الاستضافة:
   EMAIL_PROVIDER_URL و/أو SMS_PROVIDER_URL (POST JSON {to,subject,text,code}
   مع ترويسة Authorization: Bearer EMAIL_PROVIDER_KEY / SMS_PROVIDER_KEY إن وُجدت)،
   أو SMTP_HOST كإشارة إعداد قديمة. بلا مزود لا يُدّعى الإرسال ولا يُفعَّل
   التحقق حتى لا يُقفل اللاعب خارج حسابه. ALLOW_DEV_CODES=1 للاختبارات فقط. */
function contactProviderReady(){
  return !!(process.env.EMAIL_PROVIDER_URL||process.env.SMS_PROVIDER_URL
    ||process.env.ALLOW_DEV_CODES==='1');
}
async function sendViaProvider(url,key,payload){
  if(!url)return false;
  try{
    const r=await fetch(url,{method:'POST',
      headers:{'Content-Type':'application/json',
        ...(key?{Authorization:`Bearer ${key}`}:{})},
      body:JSON.stringify(payload),signal:AbortSignal.timeout(8000)});
    return r.ok;
  }catch(e){return false;}
}
async function sendContactCode(user,code,purpose){
  const text=`رمز التحقق للعبة البقاء للأقوى: ${code} (صالح 10 دقائق). لا تشاركه مع أحد.`;
  const jobs=[];
  if(user.email&&user.email_verified!==0)
    jobs.push(sendViaProvider(process.env.EMAIL_PROVIDER_URL,process.env.EMAIL_PROVIDER_KEY,
      {to:user.email,subject:'رمز التحقق — البقاء للأقوى',text,code,purpose}));
  if(user.phone)
    jobs.push(sendViaProvider(process.env.SMS_PROVIDER_URL,process.env.SMS_PROVIDER_KEY,
      {to:user.phone,text,code,purpose}));
  if(!jobs.length)return false;
  const results=await Promise.all(jobs);
  return results.some(Boolean);
}
function maskedContact(user){
  const parts=[];
  if(user.email){const [a,b]=user.email.split('@');
    parts.push(`${(a||'').slice(0,2)}***@${b||''}`);}
  if(user.phone)parts.push(`***${String(user.phone).slice(-3)}`);
  return parts.join(' / ');
}
/* يولّد رمز دخول ويرسله؛ يعيد true إن أُرسل فعلًا أو وضع اختبار */
async function issueLoginCode(user){
  const code=String(crypto.randomInt(100000,1000000));
  db.prepare(`UPDATE users SET login_code_hash=?,login_code_expires=?,
    login_code_attempts=0 WHERE id=?`).run(sha256(code),now()+10*60000,user.id);
  if(process.env.ALLOW_DEV_CODES==='1')return {sent:true,devCode:code};
  const sent=await sendContactCode(user,code,'login');
  securityEvent(user.id,'login_code_sent',sent?'provider_ok':'provider_failed');
  return {sent};
}
function verifyLoginCode(user,code){
  const clean=String(code||'').trim();
  if(!clean||!user.login_code_hash||user.login_code_expires<now())return false;
  if((user.login_code_attempts||0)>=5)return false;
  if(sha256(clean)!==user.login_code_hash){
    db.prepare('UPDATE users SET login_code_attempts=login_code_attempts+1 WHERE id=?')
      .run(user.id);
    return false;
  }
  db.prepare(`UPDATE users SET login_code_hash='',login_code_expires=0,
    login_code_attempts=0 WHERE id=?`).run(user.id);
  return true;
}
/* بوابة الخطوة الثانية عند الدخول/استئناف الجلسة: TOTP و/أو إيميل/جوال.
   ترمي HttpError برمز واضح لتعرض الواجهة حقل الرمز، ولا تُنشأ جلسة قبلها. */
async function requireSecondFactor(user,body){
  if(user.totp_enabled&&user.totp_secret&&!verifyTotp(user,body.totp)){
    securityEvent(user.id,'totp_failed');
    throw new HttpError(401,'رمز تطبيق المصادقة غير صحيح أو مفقود','totp_required');
  }
  if(user.contact_2fa_enabled){
    if(verifyLoginCode(user,body.contactCode))return;
    const {sent,devCode}=await issueLoginCode(user);
    throw new HttpError(401,
      sent?`أُرسل رمز التحقق إلى ${maskedContact(user)} — أدخله ثم اضغط دخول`
          :'تعذر إرسال رمز التحقق الآن (مزود الإيميل/الرسائل غير مربوط أو لا يستجيب) — تواصل مع المالك',
      'contact_code_required',
      {sentTo:maskedContact(user),providerReady:contactProviderReady(),
       ...(devCode?{devCode}:{})});
  }
}
function requireReauth(req,user){
  if(!user.totp_enabled&&process.env.OWNER_REAUTH!=='1')return;
  const token=sessionToken(req);
  const session=token?db.prepare('SELECT reauth_until FROM sessions WHERE token_hash=?')
    .get(sha256(token)):null;
  if(!session||session.reauth_until<now())
    throw new HttpError(403,'أعد المصادقة قبل هذه العملية الحساسة','reauth_required');
}
/* إعادة مصادقة إلزامية دائمًا للعمليات الأشد حساسية (فك قلعة/كلمة مؤقتة):
   حتى لو لم يفعّل المالك التحقق بخطوتين، يلزمه تأكيد كلمته خلال آخر 10 دقائق. */
function requireFreshReauth(req){
  const token=sessionToken(req);
  const session=token?db.prepare('SELECT reauth_until FROM sessions WHERE token_hash=?')
    .get(sha256(token)):null;
  if(!session||session.reauth_until<now())
    throw new HttpError(403,'أعد المصادقة بكلمة مرور المالك قبل هذه العملية الحساسة','reauth_required');
}
function requireOwner(req){ const u = requireUser(req); if (u.role !== 'owner') throw new HttpError(403,'للمالك فقط','owner_only'); return u; }
function startSession(res, userId, remember){
  const user = db.prepare('SELECT id,username,session_epoch FROM users WHERE id=?').get(userId);
  const days = remember ? REMEMBER_DAYS : SESSION_DAYS;
  const exp = now()+days*86400e3;
  const token = signSession({ un:user.username, ep:Number(user.session_epoch||0),
    exp, rem:remember?1:0, jti:crypto.randomBytes(12).toString('hex') });
  db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(sha256(token), userId, exp);
  const secureEnv = process.env.COOKIE_SECURE === '1';
  const secure = secureEnv ? '; Secure' : '';
  /* مع Secure نستخدم SameSite=None لتعمل الجلسة داخل الإطارات الخارجية قدر الإمكان،
     والتوكن المُعاد في جسم الرد بديل كامل عند منع كوكي الطرف الثالث */
  const sameSite = secureEnv ? 'None' : 'Lax';
  res.setHeader('Set-Cookie', `cw_session=${token}; HttpOnly; Path=/; SameSite=${sameSite}; Max-Age=${days*86400}; Expires=${new Date(exp).toUTCString()}${secure}`);
  return { days, token };
}
function publicUser(u){ return { id:u.id, username:u.username, role:u.role, lang:u.lang||'ar', mutedUntil:u.muted_until, createdAt:u.created_at, mustChangePassword:!!u.must_change_password }; }
function paymentLinks(){
  const row = db.prepare("SELECT value FROM settings WHERE key='payment_links'").get();
  try { return row ? JSON.parse(row.value) : {}; } catch { return {}; }
}

/* ---------- باقات إعادة المدينة واللقطات ---------- */
function packConfig(){
  const row = db.prepare("SELECT value FROM settings WHERE key='pack_config'").get();
  let saved = {}; try { saved = row ? JSON.parse(row.value) : {}; } catch { saved = {}; }
  const packs = {};
  for (const [id,p] of Object.entries(GAME_PACKS)) {
    const s = saved.packs?.[id] || {};
    packs[id] = { id, kind:p.kind, percent:p.percent||null, resource:p.resource||null, days:p.days||null, icon:p.icon,
      price: Number.isInteger(s.price) && s.price>=0 ? s.price : p.price,
      ar: cleanText(s.ar||'',60) || p.ar, en: cleanText(s.en||'',60) || p.en,
      descAr: cleanText(s.descAr||'',160) || p.descAr, descEn: cleanText(s.descEn||'',160) || p.descEn,
      enabled: s.enabled !== false };
  }
  return { packs,
    restoreCooldownHours: Math.min(720, Math.max(0, Number(saved.restoreCooldownHours ?? 24))),
    relocateCooldownHours: Math.min(720, Math.max(0, Number(saved.relocateCooldownHours ?? 24))),
    snapshotMaxAgeDays: Math.min(90, Math.max(1, Number(saved.snapshotMaxAgeDays ?? 7))),
    readinessMinutes: Math.min(1440, Math.max(1, Number(saved.readinessMinutes ?? 30))),
    readinessCost: Math.min(1000000, Math.max(0, Number(saved.readinessCost ?? 300))),
    instantRatePerHour: Math.min(100000, Math.max(0, Number(saved.instantRatePerHour ?? 25))),
    productionDiscountPct: Math.min(90, Math.max(0, Number(saved.productionDiscountPct ?? 30))),
    resourcePrices: Object.fromEntries(RESOURCE_KEYS.map(k=>[k,
      Math.min(1000000,Math.max(0,Number(saved.resourcePrices?.[k] ?? RESOURCES[k].price)))])) };
}
function grantPack(cityId,packId,count=1){
  db.prepare(`INSERT INTO city_pack_inventory(city_id,pack_id,count) VALUES(?,?,?)
    ON CONFLICT(city_id,pack_id) DO UPDATE SET count=count+excluded.count`)
    .run(cityId,packId,count);
}
function packInventory(cityId){
  const rows = db.prepare('SELECT pack_id,count FROM city_pack_inventory WHERE city_id=?').all(cityId);
  const inv = {}; for (const id of Object.keys(GAME_PACKS)) inv[id]=0;
  for (const r of rows) inv[r.pack_id]=r.count;
  return inv;
}
function captureSnapshot(city, kind, attackerName=''){
  const b = buildingsOf(city.id), army = armyOf(city.id);
  const buildings = {}; let hpSum=0, maxSum=0;
  for (const t of Object.keys(BUILDINGS)) {
    buildings[t] = { level:b[t].level, hp:b[t].hp,
      copies:b[t].copies.filter(c=>c.slot>1).map(c=>({slot:c.slot,level:c.level,hp:c.hp,plotId:c.plotId})) };
    for(const c of b[t].copies)if(c.level){hpSum+=c.hp;maxSum+=c.maxHp;}
  }
  const state = { buildings, army, population:city.population,
    fuel:city.fuel??100, ammo:city.ammo??100, morale:city.morale??50,
    resources:resourceStock(city),
    treasury:city.treasury /* للعرض فقط — لا يُستعاد حتى لا تتضاعف الغنائم */ };
  const integrity = maxSum ? Math.round(hpSum/maxSum*100) : 100;
  const r = db.prepare(`INSERT INTO city_snapshots(city_id,kind,attacker_name,state,integrity_pct,created_at)
    VALUES(?,?,?,?,?,?)`).run(city.id, kind, attackerName, JSON.stringify(state), integrity, now());
  // حدود تخزين: الاحتفاظ بأحدث عدد محدد من كل نوع فقط
  db.prepare(`DELETE FROM city_snapshots WHERE city_id=? AND kind=? AND id NOT IN
    (SELECT id FROM city_snapshots WHERE city_id=? AND kind=? ORDER BY id DESC LIMIT ?)`)
    .run(city.id, kind, city.id, kind, SNAPSHOT_KEEP[kind]||5);
  return Number(r.lastInsertRowid);
}
function snapshotView(row, cfg){
  const maxAgeMs = cfg.snapshotMaxAgeDays*86400e3;
  return { id:row.id, kind:row.kind, attackerName:row.attacker_name,
    integrityPct:row.integrity_pct, createdAt:row.created_at,
    used: !!row.used_at, restoredPack: row.restored_pack||null,
    expired: now()-row.created_at > maxAgeMs };
}
function snapshotsOf(cityId, cfg){
  return db.prepare('SELECT * FROM city_snapshots WHERE city_id=? ORDER BY id DESC LIMIT 20')
    .all(cityId).map(r=>snapshotView(r,cfg));
}
/* حساب الاستعادة: نسبة من الخسارة، بسقف 90٪ من حالة اللقطة، دون إنقاص أي قيمة حالية أعلى */
function restorePlan(city, snapRow, percent){
  const state = JSON.parse(snapRow.state);
  const f = percent/100, capF = RESTORE_CAP_PCT/100;
  const lift = (cur, snap) => {
    if (snap <= cur) return cur;
    /* تستعيد نسبة من الخسارة الفعلية (معدات مفقودة) ولا تصل أبدًا إلى 100٪ من اللقطة */
    const target = cur + Math.ceil((snap-cur)*f);
    const cap = snap-1; /* أبدًا لا عودة كاملة إلى حالة اللقطة */
    return Math.min(target, Math.max(cur,cap));
  };
  const b = buildingsOf(city.id), army = armyOf(city.id);
  const plan = { buildings:{}, army:{}, population:city.population,
    fuel:city.fuel??100, ammo:city.ammo??100, morale:city.morale??50,
    hpBefore:0, hpAfter:0, hpSnapshot:0, armyBefore:0, armyAfter:0 };
  for (const t of Object.keys(BUILDINGS)) {
    const snapHp = state.buildings[t]?.hp || 0;
    const newHp = b[t].level ? Math.min(b[t].maxHp,lift(b[t].hp, snapHp)) : b[t].hp;
    plan.buildings[t] = newHp;
    plan.hpBefore += b[t].hp; plan.hpAfter += newHp; plan.hpSnapshot += snapHp;
    plan.copies=plan.copies||{};
    for(const sc of (state.buildings[t]?.copies||[])){
      const cur=b[t].copies.find(c=>c.slot===sc.slot);
      if(!cur)continue;
      const lifted=cur.level?Math.min(cur.maxHp,lift(cur.hp,sc.hp||0)):cur.hp;
      plan.copies[`${t}:${sc.slot}`]=lifted;
      plan.hpBefore+=cur.hp;plan.hpAfter+=lifted;plan.hpSnapshot+=sc.hp||0;
    }
  }
  for (const u of Object.keys(UNITS)) {
    plan.army[u] = lift(army[u], state.army[u]||0);
    plan.armyBefore += army[u]; plan.armyAfter += plan.army[u];
  }
  plan.population = lift(city.population, state.population||city.population);
  plan.fuel = Math.min(1000, lift(plan.fuel, state.fuel??plan.fuel));
  plan.ammo = Math.min(1000, lift(plan.ammo, state.ammo??plan.ammo));
  plan.morale = Math.min(100, lift(plan.morale, state.morale??plan.morale));
  plan.resources={};
  for(const key of RESOURCE_KEYS)
    plan.resources[key]=lift(resourceStock(city)[key], state.resources?.[key]??resourceStock(city)[key]);
  plan.hasBenefit = plan.hpAfter>plan.hpBefore || plan.armyAfter>plan.armyBefore
    || plan.population>city.population || plan.fuel>(city.fuel??100)
    || plan.ammo>(city.ammo??100) || plan.morale>(city.morale??50)
    || RESOURCE_KEYS.some(k=>plan.resources[k]>resourceStock(city)[k]);
  plan.integrityBefore = plan.hpSnapshot ? Math.round(plan.hpBefore/plan.hpSnapshot*100) : 100;
  plan.integrityAfter = plan.hpSnapshot ? Math.round(plan.hpAfter/plan.hpSnapshot*100) : 100;
  return plan;
}
function applyRestore(city, snapRow, packId, percent){
  const plan = restorePlan(city, snapRow, percent);
  if (!plan.hasBenefit) throw new HttpError(409,
    'لا يوجد ما يمكن استعادته من هذه اللقطة بهذه الباقة (المدينة عند 90٪ أو أكثر من حالتها قبل القصف)',
    'restore_no_benefit');
  for (const t of Object.keys(BUILDINGS))
    db.prepare('UPDATE buildings SET hp=? WHERE city_id=? AND type=?').run(plan.buildings[t], city.id, t);
  for(const [key,hp] of Object.entries(plan.copies||{})){
    const [type,slot]=key.split(':');
    db.prepare('UPDATE facility_copies SET hp=? WHERE city_id=? AND type=? AND slot=?')
      .run(hp,city.id,type,Number(slot));
  }
  for (const u of Object.keys(UNITS))
    db.prepare('UPDATE army SET count=? WHERE city_id=? AND unit=?').run(plan.army[u], city.id, u);
  db.prepare(`UPDATE cities SET population=?, fuel=?, ammo=?, morale=?, last_restore_at=?,
    res_iron=?,res_oil=?,res_gas=?,res_plastic=?,res_food=? WHERE id=?`)
    .run(plan.population, plan.fuel, plan.ammo, plan.morale, now(),
      plan.resources.iron,plan.resources.oil,plan.resources.gas,
      plan.resources.plastic,plan.resources.food, city.id);
  db.prepare('UPDATE city_snapshots SET used_at=?, restored_pack=? WHERE id=?').run(now(), packId, snapRow.id);
  return plan;
}

const routes = [];
function route(method, pattern, handler){ routes.push({ method, parts: pattern.split('/').filter(Boolean), handler }); }

let healthCache = { at:0, data:null };
route('GET','/api/health', async (req,res)=>{
  if (now() - healthCache.at > 5000) {
    healthCache = { at: now(), data: {
      users: db.prepare('SELECT COUNT(*) c FROM users').get().c,
      cities: db.prepare('SELECT COUNT(*) c FROM cities').get().c } };
  }
  sendJson(res,200,{ ok:true, time:now(), ...healthCache.data,
    online: sseClients.size, sseConnections: sseTotal,
    uptimeSec: Math.floor(process.uptime()),
    rssMb: Math.round(process.memoryUsage().rss/1048576) });
});

route('POST','/api/setup-owner', async (req,res)=>{
  const body = await readBody(req);
  const setupToken = process.env.SETUP_TOKEN;
  if (!setupToken) throw new HttpError(403,'رمز الإعداد غير مفعّل','setup_disabled');
  if (db.prepare("SELECT COUNT(*) c FROM users WHERE role='owner'").get().c > 0) throw new HttpError(409,'يوجد مالك بالفعل','owner_exists');
  if (!crypto.timingSafeEqual(Buffer.from(sha256(String(body.token||''))), Buffer.from(sha256(setupToken)))) throw new HttpError(403,'رمز إعداد غير صحيح','setup_token_invalid');
  const username = cleanText(body.username, 24), password = String(body.password||'');
  if (!/^[\p{L}\p{N}_.-]{3,24}$/u.test(username)) throw new HttpError(400,'اسم مستخدم غير صالح','username_invalid');
  if (password.length < 8) throw new HttpError(400,'كلمة المرور 8 أحرف على الأقل','password_short');
  const r = db.prepare('INSERT INTO users(username,pass_hash,role,created_at) VALUES(?,?,?,?)').run(username, await hashPassword(password), 'owner', now());
  const sess=startSession(res, Number(r.lastInsertRowid), body.remember!==false);
  sendJson(res,201,{ user:{ id:Number(r.lastInsertRowid), username, role:'owner' }, token:sess.token });
});

route('POST','/api/register', async (req,res)=>{
  if (!rateLimit(`reg:${clientIp(req)}`, Number(process.env.REGISTER_LIMIT_PER_HOUR||1000), 3600e3)) throw new HttpError(429,'محاولات كثيرة','rate_limited');
  const body = await readBody(req);
  const username = cleanText(body.username, 24), password = String(body.password||'');
  if (!/^[\p{L}\p{N}_.-]{3,24}$/u.test(username)) throw new HttpError(400,'اسم المستخدم 3-24 حرفًا/رقمًا','username_invalid');
  if (password.length < 10 || password.length > 128) throw new HttpError(400,'كلمة المرور 10-128 حرفًا على الأقل لحماية حسابك','password_invalid');
  if (db.prepare('SELECT id FROM users WHERE username=? COLLATE NOCASE').get(username)) throw new HttpError(409,'اسم المستخدم مستخدم','username_taken');
  const lang = body.lang === 'en' ? 'en' : 'ar';
  const r = db.prepare('INSERT INTO users(username,pass_hash,role,lang,created_at,last_seen_public_id) VALUES(?,?,?,?,?,(SELECT COALESCE(MAX(id),0) FROM messages WHERE recipient_id IS NULL))').run(username, await hashPassword(password), 'player', lang, now());
  const id = Number(r.lastInsertRowid); const sess=startSession(res, id, body.remember!==false);
  sendJson(res,201,{ user:{ id, username, role:'player', lang }, token:sess.token });
});
route('POST','/api/login', async (req,res)=>{
  const body = await readBody(req);
  const username = cleanText(body.username, 24);
  if (!rateLimit(`login:${clientIp(req)}:${username.toLowerCase()}`, 10, 600e3)) throw new HttpError(429,'محاولات دخول كثيرة، انتظر 10 دقائق','login_rate_limited');
  const u = db.prepare('SELECT * FROM users WHERE username=? COLLATE NOCASE').get(username);
  if (u && u.locked_until > now()) throw new HttpError(423,
    'الحساب مقفل مؤقتًا بعد محاولات فاشلة، انتظر قليلًا','account_locked',
    {until:u.locked_until});
  if (!u || !(await verifyPassword(String(body.password||''), u.pass_hash))) {
    if(u){
      const fails=(u.failed_logins||0)+1;
      db.prepare('UPDATE users SET failed_logins=?,locked_until=? WHERE id=?')
        .run(fails,fails>=5?now()+15*60000:0,u.id);
      securityEvent(u.id,'login_failed',`fails=${fails}`);
      if(u.role==='owner')notify(u.id,'🚨 محاولة دخول فاشلة لحساب المالك',
        '🚨 Failed login attempt on the owner account');
    }
    throw new HttpError(401,'بيانات الدخول غير صحيحة','login_invalid');
  }
  if (u.must_change_password && u.temp_password_expires_at && u.temp_password_expires_at < now())
    throw new HttpError(401,'انتهت صلاحية الكلمة المؤقتة — اطلب من المالك كلمة مؤقتة جديدة','temp_password_expired');
  await requireSecondFactor(u,body);
  db.prepare('UPDATE users SET failed_logins=0,locked_until=0 WHERE id=?').run(u.id);
  securityEvent(u.id,'login_success');
  if (u.banned_until > now()) throw bannedError(u);
  const sess=startSession(res, u.id, body.remember!==false); sendJson(res,200,{ user: publicUser(u), sessionDays:sess.days, token:sess.token, mustChangePassword:!!u.must_change_password });
});
route('POST','/api/logout', async (req,res)=>{
  const token = sessionToken(req);
  if (token) { db.prepare('DELETE FROM sessions WHERE token_hash=?').run(sha256(token));
    db.prepare('INSERT OR IGNORE INTO revoked_sessions(token_hash,expires_at) VALUES(?,?)')
      .run(sha256(token), now()+REMEMBER_DAYS*86400e3); }
  res.setHeader('Set-Cookie','cw_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0');
  sendJson(res,200,{ ok:true });
});
/* حالة الجلسة المحفوظة عند فتح التطبيق: خفيفة بلا تحميل مدينة،
   ولا تُدخل اللاعب — الدخول فقط بضغط زر «دخول» (استئناف صريح). */
route('GET','/api/session/status', async (req,res)=>{
  const u=authUser(req);
  sendJson(res,200,{saved:!!u,username:u?u.username:'',
    secondFactor:!!u&&(!!u.totp_enabled||!!u.contact_2fa_enabled)});
});
route('POST','/api/session/resume', async (req,res)=>{
  const body=await readBody(req);
  const u=authUser(req);
  if(!u)throw new HttpError(401,'لا جلسة محفوظة — أدخل كلمة المرور','login_required');
  if(u.banned_until>now())throw bannedError(u);
  if(body.username&&String(body.username).trim().toLowerCase()!==u.username.toLowerCase())
    throw new HttpError(401,'اسم المستخدم لا يطابق الجلسة المحفوظة — أدخل كلمة المرور','login_required');
  await requireSecondFactor(u,body);
  const oldToken=sessionToken(req);
  if(oldToken)db.prepare('UPDATE sessions SET grace_until=0 WHERE token_hash=?').run(sha256(oldToken));
  securityEvent(u.id,'session_resumed');
  /* تجديد متدحرج: كل دخول بالجلسة المحفوظة يمدّدها 180 يومًا فتصمد بعد
     إغلاق التطبيق وإعادة فتحه مرارًا دون إعادة كتابة كلمة المرور */
  const sess=startSession(res,u.id,true);
  sendJson(res,200,{user:publicUser(u),resumed:true,sessionDays:sess.days,token:sess.token,mustChangePassword:!!u.must_change_password});
});
/* خروج صريح من المدينة بزر الرجوع: تُحفظ الجلسة 5 دقائق للعودة بضغط «دخول»
   دون كلمة مرور، وبعدها يُلغى تسجيل الدخول تلقائيًا (يفرضه authUser). */
route('POST','/api/session/exit', async (req,res)=>{
  const u=requireUser(req);
  const token=sessionToken(req);
  const graceUntil=now()+5*60000;
  db.prepare('INSERT OR IGNORE INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)')
    .run(sha256(token),u.id,now()+REMEMBER_DAYS*86400e3);
  db.prepare('UPDATE sessions SET grace_until=? WHERE token_hash=?').run(graceUntil,sha256(token));
  securityEvent(u.id,'session_exit_grace');
  sendJson(res,200,{ok:true,graceUntil,graceMinutes:5});
});
route('GET','/api/me', async (req,res)=>{
  processDueAttacks();
  const u = requireUser(req); ensureOwnerMaxed(u); let city = getCityByUser(u.id);
  /* اسم الدولة محفوظ: عاصمة المالك تُنشأ تلقائيًا بالاسم المحفوظ/بيئة النشر
     فلا يُطلب كتابته عند كل دخول أو بعد إعادة نشر الخطة المجانية */
  if (!city && u.role==='owner') {
    const saved = db.prepare('SELECT state_name FROM users WHERE id=?').get(u.id)?.state_name;
    const name = validCityName(saved) || validCityName(process.env.OWNER_STATE_NAME) || 'عاصمة المالك';
    const r = db.prepare('INSERT INTO cities(user_id,name,color,treasury,last_income_at,created_at) VALUES(?,?,?,?,?,?)')
      .run(u.id,name,'#2471a3',60000,now(),now());
    const id = Number(r.lastInsertRowid);
    const insB = db.prepare('INSERT INTO buildings(city_id,type,level,hp) VALUES(?,?,?,?)');
    for (const t of Object.keys(BUILDINGS)) insB.run(id,t,1,BUILDINGS[t].hp);
    const insA = db.prepare('INSERT INTO army(city_id,unit,count) VALUES(?,?,?)');
    for (const un of Object.keys(UNITS)) insA.run(id,un,0);
    const pos = positionFor(id);
    db.prepare('UPDATE cities SET map_x=?, map_y=? WHERE id=?').run(pos.x,pos.y,id);
    db.prepare('UPDATE users SET state_name=? WHERE id=?').run(name,u.id);
    ensureOwnerMaxed(u); city = getCityByUser(u.id);
  }
  if (city) {
    processConstructions(city.id);processProductions(city.id);
    city = accrue(getCityByUser(u.id));
    // لقطة دورية يومية كحد أقصى (استعلام مفهرس واحد)
    const lastPeriodic = db.prepare("SELECT MAX(created_at) m FROM city_snapshots WHERE city_id=? AND kind='periodic'").get(city.id).m;
    if (!lastPeriodic || now()-lastPeriodic > 86400e3) captureSnapshot(city, 'periodic');
  }
  sendJson(res,200,{ user: publicUser(u), stateName: city?.name || db.prepare('SELECT state_name FROM users WHERE id=?').get(u.id)?.state_name || '', city: city ? cityView(city,{full:true}) : null,
    unread: db.prepare(`SELECT COUNT(*) c FROM notifications WHERE user_id=? AND is_read=0
          AND kind NOT IN ('radar','battle','hit','hit_blocked','attack_inbound')
          AND id NOT IN (SELECT item_id FROM favorites WHERE user_id=? AND kind='notification')`).get(u.id,u.id).c
      + db.prepare(`SELECT COUNT(*) c FROM messages WHERE recipient_id=? AND is_read=0
          AND id NOT IN (SELECT message_id FROM hidden_messages WHERE user_id=?)
          AND id NOT IN (SELECT item_id FROM favorites WHERE user_id=? AND kind='message')`).get(u.id,u.id,u.id).c,
    rewardsPending: (()=>{const c=getCityByUser(u.id);
      return c?pendingRewards(u,c).length:0;})(),
    /* عدّاد لكل تبويب: يعرف اللاعب أين الجديد بالضبط */
    unreadCounts: (()=>{const c=getCityByUser(u.id);
      const seen=db.prepare('SELECT last_seen_battle_id v FROM users WHERE id=?').get(u.id)?.v||0;
      const privateMessages=db.prepare(`SELECT COUNT(*) c FROM messages WHERE recipient_id=? AND is_read=0
          AND id NOT IN (SELECT message_id FROM hidden_messages WHERE user_id=?)
          AND id NOT IN (SELECT item_id FROM favorites WHERE user_id=? AND kind='message')`).get(u.id,u.id,u.id).c;
      const publicChat=db.prepare(`SELECT COUNT(*) c FROM messages WHERE recipient_id IS NULL
          AND sender_id<>? AND id>(SELECT last_seen_public_id FROM users WHERE id=?)
          AND id NOT IN (SELECT message_id FROM hidden_messages WHERE user_id=?)
          AND id NOT IN (SELECT item_id FROM favorites WHERE user_id=? AND kind='message')`).get(u.id,u.id,u.id,u.id).c;
      return {
        /* التفرقة واضحة: جماعية وحدها وخاصة وحدها، وmessages مجموعهما لتبويب الرسائل */
        publicChat, privateMessages, messages: publicChat+privateMessages,
        notifications: db.prepare(`SELECT COUNT(*) c FROM notifications WHERE user_id=? AND is_read=0
          AND kind NOT IN ('radar','battle','hit','hit_blocked','attack_inbound')
          AND id NOT IN (SELECT item_id FROM favorites WHERE user_id=? AND kind='notification')`).get(u.id,u.id).c,
        /* المفضلة: جديدها المنقول إليها قبل فتحه */
        favorites: db.prepare(`SELECT
          (SELECT COUNT(*) FROM favorites f JOIN notifications n ON n.id=f.item_id
             WHERE f.user_id=? AND f.kind='notification' AND n.is_read=0)
          +(SELECT COUNT(*) FROM favorites f JOIN battles b ON b.id=f.item_id
             WHERE f.user_id=? AND f.kind='battle'
               AND b.id NOT IN (SELECT battle_id FROM read_battles WHERE user_id=?))
          +(SELECT COUNT(*) FROM favorites f JOIN messages m ON m.id=f.item_id
             WHERE f.user_id=? AND f.kind='message' AND m.recipient_id=? AND m.is_read=0) c`)
          .get(u.id,u.id,u.id,u.id,u.id).c,
        rewards: c?pendingRewards(u,c).length:0,
        /* التقارير: مكتملة غير مقروءة + جارية (هجوم منه أو عليه رصده راداره)
           غير مقروءة، فيظهر العدّاد ١ فور الانطلاق/الرصد لا عند الوصول فقط */
        battles: c?(db.prepare(`SELECT COUNT(*) c FROM battles WHERE (attacker_city=? OR defender_city=?)
            AND id NOT IN (SELECT battle_id FROM hidden_battles WHERE user_id=?)
            AND id NOT IN (SELECT item_id FROM favorites WHERE user_id=? AND kind='battle')
            AND id NOT IN (SELECT battle_id FROM read_battles WHERE user_id=?)`)
          .get(c.id,c.id,u.id,u.id,u.id).c
          + db.prepare(`SELECT COUNT(*) c FROM attacks WHERE status='inbound'
            AND (attacker_city=? OR (defender_city=? AND detected_at>0))
            AND id NOT IN (SELECT attack_id FROM read_attacks WHERE user_id=?)`)
          .get(c.id,c.id,u.id).c):0 };})() });
});

route('POST','/api/me/lang', async (req,res)=>{
  const u = requireUser(req); const body = await readBody(req);
  const lang = body.lang === 'en' ? 'en' : 'ar';
  db.prepare('UPDATE users SET lang=? WHERE id=?').run(lang, u.id);
  sendJson(res,200,{ ok:true, lang });
});
route('POST','/api/city', async (req,res)=>{
  const u = requireUser(req); const body = await readBody(req);
  if (getCityByUser(u.id)) throw new HttpError(409,'لديك مدينة بالفعل','city_exists');
  const name = validCityName(body.name); if (!name) throw new HttpError(400,'اسم مدينة غير صالح: 2-32 حرفًا دون روابط أو ألفاظ مسيئة','city_name_invalid');
  const theme = CITY_THEMES[body.theme] && !CITY_THEMES[body.theme].premium ? body.theme : 'dubai';
  const color = /^#[0-9a-f]{6}$/i.test(body.color||'') ? body.color : '#2471a3';
  const city = tx(()=>{
    const r = db.prepare('INSERT INTO cities(user_id,name,color,treasury,last_income_at,created_at) VALUES(?,?,?,?,?,?)').run(u.id,name,color,60000,now(),now());
    const id = Number(r.lastInsertRowid);
    const insB = db.prepare('INSERT INTO buildings(city_id,type,level,hp) VALUES(?,?,?,?)');
    const start = { palace:1, residential:1, market:1, power:1, water:1, barracks:1, missile_silo:1,
      iron_mine:1, gas_plant:1, plastic_factory:1, farms:1 };
    for (const t of Object.keys(BUILDINGS)) { const lv = start[t]||0; insB.run(id,t,lv, lv?BUILDINGS[t].hp:0); }
    const insA = db.prepare('INSERT INTO army(city_id,unit,count) VALUES(?,?,?)');
    const startArmy = { infantry:50, tank:2, armor:4, helicopter:0, fighter:0, missile:5 };
    for (const un of Object.keys(UNITS)) insA.run(id,un,startArmy[un]||0);
    const pos = positionFor(id);
    db.prepare('UPDATE cities SET map_x=?, map_y=?, theme=? WHERE id=?').run(pos.x, pos.y, theme, id);
    return db.prepare('SELECT * FROM cities WHERE id=?').get(id);
  });
  db.prepare('UPDATE users SET state_name=? WHERE id=?').run(name,u.id);
  ensureOwnerMaxed(u);
  sendJson(res,201,{ city: cityView(getCityByUser(u.id),{full:true}) });
});

function myCity(req){ const u = requireUser(req); let c = getCityByUser(u.id); if(!c) throw new HttpError(400,'أنشئ مدينتك أولًا','create_city_first'); processConstructions(c.id); processProductions(c.id); c=getCityByUser(u.id); return { u, city: accrue(c) }; }

/* 3.6.59 ببلاغ وليد: بعد كل تحديث يفقد ما اشتراه في الحقيبة وتختفي مسيرة
   الجيش. السبب بصدق: خطة Render المجانية بلا قرص دائم، فإعادة النشر تمسح
   قاعدة البيانات كلها. تقليل الفقد قدر الإمكان دون وعد كاذب: نسخة احتياطية
   موقّعة من الخادم (سرّها من متغيرات البيئة فيصمد بعد إعادة النشر) تُحفظ على
   جوال اللاعب وتُستعاد تلقائيًا إن أُعيد إنشاء حسابه بنفس اسم المستخدم بعد
   المسح: بطاقات الحقيبة والجيش (ومعه قوات المسيرة والقواعد فتعود للجيش بدل
   أن تختفي) والخزينة والموارد ومستويات المباني، بدمج الأعلى فقط فلا تتضاعف.
   ما لا يصمد: الحساب نفسه والرسائل والتقارير والمسيرة الجارية كمسيرة،
   والحفظ الدائم الكامل يحتاج استضافة بقرص دائم. */
function backupPayload(u,city){
  const b=buildingsOf(city.id), army={...armyOf(city.id)};
  const addForces=f=>{try{for(const [un,n] of Object.entries(JSON.parse(f||'{}')))
    if(UNITS[un])army[un]=(army[un]||0)+Math.max(0,Math.floor(Number(n)||0));}catch{}};
  for(const a of db.prepare(`SELECT forces FROM attacks WHERE attacker_city=?
      AND (status='inbound' OR (return_arrive_at>? AND returned_at=0))`).all(city.id,now()))
    addForces(a.forces); /* قوات المسيرة تعود للجيش عند الاستعادة بدل أن تختفي */
  for(const bs of db.prepare('SELECT garrison FROM military_bases WHERE city_id=?').all(city.id))
    addForces(bs.garrison);
  const buildings={};
  for(const t of Object.keys(BUILDINGS))
    buildings[t]={level:b[t].level,copies:b[t].copies.filter(c=>c.slot>1).map(c=>({slot:c.slot,level:c.level}))};
  return {v:1,un:u.username,issuedAt:now(),name:city.name,color:city.color,
    treasury:city.treasury,population:city.population,xp:city.xp||0,morale:city.morale??50,
    fuel:city.fuel??100,ammo:city.ammo??100,resources:resourceStock(city),
    packs:packInventory(city.id),army,buildings,
    ownedThemes:(()=>{try{return JSON.parse(city.owned_themes||'[]');}catch{return[];}})()};
}
function signBackup(payload){
  const body=Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig=crypto.createHmac('sha256',sessionSecret()).update('cw-backup:'+body).digest('base64url');
  return `bk1.${body}.${sig}`;
}
route('GET','/api/backup/snapshot', async (req,res)=>{
  const {u,city}=myCity(req);
  sendJson(res,200,{backupToken:signBackup(backupPayload(u,city)),issuedAt:now()});
});
route('POST','/api/backup/restore', async (req,res)=>{
  const {u,city}=myCity(req); const body=await readBody(req);
  const parts=String(body.token||'').split('.');
  if(parts.length!==3||parts[0]!=='bk1') throw new HttpError(400,'نسخة احتياطية غير صالحة','backup_invalid');
  const expected=crypto.createHmac('sha256',sessionSecret()).update('cw-backup:'+parts[1]).digest('base64url');
  const a=Buffer.from(parts[2]),bb=Buffer.from(expected);
  if(a.length!==bb.length||!crypto.timingSafeEqual(a,bb))
    throw new HttpError(400,'نسخة احتياطية غير صالحة','backup_invalid');
  let snap; try{snap=JSON.parse(Buffer.from(parts[1],'base64url').toString('utf8'));}
  catch{throw new HttpError(400,'نسخة احتياطية غير صالحة','backup_invalid');}
  if(!snap||snap.v!==1||String(snap.un||'').toLowerCase()!==u.username.toLowerCase())
    throw new HttpError(403,'هذه النسخة الاحتياطية لحساب آخر','backup_other_account');
  /* الاستعادة فقط لحساب أُعيد إنشاؤه بعد صدور النسخة (أي بعد مسح إعادة النشر)،
     حتى لا تُستعمل لاسترجاع بطاقات صُرفت في نفس عمر قاعدة البيانات */
  if(!(snap.issuedAt<u.created_at))
    return sendJson(res,200,{ok:true,restored:false,reason:'account_not_recreated'});
  const num=(v,max)=>Math.max(0,Math.min(max,Math.floor(Number(v)||0)));
  tx(()=>{
    for(const [packId,n] of Object.entries(snap.packs||{})){
      if(!GAME_PACKS[packId])continue;
      db.prepare(`INSERT INTO city_pack_inventory(city_id,pack_id,count) VALUES(?,?,?)
        ON CONFLICT(city_id,pack_id) DO UPDATE SET count=MAX(count,excluded.count)`)
        .run(city.id,packId,num(n,100000));}
    for(const [un,n] of Object.entries(snap.army||{})){
      if(!UNITS[un])continue;
      db.prepare(`INSERT INTO army(city_id,unit,count) VALUES(?,?,?)
        ON CONFLICT(city_id,unit) DO UPDATE SET count=MAX(count,excluded.count)`)
        .run(city.id,un,num(n,10000000));}
    for(const [t,info] of Object.entries(snap.buildings||{})){
      if(!BUILDINGS[t])continue;
      const lv=num(info?.level,MAX_LEVEL);
      if(lv)db.prepare(`UPDATE buildings SET level=MAX(level,?),hp=MAX(hp,?) WHERE city_id=? AND type=?`)
        .run(lv,BUILDINGS[t].hp,city.id,t);
      for(const c of (info?.copies||[])){
        const slot=num(c.slot,4),clv=num(c.level,MAX_LEVEL);
        if(slot>=2&&clv)db.prepare(`INSERT INTO facility_copies(city_id,type,slot,level,hp)
          VALUES(?,?,?,?,?) ON CONFLICT(city_id,type,slot)
          DO UPDATE SET level=MAX(level,excluded.level),hp=MAX(hp,excluded.hp)`)
          .run(city.id,t,slot,clv,BUILDINGS[t].hp);}}
    const resSets=Object.entries(RESOURCES).map(([k,m])=>`${m.col}=MAX(${m.col},?)`).join(',');
    db.prepare(`UPDATE cities SET treasury=MAX(treasury,?),population=MAX(population,?),
      xp=MAX(xp,?),morale=MAX(morale,?),fuel=MAX(fuel,?),ammo=MAX(ammo,?),${resSets}
      WHERE id=?`).run(num(snap.treasury,1e12),num(snap.population,1e9),num(snap.xp,1e12),
      num(snap.morale,100),num(snap.fuel,100000),num(snap.ammo,100000),
      ...Object.keys(RESOURCES).map(k=>num(snap.resources?.[k],1e12)),city.id);
    const themes=[...new Set([...(JSON.parse(city.owned_themes||'[]')),
      ...(snap.ownedThemes||[]).filter(t=>CITY_THEMES[t])])];
    db.prepare('UPDATE cities SET owned_themes=? WHERE id=?').run(JSON.stringify(themes),city.id);
  });
  ensureOwnerMaxed(u);
  sendJson(res,200,{ok:true,restored:true,city:cityView(getCityByUser(u.id),{full:true})});
});


route('POST','/api/city/theme', async (req,res)=>{
  const { city } = myCity(req); const body=await readBody(req); const theme=String(body.theme||'');
  if(!CITY_THEMES[theme]) throw new HttpError(400,'سمة مدينة غير معروفة','theme_unknown');
  const result=tx(()=>{
    const fresh=db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
    const owned=JSON.parse(fresh.owned_themes||'[]');
    if(CITY_THEMES[theme].premium && !owned.includes(theme)){
      const inv=packInventory(city.id);
      if((inv.theme_card||0)<1) throw new HttpError(400,'هذه سمة مميزة: اشتر بطاقة سمة مدينة من المتجر أولًا','theme_card_required');
      db.prepare('UPDATE city_pack_inventory SET count=count-1 WHERE city_id=? AND pack_id=?').run(city.id,'theme_card');
      owned.push(theme);
      db.prepare('INSERT INTO pack_log(city_id,pack_id,action,price,detail,created_at) VALUES(?,?,?,?,?,?)')
        .run(city.id,'theme_card','use',0,`theme:${theme}`,now());
    }
    db.prepare('UPDATE cities SET theme=?, owned_themes=? WHERE id=?').run(theme,JSON.stringify(owned),city.id);
    return db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
  });
  sendJson(res,200,{ok:true,theme,city:cityView(result,{full:true})});
});
route('POST','/api/city/rename', async (req,res)=>{
  const { u, city } = myCity(req); const body=await readBody(req);
  const name=validCityName(body.name);
  if(!name) throw new HttpError(400,'اسم مدينة غير صالح: 2-32 حرفًا دون روابط أو ألفاظ مسيئة','city_name_invalid');
  const result=tx(()=>{
    const fresh=db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
    if(name===fresh.name) return fresh;
    /* تغيير اسم الدولة ببطاقة تُستهلك (أول تسمية مجانية عند الإنشاء، والمالك مجانًا) */
    if(u.role!=='owner') consumePack(city.id,'rename_card');
    db.prepare('UPDATE users SET state_name=? WHERE id=?').run(name,city.user_id);
    db.prepare('UPDATE cities SET name=?, last_rename_at=? WHERE id=?').run(name,now(),city.id);
    return db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
  });
  sendJson(res,200,{ok:true,name,city:cityView(result,{full:true})});
});
route('POST','/api/city/palace', async (req,res)=>{
  const { city } = myCity(req); const body=await readBody(req);
  const style=String(body.style||'arabic'), flag=String(body.flag||'👑');
  if(!PALACE_STYLES[style]) throw new HttpError(400,'طراز قصر غير معروف','palace_style_unknown');
  if(!PALACE_FLAGS.includes(flag)) throw new HttpError(400,'راية قصر غير معروفة','palace_flag_unknown');
  const name=body.name==null||String(body.name).trim()===''?'':validCityName(body.name);
  if(name===null) throw new HttpError(400,'اسم قصر غير صالح: 2-32 حرفًا دون روابط أو ألفاظ مسيئة','city_name_invalid');
  db.prepare('UPDATE cities SET palace_name=?, palace_style=?, palace_flag=? WHERE id=?')
    .run(name,style,flag,city.id);
  const fresh=db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
  sendJson(res,200,{ok:true,palace:cityView(fresh,{full:true}).palace,city:cityView(fresh,{full:true})});
});
route('POST','/api/city/build', async (req,res)=>{
  const { u, city } = myCity(req); const body = await readBody(req);
  const type = String(body.type||''); if (!BUILDINGS[type]) throw new HttpError(400,'منشأة غير معروفة','building_unknown');
  const instant = body.instant===true || body.mode==='instant';
  const idemKey = cleanText(req.headers['idempotency-key']||'', 80);
  if (idemKey) {
    const prev = db.prepare('SELECT response FROM idempotency WHERE user_id=? AND key=?').get(u.id, idemKey);
    if (prev) return sendJson(res,200,JSON.parse(prev.response));
  }
  const result = tx(()=>{
    const fresh = db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
    const bAll = buildingsOf(city.id), b = bAll[type];
    const queued = constructionOf(city.id);
    const newCopy = body.newCopy===true || body.mode==='new_copy';
    let slot = Math.max(1,Math.min(MAX_COPIES,Math.floor(Number(body.slot||1))||1));
    let plotId = body.plotId==null?null:Math.floor(Number(body.plotId));
    let currentLevel=b.level, currentHp=b.hp, currentMaxHp=b.maxHp, baseCost=null;
    if(newCopy){
      if(!COPYABLE_TYPES.has(type)) throw new HttpError(400,'هذه المنشأة لا تُنسخ؛ القصر واحد في المدينة','copy_not_allowed');
      if(b.level<1) throw new HttpError(400,'ابنِ النسخة الأولى أولًا ثم أضف نسخًا على الأراضي الفارغة','copy_primary_required');
      if(b.count>=MAX_COPIES) throw new HttpError(400,`الحد الأقصى ${MAX_COPIES} منشآت من هذا النوع`,'copy_limit',{maxCopies:MAX_COPIES,count:b.count});
      const used=new Set([...b.copies.map(c=>c.slot),...queued.filter(q=>q.type===type).map(q=>q.slot)]);
      slot=[2,3,4].find(n=>!used.has(n));
      if(!slot) throw new HttpError(400,`الحد الأقصى ${MAX_COPIES} منشآت من هذا النوع`,'copy_limit',{maxCopies:MAX_COPIES,count:b.count});
      const plots=landPlotsOf(city.id,bAll);
      if(plotId==null) plotId=plots.find(x=>x.empty)?.id||null;
      const plot=plots.find(x=>x.id===plotId);
      if(!plot) throw new HttpError(400,'قطعة أرض غير معروفة','plot_unknown');
      if(!plot.empty) throw new HttpError(400,'هذه الأرض مشغولة، اختر أرضًا فارغة','plot_occupied',{plotId});
      currentLevel=0;currentHp=0;currentMaxHp=0;baseCost=copyBuildCost(type,slot);
    }else if(slot>1){
      const copy=b.copies.find(c=>c.slot===slot);
      if(!copy) throw new HttpError(400,'هذه النسخة غير مبنية بعد؛ ابنها على أرض فارغة أولًا','copy_not_found',{slot});
      currentLevel=copy.level;currentHp=copy.hp;currentMaxHp=copy.maxHp;plotId=copy.plotId;
    }
    if (queued.some(q=>q.type===type&&q.slot===slot)) throw new HttpError(400,'هذه المنشأة قيد البناء/التطوير بالفعل — أنهِها فوريًا من طابور البناء','already_building');
    if (currentLevel >= MAX_LEVEL) throw new HttpError(400,'وصلت المنشأة للمستوى الأقصى 30','max_level');
    const target=currentLevel+1;
    if (type!=='palace' && target > palaceCap(bAll))
      throw new HttpError(400,`لا تستطيع هذه المنشأة تجاوز مستوى القصر (${palaceCap(bAll)}) — طوّر القصر إلى مستوى ${target} أولًا`,
        'palace_cap',{palaceLevel:palaceCap(bAll),targetLevel:target});
    const unmet=buildPrereq(type,target,bAll).find(x=>!x.met);
    if(unmet) throw new HttpError(400,`تحتاج ${unmet.ar} مستوى ${unmet.level} أولًا`,'prereq_required',{building:unmet.building,level:unmet.level});
    if (instant) {
      const price = baseCost==null?instantUpgradeCost(type,currentLevel)
        :{nextCost:baseCost,premium:instantPremium(type,1),total:baseCost+instantPremium(type,1)};
      if (fresh.treasury < price.total)
        throw new HttpError(400,`رصيدك لا يكفي للتطوير الفوري، تحتاج ${price.total.toLocaleString('ar-SA')} ريال افتراضي`,
          'insufficient_funds',{cost:price.total});
      db.prepare('UPDATE cities SET treasury=treasury-? WHERE id=?').run(price.total, city.id);
      const frac=currentLevel&&currentMaxHp?Math.max(0,Math.min(1,currentHp/currentMaxHp)):1;
      const hp=Math.round(BUILDINGS[type].hp*target*frac);
      if(slot===1){
        db.prepare(`INSERT INTO buildings(city_id,type,level,hp) VALUES(?,?,?,?)
          ON CONFLICT(city_id,type) DO UPDATE SET level=excluded.level,hp=excluded.hp`)
          .run(city.id,type,target,hp);
      }else{
        db.prepare(`INSERT INTO facility_copies(city_id,type,slot,level,hp,plot_id) VALUES(?,?,?,?,?,?)
          ON CONFLICT(city_id,type,slot) DO UPDATE SET level=excluded.level,hp=excluded.hp,
            plot_id=COALESCE(excluded.plot_id,facility_copies.plot_id)`)
          .run(city.id,type,slot,target,hp,plotId);
      }
      gainXp(city.id,20+target*2);
      return { instant:true, constructionId:null, finishAt:now(), buildTimeMs:0, slot, plotId,
        cost:price.total, nextCost:price.nextCost, instantPremium:price.premium, targetLevel:target };
    }
    if (queued.length >= buildSlots(bAll))
      throw new HttpError(400,`طابور البناء ممتلئ (${buildSlots(bAll)}). طوّر القصر لفتح طابور إضافي`,'build_queue_full',{slots:buildSlots(bAll)});
    const cost = baseCost==null?buildCost(type,currentLevel):baseCost;
    if (fresh.treasury < cost) throw new HttpError(400,`رصيدك لا يكفي، تحتاج ${cost.toLocaleString('ar-SA')} ريال`,'insufficient_funds',{cost});
    db.prepare('UPDATE cities SET treasury=treasury-? WHERE id=?').run(cost, city.id);
    const ms=buildTimeMs(target), t=now();
    const r=db.prepare('INSERT INTO construction_queue(city_id,type,target_level,cost,started_at,finish_at,slot,plot_id) VALUES(?,?,?,?,?,?,?,?)')
      .run(city.id,type,target,cost,t,t+ms,slot,plotId);
    return { instant:false, constructionId:Number(r.lastInsertRowid), finishAt:t+ms, buildTimeMs:ms, cost, targetLevel:target, slot, plotId };
  });
  processConstructions(city.id);
  const fresh=db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
  const response={ city: cityView(fresh,{full:true}), constructionId:result.constructionId,
    instant:result.instant, finishAt:result.finishAt, buildTimeMs:result.buildTimeMs,
    cost:result.cost, nextCost:result.nextCost||result.cost,
    instantPremium:result.instantPremium||0, targetLevel:result.targetLevel, slot:result.slot||1, plotId:result.plotId||null };
  if (idemKey) db.prepare('INSERT OR IGNORE INTO idempotency(user_id,key,response,created_at) VALUES(?,?,?,?)')
    .run(u.id, idemKey, JSON.stringify(response), now());
  sendJson(res,200,response);
});
route('POST','/api/city/build-finish-instant', async (req,res)=>{
  const { u, city } = myCity(req); const body = await readBody(req); const id=Math.floor(Number(body.id||0));
  const idemKey = cleanText(req.headers['idempotency-key']||'', 80);
  if (idemKey) {
    const prev = db.prepare('SELECT response FROM idempotency WHERE user_id=? AND key=?').get(u.id, idemKey);
    if (prev) return sendJson(res,200,JSON.parse(prev.response));
  }
  const result=tx(()=>{
    const q=db.prepare("SELECT * FROM construction_queue WHERE id=? AND city_id=? AND status='building'").get(id,city.id);
    if(!q) throw new HttpError(404,'لا يوجد بناء جارٍ بهذا الرقم','construction_not_found');
    const price=instantPremium(q.type,q.target_level,
      Math.max(0,q.finish_at-now())/Math.max(BUILD_TIME_SCALE,0.0001));
    const fresh=db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
    if(fresh.treasury<price)
      throw new HttpError(400,`رصيدك لا يكفي للإنهاء الفوري، تحتاج ${price.toLocaleString('ar-SA')} ريال افتراضي`,
        'insufficient_funds',{cost:price});
    db.prepare('UPDATE cities SET treasury=treasury-? WHERE id=?').run(price,city.id);
    db.prepare('UPDATE construction_queue SET finish_at=? WHERE id=?').run(now(),id);
    return {price,targetLevel:q.target_level,type:q.type};
  });
  processConstructions(city.id);
  const fresh=db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
  const response={ok:true,instant:true,cost:result.price,targetLevel:result.targetLevel,
    type:result.type,city:cityView(fresh,{full:true})};
  if (idemKey) db.prepare('INSERT OR IGNORE INTO idempotency(user_id,key,response,created_at) VALUES(?,?,?,?)')
    .run(u.id, idemKey, JSON.stringify(response), now());
  sendJson(res,200,response);
});
route('POST','/api/city/build-cancel', async (req,res)=>{
  const { city } = myCity(req); const body = await readBody(req); const id=Math.floor(Number(body.id||0));
  const result=tx(()=>{
    const q=db.prepare("SELECT * FROM construction_queue WHERE id=? AND city_id=? AND status='building'").get(id,city.id);
    if(!q) throw new HttpError(404,'لا يوجد بناء جارٍ بهذا الرقم','construction_not_found');
    const refund=Math.floor(q.cost*0.5);
    db.prepare("UPDATE construction_queue SET status='cancelled' WHERE id=?").run(id);
    db.prepare('UPDATE cities SET treasury=treasury+? WHERE id=?').run(refund,city.id);
    return {refund,city:db.prepare('SELECT * FROM cities WHERE id=?').get(city.id)};
  });
  sendJson(res,200,{ok:true,refund:result.refund,city:cityView(result.city,{full:true})});
});
route('POST','/api/city/build-speedup', async (req,res)=>{
  const { city } = myCity(req); const body = await readBody(req); const id=Math.floor(Number(body.id||0));
  const result=tx(()=>{
    const inv=packInventory(city.id);
    if((inv.build_speedup||0)<1) throw new HttpError(400,'لا تملك بطاقة تسريع بناء، اشترها من المتجر','pack_not_owned');
    const q=db.prepare("SELECT * FROM construction_queue WHERE id=? AND city_id=? AND status='building'").get(id,city.id);
    if(!q) throw new HttpError(404,'لا يوجد بناء جارٍ بهذا الرقم','construction_not_found');
    const remaining=Math.max(0,q.finish_at-now());
    const cut=Math.min(remaining,Math.max(Math.floor(remaining/2),86400e3));
    const finishAt=q.finish_at-cut;
    db.prepare('UPDATE construction_queue SET finish_at=? WHERE id=?').run(finishAt,id);
    db.prepare('UPDATE city_pack_inventory SET count=count-1 WHERE city_id=? AND pack_id=?').run(city.id,'build_speedup');
    db.prepare('INSERT INTO pack_log(city_id,pack_id,action,price,detail,created_at) VALUES(?,?,?,?,?,?)')
      .run(city.id,'build_speedup','use',0,`construction:${id}`,now());
    return {finishAt,cutMs:cut};
  });
  processConstructions(city.id);
  const fresh=db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
  sendJson(res,200,{ok:true,finishAt:result.finishAt,cutMs:result.cutMs,city:cityView(fresh,{full:true})});
});
route('POST','/api/city/repair', async (req,res)=>{
  const { city } = myCity(req); const body = await readBody(req);
  const type = String(body.type||''); if (!BUILDINGS[type]) throw new HttpError(400,'منشأة غير معروفة','building_unknown');
  const slot=Math.max(1,Math.min(MAX_COPIES,Math.floor(Number(body.slot||1))||1));
  const result = tx(()=>{
    const all = buildingsOf(city.id)[type];
    const b = all.copies.find(c=>c.slot===slot)||{level:0,hp:0,maxHp:0};
    if (!b.level || b.hp >= b.maxHp) throw new HttpError(400,'لا تحتاج إصلاحًا','no_repair_needed');
    const cost = Math.max(50, Math.round((b.maxHp-b.hp)*0.5));
    const fresh = db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
    if (fresh.treasury < cost) throw new HttpError(400,'رصيدك لا يكفي للإصلاح','insufficient_repair');
    db.prepare('UPDATE cities SET treasury=treasury-? WHERE id=?').run(cost,city.id);
    if(slot===1)db.prepare('UPDATE buildings SET hp=? WHERE city_id=? AND type=?').run(b.maxHp,city.id,type);
    else db.prepare('UPDATE facility_copies SET hp=? WHERE city_id=? AND type=? AND slot=?').run(b.maxHp,city.id,type,slot);
    return db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
  });
  sendJson(res,200,{ city: cityView(result,{full:true}) });
});
/* شراء سلاح: من المتجر فوري بالسعر الكامل، أو إنتاج في المصنع/المطار/الصوامع/الميناء
   بخصم يضبطه المالك لكنه يأخذ وقتًا في طابور إنتاج متسلسل لكل منشأة. */
async function handleTrain(req,res,forceMode){
  const { u, city } = myCity(req); const body = await readBody(req);
  const unit = String(body.unit||''), count = Math.floor(Number(body.count||1));
  const mode = forceMode || (body.mode==='produce' ? 'produce' : 'shop');
  if (!UNITS[unit]) throw new HttpError(400,'وحدة غير معروفة','unit_unknown');
  if (!(count>=1 && count<=500)) throw new HttpError(400,'العدد 1-500','count_invalid');
  const idemKey = cleanText(req.headers['idempotency-key']||'', 80);
  if (idemKey) {
    const prev = db.prepare('SELECT response FROM idempotency WHERE user_id=? AND key=?').get(u.id, idemKey);
    if (prev) return sendJson(res,200,JSON.parse(prev.response));
  }
  const result = tx(()=>{
    const b = buildingsOf(city.id), army = armyOf(city.id), caps = capacities(b);
    const need = UNITS[unit].need, needLevel = UNITS[unit].needLevel||1;
    if (need && b[need].highestLevel < needLevel) throw new HttpError(400,
      `تحتاج ${BUILDINGS[need].ar} مستوى ${needLevel} أولًا`,'building_required',
      {building:need, level:needLevel});
    const queued = productionOf(city.id);
    const queuedCount = un => queued.filter(q=>q.unit===un).reduce((s,q)=>s+q.count,0);
    const queuedMissiles = queued.filter(q=>UNITS[q.unit].branch==='missile').reduce((s,q)=>s+q.count,0);
    if (UNITS[unit].branch==='missile' && missileTotal(army) + queuedMissiles + count > caps.missiles)
      throw new HttpError(400,`سعة مخازن الصواريخ ${caps.missiles} فقط، طوّر المخازن أو الصوامع`,'missile_capacity',{capacity:caps.missiles});
    if (unit==='spy_plane' && army.spy_plane + queuedCount('spy_plane') + count > caps.spyPlanes)
      throw new HttpError(400,`سعة طائرات التجسس ${caps.spyPlanes} فقط، طوّر المطار الحربي أو المخازن`,'spy_capacity',{capacity:caps.spyPlanes});
    if (unit==='drone' && army.drone + queuedCount('drone') + count > caps.drones)
      throw new HttpError(400,`سعة المسيّرات ${caps.drones} فقط، طوّر المطار الحربي أو المخازن`,'drone_capacity',{capacity:caps.drones});
    const equipUsed = Object.keys(UNITS).reduce((s,un)=>s+(army[un]+queuedCount(un))*(UNITS[un].equip||0),0);
    if (equipUsed + count*(UNITS[unit].equip||0) > caps.equipment)
      throw new HttpError(400,`سعة مخازن العتاد ${caps.equipment} فقط، طوّر المخازن`,'equipment_capacity',{capacity:caps.equipment});
    const ws = weaponStats(b,unit);
    const cost = mode==='produce' ? productionPrice(unit,count) : UNITS[unit].cost * count;
    const recipe = recipeFor(unit,count,mode);
    const fresh = db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
    if (fresh.treasury < cost) throw new HttpError(400,`رصيدك لا يكفي، تحتاج ${cost.toLocaleString('ar-SA')} ريال`,'insufficient_funds',{cost});
    checkResources(fresh,recipe);
    db.prepare('UPDATE cities SET treasury=treasury-? WHERE id=?').run(cost,city.id);
    deductResources(city.id,recipe);
    if (mode==='produce') {
      const facility = weaponFacility(unit);
      const lines=Math.max(1,b[facility]?.count||1);
      const active=db.prepare(`SELECT finish_at FROM production_queue
        WHERE city_id=? AND facility=? AND status='producing' ORDER BY finish_at`).all(city.id,facility);
      const startAt = active.length<lines?now():Math.max(now(),active[active.length-lines].finish_at);
      const ms = productionTimeMs(unit,count,b[facility]?.productionLevel||ws.level);
      const finishAt = startAt + ms;
      const r = db.prepare(`INSERT INTO production_queue(city_id,unit,count,cost,facility,weapon_level,started_at,finish_at,recipe)
        VALUES(?,?,?,?,?,?,?,?,?)`).run(city.id,unit,count,cost,facility,ws.level,now(),finishAt,JSON.stringify(recipe));
      return { mode, cost, recipe, productionId:Number(r.lastInsertRowid), finishAt,
        productionTimeMs:ms, productionLines:lines, weaponLevel:ws.level, weaponBonusPct:ws.bonusPct };
    }
    db.prepare(`INSERT INTO army(city_id,unit,count) VALUES(?,?,?)
      ON CONFLICT(city_id,unit) DO UPDATE SET count=count+excluded.count`).run(city.id,unit,count);
    gainXp(city.id, Math.min(50, count));
    return { mode, cost, recipe, productionId:null, finishAt:now(), productionTimeMs:0,
      weaponLevel:ws.level, weaponBonusPct:ws.bonusPct };
  });
  processProductions(city.id);
  const fresh=db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
  const response={ ok:true, ...result, unit, count, city: cityView(fresh,{full:true}) };
  if (idemKey) db.prepare('INSERT OR IGNORE INTO idempotency(user_id,key,response,created_at) VALUES(?,?,?,?)')
    .run(u.id, idemKey, JSON.stringify(response), now());
  sendJson(res,200,response);
}
route('POST','/api/city/train', async (req,res)=>handleTrain(req,res,null));
route('POST','/api/city/produce', async (req,res)=>handleTrain(req,res,'produce'));
route('POST','/api/city/production-cancel', async (req,res)=>{
  const { city } = myCity(req); const body = await readBody(req); const id=Math.floor(Number(body.id||0));
  const result=tx(()=>{
    const q=db.prepare("SELECT * FROM production_queue WHERE id=? AND city_id=? AND status='producing'").get(id,city.id);
    if(!q) throw new HttpError(404,'لا يوجد إنتاج جارٍ بهذا الرقم','production_not_found');
    const refund=Math.floor(q.cost*0.5);
    db.prepare("UPDATE production_queue SET status='cancelled' WHERE id=?").run(id);
    db.prepare('UPDATE cities SET treasury=treasury+? WHERE id=?').run(refund,city.id);
    const recipe=JSON.parse(q.recipe||'{}'),materialRefund={};
    for(const [k,v] of Object.entries(recipe))materialRefund[k]=Math.floor(v/2);
    addResources(city.id,materialRefund,resourceCapacity(buildingsOf(city.id)));
    return {refund,materialRefund,city:db.prepare('SELECT * FROM cities WHERE id=?').get(city.id)};
  });
  sendJson(res,200,{ok:true,refund:result.refund,materialRefund:result.materialRefund,city:cityView(result.city,{full:true})});
});
route('POST','/api/city/production-speedup', async (req,res)=>{
  const { city } = myCity(req); const body = await readBody(req); const id=Math.floor(Number(body.id||0));
  const result=tx(()=>{
    const inv=packInventory(city.id);
    if((inv.build_speedup||0)<1) throw new HttpError(400,'لا تملك بطاقة تسريع، اشترها من المتجر','pack_not_owned');
    const q=db.prepare("SELECT * FROM production_queue WHERE id=? AND city_id=? AND status='producing'").get(id,city.id);
    if(!q) throw new HttpError(404,'لا يوجد إنتاج جارٍ بهذا الرقم','production_not_found');
    const remaining=Math.max(0,q.finish_at-now());
    const cut=Math.min(remaining,Math.max(Math.floor(remaining/2),86400e3));
    const finishAt=q.finish_at-cut;
    db.prepare('UPDATE production_queue SET finish_at=? WHERE id=?').run(finishAt,id);
    db.prepare('UPDATE city_pack_inventory SET count=count-1 WHERE city_id=? AND pack_id=?').run(city.id,'build_speedup');
    db.prepare('INSERT INTO pack_log(city_id,pack_id,action,price,detail,created_at) VALUES(?,?,?,?,?,?)')
      .run(city.id,'build_speedup','use',0,`production:${id}`,now());
    return {finishAt,cutMs:cut};
  });
  processProductions(city.id);
  const fresh=db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
  sendJson(res,200,{ok:true,finishAt:result.finishAt,cutMs:result.cutMs,city:cityView(fresh,{full:true})});
});
route('POST','/api/city/sell-unit', async (req,res)=>{
  const { city } = myCity(req); const body = await readBody(req);
  const unit = String(body.unit||''), count = Math.floor(Number(body.count||1));
  if (!UNITS[unit]) throw new HttpError(400,'وحدة غير معروفة','unit_unknown');
  if (!(count>=1 && count<=500)) throw new HttpError(400,'العدد 1-500','count_invalid');
  const result = tx(()=>{
    const army = armyOf(city.id);
    if ((army[unit]||0) < count) throw new HttpError(400,'لا تملك هذا العدد','unit_not_owned');
    const refund = Math.floor(UNITS[unit].cost * count * 0.5);
    db.prepare('UPDATE army SET count=count-? WHERE city_id=? AND unit=?').run(count,city.id,unit);
    db.prepare('UPDATE cities SET treasury=treasury+? WHERE id=?').run(refund,city.id);
    return { city: db.prepare('SELECT * FROM cities WHERE id=?').get(city.id), refund };
  });
  sendJson(res,200,{ ok:true, refund:result.refund, city: cityView(result.city,{full:true}) });
});
route('POST','/api/city/peace', async (req,res)=>{
  const { city } = myCity(req); const body = await readBody(req);
  const opt = PEACE[String(body.duration||'')]; if (!opt) throw new HttpError(400,'مدة غير صالحة','duration_invalid');
  const result = tx(()=>{
    const fresh = db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
    if (fresh.treasury < opt.cost) throw new HttpError(400,`حمامة السلام (${opt.ar}) تكلف ${opt.cost.toLocaleString('ar-SA')} ريال افتراضي`,'peace_insufficient',{cost:opt.cost,durationAr:opt.ar,durationEn:opt.en});
    const until = Math.max(now(), fresh.peace_until) + opt.ms;
    db.prepare(`UPDATE cities SET treasury=treasury-?, peace_until=?,
      peace_paid=?,peace_started=?,peace_total_ms=? WHERE id=?`)
      .run(opt.cost, until, opt.cost, now(), opt.ms, city.id);
    // حمامة السلام تلغي أي حشد تحالف ما زال يتجمع ضد هذه المدينة وتعود قواته
    const gathering=db.prepare(`SELECT id FROM rallies
      WHERE target_city_id=? AND status='gathering'`).all(city.id);
    for(const rally of gathering){
      returnRallyUnits(rally.id);
      db.prepare("UPDATE rallies SET status='cancelled_peace' WHERE id=?").run(rally.id);
    }
    return db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
  });
  sendJson(res,200,{ city: cityView(result,{full:true}) });
});

route('POST','/api/city/boost', async (req,res)=>{
  const { city } = myCity(req); const body = await readBody(req);
  const opt = BOOSTS[String(body.boost||'')];
  if (!opt) throw new HttpError(400,'تعزيز غير صالح','boost_invalid');
  const cost = packConfig().packs[(opt.kind==='speed'?'speed_attack':'boost_')+String(body.boost).replace(/^(attack|defense|speed)/,'')]?.price ?? opt.cost; /* سعر يضبطه المالك */
  const result = tx(()=>{
    const fresh = db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
    if (fresh.treasury < cost)
      throw new HttpError(400,`رصيدك لا يكفي، تحتاج ${cost.toLocaleString('ar-SA')} ريال`,'insufficient_funds',{cost});
    db.prepare('UPDATE cities SET treasury=treasury-? WHERE id=?').run(cost, city.id);
    const until = now() + opt.hours*3600e3;
    db.prepare(`INSERT INTO city_boosts(city_id,kind,percent,expires_at) VALUES(?,?,?,?)
      ON CONFLICT(city_id,kind) DO UPDATE SET percent=excluded.percent, expires_at=excluded.expires_at`)
      .run(city.id, opt.kind, opt.percent, until);
    return db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
  });
  sendJson(res,200,{ city: cityView(result,{full:true}) });
});
route('POST','/api/city/commander', async (req,res)=>{
  const { city } = myCity(req); const body = await readBody(req);
  const slot = String(body.slot||''), cid = String(body.commanderId||'');
  if (!COMMANDER_SLOTS.includes(slot) || !COMMANDERS[cid])
    throw new HttpError(400,'قائد أو خانة غير صالحة','commander_invalid');
  const branch = slot.startsWith('air') ? 'air' : 'ground';
  if (COMMANDERS[cid].branch !== branch)
    throw new HttpError(400,'هذا القائد لا يناسب هذه الخانة','commander_branch');
  if ((buildingsOf(city.id).palace.level||1) < COMMANDERS[cid].unlockLevel)
    throw new HttpError(403,`🔒 يُفتح هذا القائد عند مستوى قصر ${COMMANDERS[cid].unlockLevel}`,'commander_locked');
  const dup = db.prepare('SELECT slot FROM city_commanders WHERE city_id=? AND commander_id=? AND slot<>?').get(city.id,cid,slot);
  if (dup) throw new HttpError(409,'هذا القائد معيّن في خانة أخرى','commander_duplicate');
  db.prepare(`INSERT INTO city_commanders(city_id,slot,commander_id) VALUES(?,?,?)
    ON CONFLICT(city_id,slot) DO UPDATE SET commander_id=excluded.commander_id`).run(city.id,slot,cid);
  sendJson(res,200,{ city: cityView(db.prepare('SELECT * FROM cities WHERE id=?').get(city.id),{full:true}) });
});
route('POST','/api/city/supply', async (req,res)=>{
  const { city } = myCity(req); const body = await readBody(req);
  const kind = String(body.kind||'');
  if (!['fuel','ammo'].includes(kind)) throw new HttpError(400,'إمداد غير صالح','supply_invalid');
  const packs = Math.min(10, Math.max(1, Math.floor(Number(body.packs||1))));
  const amount = packs*50, cost = packs*200;
  const result = tx(()=>{
    const fresh = db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
    if (fresh.treasury < cost)
      throw new HttpError(400,`رصيدك لا يكفي، تحتاج ${cost.toLocaleString('ar-SA')} ريال`,'insufficient_funds',{cost});
    db.prepare(`UPDATE cities SET treasury=treasury-?, ${kind}=MIN(1000,${kind}+?) WHERE id=?`).run(cost, amount, city.id);
    return db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
  });
  sendJson(res,200,{ city: cityView(result,{full:true}) });
});
/* شراء موارد من المتجر بالريال الافتراضي: حزمة 100 وحدة بسعر يضبطه المالك */
route('POST','/api/city/resource-buy', async (req,res)=>{
  const { u, city } = myCity(req); const body = await readBody(req);
  const resource=String(body.resource||''), packs=Math.min(20,Math.max(1,Math.floor(Number(body.packs||1))));
  if(!RESOURCES[resource]) throw new HttpError(400,'مورد غير معروف','resource_unknown');
  const idemKey = cleanText(req.headers['idempotency-key']||'', 80);
  if (idemKey) {
    const prev = db.prepare('SELECT response FROM idempotency WHERE user_id=? AND key=?').get(u.id, idemKey);
    if (prev) return sendJson(res,200,JSON.parse(prev.response));
  }
  const price=packConfig().resourcePrices[resource]*packs, amount=packs*100;
  const result=tx(()=>{
    const fresh=db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
    if(fresh.treasury<price) throw new HttpError(400,
      `رصيدك لا يكفي، تحتاج ${price.toLocaleString('ar-SA')} ريال افتراضي`,'insufficient_funds',{cost:price});
    const cap=resourceCapacity(buildingsOf(city.id));
    if(resourceStock(fresh)[resource]+amount>cap) throw new HttpError(400,
      `مخزن ${RESOURCES[resource].ar} ممتلئ (السعة ${cap}) — طوّر المخازن`,'resource_capacity',{capacity:cap});
    db.prepare('UPDATE cities SET treasury=treasury-? WHERE id=?').run(price,city.id);
    addResources(city.id,{[resource]:amount},cap);
    return db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
  });
  const response={ok:true,resource,amount,price,city:cityView(result,{full:true})};
  if (idemKey) db.prepare('INSERT OR IGNORE INTO idempotency(user_id,key,response,created_at) VALUES(?,?,?,?)')
    .run(u.id, idemKey, JSON.stringify(response), now());
  sendJson(res,200,response);
});
/* ---------- خريطة العالم والمدن حولك ---------- */
const APPROX_POWER_SQL = `(
  COALESCE((SELECT SUM(count * CASE unit ${Object.entries(UNITS).map(([u,v])=>`WHEN '${u}' THEN ${v.power}`).join(' ')} ELSE 0 END) FROM army WHERE city_id=c.id),0)
  + COALESCE((SELECT SUM(level * CASE type WHEN 'air_defense' THEN 120 WHEN 'barracks' THEN 40
    WHEN 'missile_silo' THEN 50 WHEN 'tank_factory' THEN 60 WHEN 'military_airport' THEN 80
    WHEN 'missile_storage' THEN 30 WHEN 'equipment_storage' THEN 30 WHEN 'palace' THEN 30
    WHEN 'radar_north' THEN 45 WHEN 'radar_south' THEN 45 WHEN 'radar_east' THEN 45
    WHEN 'radar_west' THEN 45 ELSE 0 END)
    FROM buildings WHERE city_id=c.id),0))`;
route('GET','/api/map', async (req,res,params,query)=>{
  const { city: self } = myCity(req);
  const limit = Math.min(50, Math.max(1, Number(query.get('limit')||30)));
  const offset = Math.max(0, Number(query.get('offset')||0));
  const q = cleanText(query.get('q')||'',40);
  const sort = query.get('sort')==='power' ? 'power' : 'distance';
  const pos = ensurePosition(self);
  const order = sort==='power' ? `${APPROX_POWER_SQL} DESC`
    : `((c.map_x-?)*(c.map_x-?) + (c.map_y-?)*(c.map_y-?)) ASC`;
  const orderParams = sort==='power' ? [] : [pos.x,pos.x,pos.y,pos.y];
  const coordQ = q.match(/^(\d{1,4})\s*[,،/ ]\s*(\d{1,4})$/);
  const qx = coordQ ? Number(coordQ[1]) : -1, qy = coordQ ? Number(coordQ[2]) : -1;
  const npcVisible=(buildingsOf(self.id).palace.level||1)>=5?1:0;
  const rows = db.prepare(`SELECT c.*, us.username, us.is_npc FROM cities c JOIN users us ON us.id=c.user_id
    WHERE c.user_id<>? AND us.role<>'owner' AND (?=1 OR us.is_npc=0) AND (?='' OR c.name LIKE ? OR us.username LIKE ?
      OR (c.map_x=? AND c.map_y=?) OR CAST(c.map_x AS TEXT)=? OR CAST(c.map_y AS TEXT)=?)
    ORDER BY ${order} LIMIT ? OFFSET ?`)
    .all(self.user_id, npcVisible, q, `%${q}%`, `%${q}%`, qx, qy, q, q, ...orderParams, limit, offset);
  const total = db.prepare(`SELECT COUNT(*) c FROM cities c JOIN users us ON us.id=c.user_id
    WHERE c.user_id<>? AND us.role<>'owner' AND (?=1 OR us.is_npc=0) AND (?='' OR c.name LIKE ? OR us.username LIKE ?
      OR (c.map_x=? AND c.map_y=?) OR CAST(c.map_x AS TEXT)=? OR CAST(c.map_y AS TEXT)=?)`)
    .get(self.user_id, npcVisible, q, `%${q}%`, `%${q}%`, qx, qy, q, q).c;
  const ids = rows.map(c=>c.id), bMap = buildingsOfMany(ids), aMap = armyOfMany(ids);
  processDueBases();
  const baseRows=db.prepare(`SELECT b.*, c.user_id owner_user_id FROM military_bases b
    JOIN cities c ON c.id=b.city_id JOIN users us ON us.id=c.user_id
    WHERE us.role<>'owner' OR c.user_id=?`).all(self.user_id);
  sendJson(res,200,{ bases: baseRows.map(b=>({...baseView(b,b.city_id===self.id),distanceKm:distanceDirection(pos,{x:b.map_x,y:b.map_y}).distanceKm})),
    self: citySummary(self, buildingsOf(self.id), armyOf(self.id), null),
    myWarPower: warPower(self, buildingsOf(self.id), armyOf(self.id), activeBoosts(self.id), commandersOf(self.id)),
    cities: rows.map(c=>citySummary(c, bMap.get(c.id), aMap.get(c.id), self)),
    total, limit, offset, sort,
    recon: RECON, invasion: INVASION });
});
route('GET','/api/cities', async (req,res,params,query)=>{
  // قائمة مختصرة فقط — التفاصيل الدقيقة لا تظهر قبل الاستطلاع
  const u = requireUser(req);
  const limit = Math.min(50, Math.max(1, Number(query.get('limit')||30)));
  const offset = Math.max(0, Number(query.get('offset')||0));
  const q = cleanText(query.get('q')||'',40);
  const self = getCityByUser(u.id);
  const coordQ = q.match(/^(\d{1,4})\s*[,،/ ]\s*(\d{1,4})$/);
  const qx = coordQ ? Number(coordQ[1]) : -1, qy = coordQ ? Number(coordQ[2]) : -1;
  const rows = db.prepare(`SELECT c.*, us.username, us.is_npc FROM cities c JOIN users us ON us.id=c.user_id
    WHERE c.user_id<>? AND us.role<>'owner' AND (?='' OR c.name LIKE ? OR us.username LIKE ?
      OR (c.map_x=? AND c.map_y=?) OR CAST(c.map_x AS TEXT)=? OR CAST(c.map_y AS TEXT)=?)
    ORDER BY c.population DESC LIMIT ? OFFSET ?`)
    .all(u.id, q, `%${q}%`, `%${q}%`, qx, qy, q, q, limit, offset);
  const ids = rows.map(c=>c.id), bMap = buildingsOfMany(ids), aMap = armyOfMany(ids);
  sendJson(res,200,{ cities: rows.map(c=>citySummary(c, bMap.get(c.id), aMap.get(c.id), self)) });
});
route('GET','/api/cities/:id', async (req,res,params)=>{
  const u = requireUser(req);
  const c = db.prepare('SELECT c.*, us.username, us.is_npc FROM cities c JOIN users us ON us.id=c.user_id WHERE c.id=?').get(Number(params.id));
  if (!c) throw new HttpError(404,'المدينة غير موجودة','city_not_found');
  if (c.user_id === u.id) return sendJson(res,200,{ city: cityView(c,{full:true}) });
  if (db.prepare('SELECT role FROM users WHERE id=?').get(c.user_id)?.role==='owner')
    throw new HttpError(404,'المدينة غير موجودة','city_not_found'); /* عاصمة المالك لا تظهر للاعبين الآخرين */
  sendJson(res,200,{ city: citySummary(c, buildingsOf(c.id), armyOf(c.id), getCityByUser(u.id)) });
});

/* ---------- الاستطلاع والتجسس والمسيّرات ---------- */
function rangeOf(n, pct){ return { min: Math.max(n>0?1:0, Math.floor(n*(1-pct))), max: Math.max(n, Math.ceil(n*(1+pct))) }; }
route('POST','/api/recon', async (req,res)=>{
  const { u, city: attacker } = myCity(req); const body = await readBody(req);
  const method = String(body.method||'ground'), opt = RECON[method];
  if (!opt) throw new HttpError(400,'وسيلة استطلاع غير صالحة','recon_invalid');
  const idemKey = cleanText(req.headers['idempotency-key']||'', 80);
  if (idemKey) {
    const prev = db.prepare('SELECT response FROM idempotency WHERE user_id=? AND key=?').get(u.id, idemKey);
    if (prev) return sendJson(res,200,JSON.parse(prev.response));
  }
  if (!rateLimit(`recon:${u.id}`, 30, 60e3)) throw new HttpError(429,'استطلاعات كثيرة، انتظر','rate_limited');
  const outcome = tx(()=>{
    const atk = db.prepare('SELECT * FROM cities WHERE id=?').get(attacker.id);
    const def = db.prepare('SELECT c.*, us.username, us.is_npc FROM cities c JOIN users us ON us.id=c.user_id WHERE c.id=?')
      .get(Number(body.targetCityId));
    if (!def) throw new HttpError(404,'المدينة المستهدفة غير موجودة','city_not_found');
    if (def.id === atk.id) throw new HttpError(400,'لا تتجسس على مدينتك','recon_own_city');
    const defB = buildingsOf(def.id), defArmy = armyOf(def.id);
    const summary = citySummary(def, defB, defArmy, atk);
    // حمامة السلام: لا تفاصيل عسكرية، معلومات عامة محدودة فقط
    if (def.peace_until > now()) {
      const report = { target:{ id:def.id, name:def.name, warPowerApprox:summary.warPowerApprox },
        method, accuracy:'limited', limited:true, detected:false, lostUnit:null,
        branches:[], buildings:[], totals:null, peace:true,
        noteAr:'المدينة تحت حمامة السلام: لا تظهر تفاصيل القوات والعتاد',
        noteEn:'City is under the Peace Dove: forces and equipment details are hidden' };
      const r = db.prepare('INSERT INTO intel_reports(attacker_city,target_city,method,accuracy,detected,report,created_at) VALUES(?,?,?,?,0,?,?)')
        .run(atk.id, def.id, method, 'limited', JSON.stringify(report), now());
      return { reportId:Number(r.lastInsertRowid), report, defenderUserId:def.user_id, notifyText:null,
        targetName:def.name };
    }
    if (now() - (atk.last_recon_at||0) < RECON_COOLDOWN_MS)
      throw new HttpError(429,'انتظر قبل الاستطلاع التالي','recon_cooldown');
    const atkArmy = armyOf(atk.id);
    if (opt.unit && atkArmy[opt.unit] < 1)
      throw new HttpError(400,`ليس لديك ${UNITS[opt.unit].ar}، اصنعها أولًا من المطار الحربي`,'recon_unit_required',{unit:opt.unit});
    if (atk.treasury < opt.cost)
      throw new HttpError(400,`رصيدك لا يكفي، تحتاج ${opt.cost} ريال`,'insufficient_funds',{cost:opt.cost});
    if ((atk.fuel??100) < opt.fuel || (atk.ammo??100) < opt.ammo)
      throw new HttpError(400,'وقود/ذخيرة غير كافيين لإقلاع وسيلة الاستطلاع — املأ محطات الوقود أولًا','supply_insufficient',{fuel:opt.fuel,ammo:opt.ammo});
    const reconResources=operationResources(method+'_recon');
    checkResources(atk,reconResources);
    db.prepare('UPDATE cities SET treasury=treasury-?, fuel=fuel-?, ammo=ammo-?, last_recon_at=? WHERE id=?')
      .run(opt.cost, opt.fuel, opt.ammo, now(), atk.id);
    deductResources(atk.id,reconResources);
    const airDefLevel = defB.air_defense.level * (defB.power.hp>0?1:0.4);
    const defRadar = radarSummary(defB);
    const atkCmd = commandersOf(atk.id);
    const eyeBonus = Object.values(atkCmd.assigned).some(c=>c && c.id==='air_eye') ? 8 : 0;
    const detectChance = Math.min(90, Math.max(2,
      opt.detectBase + airDefLevel*opt.detectPerAirDef + defRadar.score*1.2 - eyeBonus)) / 100;
    const detected = Math.random() < detectChance;
    let lostUnit = null;
    if (detected && opt.unit) {
      lostUnit = opt.unit;
      db.prepare('UPDATE army SET count=count-1 WHERE city_id=? AND unit=?').run(atk.id, opt.unit);
    }
    // الاكتشاف يخفض دقة التقرير درجة
    const accuracy = detected && opt.accuracy==='high' ? 'medium'
      : detected && opt.accuracy==='medium' ? 'low' : opt.accuracy;
    const pct = accuracy==='high' ? 0 : accuracy==='medium' ? 0.15 : 0.4;
    /* تقرير الاستطلاع عسكري فقط: القوات والعتاد وأعداد الجيوش في جدول حسب الفروع،
       بلا موارد أو اقتصاد أو مبانٍ. الدقة حسب الوسيلة والاكتشاف والرادار كما كانت. */
    const BRANCHES = [
      { branch:'ground', ar:'القوات البرية', en:'Ground Forces', icon:'🪖',
        units:Object.keys(UNITS).filter(un=>UNITS[un].branch==='ground') },
      { branch:'air', ar:'القوات الجوية', en:'Air Forces', icon:'✈️',
        units:Object.keys(UNITS).filter(un=>UNITS[un].branch==='air') },
      { branch:'missile', ar:'القوات الصاروخية', en:'Missile Forces', icon:'🚀',
        units:OFFENSIVE_MISSILES },
      { branch:'defense', ar:'الدفاعات', en:'Defenses', icon:'🛡️',
        units:Object.keys(UNITS).filter(un=>UNITS[un].defensive) },
      { branch:'naval', ar:'القوات البحرية', en:'Naval Forces', icon:'⚓',
        units:NAVAL_UNITS },
    ];
    const branches = BRANCHES.map(br=>{
      const units = br.units.map(un=>{
        const powerPerUnit = Math.round(weaponStats(defB, un).power*10)/10;
        const count = defArmy[un]||0;
        return { unit:un, ar:UNITS[un].ar, en:UNITS[un].en, icon:UNITS[un].icon,
          count: pct===0 ? count : null,
          countRange: pct===0 ? null : rangeOf(count, pct),
          powerPerUnit,
          totalPower: pct===0 ? Math.round(count*powerPerUnit) : null,
          totalPowerRange: pct===0 ? null
            : { min:Math.round(rangeOf(count,pct).min*powerPerUnit),
                max:Math.round(rangeOf(count,pct).max*powerPerUnit) } };
      });
      const totalCount = br.units.reduce((a,un)=>a+(defArmy[un]||0),0);
      const totalPower = Math.round(units.reduce((a,x)=>a+(x.count??0)*x.powerPerUnit,0)
        || br.units.reduce((a,un)=>a+(defArmy[un]||0)*weaponStats(defB,un).power,0));
      return { branch:br.branch, ar:br.ar, en:br.en, icon:br.icon, units,
        totalCount: pct===0 ? totalCount : null,
        totalCountRange: pct===0 ? null : rangeOf(totalCount, pct),
        totalPower: pct===0 ? totalPower : null,
        totalPowerRange: pct===0 ? null : rangeOf(totalPower, pct) };
    });
    const grandCount = branches.reduce((a,b)=>a+(b.totalCount??0),0)
      || Object.values(defArmy).reduce((a,n)=>a+(n||0),0);
    const grandPower = Math.round(branches.reduce((a,b)=>a+(b.totalPower??0),0)
      || Object.keys(UNITS).reduce((a,un)=>a+(defArmy[un]||0)*weaponStats(defB,un).power,0));
    /* التجسس على المدينة بمسيّرة تجسسية: تقرير بمستويات مباني المدينة كلها
       (الأعلى مستوى وعدد النسخ ومستوى كل نسخة)، والدقة تنخفض عند الاكتشاف. */
    const buildings = method==='spy_drone' ? Object.values(defB).map(b=>({
        type:b.type, ar:b.ar, en:b.en, icon:b.icon, zone:b.zone,
        count:b.count, totalLevel:b.totalLevel,
        level: pct===0 ? b.highestLevel : null,
        levelRange: pct===0 ? null
          : { min:Math.max(0,b.highestLevel-2), max:Math.min(30,b.highestLevel+2) },
        copies: b.copies.filter(c=>c.level>0).map(c=>c.level),
      })).sort((a,b2)=>(b2.level??b2.levelRange.max)-(a.level??a.levelRange.max)) : null;
    const report = { target:{ id:def.id, name:def.name, warPowerApprox:summary.warPowerApprox },
      method, accuracy, limited:false, detected, lostUnit, buildings,
      detectChancePct: Math.round(detectChance*100),
      branches,
      totals:{ count: pct===0 ? grandCount : null,
        countRange: pct===0 ? null : rangeOf(grandCount, pct),
        power: pct===0 ? grandPower : null,
        powerRange: pct===0 ? null : rangeOf(grandPower, pct) },
      defense:{ airDefenseLevel: defB.air_defense.highestLevel,
        radarTier: defRadar.tier, radarRangeKm: defRadar.rangeKm,
        boostDefense: activeBoosts(def.id).defense },
      peace:false };
    const r = db.prepare('INSERT INTO intel_reports(attacker_city,target_city,method,accuracy,detected,report,created_at) VALUES(?,?,?,?,?,?,?)')
      .run(atk.id, def.id, method, accuracy, detected?1:0, JSON.stringify(report), now());
    gainXp(atk.id, detected ? 5 : 15);
    return { reportId:Number(r.lastInsertRowid), report, defenderUserId:def.user_id,
      targetName:def.name,
      notifyText: detected ? {
        ar:`🛰️ اكتشفت دفاعاتك ${opt.ar} من مدينة «${atk.name}»${lostUnit?' وأسقطتها':''}`,
        en:`🛰️ Your defenses detected a ${opt.en} from “${atk.name}”${lostUnit?' and shot it down':''}` } : null };
  });
  /* اكتشاف الدفاعات يظهر في التقارير لا الإشعارات */
  /* التقرير يصل المستطلِع رسالةً في الإشعارات تُفتح منها جدوله العسكري */
  const isSpyDrone = outcome.report.method==='spy_drone';
  notify(u.id,
    isSpyDrone ? `🛸 تقرير تجسس على مدينة «${outcome.targetName}» — افتحه لعرض مستويات مبانيها`
      : `🛰️ تقرير استطلاع قوات وعتاد «${outcome.targetName}» — افتحه لعرض جدول الجيوش`,
    isSpyDrone ? `🛸 Spy report on “${outcome.targetName}” — open it for its building levels`
      : `🛰️ Recon report on forces & equipment of “${outcome.targetName}” — open it for the army table`,
    { kind:'intel', refId:outcome.reportId });
  const response = { ok:true, reportId:outcome.reportId, report:outcome.report,
    city: cityView(accrue(db.prepare('SELECT * FROM cities WHERE id=?').get(attacker.id)),{full:true}) };
  if (idemKey) db.prepare('INSERT OR IGNORE INTO idempotency(user_id,key,response,created_at) VALUES(?,?,?,?)')
    .run(u.id, idemKey, JSON.stringify(response), now());
  sendJson(res,200,response);
});
route('GET','/api/intel', async (req,res,params,query)=>{
  const { u, city } = myCity(req);
  const limit = Math.min(50, Math.max(1, Number(query.get('limit')||20)));
  const rows = db.prepare('SELECT * FROM intel_reports WHERE attacker_city=? ORDER BY id DESC LIMIT ?').all(city.id, limit);
  sendJson(res,200,{ reports: rows.map(r=>({ id:r.id, method:r.method, accuracy:r.accuracy,
    detected:!!r.detected, createdAt:r.created_at, report: JSON.parse(r.report) })) });
});

/* ---------- قواعد عسكرية على الكرة: إنشاء، تدريب، إمداد، استدعاء، هجوم منها ---------- */
function baseGarrison(row){ try{return JSON.parse(row.garrison||'{}');}catch{return {};} }
function baseView(row, own=false){
  const g=baseGarrison(row);
  const power=Object.entries(g).reduce((s,[un,n])=>s+(UNITS[un]?.power||0)*n,0);
  const ownerCity=db.prepare('SELECT map_x,map_y,name,peace_until FROM cities WHERE id=?').get(row.city_id);
  const inboundBase=(()=>{try{const r=db.prepare(`SELECT id,depart_at,arrive_at,mode,attacker_city,from_x,from_y,from_base_id
    FROM attacks WHERE target_base_id=? AND status='inbound' ORDER BY arrive_at LIMIT 1`).get(row.id);
    if(!r)return null;const ac=db.prepare('SELECT map_x,map_y FROM cities WHERE id=?').get(r.attacker_city);
    return {id:r.id,departAt:r.depart_at,arriveAt:r.arrive_at,mode:r.mode,attackerCityId:r.attacker_city,
      fromBaseId:r.from_base_id||null,attackerPosition:r.from_x!=null?{x:r.from_x,y:r.from_y}:(ac?{x:ac.map_x,y:ac.map_y}:null)};}catch{return null;}})();
  return { id:row.id, baseId:row.id, isBase:true, mine:own, name:row.name||'قاعدة عسكرية',
    ownerCityId:row.city_id, status:row.status, position:{x:row.map_x,y:row.map_y},
    originPosition:ownerCity?{x:ownerCity.map_x,y:ownerCity.map_y}:null, /* مسيرة إنشاء القاعدة على الكرة من مدينة صاحبها لموقع القاعدة */
    coords:coordsOf({x:row.map_x,y:row.map_y}), departAt:row.depart_at, arriveAt:row.arrive_at,
    ownerName:ownerCity?.name||'', underPeace:(ownerCity?.peace_until||0)>now(), peaceUntil:ownerCity?.peace_until||0,
    inboundAttack:inboundBase,
    remainingMs:Math.max(0,row.arrive_at-now()), speedBoostPct:row.speed_boost_pct||0, warPowerApprox:Math.round(power/50)*50,
    palaceLevel:'🏕️', color:'#16a34a',
    ...(own?{garrison:g,fuel:row.fuel,ammo:row.ammo,food:row.food,
      training:db.prepare("SELECT id,unit,count,finish_at,speed_boost_pct FROM base_training WHERE base_id=? AND status='training' ORDER BY finish_at").all(row.id)
        .map(t=>({id:t.id,unit:t.unit,count:t.count,finishAt:t.finish_at,speedBoostPct:t.speed_boost_pct||0}))}:{}) };
}
function processDueBases(){
  try{
    const due=db.prepare("SELECT * FROM military_bases WHERE status IN ('enroute','returning') AND arrive_at<=?").all(now());
    for(const b of due){
      const city=db.prepare('SELECT * FROM cities WHERE id=?').get(b.city_id); if(!city)continue;
      if(b.status==='enroute'){
        db.prepare("UPDATE military_bases SET status='active' WHERE id=?").run(b.id);
        notify(city.user_id,`🏕️ وصلت قواتك وأُنشئت «${b.name}» في (${b.map_x}، ${b.map_y}) — تقرير: القاعدة جاهزة للتدريب والهجوم منها والإمداد`,
          `🏕️ Your forces arrived and "${b.name}" was established at (${b.map_x}, ${b.map_y}) — report: ready for training, attacking from it and supplies`,
          {kind:'base',refId:b.id});
      }else{
        tx(()=>{ for(const [un,n] of Object.entries(baseGarrison(b)))
            if(n>0)db.prepare(`INSERT INTO army(city_id,unit,count) VALUES(?,?,?)
              ON CONFLICT(city_id,unit) DO UPDATE SET count=count+excluded.count`).run(b.city_id,un,n);
          db.prepare('UPDATE cities SET fuel=fuel+?,ammo=ammo+? WHERE id=?').run(b.fuel||0,b.ammo||0,b.city_id);
          if(b.food>0)addResources(b.city_id,{food:b.food});
          db.prepare('DELETE FROM military_bases WHERE id=?').run(b.id); });
        notify(city.user_id,`🏕️ عادت قوات «${b.name}» وتمويناتها إلى مدينتك بعد استدعاء القاعدة`,
          `🏕️ "${b.name}" forces and supplies returned to your city after recall`,{kind:'base',refId:b.id});
      }
    }
    const trained=db.prepare("SELECT t.*,b.city_id,b.name base_name FROM base_training t JOIN military_bases b ON b.id=t.base_id WHERE t.status='training' AND t.finish_at<=?").all(now());
    for(const t of trained){
      tx(()=>{ const b=db.prepare('SELECT * FROM military_bases WHERE id=?').get(t.base_id); if(!b)return;
        const g=baseGarrison(b); g[t.unit]=(g[t.unit]||0)+t.count;
        db.prepare('UPDATE military_bases SET garrison=? WHERE id=?').run(JSON.stringify(g),b.id);
        db.prepare("UPDATE base_training SET status='done' WHERE id=?").run(t.id); });
      const city=db.prepare('SELECT user_id FROM cities WHERE id=?').get(t.city_id);
      if(city)notify(city.user_id,`🪖 انتهى تدريب ${t.count} × ${UNITS[t.unit]?.ar||t.unit} في «${t.base_name}» وانضموا لحاميتها`,
        `🪖 Training finished: ${t.count} × ${UNITS[t.unit]?.en||t.unit} joined "${t.base_name}" garrison`,{kind:'base',refId:t.base_id});
    }
  }catch(e){console.error('[bases]',e.message);}
}
route('GET','/api/bases', async (req,res)=>{
  processDueBases();
  const { city } = myCity(req);
  const rows=db.prepare('SELECT * FROM military_bases WHERE city_id=? ORDER BY id').all(city.id);
  const bp=packConfig().packs.base_card;
  sendJson(res,200,{ ok:true, bases:rows.map(b=>baseView(b,true)),
    baseCard:{ owned:packInventory(city.id).base_card||0, price:bp.price, enabled:bp.enabled } });
});
route('POST','/api/bases', async (req,res)=>{
  processDueBases();
  const { u, city } = myCity(req); ensureOwnerMaxed(u);
  const body=await readBody(req);
  const x=Math.max(0,Math.min(10000,Math.round(Number(body.x)||0)));
  const y=Math.max(0,Math.min(10000,Math.round(Number(body.y)||0)));
  const result=tx(()=>{
    const mine=db.prepare('SELECT COUNT(*) c FROM military_bases WHERE city_id=?').get(city.id).c;
    if(mine>=5)throw new HttpError(400,'عندك 5 قواعد عسكرية، وهو الحد الأقصى — استدعِ قاعدة أولًا','base_limit');
    const near=db.prepare('SELECT name FROM cities WHERE ABS(map_x-?)<120 AND ABS(map_y-?)<120 LIMIT 1').get(x,y);
    if(near)throw new HttpError(409,`هذا المكان قريب جدًا من «${near.name}» — اختر مكانًا فارغًا أبعد`,'base_too_close');
    const nearBase=db.prepare('SELECT name FROM military_bases WHERE ABS(map_x-?)<120 AND ABS(map_y-?)<120 LIMIT 1').get(x,y);
    if(nearBase)throw new HttpError(409,`هذا المكان قريب جدًا من «${nearBase.name}» — اختر مكانًا فارغًا أبعد`,'base_too_close');
    const army=armyOf(city.id), forces={};
    for(const [un,raw] of Object.entries(body.forces||{})){
      if(!UNITS[un]||UNITS[un].defensive||un==='spy_plane')throw new HttpError(400,'نوع عتاد غير صالح للقاعدة','unit_unknown',{unit:un});
      const n=Math.max(0,Math.floor(Number(raw)||0));
      if(n>(army[un]||0))throw new HttpError(400,`⚠️ لا تملك إلا ${army[un]||0} من ${UNITS[un].ar}`,'forces_exceed_owned',{unit:un,requested:n,available:army[un]||0});
      if(n>0)forces[un]=n;
    }
    if(!Object.keys(forces).length)throw new HttpError(400,'اختر الجيش الذي سيرسل لإنشاء القاعدة أولًا','forces_required');
    /* بطاقة إنشاء قاعدة عسكرية: تُستهلك عند الإنشاء؛ وطلب الشراء من نفس
       المكان يشتري وينشئ فورًا في عملية واحدة ذرّية كما في نقل المدينة */
    const pack=packConfig().packs.base_card;
    if(!pack.enabled)throw new HttpError(403,'بطاقة إنشاء القاعدة غير مفعّلة حاليًا','pack_disabled');
    let bought=false;
    if(!(packInventory(city.id).base_card>0)){
      if(!body.buyIfNeeded)
        throw new HttpError(409,'لا تملك بطاقة إنشاء قاعدة عسكرية، اطلب شراءها للإنشاء الفوري','pack_required',{cost:pack.price});
      const fresh=db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
      if(fresh.treasury<pack.price)
        throw new HttpError(400,`رصيدك لا يكفي، سعر بطاقة إنشاء القاعدة ${pack.price.toLocaleString('ar-SA')} ريال افتراضي`,
          'insufficient_funds',{cost:pack.price});
      db.prepare('UPDATE cities SET treasury=treasury-? WHERE id=?').run(pack.price,city.id);
      db.prepare(`INSERT INTO city_pack_inventory(city_id,pack_id,count) VALUES(?,?,1)
        ON CONFLICT(city_id,pack_id) DO UPDATE SET count=count+1`).run(city.id,'base_card');
      db.prepare('INSERT INTO pack_log(city_id,pack_id,action,price,detail,created_at) VALUES(?,?,?,?,?,?)')
        .run(city.id,'base_card','buy',pack.price,'buy-and-create-base-instant',now());
      bought=true;
    }
    /* لا قاعدة في البحر ولا فوق الجبل — الرفض قبل استهلاك البطاقة (والمعاملة
       تلغي أي شراء/خصم حدث في نفس الطلب) */
    const rejB = settleRejection(x, y);
    if (rejB) throw settleCityError(rejB);
    consumePack(city.id,'base_card');
    db.prepare('INSERT INTO pack_log(city_id,pack_id,action,price,detail,created_at) VALUES(?,?,?,?,?,?)')
      .run(city.id,'base_card','use',pack.price,`create-base (${x},${y})`,now());
    for(const [un,n] of Object.entries(forces))
      db.prepare('UPDATE army SET count=count-? WHERE city_id=? AND unit=?').run(n,city.id,un);
    const dd=distanceDirection(ensurePosition(city),{x,y});
    const departAt=now(), arriveAt=departAt+travelMs('ground',dd.distanceKm,1); /* 5 دقائق كحد أقصى */
    const name=cleanText(body.name||'',32)||`قاعدة ${city.name} العسكرية`;
    const r=db.prepare(`INSERT INTO military_bases(city_id,name,map_x,map_y,status,garrison,fuel,ammo,food,depart_at,arrive_at,created_at)
      VALUES(?,?,?,?,'enroute',?,100,100,200,?,?,?)`).run(city.id,name,x,y,JSON.stringify(forces),departAt,arriveAt,departAt);
    return { baseId:Number(r.lastInsertRowid), name, x, y, forces, bought, packPrice:pack.price, distanceKm:dd.distanceKm,
      directionAr:dd.directionAr, directionEn:dd.directionEn, departAt, arriveAt };
  });
  notify(u.id,`🏕️ انطلق جيشك لإنشاء «${result.name}» في (${x}، ${y}) — الوصول خلال ${Math.ceil((result.arriveAt-now())/60000)} دقيقة (تقرير إنشاء قاعدة)`,
    `🏕️ Your army set out to establish "${result.name}" at (${x}, ${y}) — arriving in ${Math.ceil((result.arriveAt-now())/60000)} min`,{kind:'base',refId:result.baseId});
  const row=db.prepare('SELECT * FROM military_bases WHERE id=?').get(result.baseId);
  sendJson(res,200,{ ok:true, ...result, base:baseView(row,true),
    city:cityView(accrue(db.prepare('SELECT * FROM cities WHERE id=?').get(city.id)),{full:true}) });
});
route('POST','/api/bases/:id/train', async (req,res,params)=>{
  processDueBases();
  const { city } = myCity(req); const body=await readBody(req);
  const unit=String(body.unit||''), count=Math.floor(Number(body.count||1));
  if(!UNITS[unit]||UNITS[unit].defensive)throw new HttpError(400,'وحدة غير صالحة للتدريب في القاعدة','unit_unknown');
  if(!(count>=1&&count<=500))throw new HttpError(400,'العدد 1-500','count_invalid');
  const result=tx(()=>{
    const b=db.prepare('SELECT * FROM military_bases WHERE id=? AND city_id=?').get(Number(params.id),city.id);
    if(!b)throw new HttpError(404,'القاعدة غير موجودة','base_not_found');
    if(b.status!=='active')throw new HttpError(409,'القاعدة لم تصل/تُستدعى الآن، التدريب بعد وصولها','base_not_active');
    const gTotal=Object.values(baseGarrison(b)).reduce((s,n)=>s+n,0);
    if(gTotal+count>5000)throw new HttpError(400,'حامية القاعدة ممتلئة (5000)','base_capacity');
    const cost=UNITS[unit].cost*count, recipe=recipeFor(unit,count,'shop');
    const fresh=db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
    if(fresh.treasury<cost)throw new HttpError(400,`رصيدك لا يكفي، تحتاج ${cost.toLocaleString('ar-SA')} ريال`,'insufficient_funds',{cost});
    checkResources(fresh,recipe);
    db.prepare('UPDATE cities SET treasury=treasury-? WHERE id=?').run(cost,city.id);
    deductResources(city.id,recipe);
    const finishAt=now()+productionTimeMs(unit,count,5);
    const r=db.prepare('INSERT INTO base_training(base_id,unit,count,finish_at) VALUES(?,?,?,?)')
      .run(b.id,unit,count,finishAt);
    return { trainingId:Number(r.lastInsertRowid), unit, count, cost, finishAt, baseId:b.id };
  });
  sendJson(res,200,{ ok:true, ...result,
    city:cityView(accrue(db.prepare('SELECT * FROM cities WHERE id=?').get(city.id)),{full:true}) });
});
route('POST','/api/bases/:id/supply', async (req,res,params)=>{
  processDueBases();
  const { city } = myCity(req); const body=await readBody(req);
  const fuel=Math.max(0,Math.min(1000,Math.floor(Number(body.fuel||0))));
  const ammo=Math.max(0,Math.min(1000,Math.floor(Number(body.ammo||0))));
  const food=Math.max(0,Math.min(5000,Math.floor(Number(body.food||0))));
  if(!fuel&&!ammo&&!food)throw new HttpError(400,'حدد كمية التموينات: وقود أو ذخيرة أو غذاء','supply_required');
  const result=tx(()=>{
    const b=db.prepare('SELECT * FROM military_bases WHERE id=? AND city_id=?').get(Number(params.id),city.id);
    if(!b)throw new HttpError(404,'القاعدة غير موجودة','base_not_found');
    if(b.status==='returning')throw new HttpError(409,'القاعدة في طريق العودة، لا تُمدّ الآن','base_returning');
    const fresh=db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
    if((fresh.fuel??0)<fuel||(fresh.ammo??0)<ammo)
      throw new HttpError(400,`تموينات مدينتك لا تكفي: عندك وقود ${fresh.fuel??0} وذخيرة ${fresh.ammo??0}`,'supply_insufficient');
    if(food>0)checkResources(fresh,{food});
    db.prepare('UPDATE cities SET fuel=fuel-?,ammo=ammo-? WHERE id=?').run(fuel,ammo,city.id);
    if(food>0)deductResources(city.id,{food});
    db.prepare('UPDATE military_bases SET fuel=fuel+?,ammo=ammo+?,food=food+? WHERE id=?').run(fuel,ammo,food,b.id);
    return { baseId:b.id, fuel, ammo, food };
  });
  const row=db.prepare('SELECT * FROM military_bases WHERE id=?').get(result.baseId);
  sendJson(res,200,{ ok:true, ...result, base:baseView(row,true),
    city:cityView(accrue(db.prepare('SELECT * FROM cities WHERE id=?').get(city.id)),{full:true}) });
});
route('POST','/api/bases/:id/recall', async (req,res,params)=>{
  processDueBases();
  const { city } = myCity(req);
  const result=tx(()=>{
    const b=db.prepare('SELECT * FROM military_bases WHERE id=? AND city_id=?').get(Number(params.id),city.id);
    if(!b)throw new HttpError(404,'القاعدة غير موجودة','base_not_found');
    if(b.status==='returning')throw new HttpError(409,'القاعدة في طريق العودة أصلًا','base_returning');
    const dd=distanceDirection({x:b.map_x,y:b.map_y},ensurePosition(city));
    const departAt=now(), arriveAt=departAt+travelMs('ground',dd.distanceKm,1);
    db.prepare("UPDATE military_bases SET status='returning',depart_at=?,arrive_at=?,speed_boost_pct=0 WHERE id=?").run(departAt,arriveAt,b.id);
    return { baseId:b.id, name:b.name, distanceKm:dd.distanceKm, departAt, arriveAt };
  });
  const row=db.prepare('SELECT * FROM military_bases WHERE id=?').get(result.baseId);
  sendJson(res,200,{ ok:true, ...result, base:baseView(row,true) });
});

/* 3.6.66 ببلاغ وليد: إنشاء القاعدة/مسيرة جنودها تظهر في عدّاد الشاشة كالهجوم
   ويتم تسريعها إن طلب تسريعها — ببطاقات التسريع 25٪/50٪/100٪ قابلة للتكرار،
   تُستهلك إن ملكها وإلا تُشترى وتُفعّل من الخزينة كتسريع مسيرة الهجوم.
   يشمل مسيرة الإنشاء والاستدعاء وتدريب الجنود داخل القاعدة. */
route('POST','/api/bases/:id/speedup', async (req,res,params)=>{
  processDueBases();
  const { city } = myCity(req); const body=await readBody(req);
  const opt=BOOSTS[String(body.boost||'')];
  if(!opt||opt.kind!=='speed')throw new HttpError(400,'بطاقة تسريع غير صالحة','boost_invalid');
  const out=tx(()=>{
    const b=db.prepare('SELECT * FROM military_bases WHERE id=? AND city_id=?').get(Number(params.id),city.id);
    if(!b)throw new HttpError(404,'القاعدة غير موجودة','base_not_found');
    const trainingId=Math.floor(Number(body.trainingId||0))||null;
    let target=null;
    if(trainingId){
      target=db.prepare("SELECT * FROM base_training WHERE id=? AND base_id=? AND status='training'").get(trainingId,b.id);
      if(!target||target.finish_at<=now())throw new HttpError(409,'لا تدريب جارٍ لتسريعه','training_not_active');
    }else if(!['enroute','returning'].includes(b.status)||b.arrive_at<=now())
      throw new HttpError(409,'لا مسيرة قاعدة جارية لتسريعها','base_march_not_active');
    const packId='speed_attack'+opt.percent, inv=packInventory(city.id);
    if((inv[packId]||0)>0)consumePack(city.id,packId);
    else{
      const cost=packConfig().packs[packId]?.price ?? opt.cost;
      const fresh=db.prepare('SELECT treasury FROM cities WHERE id=?').get(city.id);
      if(fresh.treasury<cost)
        throw new HttpError(400,`رصيدك لا يكفي، تحتاج ${cost.toLocaleString('ar-SA')} ريال افتراضي`,'insufficient_funds',{cost});
      db.prepare('UPDATE cities SET treasury=treasury-? WHERE id=?').run(cost,city.id);
    }
    if(trainingId){
      const remaining=Math.max(0,target.finish_at-now());
      const finishAt=now()+Math.max(1,Math.round(remaining/(1+opt.percent/100)));
      db.prepare('UPDATE base_training SET finish_at=?,speed_boost_pct=speed_boost_pct+? WHERE id=?')
        .run(finishAt,opt.percent,trainingId);
      return {baseId:b.id,trainingId,finishAt,remainingMs:finishAt-now(),
        speedBoostPct:(target.speed_boost_pct||0)+opt.percent};
    }
    const remaining=Math.max(0,b.arrive_at-now());
    const arriveAt=now()+Math.max(1,Math.round(remaining/(1+opt.percent/100)));
    db.prepare('UPDATE military_bases SET arrive_at=?,speed_boost_pct=speed_boost_pct+? WHERE id=?')
      .run(arriveAt,opt.percent,b.id);
    return {baseId:b.id,arriveAt,remainingMs:arriveAt-now(),
      speedBoostPct:(b.speed_boost_pct||0)+opt.percent};
  });
  const row=db.prepare('SELECT * FROM military_bases WHERE id=?').get(out.baseId);
  sendJson(res,200,{ok:true,...out,base:row?baseView(row,true):null,
    city:cityView(db.prepare('SELECT * FROM cities WHERE id=?').get(city.id),{full:true})});
});

/* ---------- الغزو: بري / صاروخي / جوي / مشترك ---------- */
function loseUnits(cityId, army, candidates, maxLoss, applyDb=true){
  const losses = {};
  let remaining = maxLoss;
  const pool = candidates.filter(un=>army[un]>0);
  while (remaining > 0 && pool.length) {
    const un = pool[Math.floor(Math.random()*pool.length)];
    const n = Math.min(army[un]-(losses[un]||0), 1+Math.floor(Math.random()*Math.min(remaining,5)));
    if (n<=0) { pool.splice(pool.indexOf(un),1); continue; }
    losses[un] = (losses[un]||0)+n; remaining -= n;
    if ((losses[un]||0) >= army[un]) pool.splice(pool.indexOf(un),1);
  }
  if (applyDb) for (const [un,n] of Object.entries(losses))
    db.prepare('UPDATE army SET count=count-? WHERE city_id=? AND unit=?').run(n, cityId, un);
  return losses;
}
const sumLosses = o => Object.values(o).reduce((s,n)=>s+n,0);
/* إطلاق هجوم: القوات في الطريق بزمن وصول حقيقي، ويصل المهاجم إشعار
   فوري فيه أيقونات صغيرة لتسريع القوات وزيادة قوة الهجوم قبل الوصول
   (كلما زادت السرعة قلّ وقت الوصول). عند الوصول يُحسم ويظهر التقرير
   الكامل في سجل المعارك وإشعارًا للطرفين، والنار دقيقة عند الإصابة.
   قاعدة حمامة السلام: تمنع إطلاق هجوم جديد. */
async function handleInvasion(req,res,modeOverride){
  processDueAttacks();
  const { u } = myCity(req); ensureOwnerMaxed(u); const attacker = getCityByUser(u.id); const body = await readBody(req); /* عتاد المالك يُعبّأ دائمًا قبل الهجوم */
  const mode = modeOverride || String(body.mode||'missile');
  const opt = INVASION[mode];
  if (!opt) throw new HttpError(400,'نمط غزو غير صالح','invasion_invalid');
  const idemKey = cleanText(req.headers['idempotency-key']||'', 80);
  if (idemKey) {
    const prev = db.prepare('SELECT response FROM idempotency WHERE user_id=? AND key=?').get(u.id, idemKey);
    if (prev) return sendJson(res,200,JSON.parse(prev.response));
  }
  if (!rateLimit(`attack:${u.id}`, 30, 60e3)) throw new HttpError(429,'هجمات كثيرة، انتظر','rate_limited');
  const targetCityId = Number(body.targetCityId), type = String(body.buildingType||'palace');
  const targetBaseId = Math.floor(Number(body.targetBaseId||0))||null; /* 3.6.68: مهاجمة قاعدة عسكرية */
  const targetSlot = Math.max(1,Math.min(MAX_COPIES,
    Math.floor(Number(body.targetSlot??body.buildingSlot??body.slot??1))||1));
  const plan = ATTACK_PLANS[String(body.plan||'direct')] ? String(body.plan||'direct') : 'direct';
  const missileType = OFFENSIVE_MISSILES.includes(String(body.missileType||''))
    ? String(body.missileType) : 'missile';
  const part = PARTS[body.part] ? body.part : (PART_BY_AR[body.part] || 'main');
  if (!BUILDINGS[type]) throw new HttpError(400,'هدف غير صالح','target_invalid');
  const launched = tx(()=>{
    const atk = db.prepare('SELECT * FROM cities WHERE id=?').get(attacker.id);
    const targetBase = targetBaseId ? db.prepare('SELECT * FROM military_bases WHERE id=?').get(targetBaseId) : null;
    if (targetBaseId && !targetBase) throw new HttpError(404,'القاعدة المستهدفة غير موجودة','base_not_found');
    if (targetBase && targetBase.status!=='active')
      throw new HttpError(409,'القاعدة في الطريق/عائدة الآن، تُهاجم بعد إنشائها في موقعها','base_not_active');
    const def = db.prepare('SELECT * FROM cities WHERE id=?').get(targetBase?targetBase.city_id:targetCityId);
    if (!def) throw new HttpError(404,'المدينة المستهدفة غير موجودة','city_not_found');
    if (def.id === atk.id) throw new HttpError(400,targetBase?'لا تهاجم قاعدتك':'لا تهاجم مدينتك','attack_own_city');
    if (def.peace_until > now()) throw new HttpError(403,'🕊️ هذه المدينة تحت حماية حمامة السلام، لا يمكن مهاجمتها','peace_protected',{peaceUntil:def.peace_until});
    if (now() - atk.last_attack_at < ATTACK_COOLDOWN_MS) throw new HttpError(429,'انتظر قبل الهجوم التالي','attack_cooldown');
    const fromBaseId = Math.floor(Number(body.fromBaseId||0))||null;
    const fromBase = fromBaseId ? db.prepare('SELECT * FROM military_bases WHERE id=? AND city_id=?').get(fromBaseId,atk.id) : null;
    if (fromBaseId && !fromBase) throw new HttpError(404,'القاعدة غير موجودة','base_not_found');
    if (fromBase && fromBase.status!=='active') throw new HttpError(409,'القاعدة لم تصل/تُستدعى الآن، الهجوم منها بعد وصولها','base_not_active');
    const atkArmy = fromBase ? {...Object.fromEntries(Object.keys(UNITS).map(u=>[u,0])), ...baseGarrison(fromBase)} : armyOf(atk.id);
    const groundUnits = GROUND_UNITS, airUnits = STRIKE_AIR_UNITS, navalUnits = NAVAL_UNITS;
    /* عتاد مختار يدويًا من شاشة الهجوم: يُتحقق منه ضد المخزون الفعلي */
    const chosen = (body.forces && typeof body.forces==='object') ? body.forces : null;
    /* عدد الهجوم لا يتجاوز المملوك المتاح من النوع: التجاوز يُرفض صراحة ولا يُقتطع بصمت */
    if (chosen) for (const [un,raw] of Object.entries(chosen)) {
      if (!UNITS[un]) throw new HttpError(400,'نوع عتاد غير معروف','unit_unknown',{unit:un});
      const requested = Math.floor(Number(raw)||0), available = atkArmy[un]||0;
      if (requested > available) throw new HttpError(400,
        `⚠️ لا تملك إلا ${available} من ${UNITS[un].ar}، فلا يمكنك الهجوم بـ ${requested} — ضع عددًا لا يتجاوز ما تملك`,
        'forces_exceed_owned',{unit:un,unitAr:UNITS[un].ar,unitEn:UNITS[un].en,requested,available});
    }
    const chosenCount = un => chosen ? Math.max(0,Math.min(atkArmy[un]||0,
      Math.floor(Number(chosen[un])||0))) : (atkArmy[un]||0);
    const atkB = buildingsOf(atk.id);
    const _cmdId=String(body.commanderId||'');
    const commanderId = COMMANDERS[_cmdId] && (atkB.palace.level||1)>=COMMANDERS[_cmdId].unlockLevel ? _cmdId : '';
    const chosenArmy = {}; for (const un of Object.keys(UNITS)) chosenArmy[un]=chosenCount(un);
    const navalPower = armyPower(atkB,chosenArmy,navalUnits);
    const airPower = armyPower(atkB,chosenArmy,airUnits);
    /* عند اختيار العتاد يدويًا (قائمة أنواع الهجوم) يُحترم العدد الذي وضعه اللاعب لكل نوع،
       ويجوز الجمع بين أي أنواع دون فرض قوات من كل فرع. بلا اختيار يدوي يبقى السلوك القديم. */
    const chosenMissiles = OFFENSIVE_MISSILES.reduce((sum,un)=>sum+chosenCount(un),0);
    const chosenTotal = Object.keys(UNITS).filter(un=>!UNITS[un].defensive&&un!=='spy_plane')
      .reduce((sum,un)=>sum+chosenCount(un),0);
    if (chosen && chosenTotal<1)
      throw new HttpError(400,'اختر نوع الهجوم وضع العدد الذي تريد أولًا','forces_required');
    if ((mode==='ground'||(mode==='combined'&&!chosen)) && (chosenCount('infantry')<10 || TANK_UNITS.reduce((sum,un)=>sum+chosenCount(un),0)+chosenCount('armor')<1))
      throw new HttpError(400,'الغزو البري يحتاج 10 مشاة على الأقل ودبابة أو مدرعة','ground_forces_required');
    if ((mode==='air'||(mode==='combined'&&!chosen)) && airPower<=0)
      throw new HttpError(400,'الغزو الجوي يحتاج مقاتلات أو مروحيات أو مسيّرات','air_forces_required');
    if (mode==='naval' && navalPower<=0)
      throw new HttpError(400,'الغزو البحري يحتاج سفنًا أو غواصات من الميناء والقاعدة البحرية','naval_forces_required');
    if (mode==='missile' && chosenMissiles<1)
      throw new HttpError(400,`ليس لديك ${UNITS[missileType].ar}، اصنعه أولًا أو اختر نوعًا آخر`,'no_missiles',{unit:missileType});
    if (mode==='combined' && !chosen && chosenCount(missileType)<1)
      throw new HttpError(400,`ليس لديك ${UNITS[missileType].ar}، اصنعه أولًا أو اختر نوعًا آخر`,'no_missiles',{unit:missileType});
    if (fromBase && ((fromBase.fuel??0) < opt.fuel || (fromBase.ammo??0) < opt.ammo))
      throw new HttpError(400,`لا تنطلق القوات من القاعدة: تحتاج ${opt.fuel} وقود و${opt.ammo} ذخيرة، وعندها وقود ${fromBase.fuel??0} وذخيرة ${fromBase.ammo??0} — أمِدّ القاعدة بالتموينات أولًا`,'supply_insufficient',{fuel:opt.fuel,ammo:opt.ammo});
    if (!fromBase && ((atk.fuel??100) < opt.fuel || (atk.ammo??100) < opt.ammo))
      throw new HttpError(400,`لا تنطلق القوات: هذا الغزو يحتاج ${opt.fuel} وقود مكرر و${opt.ammo} ذخيرة — املأ محطات الوقود من النفط أولًا`,'supply_insufficient',{fuel:opt.fuel,ammo:opt.ammo});
    const opResources=operationResources(mode);
    checkResources(atk,opResources);
    const defB = buildingsOf(def.id), targetAll = defB[type];
    const target = targetAll.copies.find(c=>c.slot===targetSlot);
    if (!targetBase && (!target?.level || target.hp <= 0)) throw new HttpError(400,'هذه المنشأة/النسخة مدمرة أو غير مبنية','target_destroyed',{slot:targetSlot});
    // القوات المنطلقة تُحجز من الجيش حتى عودة الناجين عند الحسم
    const forces = {};
    const commit = list => list.forEach(un=>{ const n=chosenCount(un); if (n>0) forces[un]=n; });
    if (chosen && mode==='missile') commit(OFFENSIVE_MISSILES); /* العدد الذي وضعه اللاعب لكل صاروخ */
    else if (mode==='missile') forces[missileType] = 1;
    else if (mode==='ground') commit(groundUnits);
    else if (mode==='air') commit(airUnits);
    else if (mode==='naval') commit(navalUnits);
    else if (chosen) commit([...groundUnits, ...airUnits, ...navalUnits, ...OFFENSIVE_MISSILES]);
    else { commit([...groundUnits, ...airUnits, ...navalUnits]); forces[missileType] = 1; }
    if (fromBase) {
      const g=baseGarrison(fromBase);
      for (const [un,n] of Object.entries(forces)) g[un]=Math.max(0,(g[un]||0)-n);
      db.prepare('UPDATE military_bases SET garrison=?, fuel=fuel-?, ammo=ammo-? WHERE id=?')
        .run(JSON.stringify(g), opt.fuel, opt.ammo, fromBase.id);
      db.prepare('UPDATE cities SET last_attack_at=? WHERE id=?').run(now(), atk.id);
    } else {
      for (const [un,n] of Object.entries(forces))
        db.prepare('UPDATE army SET count=count-? WHERE city_id=? AND unit=?').run(n, atk.id, un);
      db.prepare('UPDATE cities SET fuel=fuel-?, ammo=ammo-?, last_attack_at=? WHERE id=?')
        .run(opt.fuel, opt.ammo, now(), atk.id);
    }
    deductResources(atk.id,opResources);
    const originPos = fromBase ? {x:fromBase.map_x,y:fromBase.map_y} : ensurePosition(atk);
    const targetPos = targetBase ? {x:targetBase.map_x,y:targetBase.map_y} : ensurePosition(def);
    const dd = distanceDirection(originPos, targetPos);
    // سرعة الوصول حسب نوع الصاروخ أو متوسط سرعة الطائرات المنطلقة
    let speedFactor = 1;
    if (mode==='missile') speedFactor = (weaponStats(atkB,missileType).speed||8)/8;
    else if (mode==='air'||mode==='combined'){
      const tot = airUnits.reduce((sum,un)=>sum+(forces[un]||0),0);
      const avg = tot? airUnits.reduce((sum,un)=>sum+(forces[un]||0)*(weaponStats(atkB,un).speed||8),0)/tot : 8;
      speedFactor = mode==='combined' ? (avg/8 + (weaponStats(atkB,missileType).speed||8)/8)/2 : avg/8;
    } else if (mode==='naval'){
      const tot = navalUnits.reduce((sum,un)=>sum+(forces[un]||0),0);
      const avg = tot? navalUnits.reduce((sum,un)=>sum+(forces[un]||0)*(weaponStats(atkB,un).speed||6),0)/tot : 6;
      speedFactor = avg/8;
    }
    const departAt = now(), basePlannedTravelMs = travelMs(mode, dd.distanceKm, speedFactor);
    const speedBoostPct = activeBoosts(atk.id).speed;
    const plannedTravelMs = Math.round(basePlannedTravelMs/(1+speedBoostPct/100)); /* تسريع وصول فعلي */
    const arriveAt = departAt + plannedTravelMs; /* وصول حقيقي: فرصة للتعزيز من الإشعار قبل الوصول */
    /* كشف الرادار: يرصد الرادار الهجوم لحظة انطلاقه ويحدد نوعه،
       ودقة معلوماته (المهاجم والأعداد) بقدر مستوى قطاعه المواجه. */
    const incomingDir = distanceDirection(targetPos, originPos);
    const radar = radarForDirection(defB, incomingDir.directionEn);
    const detectAt = departAt;
    const r = db.prepare(`INSERT INTO attacks(attacker_city,defender_city,mode,target_type,part,forces,
      distance_km,depart_at,arrive_at,status,created_at,detect_at,radar_tier,missile_type,target_slot,plan,commander_id,planned_travel_ms,base_travel_ms,speed_boost_pct,from_base_id,from_x,from_y,target_base_id,target_x,target_y)
      VALUES(?,?,?,?,?,?,?,?,?,'inbound',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(atk.id, def.id, mode, type, part, JSON.stringify(forces), dd.distanceKm, departAt, arriveAt,
        departAt, detectAt, radar.tier, missileType, targetSlot, plan, commanderId, plannedTravelMs, basePlannedTravelMs, speedBoostPct,
        fromBase?fromBase.id:null, originPos.x, originPos.y,
        targetBase?targetBase.id:null, targetPos.x, targetPos.y);
    return { attackId:Number(r.lastInsertRowid), mode, status:'inbound',
      departAt, arriveAt, travelMs:plannedTravelMs, plannedTravelMs, basePlannedTravelMs, speedBoostPct, attackBoostPct:0, distanceKm:dd.distanceKm,
      directionAr:dd.directionAr, directionEn:dd.directionEn, forces,
      defenderName:targetBase?targetBase.name:def.name, defenderUserId:def.user_id, attackerName:atk.name, fromBaseId:fromBase?fromBase.id:null, fromBaseName:fromBase?fromBase.name:null,
      targetBaseId:targetBase?targetBase.id:null, targetBaseName:targetBase?targetBase.name:null,
      missileType, missileAr:UNITS[missileType].ar, missileEn:UNITS[missileType].en,
      defenderCoords:coordsOf(targetPos), targetType:type, targetSlot, targetPart:part, plan, commanderId, planAr:ATTACK_PLANS[plan].ar, planEn:ATTACK_PLANS[plan].en, supply:{fuel:opt.fuel,ammo:opt.ammo,resources:opResources} };
  });
  processDetections(); // رادار المدافع يرصد نوع الهجوم فور انطلاقه
  /* لا إشعار هجوم: التقرير وأيقونات التسريع والقوة في سجل المعارك/التقارير فقط */
  const response = { ok:true, ...launched,
    attackId: launched.attackId, status: launched.status,
    city: cityView(accrue(db.prepare('SELECT * FROM cities WHERE id=?').get(attacker.id)),{full:true}) };
  if (idemKey) db.prepare('INSERT OR IGNORE INTO idempotency(user_id,key,response,created_at) VALUES(?,?,?,?)')
    .run(u.id, idemKey, JSON.stringify(response), now());
  sendJson(res,200,response);
}
/* إرجاع الناجين فعليًا إلى جيش المهاجم أو حامية قاعدته عند اكتمال العودة */
function creditReturnedForces(cityId, fromBaseId, forces){
  for (const [un,n] of Object.entries(forces||{})) {
    if (!(n>0)) continue;
    if (fromBaseId) {
      const bb=db.prepare('SELECT * FROM military_bases WHERE id=?').get(fromBaseId);
      if (bb) { const g=baseGarrison(bb); g[un]=(g[un]||0)+n;
        db.prepare('UPDATE military_bases SET garrison=? WHERE id=?').run(JSON.stringify(g),bb.id);
        continue; }
    }
    db.prepare('UPDATE army SET count=count+? WHERE city_id=? AND unit=?').run(n, cityId, un);
  }
}
/* اكتمال طريق العودة: الناجون يصلون مدينتهم/قاعدتهم بعد مدة تساوي مدة الذهاب */
function processDueReturns(){
  const due=db.prepare(`SELECT * FROM attacks WHERE return_arrive_at>0 AND returned_at=0
    AND return_arrive_at<=? ORDER BY return_arrive_at LIMIT 50`).all(now());
  for (const row of due) {
    const upd=db.prepare('UPDATE attacks SET returned_at=? WHERE id=? AND returned_at=0')
      .run(now(), row.id);
    if (!upd.changes) continue;
    let forces={}; try{ forces=JSON.parse(row.return_forces||'{}'); }catch{}
    creditReturnedForces(row.attacker_city, row.from_base_id, forces);
  }
  return due.length;
}
/* حسم هجوم وصل: لقطة قبل الضرر، معركة كاملة، عودة الناجين، تقارير وإشعارات للطرفين */

/* 3.6.68 بطلب وليد: أي مدينة تستطيع مهاجمة القواعد العسكرية.
   إن هُزمت القاعدة تعود حاميتها الناجية وتمويناتها بمسيرة واضحة إلى
   المدينة الأساسية، وإن لم تُهزم تبقى مكانها. */
function resolveBaseAttack(row){
  const mode=row.mode, opt=INVASION[mode], forces=JSON.parse(row.forces||'{}');
  const outcome=tx(()=>{
    const atk=db.prepare('SELECT * FROM cities WHERE id=?').get(row.attacker_city);
    const def=db.prepare('SELECT * FROM cities WHERE id=?').get(row.defender_city);
    const base=db.prepare('SELECT * FROM military_bases WHERE id=?').get(row.target_base_id);
    const atkB=buildingsOf(atk.id), defB=buildingsOf(def.id);
    const garrison=base?baseGarrison(base):{};
    const powerOf=(b,army)=>Object.entries(army).reduce((sum,[un,n])=>
      sum+(n>0&&UNITS[un]?weaponStats(b,un).power*n:0),0);
    const atkBoost=activeBoosts(atk.id);
    const incomingPower=powerOf(atkB,forces)*(1+Math.max(atkBoost.attack,row.attack_boost_pct||0)/100);
    const garrisonPower=powerOf(defB,garrison);
    const defensePower=garrisonPower+150+((base?.fuel||0)+(base?.ammo||0))*.15; /* تحصين القاعدة وتمويناتها */
    const ratio=incomingPower/Math.max(1,defensePower);
    const baseDefeated=!!base&&base.status==='active'&&ratio>=1.05;
    const breached=baseDefeated, repelled=!baseDefeated;
    const damage=baseDefeated?Math.round(60+Math.min(240,incomingPower/20)):0;
    const defLossPct=baseDefeated?Math.min(.45,.22+ratio*.08):Math.min(.16,.04+ratio*.07);
    const defenderLosses={}, remainingGarrison={};
    for(const [un,n] of Object.entries(garrison)){
      if(!(n>0))continue;
      const loss=Math.min(n,Math.floor(n*defLossPct)+(n>=5?1:0));
      if(loss>0)defenderLosses[un]=loss;
      if(n-loss>0)remainingGarrison[un]=n-loss;
    }
    const atkLossPct=baseDefeated?Math.min(.18,.03+1/Math.max(1,ratio)*.05):Math.min(.35,.10+ratio*.10);
    const attackerLosses={}, missilesExpended={}, returnedForces={};
    for(const [un,n] of Object.entries(forces)){
      if(!(n>0))continue;
      if(UNITS[un]?.branch==='missile'){missilesExpended[un]=n;returnedForces[un]=0;continue;}
      const loss=Math.min(n,Math.floor(n*atkLossPct));
      if(loss>0)attackerLosses[un]=loss;
      returnedForces[un]=Math.max(0,n-loss);
    }
    const returnMs=Math.max(0,row.base_travel_ms>0?row.base_travel_ms:row.arrive_at-row.depart_at);
    const returningTotal=Object.values(returnedForces).reduce((a,n)=>a+n,0);
    const returnDepartAt=returningTotal>0&&returnMs>0?now():0;
    const returnArriveAt=returnDepartAt?returnDepartAt+returnMs:0;
    /* 3.6.79: القوة الحربية قبل/بعد للمهاجم والمدافع (جيشه + حامية قاعدته) */
    const _mergeArmy=(base,add)=>{const o={...base};
      for(const [un,n] of Object.entries(add||{}))o[un]=(o[un]||0)+(n||0);return o;};
    const _atkDbArmy=armyOf(atk.id), _defDbArmy=armyOf(def.id);
    const attackerPowerBefore=warPower(atk,atkB,_mergeArmy(_atkDbArmy,forces),atkBoost,commandersOf(atk.id)).total;
    const attackerPowerAfter=warPower(atk,atkB,_mergeArmy(_atkDbArmy,returnedForces),atkBoost,commandersOf(atk.id)).total;
    const defenderPowerBefore=warPower(def,defB,_mergeArmy(_defDbArmy,garrison),activeBoosts(def.id),commandersOf(def.id)).total;
    const defenderPowerAfter=warPower(def,defB,_mergeArmy(_defDbArmy,remainingGarrison),activeBoosts(def.id),commandersOf(def.id)).total;
    if(!returnArriveAt)creditReturnedForces(atk.id,row.from_base_id,returnedForces);
    let baseReturnDepartAt=0, baseReturnArriveAt=0;
    if(base){
      if(baseDefeated){
        const dd=distanceDirection({x:base.map_x,y:base.map_y},ensurePosition(def));
        baseReturnDepartAt=now(); baseReturnArriveAt=baseReturnDepartAt+travelMs('ground',dd.distanceKm,1);
        db.prepare(`UPDATE military_bases SET garrison=?,status='returning',depart_at=?,arrive_at=?,speed_boost_pct=0 WHERE id=?`)
          .run(JSON.stringify(remainingGarrison),baseReturnDepartAt,baseReturnArriveAt,base.id);
      }else{
        db.prepare('UPDATE military_bases SET garrison=? WHERE id=?')
          .run(JSON.stringify(remainingGarrison),base.id);
      }
    }
    const chosenCmd=COMMANDERS[row.commander_id||''];
    const detail=baseDefeated
      ?`🏕️ هُزمت قاعدة «${base.name}» أمام ${opt.ar} من مدينة «${atk.name}» — تعود حاميتها الناجية وتمويناتها بمسيرة واضحة إلى مدينتها الأساسية «${def.name}»`
      :`🏕️ لم تُهزم قاعدة «${base?.name||''}» أمام ${opt.ar} من مدينة «${atk.name}» — صمدت حاميتها وبقيت القاعدة مكانها`;
    const detailEn=baseDefeated
      ?`🏕️ Base "${base.name}" was defeated by the ${opt.en} from "${atk.name}" — its surviving garrison and supplies return in a clear march to its home city "${def.name}"`
      :`🏕️ Base "${base?.name||''}" was not defeated by the ${opt.en} from "${atk.name}" — its garrison held and the base stays in place`;
    const report={mode,modeAr:opt.ar,modeEn:opt.en,forces,
      attackerPowerBefore,attackerPowerAfter,defenderPowerBefore,defenderPowerAfter,
      commander:chosenCmd?{id:row.commander_id,ar:chosenCmd.ar,en:chosenCmd.en,rankAr:chosenCmd.rankAr,rankEn:chosenCmd.rankEn,icon:chosenCmd.icon,bg:chosenCmd.bg,uniform:chosenCmd.uniform,bonus:chosenCmd.bonus}:null,
      targetBaseId:row.target_base_id,targetBaseName:base?.name||'',baseDefeated,
      baseReturnDepartAt,baseReturnArriveAt,breached,repelled,defenderWon:repelled,
      fireStarted:baseDefeated,damage,loot:0,lootResources:{},
      attackerLosses,defenderLosses,equipmentLosses:defenderLosses,
      equipmentLost:Object.values(defenderLosses).reduce((a,n)=>a+n,0),
      defenseSystemsLost:0,defenderTotalLost:Object.values(defenderLosses).reduce((a,n)=>a+n,0),
      missilesExpended,missilesExpendedTotal:Object.values(missilesExpended).reduce((a,n)=>a+n,0),
      aircraftShotDown:{},shotDown:0,returnedForces,returnedTotal:returningTotal,
      returnMs,returnDepartAt,returnArriveAt,returning:!!returnArriveAt,
      incomingPower:Math.round(incomingPower),garrisonPower:Math.round(garrisonPower),
      defensePower:Math.round(defensePower),attackVsDefense:Math.round(ratio*100)/100,
      travelMs:row.arrive_at-row.depart_at,distanceKm:row.distance_km,
      target:{type:'military_base',slot:1,ar:`🏕️ ${base?.name||'قاعدة عسكرية'}`,en:`🏕️ ${base?.name||'Military base'}`,
        part:row.part,partAr:PARTS[row.part]?.ar||'',partEn:PARTS[row.part]?.en||'',
        levelBefore:0,levelAfter:0,hpBefore:0,hpAfter:0,maxHp:0,destroyed:false},
      explanationAr:baseDefeated?'قوة الهجوم فاقت قوة حامية القاعدة وتحصينها، فهُزمت وعادت لمدينتها الأساسية.'
        :'قوة حامية القاعدة وتحصينها صدّت الهجوم، فبقيت القاعدة مكانها.',
      explanationEn:baseDefeated?'Attack power beat the base garrison and fortification, so it was defeated and returns home.'
        :'The base garrison and fortification repelled the attack, so the base stays in place.'};
    const r=db.prepare(`INSERT INTO battles(attacker_city,defender_city,target_type,part,damage,loot,detail,detail_en,mode,report,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(atk.id,def.id,row.target_type,row.part,damage,0,detail,detailEn,mode,JSON.stringify(report),now());
    gainXp(atk.id,opt.xp+(baseDefeated?20:0),baseDefeated?3:-2);
    gainXp(def.id,15,baseDefeated?-3:3);
    const out={battleId:Number(r.lastInsertRowid),attackId:row.id,mode,status:'resolved',
      intercepted:repelled,damage,loot:0,lootResources:{},losses:sumLosses(attackerLosses),
      attackerLosses,defenderLosses,missilesExpended,aircraftShotDown:{},returnedForces,report,detail,detailEn,
      target:report.target,targetBaseId:row.target_base_id,targetBaseName:base?.name||'',baseDefeated,
      defenderName:base?.name||def.name,defenderUserId:def.user_id,attackerName:atk.name,attackerUserId:atk.user_id,
      attackerCityId:atk.id,defenderCityId:def.id,defenderIsNpc:false,attackerPalaceLevel:atkB.palace.level};
    db.prepare(`UPDATE attacks SET status='resolved',battle_id=?,result=?,return_depart_at=?,return_arrive_at=?,return_forces=?,returned_at=? WHERE id=?`)
      .run(out.battleId,JSON.stringify(out),returnDepartAt,returnArriveAt,JSON.stringify(returnedForces),returnArriveAt?0:now(),row.id);
    return out;
  });
  if(outcome.baseDefeated){
    notify(outcome.defenderUserId,
      `🏕️ هُزمت قاعدتك «${outcome.targetBaseName}» — تعود حاميتها الناجية بمسيرة واضحة إلى مدينتك الأساسية`,
      `🏕️ Your base "${outcome.targetBaseName}" was defeated — its surviving garrison returns in a clear march to your home city`,
      {kind:'base',refId:outcome.targetBaseId});
  }
  return outcome;
}
function resolveAttack(row){
  if(row.target_base_id)return resolveBaseAttack(row);
  const mode = row.mode, opt = INVASION[mode], type = row.target_type, part = row.part;
  const forces = JSON.parse(row.forces||'{}');
  const outcome = tx(()=>{
    const atk = db.prepare('SELECT * FROM cities WHERE id=?').get(row.attacker_city);
    const def = db.prepare('SELECT * FROM cities WHERE id=?').get(row.defender_city);
    const atkArmy = {}; for (const un of Object.keys(UNITS)) atkArmy[un]=forces[un]||0;
    const defArmy = armyOf(def.id);
    const groundUnits = GROUND_UNITS, airUnits = STRIKE_AIR_UNITS, navalUnits = NAVAL_UNITS;
    const atkB = buildingsOf(atk.id), defB = buildingsOf(def.id), targetAll = defB[type];
    const targetSlot = Math.max(1,Math.min(MAX_COPIES,row.target_slot||1));
    const target = targetAll.copies.find(c=>c.slot===targetSlot)
      || {slot:targetSlot,level:0,hp:0,maxHp:0};
    const productionBefore=resourceProduction(defB), incomeBefore=incomePerHour(defB);
    const facilityProductionBefore=targetAll.productionLevel;
    const navalPower = armyPower(atkB,atkArmy,navalUnits);
    const defNavalPower = armyPower(defB,defArmy,navalUnits);
    const groundPower = armyPower(atkB,atkArmy,groundUnits);
    const airPower = armyPower(atkB,atkArmy,airUnits);
    const snapshotId = captureSnapshot(def, 'pre_attack', atk.name);
    const atkBoostCity = activeBoosts(atk.id), defBoost0 = activeBoosts(def.id);
    const atkBoost = { ...atkBoostCity, attack: Math.max(atkBoostCity.attack, row.attack_boost_pct||0) }; /* تعزيز الإشعار قبل الوصول */
    const ready = (def.defense_ready_until||0) > now();
    const defenseBoostPct = row.defense_boost_pct||0; /* تعزيز دفاعات هذا الهجوم من إشعار الرادار قبل الوصول */
    const defBoost = { ...defBoost0, defense: Math.max(defBoost0.defense, defenseBoostPct) + (ready?25:0) };
    const atkCmd = commandersOf(atk.id), defCmd = commandersOf(def.id);
    const weather = weatherToday();
    const moralePct = ((atk.morale??50)-50)/5;
    const adBefore=airDefenseState(def,defB);
    const defSysBefore=defenseSystems(def,defB);
    const sysById=Object.fromEntries(defSysBefore.map(d=>[d.id,d]));
    const catPower=pred=>Object.entries(forces).reduce((sum,[un,n])=>sum+(n>0&&UNITS[un]&&pred(un)?weaponStats(atkB,un).power*n:0),0);
    const incomingDrone=forces.drone||0;
    const incomingNaval=Object.entries(forces).filter(([un,n])=>n>0&&NAVAL_UNITS.includes(un)).reduce((a,[,n])=>a+n,0);
    const incomingArmor=Object.entries(forces).filter(([un,n])=>n>0&&(un==='armor'||TANK_UNITS.includes(un))).reduce((a,[,n])=>a+n,0);
    /* تزامن واقعي: قوة عتاد المهاجم القادم مقابل عدد الدفاعات.
       عتاد ضخم يُغرق الدفاعات فيسحقها من أول هجمة، وهجوم ضعيف يخدشها فقط. */
    const baseIncomingPower=Object.entries(forces).reduce((s,[un,n])=>
      s+(UNITS[un]?weaponStats(atkB,un).power*n:0),0); /* قوة العتاد تشمل ليفل منشأته */
    /* بطاقة تعزيز الهجوم +25٪/+50٪ ترفع قوة الهجوم فعليًا ضد الدفاعات والضرر */
    const incomingPower=baseIncomingPower*(1+atkBoost.attack/100);
    const incomingCount=Object.values(forces).reduce((s,n)=>s+n,0);
    const attackerWeaponLevel=incomingCount?Object.entries(forces).reduce((s,[un,n])=>
      s+(UNITS[un]?weaponStats(atkB,un).level*n:0),0)/incomingCount:0;
    const defenderDefenseLevel=Math.max(defB.air_defense.highestLevel||0,
      weaponStats(defB,'patriot').level, defB[type]?.highestLevel||0);
    /* فرق الليفلات: عتاد مهاجم أعلى ليفلًا يضرب أقوى، ودفاعات أعلى ليفلًا تصدّ أفضل */
    const levelFactor=Math.max(.6,Math.min(1.8,1+(attackerWeaponLevel-defenderDefenseLevel)*.03));
    const overwhelm=adBefore.capacity
      ?Math.max(.1,Math.min(1,(adBefore.current*3+300)/(incomingPower+300))):1;
    const airDef = (defB.air_defense.totalLevel||defB.air_defense.highestLevel) * (defB.power.hp>0?1:0.4)
      * (adBefore.capacity?(.15+.85*adBefore.pct):1) * overwhelm
      * (1+defenseBoostPct/100*0.6) * (ready?1.25:1); /* تعزيز الدفاعات والاستعداد يرفعان الاعتراض فعليًا */
    /* كل نوع دفاع بقوته الخاصة ضد هدفه فقط، بحسب عدده المتبقي ومستواه */
    const sysStrength=id=>{const d=sysById[id]; if(!d||d.capacity<=0||d.current<=0)return 0;
      return (d.level||0)*(defB.power.hp>0?1:0.4)*(.15+.85*d.pct)*overwhelm*(1+defenseBoostPct/100*0.6)*(ready?1.25:1);};
    const catStrength=cat=>{const w=defSysBefore.reduce((sum,d)=>sum+(d.pref?.[cat]||0),0)||1;
      return defSysBefore.reduce((sum,d)=>sum+sysStrength(d.id)*(d.pref?.[cat]||0),0)/Math.max(1,w);}; /* مشتركة بأفضلية دون تضخيم القوة الكلية */
    const antiAirDef=catStrength('air'), antiMissileDef=catStrength('missile'),
      antiArmorDef=catStrength('armor'), antiDroneDef=catStrength('drone'), antiNavalDef=catStrength('naval');
    const defGroundPower = armyPower(defB,defArmy,groundUnits);
    const defAirPower = armyPower(defB,defArmy,airUnits);
    const rand = 0.8 + Math.random()*0.4;
    let intercepted = false, damage = 0;
    const missileType = OFFENSIVE_MISSILES.includes(row.missile_type) ? row.missile_type : 'missile';
    const mWs = weaponStats(atkB,missileType);
    const mStats = { ...UNITS[missileType], power:mWs.power, accuracy:mWs.accuracy, speed:mWs.speed };
    const radar = radarForDirection(defB,
      distanceDirection(ensurePosition(def), ensurePosition(atk)).directionEn);
    const stealth = (forces.f35||0)>0;
    const plan=row.plan||'direct', assess=planAssessment(plan,mode,type);
    const tactic=def.defense_tactic||'balanced';
    const tacticDef=DEFENSE_TACTICS[tactic]||DEFENSE_TACTICS.balanced;
    const tacticMatch=tactic!=='balanced'&&tactic!=='counterattack'
      &&(tacticDef.modes||[]).includes(mode);
    const counterattack=tactic==='counterattack';
    // باتريوت الدفاعي يُطلق تلقائيًا مرة واحدة ضد هجوم جوي/صاروخي/مشترك
    /* المضادات المصنوعة فعليًا: باتريوت يُطلق بعدد الأهداف الجوية/الصاروخية القادمة */
    const incomingAir=Object.entries(forces).filter(([un,n])=>n>0&&UNITS[un]?.branch==='air')
      .reduce((a,[,n])=>a+n,0);
    const incomingMissiles=Object.entries(forces).filter(([un,n])=>n>0&&UNITS[un]?.branch==='missile'&&!UNITS[un].defensive)
      .reduce((a,[,n])=>a+n,0)+(mode==='missile'||mode==='combined'?1:0);
    let patriotUsed = false, patriotsFired = 0;
    if (mode!=='ground' && mode!=='naval' && (defArmy.patriot||0)>0 && antiMissileDef>0){
      patriotsFired = Math.min(defArmy.patriot, Math.max(1,Math.ceil((incomingAir+incomingMissiles)*0.75))); /* صواريخ اعتراض بعدد الأهداف القادمة لا رقم صغير ثابت */
      patriotUsed = patriotsFired>0;
      /* باتريوت الذي أُطلق للصد يُستهلك دائمًا، حتى عند الصد الكامل: الصد يكون بصواريخ ومضادات تُخسر */
    }
    const radarIntercept = (radar.interceptBonus/100 + (tactic==='anti_air'?0.12:0) + (counterattack?0.05:0)
      + (patriotUsed?Math.min(.55,.22+patriotsFired*.07)+weaponStats(defB,'patriot').bonusPct/200:0) - (stealth?0.14:0))
      *(0.20+0.80*overwhelm); /* هجوم ضخم يُغرق الدفاعات فلا يُصد كاملًا بسهولة */
    if (mode==='missile') {
      const interceptChance = Math.max(0.02, Math.min(0.88, antiMissileDef*0.09 + defBoost.defense/100*0.25
        + defCmd.airBonus/100*0.5 + (weather.type==='storm'?0.05:0)
        + radarIntercept + ((mStats.intercept??20)-20)/100));
      intercepted = Math.random() < interceptChance;
      if (!intercepted) {
        const mult = 1 + atkBoost.attack/100 + atkCmd.airBonus/100 + moralePct/100 + weather.missilePct/100;
        const reduction = Math.min(0.6, antiMissileDef*0.04 + defBoost.defense/100*0.4 + defCmd.groundBonus/100*0.3);
        damage = Math.max(1, Math.round((90+Math.random()*90)*(mStats.power/60)*((mStats.accuracy||85)/85)*mult*(1-reduction)));
      }
    } else if (mode==='ground') {
      const mult = 1 + atkBoost.attack/100 + atkCmd.groundBonus/100 + moralePct/100;
      const reduction = Math.min(0.65, defGroundPower/(defGroundPower+400) * 0.7
        + antiArmorDef*0.03 + defBoost.defense/100*0.3 + defCmd.groundBonus/100*0.3);
      damage = Math.max(15, Math.round((40 + groundPower*0.35) * mult * rand * (1-reduction)));
    } else if (mode==='naval') {
      const stealthSub=(forces.submarine||0)>0;
      intercepted = Math.random() < Math.max(0.02,Math.min(0.85,defNavalPower/(defNavalPower+500)*0.6+antiNavalDef*0.04+(stealthSub?-0.15:0.05)));
      const mult = 1 + atkBoost.attack/100 + atkCmd.groundBonus/100 + moralePct/100;
      const reduction = Math.min(0.65, defNavalPower/(defNavalPower+600)*0.6 + antiNavalDef*0.03 + defBoost.defense/100*0.3);
      damage = Math.max(intercepted?8:20, Math.round((45 + navalPower*0.42) * mult * rand * (1-reduction) * (intercepted?0.45:1)));
    } else if (mode==='air') {
      const interceptChance = Math.max(0.02, Math.min(0.88, antiAirDef*0.07 + defBoost.defense/100*0.2 + defCmd.airBonus/100*0.4 + radarIntercept));
      intercepted = Math.random() < interceptChance;
      const mult = 1 + atkBoost.attack/100 + atkCmd.airBonus/100 + moralePct/100 + weather.missilePct/100;
      const reduction = Math.min(0.65, antiAirDef*0.04 + defBoost.defense/100*0.3 + defCmd.airBonus/100*0.3);
      damage = Math.max(intercepted?0:15,
        Math.round((50 + airPower*0.5) * mult * rand * (1-reduction) * (intercepted?0.25:1)));
    } else {
      const interceptChance = Math.max(0.02, Math.min(0.85, (antiAirDef+antiMissileDef)*0.035 + radarIntercept));
      intercepted = Math.random() < interceptChance;
      const mult = 1.25 * (1 + atkBoost.attack/100 + (atkCmd.airBonus+atkCmd.groundBonus)/200
        + moralePct/100 + weather.missilePct/200);
      const reduction = Math.min(0.65, (antiAirDef+antiMissileDef+antiArmorDef)*0.015 + defGroundPower/(defGroundPower+600)*0.35
        + defBoost.defense/100*0.3 + (defCmd.airBonus+defCmd.groundBonus)/200*0.3);
      damage = Math.max(intercepted?10:30, Math.round((70 + groundPower*0.3 + airPower*0.45 + navalPower*0.35 + 120*(mStats.power/60)) * mult * rand * (1-reduction) * (intercepted?0.45:1)));
    }
    const chosenCmd = COMMANDERS[row.commander_id||''];
    if(damage>0&&chosenCmd)damage=Math.round(damage*(1+chosenCmd.bonus/100));
    if(damage>0)damage=Math.round(damage*(1+assess.bonusPct/100)
      *(tacticMatch?0.82:1)*(counterattack?0.9:1));
    const atkPowerTotal=warPower(atk,atkB,armyOf(atk.id),atkBoost,atkCmd).total;
    const defPowerTotal=warPower(def,defB,defArmy,defBoost,defCmd).total;
    const balance=balanceFactor(atkPowerTotal,defPowerTotal,atkB.palace.level,defB.palace.level);
    if(damage>0)damage=Math.max(1,Math.round(damage*balance.damageFactor));
    /* نموذج ضرر وليد: لا هدم مبانٍ ولا نقص مستويات. إن صدّت الدفاعات الهجوم
       فالمدافع منتصر لكنه يخسر المضادات وصواريخ الاعتراض التي صدّ بها،
       وإن اخترق الهجوم فالضرر في الموقع
       المستهدف يكون بقتل معدات قليلة (طائرات/صواريخ/عتاد) بنسبة صغيرة
       متوازنة مع قوة الدفاعات، فلا يفقد المدافع كل ما يملك من أول هجمة. */
    if(mode==='ground'&&!intercepted){
      const repelChance=Math.max(0,Math.min(.75,
        (defGroundPower+antiArmorDef*80-groundPower)/(defGroundPower+antiArmorDef*80+groundPower+200)));
      intercepted=Math.random()<repelChance;
    }
    const repelled=intercepted||damage<=0;
    const breached=!repelled;
    /* الدفاعات تنقص مع كل هجمة مخترقة بنحو خمس سعتها (1000←نحو 780) فتُسحق في 4-5 هجمات،
       ولا نار ولا ضرر كبير ما دامت قوية؛ بعد سحقها يبدأ الضرر الكبير والانتصار. */
    const attackVsDefense=incomingPower*levelFactor/((adBefore.current*1.5*(1+(defenderDefenseLevel-1)*.02)+150)*(1+defenseBoostPct/100)*(ready?1.25:1));
    const defenseLossFrac=Math.min(1,.22*Math.max(.35,Math.min(4.5,attackVsDefense)));
    let airDefenseLost=breached&&adBefore.capacity
      ?Math.min(adBefore.current,Math.round(adBefore.capacity*defenseLossFrac)):0;
    let airDefenseAfter=adBefore.current-airDefenseLost;
    /* تناقص كل نوع دفاع على حدة: لا ينقص إلا النوع الذي واجه هدفه في هجمة مخترقة */
    const catCounts={air:incomingAir,missile:incomingMissiles,armor:incomingArmor,drone:incomingDrone,naval:incomingNaval};
    const catPowers={air:catPower(un=>UNITS[un].branch==='air'&&un!=='drone'),
      missile:catPower(un=>UNITS[un].branch==='missile'&&!UNITS[un].defensive),
      armor:catPower(un=>un==='armor'||TANK_UNITS.includes(un)),
      drone:catPower(un=>un==='drone'),naval:catPower(un=>NAVAL_UNITS.includes(un))};
    const weighted=(d,map)=>Object.entries(d.pref||{}).reduce((sum,[c,w])=>sum+(map[c]||0)*w,0);
    const catIncoming={},catPowerMap={};
    for(const d of defSysBefore){catIncoming[d.id]=Math.round(weighted(d,catCounts));catPowerMap[d.id]=weighted(d,catPowers);}
    const defSysReport=defSysBefore.map(d=>{
      let lost=0;
      const engaged=weighted(d,catCounts); /* أهداف واجهها هذا النوع فعلًا */
      if(d.capacity>0&&d.current>0&&engaged>0){
        const vs=(catPowerMap[d.id]*levelFactor)/((d.current*1.5*(1+(d.level-1)*.02)+150)*(1+defenseBoostPct/100)*(ready?1.25:1));
        if(breached){
          /* اختراق: خسارة كل نوع متناسبة مع قوة الأهداف التي واجهها وحجمها */
          const frac=Math.min(.92,.16+.28*Math.min(3,vs)+Math.min(.12,engaged/1500));
          lost=Math.min(d.current,Math.max(1,Math.round(d.capacity*frac)));
        }else{
          /* الصد الكامل ليس مجانيًا: المضادات المستعملة تُستهلك بقدر حجم
             الهجوم وقوته وتنوعه، لا سقف صغير ثابت؛ هجوم ضخم يستهلك
             نسبة كبيرة من كل نوع اشتبك (حتى 30٪ من عدده الحالي) */
          const want=Math.ceil(engaged*0.9+vs*d.capacity*.04);
          lost=Math.min(d.current,Math.max(1,want),Math.max(1,Math.ceil(d.current*.30)));
        }
      }
      const after=d.current-lost;
      if(lost>0)db.prepare(`UPDATE cities SET ${d.col}=? WHERE id=?`).run(after,def.id);
      return {id:d.id,ar:d.ar,en:d.en,icon:d.icon,level:d.level,unlock:d.unlock,unlocked:d.unlocked,pref:d.pref,capacity:d.capacity,
        before:d.current,after,lost,pctBefore:Math.round(d.pct*100),
        pctAfter:d.capacity?Math.round(after/d.capacity*100):0,
        incoming:catIncoming[d.id],
        intercepted:repelled?catIncoming[d.id]:0};
    });
    /* مزامنة العدد القديم مع مضادات الطائرات لمشهد النار */
    const aaRep=defSysReport.find(d=>d.id==='anti_air');
    if(aaRep){airDefenseLost=aaRep.lost;airDefenseAfter=aaRep.after;
      db.prepare('UPDATE cities SET air_defense_units=? WHERE id=?').run(aaRep.after,def.id);}
    const defenseSystemsLost=defSysReport.reduce((sum,d)=>sum+(d.lost||0),0);
    const defensesCrushed=adBefore.capacity>0&&airDefenseAfter<=adBefore.capacity*.15;
    const bigDamage=breached&&(adBefore.capacity===0||adBefore.pct<=.15||defensesCrushed);
    const fireStarted=breached; /* 3.6.52 بطلب وليد: النيران والدخان عند فوز المهاجم فقط (اختراقه)، وإذا لم يفز وصُدّ فلا نيران ولا دخان */
    damage=breached?Math.max(10,Math.min(bigDamage?300:120,damage)):0;
    const levelBefore=target.level, hpBefore=target.hp, maxHpBefore=target.maxHp;
    const levelAfter=levelBefore, levelDrop=0, attacksToDestroy=null;
    const newHp=hpBefore; /* المبنى ومستواه وإنتاجه لا ينقصون بالهجوم */
    const defBAfter=buildingsOf(def.id);
    const productionAfter=resourceProduction(defBAfter), incomeAfter=incomePerHour(defBAfter);
    const facilityProductionAfter=defBAfter[type].productionLevel;
    const lootFactor = (type==='oil'||type==='market') && mode==='missile' ? 14 : opt.lootFactor;
    let loot = damage>0 ? Math.min(def.treasury, Math.round(damage*lootFactor*balance.lootFactor)) : 0;
    if (loot>0) {
      db.prepare('UPDATE cities SET treasury=treasury-? WHERE id=?').run(loot, def.id);
      db.prepare('UPDATE cities SET treasury=treasury+? WHERE id=?').run(loot, atk.id);
    }
    const lootResources={};
    if(damage>0){
      const factors={iron:.18,oil:.14,gas:.1,plastic:.08,food:.12};
      const defStock=resourceStock(def),want={};
      for(const key of RESOURCE_KEYS)
        want[key]=Math.min(Math.floor(defStock[key]),Math.round(damage*factors[key]));
      deductResources(def.id,want);
      const added=addResources(atk.id,want,resourceCapacity(atkB));
      for(const key of RESOURCE_KEYS)lootResources[key]=added[key]||0;
    }
    const atkLossMax = mode==='ground' ? Math.round(3 + defGroundPower/60 + antiArmorDef*1.5)
      : mode==='naval' ? Math.round((intercepted?1:0) + defNavalPower/250)
      : mode==='air' ? Math.round(1 + airDef + (intercepted?2:0))
      : mode==='combined' ? Math.round(5 + defGroundPower/50 + airDef)
      : (defGroundPower+defAirPower>0 && Math.random()<0.5 ? 1+Math.floor(Math.random()*3) : 0);
    const attackerLosses = loseUnits(atk.id, atkArmy,
      mode==='air' ? [] : mode==='naval' ? navalUnits : mode==='missile' ? ['infantry','armor',...TANK_UNITS]
      : [...groundUnits, ...(mode==='combined'?navalUnits:[])],
      Math.max(0, Math.round(atkLossMax*(counterattack?1.7:1)*(assess.bad?1.5:assess.good?.75:1) * (1-Math.min(0.5,(atkCmd.groundBonus+atkCmd.airBonus)/200)))), false);
    /* تصدي المدافع للطائرات: ما أُسقط منها تالف لا يعود، والناجية فقط تعود.
       النسبة بقدر قوة الدفاعات الجوية وباتريوت، وأعلى عند صد الهجوم،
       وتخفّ عند إغراق الدفاعات بعتاد ضخم. بلا دفاعات جوية لا إسقاط. */
    const aircraftShotDown = {};
    if (incomingAir>0 && antiAirDef>0) {
      const shotPct = Math.max(repelled?.15:.02, Math.min(repelled?.60:.30,
        ((repelled?.25:.08) + antiAirDef*.01) * Math.max(.25,overwhelm)));
      let shotTotal = Math.round(incomingAir*shotPct);
      if (repelled) shotTotal = Math.max(1, shotTotal);
      shotTotal = Math.min(incomingAir, shotTotal);
      const airSent = airUnits.filter(un=>(forces[un]||0)>0);
      let assigned = 0;
      airSent.forEach((un,i)=>{
        const n = i===airSent.length-1 ? shotTotal-assigned
          : Math.min(forces[un], Math.round(shotTotal*(forces[un]/incomingAir)));
        if (n>0) { aircraftShotDown[un]=n; attackerLosses[un]=(attackerLosses[un]||0)+n; assigned+=n; }
      });
    }
    /* الصواريخ المنطلقة مستعملة تالفة لا تعود أبدًا، أصابت أم اعتُرضت.
       عودة الناجين فقط من بقية القوات المنطلقة إلى جيش المهاجم. */
    const missilesExpended = {}, returnedForces = {};
    for (const [un,n] of Object.entries(forces)) {
      if (UNITS[un]?.branch==='missile') { missilesExpended[un]=n; returnedForces[un]=0; continue; }
      returnedForces[un]=Math.max(0, n - (attackerLosses[un]||0));
    }
    /* 3.6.52 بطلب وليد: عودة المهاجمين بنفس مدة ذهابهم الأصلية
       بدون تسريع؛ حتى لو سرّع اللاعب الذهاب فالعودة بالتوقيت الأصلي
       (base_travel_ms)، وإذا أراد تسريع عودتهم يسرّعهم مرة أخرى
       ببطاقات التسريع من شريط العودة أثناء الرجوع. */
    const returnMs = Math.max(0, row.base_travel_ms>0 ? row.base_travel_ms
      : row.arrive_at - row.depart_at);
    const returningTotal = Object.values(returnedForces).reduce((a,n)=>a+n,0);
    const returnDepartAt = returningTotal>0 && returnMs>0 ? now() : 0;
    const returnArriveAt = returnDepartAt ? returnDepartAt + returnMs : 0;
    /* 3.6.79 بطلب وليد: القوة الحربية قبل الهجوم وبعده لكل طرف لوحده في التقرير.
       المهاجم: جيشه + قواته المنطلقة قبلًا، وجيشه + الناجية العائدة بعدًا */
    const _atkDbArmy=armyOf(atk.id);
    const _mergeArmy=(base,add)=>{const o={...base};
      for(const [un,n] of Object.entries(add||{}))o[un]=(o[un]||0)+(n||0);return o;};
    const attackerPowerBefore=warPower(atk,atkB,_mergeArmy(_atkDbArmy,forces),atkBoost,atkCmd).total;
    const attackerPowerAfter=warPower(atk,atkB,_mergeArmy(_atkDbArmy,returnedForces),atkBoost,atkCmd).total;
    if (!returnArriveAt) creditReturnedForces(atk.id, row.from_base_id, returnedForces);
    /* خسائر معدات المدافع عند الاختراق فقط، في الموقع المستهدف، بنسبة صغيرة
       (نحو 4-7٪ أساسًا وبسقف 10٪) تخفّ كلما قويت الدفاعات، فلا نقص كامل. */
    const targetEquipment={
      military_airport:airUnits, civil_airport:airUnits,
      missile_silo:OFFENSIVE_MISSILES, missile_storage:OFFENSIVE_MISSILES,
      air_defense:[...airUnits], radar_north:[...airUnits], radar_south:[...airUnits],
      radar_east:[...airUnits], radar_west:[...airUnits],
      tank_factory:TANK_UNITS, barracks:[...TANK_UNITS,'armor'],
      equipment_storage:[...TANK_UNITS,'armor',...OFFENSIVE_MISSILES],
      naval_base:navalUnits,
      palace:[...TANK_UNITS,'armor',...airUnits,...OFFENSIVE_MISSILES],
    }[type] || (mode==='air'?airUnits:mode==='naval'?navalUnits:mode==='missile'?[...TANK_UNITS,'armor',...airUnits]:[...TANK_UNITS,'armor']);
    const equipmentBefore=targetEquipment.reduce((s,un)=>s+(defArmy[un]||0),0);
    const basePct={missile:.04,air:.05,ground:.06,naval:.05,combined:.07}[mode]||.05;
    const strengthRatio=Math.max(.4,Math.min(2.5,attackVsDefense));
    const mitigation=1/(1+airDef*.04+defBoost.defense/200+radar.tier*.05);
    /* خسائر عتاد المدافع متنوعة ومتناسبة مع حجم الهجوم وقوته في الصد
       والاختراق معًا: الصد يستهلك مضادات وباتريوت ويُتلف عتادًا متنوعًا
       اشتبك في الدفاع، والاختراق يدمّر أكثر. لا رقم صغير من نوع واحد. */
    const equipmentLossPct=breached
      ?Math.min(bigDamage?.18:.10,basePct*strengthRatio*mitigation*balance.damageFactor*(bigDamage?1.7:1.15)
        +Math.min(.05,incomingCount/6000))
      :Math.min(.07,.012+Math.min(.04,incomingCount/5000)+Math.min(.02,attackVsDefense*.012));
    const defenderLosses={};
    const lossPool=incomingCount>=30?[...new Set([...targetEquipment,
      ...Object.keys(UNITS).filter(un=>!UNITS[un].defensive&&un!=='spy_plane')])]:targetEquipment;
    for(const un of lossPool){
      const count=defArmy[un]||0; if(count<=0)continue;
      const expected=count*equipmentLossPct;
      let loss=Math.floor(expected)+(Math.random()<(expected%1)?1:0);
      if(incomingCount>=30&&count>=3)loss=Math.max(loss,1); /* تنوع فعلي عند هجوم كبير */
      loss=Math.min(loss,Math.max(1,Math.ceil(count*(breached?(bigDamage?.20:.12):.08))),count>1?count-1:count);
      if(loss>0)defenderLosses[un]=loss;
    }
    /* باتريوت الذي أُطلق فعلًا للصد يُستهلك دائمًا، صدًّا كاملًا كان أم اختراقًا */
    if(patriotsFired>0)defenderLosses.patriot=(defenderLosses.patriot||0)+patriotsFired;
    for(const [un,n] of Object.entries(defenderLosses))
      db.prepare('UPDATE army SET count=MAX(0,count-?) WHERE city_id=? AND unit=?').run(n,def.id,un);
    const equipmentLost=Object.values(defenderLosses).reduce((s,n)=>s+n,0);
    /* إجمالي خسائر المدافع: معدات وباتريوت + مضادات مستعملة في الصد */
    const defenderTotalLost=equipmentLost+defenseSystemsLost;
    const equipmentAfter=Math.max(0,equipmentBefore-equipmentLost+(defenderLosses.patriot||0));
    let counterLoot=0;
    if(counterattack&&(assess.bad||intercepted||damage<maxHpBefore*.08)){
      counterLoot=Math.min(db.prepare('SELECT treasury FROM cities WHERE id=?').get(atk.id).treasury,
        Math.round(500+damage*4));
      if(counterLoot>0){
        db.prepare('UPDATE cities SET treasury=treasury-? WHERE id=?').run(counterLoot,atk.id);
        db.prepare('UPDATE cities SET treasury=treasury+? WHERE id=?').run(counterLoot,def.id);
      }
    }
    const xpGained = Math.round((opt.xp + Math.floor(damage/20) + (assess.good?15:0))*balance.xpFactor);
    const moraleDelta = damage>0 ? 3 : -2;
    const palaceHit=type==='palace'&&damage>0;
    let detail, detailEn;
    const lostList=Object.entries(defenderLosses).filter(([,n])=>n>0)
      .map(([un,n])=>`${UNITS[un].ar} ×${n}`).join('، ');
    const lostListEn=Object.entries(defenderLosses).filter(([,n])=>n>0)
      .map(([un,n])=>`${UNITS[un].en} ×${n}`).join(', ');
    if (repelled) {
      detail = `🏆 صدّت دفاعات المدينة ${opt.ar} على ${BUILDINGS[type].ar} ${targetSlot} — المدافع منتصر، وخسر مضادات مستعملة في الصد ×${defenseSystemsLost}${patriotsFired?` وباتريوت ×${patriotsFired}`:''} (إجمالي خسائر المدافع ×${defenderTotalLost})`;
      detailEn = `🏆 City defenses repelled the ${opt.en} on ${BUILDINGS[type].en} ${targetSlot} — the defender wins, losing ×${defenseSystemsLost} interceptors expended${patriotsFired?` and ×${patriotsFired} Patriot`:''} (defender total lost ×${defenderTotalLost})`;
    } else {
      detail = `${opt.ar} اخترق الدفاعات وأصاب ${PARTS[part].ar} في ${BUILDINGS[type].ar} ${targetSlot} — الدفاعات الجوية ${adBefore.current}←${airDefenseAfter} من ${adBefore.capacity}${defensesCrushed?' وقد سُحقت الدفاعات فبدأ الضرر الكبير':adBefore.pct>.35?' وما زالت قوية فلا نار ولا ضرر كبير':''}، والمبنى ومستواه ${levelBefore} لم ينقصا، والمعدات المدمرة بالموقع: ${lostList||'لا معدات مفقودة'} (${equipmentBefore}←${equipmentAfter})`;
      detailEn = `${opt.en} breached the defenses and hit the ${PARTS[part].en} of ${BUILDINGS[type].en} ${targetSlot} — air defenses ${adBefore.current}→${airDefenseAfter} of ${adBefore.capacity}${defensesCrushed?' and are now crushed, so heavy damage begins':adBefore.pct>.35?' and remain strong, so no fire or heavy damage':''}; building level ${levelBefore} unchanged; equipment destroyed: ${lostListEn||'none'} (${equipmentBefore}→${equipmentAfter})`;
      if (ready) { detail += ' — كان المدافع في وضع استعداد دفاعي فخفّت الخسائر'; detailEn += ' — the defender was in defense readiness, reducing losses'; }
    }
    /* قوة المدافع بعد الهجوم: جيشه بعد خصم خسائر عتاده وباتريوت */
    const defenderPowerBefore=defPowerTotal;
    const defenderPowerAfter=warPower(def,defB,armyOf(def.id),defBoost,defCmd).total;
    const report = { mode, modeAr:opt.ar, modeEn:opt.en, forces,
      attackerPowerBefore, attackerPowerAfter, defenderPowerBefore, defenderPowerAfter,
      commander:chosenCmd?{id:row.commander_id,ar:chosenCmd.ar,en:chosenCmd.en,rankAr:chosenCmd.rankAr,rankEn:chosenCmd.rankEn,icon:chosenCmd.icon,bg:chosenCmd.bg,uniform:chosenCmd.uniform,bonus:chosenCmd.bonus}:null,
      missileType, missileAr:mStats.ar, missileEn:mStats.en,
      radarTier:radar.tier, radarRangeKm:radar.rangeKm, patriotUsed, patriotsFired,
      airDefenseLevel:defB.air_defense.totalLevel||0,
      shotDown:Object.values(aircraftShotDown).reduce((a,n)=>a+n,0),
      aircraftShotDown, missilesExpended,
      missilesExpendedTotal:Object.values(missilesExpended).reduce((a,n)=>a+n,0),
      returnedForces,
      returnedTotal:returningTotal,
      returnMs, returnDepartAt, returnArriveAt, returning:!!returnArriveAt,
      weaponLevels:{ missile:mWs.level, missileBonusPct:mWs.bonusPct,
        attackerPalace:atkB.palace.level, defenderPalace:defB.palace.level },
      attackerLosses, defenderLosses, equipmentLosses:defenderLosses, equipmentLost,
      defenseSystemsLost, defenderTotalLost, interceptorsExpended:defenseSystemsLost+patriotsFired,
      equipmentBefore, equipmentAfter, equipmentLossPct:Math.round(equipmentLossPct*1000)/10,
      breached, repelled, defenderWon:repelled, buildingLevelUnchanged:true,
      defenseSystems:defSysReport,
      airDefenseBefore:adBefore.current, airDefenseAfter, airDefenseCapacity:adBefore.capacity,
      airDefenseLost, airDefensePctBefore:Math.round(adBefore.pct*100),
      airDefensePctAfter:adBefore.capacity?Math.round(airDefenseAfter/adBefore.capacity*100):0,
      defensesCrushed, bigDamage, fireStarted,
      interceptedAir:repelled?incomingAir:0, interceptedMissiles:repelled?incomingMissiles:0,
      incomingPower:Math.round(incomingPower), baseIncomingPower:Math.round(baseIncomingPower),
      boostAttackPct:atkBoost.attack, boostDefensePct:defBoost.defense, defenseBoostPct, speedBoostPct:row.speed_boost_pct||atkBoost.speed||0,
      plannedTravelMs:row.planned_travel_ms||0, basePlannedTravelMs:row.base_travel_ms||0, attackVsDefense:Math.round(attackVsDefense*100)/100,
      attackerWeaponLevel:Math.round(attackerWeaponLevel*10)/10, defenderDefenseLevel,
      levelFactor:Math.round(levelFactor*100)/100,
      damage, loot, lootResources, xpGained, moraleDelta,
      intercepted, defenseReady:ready, weather:weather.type,
      plan,planAr:assess.ar,planEn:assess.en,planningBonusPct:assess.bonusPct,
      planGood:assess.good,planBad:assess.bad,defenseTactic:tactic,
      defenseTacticAr:tacticDef.ar,defenseTacticEn:tacticDef.en,tacticMatch,
      counterattack,counterLoot,balance,attackerLeague:powerLeague(atkPowerTotal,atkB.palace.level),defenderLeague:powerLeague(defPowerTotal,defB.palace.level),
      kingDanger:type==='palace'?palaceDanger(defBAfter):null,
      explanationAr:repelled?`صدّت الدفاعات الهجوم بالمضادات وصواريخ الاعتراض، فالمدافع منتصر وخسر ×${defenderTotalLost} منها.${assess.bad?' وضعف الهجوم لأن الخطة غير مناسبة للنمط أو الهدف.':''}`
        :assess.good?'نجح الهجوم لأن الخطة منظمة ومناسبة للنمط والهدف.'
        :assess.bad?'ضعف الهجوم لأن الخطة غير مناسبة للنمط أو الهدف، فتصدى له المدافع.'
        :tacticMatch?'قلّ الضرر لأن تكتيك المدافع مناسب لنوع الهجوم.'
        :'وصل الهجوم وأصاب الهدف المحدد.',
      explanationEn:repelled?`Defenses repelled the attack with interceptors; the defender wins and lost ×${defenderTotalLost} of them.${assess.bad?' The plan did not fit the mode or target.':''}`
        :assess.good?'The attack succeeded because the plan fits the mode and target.'
        :assess.bad?'The attack weakened because the plan did not fit the mode or target, so the defender countered it.'
        :tacticMatch?'Damage was reduced because the defender tactic matched the attack type.'
        :'The attack arrived and hit the chosen target.',
      travelMs: row.arrive_at-row.depart_at, immediate: row.arrive_at<=row.depart_at, distanceKm: row.distance_km,
      supply:{ fuel:opt.fuel, ammo:opt.ammo, resources:operationResources(mode) },
      target:{ type, slot:targetSlot, ar:`${BUILDINGS[type].ar} ${targetSlot}`,
        en:`${BUILDINGS[type].en} ${targetSlot}`, part,
        partAr:PARTS[part].ar, partEn:PARTS[part].en,
        levelBefore,levelAfter,levelDrop,hpBefore,hpAfter:newHp,maxHp:maxHpBefore,
        integrityBefore:maxHpBefore?Math.round(hpBefore/maxHpBefore*100):0,
        integrityAfter:maxHpBefore?Math.round(newHp/maxHpBefore*100):0,
        facilityProductionBefore,facilityProductionAfter,
        resourceProductionBefore:productionBefore,resourceProductionAfter:productionAfter,
        incomeBefore,incomeAfter,attacksToDestroy,
        destroyed:false } };
    if(atkBoost.attack>0){detail+=` — ⚡ تعزيز هجوم +${atkBoost.attack}٪ مفعّل (قوة الهجوم ${Math.round(baseIncomingPower)}←${Math.round(incomingPower)})`;
      detailEn+=` — ⚡ Attack boost +${atkBoost.attack}% active (attack power ${Math.round(baseIncomingPower)}→${Math.round(incomingPower)})`;}
    if((row.speed_boost_pct||0)>0){detail+=` — 🚀 تسريع وصول +${row.speed_boost_pct}٪ (زمن الوصول المخطط ${Math.round((row.base_travel_ms||0)/1000)}←${Math.round((row.planned_travel_ms||0)/1000)} ثانية)`;
      detailEn+=` — 🚀 Arrival speed +${row.speed_boost_pct}% (planned arrival ${Math.round((row.base_travel_ms||0)/1000)}→${Math.round((row.planned_travel_ms||0)/1000)}s)`;}
    if(defenseBoostPct>0){detail+=` — 🛡️ تعزيز دفاعات +${defenseBoostPct}٪ مفعّل من إشعار الرادار قبل الوصول${ready?' مع الاستعداد الدفاعي':''}`;
      detailEn+=` — 🛡️ Defense boost +${defenseBoostPct}% activated from the radar notification before arrival${ready?' with defense readiness':''}`;}
    else if(ready){detail+=` — 🛡️ الاستعداد الدفاعي كان مفعّلًا قبل الوصول`;
      detailEn+=` — 🛡️ Defense readiness was active before arrival`;}
    { const _exp=Object.values(missilesExpended).reduce((a,n)=>a+n,0),
        _shot=Object.values(aircraftShotDown).reduce((a,n)=>a+n,0),
        _ret=Object.values(returnedForces).reduce((a,n)=>a+n,0);
      if(_exp>0){detail+=` — 🚀 صواريخ مستعملة لا تعود ×${_exp} (تالفة بعد الإطلاق)`;
        detailEn+=` — 🚀 Missiles expended and not returning ×${_exp} (destroyed after launch)`;}
      if(_shot>0){detail+=` — ✈️ طائرات أُسقطت في تصدي المدافع لا تعود ×${_shot}`;
        detailEn+=` — ✈️ Aircraft shot down by the defender and not returning ×${_shot}`;}
      detail+=` — ↩️ الناجية العائدة ×${_ret}`;
      detailEn+=` — ↩️ Survivors returning ×${_ret}`;
      if(returnArriveAt){ const _rs=Math.round(returnMs/1000);
        detail+=` — طريق العودة بنفس مدة الذهاب الأصلية دون تسريع (${_rs} ثانية)، وتسريع العودة ببطاقات من شريط العودة، ولا تعود القوات للجيش قبل اكتمالها`;
        detailEn+=` — return journey takes the original outbound duration without speedup (${_rs}s); speed it up again with cards from the return bar; forces rejoin only when it completes`; } }
    if(defenseSystemsLost>0){detail+=` — 🛡️ مضادات مستعملة في الصد لا تعود ×${defenseSystemsLost}`;
      detailEn+=` — 🛡️ Interceptors expended in defense and not returning ×${defenseSystemsLost}`;}
    { const sysLine=defSysReport.filter(d=>d.capacity>0).map(d=>`${d.icon} ${d.ar} مستوى ${d.level}: ${d.before}←${d.after}/${d.capacity}${d.lost?` (نقص ${d.lost})`:''}${d.intercepted?` اعترضت ${d.intercepted}`:''}`).join(' • ');
      const sysLineEn=defSysReport.filter(d=>d.capacity>0).map(d=>`${d.icon} ${d.en} Lv${d.level}: ${d.before}→${d.after}/${d.capacity}${d.lost?` (-${d.lost})`:''}${d.intercepted?` intercepted ${d.intercepted}`:''}`).join(' • ');
      if(sysLine){detail+=` — ${sysLine}`;detailEn+=` — ${sysLineEn}`;} }
    const r = db.prepare(`INSERT INTO battles(attacker_city,defender_city,target_type,part,damage,loot,detail,detail_en,mode,report,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`)
      .run(atk.id, def.id, type, part, damage, loot, detail, detailEn, mode, JSON.stringify(report), now());
    db.prepare('UPDATE city_snapshots SET battle_id=? WHERE id=?').run(Number(r.lastInsertRowid), snapshotId);
    gainXp(atk.id, xpGained, moraleDelta);
    gainXp(def.id, 15+(counterLoot?20:0), (damage>0?-3:3)+(palaceHit?-9:0));
    const out = { battleId:Number(r.lastInsertRowid), attackId:row.id, mode, status:'resolved',
      intercepted, damage, loot, lootResources, losses: sumLosses(attackerLosses),
      attackerLosses, defenderLosses, missilesExpended, aircraftShotDown, returnedForces, report, detail, detailEn, weather:weather.type,
      boostAttack:atkBoost.attack, boostDefense:defBoost.defense, defenseBoostPct, boostSpeed:atkBoost.speed, defenseReady:ready,
      target: report.target, defenderName:def.name, defenderUserId:def.user_id,
      attackerName:atk.name, attackerUserId:atk.user_id,
      attackerCityId:atk.id,defenderCityId:def.id,
      defenderIsNpc:!!db.prepare('SELECT is_npc FROM users WHERE id=?').get(def.user_id)?.is_npc,
      attackerPalaceLevel:atkB.palace.level };
    db.prepare(`UPDATE attacks SET status='resolved', battle_id=?, result=?,
      return_depart_at=?, return_arrive_at=?, return_forces=?, returned_at=? WHERE id=?`)
      .run(out.battleId, JSON.stringify(out), returnDepartAt, returnArriveAt,
        JSON.stringify(returnedForces), returnArriveAt?0:now(), row.id);
    return out;
  });
  const _sumLoss=o=>Object.values(o||{}).reduce((a,n)=>a+(Number(n)||0),0);
  const _resAr=outcome.damage>0?'أصاب الهجوم مدينتك':'صُدّ الهجوم عن مدينتك';
  const _resAtk=outcome.damage>0?'نجح هجومك':'فشل هجومك وصُدّ';
  /* لا إشعارات هجوم/دفاع: التقرير الكامل في سجل المعارك فقط */
  if(outcome.defenderIsNpc){
    const tacticKey=outcome.report?.plan||outcome.mode;
    const npcWon=outcome.damage<=0||outcome.intercepted;
    db.prepare(`INSERT INTO npc_memory(city_id,tactic,wins,losses) VALUES(?,?,?,?)
      ON CONFLICT(city_id,tactic) DO UPDATE SET wins=wins+excluded.wins,losses=losses+excluded.losses`)
      .run(outcome.defenderCityId,tacticKey,npcWon?1:0,npcWon?0:1);
    // رد منظم فقط على مهاجم قوي (قصر 5+)، مرة كل 24 ساعة، حماية للجدد
    if(outcome.attackerPalaceLevel>=5){
      const recent=db.prepare(`SELECT COUNT(*) c FROM attacks WHERE attacker_city=? AND defender_city=?
        AND created_at>?`).get(outcome.defenderCityId,outcome.attackerCityId,now()-86400e3).c;
      const npcArmy=armyOf(outcome.defenderCityId);
      if(!recent&&(npcArmy.missile||0)>0){
        const mem=db.prepare('SELECT * FROM npc_memory WHERE city_id=? ORDER BY losses DESC LIMIT 1')
          .get(outcome.defenderCityId);
        const counterPlan=mem?.tactic==='ground_organized'?'waves':'combined_coordinated';
        db.prepare("UPDATE army SET count=count-1 WHERE city_id=? AND unit='missile'")
          .run(outcome.defenderCityId);
        const depart=now()+Math.round(600e3*TRAVEL_TIME_SCALE),arrive=depart+Math.round(300e3*TRAVEL_TIME_SCALE); /* رد مؤجل 10 دقائق: لا إنذار أثناء مشهد هجوم اللاعب، والرادار ينذر عند الانطلاق */
        db.prepare(`INSERT INTO attacks(attacker_city,defender_city,mode,target_type,part,forces,
          distance_km,depart_at,arrive_at,status,created_at,detect_at,radar_tier,missile_type,target_slot,plan)
          VALUES(?,?,'missile','air_defense','main','{"missile":1}',50,?,?,'inbound',?,?,2,'missile',1,?)`)
          .run(outcome.defenderCityId,outcome.attackerCityId,depart,arrive,depart,depart,counterPlan);
        /* لا إشعار فوري: إنذار الرادار يصل عند انطلاق الرد المؤجل فقط */
      }
    }
  }
  return outcome;
}
/* رصد الرادار: عند حلول detect_at يُشعر المدافع بصفارة إنذار ومعلومات
   بقدر مستوى راداره (0 أساسية متأخرة، 3 كاملة مبكرة). */
/* الرادار يحدد نوع الهجوم المرصود من عتاده القادم: صاروخي/مسيّرات/مقاتلات/مروحيات/بري/بحري */
function classifyAttack(forces,mode){
  const cats=[
    ['missiles','🚀','هجوم صاروخي','Missile attack',un=>UNITS[un]?.branch==='missile'&&!UNITS[un].defensive],
    ['drones','🛸','هجوم طائرات مسيّرة','Drone attack',un=>un==='drone'||un==='spy_plane'],
    ['fighters','✈️','هجوم طائرات مقاتلة','Fighter-jet attack',un=>['fighter','rafale','typhoon','f35','b52'].includes(un)],
    ['helicopters','🚁','هجوم مروحيات','Helicopter attack',un=>un==='helicopter'],
    ['submarines','🐋','هجوم غواصات','Submarine attack',un=>un==='submarine'],
    ['naval','🚢','هجوم سفن حربية','Warship attack',un=>UNITS[un]?.branch==='naval'&&un!=='submarine'],
    ['ground','🪖','هجوم قوات برية ودبابات','Ground forces & tank attack',un=>UNITS[un]?.branch==='ground'],
  ].map(([key,icon,ar,en,match])=>({key,icon,ar,en,
    count:Object.entries(forces||{}).filter(([un,n])=>n>0&&match(un)).reduce((s,[,n])=>s+n,0)}))
   .filter(c=>c.count>0).sort((a,b)=>b.count-a.count);
  if(!cats.length)return {key:mode||'unknown',icon:'⚔️',ar:INVASION[mode]?.ar||'هجوم',en:INVASION[mode]?.en||'Attack',categories:[]};
  const primary=cats[0];
  return {key:cats.length>1?'mixed':primary.key,icon:primary.icon,
    ar:cats.length>1?`هجوم مشترك (${cats.map(c=>c.ar.replace('هجوم ','')).join(' + ')})`:primary.ar,
    en:cats.length>1?`Combined attack (${cats.map(c=>c.en.replace(' attack','')).join(' + ')})`:primary.en,
    categories:cats};
}
function processDetections(){
  const rows = db.prepare(`SELECT * FROM attacks WHERE status='inbound'
    AND detected_at=0 AND detect_at>0 AND detect_at<=? ORDER BY detect_at LIMIT 100`).all(now());
  for (const row of rows){
    const upd = db.prepare('UPDATE attacks SET detected_at=? WHERE id=? AND detected_at=0').run(now(),row.id);
    if (!upd.changes) continue;
    const atk = db.prepare('SELECT name,map_x,map_y FROM cities WHERE id=?').get(row.attacker_city);
    const def = db.prepare('SELECT user_id,map_x,map_y FROM cities WHERE id=?').get(row.defender_city);
    if (!atk||!def) continue;
    const dir = distanceDirection({x:def.map_x,y:def.map_y},{x:atk.map_x,y:atk.map_y});
    const mins = Math.max(1, Math.round((row.arrive_at-now())/60e3));
    const tier = row.radar_tier||0;
    const detectedType=classifyAttack(JSON.parse(row.forces||'{}'),row.mode);
    const modeAr = `${detectedType.icon} ${detectedType.ar}`;
    const modeEn = `${detectedType.icon} ${detectedType.en}`;
    const whoAr = tier>=2 ? `من مدينة «${atk.name}»` : 'من مدينة مجهولة';
    const whoEn = tier>=2 ? `from “${atk.name}”` : 'from an unknown city';
    const forces=JSON.parse(row.forces||'{}');
    const pct=tier>=3?0:tier===2?0.15:tier===1?0.4:0.6;
    const wpn=Object.entries(forces).filter(([un,n])=>n>0&&UNITS[un]);
    const wpnAr=wpn.map(([un,n])=>`${UNITS[un].icon} ${UNITS[un].ar} ×${pct===0?n:(()=>{const r=rangeOf(n,pct);return r.min+'–'+r.max;})()}`).join('، ');
    const wpnEn=wpn.map(([un,n])=>`${UNITS[un].icon} ${UNITS[un].en} ×${pct===0?n:(()=>{const r=rangeOf(n,pct);return r.min+'–'+r.max;})()}`).join(', ');
    const arrivedNow = row.arrive_at<=now();
    /* لا إشعار رادار: تقرير الهجوم القادم في سجل المعارك وشاشة الرادار */
    sseSend(def.user_id,'alarm',{ attackId:row.id, mode:row.mode,
      detectedType, radarTier:tier, arriveAt:row.arrive_at, directionAr:dir.directionAr, directionEn:dir.directionEn });
  }
  return rows.length;
}
let resolvingAttacks = false;
function processDueAttacks(){
  processDueBases();
  try { processDueReturns(); } catch(e){ console.error('[return]', e.message); }
  try { processDetections(); } catch(e){ console.error('[detect]', e.message); }
  if (resolvingAttacks) return 0;
  resolvingAttacks = true;
  try {
    const due = db.prepare("SELECT * FROM attacks WHERE status='inbound' AND arrive_at<=? ORDER BY arrive_at LIMIT 50")
      .all(now());
    for (const row of due) { try { resolveAttack(row); } catch(e){ console.error('resolveAttack', e); } }
    return due.length;
  } finally { resolvingAttacks = false; }
}
function attackView(row, selfCityId){
  const atk = db.prepare('SELECT name,map_x,map_y FROM cities WHERE id=?').get(row.attacker_city);
  const def = db.prepare('SELECT name,map_x,map_y FROM cities WHERE id=?').get(row.defender_city);
  const origin = row.from_x!=null ? {x:row.from_x,y:row.from_y} : (atk?{x:atk.map_x,y:atk.map_y}:null);
  const dd = origin && def ? distanceDirection(origin,{x:def.map_x,y:def.map_y}) : {};
  const incoming = row.defender_city===selfCityId;
  const detected = row.status==='resolved' || (row.detected_at||0)>0;
  const tier = row.radar_tier||0;
  /* معلومات المدافع بقدر راداره: 0 اتجاه وعدّاد فقط، 1 + نوع الهجوم،
     2 + اسم المهاجم وإحداثياته، 3 + القوات ونوع الصاروخ والهدف. */
  const hideWho = incoming && row.status==='inbound' && tier<2;
  const hideMode = incoming && row.status==='inbound' && tier<1;
  const hideForces = incoming && row.status==='inbound' && tier<3;
  const mType = row.missile_type||'missile';
  return { id:row.id, mode:hideMode?'unknown':row.mode,
    modeAr:hideMode?'هجوم مجهول النوع':INVASION[row.mode]?.ar,
    modeEn:hideMode?'Unknown-type attack':INVASION[row.mode]?.en,
    status:row.status, mine: row.attacker_city===selfCityId, incoming,
    detected, detectAt:row.detect_at||0, detectedAt:row.detected_at||0, radarTier:tier,
    detectedType:detected?classifyAttack(JSON.parse(row.forces||'{}'),row.mode):null,
    attackerCityId:hideWho?null:row.attacker_city, defenderCityId:row.defender_city,
    attackerName:hideWho?'؟؟؟':atk?.name, defenderName:def?.name,
    attackerCoords: hideWho?null:(origin?coordsOf(origin):null), fromBaseId:row.from_base_id||null,
    targetBaseId:row.target_base_id||null,
    defenderCoords: row.target_x!=null?coordsOf({x:row.target_x,y:row.target_y}):(def?coordsOf({x:def.map_x,y:def.map_y}):null),
    directionAr:dd.directionAr, directionEn:dd.directionEn,
    targetType:hideForces?null:row.target_type, targetAr:hideForces?null:BUILDINGS[row.target_type]?.ar, targetEn:hideForces?null:BUILDINGS[row.target_type]?.en, commanderId:row.commander_id||'', targetSlot:hideForces?null:(row.target_slot||1), plan:hideForces?null:(row.plan||'direct'), part:hideForces?null:row.part,
    forces:hideForces?{}:JSON.parse(row.forces||'{}'),
    missileType:hideForces?null:mType,
    missileAr:hideForces?null:UNITS[mType]?.ar, missileEn:hideForces?null:UNITS[mType]?.en,
    distanceKm:row.distance_km, departAt:row.depart_at, arriveAt:row.arrive_at,
    remainingMs: Math.max(0, row.arrive_at-now()), speedups:row.speedups,
    /* 3.6.50: عدّاد عودة المهاجمين بنفس مدة الذهاب */
    returning: (row.return_arrive_at||0)>now() && !(row.returned_at>0),
    returnDepartAt:row.return_depart_at||0, returnArriveAt:row.return_arrive_at||0,
    returnMs: Math.max(0,(row.return_arrive_at||0)-(row.return_depart_at||0)),
    returnRemainingMs: Math.max(0,(row.return_arrive_at||0)-now()),
    returnSpeedBoostPct:row.return_speed_boost_pct||0, baseTravelMs:row.base_travel_ms||0,
    returnForces: row.attacker_city===selfCityId
      ? (()=>{try{return JSON.parse(row.return_forces||'{}')}catch{return {}}})() : {},
    attackBoostPct:row.attack_boost_pct||0, speedBoostPct:row.speed_boost_pct||0,
    defenseBoostPct:row.defense_boost_pct||0,
    battleId:row.battle_id, result: row.result?JSON.parse(row.result):null };
}

route('GET','/api/radar/incoming', async (req,res)=>{
  processDueAttacks();
  const { city } = myCity(req);
  const b=buildingsOf(city.id);
  const rows=db.prepare(`SELECT a.*, atk.name attacker_name FROM attacks a
    JOIN cities atk ON atk.id=a.attacker_city
    WHERE a.defender_city=? AND a.status='inbound' AND a.detected_at>0
    ORDER BY a.arrive_at ASC LIMIT 20`).all(city.id);
  sendJson(res,200,{ radar:radarSummary(b), defenseSystems:defenseSystems(city,b),
    incoming:rows.map(r=>{const tier=r.radar_tier||0;
      const forces=JSON.parse(r.forces||'{}');
      const atk=db.prepare('SELECT map_x,map_y FROM cities WHERE id=?').get(r.attacker_city);
      const dir=distanceDirection({x:city.map_x,y:city.map_y},{x:atk.map_x,y:atk.map_y});
      return {attackId:r.id,mode:r.mode,detectedType:classifyAttack(forces,r.mode),radarTier:tier,
        attackerName:tier>=2?r.attacker_name:null,directionAr:dir.directionAr,directionEn:dir.directionEn,
        distanceKm:r.distance_km,departAt:r.depart_at,arriveAt:r.arrive_at,
        remainingMs:Math.max(0,r.arrive_at-now()),targetType:tier>=3?r.target_type:null,
        targetAr:tier>=3?BUILDINGS[r.target_type]?.ar:null,targetEn:tier>=3?BUILDINGS[r.target_type]?.en:null,
        forces:tier>=3?forces:{},defenseBoostPct:r.defense_boost_pct||0};}) });
});
route('POST','/api/city/defense-tactic', async (req,res)=>{
  const { city } = myCity(req); const body=await readBody(req);
  const tactic=String(body.tactic||'balanced');
  if(!DEFENSE_TACTICS[tactic])throw new HttpError(400,'تكتيك دفاع غير معروف','tactic_unknown');
  db.prepare('UPDATE cities SET defense_tactic=? WHERE id=?').run(tactic,city.id);
  const fresh=db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
  sendJson(res,200,{ok:true,tactic,ar:DEFENSE_TACTICS[tactic].ar,en:DEFENSE_TACTICS[tactic].en,
    city:cityView(fresh,{full:true})});
});
route('POST','/api/advisor', async (req,res)=>{
  const { city:atk } = myCity(req); const body=await readBody(req);
  const def=db.prepare('SELECT c.*,us.username,us.is_npc FROM cities c JOIN users us ON us.id=c.user_id WHERE c.id=?')
    .get(Number(body.targetCityId));
  if(!def)throw new HttpError(404,'المدينة المستهدفة غير موجودة','city_not_found');
  const atkB=buildingsOf(atk.id),atkArmy=armyOf(atk.id);
  const defB=buildingsOf(def.id),defArmy=armyOf(def.id);
  const intel=db.prepare('SELECT report FROM intel_reports WHERE attacker_city=? AND target_city=? ORDER BY id DESC LIMIT 1')
    .get(atk.id,def.id);
  const hasIntel=!!intel;
  const ground=armyPower(atkB,atkArmy,GROUND_UNITS),air=armyPower(atkB,atkArmy,STRIKE_AIR_UNITS);
  const naval=armyPower(atkB,atkArmy,NAVAL_UNITS),missile=armyPower(atkB,atkArmy,OFFENSIVE_MISSILES);
  const defPower=basePower(defB,defArmy).base, atkPower=basePower(atkB,atkArmy).base;
  const airDef=defB.air_defense.highestLevel, radar=radarSummary(defB);
  let mode='missile',plan='waves',targetType='air_defense';
  if(ground>800&&air>500&&naval>400){mode='combined';plan='combined_coordinated';targetType=airDef>=3?'air_defense':'palace';}
  else if(naval>ground&&naval>air&&naval>300){mode='naval';plan='naval_siege';targetType='naval_base';}
  else if(ground>air&&ground>500){mode='ground';plan='ground_organized';targetType='tank_factory';}
  else if(airDef>=4||radar.tier>=2){mode='missile';plan='waves';targetType=radar.tier>=2?'radar_north':'air_defense';}
  else if(air>400){mode='air';plan='waves';targetType='air_defense';}
  const assess=planAssessment(plan,mode,targetType);
  const ratio=atkPower/Math.max(1,defPower);
  const successPct=Math.max(8,Math.min(92,Math.round(38+ratio*28+assess.bonusPct
    -airDef*1.5-radar.tier*3+(hasIntel?8:-6))));
  const risks=[];
  if(!hasIntel)risks.push({ar:'لا استطلاع حديث: أرسل طائرة تجسس أو مسيّرة أولًا',en:'No recent recon: send a spy plane or drone first'});
  if(airDef>=4)risks.push({ar:'دفاع جوي قوي قد يعترض الصواريخ والطائرات',en:'Strong air defense may intercept missiles and aircraft'});
  if(radar.tier>=2)risks.push({ar:'رادار متقدم سيرصد الهجوم مبكرًا',en:'Advanced radar will detect the attack early'});
  if(def.defense_tactic==='counterattack')risks.push({ar:'المدافع يستخدم الهجوم المضاد',en:'Defender uses counterattack tactic'});
  if(ratio<.8)risks.push({ar:'قوتك أقل من المدافع: طوّر المصانع والوحدات أولًا',en:'Your power is below the defender: upgrade factories and units first'});
  const steps=[
    {ar:'1) استطلع المدينة لمعرفة الدفاعات والنسخ',en:'1) Recon the city to learn defenses and copies'},
    {ar:`2) اضرب أولًا: ${BUILDINGS[targetType].ar} لإضعاف الدفاع`,en:`2) Strike first: ${BUILDINGS[targetType].en} to weaken defense`},
    {ar:`3) نفّذ ${ATTACK_PLANS[plan].ar} بنمط ${INVASION[mode].ar}`,en:`3) Execute ${ATTACK_PLANS[plan].en} using ${INVASION[mode].en}`},
    {ar:'4) بعد النجاح أصلح قواتك وكرر على مصنع أو قصر',en:'4) After success, regroup and repeat on a factory or palace'}];
  sendJson(res,200,{ok:true,advisor:{
    targetCityId:def.id,targetName:def.name,mode,modeAr:INVASION[mode].ar,modeEn:INVASION[mode].en,
    plan,planAr:ATTACK_PLANS[plan].ar,planEn:ATTACK_PLANS[plan].en,
    targetType,targetAr:BUILDINGS[targetType].ar,targetEn:BUILDINGS[targetType].en,
    successPct,planningBonusPct:assess.bonusPct,hasIntel,risks,steps,
    forces:{ground:Math.round(ground),air:Math.round(air),naval:Math.round(naval),missile:Math.round(missile)},
    defense:{airDefenseLevel:airDef,radarTier:radar.tier,tactic:def.defense_tactic||'balanced'},
    timingAr:radar.tier>=2?'هاجم بعد ضرب الرادار/الدفاع الجوي أولًا':'يمكن الهجوم الآن بعد الاستطلاع',
    timingEn:radar.tier>=2?'Attack after striking radar/air defense first':'You can attack now after recon'}});
});
route('GET','/api/leaderboards', async (req,res)=>{
  requireUser(req);
  const rows=db.prepare(`SELECT c.*,us.username,us.is_npc FROM cities c JOIN users us ON us.id=c.user_id
    ORDER BY c.xp DESC,c.population DESC LIMIT 200`).all();
  const ids=rows.map(c=>c.id),bMap=buildingsOfMany(ids),aMap=armyOfMany(ids);
  const entries=rows.map(c=>{const b=bMap.get(c.id),army=aMap.get(c.id),ach=achievementsOf(c,b,army);
    return {cityId:c.id,name:c.name,owner:c.username,isNpc:!!c.is_npc,
      power:basePower(b,army).base,wealth:ach.wealthScore,wins:ach.wins,
      palaceLevel:b.palace.level,population:c.population,title:ach.title,
      badges:ach.badges.filter(x=>x.earned),
      beautyVotes:db.prepare('SELECT COUNT(*) c FROM city_votes WHERE city_id=?').get(c.id).c};});
  const top=(key)=>[...entries].sort((a,b)=>b[key]-a[key]).slice(0,10);
  sendJson(res,200,{leaderboards:{strongest:top('power'),richest:top('wealth'),
    champions:top('wins'),beautiful:top('beautyVotes')}});
});
route('POST','/api/cities/:id/vote-beauty', async (req,res,params)=>{
  const { u, city } = myCity(req); const targetId=Number(params.id);
  const def=db.prepare('SELECT * FROM cities WHERE id=?').get(targetId);
  if(!def)throw new HttpError(404,'المدينة غير موجودة','city_not_found');
  if(def.id===city.id)throw new HttpError(400,'لا تصوّت لمدينتك','vote_own_city');
  const r=db.prepare('INSERT OR IGNORE INTO city_votes(voter_user_id,city_id,created_at) VALUES(?,?,?)')
    .run(u.id,targetId,now());
  sendJson(res,200,{ok:true,voted:r.changes>0,
    beautyVotes:db.prepare('SELECT COUNT(*) c FROM city_votes WHERE city_id=?').get(targetId).c});
});

/* ---------- منصة الدعم والاقتراحات + تدخل المالك ---------- */
const SUPPORT_CATEGORIES=['complaint','suggestion','payment','injustice','technical'];
function ticketView(row){
  const replies=db.prepare('SELECT * FROM support_replies WHERE ticket_id=? ORDER BY id').all(row.id)
    .map(r=>({id:r.id,authorUserId:r.author_user_id,isOwner:!!r.is_owner,body:r.body,createdAt:r.created_at}));
  const city=row.city_id?db.prepare('SELECT id,name FROM cities WHERE id=?').get(row.city_id):null;
  const user=row.guest_name
    ? {id:null,username:'🌐 '+row.guest_name,role:'guest'}
    : db.prepare('SELECT id,username,role FROM users WHERE id=?').get(row.user_id);
  return {id:row.id,user,city,category:row.category,subject:row.subject,body:row.body,
    guestName:row.guest_name||'',guestContact:row.guest_contact||'',
    attachment:row.attachment,status:row.status,createdAt:row.created_at,updatedAt:row.updated_at,replies};
}
function ownerLimits(){
  const row=db.prepare("SELECT value FROM settings WHERE key='owner_limits'").get();
  let saved={};try{saved=row?JSON.parse(row.value):{};}catch{}
  return {maxTreasury:Math.min(100000000,Math.max(0,Number(saved.maxTreasury??10000000))),
    maxResource:Math.min(1000000,Math.max(0,Number(saved.maxResource??100000))),
    maxPack:Math.min(1000,Math.max(0,Number(saved.maxPack??100))),
    maxUnits:Math.min(10000,Math.max(0,Number(saved.maxUnits??1000)))};
}
function auditOwner(owner,targetUserId,targetCityId,action,detail,reason){
  db.prepare(`INSERT INTO owner_audit(owner_user_id,target_user_id,target_city_id,action,detail,reason,created_at)
    VALUES(?,?,?,?,?,?,?)`).run(owner.id,targetUserId||null,targetCityId||null,action,
      JSON.stringify(detail||{}),cleanText(reason||'',300),now());
}
route('POST','/api/support/tickets', async (req,res)=>{
  const { u, city } = myCity(req); const body=await readBody(req);
  if(!rateLimit(`support:${u.id}`,10,3600e3))
    throw new HttpError(429,'تذاكر كثيرة، انتظر قليلًا','rate_limited');
  const category=SUPPORT_CATEGORIES.includes(String(body.category))?String(body.category):'technical';
  const subject=cleanText(body.subject||'',120), text=cleanText(body.body||'',3000);
  const attachment=cleanText(body.attachment||'',1000);
  if(subject.length<3||text.length<5)
    throw new HttpError(400,'اكتب عنوانًا ووصفًا واضحًا للمشكلة أو الاقتراح','support_invalid');
  const r=db.prepare(`INSERT INTO support_tickets(user_id,city_id,category,subject,body,attachment,status,created_at,updated_at)
    VALUES(?,?,?,?,?,?,'new',?,?)`).run(u.id,city.id,category,subject,text,attachment,now(),now());
  const ticket=db.prepare('SELECT * FROM support_tickets WHERE id=?').get(Number(r.lastInsertRowid));
  sendJson(res,201,{ok:true,ticket:ticketView(ticket)});
});
/* أيقونة «التواصل مع المالك»: تذكرة خاصة تصل المالك مع إشعار فوري له */
route('POST','/api/contact-owner', async (req,res)=>{
  /* من داخل اللعبة بحساب، أو من شاشة الدخول دون تسجيل دخول (زائر):
     اسم ووسيلة رد اختيارية، وتصل المالك تذكرةً داخل اللعبة مع إشعار.
     حماية الزائر: حد معدل بالآي بي وحقل فخ للروبوتات. */
  const body=await readBody(req);
  const u=authUser(req);
  if(body.website) /* فخ روبوتات: نجاح صامت دون حفظ */
    return sendJson(res,201,{ok:true,deliveredToOwner:true});
  if(u&&!rateLimit(`contact-owner:${u.id}`,10,3600e3))
    throw new HttpError(429,'رسائل كثيرة، انتظر قليلًا','rate_limited');
  if(!u&&(!rateLimit(`contact-owner-guest:${clientIp(req)}`,5,3600e3)
      ||!rateLimit('contact-owner-guest:all',60,3600e3)))
    throw new HttpError(429,'رسائل كثيرة، انتظر قليلًا','rate_limited');
  const subject=cleanText(body.subject||'رسالة إلى المالك',120);
  const text=cleanText(body.body||'',3000);
  if(text.length<2)throw new HttpError(400,'اكتب رسالتك إلى المالك','support_invalid');
  const guestName=u?'':cleanText(body.name||body.username||'زائر من شاشة الدخول',60);
  const guestContact=u?'':cleanText(body.contact||'',120);
  const owners=db.prepare("SELECT id FROM users WHERE role='owner' AND id<>?")
    .all(u?u.id:0);
  if(!owners.length)
    throw new HttpError(503,'المالك غير متاح حاليًا، حاول لاحقًا','owner_unavailable');
  const city=u?getCityByUser(u.id):null;
  const fullBody=guestName
    ? `${text}\n\n— 🌐 زائر من شاشة الدخول: ${guestName}`
      +(guestContact?`\nوسيلة الرد: ${guestContact}`:'\n(دون وسيلة رد)')
    : text;
  const r=db.prepare(`INSERT INTO support_tickets(user_id,city_id,category,subject,body,attachment,status,created_at,updated_at,guest_name,guest_contact)
    VALUES(?,?,?,?,?,?,'new',?,?,?,?)`)
    .run(u?u.id:owners[0].id,city?.id||null,'technical',
      `📩 ${guestName?'🌐 ':''}${subject}`,fullBody,'',now(),now(),
      guestName,guestContact);
  const fromName=u?u.username:guestName;
  for(const o of owners)
    notify(o.id,`📩 رسالة من ${fromName} إلى المالك: ${subject}`,
      `📩 Message from ${fromName} to the owner: ${subject}`,
      {kind:'support',refId:Number(r.lastInsertRowid)});
  sendJson(res,201,{ok:true,ticketId:Number(r.lastInsertRowid),
    deliveredToOwner:true,guest:!u});
});
route('GET','/api/support/tickets', async (req,res)=>{
  const u=requireUser(req);
  const rows=db.prepare('SELECT * FROM support_tickets WHERE user_id=? ORDER BY id DESC LIMIT 50').all(u.id);
  sendJson(res,200,{tickets:rows.map(ticketView)});
});
route('POST','/api/support/tickets/:id/reply', async (req,res,params)=>{
  const u=requireUser(req); const body=await readBody(req);
  const ticket=db.prepare('SELECT * FROM support_tickets WHERE id=?').get(Number(params.id));
  if(!ticket||(ticket.user_id!==u.id&&u.role!=='owner'))
    throw new HttpError(404,'التذكرة غير موجودة','ticket_not_found');
  const text=cleanText(body.body||'',3000);
  if(text.length<2)throw new HttpError(400,'اكتب ردًا واضحًا','support_invalid');
  db.prepare('INSERT INTO support_replies(ticket_id,author_user_id,is_owner,body,created_at) VALUES(?,?,?,?,?)')
    .run(ticket.id,u.id,u.role==='owner'?1:0,text,now());
  const status=u.role==='owner'?(body.status==='resolved'?'resolved':'in_progress'):ticket.status;
  db.prepare('UPDATE support_tickets SET status=?,updated_at=? WHERE id=?').run(status,now(),ticket.id);
  if(u.role==='owner'){
    auditOwner(u,ticket.guest_name?null:ticket.user_id,ticket.city_id,'support_reply',{ticketId:ticket.id,status},body.reason||'');
    if(!ticket.guest_name)
      notify(ticket.user_id,`🎧 رد المالك على تذكرتك «${ticket.subject}»`,
        `🎧 The owner replied to your ticket “${ticket.subject}”`);
  }
  sendJson(res,200,{ok:true,ticket:ticketView(db.prepare('SELECT * FROM support_tickets WHERE id=?').get(ticket.id))});
});
route('GET','/api/owner/support', async (req,res,params,query)=>{
  requireOwner(req);
  const status=String(query.get('status')||''),q=cleanText(query.get('q')||'',60);
  const rows=db.prepare(`SELECT t.* FROM support_tickets t JOIN users u ON u.id=t.user_id
    WHERE (?='' OR t.status=?) AND (?='' OR t.subject LIKE ? OR t.body LIKE ? OR u.username LIKE ?)
    ORDER BY t.id DESC LIMIT 100`).all(status,status,q,`%${q}%`,`%${q}%`,`%${q}%`);
  sendJson(res,200,{tickets:rows.map(ticketView)});
});
route('POST','/api/owner/support/:id/status', async (req,res,params)=>{
  const owner=requireOwner(req);const body=await readBody(req);
  const status=['new','in_progress','resolved'].includes(body.status)?body.status:'in_progress';
  const ticket=db.prepare('SELECT * FROM support_tickets WHERE id=?').get(Number(params.id));
  if(!ticket)throw new HttpError(404,'التذكرة غير موجودة','ticket_not_found');
  db.prepare('UPDATE support_tickets SET status=?,updated_at=? WHERE id=?').run(status,now(),ticket.id);
  auditOwner(owner,ticket.guest_name?null:ticket.user_id,ticket.city_id,'support_status',{ticketId:ticket.id,status},body.reason||'');
  if(!ticket.guest_name)
    notify(ticket.user_id,`🎧 تحدّثت حالة تذكرتك «${ticket.subject}» إلى ${status}`,
      `🎧 Your ticket “${ticket.subject}” status is now ${status}`);
  sendJson(res,200,{ok:true,ticket:ticketView(db.prepare('SELECT * FROM support_tickets WHERE id=?').get(ticket.id))});
});
/* 3.6.70 بطلب وليد: من قائمة المالك فقط تعرض له جميع المدن،
   ويضغط أي مدينة فيدخلها ويتحكم فيها، أو يخرج للخريطة الخارجية */
route('GET','/api/owner/cities', async (req,res,params,query)=>{
  requireOwner(req);
  const q=cleanText(query.get('q')||'',40);
  const rows=db.prepare(`SELECT c.id,c.name,c.treasury,c.population,c.map_x,c.map_y,c.peace_until,
      us.id user_id,us.username,us.role,us.is_npc,
      COALESCE((SELECT level FROM buildings WHERE city_id=c.id AND type='palace'),1) palace_level
    FROM cities c JOIN users us ON us.id=c.user_id
    WHERE (?='' OR c.name LIKE ? OR us.username LIKE ?)
    ORDER BY palace_level DESC,c.treasury DESC LIMIT 200`).all(q,`%${q}%`,`%${q}%`);
  sendJson(res,200,{cities:rows.map(c=>({id:c.id,name:c.name,username:c.username,
    userId:c.user_id,role:c.role,isNpc:!!c.is_npc,palaceLevel:c.palace_level,
    treasury:c.treasury,population:c.population,position:{x:c.map_x,y:c.map_y},
    underPeace:(c.peace_until||0)>now(),online:sseClients.has(c.user_id)}))});
});
route('GET','/api/owner/cities/:id', async (req,res,params)=>{
  requireOwner(req);
  const city=db.prepare('SELECT c.*,us.username,us.is_npc,us.banned_until,us.muted_until FROM cities c JOIN users us ON us.id=c.user_id WHERE c.id=?')
    .get(Number(params.id));
  if(!city)throw new HttpError(404,'المدينة غير موجودة','city_not_found');
  sendJson(res,200,{city:cityView(city,{full:true}),
    account:{userId:city.user_id,username:city.username,isNpc:!!city.is_npc,
      bannedUntil:city.banned_until,mutedUntil:city.muted_until},
    limits:ownerLimits()});
});
route('POST','/api/owner/limits', async (req,res)=>{
  const owner=requireOwner(req);const body=await readBody(req);
  const limits={maxTreasury:Math.min(100000000,Math.max(0,Number(body.maxTreasury??10000000))),
    maxResource:Math.min(1000000,Math.max(0,Number(body.maxResource??100000))),
    maxPack:Math.min(1000,Math.max(0,Number(body.maxPack??100))),
    maxUnits:Math.min(10000,Math.max(0,Number(body.maxUnits??1000)))};
  db.prepare(`INSERT INTO settings(key,value) VALUES('owner_limits',?)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value`).run(JSON.stringify(limits));
  auditOwner(owner,null,null,'set_limits',limits,body.reason||'');
  sendJson(res,200,{ok:true,limits});
});
route('POST','/api/owner/cities/:id/intervene', async (req,res,params)=>{
  const owner=requireOwner(req);requireReauth(req,requireOwner(req));const body=await readBody(req);
  const city=db.prepare('SELECT * FROM cities WHERE id=?').get(Number(params.id));
  if(!city)throw new HttpError(404,'المدينة غير موجودة','city_not_found');
  const action=String(body.action||''),reason=cleanText(body.reason||'',300);
  const limits=ownerLimits();
  const result=tx(()=>{
    let detail={action};
    if(action==='grant_treasury'){
      const amount=Math.max(-limits.maxTreasury,Math.min(limits.maxTreasury,Math.floor(Number(body.amount||0))));
      db.prepare('UPDATE cities SET treasury=MAX(0,treasury+?) WHERE id=?').run(amount,city.id);
      detail.amount=amount;
    }else if(action==='grant_gold'){
      /* 3.6.70 بطلب وليد: المالك يعطي ذهبًا (وإن شاء فضة) من داخل المدينة */
      const gold=Math.max(-100000,Math.min(100000,Number(body.gold??body.amount??0)));
      const silver=Math.max(-1000000,Math.min(1000000,Number(body.silver||0)));
      db.prepare('UPDATE cities SET gold=MAX(0,COALESCE(gold,0)+?),silver=MAX(0,COALESCE(silver,0)+?) WHERE id=?')
        .run(gold,silver,city.id);
      detail={...detail,gold,silver};
    }else if(action==='raise_palace'){
      /* 3.6.70 بطلب وليد: رفع لفل المدينة (القصر) بضغطة، أو ضبطه لمستوى محدد */
      const cur=buildingsOf(city.id).palace;
      const target=body.level!=null
        ?Math.max(1,Math.min(MAX_LEVEL,Math.floor(Number(body.level))))
        :Math.min(MAX_LEVEL,(cur.level||1)+Math.max(1,Math.floor(Number(body.amount||1))));
      const hp=BUILDINGS.palace.hp*target;
      db.prepare(`INSERT INTO buildings(city_id,type,level,hp) VALUES(?,?,?,?)
        ON CONFLICT(city_id,type) DO UPDATE SET level=excluded.level,hp=excluded.hp`)
        .run(city.id,'palace',target,hp);
      detail={...detail,from:cur.level||1,to:target};
    }else if(action==='grant_resources'){
      const add={};
      for(const k of RESOURCE_KEYS)add[k]=Math.max(-limits.maxResource,Math.min(limits.maxResource,Number(body.resources?.[k]||0)));
      const positive={},negative={};
      for(const [k,v] of Object.entries(add))(v>=0?positive:negative)[k]=Math.abs(v);
      detail.added=addResources(city.id,positive,null);
      if(Object.keys(negative).length)deductResources(city.id,negative);
      detail.deducted=negative;
    }else if(action==='grant_pack'){
      const packId=String(body.packId||'');
      if(!GAME_PACKS[packId])throw new HttpError(400,'باقة غير معروفة','pack_unknown');
      const count=Math.max(1,Math.min(limits.maxPack,Math.floor(Number(body.count||1))));
      db.prepare(`INSERT INTO city_pack_inventory(city_id,pack_id,count) VALUES(?,?,?)
        ON CONFLICT(city_id,pack_id) DO UPDATE SET count=count+excluded.count`).run(city.id,packId,count);
      detail={...detail,packId,count};
    }else if(action==='grant_units'){
      const unit=String(body.unit||'');
      if(!UNITS[unit])throw new HttpError(400,'وحدة غير معروفة','unit_unknown');
      const count=Math.max(1,Math.min(limits.maxUnits,Math.floor(Number(body.count||1))));
      db.prepare(`INSERT INTO army(city_id,unit,count) VALUES(?,?,?)
        ON CONFLICT(city_id,unit) DO UPDATE SET count=count+excluded.count`).run(city.id,unit,count);
      detail={...detail,unit,count};
    }else if(action==='set_building_level'){
      const type=String(body.type||''),slot=Math.max(1,Math.min(MAX_COPIES,Math.floor(Number(body.slot||1))));
      const level=Math.max(0,Math.min(MAX_LEVEL,Math.floor(Number(body.level||0))));
      if(!BUILDINGS[type])throw new HttpError(400,'منشأة غير معروفة','building_unknown');
      const hp=BUILDINGS[type].hp*level;
      if(slot===1)db.prepare(`INSERT INTO buildings(city_id,type,level,hp) VALUES(?,?,?,?)
        ON CONFLICT(city_id,type) DO UPDATE SET level=excluded.level,hp=excluded.hp`).run(city.id,type,level,hp);
      else{
        const copy=db.prepare('SELECT * FROM facility_copies WHERE city_id=? AND type=? AND slot=?').get(city.id,type,slot);
        const plotId=copy?.plot_id||landPlotsOf(city.id,buildingsOf(city.id)).find(x=>x.empty)?.id||null;
        db.prepare(`INSERT INTO facility_copies(city_id,type,slot,level,hp,plot_id) VALUES(?,?,?,?,?,?)
          ON CONFLICT(city_id,type,slot) DO UPDATE SET level=excluded.level,hp=excluded.hp,
            plot_id=COALESCE(excluded.plot_id,facility_copies.plot_id)`).run(city.id,type,slot,level,hp,plotId);
      }
      detail={...detail,type,slot,level};
    }else if(action==='repair_all'){
      const b=buildingsOf(city.id);
      for(const x of Object.values(b))for(const c of x.copies){
        if(!c.level)continue;
        if(c.slot===1)db.prepare('UPDATE buildings SET hp=? WHERE city_id=? AND type=?').run(c.maxHp,city.id,x.type);
        else db.prepare('UPDATE facility_copies SET hp=? WHERE city_id=? AND type=? AND slot=?').run(c.maxHp,city.id,x.type,c.slot);
      }
    }else if(action==='restore_snapshot'){
      const snap=db.prepare('SELECT * FROM city_snapshots WHERE id=? AND city_id=?')
        .get(Number(body.snapshotId),city.id);
      if(!snap)throw new HttpError(404,'اللقطة غير موجودة','snapshot_not_found');
      const percent=Math.max(1,Math.min(100,Number(body.percent||100)));
      if(percent>=100){
        const state=JSON.parse(snap.state);
        for(const t of Object.keys(BUILDINGS)){
          const sb=state.buildings[t]||{level:0,hp:0};
          db.prepare(`INSERT INTO buildings(city_id,type,level,hp) VALUES(?,?,?,?)
            ON CONFLICT(city_id,type) DO UPDATE SET level=excluded.level,hp=excluded.hp`)
            .run(city.id,t,sb.level||0,sb.hp||0);
          for(const c of (sb.copies||[]))
            db.prepare(`INSERT INTO facility_copies(city_id,type,slot,level,hp,plot_id) VALUES(?,?,?,?,?,?)
              ON CONFLICT(city_id,type,slot) DO UPDATE SET level=excluded.level,hp=excluded.hp,
                plot_id=COALESCE(excluded.plot_id,facility_copies.plot_id)`)
              .run(city.id,t,c.slot,c.level,c.hp,c.plotId||null);
        }
        for(const u of Object.keys(UNITS))
          db.prepare(`INSERT INTO army(city_id,unit,count) VALUES(?,?,?)
            ON CONFLICT(city_id,unit) DO UPDATE SET count=excluded.count`).run(city.id,u,state.army[u]||0);
        db.prepare(`UPDATE cities SET population=?,fuel=?,ammo=?,morale=?,
          res_iron=?,res_oil=?,res_gas=?,res_plastic=?,res_food=? WHERE id=?`)
          .run(state.population||city.population,state.fuel??100,state.ammo??100,state.morale??50,
            state.resources?.iron??350,state.resources?.oil??300,state.resources?.gas??260,
            state.resources?.plastic??220,state.resources?.food??500,city.id);
      }else{
        applyRestore(city,snap,'owner_restore',Math.min(90,percent));
      }
      db.prepare('UPDATE city_snapshots SET used_at=?,restored_pack=? WHERE id=?')
        .run(now(),'owner_restore',snap.id);
      detail={...detail,snapshotId:snap.id,percent};
    }else if(action==='unban'){
      db.prepare('UPDATE users SET banned_until=0,ban_reason=? WHERE id=?').run('',city.user_id);
    }else if(action==='unmute'){
      db.prepare('UPDATE users SET muted_until=0 WHERE id=?').run(city.user_id);
    }else if(action==='set_morale'){
      const morale=Math.max(0,Math.min(100,Number(body.morale??75)));
      db.prepare('UPDATE cities SET morale=? WHERE id=?').run(morale,city.id);
      detail.morale=morale;
    }else if(action==='clear_cooldowns'){
      db.prepare(`UPDATE cities SET last_attack_at=0,last_recon_at=0,last_relocate_at=0,
        last_rename_at=0,last_restore_at=0 WHERE id=?`).run(city.id);
    }else if(action==='finish_construction'){
      db.prepare("UPDATE construction_queue SET finish_at=? WHERE city_id=? AND status='building'")
        .run(now(),city.id);
      db.prepare("UPDATE production_queue SET finish_at=? WHERE city_id=? AND status='producing'")
        .run(now(),city.id);
    }else if(action==='gift'){
      const amount=Math.max(0,Math.min(limits.maxTreasury,Math.floor(Number(body.amount||0))));
      if(amount)db.prepare('UPDATE cities SET treasury=treasury+? WHERE id=?').run(amount,city.id);
      const add={};
      for(const k of RESOURCE_KEYS)add[k]=Math.max(0,Math.min(limits.maxResource,Number(body.resources?.[k]||0)));
      detail={...detail,amount,added:addResources(city.id,add,null),
        message:cleanText(body.message||'هدية من المالك لدعمك، واصل التقدم يا بطل!',300)};
    }else if(action==='set_population'){
      const population=Math.max(0,Math.min(10000000,Math.floor(Number(body.population||0))));
      db.prepare('UPDATE cities SET population=? WHERE id=?').run(population,city.id);
      detail.population=population;
    }else if(action==='set_xp'){
      const xp=Math.max(0,Math.min(1000000,Math.floor(Number(body.xp||0))));
      db.prepare('UPDATE cities SET xp=? WHERE id=?').run(xp,city.id);
      detail.xp=xp;
    }else throw new HttpError(400,'تدخل مالك غير معروف','intervention_unknown');
    auditOwner(owner,city.user_id,city.id,action,detail,reason);
    return detail;
  });
  notify(city.user_id,action==='gift'
      ?`🎁 هدية من المالك: ${result.message||''} (+${result.amount||0} ريال افتراضي)`
      :`👑 تدخل المالك لإصلاح/تعويض مدينتك: ${action}${reason?' — '+reason:''}`,
    action==='gift'?`🎁 A gift from the owner: ${result.message||''} (+${result.amount||0} virtual SAR)`
      :`👑 The owner intervened to repair/compensate your city: ${action}${reason?' — '+reason:''}`);
  processConstructions(city.id);processProductions(city.id);
  const fresh=db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
  sendJson(res,200,{ok:true,action,detail:result,city:cityView(fresh,{full:true})});
});
route('GET','/api/owner/audit', async (req,res)=>{
  requireOwner(req);
  const rows=db.prepare('SELECT * FROM owner_audit ORDER BY id DESC LIMIT 100').all();
  sendJson(res,200,{audit:rows.map(r=>({id:r.id,ownerUserId:r.owner_user_id,
    targetUserId:r.target_user_id,targetCityId:r.target_city_id,action:r.action,
    detail:JSON.parse(r.detail||'{}'),reason:r.reason,createdAt:r.created_at}))});
});
/* Webhook دفع مستقبلي آمن: غير مفعّل دون PAYMENT_WEBHOOK_SECRET.
   عند التفعيل لاحقًا يتحقق HMAC-SHA256 على JSON ويمنح الباقة/يستعيد مرة واحدة. */
route('POST','/api/payments/webhook', async (req,res)=>{
  const secret=process.env.PAYMENT_WEBHOOK_SECRET;
  if(!secret)throw new HttpError(501,'الدفع الحقيقي غير مفعّل بعد','payment_not_enabled');
  const body=await readBody(req);
  const expected=crypto.createHmac('sha256',secret).update(JSON.stringify(body)).digest('hex');
  const given=String(req.headers['x-signature']||'');
  if(given.length!==expected.length||!crypto.timingSafeEqual(Buffer.from(given),Buffer.from(expected)))
    throw new HttpError(401,'توقيع دفع غير صالح','payment_signature_invalid');
  const eventId=cleanText(body.id||'',120),userId=Number(body.metadata?.userId),
    packId=String(body.metadata?.packId||''),snapshotId=Number(body.metadata?.snapshotId||0)||null;
  if(!eventId||body.type!=='payment.succeeded'||!GAME_PACKS[packId])
    throw new HttpError(400,'حدث دفع غير صالح','payment_event_invalid');
  const city=getCityByUser(userId);
  if(!city)throw new HttpError(404,'مدينة الدافع غير موجودة','city_not_found');
  const inserted=db.prepare(`INSERT OR IGNORE INTO payment_events(id,user_id,pack_id,snapshot_id,status,created_at)
    VALUES(?,?,?,?,?,?)`).run(eventId,userId,packId,snapshotId,'processed',now());
  if(inserted.changes){
    db.prepare(`INSERT INTO city_pack_inventory(city_id,pack_id,count) VALUES(?,?,1)
      ON CONFLICT(city_id,pack_id) DO UPDATE SET count=count+1`).run(city.id,packId);
    notify(userId,'✅ تأكد دفعك وأُضيفت الباقة إلى مدينتك','✅ Payment confirmed and pack added to your city');
  }
  sendJson(res,200,{ok:true,duplicate:!inserted.changes});
});

route('GET','/api/owner/talents', async (req,res)=>{
  requireOwner(req);
  const rows=db.prepare(`SELECT c.*,us.username,us.is_npc FROM cities c JOIN users us ON us.id=c.user_id
    WHERE us.is_npc=0 ORDER BY c.xp DESC LIMIT 200`).all();
  const ids=rows.map(c=>c.id),bMap=buildingsOfMany(ids),aMap=armyOfMany(ids);
  const talents=rows.map(c=>{
    const b=bMap.get(c.id),army=aMap.get(c.id),ach=achievementsOf(c,b,army);
    const wins=db.prepare('SELECT COUNT(*) c FROM battles WHERE attacker_city=? AND damage>0').get(c.id).c;
    const losses=db.prepare('SELECT COUNT(*) c FROM battles WHERE defender_city=? AND damage>0').get(c.id).c;
    const recon=db.prepare('SELECT COUNT(*) c FROM intel_reports WHERE attacker_city=?').get(c.id).c;
    const organized=db.prepare("SELECT COUNT(*) c FROM attacks WHERE attacker_city=? AND plan<>'direct'").get(c.id).c;
    const damage=db.prepare('SELECT COALESCE(SUM(damage),0) s FROM battles WHERE attacker_city=?').get(c.id).s;
    const power=basePower(b,army).base;
    const score=Math.round(wins*120+recon*25+organized*60+power/80+ach.wealthScore/2
      +(wins+losses?wins/(wins+losses)*300:0));
    return {cityId:c.id,name:c.name,owner:c.username,power,wealth:ach.wealthScore,
      wins,losses,winRate:wins+losses?Math.round(wins/(wins+losses)*100):0,
      recon,organizedPlans:organized,damage,palaceLevel:b.palace.level,
      title:ach.title,badges:ach.badges.filter(x=>x.earned),talentScore:score};
  }).sort((a,b)=>b.talentScore-a.talentScore).slice(0,30);
  sendJson(res,200,{talents});
});
route('POST','/api/owner/event', async (req,res)=>{
  const owner=requireOwner(req);requireReauth(req,owner);const body=await readBody(req);
  const title=cleanText(body.title||'',120),text=cleanText(body.body||'',1000);
  if(title.length<3)throw new HttpError(400,'اكتب عنوان فعالية واضحًا','event_invalid');
  const limits=ownerLimits();
  const grant=Math.max(0,Math.min(limits.maxTreasury,Math.floor(Number(body.grantTreasury||0))));
  const cities=db.prepare(`SELECT c.id,c.user_id FROM cities c JOIN users u ON u.id=c.user_id
    WHERE u.is_npc=0`).all();
  const durationHours=Math.max(1,Math.min(720,Number(body.durationHours||24)));
  db.prepare(`INSERT INTO announcements(owner_id,title,body,expires_at,created_at)
    VALUES(?,?,?,?,?)`).run(owner.id,title,text,now()+durationHours*3600000,now());
  tx(()=>{
    if(grant)db.prepare(`UPDATE cities SET treasury=treasury+? WHERE user_id IN
      (SELECT id FROM users WHERE is_npc=0)`).run(grant);
    auditOwner(owner,null,null,'event',{title,grant,players:cities.length},body.reason||'');
  });
  for(const c of cities)notify(c.user_id,`🎉 فعالية المالك: ${title} — ${text}${grant?` (+${grant} ريال افتراضي)`:''}`,
    `🎉 Owner event: ${title} — ${text}${grant?` (+${grant} virtual SAR)`:''}`);
  sendJson(res,200,{ok:true,players:cities.length,grant});
});
route('GET','/api/announcements', async (req,res)=>{
  requireUser(req);
  const announcements=db.prepare(`SELECT id,title,body,expires_at,created_at FROM announcements
    WHERE expires_at>? ORDER BY id DESC LIMIT 5`).all(now());
  sendJson(res,200,{announcements});
});
route('POST','/api/owner/mass-gift', async (req,res)=>{
  const owner=requireOwner(req);requireReauth(req,owner);const body=await readBody(req);
  const limits=ownerLimits();
  const amount=Math.max(0,Math.min(limits.maxTreasury,Math.floor(Number(body.amount||0))));
  const pack=body.packId&&GAME_PACKS[body.packId]?body.packId:null;
  let cities;
  if(body.all){
    cities=db.prepare(`SELECT c.id,c.user_id,c.name FROM cities c JOIN users u ON u.id=c.user_id
      WHERE u.is_npc=0`).all();
  }else{
    const ids=[...new Set((body.cityIds||[]).map(Number).filter(x=>x>0))].slice(0,500);
    if(!ids.length)throw new HttpError(400,'اختر لاعبًا أو جميع اللاعبين','gift_no_recipients');
    cities=db.prepare(`SELECT id,user_id,name FROM cities WHERE id IN (${ids.map(()=>'?').join(',')})`).all(...ids);
  }
  if(body.confirm!==true)throw new HttpError(400,
    `تأكيد مطلوب: ${cities.length} مستلم، الإجمالي ${amount*cities.length} ريال افتراضي`,
    'gift_confirm_required',{recipients:cities.length,total:amount*cities.length});
  const message=cleanText(body.message||'هدية من المالك، استمتعوا باللعب!',300);
  tx(()=>{
    for(const c of cities){
      if(amount)db.prepare('UPDATE cities SET treasury=treasury+? WHERE id=?').run(amount,c.id);
      if(pack)grantPack(c.id,pack,1);
    }
    auditOwner(owner,null,null,'mass_gift',
      {recipients:cities.length,amount,total:amount*cities.length,pack,message},body.reason||'');
  });
  for(const c of cities)notify(c.user_id,
    `🎁 هدية المالك: ${message} (+${amount} ريال افتراضي${pack?' + بطاقة':''})`,
    `🎁 Owner gift: ${message} (+${amount} virtual SAR${pack?' + card':''})`);
  sendJson(res,200,{ok:true,recipients:cities.length,total:amount*cities.length});
});
route('GET','/api/market', async (req,res)=>{
  const user=requireUser(req);const city=getCityByUser(user.id);accrue(city);
  const fresh=db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
  sendJson(res,200,{finance:financeView(fresh),treasury:fresh.treasury,
    noteAr:'أسعار محاكاة داخل اللعبة فقط، ليست أسعارًا حقيقية ولا استثمارًا حقيقيًا.',
    noteEn:'In-game simulated prices only; not real prices or real investment.'});
});
route('POST','/api/market/metal', async (req,res)=>{
  const user=requireUser(req);const body=await readBody(req);const city=getCityByUser(user.id);accrue(city);
  const metal=body.metal==='silver'?'silver':'gold';
  const grams=Math.max(0.1,Math.min(100000,Number(body.grams||0)));
  const price=metalPrices()[metal][body.action==='sell'?'sell':'buy'];
  const total=Math.round(price*grams);
  tx(()=>{
    const c=db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
    if(body.action==='sell'){
      if((c[metal]||0)<grams)throw new HttpError(400,'لا تملك كمية كافية للبيع','metal_insufficient');
      db.prepare(`UPDATE cities SET ${metal}=${metal}-?,treasury=treasury+? WHERE id=?`).run(grams,total,city.id);
    }else{
      if(c.treasury<total)throw new HttpError(400,'رصيدك الافتراضي لا يكفي','insufficient_funds');
      db.prepare(`UPDATE cities SET ${metal}=${metal}+?,treasury=treasury-? WHERE id=?`).run(grams,total,city.id);
    }
  });
  const fresh=db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
  sendJson(res,200,{ok:true,metal,grams,price,total,finance:financeView(fresh),treasury:fresh.treasury});
});
route('POST','/api/bank', async (req,res)=>{
  const user=requireUser(req);const body=await readBody(req);const city=getCityByUser(user.id);accrue(city);
  const asset=['gold','silver'].includes(body.asset)?body.asset:'balance';
  const amount=asset==='balance'?Math.floor(Number(body.amount||0)):Number(body.amount||0);
  if(!(amount>0))throw new HttpError(400,'أدخل مبلغًا صحيحًا','bank_amount_invalid');
  const walletCol=asset==='balance'?'treasury':asset;
  const bankCol=asset==='balance'?'bank_balance':'bank_'+asset;
  tx(()=>{
    const c=db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
    if(body.action==='withdraw'){
      if((c[bankCol]||0)<amount)throw new HttpError(400,'رصيد البنك لا يكفي','bank_insufficient');
      db.prepare(`UPDATE cities SET ${bankCol}=${bankCol}-?,${walletCol}=${walletCol}+? WHERE id=?`).run(amount,amount,city.id);
    }else{
      if((c[walletCol]||0)<amount)throw new HttpError(400,'رصيدك لا يكفي للإيداع','insufficient_funds');
      db.prepare(`UPDATE cities SET ${walletCol}=${walletCol}-?,${bankCol}=${bankCol}+? WHERE id=?`).run(amount,amount,city.id);
    }
  });
  const fresh=db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
  sendJson(res,200,{ok:true,finance:financeView(fresh),treasury:fresh.treasury});
});
route('POST','/api/market/stock', async (req,res)=>{
  const user=requireUser(req);const body=await readBody(req);const city=getCityByUser(user.id);accrue(city);
  const symbol=body.symbol;
  if(!STOCKS[symbol])throw new HttpError(400,'سهم غير معروف','stock_unknown');
  const shares=Math.max(1,Math.min(100000,Math.floor(Number(body.shares||0))));
  const price=stockPrices().find(x=>x.symbol===symbol).price;
  const total=Math.round(price*shares);
  tx(()=>{
    const c=db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
    const h=db.prepare('SELECT * FROM stock_holdings WHERE city_id=? AND symbol=?').get(city.id,symbol);
    if(body.action==='sell'){
      if(!h||h.shares<shares)throw new HttpError(400,'لا تملك أسهمًا كافية','stock_insufficient');
      db.prepare(`UPDATE stock_holdings SET shares=shares-? WHERE city_id=? AND symbol=?`).run(shares,city.id,symbol);
      db.prepare('UPDATE cities SET treasury=treasury+? WHERE id=?').run(total,city.id);
    }else{
      if(c.treasury<total)throw new HttpError(400,'رصيدك الافتراضي لا يكفي','insufficient_funds');
      const newShares=(h?.shares||0)+shares;
      const avg=((h?.shares||0)*(h?.avg_cost||0)+total)/newShares;
      db.prepare(`INSERT INTO stock_holdings(city_id,symbol,shares,avg_cost) VALUES(?,?,?,?)
        ON CONFLICT(city_id,symbol) DO UPDATE SET shares=excluded.shares,avg_cost=excluded.avg_cost`)
        .run(city.id,symbol,newShares,avg);
      db.prepare('UPDATE cities SET treasury=treasury-? WHERE id=?').run(total,city.id);
    }
  });
  const fresh=db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
  sendJson(res,200,{ok:true,symbol,shares,price,total,finance:financeView(fresh),treasury:fresh.treasury});
});
/* ---- تحالفات ومهام يومية وجوائز وكنوز ---- */
function dayKey(at=now()){return new Date(at).toISOString().slice(0,10)}
function bumpDaily(userId,metric,amount=1){
  try{db.prepare(`INSERT INTO daily_progress(day,user_id,metric,amount) VALUES(?,?,?,?)
    ON CONFLICT(day,user_id,metric) DO UPDATE SET amount=amount+excluded.amount`)
    .run(dayKey(),userId,metric,amount);}catch(e){}
}
const QUEST_POOL=[
 {id:'build2',metric:'build',target:2,reward:600,ar:'طوّر أو ابنِ منشأتين',en:'Build or upgrade 2 facilities'},
 {id:'produce5',metric:'produce',target:5,reward:700,ar:'اشترِ أو أنتج 5 وحدات',en:'Buy or produce 5 units'},
 {id:'recon2',metric:'recon',target:2,reward:500,ar:'استطلع مدينتين',en:'Recon 2 cities'},
 /* 3.6.52 بطلب وليد: لا مكافآت عند عملية الهجوم */
 {id:'trade2',metric:'trade',target:2,reward:600,ar:'تاجر مرتين (ذهب/فضة/أسهم/موارد)',en:'Trade twice (gold/silver/stocks/resources)'},
 {id:'build4',metric:'build',target:4,reward:1100,ar:'طوّر أو ابنِ 4 منشآت',en:'Build or upgrade 4 facilities'},
 {id:'produce10',metric:'produce',target:10,reward:1200,ar:'اشترِ أو أنتج 10 وحدات',en:'Buy or produce 10 units'},
 {id:'recon4',metric:'recon',target:4,reward:900,ar:'استطلع 4 مدن',en:'Recon 4 cities'},
];
function dailyQuests(day=dayKey()){
  const n=Math.floor(Date.parse(day)/86400000);
  const picks=[0,1,2].map(i=>QUEST_POOL[(n+i*3)%QUEST_POOL.length]);
  const alliance={id:'alliance_daily',metric:'alliance',target:12,reward:1500,
    ar:'مهمة التحالف: اجمعوا 12 نشاطًا معًا اليوم',en:'Alliance quest: reach 12 activities together today'};
  return {individual:picks,alliance};
}
function progressOf(userId,day=dayKey()){
  const rows=db.prepare('SELECT metric,amount FROM daily_progress WHERE day=? AND user_id=?')
    .all(day,userId);
  const out={};for(const r of rows)out[r.metric]=r.amount;
  out.alliance=Object.values(out).reduce((a,b)=>a+b,0);
  return out;
}
function allianceOf(userId){
  return db.prepare(`SELECT a.*,m.role FROM alliance_members m
    JOIN alliances a ON a.id=m.alliance_id WHERE m.user_id=?`).get(userId);
}
function distributeDailyAwards(day){
  if(db.prepare('SELECT day FROM daily_awards WHERE day=?').get(day))return null;
  const scores=db.prepare(`SELECT p.user_id,SUM(p.amount) score FROM daily_progress p
    JOIN users u ON u.id=p.user_id WHERE p.day=? AND u.is_npc=0
    GROUP BY p.user_id ORDER BY score DESC LIMIT 10`).all(day);
  const rewards=[5000,4000,3000,2000,1500,1200,1000,800,600,500];
  const winners=[];
  tx(()=>{
    scores.forEach((row,i)=>{
      const city=getCityByUser(row.user_id);if(!city)return;
      db.prepare('UPDATE cities SET treasury=treasury+? WHERE id=?').run(rewards[i],city.id);
      if(i<3)grantPack(city.id,'speedup_card',1);
      winners.push({userId:row.user_id,city:city.name,rank:i+1,score:row.score,reward:rewards[i]});
    });
    /* 3.6.66 بطلب وليد: ترتيب العشرة الأوائل يأخذون جوائز في الفردي ومهام التحالف اليومية */
    const alliancePools=[10000,8000,6000,4000,3000,2500,2000,1500,1000,800];
    const topAlliances=db.prepare(`SELECT m.alliance_id,a.name,a.emblem,SUM(p.amount) score
      FROM alliance_members m JOIN alliances a ON a.id=m.alliance_id
      JOIN daily_progress p ON p.user_id=m.user_id AND p.day=?
      GROUP BY m.alliance_id ORDER BY score DESC LIMIT 10`).all(day);
    const allianceRewards=[];
    topAlliances.forEach((al,i)=>{
      if(!(al.score>0))return;
      const members=db.prepare(`SELECT m.user_id,COALESCE(SUM(p.amount),0) score
        FROM alliance_members m LEFT JOIN daily_progress p
          ON p.user_id=m.user_id AND p.day=?
        WHERE m.alliance_id=? GROUP BY m.user_id`).all(day,al.alliance_id);
      const pool=alliancePools[i];
      for(const m of members){
        const share=Math.round(pool*(m.score/al.score));
        const city=getCityByUser(m.user_id);
        if(city&&share>0)db.prepare('UPDATE cities SET treasury=treasury+? WHERE id=?')
          .run(share,city.id);
      }
      allianceRewards.push({allianceId:al.alliance_id,name:al.name,emblem:al.emblem,rank:i+1,score:al.score,pool,members:members.length});
    });
    const allianceReward=allianceRewards[0]||null;
    db.prepare('INSERT INTO daily_awards(day,distributed_at,detail) VALUES(?,?,?)')
      .run(day,now(),JSON.stringify({winners,allianceReward,allianceRewards}));
  });
  for(const w of winners)notify(w.userId,
    `🏆 جائزة المركز ${w.rank} اليومي: +${w.reward} ريال افتراضي`,
    `🏆 Daily rank ${w.rank} prize: +${w.reward} virtual SAR`);
  return {day,winners};
}
route('GET','/api/alliances', async (req,res)=>{
  const user=requireUser(req);
  const mine=allianceOf(user.id);
  /* 3.6.66 بطلب وليد: قائمة التحالف منقسمة: تحالفي / جميع التحالفات مع طلب انضمام */
  const list=db.prepare(`SELECT a.id,a.name,a.emblem,a.leader_user_id,lu.username leader_name,
    COUNT(m.user_id) members,
    (SELECT status FROM alliance_join_requests jr WHERE jr.alliance_id=a.id AND jr.user_id=?) my_request
    FROM alliances a
    LEFT JOIN alliance_members m ON m.alliance_id=a.id
    LEFT JOIN users lu ON lu.id=a.leader_user_id
    GROUP BY a.id ORDER BY members DESC LIMIT 100`).all(user.id);
  let members=[],messages=[];
  if(mine){
    members=db.prepare(`SELECT u.id,u.username,m.role,c.name city,c.id city_id
      FROM alliance_members m JOIN users u ON u.id=m.user_id
      LEFT JOIN cities c ON c.user_id=u.id WHERE m.alliance_id=?`).all(mine.id);
    messages=db.prepare(`SELECT msg.body,msg.created_at,u.username
      FROM alliance_messages msg JOIN users u ON u.id=msg.user_id
      WHERE msg.alliance_id=? ORDER BY msg.id DESC LIMIT 30`).all(mine.id).reverse();
  }
  const joinRequests=(mine&&(mine.role==='leader'||mine.role==='deputy'))
    ? db.prepare(`SELECT jr.id,jr.user_id,jr.created_at,u.username,c.name city
        FROM alliance_join_requests jr JOIN users u ON u.id=jr.user_id
        LEFT JOIN cities c ON c.user_id=u.id
        WHERE jr.alliance_id=? AND jr.status='pending' ORDER BY jr.id`).all(mine.id) : [];
  sendJson(res,200,{mine:mine||null,list,members,messages,joinRequests});
});
route('POST','/api/alliances', async (req,res)=>{
  const user=requireUser(req);const body=await readBody(req);
  if(allianceOf(user.id))throw new HttpError(400,'أنت في تحالف بالفعل، غادره أولًا','alliance_already');
  const name=cleanText(body.name||'',40);
  if(name.length<3)throw new HttpError(400,'اسم تحالف واضح من 3 أحرف','alliance_name_invalid');
  let id;
  tx(()=>{
    id=db.prepare('INSERT INTO alliances(name,emblem,leader_user_id,created_at) VALUES(?,?,?,?)')
      .run(name,cleanText(body.emblem||'🛡️',8)||'🛡️',user.id,now()).lastInsertRowid;
    db.prepare(`INSERT INTO alliance_members(alliance_id,user_id,role,joined_at)
      VALUES(?,?,'leader',?)`).run(id,user.id,now());
  });
  sendJson(res,201,{ok:true,alliance:allianceOf(user.id)});
});
/* 3.6.66 بتأكيد وليد: لا دخول للتحالف إلا بقبول قائده — أي طلب انضمام
   (حتى عبر المسار القديم) ينشئ طلبًا معلقًا يصل القائد ولا يدخل العضوية */
route('POST','/api/alliances/:id/join', async (req,res,params)=>{
  const user=requireUser(req);
  const a=db.prepare('SELECT * FROM alliances WHERE id=?').get(Number(params.id));
  if(!a)throw new HttpError(404,'تحالف غير موجود','alliance_not_found');
  if(allianceOf(user.id)?.id===a.id)throw new HttpError(400,'أنت عضو في هذا التحالف','alliance_already');
  db.prepare(`INSERT INTO alliance_join_requests(alliance_id,user_id,status,created_at) VALUES(?,?,'pending',?)
    ON CONFLICT(alliance_id,user_id) DO UPDATE SET status='pending',created_at=excluded.created_at`).run(a.id,user.id,now());
  const managers=db.prepare("SELECT user_id FROM alliance_members WHERE alliance_id=? AND role IN ('leader','deputy')").all(a.id);
  for(const m of managers)notify(m.user_id,`🛡️ طلب انضمام جديد إلى تحالف «${a.name}» من ${user.username} — افتح قائمة التحالف لقبوله أو رفضه.`,
    `🛡️ New join request to alliance "${a.name}" from ${user.username} — open the alliance tab to accept or reject.`,{kind:'alliance'});
  sendJson(res,201,{ok:true,status:'pending'});
});
route('POST','/api/alliances/:id/join-request', async (req,res,params)=>{
  const user=requireUser(req);
  const a=db.prepare('SELECT * FROM alliances WHERE id=?').get(Number(params.id));
  if(!a)throw new HttpError(404,'تحالف غير موجود','alliance_not_found');
  if(allianceOf(user.id)?.id===a.id)throw new HttpError(400,'أنت عضو في هذا التحالف','alliance_already');
  db.prepare(`INSERT INTO alliance_join_requests(alliance_id,user_id,status,created_at) VALUES(?,?,'pending',?)
    ON CONFLICT(alliance_id,user_id) DO UPDATE SET status='pending',created_at=excluded.created_at`).run(a.id,user.id,now());
  const managers=db.prepare("SELECT user_id FROM alliance_members WHERE alliance_id=? AND role IN ('leader','deputy')").all(a.id);
  for(const m of managers)notify(m.user_id,`🛡️ طلب انضمام جديد إلى تحالف «${a.name}» من ${user.username} — افتح قائمة التحالف لقبوله أو رفضه.`,
    `🛡️ New join request to alliance "${a.name}" from ${user.username} — open the alliance tab to accept or reject.`,{kind:'alliance'});
  sendJson(res,201,{ok:true,status:'pending'});
});
route('POST','/api/alliances/requests/:id/accept', async (req,res,params)=>{
  const user=requireUser(req); const mine=allianceOf(user.id);
  if(!mine||!['leader','deputy'].includes(mine.role))throw new HttpError(403,'القائد أو نائبه فقط يقبل طلبات الانضمام','alliance_forbidden');
  const jr=db.prepare("SELECT * FROM alliance_join_requests WHERE id=? AND alliance_id=? AND status='pending'").get(Number(params.id),mine.id);
  if(!jr)throw new HttpError(404,'طلب انضمام غير موجود','alliance_request_not_found');
  if(allianceOf(jr.user_id))throw new HttpError(400,'طالب الانضمام في تحالف آخر، عليه مغادرته أولًا','alliance_already');
  tx(()=>{
    db.prepare("INSERT INTO alliance_members(alliance_id,user_id,role,joined_at) VALUES(?,?,'member',?)").run(mine.id,jr.user_id,now());
    db.prepare("UPDATE alliance_join_requests SET status='accepted' WHERE id=?").run(jr.id);
    db.prepare("DELETE FROM alliance_join_requests WHERE user_id=? AND status='pending'").run(jr.user_id);
  });
  notify(jr.user_id,`🎉 قُبل طلبك وانضممت إلى تحالف «${mine.name}».`,`🎉 Your request was accepted — you joined alliance "${mine.name}".`,{kind:'alliance'});
  sendJson(res,200,{ok:true});
});
route('POST','/api/alliances/requests/:id/reject', async (req,res,params)=>{
  const user=requireUser(req); const mine=allianceOf(user.id);
  if(!mine||!['leader','deputy'].includes(mine.role))throw new HttpError(403,'القائد أو نائبه فقط يرفض طلبات الانضمام','alliance_forbidden');
  const jr=db.prepare("SELECT * FROM alliance_join_requests WHERE id=? AND alliance_id=? AND status='pending'").get(Number(params.id),mine.id);
  if(!jr)throw new HttpError(404,'طلب انضمام غير موجود','alliance_request_not_found');
  db.prepare("UPDATE alliance_join_requests SET status='rejected' WHERE id=?").run(jr.id);
  notify(jr.user_id,`🛡️ لم يُقبل طلب انضمامك إلى تحالف «${mine.name}» هذه المرة.`,`🛡️ Your join request to alliance "${mine.name}" was not accepted this time.`,{kind:'alliance'});
  sendJson(res,200,{ok:true});
});
route('POST','/api/alliances/leave', async (req,res)=>{
  const user=requireUser(req);const mine=allianceOf(user.id);
  if(!mine)throw new HttpError(400,'لست في تحالف','alliance_none');
  db.prepare('DELETE FROM alliance_members WHERE user_id=?').run(user.id);
  const left=db.prepare('SELECT user_id FROM alliance_members WHERE alliance_id=? ORDER BY joined_at')
    .all(mine.id);
  if(!left.length)db.prepare('DELETE FROM alliances WHERE id=?').run(mine.id);
  else if(mine.role==='leader'){
    db.prepare(`UPDATE alliance_members SET role='leader' WHERE alliance_id=? AND user_id=?`)
      .run(mine.id,left[0].user_id);
    db.prepare('UPDATE alliances SET leader_user_id=? WHERE id=?').run(left[0].user_id,mine.id);
  }
  sendJson(res,200,{ok:true});
});
route('POST','/api/alliances/message', async (req,res)=>{
  const user=requireUser(req);const body=await readBody(req);const mine=allianceOf(user.id);
  if(!mine)throw new HttpError(400,'لست في تحالف','alliance_none');
  const text=cleanText(body.body||'',500);
  if(!text)throw new HttpError(400,'اكتب رسالة','message_empty');
  db.prepare('INSERT INTO alliance_messages(alliance_id,user_id,body,created_at) VALUES(?,?,?,?)')
    .run(mine.id,user.id,text,now());
  sendJson(res,201,{ok:true});
});
route('POST','/api/alliances/support', async (req,res)=>{
  const user=requireUser(req);const body=await readBody(req);const mine=allianceOf(user.id);
  if(!mine)throw new HttpError(400,'لست في تحالف','alliance_none');
  const target=db.prepare(`SELECT c.* FROM cities c JOIN alliance_members m ON m.user_id=c.user_id
    WHERE c.id=? AND m.alliance_id=?`).get(Number(body.cityId),mine.id);
  const amount=Math.max(1,Math.min(100000,Math.floor(Number(body.amount||0))));
  const myCity=getCityByUser(user.id);
  if(!target||target.id===myCity.id)throw new HttpError(400,'اختر عضو تحالف آخر','alliance_support_invalid');
  tx(()=>{
    const c=db.prepare('SELECT treasury FROM cities WHERE id=?').get(myCity.id);
    if(c.treasury<amount)throw new HttpError(400,'رصيدك لا يكفي','insufficient_funds');
    db.prepare('UPDATE cities SET treasury=treasury-? WHERE id=?').run(amount,myCity.id);
    db.prepare('UPDATE cities SET treasury=treasury+? WHERE id=?').run(amount,target.id);
  });
  notify(target.user_id,`🤝 دعم من تحالفك: +${amount} ريال افتراضي`,
    `🤝 Alliance support: +${amount} virtual SAR`);
  sendJson(res,200,{ok:true,amount});
});
/* ---- مجلس التحالف: اجتماعات وجدول أعمال وتصويت ومحضر قرارات ---- */
const COUNCIL_KINDS={war:['⚔️ حرب','⚔️ War'],peace:['🕊️ سلام','🕊️ Peace'],
  rally:['🚩 حشد','🚩 Rally'],rewards:['🎁 توزيع مكافآت','🎁 Rewards'],
  other:['📌 موضوع عام','📌 General']};
function councilNotify(allianceId,ar,en,exceptUserId){
  const members=db.prepare('SELECT user_id FROM alliance_members WHERE alliance_id=?')
    .all(allianceId);
  for(const m of members)if(m.user_id!==exceptUserId)notify(m.user_id,ar,en);
}
function councilView(user){
  const mine=allianceOf(user.id);
  if(!mine)return {mine:null,meetings:[]};
  const meetings=db.prepare(`SELECT mt.*,u.username creator FROM council_meetings mt
    JOIN users u ON u.id=mt.created_by WHERE mt.alliance_id=?
    ORDER BY mt.id DESC LIMIT 12`).all(mine.id);
  for(const mt of meetings){
    mt.proposals=db.prepare(`SELECT p.*,u.username creator FROM council_proposals p
      JOIN users u ON u.id=p.created_by WHERE p.meeting_id=? ORDER BY p.id`).all(mt.id);
    for(const p of mt.proposals){
      const votes=db.prepare(`SELECT choice,COUNT(*) c FROM council_votes
        WHERE proposal_id=? GROUP BY choice`).all(p.id);
      p.votes={yes:0,no:0,abstain:0};
      for(const v of votes)p.votes[v.choice]=v.c;
      p.myVote=db.prepare('SELECT choice FROM council_votes WHERE proposal_id=? AND user_id=?')
        .get(p.id,user.id)?.choice||null;
      p.kindAr=COUNCIL_KINDS[p.kind]?.[0]||p.kind;
      p.kindEn=COUNCIL_KINDS[p.kind]?.[1]||p.kind;
    }
  }
  return {mine:{id:mine.id,name:mine.name,emblem:mine.emblem,role:mine.role},
    canManage:['leader','deputy'].includes(mine.role),meetings};
}
route('GET','/api/alliances/council', async (req,res)=>{
  const user=requireUser(req);
  sendJson(res,200,councilView(user));
});
route('POST','/api/alliances/council/meetings', async (req,res)=>{
  const user=requireUser(req);const body=await readBody(req);const mine=allianceOf(user.id);
  if(!mine)throw new HttpError(400,'لست في تحالف','alliance_none');
  if(!['leader','deputy'].includes(mine.role))
    throw new HttpError(403,'قائد التحالف أو نائبه يدعو لاجتماع المجلس','council_leader_only');
  const title=cleanText(body.title||'',80);
  if(title.length<3)throw new HttpError(400,'اكتب عنوان اجتماع واضحًا','council_title_invalid');
  const agenda=cleanText(body.agenda||'',600);
  const id=db.prepare(`INSERT INTO council_meetings(alliance_id,title,agenda,created_by,created_at)
    VALUES(?,?,?,?,?)`).run(mine.id,title,agenda,user.id,now()).lastInsertRowid;
  councilNotify(mine.id,`🏛️ مجلس التحالف: اجتماع جديد «${title}» — شارك وصوّت`,
    `🏛️ Alliance Council: new meeting "${title}" — join and vote`,user.id);
  sendJson(res,201,{ok:true,meetingId:Number(id),council:councilView(user)});
});
route('POST','/api/alliances/council/meetings/:id/proposals', async (req,res,params)=>{
  const user=requireUser(req);const body=await readBody(req);const mine=allianceOf(user.id);
  if(!mine)throw new HttpError(400,'لست في تحالف','alliance_none');
  const mt=db.prepare(`SELECT * FROM council_meetings WHERE id=? AND alliance_id=? AND status='open'`)
    .get(Number(params.id),mine.id);
  if(!mt)throw new HttpError(404,'اجتماع مجلس مفتوح غير موجود','council_meeting_not_found');
  const kind=COUNCIL_KINDS[body.kind]?body.kind:'other';
  const title=cleanText(body.title||'',100);
  if(title.length<3)throw new HttpError(400,'اكتب موضوعًا واضحًا للتصويت','council_topic_invalid');
  const id=db.prepare(`INSERT INTO council_proposals(meeting_id,alliance_id,kind,title,body,created_by,created_at)
    VALUES(?,?,?,?,?,?,?)`).run(mt.id,mine.id,kind,title,cleanText(body.body||'',500),user.id,now()).lastInsertRowid;
  councilNotify(mine.id,`🗳️ مجلس التحالف: موضوع تصويت جديد «${title}»`,
    `🗳️ Alliance Council: new vote "${title}"`,user.id);
  sendJson(res,201,{ok:true,proposalId:Number(id),council:councilView(user)});
});
route('POST','/api/alliances/council/proposals/:id/vote', async (req,res,params)=>{
  const user=requireUser(req);const body=await readBody(req);const mine=allianceOf(user.id);
  if(!mine)throw new HttpError(400,'لست في تحالف','alliance_none');
  const choice=['yes','no','abstain'].includes(body.choice)?body.choice:null;
  if(!choice)throw new HttpError(400,'اختر نعم أو لا أو امتناع','council_vote_invalid');
  const p=db.prepare(`SELECT * FROM council_proposals WHERE id=? AND alliance_id=? AND status='open'`)
    .get(Number(params.id),mine.id);
  if(!p)throw new HttpError(404,'تصويت مفتوح غير موجود','council_proposal_not_found');
  db.prepare(`INSERT INTO council_votes(proposal_id,user_id,choice,voted_at) VALUES(?,?,?,?)
    ON CONFLICT(proposal_id,user_id) DO UPDATE SET choice=excluded.choice,voted_at=excluded.voted_at`)
    .run(p.id,user.id,choice,now());
  sendJson(res,200,{ok:true,council:councilView(user)});
});
route('POST','/api/alliances/council/proposals/:id/close', async (req,res,params)=>{
  const user=requireUser(req);const mine=allianceOf(user.id);
  if(!mine)throw new HttpError(400,'لست في تحالف','alliance_none');
  if(!['leader','deputy'].includes(mine.role))
    throw new HttpError(403,'قائد التحالف أو نائبه يغلق التصويت ويعتمد القرار','council_leader_only');
  const p=db.prepare(`SELECT * FROM council_proposals WHERE id=? AND alliance_id=? AND status='open'`)
    .get(Number(params.id),mine.id);
  if(!p)throw new HttpError(404,'تصويت مفتوح غير موجود','council_proposal_not_found');
  const counts={yes:0,no:0,abstain:0};
  for(const v of db.prepare(`SELECT choice,COUNT(*) c FROM council_votes WHERE proposal_id=? GROUP BY choice`).all(p.id))
    counts[v.choice]=v.c;
  const status=counts.yes>counts.no?'passed':'rejected';
  db.prepare('UPDATE council_proposals SET status=?,decided_at=? WHERE id=?')
    .run(status,now(),p.id);
  councilNotify(mine.id,
    `🏛️ قرار مجلس التحالف: «${p.title}» ${status==='passed'?'اعتُمد ✅':'رُفض ❌'} (نعم ${counts.yes} / لا ${counts.no} / امتناع ${counts.abstain})`,
    `🏛️ Council decision: "${p.title}" ${status==='passed'?'passed ✅':'rejected ❌'} (yes ${counts.yes} / no ${counts.no} / abstain ${counts.abstain})`,null);
  sendJson(res,200,{ok:true,status,counts,council:councilView(user)});
});
route('POST','/api/alliances/council/meetings/:id/close', async (req,res,params)=>{
  const user=requireUser(req);const body=await readBody(req);const mine=allianceOf(user.id);
  if(!mine)throw new HttpError(400,'لست في تحالف','alliance_none');
  if(!['leader','deputy'].includes(mine.role))
    throw new HttpError(403,'قائد التحالف أو نائبه يغلق الاجتماع ويكتب المحضر','council_leader_only');
  const mt=db.prepare(`SELECT * FROM council_meetings WHERE id=? AND alliance_id=? AND status='open'`)
    .get(Number(params.id),mine.id);
  if(!mt)throw new HttpError(404,'اجتماع مجلس مفتوح غير موجود','council_meeting_not_found');
  const decided=db.prepare(`SELECT title,status FROM council_proposals
    WHERE meeting_id=? AND status IN ('passed','rejected') ORDER BY id`).all(mt.id);
  const auto=decided.map(d=>`${d.status==='passed'?'✅':'❌'} ${d.title}`).join(' • ');
  const minutes=cleanText(body.minutes||'',800)||auto;
  db.prepare(`UPDATE council_meetings SET status='closed',minutes=?,closed_at=? WHERE id=?`)
    .run(minutes,now(),mt.id);
  councilNotify(mine.id,`📜 محضر مجلس التحالف «${mt.title}»: ${minutes||'أُغلق الاجتماع'}`,
    `📜 Alliance Council minutes "${mt.title}": ${minutes||'Meeting closed'}`,null);
  sendJson(res,200,{ok:true,minutes,council:councilView(user)});
});

route('GET','/api/quests', async (req,res)=>{
  const user=requireUser(req);
  const yesterday=dayKey(now()-86400000);
  distributeDailyAwards(yesterday);
  const day=dayKey(),quests=dailyQuests(day),progress=progressOf(user.id,day);
  const mine=allianceOf(user.id);
  let allianceProgress=0;
  if(mine){
    const row=db.prepare(`SELECT COALESCE(SUM(p.amount),0) s FROM alliance_members m
      JOIN daily_progress p ON p.user_id=m.user_id AND p.day=?
      WHERE m.alliance_id=?`).get(day,mine.id);
    allianceProgress=row.s;
  }
  const claimed=db.prepare('SELECT quest_id FROM daily_claims WHERE day=? AND user_id=?')
    .all(day,user.id).map(r=>r.quest_id);
  const awards=db.prepare('SELECT day,detail FROM daily_awards ORDER BY day DESC LIMIT 1').get();
  /* 3.6.66 بطلب وليد: المنافسة على المهام اليومية وترتيب العشرة الأوائل فردي وتحالف */
  const individualRewards=[5000,4000,3000,2000,1500,1200,1000,800,600,500];
  const allianceRewards=[10000,8000,6000,4000,3000,2500,2000,1500,1000,800];
  const individualTop=db.prepare(`SELECT p.user_id,u.username,c.name city,SUM(p.amount) score
    FROM daily_progress p JOIN users u ON u.id=p.user_id LEFT JOIN cities c ON c.user_id=u.id
    WHERE p.day=? AND u.is_npc=0 GROUP BY p.user_id ORDER BY score DESC LIMIT 10`).all(day)
    .map((r,i)=>({rank:i+1,userId:r.user_id,username:r.username,city:r.city,score:r.score,reward:individualRewards[i],me:r.user_id===user.id}));
  const allianceTop=db.prepare(`SELECT m.alliance_id,a.name,a.emblem,COUNT(DISTINCT m.user_id) members,
      COALESCE(SUM(p.amount),0) score
    FROM alliances a JOIN alliance_members m ON m.alliance_id=a.id
    LEFT JOIN daily_progress p ON p.user_id=m.user_id AND p.day=?
    GROUP BY a.id ORDER BY score DESC,members DESC LIMIT 10`).all(day)
    .map((r,i)=>({rank:i+1,allianceId:r.alliance_id,name:r.name,emblem:r.emblem,members:r.members,score:r.score,reward:allianceRewards[i],mine:!!mine&&mine.id===r.alliance_id}));
  sendJson(res,200,{day,quests,progress,allianceProgress,claimed,
    competition:{individualTop,allianceTop,individualRewards,allianceRewards,
      myScore:progress.alliance||0},
    lastAwards:awards?{day:awards.day,...JSON.parse(awards.detail)}:null});
});
route('POST','/api/quests/claim', async (req,res)=>{
  const user=requireUser(req);const body=await readBody(req);
  const day=dayKey(),quests=dailyQuests(day);
  const quest=[...quests.individual,quests.alliance].find(q=>q.id===body.questId);
  if(!quest)throw new HttpError(400,'مهمة غير موجودة اليوم','quest_unknown');
  let progress;
  if(quest.id==='alliance_daily'){
    const mine=allianceOf(user.id);
    if(!mine)throw new HttpError(400,'انضم لتحالف أولًا','alliance_none');
    progress=db.prepare(`SELECT COALESCE(SUM(p.amount),0) s FROM alliance_members m
      JOIN daily_progress p ON p.user_id=m.user_id AND p.day=?
      WHERE m.alliance_id=?`).get(day,mine.id).s;
  }else progress=progressOf(user.id,day)[quest.metric]||0;
  if(progress<quest.target)throw new HttpError(400,'المهمة لم تكتمل بعد','quest_incomplete',
    {progress,target:quest.target});
  const city=getCityByUser(user.id);
  tx(()=>{
    const inserted=db.prepare(`INSERT OR IGNORE INTO daily_claims(day,user_id,quest_id,claimed_at)
      VALUES(?,?,?,?)`).run(day,user.id,quest.id,now());
    if(!inserted.changes)throw new HttpError(400,'استلمت مكافأة هذه المهمة','quest_claimed');
    db.prepare('UPDATE cities SET treasury=treasury+? WHERE id=?').run(quest.reward,city.id);
  });
  sendJson(res,200,{ok:true,reward:quest.reward});
});
function pendingRewards(user,city){
  const day=dayKey(),quests=dailyQuests(day),progress=progressOf(user.id,day);
  const claimed=new Set(db.prepare('SELECT quest_id FROM daily_claims WHERE day=? AND user_id=?')
    .all(day,user.id).map(r=>r.quest_id));
  const out=[];
  for(const q of quests.individual){
    if(!claimed.has(q.id)&&(progress[q.metric]||0)>=q.target)
      out.push({kind:'quest',id:q.id,ar:q.ar,en:q.en,reward:q.reward});
  }
  const mine=allianceOf(user.id);
  if(mine&&!claimed.has('alliance_daily')){
    const s=db.prepare(`SELECT COALESCE(SUM(p.amount),0) s FROM alliance_members m
      JOIN daily_progress p ON p.user_id=m.user_id AND p.day=? WHERE m.alliance_id=?`)
      .get(day,mine.id).s;
    if(s>=quests.alliance.target)
      out.push({kind:'quest',id:'alliance_daily',ar:quests.alliance.ar,en:quests.alliance.en,reward:quests.alliance.reward});
  }
  if(city)for(const st of starterView(user,city).steps)
    if(st.claimable)out.push({kind:'starter',id:st.id,reward:st.reward,
      ar:{build:'مكافأة بداية: تطوير مبنى',collect:'مكافأة بداية: جمع الدخل',train:'مكافأة بداية: تدريب مشاة',recon:'مكافأة بداية: استطلاع'}[st.id]||'مكافأة بداية',
      en:{build:'Starter: upgrade a building',collect:'Starter: collect income',train:'Starter: train infantry',recon:'Starter: recon'}[st.id]||'Starter reward'});
  return out;
}
route('GET','/api/rewards', async (req,res)=>{
  const user=requireUser(req);const city=getCityByUser(user.id);
  const rewards=city?pendingRewards(user,city):[];
  sendJson(res,200,{rewards,count:rewards.length,
    total:rewards.reduce((a,r)=>a+r.reward,0)});
});
route('POST','/api/rewards/claim-all', async (req,res)=>{
  const user=requireUser(req);const city=getCityByUser(user.id);
  if(!city)throw new HttpError(400,'أنشئ مدينتك أولًا','create_city_first');
  const rewards=pendingRewards(user,city);
  let total=0;
  tx(()=>{
    const day=dayKey();
    for(const r of rewards){
      if(r.kind==='quest'){
        const ins=db.prepare(`INSERT OR IGNORE INTO daily_claims(day,user_id,quest_id,claimed_at)
          VALUES(?,?,?,?)`).run(day,user.id,r.id,now());
        if(ins.changes)total+=r.reward;
      }else{
        const row=db.prepare('SELECT value FROM settings WHERE key=?').get('starter:'+user.id);
        const claimed=row?JSON.parse(row.value):[];
        if(!claimed.includes(r.id)){claimed.push(r.id);total+=r.reward;
          db.prepare(`INSERT INTO settings(key,value) VALUES(?,?)
            ON CONFLICT(key) DO UPDATE SET value=excluded.value`)
            .run('starter:'+user.id,JSON.stringify(claimed));}
      }
    }
    if(total)db.prepare('UPDATE cities SET treasury=treasury+? WHERE id=?').run(total,city.id);
  });
  sendJson(res,200,{ok:true,claimed:rewards.length,total});
});
route('POST','/api/owner/distribute-awards', async (req,res)=>{
  requireOwner(req);const body=await readBody(req);
  const day=/^\d{4}-\d{2}-\d{2}$/.test(body.day||'')?body.day:dayKey();
  const result=distributeDailyAwards(day);
  sendJson(res,200,{ok:true,already:!result,...(result||{day,winners:[]})});
});
route('GET','/api/treasures', async (req,res)=>{
  requireUser(req);
  let active=db.prepare('SELECT * FROM treasures WHERE claimed_by IS NULL AND expires_at>?')
    .all(now());
  if(!active.length){
    const n=Math.floor(now()/86400000);
    const lat=((n*37)%140)-60,lon=((n*53)%320)-160;
    db.prepare(`INSERT INTO treasures(lat,lon,amount,created_at,expires_at) VALUES(?,?,?,?,?)`)
      .run(lat,lon,3000,now(),now()+86400000);
    active=db.prepare('SELECT * FROM treasures WHERE claimed_by IS NULL AND expires_at>?').all(now());
  }
  const events=[
    {ar:'🌪️ عاصفة رملية: الدفاعات أقوى اليوم',en:'🌪️ Sandstorm: defenses are stronger today'},
    {ar:'🛢️ اكتشاف نفط جديد: إنتاج النفط مزدهر',en:'🛢️ New oil discovery: oil production booms'},
    {ar:'🥇 عرق ذهب مكتشف: سوق الذهب نشط',en:'🥇 Gold vein found: gold market is active'},
    {ar:'☀️ يوم صافٍ: الطيران في أفضل حالاته',en:'☀️ Clear day: aviation at its best'}];
  const event=events[Math.floor(now()/86400000)%events.length];
  sendJson(res,200,{treasures:active,event});
});
route('POST','/api/treasures/:id/claim', async (req,res,params)=>{
  const user=requireUser(req);const city=getCityByUser(user.id);
  const t=db.prepare('SELECT * FROM treasures WHERE id=?').get(Number(params.id));
  if(!t||t.claimed_by||t.expires_at<now())
    throw new HttpError(400,'الكنز لم يعد متاحًا','treasure_gone');
  tx(()=>{
    const updated=db.prepare('UPDATE treasures SET claimed_by=? WHERE id=? AND claimed_by IS NULL')
      .run(user.id,t.id);
    if(!updated.changes)throw new HttpError(400,'سبقك لاعب إلى الكنز','treasure_gone');
    db.prepare('UPDATE cities SET treasury=treasury+? WHERE id=?').run(t.amount,city.id);
  });
  sendJson(res,200,{ok:true,amount:t.amount});
});

/* ---- دولة بعدة مدن: العاصمة الحالية + مدن إضافية متخصصة ---- */
const CITY_SPECIALTIES={
  oil:{ar:'مدينة نفطية',en:'Oil city',resource:'oil',perLevel:6,palace:5},
  military:{ar:'مدينة عسكرية',en:'Military city',resource:'iron',perLevel:5,palace:8},
  coastal:{ar:'مدينة ساحلية',en:'Coastal city',resource:'food',perLevel:7,palace:6},
  trade:{ar:'مدينة تجارية',en:'Trade city',resource:'plastic',perLevel:5,palace:4},
  gas:{ar:'مدينة غاز',en:'Gas city',resource:'gas',perLevel:6,palace:7},
};
function satelliteCities(userId){
  return db.prepare('SELECT * FROM satellite_cities WHERE user_id=? ORDER BY id').all(userId)
    .map(c=>({...c,specialtyAr:CITY_SPECIALTIES[c.specialty]?.ar,
      specialtyEn:CITY_SPECIALTIES[c.specialty]?.en,
      factories:db.prepare('SELECT type,count,level FROM satellite_factories WHERE satellite_id=?')
        .all(c.id),
      emptyPlots:Math.max(0,12-db.prepare(
        'SELECT COALESCE(SUM(count),0) s FROM satellite_factories WHERE satellite_id=?')
        .get(c.id).s)}));
}
function stateView(user,city){
  const sats=satelliteCities(user.id);
  const b=buildingsOf(city.id),army=armyOf(city.id);
  return {stateName:city.name,capital:{id:city.id,name:city.name,
      palaceLevel:b.palace.level,population:city.population},
    cities:[{id:city.id,name:city.name,kind:'capital',ar:'العاصمة',en:'Capital',
      palaceLevel:b.palace.level},...sats.map(c=>({id:'sat-'+c.id,name:c.name,
      kind:c.specialty,ar:c.specialtyAr,en:c.specialtyEn,level:c.level,
      lat:c.lat,lon:c.lon,factories:c.factories,emptyPlots:c.emptyPlots,
      maxFactoriesPerType:2}))],
    cityCount:1+sats.length,power:basePower(b,army).base,
    specialties:Object.entries(CITY_SPECIALTIES).map(([id,v])=>({id,...v})),
    maxCities:1+Math.floor(b.palace.level/5)};
}
route('GET','/api/state', async (req,res)=>{
  const user=requireUser(req);const city=getCityByUser(user.id);
  sendJson(res,200,{state:stateView(user,city)});
});
route('POST','/api/state/cities', async (req,res)=>{
  const user=requireUser(req);const body=await readBody(req);
  const city=getCityByUser(user.id);accrue(city);
  const b=buildingsOf(city.id);
  const specialty=CITY_SPECIALTIES[body.specialty]?body.specialty:'trade';
  const spec=CITY_SPECIALTIES[specialty];
  const sats=satelliteCities(user.id);
  const maxCities=1+Math.floor(b.palace.level/5);
  if(1+sats.length>=maxCities)throw new HttpError(400,
    `طوّر القصر لفتح مدينة جديدة في دولتك (الحد الآن ${maxCities})`,'state_city_limit',
    {maxCities,palaceLevel:b.palace.level});
  if(b.palace.level<spec.palace)throw new HttpError(400,
    `هذه المدينة تحتاج قصر مستوى ${spec.palace}`,'state_palace_required',
    {palaceLevel:spec.palace});
  const name=cleanText(body.name||'',40);
  if(name.length<2)throw new HttpError(400,'سمِّ مدينتك الجديدة','state_city_name_invalid');
  const cost=20000+sats.length*15000;
  const coords=coordsOf(ensurePosition(city));
  let id;
  tx(()=>{
    const c=db.prepare('SELECT treasury FROM cities WHERE id=?').get(city.id);
    if(c.treasury<cost)throw new HttpError(400,'رصيدك الافتراضي لا يكفي لتأسيس مدينة',
      'insufficient_funds',{cost});
    db.prepare('UPDATE cities SET treasury=treasury-? WHERE id=?').run(cost,city.id);
    id=db.prepare(`INSERT INTO satellite_cities(user_id,name,specialty,level,lat,lon,created_at)
      VALUES(?,?,?,1,?,?,?)`).run(user.id,name,specialty,
      Math.max(-70,Math.min(75,coords.lat+((sats.length+1)*3-4))),
      coords.lon+((sats.length+1)*4-5),now()).lastInsertRowid;
  });
  sendJson(res,201,{ok:true,cost,cityId:id,state:stateView(user,
    db.prepare('SELECT * FROM cities WHERE id=?').get(city.id))});
});
route('POST','/api/state/cities/:id/upgrade', async (req,res,params)=>{
  const user=requireUser(req);const city=getCityByUser(user.id);
  const sat=db.prepare('SELECT * FROM satellite_cities WHERE id=? AND user_id=?')
    .get(Number(params.id),user.id);
  if(!sat)throw new HttpError(404,'مدينة غير موجودة في دولتك','state_city_not_found');
  const b=buildingsOf(city.id);
  if(sat.level>=Math.min(30,b.palace.level))throw new HttpError(400,
    'مستوى المدينة محدود بمستوى قصر العاصمة','palace_cap',{palaceLevel:b.palace.level});
  const cost=5000*sat.level;
  tx(()=>{
    const c=db.prepare('SELECT treasury FROM cities WHERE id=?').get(city.id);
    if(c.treasury<cost)throw new HttpError(400,'رصيدك لا يكفي','insufficient_funds',{cost});
    db.prepare('UPDATE cities SET treasury=treasury-? WHERE id=?').run(cost,city.id);
    db.prepare('UPDATE satellite_cities SET level=level+1 WHERE id=?').run(sat.id);
  });
  sendJson(res,200,{ok:true,cost,state:stateView(user,
    db.prepare('SELECT * FROM cities WHERE id=?').get(city.id))});
});

const SAT_FACTORY_RESOURCE={iron_mine:'iron',oil:'oil',oil_refinery:'oil',
  gas_plant:'gas',plastic_factory:'plastic',food_factory:'food',farms:'food'};
route('POST','/api/state/cities/:id/factories', async (req,res,params)=>{
  const user=requireUser(req);const body=await readBody(req);
  const city=getCityByUser(user.id);
  const sat=db.prepare('SELECT * FROM satellite_cities WHERE id=? AND user_id=?')
    .get(Number(params.id),user.id);
  if(!sat)throw new HttpError(404,'مدينة غير موجودة في دولتك','state_city_not_found');
  const type=body.type;
  if(!BUILDINGS[type]||type==='palace')
    throw new HttpError(400,'نوع مصنع غير معروف','factory_unknown');
  const existing=db.prepare(`SELECT count FROM satellite_factories
    WHERE satellite_id=? AND type=?`).get(sat.id,type);
  if((existing?.count||0)>=2)throw new HttpError(400,
    'الحد الأقصى مصنعان من كل نوع داخل المدينة الواحدة','satellite_factory_limit',
    {maxPerType:2,type});
  const total=db.prepare(`SELECT COALESCE(SUM(count),0) s FROM satellite_factories
    WHERE satellite_id=?`).get(sat.id).s;
  if(total>=12)throw new HttpError(400,'لا أراضٍ فارغة في هذه المدينة','satellite_land_full');
  const cost=Math.round(BUILDINGS[type].cost*0.5);
  tx(()=>{
    const c=db.prepare('SELECT treasury FROM cities WHERE id=?').get(city.id);
    if(c.treasury<cost)throw new HttpError(400,'رصيدك الافتراضي لا يكفي',
      'insufficient_funds',{cost});
    db.prepare('UPDATE cities SET treasury=treasury-? WHERE id=?').run(cost,city.id);
    db.prepare(`INSERT INTO satellite_factories(satellite_id,type,count,level)
      VALUES(?,?,1,1) ON CONFLICT(satellite_id,type)
      DO UPDATE SET count=count+1`).run(sat.id,type);
  });
  sendJson(res,201,{ok:true,cost,maxPerType:2,state:stateView(user,
    db.prepare('SELECT * FROM cities WHERE id=?').get(city.id))});
});
/* صلاحيات قائد التحالف */
function requireAllianceLeader(user){
  const mine=allianceOf(user.id);
  if(!mine||mine.role!=='leader')throw new HttpError(403,
    'لقائد التحالف فقط','alliance_leader_only');
  return mine;
}
route('POST','/api/alliances/kick', async (req,res)=>{
  const user=requireUser(req);const body=await readBody(req);
  const mine=requireAllianceLeader(user);
  const targetId=Number(body.userId);
  if(targetId===user.id)throw new HttpError(400,'لا تطرد نفسك أيها القائد','alliance_kick_self');
  const changed=db.prepare('DELETE FROM alliance_members WHERE alliance_id=? AND user_id=?')
    .run(mine.id,targetId);
  if(!changed.changes)throw new HttpError(404,'عضو غير موجود','alliance_member_not_found');
  notify(targetId,'🛡️ أخرجك قائد التحالف من التحالف','🛡️ The alliance leader removed you');
  sendJson(res,200,{ok:true});
});
route('POST','/api/alliances/deputy', async (req,res)=>{
  const user=requireUser(req);const body=await readBody(req);
  const mine=requireAllianceLeader(user);
  const changed=db.prepare(`UPDATE alliance_members SET role='deputy'
    WHERE alliance_id=? AND user_id=? AND role='member'`).run(mine.id,Number(body.userId));
  if(!changed.changes)throw new HttpError(404,'عضو غير موجود','alliance_member_not_found');
  notify(Number(body.userId),'⭐ عيّنك قائد التحالف نائبًا له',
    '⭐ The alliance leader made you a deputy');
  sendJson(res,200,{ok:true});
});
route('POST','/api/alliances/declare', async (req,res)=>{
  const user=requireUser(req);const body=await readBody(req);
  const mine=requireAllianceLeader(user);
  const kind=body.kind==='peace'?'peace':'war';
  const text=cleanText(body.text||'',300);
  const members=db.prepare('SELECT user_id FROM alliance_members WHERE alliance_id=?')
    .all(mine.id);
  db.prepare('INSERT INTO alliance_messages(alliance_id,user_id,body,created_at) VALUES(?,?,?,?)')
    .run(mine.id,user.id,`${kind==='war'?'⚔️ إعلان حرب':'🕊️ إعلان سلام'}: ${text}`,now());
  for(const m of members)notify(m.user_id,
    `${kind==='war'?'⚔️ قائد تحالفك أعلن الحرب':'🕊️ قائد تحالفك أعلن السلام'}: ${text}`,
    `${kind==='war'?'⚔️ Your alliance leader declared war':'🕊️ Your alliance leader declared peace'}: ${text}`);
  sendJson(res,200,{ok:true,kind,members:members.length});
});

/* ---- مستشار الملك: دليل بداية وتحليل حالة داخل اللعبة ---- */
function guideView(user,city){
  const b=buildingsOf(city.id),army=armyOf(city.id);
  const totalArmy=Object.values(army).reduce((a,x)=>a+x,0);
  const recon=db.prepare('SELECT COUNT(*) c FROM intel_reports WHERE attacker_city=?')
    .get(city.id).c;
  const attacks=db.prepare('SELECT COUNT(*) c FROM attacks WHERE attacker_city=?')
    .get(city.id).c;
  const alliance=allianceOf(user.id);
  const claimed=db.prepare('SELECT COUNT(*) c FROM daily_claims WHERE user_id=?')
    .get(user.id).c;
  const steps=[
    {id:'capital',done:true,ar:'أسّس دولتك وعاصمتك',en:'Found your state and capital',tab:'city'},
    {id:'palace',done:b.palace.level>=2,ar:'طوّر قصر الملك إلى مستوى 2 ليفتح تطوير المباني',
     en:'Upgrade the palace to level 2 to unlock building upgrades',tab:'city'},
    {id:'resources',done:b.iron_mine.level>0&&b.gas_plant.level>0,
     ar:'ابنِ منشآت الموارد: حديد وغاز ونفط وغذاء',
     en:'Build resource facilities: iron, gas, oil and food',tab:'city'},
    {id:'army',done:totalArmy>=20,ar:'درّب جيشًا من 20 وحدة على الأقل',
     en:'Train an army of at least 20 units',tab:'army'},
    {id:'radar',done:['radar_north','radar_south','radar_east','radar_west']
      .some(x=>b[x].level>0),ar:'ابنِ رادارًا لإنذار مبكر قبل الهجوم',
     en:'Build a radar for early attack warning',tab:'city'},
    {id:'recon',done:recon>0,ar:'استطلع دولة منافسة قبل مهاجمتها',
     en:'Recon a rival state before attacking',tab:'war'},
    {id:'attack',done:attacks>0,ar:'شن أول هجوم منظم بمشورة المستشار',
     en:'Launch your first organized attack',tab:'war'},
    {id:'alliance',done:!!alliance,ar:'انضم إلى تحالف أو أنشئ تحالفك',
     en:'Join or create an alliance',tab:'war'},
    {id:'quest',done:claimed>0,ar:'أكمل مهمة يومية واستلم مكافأتها',
     en:'Complete a daily quest and claim its reward',tab:'war'},
  ];
  const stock=resourceStock(city),prod=resourceProduction(b);
  const advice=[];
  const add=(priority,ar,en,tab)=>advice.push({priority,ar,en,tab});
  if(stock.food<100||prod.food<foodConsumptionPerHour(city,totalArmy))
    add(1,'غذاؤك منخفض: طوّر المزارع ومصانع الغذاء حتى لا تنخفض المعنويات',
      'Food is low: upgrade farms and food factories to protect morale','city');
  if(b.air_defense.level===0)
    add(1,'لا دفاع جوي عندك: ابنِ الدفاع الجوي وباتريوت قبل أن تُقصف',
      'No air defense: build air defense and Patriots before you are bombed','city');
  if(!['radar_north','radar_south','radar_east','radar_west'].some(x=>b[x].level>0))
    add(1,'لا رادار عندك: الرادار يعطيك إنذارًا مبكرًا ووقتًا للاستعداد',
      'No radar: radar gives early warning and time to prepare','city');
  if(totalArmy<20)
    add(2,'جيشك صغير: درّب مشاة ودبابات من المتجر أو المصنع',
      'Your army is small: train infantry and tanks from shop or factory','army');
  if(b.palace.level<5)
    add(2,'طوّر القصر: كل مستوى يفتح مباني ومدنًا جديدة في دولتك',
      'Upgrade the palace: each level unlocks buildings and new cities','city');
  if(stock.iron<100)add(2,'حديدك منخفض: طوّر منجم الحديد قبل إنتاج الدبابات',
    'Iron is low: upgrade the iron mine before producing tanks','city');
  if(stock.oil<80)add(2,'نفطك منخفض: ابنِ آبار النفط والمصفاة حتى تقلع طائراتك',
    'Oil is low: build oil wells and refinery so aircraft can launch','city');
  if(!alliance)add(3,'انضم لتحالف: مهام جماعية ومكافآت نهاية اليوم ودعم الأعضاء',
    'Join an alliance: group quests, day-end rewards and member support','war');
  if(city.treasury<2000)add(3,'رصيدك منخفض: أكمل المهام اليومية وبع ذهبًا أو فضة',
    'Balance is low: finish daily quests or sell gold/silver','shop');
  advice.sort((a,b2)=>a.priority-b2.priority);
  /* خطة طريق مرتبة من مستوى القصر الحالي حتى 30 */
  const palaceLevel=Math.min(30,b.palace.level||1);
  const satCount=db.prepare('SELECT COUNT(*) c FROM satellite_cities WHERE user_id=?')
    .get(user.id).c;
  const planStep=(type,whyAr,whyEn,tab)=>{
    const cur=b[type]?.level||0;
    if(cur>=30)return null;
    return {type,icon:BUILDINGS[type].icon,ar:BUILDINGS[type].ar,en:BUILDINGS[type].en,
      fromLevel:cur,toLevel:cur+1,cost:buildCost(type,cur),timeMs:buildTimeMs(cur+1),
      affordable:city.treasury>=buildCost(type,cur),whyAr,whyEn,tab:tab||'city'};
  };
  const roadmapPlan=[];
  const pushPlan=x=>{if(x&&!roadmapPlan.some(y=>y.type===x.type))roadmapPlan.push(x);};
  // 1) القصر أولًا لأنه سقف كل شيء
  pushPlan(planStep('palace','القصر سقف كل المباني ويفتح مدنًا وطوابير بناء جديدة',
    'The palace caps all buildings and unlocks cities and build queues'));
  // 2) الموارد الأضعف مقارنة بالقصر
  const resourceTypes=['farms','food_factory','oil','iron_mine','gas_plant','plastic_factory','power','water'];
  resourceTypes.sort((x,y)=>(b[x].level||0)-(b[y].level||0));
  for(const ty of resourceTypes.slice(0,3))
    if((b[ty].level||0)<palaceLevel)
      pushPlan(planStep(ty,'ارفع الموارد حتى تواكب قصرك وتموّل جيشك وبناءك',
        'Raise resources to match your palace and fund army and building'));
  // 3) الدفاع والرادار
  for(const ty of ['air_defense','radar_north','radar_south','radar_east','radar_west'])
    if((b[ty].level||0)<Math.max(1,Math.ceil(palaceLevel/2))){
      pushPlan(planStep(ty,'الدفاع والرادار يحميان قصرَك ومواردك من القصف والحشد',
        'Defense and radar protect your palace and resources'));break;}
  // 4) الجيش والإنتاج الحربي
  for(const ty of ['tank_factory','barracks','missile_silo','military_airport'])
    if((b[ty].level||0)<palaceLevel){
      pushPlan(planStep(ty,'مصانع أقوى تعني وحدات أعلى مستوى وقوة حربية أكبر',
        'Stronger factories mean higher-level units and more war power'));break;}
  // 5) الاقتصاد والسكان
  for(const ty of ['market','residential','hospital'])
    if((b[ty].level||0)<palaceLevel){
      pushPlan(planStep(ty,'الدخل والسكان والصحة يغذّون نمو دولتك الطويل',
        'Income, population and health feed your long-term growth'));break;}
  const milestoneFocus={
    5:['أسّس مدينتك الإضافية الأولى وركّز على الموارد والدفاع الأساسي','Found your first extra city; focus resources and basic defense'],
    10:['وسّع مصانعك وراداراتك وابدأ حروب تحالف منظمة','Expand factories and radars; start organized alliance wars'],
    15:['مدن متخصصة أكثر وجيش بمستويات أعلى وذهب وفضة وبنك','More specialized cities, higher-level army, gold, silver and bank'],
    20:['قوة إقليمية: حشد تحالف وأساطيل وصواريخ بعيدة المدى','Regional power: alliance rallies, fleets and long-range missiles'],
    25:['عاصمة شاهقة: دفاع شبه كامل واقتصاد موارد غني','Towering capital: near-complete defense and rich resource economy'],
    30:['قصر الملك الأعظم: كل المباني 30 ودولة في قمة القوة','The Grand King Palace: all buildings 30, a state at peak power']};
  const milestones=[5,10,15,20,25,30].map(lv=>({level:lv,reached:palaceLevel>=lv,
    ar:milestoneFocus[lv][0],en:milestoneFocus[lv][1]}));
  const roadmap={palaceLevel,maxLevel:30,progressPct:Math.round(palaceLevel/30*100),
    satelliteCities:satCount,treasury:city.treasury,
    plan:roadmapPlan.slice(0,6),milestones};
  return {nameAr:'مستشار الملك',nameEn:"King's Advisor",icon:'🧙‍♂️',
    steps,doneSteps:steps.filter(s=>s.done).length,totalSteps:steps.length,
    nextStep:steps.find(s=>!s.done)||null,topAdvice:advice.slice(0,3),roadmap};
}
const GUIDE_FAQ=[
 {keys:['قصر','palace'],ar:'القصر سقف كل المباني: لا منشأة تتجاوز مستواه، وتطويره يفتح مدنًا جديدة في دولتك.',
  en:'The palace caps all buildings; upgrading it unlocks new cities in your state.'},
 {keys:['هجوم','attack','أهاجم'],ar:'استطلع أولًا، ثم اطلب خطة المستشار في تبويب الحرب واختر خطة منظمة وهدفًا دقيقًا.',
  en:'Recon first, then ask the advisor in the War tab and pick an organized plan and precise target.'},
 {keys:['دفاع','defense','رادار'],ar:'ابنِ الرادارات الأربع والدفاع الجوي وباتريوت، واختر تكتيك دفاع يناسب نوع الهجوم.',
  en:'Build the four radars, air defense and Patriots, and pick a defense tactic matching the attack.'},
 {keys:['ذهب','فضة','gold','silver','أسهم','stock'],ar:'في المتجر سوق ذهب وفضة وأسهم خيالية بأسعار محاكاة داخل اللعبة بالريال الافتراضي فقط.',
  en:'The shop has simulated gold, silver and fictional stocks in virtual SAR only.'},
 {keys:['تحالف','alliance'],ar:'من تبويب الحرب أنشئ تحالفًا أو انضم لواحد، ومهام التحالف اليومية تكافئ الأعضاء نهاية اليوم.',
  en:'In the War tab create or join an alliance; daily alliance quests reward members at day end.'},
 {keys:['موارد','حديد','نفط','غاز','resources'],ar:'الحديد والغاز والنفط والبلاستيك والغذاء تنتجها منشآتها، وتستهلكها وصفات إنتاج الأسلحة والعمليات.',
  en:'Iron, gas, oil, plastic and food come from their facilities and are consumed by weapon recipes and operations.'},
 {keys:['مدينة','دولة','city','state'],ar:'مدينتك الحالية عاصمة دولتك، ومع تطوير القصر تؤسس مدنًا إضافية متخصصة، بحد مصنعين من كل نوع داخل كل مدينة إضافية.',
  en:'Your current city is your capital; palace upgrades unlock extra specialized cities, max 2 factories of each type per extra city.'},
 {keys:['مهمة','مهام','quest'],ar:'المهام اليومية تتغير كل يوم في تبويب الحرب، والمراكز العشرة الأولى تكسب جوائز نهاية اليوم.',
  en:'Daily quests change every day in the War tab; the top 10 win day-end prizes.'},
];

/* ---- بداية موجهة بسيطة: خطوة واحدة ومكافأة فورية ---- */
const STARTER_STEPS=[
 {id:'build',reward:1000},
 {id:'collect',reward:1000},
 {id:'train',reward:1000},
 {id:'recon',reward:1500},
];
function starterView(user,city){
  const b=buildingsOf(city.id),army=armyOf(city.id);
  const row=db.prepare('SELECT value FROM settings WHERE key=?').get('starter:'+user.id);
  const claimed=row?JSON.parse(row.value):[];
  const done={
    build:Object.values(b).some(x=>x.level>=2)||
      db.prepare('SELECT COUNT(*) c FROM construction_queue WHERE city_id=?').get(city.id).c>0,
    collect:Object.values(b).some(x=>x.level>=2), /* لا مكافأة قبل التطوير فعليًا */
    train:(army.infantry||0)>=60,
    recon:db.prepare('SELECT COUNT(*) c FROM intel_reports WHERE attacker_city=?').get(city.id).c>0,
    attack:db.prepare('SELECT COUNT(*) c FROM attacks WHERE attacker_city=?').get(city.id).c>0,
  };
  /* سبب كثرة المكافآت: مدينة مكتملة (مالك مستوى 30) تحقق كل خطوات البداية دفعة واحدة،
     وكل إعادة نشر مجانية تصفّر سجل الاستلام فتعود. الحل: لا مكافآت بداية لمدينة متقدمة */
  const established=(b.palace?.level||1)>=5||user.role==='owner';
  const steps=STARTER_STEPS.map((st,i)=>({...st,index:i,done:!!done[st.id],
    claimed:claimed.includes(st.id)||established,
    claimable:!established&&!!done[st.id]&&!claimed.includes(st.id)}));
  const next=steps.find(st=>!st.claimed)||null;
  return {steps,next,total:steps.length,claimedCount:steps.filter(st=>st.claimed).length,
    claimableCount:steps.filter(st=>st.claimable).length};
}
route('GET','/api/starter', async (req,res)=>{
  const user=requireUser(req);const city=getCityByUser(user.id);
  if(!city)throw new HttpError(400,'أنشئ مدينتك أولًا','create_city_first');
  sendJson(res,200,{starter:starterView(user,city)});
});
route('POST','/api/starter/claim', async (req,res)=>{
  const user=requireUser(req);const body=await readBody(req);
  const city=getCityByUser(user.id);
  if(!city)throw new HttpError(400,'أنشئ مدينتك أولًا','create_city_first');
  const view=starterView(user,city);
  const step=view.steps.find(st=>st.id===body.step);
  if(!step)throw new HttpError(400,'خطوة غير معروفة','starter_unknown');
  if(step.claimed)throw new HttpError(400,'استلمت مكافأة هذه الخطوة','starter_claimed');
  if(!step.done)throw new HttpError(400,'أكمل الخطوة أولًا','starter_incomplete');
  tx(()=>{
    const row=db.prepare('SELECT value FROM settings WHERE key=?').get('starter:'+user.id);
    const claimed=row?JSON.parse(row.value):[];
    if(claimed.includes(step.id))throw new HttpError(400,'استلمت مكافأة هذه الخطوة','starter_claimed');
    claimed.push(step.id);
    db.prepare(`INSERT INTO settings(key,value) VALUES(?,?)
      ON CONFLICT(key) DO UPDATE SET value=excluded.value`)
      .run('starter:'+user.id,JSON.stringify(claimed));
    db.prepare('UPDATE cities SET treasury=treasury+? WHERE id=?').run(step.reward,city.id);
  });
  const fresh=db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
  sendJson(res,200,{ok:true,reward:step.reward,starter:starterView(user,fresh)});
});

route('GET','/api/guide', async (req,res)=>{
  const user=requireUser(req);const city=getCityByUser(user.id);accrue(city);
  sendJson(res,200,{guide:guideView(user,
    db.prepare('SELECT * FROM cities WHERE id=?').get(city.id))});
});
route('POST','/api/guide/ask', async (req,res)=>{
  const user=requireUser(req);const body=await readBody(req);
  const q=String(body.question||'').toLowerCase();
  const hit=GUIDE_FAQ.find(f=>f.keys.some(k=>q.includes(k)));
  const city=getCityByUser(user.id);
  const guide=guideView(user,city);
  sendJson(res,200,{answerAr:hit?hit.ar:'اسألني عن القصر أو الهجوم أو الدفاع أو الموارد أو التحالف أو الذهب أو المهام.',
    answerEn:hit?hit.en:'Ask me about the palace, attack, defense, resources, alliance, gold or quests.',
    topAdvice:guide.topAdvice});
});

/* ---- حشد تحالف وحمامة سلام قابلة للإلغاء والاسترداد ---- */
function returnRallyUnits(rallyId){
  const members=db.prepare('SELECT * FROM rally_members WHERE rally_id=?').all(rallyId);
  for(const m of members){
    const units=JSON.parse(m.units||'{}');
    for(const [unit,count] of Object.entries(units)){
      db.prepare(`INSERT INTO army(city_id,unit,count) VALUES(?,?,?)
        ON CONFLICT(city_id,unit) DO UPDATE SET count=count+excluded.count`)
        .run(m.city_id,unit,count);
    }
  }
}
function rallyView(rally){
  const members=db.prepare(`SELECT rm.*,u.username,c.name city_name
    FROM rally_members rm JOIN users u ON u.id=rm.user_id
    JOIN cities c ON c.id=rm.city_id WHERE rm.rally_id=?`).all(rally.id);
  const target=db.prepare('SELECT id,name FROM cities WHERE id=?').get(rally.target_city_id);
  return {...rally,target,members,
    totalPower:members.reduce((a,m)=>a+m.power,0)};
}
route('POST','/api/city/peace-cancel', async (req,res)=>{
  const {city}=myCity(req);
  const fresh=db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
  if(fresh.peace_until<=now())throw new HttpError(400,'لا حمامة سلام فعالة','peace_none');
  const remaining=fresh.peace_until-now();
  const total=Math.max(1,fresh.peace_total_ms||remaining);
  // سياسة استرداد موثقة: 80٪ من قيمة الوقت المتبقي
  const refund=Math.floor((fresh.peace_paid||0)*Math.min(1,remaining/total)*0.8);
  tx(()=>{
    db.prepare(`UPDATE cities SET peace_until=0,peace_paid=0,peace_total_ms=0,
      treasury=treasury+? WHERE id=?`).run(refund,city.id);
  });
  sendJson(res,200,{ok:true,refund,refundPolicyPct:80,
    city:cityView(db.prepare('SELECT * FROM cities WHERE id=?').get(city.id),{full:true})});
});
route('GET','/api/rallies', async (req,res)=>{
  const user=requireUser(req);const mine=allianceOf(user.id);
  if(!mine)return sendJson(res,200,{rallies:[]});
  const rallies=db.prepare(`SELECT * FROM rallies WHERE alliance_id=?
    ORDER BY id DESC LIMIT 10`).all(mine.id).map(rallyView);
  sendJson(res,200,{rallies});
});
route('POST','/api/rallies', async (req,res)=>{
  const user=requireUser(req);const body=await readBody(req);
  const mine=allianceOf(user.id);
  if(!mine||!['leader','deputy'].includes(mine.role))
    throw new HttpError(403,'قائد التحالف أو نائبه يفتح الحشد','rally_leader_only');
  const target=db.prepare('SELECT * FROM cities WHERE id=?').get(Number(body.targetCityId));
  if(!target)throw new HttpError(404,'مدينة هدف غير موجودة','target_not_found');
  if(target.peace_until>now())throw new HttpError(403,
    '🕊️ الهدف تحت حمامة السلام','peace_protected');
  const gatherMinutes=Math.max(1,Math.min(120,Number(body.gatherMinutes||10)));
  const id=db.prepare(`INSERT INTO rallies(alliance_id,leader_user_id,target_city_id,
    status,gather_until,created_at) VALUES(?,?,?,'gathering',?,?)`)
    .run(mine.id,user.id,target.id,now()+gatherMinutes*60000,now()).lastInsertRowid;
  const members=db.prepare('SELECT user_id FROM alliance_members WHERE alliance_id=?')
    .all(mine.id);
  /* الحشد يظهر في التقارير/التحالف لا في الإشعارات */
  sendJson(res,201,{ok:true,rally:rallyView(
    db.prepare('SELECT * FROM rallies WHERE id=?').get(id))});
});
route('POST','/api/rallies/:id/join', async (req,res,params)=>{
  const user=requireUser(req);const body=await readBody(req);
  const mine=allianceOf(user.id);
  const rally=db.prepare('SELECT * FROM rallies WHERE id=?').get(Number(params.id));
  if(!rally||!mine||rally.alliance_id!==mine.id||rally.status!=='gathering')
    throw new HttpError(400,'الحشد غير متاح للانضمام','rally_unavailable');
  if(db.prepare('SELECT 1 FROM rally_members WHERE rally_id=? AND user_id=?')
    .get(rally.id,user.id))throw new HttpError(400,'انضممت للحشد بالفعل','rally_already_joined');
  const city=getCityByUser(user.id);
  const requested=body.units&&typeof body.units==='object'?body.units:{infantry:10};
  const units={};let power=0;
  tx(()=>{
    const army=armyOf(city.id);
    for(const [unit,raw] of Object.entries(requested)){
      const count=Math.max(0,Math.min(500,Math.floor(Number(raw||0))));
      if(!count||!UNITS[unit])continue;
      if((army[unit]||0)<count)throw new HttpError(400,'لا تملك قوات كافية للحشد',
        'rally_units_insufficient',{unit});
      units[unit]=count;power+=UNITS[unit].power*count;
      db.prepare('UPDATE army SET count=count-? WHERE city_id=? AND unit=?')
        .run(count,city.id,unit);
    }
    if(!Object.keys(units).length)throw new HttpError(400,'أرسل قوات للحشد','rally_no_units');
    db.prepare(`INSERT INTO rally_members(rally_id,user_id,city_id,units,power)
      VALUES(?,?,?,?,?)`).run(rally.id,user.id,city.id,JSON.stringify(units),power);
  });
  sendJson(res,200,{ok:true,power,rally:rallyView(rally)});
});
route('POST','/api/rallies/:id/cancel', async (req,res,params)=>{
  const user=requireUser(req);
  const rally=db.prepare('SELECT * FROM rallies WHERE id=?').get(Number(params.id));
  const mine=allianceOf(user.id);
  if(!rally||rally.status!=='gathering'||!mine||mine.role!=='leader')
    throw new HttpError(403,'قائد التحالف يلغي الحشد قبل الانطلاق','rally_leader_only');
  tx(()=>{returnRallyUnits(rally.id);
    db.prepare("UPDATE rallies SET status='cancelled' WHERE id=?").run(rally.id);});
  sendJson(res,200,{ok:true});
});
route('POST','/api/rallies/:id/launch', async (req,res,params)=>{
  const user=requireUser(req);
  const rally=db.prepare('SELECT * FROM rallies WHERE id=?').get(Number(params.id));
  const mine=allianceOf(user.id);
  if(!rally||rally.status!=='gathering'||!mine||!['leader','deputy'].includes(mine.role))
    throw new HttpError(403,'قائد التحالف أو نائبه يطلق الحشد','rally_leader_only');
  const view=rallyView(rally);
  if(!view.members.length)throw new HttpError(400,'لا قوات في الحشد','rally_empty');
  const target=db.prepare('SELECT * FROM cities WHERE id=?').get(rally.target_city_id);
  if(target.peace_until>now()){
    tx(()=>{returnRallyUnits(rally.id);
      db.prepare("UPDATE rallies SET status='cancelled_peace' WHERE id=?").run(rally.id);});
    throw new HttpError(403,'🕊️ حمامة السلام ألغت الحشد وعادت القوات','peace_protected');
  }
  const tb=buildingsOf(target.id),tArmy=armyOf(target.id);
  const defense=basePower(tb,tArmy).base;
  const success=view.totalPower>defense*0.35;
  const loot=success?Math.min(target.treasury,Math.round(view.totalPower*2)):0;
  tx(()=>{
    if(loot){
      db.prepare('UPDATE cities SET treasury=treasury-? WHERE id=?').run(loot,target.id);
      for(const m of view.members){
        const share=Math.round(loot*m.power/view.totalPower);
        db.prepare('UPDATE cities SET treasury=treasury+? WHERE id=?').run(share,m.city_id);
      }
      // ضرر متوازن على السوق كهدف افتراضي للحشد
      const market=tb.market;
      if(market.level>0){
        const dmg=Math.min(market.maxHp/6,view.totalPower/10);
        db.prepare(`UPDATE buildings SET hp=MAX(1,hp-?) WHERE city_id=? AND type='market'`)
          .run(dmg,target.id);
      }
    }
    // خسائر 10٪ من قوات الحشد عند الفشل، 5٪ عند النجاح، والباقي يعود
    // الصواريخ المنطلقة في الحشد مستعملة تالفة لا تعود أبدًا
    for(const m of view.members){
      const units=JSON.parse(m.units||'{}');
      for(const [unit,count] of Object.entries(units)){
        const back=UNITS[unit]?.branch==='missile'?0:Math.floor(count*(success?0.95:0.9));
        if(back>0)db.prepare(`INSERT INTO army(city_id,unit,count) VALUES(?,?,?)
          ON CONFLICT(city_id,unit) DO UPDATE SET count=count+excluded.count`)
          .run(m.city_id,unit,back);
      }
    }
    db.prepare("UPDATE rallies SET status='launched',result=? WHERE id=?")
      .run(JSON.stringify({success,loot,defense,totalPower:view.totalPower}),rally.id);
  });
  sendJson(res,200,{ok:true,success,loot,totalPower:view.totalPower,defense});
});

route('POST','/api/auth/totp/setup', async (req,res)=>{
  const user=requireUser(req);
  const secret=base32Encode(crypto.randomBytes(20));
  db.prepare('UPDATE users SET totp_secret=? WHERE id=?').run(secret,user.id);
  sendJson(res,200,{secret,
    otpauth:`otpauth://totp/${encodeURIComponent('Survival of the Strongest')}:${encodeURIComponent(user.username)}?secret=${secret}&issuer=${encodeURIComponent('Survival of the Strongest')}`,
    noteAr:'أضف السر في تطبيق مصادقة على جوالك ثم أكّد برمز، ولا تشاركه مع أحد.',
    noteEn:'Add the secret to an authenticator app on your phone, then confirm with a code. Never share it.'});
});
route('POST','/api/auth/totp/enable', async (req,res)=>{
  const user=requireUser(req);const body=await readBody(req);
  const fresh=db.prepare('SELECT * FROM users WHERE id=?').get(user.id);
  if(!fresh.totp_secret)throw new HttpError(400,'ابدأ إعداد التحقق بخطوتين أولًا','totp_setup_first');
  const candidate={...fresh,totp_enabled:1};
  if(!verifyTotp(candidate,body.code))
    throw new HttpError(401,'رمز التحقق غير صحيح','totp_invalid');
  const recovery=[];
  for(let i=0;i<8;i++)recovery.push(crypto.randomBytes(5).toString('hex').toUpperCase());
  db.prepare('UPDATE users SET totp_enabled=1,recovery_hashes=? WHERE id=?')
    .run(JSON.stringify(recovery.map(c=>sha256(c))),user.id);
  securityEvent(user.id,'totp_enabled');
  sendJson(res,200,{ok:true,recoveryCodes:recovery,
    noteAr:'احفظ رموز الاسترداد في مكان آمن، تظهر مرة واحدة فقط.',
    noteEn:'Store recovery codes safely; they are shown only once.'});
});
route('POST','/api/auth/reauth', async (req,res)=>{
  const user=requireUser(req);const body=await readBody(req);
  const fresh=db.prepare('SELECT * FROM users WHERE id=?').get(user.id);
  if(!(await verifyPassword(String(body.password||''),fresh.pass_hash))
     ||!verifyTotp(fresh,body.totp))
    throw new HttpError(401,'إعادة المصادقة غير صحيحة','reauth_invalid');
  const token=sessionToken(req);
  db.prepare('UPDATE sessions SET reauth_until=? WHERE token_hash=?')
    .run(now()+10*60000,sha256(token));
  securityEvent(user.id,'reauth_success');
  sendJson(res,200,{ok:true,validMinutes:10});
});
route('POST','/api/auth/logout-all', async (req,res)=>{
  const user=requireUser(req);
  db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id);
  db.prepare('UPDATE users SET session_epoch=COALESCE(session_epoch,0)+1 WHERE id=?').run(user.id);
  securityEvent(user.id,'logout_all');
  res.setHeader('Set-Cookie','cw_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0');
  sendJson(res,200,{ok:true});
});
route('POST','/api/auth/contact', async (req,res)=>{
  const user=requireUser(req);const body=await readBody(req);
  const email=cleanText(body.email||'',120),phone=cleanText(body.phone||'',24);
  if(email&&!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
    throw new HttpError(400,'إيميل غير صالح','email_invalid');
  if(phone&&!/^\+?[0-9]{8,15}$/.test(phone.replace(/[\s-]/g,'')))
    throw new HttpError(400,'رقم جوال غير صالح','phone_invalid');
  const code=String(crypto.randomInt(100000,1000000));
  db.prepare(`UPDATE users SET email=?,phone=?,email_verified=0,phone_verified=0,
    verify_code_hash=?,verify_expires=? WHERE id=?`)
    .run(email,phone,sha256(code),now()+15*60000,user.id);
  const providerReady=contactProviderReady();
  const sent=providerReady&&process.env.ALLOW_DEV_CODES!=='1'
    ?await sendContactCode({...user,email,phone,email_verified:1},code,'verify'):false;
  securityEvent(user.id,'contact_saved',sent?'sent':providerReady?'provider_failed':'no_provider');
  sendJson(res,200,{ok:true,providerReady,sent,
    ...(process.env.ALLOW_DEV_CODES==='1'?{devCode:code}:{}),
    noteAr:sent?'أُرسل رمز التحقق إلى إيميلك/جوالك — أدخله لتأكيد الربط.'
      :'حُفظ الإيميل والجوال، لكن رمز التحقق لم يُرسل: مزود الإيميل/الرسائل غير مربوط بعد في إعدادات الاستضافة (EMAIL_PROVIDER_URL / SMS_PROVIDER_URL).',
    noteEn:sent?'Verification code sent to your email/phone — enter it to confirm.'
      :'Email and phone saved, but no code was sent: the email/SMS provider is not connected yet in hosting settings (EMAIL_PROVIDER_URL / SMS_PROVIDER_URL).'});
});
route('POST','/api/auth/contact/verify', async (req,res)=>{
  const user=requireUser(req);const body=await readBody(req);
  const fresh=db.prepare('SELECT * FROM users WHERE id=?').get(user.id);
  if(!fresh.verify_code_hash||fresh.verify_expires<now()
     ||sha256(String(body.code||''))!==fresh.verify_code_hash)
    throw new HttpError(401,'رمز التحقق غير صحيح أو منتهٍ','verify_invalid');
  db.prepare(`UPDATE users SET email_verified=CASE WHEN email<>'' THEN 1 ELSE 0 END,
    phone_verified=CASE WHEN phone<>'' THEN 1 ELSE 0 END,verify_code_hash='' WHERE id=?`)
    .run(user.id);
  securityEvent(user.id,'contact_verified');
  sendJson(res,200,{ok:true});
});
route('POST','/api/auth/contact/2fa', async (req,res)=>{
  const user=requireUser(req);const body=await readBody(req);
  const fresh=db.prepare('SELECT * FROM users WHERE id=?').get(user.id);
  if(body.enabled){
    if(!((fresh.email&&fresh.email_verified)||(fresh.phone&&fresh.phone_verified)))
      throw new HttpError(400,'اربط إيميلك أو جوالك وأكّد الرمز أولًا','contact_not_verified');
    if(!contactProviderReady())
      throw new HttpError(400,'مزود إرسال الإيميل/الرسائل غير مربوط بعد، فلا يمكن تفعيل التحقق حتى لا تُقفل خارج حسابك','provider_not_connected');
    db.prepare('UPDATE users SET contact_2fa_enabled=1 WHERE id=?').run(user.id);
    securityEvent(user.id,'contact_2fa_enabled');
  }else{
    if(!(await verifyPassword(String(body.password||''),fresh.pass_hash)))
      throw new HttpError(401,'أدخل كلمة المرور لإلغاء التحقق بخطوتين','reauth_invalid');
    db.prepare(`UPDATE users SET contact_2fa_enabled=0,login_code_hash='' WHERE id=?`)
      .run(user.id);
    securityEvent(user.id,'contact_2fa_disabled');
  }
  sendJson(res,200,{ok:true,contact2faEnabled:!!body.enabled,
    providerReady:contactProviderReady()});
});
route('GET','/api/auth/security', async (req,res)=>{
  const user=requireUser(req);
  const fresh=db.prepare('SELECT * FROM users WHERE id=?').get(user.id);
  sendJson(res,200,{totpEnabled:!!fresh.totp_enabled,
    contact2faEnabled:!!fresh.contact_2fa_enabled,
    providerReady:contactProviderReady(),
    email:fresh.email,phone:fresh.phone,
    emailVerified:!!fresh.email_verified,phoneVerified:!!fresh.phone_verified,
    events:db.prepare(`SELECT event,detail,created_at FROM security_events
      WHERE user_id=? ORDER BY id DESC LIMIT 20`).all(user.id)});
});

route('POST','/api/invasion', async (req,res)=>handleInvasion(req,res,null));
route('POST','/api/attack', async (req,res)=>handleInvasion(req,res,'missile'));
route('GET','/api/attacks', async (req,res)=>{
  processDueAttacks();
  const { city } = myCity(req);
  const rows = db.prepare(`SELECT * FROM attacks WHERE attacker_city=? OR defender_city=?
    ORDER BY (status='inbound') DESC,
      (return_arrive_at>0 AND returned_at=0) DESC, arrive_at ASC, id DESC LIMIT 30`).all(city.id, city.id);
  const cfg = packConfig();
  sendJson(res,200,{ attacks: rows
      .filter(r=>!(r.defender_city===city.id && r.status==='inbound' && !(r.detected_at>0)))
      .map(r=>attackView(r, city.id)),
    defenseReadyUntil: city.defense_ready_until||0,
    defenseReady: (city.defense_ready_until||0) > now(),
    readinessMinutes: cfg.readinessMinutes, readinessCost: cfg.readinessCost,
    speedupOwned: packInventory(city.id).speedup_card||0 });
});
route('POST','/api/attacks/:id/speedup', async (req,res,params)=>{
  processDueAttacks();
  const { city } = myCity(req);
  const out = tx(()=>{
    const row = db.prepare('SELECT * FROM attacks WHERE id=?').get(Number(params.id));
    if (!row || row.attacker_city!==city.id) throw new HttpError(404,'الهجوم غير موجود','attack_not_found');
    if (row.status!=='inbound') throw new HttpError(409,'وصل هذا الهجوم بالفعل','attack_arrived');
    consumePack(city.id, 'speedup_card'); // تُستهلك مرة واحدة
    const remaining = Math.max(0, row.arrive_at-now());
    const newArrive = now() + Math.max(Math.round(remaining/2), Math.min(remaining, Math.round(30e3*TRAVEL_TIME_SCALE)));
    db.prepare('UPDATE attacks SET arrive_at=?, speedups=speedups+1 WHERE id=?').run(newArrive, row.id);
    return db.prepare('SELECT * FROM attacks WHERE id=?').get(row.id);
  });
  sendJson(res,200,{ ok:true, attack: attackView(out, city.id),
    speedupOwned: packInventory(city.id).speedup_card||0 });
});
/* أيقونات الإشعار: تسريع القوات / زيادة قوة الهجوم قبل الوصول.
   تُستهلك البطاقة إن ملكها، وإلا يُخصم سعرها من الخزينة (شراء وتفعيل). */
route('POST','/api/attacks/:id/boost', async (req,res,params)=>{
  processDueAttacks();
  const { city } = myCity(req); const body = await readBody(req);
  const opt = BOOSTS[String(body.boost||'')];
  if (!opt || !['attack','speed'].includes(opt.kind))
    throw new HttpError(400,'تعزيز غير صالح','boost_invalid');
  const out = tx(()=>{
    const row = db.prepare('SELECT * FROM attacks WHERE id=?').get(Number(params.id));
    if (!row || row.attacker_city!==city.id) throw new HttpError(404,'الهجوم غير موجود','attack_not_found');
    if (row.status!=='inbound' || row.arrive_at<=now())
      throw new HttpError(409,'وصل هذا الهجوم بالفعل، لا يمكن تعزيزه','attack_arrived');
    const cur = opt.kind==='attack' ? (row.attack_boost_pct||0) : (row.speed_boost_pct||0);
    /* تسريع مسيرة الهجوم قابل للتكرار عدة مرات: كل ضغطة تضيف نسبتها
       وتقلل وقت الوصول أكثر حتى يصل بأسرع وقت */
    if (opt.kind==='attack' && opt.percent<=cur)
      throw new HttpError(409,`هذا الهجوم معزز أصلًا +${cur}٪`,'boost_already_active',{current:cur});
    const packId=(opt.kind==='speed'?'speed_attack':'boost_attack')+opt.percent;
    const inv=packInventory(city.id);
    if ((inv[packId]||0)>0) consumePack(city.id, packId);
    else {
      const cost=packConfig().packs[packId]?.price ?? opt.cost;
      const fresh=db.prepare('SELECT treasury FROM cities WHERE id=?').get(city.id);
      if (fresh.treasury<cost)
        throw new HttpError(400,`رصيدك لا يكفي، تحتاج ${cost.toLocaleString('ar-SA')} ريال افتراضي`,'insufficient_funds',{cost});
      db.prepare('UPDATE cities SET treasury=treasury-? WHERE id=?').run(cost,city.id);
    }
    let arriveAt=row.arrive_at;
    if (opt.kind==='attack')
      db.prepare('UPDATE attacks SET attack_boost_pct=? WHERE id=?').run(opt.percent,row.id);
    else {
      /* كل تكرار: الوقت المتبقي يُقسم بنسبة الزيادة من جديد، والنسبة تتراكم */
      const remaining=Math.max(0,row.arrive_at-now());
      const newRemaining=Math.max(1000,Math.round(remaining/(1+opt.percent/100)));
      arriveAt=now()+newRemaining;
      db.prepare('UPDATE attacks SET speed_boost_pct=?, arrive_at=?, planned_travel_ms=? WHERE id=?')
        .run(cur+opt.percent,arriveAt,(now()-row.depart_at)+newRemaining,row.id);
    }
    return db.prepare('SELECT * FROM attacks WHERE id=?').get(row.id);
  });
  sendJson(res,200,{ ok:true, attack:attackView(out,city.id),
    attackBoostPct:out.attack_boost_pct||0, speedBoostPct:out.speed_boost_pct||0,
    arriveAt:out.arrive_at, remainingMs:Math.max(0,out.arrive_at-now()),
    city:cityView(db.prepare('SELECT * FROM cities WHERE id=?').get(city.id),{full:true}) });
});
/* 3.6.52: تسريع عودة المهاجمين ببطاقات التسريع من شريط العودة.
   العودة تبدأ بالتوقيت الأصلي دون تسريع الذهاب، وكل بطاقة تقلل
   الوقت المتبقي من العودة وقابلة للتكرار؛ تُستهلك إن ملكها وإلا
   تُشترى وتُفعّل من الخزينة كتسريع الذهاب. */
route('POST','/api/attacks/:id/return-speedup', async (req,res,params)=>{
  processDueAttacks();
  const { city } = myCity(req); const body = await readBody(req);
  const opt = BOOSTS[String(body.boost||'')];
  if (!opt || opt.kind!=='speed')
    throw new HttpError(400,'بطاقة تسريع عودة غير صالحة','boost_invalid');
  const out = tx(()=>{
    const row = db.prepare('SELECT * FROM attacks WHERE id=?').get(Number(params.id));
    if (!row || row.attacker_city!==city.id) throw new HttpError(404,'الهجوم غير موجود','attack_not_found');
    if (!(row.return_arrive_at>now()) || row.returned_at>0)
      throw new HttpError(409,'لا عودة جارية لهذا الهجوم','return_not_active');
    const packId='speed_attack'+opt.percent;
    const inv=packInventory(city.id);
    if ((inv[packId]||0)>0) consumePack(city.id, packId);
    else {
      const cost=packConfig().packs[packId]?.price ?? opt.cost;
      const fresh=db.prepare('SELECT treasury FROM cities WHERE id=?').get(city.id);
      if (fresh.treasury<cost)
        throw new HttpError(400,`رصيدك لا يكفي، تحتاج ${cost.toLocaleString('ar-SA')} ريال افتراضي`,'insufficient_funds',{cost});
      db.prepare('UPDATE cities SET treasury=treasury-? WHERE id=?').run(cost,city.id);
    }
    const remaining=Math.max(0,row.return_arrive_at-now());
    const newRemaining=Math.max(1000,Math.round(remaining/(1+opt.percent/100)));
    const returnArriveAt=now()+newRemaining;
    db.prepare('UPDATE attacks SET return_arrive_at=?, return_speed_boost_pct=? WHERE id=?')
      .run(returnArriveAt,(row.return_speed_boost_pct||0)+opt.percent,row.id);
    return db.prepare('SELECT * FROM attacks WHERE id=?').get(row.id);
  });
  sendJson(res,200,{ ok:true, attack:attackView(out,city.id),
    returnSpeedBoostPct:out.return_speed_boost_pct||0,
    returnArriveAt:out.return_arrive_at, returnRemainingMs:Math.max(0,out.return_arrive_at-now()),
    city:cityView(db.prepare('SELECT * FROM cities WHERE id=?').get(city.id),{full:true}) });
});
/* أيقونات إشعار الرادار: تعزيز دفاعات المدافع قبل وصول الهجوم القادم.
   تُستهلك البطاقة إن ملكها، وإلا يُخصم سعرها من الخزينة (شراء وتفعيل). */
route('POST','/api/attacks/:id/defense-boost', async (req,res,params)=>{
  processDueAttacks();
  const { city } = myCity(req); const body = await readBody(req);
  const opt = BOOSTS[String(body.boost||'')];
  if (!opt || opt.kind!=='defense')
    throw new HttpError(400,'تعزيز دفاع غير صالح','boost_invalid');
  const out = tx(()=>{
    const row = db.prepare('SELECT * FROM attacks WHERE id=?').get(Number(params.id));
    if (!row || row.defender_city!==city.id) throw new HttpError(404,'الهجوم القادم غير موجود','attack_not_found');
    if (row.status!=='inbound' || row.arrive_at<=now())
      throw new HttpError(409,'وصل هذا الهجوم بالفعل، لا يمكن تعزيز الدفاعات ضده','attack_arrived');
    const cur = row.defense_boost_pct||0;
    if (opt.percent<=cur)
      throw new HttpError(409,`دفاعاتك معززة أصلًا +${cur}٪ ضد هذا الهجوم`,'boost_already_active',{current:cur});
    const packId='boost_defense'+opt.percent;
    const inv=packInventory(city.id);
    if ((inv[packId]||0)>0) consumePack(city.id, packId);
    else {
      const cost=packConfig().packs[packId]?.price ?? opt.cost;
      const fresh=db.prepare('SELECT treasury FROM cities WHERE id=?').get(city.id);
      if (fresh.treasury<cost)
        throw new HttpError(400,`رصيدك لا يكفي، تحتاج ${cost.toLocaleString('ar-SA')} ريال افتراضي`,'insufficient_funds',{cost});
      db.prepare('UPDATE cities SET treasury=treasury-? WHERE id=?').run(cost,city.id);
    }
    db.prepare('UPDATE attacks SET defense_boost_pct=? WHERE id=?').run(opt.percent,row.id);
    return db.prepare('SELECT * FROM attacks WHERE id=?').get(row.id);
  });
  sendJson(res,200,{ ok:true, attack:attackView(out,city.id),
    defenseBoostPct:out.defense_boost_pct||0,
    arriveAt:out.arrive_at, remainingMs:Math.max(0,out.arrive_at-now()),
    city:cityView(db.prepare('SELECT * FROM cities WHERE id=?').get(city.id),{full:true}) });
});
route('POST','/api/city/defense-ready', async (req,res)=>{
  processDueAttacks();
  const { city } = myCity(req); const cfg = packConfig();
  const out = tx(()=>{
    const fresh = db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
    if ((fresh.defense_ready_until||0) > now())
      throw new HttpError(409,'الاستعداد الدفاعي مفعّل بالفعل','defense_ready_active');
    if (fresh.treasury < cfg.readinessCost)
      throw new HttpError(400,`رصيدك لا يكفي، الاستعداد الدفاعي يكلف ${cfg.readinessCost} ريال افتراضي`,
        'insufficient_funds',{cost:cfg.readinessCost});
    const until = now() + cfg.readinessMinutes*60e3;
    db.prepare('UPDATE cities SET treasury=treasury-?, defense_ready_until=? WHERE id=?')
      .run(cfg.readinessCost, until, city.id);
    return until;
  });
  sendJson(res,200,{ ok:true, defenseReadyUntil:out, readinessMinutes:cfg.readinessMinutes,
    city: cityView(db.prepare('SELECT * FROM cities WHERE id=?').get(city.id),{full:true}) });
});
route('GET','/api/battles', async (req,res,params,query)=>{
  processDueAttacks();
  const { u, city } = myCity(req);
  /* الاحتفاظ بالتقارير: لا تُحذف ولا تختفي الأقدم؛ صفحات بمؤشر before
     حتى يصل اللاعب لأقدم تقرير، ولا يزول إلا بحذفه الصريح */
  const limit = Math.min(100, Math.max(1, Number(query.get('limit')||50)));
  const before = Math.max(0, Number(query.get('before')||0));
  const total = db.prepare(`SELECT COUNT(*) c FROM battles b
    WHERE (b.attacker_city=? OR b.defender_city=?)
      AND b.id NOT IN (SELECT battle_id FROM hidden_battles WHERE user_id=?)
      AND b.id NOT IN (SELECT item_id FROM favorites WHERE user_id=? AND kind='battle')`)
    .get(city.id, city.id, u.id, u.id).c;
  const rows = db.prepare(`SELECT b.*, a.name attacker_name, d.name defender_name FROM battles b
    JOIN cities a ON a.id=b.attacker_city JOIN cities d ON d.id=b.defender_city
    WHERE (b.attacker_city=? OR b.defender_city=?)
      AND b.id NOT IN (SELECT battle_id FROM hidden_battles WHERE user_id=?)
      AND b.id NOT IN (SELECT item_id FROM favorites WHERE user_id=? AND kind='battle')
      AND (?=0 OR b.id<?)
    ORDER BY b.id DESC LIMIT ?`).all(city.id, city.id, u.id, u.id, before, before, limit+1);
  const hasMore = rows.length>limit; if(hasMore) rows.length=limit;
  /* الجديد لكل تقرير على حدة: فتح القائمة لا يصفّر العدّاد،
     بل يزول واحدًا واحدًا عند فتح كل تقرير */
  const readBattleIds=new Set(db.prepare('SELECT battle_id FROM read_battles WHERE user_id=?')
    .all(u.id).map(r=>r.battle_id));
  const readAttackIds=new Set(db.prepare('SELECT attack_id FROM read_attacks WHERE user_id=?')
    .all(u.id).map(r=>r.attack_id));
  const newBattles=rows.filter(r=>!readBattleIds.has(r.id)).length;
  /* هجوم منطلق يظهر في سجل المعارك فورًا كتقرير «في الطريق» حتى لا يبدو التقرير مفقودًا
     طوال زمن الرحلة (1–15 دقيقة)؛ وعند الوصول يحلّ التقرير الكامل محلّه.
     المدافع لا يراه قبل رصد راداره له. */
  const pendingRows=before?[]:db.prepare(`SELECT a.*, atk.name attacker_name, def.name defender_name
    FROM attacks a JOIN cities atk ON atk.id=a.attacker_city
    JOIN cities def ON def.id=a.defender_city
    WHERE a.status='inbound' AND (a.attacker_city=? OR (a.defender_city=? AND a.detected_at>0))
    ORDER BY a.arrive_at ASC LIMIT 20`).all(city.id, city.id);
  const pending=pendingRows.map(r=>({ id:'attack-'+r.id, attackId:r.id, pending:true, isNew:!readAttackIds.has(r.id),
    attacker:r.attacker_name, defender:r.defender_name,
    target:BUILDINGS[r.target_type]?.ar||r.target_type, targetEn:BUILDINGS[r.target_type]?.en||r.target_type,
    part:PARTS[r.part]?.ar||r.part, partEn:PARTS[r.part]?.en||r.part, partKey:r.part,
    damage:0, loot:0, detail:'', detailEn:'', createdAt:r.created_at,
    departAt:r.depart_at, arriveAt:r.arrive_at, distanceKm:r.distance_km,
    attackBoostPct:r.attack_boost_pct||0, speedBoostPct:r.speed_boost_pct||0,
    defenseBoostPct:r.defense_boost_pct||0,
    mode:r.mode||'missile', detectedType:classifyAttack((()=>{try{return JSON.parse(r.forces||'{}')}catch{return {}}})(),r.mode),
    radarTier:r.radar_tier||0,
    report:{ forces:(()=>{try{return JSON.parse(r.forces||'{}')}catch{return {}}})() },
    mine:r.attacker_city===city.id }));
  sendJson(res,200,{ total, hasMore, nextBefore:hasMore?rows[rows.length-1].id:null,
    newCount:(before?0:newBattles+pending.filter(x=>x.isNew).length), pendingCount:pending.length, battles: [...pending, ...rows.map(r=>({ id:r.id, isNew:!readBattleIds.has(r.id),
    attacker:r.attacker_name, defender:r.defender_name,
    target:BUILDINGS[r.target_type]?.ar||r.target_type, targetEn:BUILDINGS[r.target_type]?.en||r.target_type,
    part:PARTS[r.part]?.ar||r.part, partEn:PARTS[r.part]?.en||r.part, partKey:r.part,
    damage:r.damage, loot:r.loot, detail:r.detail, detailEn:r.detail_en||'', createdAt:r.created_at,
    mode:r.mode||'missile', report:(()=>{try{return JSON.parse(r.report||'{}')}catch{return {}}})(),
    mine: r.attacker_city===city.id }))] });
});
/* حذف إشعارات/تقارير مختارة: واحدًا أو عدة. التقرير يُخفى عن صاحبه فقط
   ولا يُحذف من سجل الطرف الآخر */
/* فتح تقرير/إشعار واحد يزيله من العدّاد وحده */
route('POST','/api/battles/read', async (req,res)=>{
  const u = requireUser(req); const body = await readBody(req);
  const raw=String(body.id??'');
  if(raw.startsWith('attack-')){
    const aid=Number(raw.slice(7));
    if(Number.isInteger(aid)&&aid>0)
      db.prepare('INSERT OR IGNORE INTO read_attacks(user_id,attack_id) VALUES(?,?)').run(u.id,aid);
  }else{
    const bid=Number(raw);
    if(Number.isInteger(bid)&&bid>0)
      db.prepare('INSERT OR IGNORE INTO read_battles(user_id,battle_id) VALUES(?,?)').run(u.id,bid);
  }
  sendJson(res,200,{ ok:true });
});
route('POST','/api/notifications/read', async (req,res)=>{
  const u = requireUser(req); const body = await readBody(req);
  const id=Number(body.id);
  if(Number.isInteger(id)&&id>0)
    db.prepare('UPDATE notifications SET is_read=1 WHERE id=? AND user_id=?').run(id,u.id);
  sendJson(res,200,{ ok:true });
});
route('POST','/api/notifications/delete', async (req,res)=>{
  const u = requireUser(req); const body = await readBody(req);
  const ids=[...new Set((Array.isArray(body.ids)?body.ids:[]).map(Number).filter(n=>Number.isInteger(n)&&n>0))].slice(0,100);
  let deleted=0;
  for(const id of ids)deleted+=db.prepare('DELETE FROM notifications WHERE id=? AND user_id=?').run(id,u.id).changes;
  sendJson(res,200,{ ok:true, deleted });
});
route('POST','/api/battles/delete', async (req,res)=>{
  const { u, city } = myCity(req); const body = await readBody(req);
  const ids=[...new Set((Array.isArray(body.ids)?body.ids:[]).map(Number).filter(n=>Number.isInteger(n)&&n>0))].slice(0,100);
  let deleted=0;
  for(const id of ids){
    const b=db.prepare('SELECT id FROM battles WHERE id=? AND (attacker_city=? OR defender_city=?)').get(id,city.id,city.id);
    if(b)deleted+=db.prepare('INSERT OR IGNORE INTO hidden_battles(user_id,battle_id) VALUES(?,?)').run(u.id,id).changes;
  }
  sendJson(res,200,{ ok:true, deleted });
});
route('GET','/api/notifications', async (req,res,params,query)=>{
  processDueAttacks();
  const u = requireUser(req);
  /* الاحتفاظ بالإشعارات: لا حذف تلقائي ولا اختفاء للأقدم؛ صفحات بمؤشر
     before حتى أقدم إشعار، ولا يزول إلا بحذف اللاعب الصريح */
  const limit = Math.min(100, Math.max(1, Number(query.get('limit')||50)));
  const before = Math.max(0, Number(query.get('before')||0));
  const kinds = "kind NOT IN ('radar','battle','hit','hit_blocked','attack_inbound')";
  const notFav = "id NOT IN (SELECT item_id FROM favorites WHERE user_id=? AND kind='notification')";
  const total = db.prepare(`SELECT COUNT(*) c FROM notifications WHERE user_id=? AND ${kinds} AND ${notFav}`).get(u.id,u.id).c;
  const newCount = db.prepare(`SELECT COUNT(*) c FROM notifications WHERE user_id=? AND is_read=0 AND ${kinds} AND ${notFav}`).get(u.id,u.id).c;
  const rows = db.prepare(`SELECT * FROM notifications WHERE user_id=? AND ${kinds} AND ${notFav}
    AND (?=0 OR id<?) ORDER BY id DESC LIMIT ?`).all(u.id, u.id, before, before, limit+1);
  const hasMore = rows.length>limit; if(hasMore) rows.length=limit;
  /* فتح القائمة لا يصفّر العدّاد: يزول عند فتح كل إشعار على حدة */
  sendJson(res,200,{ total, hasMore, nextBefore:hasMore?rows[rows.length-1].id:null,
    newCount, notifications: rows.map(r=>{
    const out = { id:r.id, text:r.text, textEn:r.text_en||'', kind:r.kind||'',
      refId:r.ref_id??null, createdAt:r.created_at, isRead:!!r.is_read };
    if (out.kind==='radar' && out.refId) {
      const row = db.prepare(`SELECT a.* FROM attacks a JOIN cities c ON c.id=a.defender_city
        WHERE a.id=? AND c.user_id=?`).get(out.refId, u.id);
      if (row) {
        const tier=row.radar_tier||0, pct=tier>=3?0:tier===2?0.15:tier===1?0.4:0.6;
        const atk=db.prepare('SELECT name,map_x,map_y FROM cities WHERE id=?').get(row.attacker_city);
        const def=db.prepare('SELECT map_x,map_y,defense_ready_until FROM cities WHERE id=?').get(row.defender_city);
        const inv=packInventory(row.defender_city), cfg=packConfig();
        const dir=distanceDirection({x:def.map_x,y:def.map_y},{x:atk.map_x,y:atk.map_y});
        const forces=JSON.parse(row.forces||'{}');
        const detectedType=classifyAttack(forces,row.mode);
        out.radar={ attackId:row.id, radarTier:tier, detectedType,
          mode:row.mode,
          modeAr:`${detectedType.icon} ${detectedType.ar}`,
          modeEn:`${detectedType.icon} ${detectedType.en}`,
          attackerName:tier>=2?atk.name:null,
          directionAr:dir.directionAr, directionEn:dir.directionEn,
          status:row.status, arriveAt:row.arrive_at, distanceKm:row.distance_km,
          remainingMs:Math.max(0,row.arrive_at-now()),
          defenseBoostPct:row.defense_boost_pct||0,
          defenseCards:[25,50,100].map(pct=>({ packId:'boost_defense'+pct, boost:'defense'+pct, percent:pct,
            owned:inv['boost_defense'+pct]||0,
            price:cfg.packs['boost_defense'+pct]?.price ?? BOOSTS['defense'+pct].cost })),
          readiness:{ cost:cfg.readinessCost, minutes:cfg.readinessMinutes,
            active:(def.defense_ready_until||0)>now(), until:def.defense_ready_until||0 },
          units:Object.entries(forces).filter(([,n])=>n>0).map(([un,n])=>({
            unit:un, ar:UNITS[un].ar, en:UNITS[un].en, icon:UNITS[un].icon,
            count:pct===0?n:null, countRange:pct===0?null:rangeOf(n,pct) })) };
      }
    }
    if ((out.kind==='battle'||out.kind==='hit'||out.kind==='hit_blocked') && out.refId) {
      const b=db.prepare(`SELECT b.*, a.name attacker_name, d.name defender_name FROM battles b
        JOIN cities a ON a.id=b.attacker_city JOIN cities d ON d.id=b.defender_city
        WHERE b.id=? AND (a.user_id=? OR d.user_id=?)`).get(out.refId,u.id,u.id);
      if(b){try{out.battle={id:b.id,attacker:b.attacker_name,defender:b.defender_name,
        damage:b.damage,loot:b.loot,detail:b.detail,detailEn:b.detail_en||'',
        mode:b.mode,createdAt:b.created_at,report:JSON.parse(b.report||'{}'),
        mine:b.attacker_city===getCityByUser(u.id)?.id};}catch{}}
    }
    if (out.kind==='attack_inbound' && out.refId) {
      const row = db.prepare(`SELECT a.* FROM attacks a JOIN cities c ON c.id=a.attacker_city
        WHERE a.id=? AND c.user_id=?`).get(out.refId, u.id);
      if (row) {
        const def=db.prepare('SELECT name FROM cities WHERE id=?').get(row.defender_city);
        const inv=packInventory(row.attacker_city), cfg=packConfig();
        const card=(kind,pct)=>({ packId:(kind==='speed'?'speed_attack':'boost_attack')+pct,
          boost:kind+pct, percent:pct, owned:inv[(kind==='speed'?'speed_attack':'boost_attack')+pct]||0,
          price:cfg.packs[(kind==='speed'?'speed_attack':'boost_attack')+pct]?.price
            ?? BOOSTS[kind+pct].cost });
        out.attack={ attackId:row.id, status:row.status, mode:row.mode,
          defenderName:def?.name||'', departAt:row.depart_at, arriveAt:row.arrive_at,
          remainingMs:Math.max(0,row.arrive_at-now()),
          attackBoostPct:row.attack_boost_pct||0, speedBoostPct:row.speed_boost_pct||0,
          forces:JSON.parse(row.forces||'{}'),
          boostCards:[25,50,100].map(pct=>card('attack',pct)),
          speedCards:[25,50,100].map(pct=>card('speed',pct)) };
      }
    }
    if (out.kind==='intel' && out.refId) {
      const rep = db.prepare(`SELECT ir.report FROM intel_reports ir
        JOIN cities c ON c.id=ir.attacker_city WHERE ir.id=? AND c.user_id=?`).get(out.refId, u.id);
      if (rep) { try { out.report = JSON.parse(rep.report); } catch {} }
    }
    return out;
  }) });
});

/* ---------- المحادثات ---------- */
function msgView(r){ const rk = rankOf(r.sender_xp||0);
  return { id:r.id, senderId:r.sender_id, sender:r.sender_name, senderRankAr:rk.ar, senderRankEn:rk.en,
    senderRankIcon:rk.icon, recipientId:r.recipient_id, body:r.body, createdAt:r.created_at, isRead:!!r.is_read }; }
route('GET','/api/messages/public', async (req,res,params,query)=>{
  const u = requireUser(req);
  const limit = Math.min(100, Math.max(1, Number(query.get('limit')||50)));
  const before = Number(query.get('before')||0);
  const rows = db.prepare(`SELECT m.*, u.username sender_name, COALESCE(c.xp,0) sender_xp FROM messages m JOIN users u ON u.id=m.sender_id LEFT JOIN cities c ON c.user_id=u.id
    WHERE m.recipient_id IS NULL AND (?=0 OR m.id<?)
      AND m.id NOT IN (SELECT message_id FROM hidden_messages WHERE user_id=?)
      AND m.id NOT IN (SELECT item_id FROM favorites WHERE user_id=? AND kind='message')
    ORDER BY m.id DESC LIMIT ?`).all(before,before,u.id,u.id,limit+1);
  const hasMore = rows.length>limit; if(hasMore) rows.length=limit;
  /* فتح الدردشة الجماعية يصفّر عدّادها وحده، ولا يمس عدّاد الخاصة */
  if(!before)db.prepare(`UPDATE users SET last_seen_public_id=MAX(last_seen_public_id,
    (SELECT COALESCE(MAX(id),0) FROM messages WHERE recipient_id IS NULL)) WHERE id=?`).run(u.id);
  sendJson(res,200,{ hasMore, nextBefore:hasMore?rows[rows.length-1].id:null, unreadPublic:0,
    messages: rows.reverse().map(msgView) });
});
route('GET','/api/messages/private/:userId', async (req,res,params,query)=>{
  const u = requireUser(req); const other = Number(params.userId);
  const limit = Math.min(100, Math.max(1, Number(query.get('limit')||50)));
  const before = Math.max(0, Number(query.get('before')||0));
  /* الرسائل الخاصة محفوظة كلها: صفحات بمؤشر before لأقدم رسالة،
     ولا تزول عن اللاعب إلا بحذفه الصريح لها */
  const total = db.prepare(`SELECT COUNT(*) c FROM messages
    WHERE ((sender_id=? AND recipient_id=?) OR (sender_id=? AND recipient_id=?))
      AND id NOT IN (SELECT message_id FROM hidden_messages WHERE user_id=?)
      AND id NOT IN (SELECT item_id FROM favorites WHERE user_id=? AND kind='message')`)
    .get(u.id,other,other,u.id,u.id,u.id).c;
  const rows = db.prepare(`SELECT m.*, us.username sender_name, COALESCE(c.xp,0) sender_xp FROM messages m JOIN users us ON us.id=m.sender_id LEFT JOIN cities c ON c.user_id=us.id
    WHERE ((m.sender_id=? AND m.recipient_id=?) OR (m.sender_id=? AND m.recipient_id=?))
      AND m.id NOT IN (SELECT message_id FROM hidden_messages WHERE user_id=?)
      AND m.id NOT IN (SELECT item_id FROM favorites WHERE user_id=? AND kind='message')
      AND (?=0 OR m.id<?)
    ORDER BY m.id DESC LIMIT ?`).all(u.id,other,other,u.id,u.id,u.id,before,before,limit+1);
  const hasMore = rows.length>limit; if(hasMore) rows.length=limit;
  const nextBefore = hasMore?rows[rows.length-1].id:null;
  const out = rows.reverse().map(msgView);
  db.prepare('UPDATE messages SET is_read=1 WHERE sender_id=? AND recipient_id=? AND is_read=0').run(other,u.id);
  sendJson(res,200,{ total, hasMore, nextBefore, messages: out });
});
route('GET','/api/conversations', async (req,res,params,query)=>{
  const u = requireUser(req);
  const limit = Math.min(100, Math.max(1, Number(query.get('limit')||50)));
  const before = Math.max(0, Number(query.get('before')||0));
  // استعلام واحد بآخر رسالة لكل محادثة (لا N+1) — مهم مع آلاف المستخدمين
  const rows = db.prepare(`SELECT m.body, m.created_at,
      CASE WHEN m.sender_id=? THEN m.recipient_id ELSE m.sender_id END other_id,
      ou.username other_name
    FROM messages m JOIN users ou ON ou.id = CASE WHEN m.sender_id=? THEN m.recipient_id ELSE m.sender_id END
    WHERE m.recipient_id IS NOT NULL AND (m.sender_id=? OR m.recipient_id=?)
      AND m.id NOT IN (SELECT message_id FROM hidden_messages WHERE user_id=?)
      AND m.id NOT IN (SELECT item_id FROM favorites WHERE user_id=? AND kind='message')
      AND (?=0 OR m.id<?)
      AND m.id = (SELECT MAX(m2.id) FROM messages m2
        WHERE ((m2.sender_id=m.sender_id AND m2.recipient_id=m.recipient_id)
           OR (m2.sender_id=m.recipient_id AND m2.recipient_id=m.sender_id))
          AND m2.id NOT IN (SELECT message_id FROM hidden_messages WHERE user_id=?)
          AND m2.id NOT IN (SELECT item_id FROM favorites WHERE user_id=? AND kind='message'))
    ORDER BY m.id DESC LIMIT ?`).all(u.id,u.id,u.id,u.id,u.id,u.id,before,before,u.id,u.id,limit+1);
  const hasMore = rows.length>limit; if(hasMore) rows.length=limit;
  const unreadRows = db.prepare(`SELECT sender_id, COUNT(*) c FROM messages
    WHERE recipient_id=? AND is_read=0
      AND id NOT IN (SELECT message_id FROM hidden_messages WHERE user_id=?)
      AND id NOT IN (SELECT item_id FROM favorites WHERE user_id=? AND kind='message')
    GROUP BY sender_id`).all(u.id,u.id,u.id);
  const unreadBy = Object.fromEntries(unreadRows.map(r=>[r.sender_id,r.c]));
  const convs = rows.map(r=>({ user:{ id:r.other_id, username:r.other_name },
    lastBody:r.body, lastAt:r.created_at, unread: unreadBy[r.other_id]||0 }));
  convs.sort((a,b)=>(b.unread>0)-(a.unread>0) || b.lastAt-a.lastAt);
  sendJson(res,200,{ hasMore, nextBefore:hasMore?rows[rows.length-1].id:null, conversations: convs });
});
/* حذف رسائل مختارة بتحديد اللاعب: تُخفى عنه وحده وتبقى عند الطرف الآخر،
   ولا تُحذف أي رسالة تلقائيًا أو عند إعادة الدخول/التحديث */
route('POST','/api/messages/delete', async (req,res)=>{
  const u = requireUser(req); const body = await readBody(req);
  const ids=[...new Set((Array.isArray(body.ids)?body.ids:[]).map(Number).filter(n=>Number.isInteger(n)&&n>0))].slice(0,100);
  let deleted=0;
  for(const id of ids){
    const m=db.prepare('SELECT id FROM messages WHERE id=? AND (sender_id=? OR recipient_id=? OR recipient_id IS NULL)')
      .get(id,u.id,u.id);
    if(m)deleted+=db.prepare('INSERT OR IGNORE INTO hidden_messages(user_id,message_id) VALUES(?,?)').run(u.id,id).changes;
  }
  sendJson(res,200,{ ok:true, deleted });
});
/* حذف محادثات خاصة محددة بعلامة صح: تُخفى رسائلها عن صاحبها وحده
   وتبقى عند الطرف الآخر وفي المفضلة، وغير المحدد يبقى كما هو */
route('POST','/api/conversations/delete', async (req,res)=>{
  const u=requireUser(req); const body=await readBody(req);
  const userIds=[...new Set((Array.isArray(body.userIds)?body.userIds:[]).map(Number)
    .filter(n=>Number.isInteger(n)&&n>0&&n!==u.id))].slice(0,100);
  let deleted=0,conversations=0;
  for(const otherId of userIds){
    const msgs=db.prepare(`SELECT id FROM messages
      WHERE (sender_id=? AND recipient_id=?) OR (sender_id=? AND recipient_id=?)`)
      .all(u.id,otherId,otherId,u.id);
    let n=0;
    for(const m of msgs)
      n+=db.prepare('INSERT OR IGNORE INTO hidden_messages(user_id,message_id) VALUES(?,?)').run(u.id,m.id).changes;
    if(msgs.length)conversations++;
    deleted+=n;
  }
  sendJson(res,200,{ok:true,deleted,conversations});
});
/* ---------- المفضلة: نقل/إرجاع/حذف بتحديد فردي أو جماعي ---------- */
function favOwned(u,kind,id){
  if(kind==='notification')return !!db.prepare('SELECT id FROM notifications WHERE id=? AND user_id=?').get(id,u.id);
  if(kind==='message')return !!db.prepare(`SELECT id FROM messages WHERE id=?
    AND (sender_id=? OR recipient_id=? OR recipient_id IS NULL)`).get(id,u.id,u.id);
  if(kind==='battle'){const c=getCityByUser(u.id);
    return !!c&&!!db.prepare('SELECT id FROM battles WHERE id=? AND (attacker_city=? OR defender_city=?)')
      .get(id,c.id,c.id);}
  return false;
}
function favItems(body){
  const out=[];
  if(Array.isArray(body.items))for(const it of body.items){
    const kind=String(it?.kind||''),id=Number(it?.id);
    if(['message','battle','notification'].includes(kind)&&Number.isInteger(id)&&id>0)out.push({kind,id});}
  const kind=String(body.kind||'');
  if(['message','battle','notification'].includes(kind)&&Array.isArray(body.ids))
    for(const raw of body.ids){const id=Number(raw);
      if(Number.isInteger(id)&&id>0)out.push({kind,id});}
  return [...new Map(out.map(x=>[x.kind+':'+x.id,x])).values()].slice(0,100);
}
route('POST','/api/favorites/move', async (req,res)=>{
  const u=requireUser(req);const body=await readBody(req);let moved=0;
  for(const {kind,id} of favItems(body))if(favOwned(u,kind,id))
    moved+=db.prepare('INSERT OR IGNORE INTO favorites(user_id,kind,item_id,created_at) VALUES(?,?,?,?)')
      .run(u.id,kind,id,now()).changes;
  sendJson(res,200,{ok:true,moved});
});
route('POST','/api/favorites/return', async (req,res)=>{
  const u=requireUser(req);const body=await readBody(req);let returned=0;
  for(const {kind,id} of favItems(body))
    returned+=db.prepare('DELETE FROM favorites WHERE user_id=? AND kind=? AND item_id=?')
      .run(u.id,kind,id).changes;
  sendJson(res,200,{ok:true,returned});
});
route('POST','/api/favorites/delete', async (req,res)=>{
  const u=requireUser(req);const body=await readBody(req);let deleted=0;
  for(const {kind,id} of favItems(body)){
    const was=db.prepare('DELETE FROM favorites WHERE user_id=? AND kind=? AND item_id=?')
      .run(u.id,kind,id).changes;
    if(!was)continue;deleted++;
    if(kind==='notification')db.prepare('DELETE FROM notifications WHERE id=? AND user_id=?').run(id,u.id);
    else if(kind==='battle')db.prepare('INSERT OR IGNORE INTO hidden_battles(user_id,battle_id) VALUES(?,?)').run(u.id,id);
    else db.prepare('INSERT OR IGNORE INTO hidden_messages(user_id,message_id) VALUES(?,?)').run(u.id,id);
  }
  sendJson(res,200,{ok:true,deleted});
});
route('POST','/api/messages/read', async (req,res)=>{
  const u=requireUser(req);const body=await readBody(req);const id=Number(body.id);
  if(Number.isInteger(id)&&id>0)
    db.prepare('UPDATE messages SET is_read=1 WHERE id=? AND recipient_id=?').run(id,u.id);
  sendJson(res,200,{ok:true});
});
route('GET','/api/favorites', async (req,res,params,query)=>{
  const u=requireUser(req);const city=getCityByUser(u.id);
  const limit=Math.min(100,Math.max(1,Number(query.get('limit')||50)));
  const before=Math.max(0,Number(query.get('before')||0));
  const total=db.prepare('SELECT COUNT(*) c FROM favorites WHERE user_id=?').get(u.id).c;
  const favs=db.prepare(`SELECT * FROM favorites WHERE user_id=? AND (?=0 OR id<?)
    ORDER BY id DESC LIMIT ?`).all(u.id,before,before,limit+1);
  const hasMore=favs.length>limit;if(hasMore)favs.length=limit;
  const items=[];
  for(const f of favs){
    if(f.kind==='notification'){
      const n=db.prepare('SELECT * FROM notifications WHERE id=? AND user_id=?').get(f.item_id,u.id);
      if(n)items.push({favId:f.id,kind:f.kind,id:n.id,favAt:f.created_at,isNew:!n.is_read,
        notification:{id:n.id,text:n.text,textEn:n.text_en||'',kind:n.kind||'',createdAt:n.created_at,isRead:!!n.is_read}});
    }else if(f.kind==='battle'){
      const b=db.prepare(`SELECT b.*,a.name attacker_name,d.name defender_name FROM battles b
        JOIN cities a ON a.id=b.attacker_city JOIN cities d ON d.id=b.defender_city
        WHERE b.id=?`).get(f.item_id);
      if(b)items.push({favId:f.id,kind:f.kind,id:b.id,favAt:f.created_at,
        isNew:!db.prepare('SELECT battle_id FROM read_battles WHERE user_id=? AND battle_id=?').get(u.id,b.id),
        battle:{id:b.id,attacker:b.attacker_name,defender:b.defender_name,
          target:BUILDINGS[b.target_type]?.ar||b.target_type,targetEn:BUILDINGS[b.target_type]?.en||b.target_type,
          part:PARTS[b.part]?.ar||b.part,partEn:PARTS[b.part]?.en||b.part,partKey:b.part,
          damage:b.damage,loot:b.loot,detail:b.detail,detailEn:b.detail_en||'',createdAt:b.created_at,
          mode:b.mode||'missile',report:(()=>{try{return JSON.parse(b.report||'{}')}catch{return {}}})(),
          mine:city?b.attacker_city===city.id:false}});
    }else{
      const m=db.prepare(`SELECT m.*,us.username sender_name,COALESCE(c.xp,0) sender_xp
        FROM messages m JOIN users us ON us.id=m.sender_id
        LEFT JOIN cities c ON c.user_id=us.id WHERE m.id=?`).get(f.item_id);
      if(m)items.push({favId:f.id,kind:f.kind,id:m.id,favAt:f.created_at,
        isNew:m.recipient_id===u.id&&!m.is_read,message:msgView(m)});
    }
  }
  sendJson(res,200,{total,hasMore,nextBefore:hasMore?favs[favs.length-1].id:null,items});
});
route('POST','/api/messages', async (req,res)=>{
  const u = requireUser(req); const body = await readBody(req);
  if (u.muted_until > now()) throw new HttpError(403,'أنت مكتوم من المحادثة مؤقتًا','muted');
  if (!rateLimit(`chat:${u.id}`, 20, 60e3)) throw new HttpError(429,'رسائل كثيرة، انتظر قليلًا','rate_limited');
  const text = cleanText(body.body, 500); if (!text) throw new HttpError(400,'الرسالة فارغة','message_empty');
  const recipientId = body.recipientId ? Number(body.recipientId) : null;
  if (recipientId) {
    if (recipientId === u.id) throw new HttpError(400,'لا تراسل نفسك','message_self');
    if (!db.prepare('SELECT id FROM users WHERE id=?').get(recipientId)) throw new HttpError(404,'المستخدم غير موجود','user_not_found');
  }
  const r = db.prepare('INSERT INTO messages(sender_id,recipient_id,body,created_at,is_read) VALUES(?,?,?,?,?)').run(u.id, recipientId, text, now(), recipientId?0:1);
  const myXp = db.prepare('SELECT xp FROM cities WHERE user_id=?').get(u.id)?.xp || 0;
  const rk = rankOf(myXp);
  const msg = { id:Number(r.lastInsertRowid), senderId:u.id, sender:u.username,
    senderRankAr:rk.ar, senderRankEn:rk.en, senderRankIcon:rk.icon,
    recipientId, body:text, createdAt:now() };
  if (recipientId) { sseSend(recipientId,'message',msg); sseSend(u.id,'message',msg); }
  else sseBroadcast('message', msg);
  sendJson(res,201,{ message: msg });
});
route('GET','/api/players', async (req,res,params,query)=>{
  const u = requireUser(req);
  const q = cleanText(query.get('q')||'',40);
  const rows = db.prepare(`SELECT us.id, us.username, c.name city_name FROM users us LEFT JOIN cities c ON c.user_id=us.id
    WHERE us.id<>? AND (?='' OR us.username LIKE ? OR c.name LIKE ?) ORDER BY us.username LIMIT 50`).all(u.id,q,`%${q}%`,`%${q}%`);
  sendJson(res,200,{ players: rows.map(r=>({ id:r.id, username:r.username, cityName:r.city_name })) });
});

/* ---------- المتجر ---------- */
route('GET','/api/shop', async (req,res)=>{
  const u = requireUser(req); const links = paymentLinks(); const cfg = packConfig();
  const city = getCityByUser(u.id);
  const inv = city ? packInventory(city.id) : {};
  sendJson(res,200,{ packs: PACKS.map(p=>({ ...p, paymentUrl: links[p.id]||null })),
    gamePacks: Object.values(cfg.packs).map(p=>({ ...p, owned: inv[p.id]||0 })),
    restoreCooldownHours: cfg.restoreCooldownHours, relocateCooldownHours: cfg.relocateCooldownHours, snapshotMaxAgeDays: cfg.snapshotMaxAgeDays,
    instantRatePerHour: cfg.instantRatePerHour, productionDiscountPct: cfg.productionDiscountPct,
    resourcePrices: cfg.resourcePrices,
    /* 3.6.66 بطلب وليد: اللقطة مخفية لا تُعرض في المتجر، وتؤخذ تلقائيًا قبل الهجوم */
    note:'الرصيد افتراضي داخل اللعبة. الدفع الحقيقي غير مفعّل حتى يضع المالك روابط بوابة دفع رسمية، ومنح الرصيد تلقائيًا يحتاج Webhook.',
    noteEn:'Balance is virtual in-game credit. Real payments stay disabled until the owner adds official payment-gateway links; automatic crediting after payment requires a webhook.' });
});

/* شراء باقة بالريال الافتراضي — تُضاف للمخزون وتُستهلك مرة واحدة عند الاستخدام.
   الشراء والاستخدام مسموحان أثناء حمامة السلام (لا يكسرها ولا يلغيها). */
route('POST','/api/city/packs/buy', async (req,res)=>{
  const { u, city } = myCity(req); const body = await readBody(req);
  const idemKey = cleanText(req.headers['idempotency-key']||'', 80);
  if (idemKey) {
    const prev = db.prepare('SELECT response FROM idempotency WHERE user_id=? AND key=?').get(u.id, idemKey);
    if (prev) return sendJson(res,200,JSON.parse(prev.response));
  }
  const packId = String(body.packId||''); const cfg = packConfig(); const pack = cfg.packs[packId];
  if (!pack) throw new HttpError(400,'باقة غير معروفة','pack_unknown');
  if (!pack.enabled) throw new HttpError(403,'هذه الباقة غير مفعّلة حاليًا','pack_disabled');
  const result = tx(()=>{
    const fresh = db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
    if (fresh.treasury < pack.price)
      throw new HttpError(400,`رصيدك لا يكفي، سعر الباقة ${pack.price.toLocaleString('ar-SA')} ريال افتراضي`,
        'insufficient_funds',{cost:pack.price});
    db.prepare('UPDATE cities SET treasury=treasury-? WHERE id=?').run(pack.price, city.id);
    db.prepare(`INSERT INTO city_pack_inventory(city_id,pack_id,count) VALUES(?,?,1)
      ON CONFLICT(city_id,pack_id) DO UPDATE SET count=count+1`).run(city.id, packId);
    db.prepare('INSERT INTO pack_log(city_id,pack_id,action,price,created_at) VALUES(?,?,?,?,?)')
      .run(city.id, packId, 'buy', pack.price, now());
    return db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
  });
  const response = { ok:true, packId, price:pack.price, city: cityView(result,{full:true}) };
  if (idemKey) db.prepare('INSERT OR IGNORE INTO idempotency(user_id,key,response,created_at) VALUES(?,?,?,?)')
    .run(u.id, idemKey, JSON.stringify(response), now());
  sendJson(res,200,response);
});
function consumePack(cityId, packId){
  const row = db.prepare('SELECT count FROM city_pack_inventory WHERE city_id=? AND pack_id=?').get(cityId, packId);
  if (!row || row.count < 1) throw new HttpError(409,'لا تملك هذه الباقة، اشترها أولًا من المتجر','pack_required');
  db.prepare('UPDATE city_pack_inventory SET count=count-1 WHERE city_id=? AND pack_id=?').run(cityId, packId);
}
route('POST','/api/city/snapshot', async (req,res)=>{
  const { u, city } = myCity(req);
  if (!rateLimit(`snapshot:${u.id}`, 6, 3600e3)) throw new HttpError(429,'لقطات يدوية كثيرة، انتظر','rate_limited');
  const id = captureSnapshot(city, 'manual');
  sendJson(res,201,{ ok:true, snapshotId:id, city: cityView(city,{full:true}) });
});
route('GET','/api/city/snapshots', async (req,res)=>{
  const { city } = myCity(req);
  sendJson(res,200,{ snapshots: snapshotsOf(city.id, packConfig()) });
});
function restoreChecks(city, snapshotId, pack){
  const cfg = packConfig();
  /* 3.6.66 بطلب وليد: اللقطة مخفية وتؤخذ تلقائيًا قبل الهجوم على المدينة (pre_attack في resolveAttack)؛
     الاستعادة بباقة دون اختيار لقطة: أحدث لقطة قبل-هجوم غير مستخدمة وصالحة، وإلا أحدث لقطة صالحة */
  let snap = Number(snapshotId) ? db.prepare('SELECT * FROM city_snapshots WHERE id=? AND city_id=?').get(Number(snapshotId), city.id) : null;
  if (!snap && !Number(snapshotId)) {
    const minCreated = now() - cfg.snapshotMaxAgeDays*86400e3;
    snap = db.prepare(`SELECT * FROM city_snapshots WHERE city_id=? AND NOT used_at AND created_at>=?
      ORDER BY CASE kind WHEN 'pre_attack' THEN 0 ELSE 1 END, id DESC LIMIT 1`).get(city.id, minCreated);
  }
  if (!snap) throw new HttpError(404,'لا استعادة متاحة بعد — تُحفظ تلقائيًا قبل أي هجوم على مدينتك','snapshot_not_found');
  if (snap.used_at) throw new HttpError(409,'استُخدمت هذه اللقطة في استعادة سابقة ولا يمكن تكرارها','snapshot_used');
  if (now()-snap.created_at > cfg.snapshotMaxAgeDays*86400e3)
    throw new HttpError(409,`انتهت صلاحية اللقطة (أقدم من ${cfg.snapshotMaxAgeDays} أيام)`,'snapshot_expired',{days:cfg.snapshotMaxAgeDays});
  const cooldownUntil = (city.last_restore_at||0) + cfg.restoreCooldownHours*3600e3;
  if (cooldownUntil > now())
    throw new HttpError(409,'الاستعادة في فترة تهدئة، انتظر حتى انتهائها','restore_cooldown',{until:cooldownUntil});
  return { cfg, snap };
}
route('POST','/api/city/restore/preview', async (req,res)=>{
  const { city } = myCity(req); const body = await readBody(req);
  const pack = packConfig().packs[String(body.packId||'')];
  if (!pack || pack.kind!=='restore') throw new HttpError(400,'باقة إعادة غير صالحة','pack_unknown');
  const { snap } = restoreChecks(city, body.snapshotId, pack);
  const plan = restorePlan(city, snap, pack.percent);
  sendJson(res,200,{ ok:true, percent:pack.percent, price:pack.price,
    integrityBefore:plan.integrityBefore, integrityAfter:plan.integrityAfter,
    hpBefore:plan.hpBefore, hpAfter:plan.hpAfter, hpSnapshot:plan.hpSnapshot,
    armyBefore:plan.armyBefore, armyAfter:plan.armyAfter,
    populationBefore:city.population, populationAfter:plan.population,
    hasBenefit:plan.hasBenefit, snapshot: snapshotView(snap, packConfig()) });
});
route('POST','/api/city/restore', async (req,res)=>{
  const { u, city } = myCity(req); const body = await readBody(req);
  const idemKey = cleanText(req.headers['idempotency-key']||'', 80);
  if (idemKey) {
    const prev = db.prepare('SELECT response FROM idempotency WHERE user_id=? AND key=?').get(u.id, idemKey);
    if (prev) return sendJson(res,200,JSON.parse(prev.response));
  }
  const packId = String(body.packId||''); const pack = packConfig().packs[packId];
  if (!pack || pack.kind!=='restore') throw new HttpError(400,'باقة إعادة غير صالحة','pack_unknown');
  if (!pack.enabled) throw new HttpError(403,'هذه الباقة غير مفعّلة حاليًا','pack_disabled');
  const outcome = tx(()=>{
    const fresh = db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
    const { snap } = restoreChecks(fresh, body.snapshotId, pack);
    consumePack(city.id, packId); // تُستهلك مرة واحدة فقط
    const plan = applyRestore(fresh, snap, packId, pack.percent);
    db.prepare('INSERT INTO pack_log(city_id,pack_id,action,price,snapshot_id,detail,created_at) VALUES(?,?,?,?,?,?,?)')
      .run(city.id, packId, 'restore', pack.price, snap.id,
        `integrity ${plan.integrityBefore}% -> ${plan.integrityAfter}%`, now());
    return { plan, snap };
  });
  notify(u.id, `🏙️ استعدت مدينتك بباقة ${pack.percent}٪: السلامة من ${outcome.plan.integrityBefore}٪ إلى ${outcome.plan.integrityAfter}٪ مما كانت عليه قبل القصف (الخزينة لا تُستعاد).`,
    `🏙️ You restored your city with the ${pack.percent}% pack: integrity ${outcome.plan.integrityBefore}% → ${outcome.plan.integrityAfter}% of its pre-attack state (treasury is not restored).`);
  const response = { ok:true, packId, percent:pack.percent,
    integrityBefore:outcome.plan.integrityBefore, integrityAfter:outcome.plan.integrityAfter,
    hpBefore:outcome.plan.hpBefore, hpAfter:outcome.plan.hpAfter,
    city: cityView(db.prepare('SELECT * FROM cities WHERE id=?').get(city.id),{full:true}) };
  if (idemKey) db.prepare('INSERT OR IGNORE INTO idempotency(user_id,key,response,created_at) VALUES(?,?,?,?)')
    .run(u.id, idemKey, JSON.stringify(response), now());
  sendJson(res,200,response);
});
/* استخدام باقات الإصلاح/الإمداد/المعنويات (باقات الإعادة عبر /api/city/restore) */
route('POST','/api/city/packs/use', async (req,res)=>{
  const { u, city } = myCity(req); const body = await readBody(req);
  const idemKey = cleanText(req.headers['idempotency-key']||'', 80);
  if (idemKey) {
    const prev = db.prepare('SELECT response FROM idempotency WHERE user_id=? AND key=?').get(u.id, idemKey);
    if (prev) return sendJson(res,200,JSON.parse(prev.response));
  }
  const packId = String(body.packId||''); const pack = packConfig().packs[packId];
  if (!pack || ['restore','relocate','relocate_advanced','relocate_random','speedup','rename','theme','base'].includes(pack.kind)) throw new HttpError(400,'باقة غير صالحة هنا','pack_unknown');
  const result = tx(()=>{
    consumePack(city.id, packId);
    if (pack.kind==='repair') {
      const b = buildingsOf(city.id);
      for (const t of Object.keys(BUILDINGS)) if (b[t].level && b[t].hp < b[t].maxHp)
        db.prepare('UPDATE buildings SET hp=? WHERE city_id=? AND type=?')
          .run(b[t].hp + Math.ceil((b[t].maxHp-b[t].hp)*pack.percent/100), city.id, t);
    } else if (pack.kind==='supply') {
      db.prepare('UPDATE cities SET fuel=MIN(1000,fuel+100), ammo=MIN(1000,ammo+100) WHERE id=?').run(city.id);
    } else if (pack.kind==='morale') {
      db.prepare('UPDATE cities SET morale=MIN(100,morale+25) WHERE id=?').run(city.id);
    } else if (pack.kind==='dove') {
      const fresh = db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
      const until = Math.max(now(), fresh.peace_until||0) + 24*3600e3;
      db.prepare('UPDATE cities SET peace_until=? WHERE id=?').run(until, city.id);
    } else if (pack.kind==='resource_boost') {
      const meta=GAME_PACKS[packId]; if(!meta?.resource) throw new HttpError(400,'بطاقة مورد غير صالحة','boost_invalid');
      const kind='res_'+meta.resource;
      const cur=db.prepare('SELECT * FROM city_boosts WHERE city_id=? AND kind=?').get(city.id,kind);
      const base=Math.max(now(), cur?.expires_at||0);
      const pct=Math.max(cur&&cur.expires_at>now()?cur.percent:0, meta.percent);
      db.prepare(`INSERT INTO city_boosts(city_id,kind,percent,expires_at) VALUES(?,?,?,?)
        ON CONFLICT(city_id,kind) DO UPDATE SET percent=excluded.percent, expires_at=excluded.expires_at`)
        .run(city.id, kind, pct, base + meta.days*86400e3);
    } else if (pack.kind==='boost') {
      const opt = BOOSTS[GAME_PACKS[packId]?.boost]; if (!opt) throw new HttpError(400,'تعزيز غير صالح','boost_invalid');
      db.prepare(`INSERT INTO city_boosts(city_id,kind,percent,expires_at) VALUES(?,?,?,?)
        ON CONFLICT(city_id,kind) DO UPDATE SET percent=excluded.percent, expires_at=excluded.expires_at`)
        .run(city.id, opt.kind, opt.percent, now()+opt.hours*3600e3);
    }
    db.prepare('INSERT INTO pack_log(city_id,pack_id,action,price,created_at) VALUES(?,?,?,?,?)')
      .run(city.id, packId, 'use', pack.price, now());
    return db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
  });
  const response = { ok:true, packId, city: cityView(result,{full:true}) };
  if (idemKey) db.prepare('INSERT OR IGNORE INTO idempotency(user_id,key,response,created_at) VALUES(?,?,?,?)')
    .run(u.id, idemKey, JSON.stringify(response), now());
  sendJson(res,200,response);
});


/* ---------- بطاقة نقل المدينة ----------
   اللاعب يختار اتجاهًا (0-7) ومسافة بالكيلومتر؛ الخادم يحسب الإحداثيات الجديدة
   على خريطة 1000×1000 (10 وحدات = 1 كم)، ويستهلك البطاقة مرة واحدة،
   مع فترة تهدئة يضبطها المالك. النقل مسموح أثناء حمامة السلام ولا يلغيها. */
const RELOCATE_DIRS = [[0,-1],[1,-1],[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1]];
function relocatePlan(city, body){
  const mode = ['advanced','random'].includes(String(body.mode||'')) ? String(body.mode) : 'direction';
  const from = ensurePosition(city);
  let to, dir = Number(body.direction), km = Number(body.distanceKm);
  if (mode==='advanced') {
    const x=Number(body.x), y=Number(body.y);
    if (!(x>=0&&x<=WORLD_W&&y>=0&&y<=WORLD_H))
      throw new HttpError(400,'اضغط على الكرة الأرضية لاختيار مكان النقل','relocate_invalid');
    to={x:Math.round(x),y:Math.round(y)};
    const rej = settleRejection(to.x, to.y);
    if (rej) throw settleCityError(rej);
    const nearCity = db.prepare('SELECT name FROM cities WHERE id<>? AND map_x IS NOT NULL AND ABS(map_x-?)<200 AND ABS(map_y-?)<200 LIMIT 1').get(city.id, to.x, to.y);
    if (nearCity) throw new HttpError(409, `هذا المكان قريب جدًا من «${nearCity.name}» — اختر مكانًا أبعد`, 'relocate_too_close');
  } else if (mode==='random') {
    const others0=db.prepare('SELECT map_x,map_y FROM cities WHERE id<>? AND map_x IS NOT NULL').all(city.id);
    to=null;
    for(let i=0;i<80&&!to;i++){
      const cand={x:Math.round(400+Math.random()*9200),y:Math.round(400+Math.random()*9200)};
      if(!isSettleableCell(cand.x,cand.y)) continue; /* لا قمة جبلية ولا محيط */
      if(distanceDirection(from,cand).distanceKm<1000) continue; /* خطوة ضخمة: 1000 كم على الأقل */
      if(others0.some(o=>distanceDirection({x:o.map_x,y:o.map_y},cand).distanceKm<500)) continue;
      to=cand;
    }
    if(!to) to={x:Math.round(1000+Math.random()*8000),y:Math.round(1000+Math.random()*8000)};
  } else {
    if (!Number.isInteger(dir) || dir<0 || dir>7 || !(km>=10 && km<=5000))
      throw new HttpError(400,'اختر اتجاهًا ومسافة نقل بخطوات ضخمة بين 10 و5000 كم','relocate_invalid');
    const norm=Math.hypot(RELOCATE_DIRS[dir][0], RELOCATE_DIRS[dir][1]);
    const cosLat=Math.max(.2,Math.cos((90-from.y/WORLD_H*180)*Math.PI/180));
    to = { x: Math.round(Math.max(0, Math.min(WORLD_W, from.x + RELOCATE_DIRS[dir][0]/norm*km/(4*cosLat)))),
               y: Math.round(Math.max(0, Math.min(WORLD_H, from.y + RELOCATE_DIRS[dir][1]/norm*km/2))) };
    if (!isSettleableCell(to.x, to.y)){
      /* الاتجاه مطلوب لكن الهدف جبل/ماء: امشِ على نفس الشعاع (أطول/أقصر) ثم حوله
         حتى تجد أرضًا صالحة — النقل بالاتجاه لا يفشل أبدًا بسبب جبل في الطريق */
      const dxv = to.x - from.x, dyv = to.y - from.y;
      let found = null;
      const scales = [1.15, 1.3, 1.5, 1.75, 2, 0.85, 0.7, 0.55];
      for (const sc of scales){
        const cand = { x: Math.round(Math.max(0, Math.min(WORLD_W, from.x + dxv * sc))),
                       y: Math.round(Math.max(0, Math.min(WORLD_H, from.y + dyv * sc))) };
        if (distanceDirection(from, cand).distanceKm < 10) continue;
        if (isSettleableCell(cand.x, cand.y)){ found = cand; break; }
      }
      if (!found){
        outer:
        for (const rad of [300, 700, 1200, 2000])
          for (let a = 0; a < 8; a++){
            const cand = { x: Math.round(Math.max(0, Math.min(WORLD_W, to.x + Math.cos(a * Math.PI / 4) * rad))),
                           y: Math.round(Math.max(0, Math.min(WORLD_H, to.y + Math.sin(a * Math.PI / 4) * rad))) };
            if (distanceDirection(from, cand).distanceKm < 10) continue;
            if (isSettleableCell(cand.x, cand.y)){ found = cand; break outer; }
          }
      }
      if (!found) throw new HttpError(400, 'لا توجد أرض صالحة للسكن في هذا الاتجاه — جرّب اتجاهًا آخر', 'relocate_unsettleable');
      to = found;
    }
  }
  const movedKm = distanceDirection(from,to).distanceKm;
  if (movedKm < 10)
    throw new HttpError(409,'الموقع الجديد قريب جدًا من موقعك الحالي، اختر مكانًا آخر','relocate_too_close');
  if (!Number.isInteger(dir)||dir<0||dir>7) {
    const ang=Math.atan2(to.y-from.y,to.x-from.x)*180/Math.PI;
    dir=((Math.round((ang+90)/45)%8)+8)%8;
  }
  const others = db.prepare('SELECT id,name,map_x,map_y FROM cities WHERE id<>? AND map_x IS NOT NULL').all(city.id);
  let nearest = null;
  for (const o of others) {
    const d = distanceDirection({x:o.map_x,y:o.map_y},to).distanceKm;
    if (!nearest || d < nearest.distanceKm) nearest = { name:o.name, distanceKm:d };
  }
  const cfg = packConfig();
  const packId = mode==='advanced'?'relocate_advanced':mode==='random'?'relocate_random':'relocate_card';
  return { mode, packId, from, to, direction:dir, requestedKm:km||movedKm, movedKm,
    directionAr: COMPASS[dir][0], directionEn: COMPASS[dir][1],
    nearestCity: nearest, underPeace: city.peace_until > now(),
    owned: packInventory(city.id)[packId] || 0,
    packPrice: cfg.packs[packId]?.price || 0, treasury: city.treasury,
    cooldownUntil: mode==='direction' ? (city.last_relocate_at||0) + cfg.relocateCooldownHours*3600e3 : 0, /* البطاقتان المدفوعتان الجديدتان بلا تهدئة */
    cooldownHours: cfg.relocateCooldownHours };
}
route('POST','/api/city/relocate/preview', async (req,res)=>{
  const { city } = myCity(req); const body = await readBody(req);
  sendJson(res,200,{ ok:true, ...relocatePlan(city, body) });
});
route('POST','/api/city/relocate', async (req,res)=>{
  const { u, city } = myCity(req); const body = await readBody(req);
  const idemKey = cleanText(req.headers['idempotency-key']||'', 80);
  if (idemKey) {
    const prev = db.prepare('SELECT response FROM idempotency WHERE user_id=? AND key=?').get(u.id, idemKey);
    if (prev) return sendJson(res,200,JSON.parse(prev.response));
  }
  const outcome = tx(()=>{
    const fresh = db.prepare('SELECT * FROM cities WHERE id=?').get(city.id);
    const plan = relocatePlan(fresh, body);
    const pack = packConfig().packs[plan.packId];
    if (!pack.enabled) throw new HttpError(403,'بطاقة النقل غير مفعّلة حاليًا','pack_disabled');
    if (plan.cooldownUntil > now())
      throw new HttpError(409,'نقل المدينة في فترة تهدئة، انتظر حتى انتهائها','relocate_cooldown',{until:plan.cooldownUntil});
    /* بطلب وليد: طلب شراء بطاقة النقل من نفس المكان يشتري وينقل فورًا
       في عملية واحدة ذرّية — لا متجر ولا خيارات أخرى، ولا شراء بلا نقل */
    let bought=false;
    if (body.buyIfNeeded && plan.mode==='advanced' && !(packInventory(city.id)[plan.packId]>0)) {
      if (fresh.treasury < pack.price)
        throw new HttpError(400,`رصيدك لا يكفي، سعر بطاقة النقل المتقدم ${pack.price.toLocaleString('ar-SA')} ريال افتراضي`,
          'insufficient_funds',{cost:pack.price});
      db.prepare('UPDATE cities SET treasury=treasury-? WHERE id=?').run(pack.price, city.id);
      db.prepare(`INSERT INTO city_pack_inventory(city_id,pack_id,count) VALUES(?,?,1)
        ON CONFLICT(city_id,pack_id) DO UPDATE SET count=count+1`).run(city.id, plan.packId);
      db.prepare('INSERT INTO pack_log(city_id,pack_id,action,price,detail,created_at) VALUES(?,?,?,?,?,?)')
        .run(city.id, plan.packId, 'buy', pack.price, 'buy-and-relocate-instant', now());
      bought=true;
    }
    consumePack(city.id, plan.packId); // تُستهلك مرة واحدة فقط
    db.prepare('UPDATE cities SET map_x=?, map_y=?, last_relocate_at=? WHERE id=?')
      .run(plan.to.x, plan.to.y, now(), city.id);
    db.prepare('INSERT INTO pack_log(city_id,pack_id,action,price,detail,created_at) VALUES(?,?,?,?,?,?)')
      .run(city.id, plan.packId, 'use', pack.price,
        `relocate ${plan.mode} (${plan.from.x},${plan.from.y}) -> (${plan.to.x},${plan.to.y}) ${plan.movedKm}km ${plan.directionEn}`, now());
    return {...plan, bought, packPrice: pack.price};
  });
  notify(u.id, `🗺️ نقلت مدينتك ${outcome.movedKm} كم باتجاه ${outcome.directionAr} إلى موقع جديد على خريطة الحرب.`,
    `🗺️ You moved your city ${outcome.movedKm} km ${outcome.directionEn} to a new spot on the war map.`);
  const response = { ok:true, ...outcome,
    city: cityView(db.prepare('SELECT * FROM cities WHERE id=?').get(city.id),{full:true}) };
  if (idemKey) db.prepare('INSERT OR IGNORE INTO idempotency(user_id,key,response,created_at) VALUES(?,?,?,?)')
    .run(u.id, idemKey, JSON.stringify(response), now());
  sendJson(res,200,response);
});

/* ---------- لوحة المالك ---------- */
route('GET','/api/owner/stats', async (req,res)=>{
  requireOwner(req);
  const one = sql => db.prepare(sql).get().c;
  sendJson(res,200,{ stats:{
    users: one('SELECT COUNT(*) c FROM users'), cities: one('SELECT COUNT(*) c FROM cities'),
    messages: one('SELECT COUNT(*) c FROM messages'), battles: one('SELECT COUNT(*) c FROM battles'),
    banned: db.prepare('SELECT COUNT(*) c FROM users WHERE banned_until>?').get(now()).c,
    online: sseClients.size,
    treasuryTotal: db.prepare('SELECT COALESCE(SUM(treasury),0) c FROM cities').get().c,
  }});
});
route('GET','/api/owner/users', async (req,res,params,query)=>{
  requireOwner(req);
  const limit = Math.min(100, Math.max(1, Number(query.get('limit')||50)));
  const offset = Math.max(0, Number(query.get('offset')||0));
  const q = cleanText(query.get('q')||'',40);
  const onlyBanned = query.get('banned')==='1';
  const rows = db.prepare(`SELECT us.*, c.id city_id, c.name city_name, c.treasury, c.population FROM users us
    LEFT JOIN cities c ON c.user_id=us.id
    WHERE (?='' OR us.username LIKE ? OR c.name LIKE ?) AND (?=0 OR us.banned_until>?)
    ORDER BY us.id DESC LIMIT ? OFFSET ?`).all(q,`%${q}%`,`%${q}%`, onlyBanned?1:0, now(), limit, offset);
  sendJson(res,200,{ users: rows.map(r=>({ id:r.id, username:r.username, role:r.role, cityId:r.city_id, cityName:r.city_name,
    treasury:r.treasury, population:r.population, bannedUntil:r.banned_until, banReason:r.ban_reason,
    mutedUntil:r.muted_until, createdAt:r.created_at, online: sseClients.has(r.id),
    lockedUntil:r.locked_until||0, failedLogins:r.failed_logins||0,
    mustChangePassword:!!r.must_change_password, isNpc:!!r.is_npc })) });
});

/* تغيير كلمة المرور (إلزامي بعد كلمة مؤقتة من المالك، ومتاح لأي لاعب) */
route('POST','/api/auth/change-password', async (req,res)=>{
  const user=requireUser(req); const body=await readBody(req);
  const fresh=db.prepare('SELECT * FROM users WHERE id=?').get(user.id);
  const current=String(body.currentPassword||''), next=String(body.newPassword||'');
  if(!(await verifyPassword(current,fresh.pass_hash)))
    throw new HttpError(401,'كلمة المرور الحالية غير صحيحة','password_invalid');
  if(next.length<10||next.length>128)
    throw new HttpError(400,'كلمة المرور الجديدة 10-128 حرفًا','password_invalid');
  if(next===current)
    throw new HttpError(400,'اختر كلمة جديدة مختلفة عن المؤقتة','password_same');
  const hash=await hashPassword(next);
  tx(()=>{
    db.prepare(`UPDATE users SET pass_hash=?,must_change_password=0,
      temp_password_expires_at=0,failed_logins=0,locked_until=0,
      session_epoch=COALESCE(session_epoch,0)+1 WHERE id=?`).run(hash,user.id);
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id);
  });
  securityEvent(user.id,'password_changed',fresh.must_change_password?'after_temp':'voluntary');
  notify(user.id,'🔑 غيّرت كلمة مرورك بنجاح. إن لم تكن أنت فتواصل مع المالك فورًا.',
    '🔑 Your password was changed. If this was not you, contact the owner immediately.',
    {kind:'security'});
  startSession(res,user.id,true);
  sendJson(res,200,{ok:true,user:publicUser({...fresh,must_change_password:0})});
});
/* فك قلعة/حساب من لوحة المالك: فك القفل، أو كلمة مؤقتة لمن نسي كلمته.
   الكلمة المؤقتة تُعرض للمالك مرة واحدة فقط ليوصلها للاعب خارج اللعبة،
   ولا تُحفظ نصيًا ولا تدخل التدقيق/الإشعار، وتنتهي بعد 24 ساعة ويُلزم
   اللاعب بتغييرها عند أول دخول. لا تُمس كلمة المالك ولا حسابات NPC،
   ولا يُلغى التحقق بخطوتين للاعب. */
route('POST','/api/owner/unlock-account', async (req,res)=>{
  const owner=requireOwner(req); requireFreshReauth(req);
  const body=await readBody(req);
  if(!rateLimit(`owner-unlock:${owner.id}`,20,3600e3))
    throw new HttpError(429,'عمليات فك حساب كثيرة، انتظر قليلًا','rate_limited');
  const userId=Number(body.userId), mode=String(body.mode||'unlock');
  const reason=cleanText(body.reason||'',300);
  if(!['unlock','reset'].includes(mode))
    throw new HttpError(400,'نوع عملية غير صالح (unlock/reset)','unlock_mode_invalid');
  const target=db.prepare('SELECT * FROM users WHERE id=?').get(userId);
  if(!target)throw new HttpError(404,'المستخدم غير موجود','user_not_found');
  if(target.role==='owner')
    throw new HttpError(400,'لا يمكن فك/إعادة تعيين حساب المالك من هنا','cannot_reset_owner');
  if(target.is_npc)
    throw new HttpError(400,'حساب مدينة ذكية لا يحتاج فكًا','cannot_reset_npc');
  const city=getCityByUser(target.id);
  if(mode==='unlock'){
    tx(()=>{
      db.prepare('UPDATE users SET failed_logins=0,locked_until=0 WHERE id=?').run(target.id);
      auditOwner(owner,target.id,city?.id||null,'unlock_account',
        {username:target.username},reason);
    });
    securityEvent(target.id,'account_unlocked_by_owner');
    notify(target.id,'🔓 فكّ المالك قفل حسابك — تستطيع الدخول الآن بكلمتك.',
      '🔓 The owner unlocked your account — you can sign in now with your password.',
      {kind:'security'});
    return sendJson(res,200,{ok:true,mode,username:target.username});
  }
  const charset='ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const pick=n=>Array.from({length:n},()=>charset[crypto.randomInt(charset.length)]).join('');
  const tempPassword=`Sots-${pick(5)}-${pick(5)}`;
  const expiresAt=now()+24*3600e3;
  const hash=await hashPassword(tempPassword);
  tx(()=>{
    db.prepare(`UPDATE users SET pass_hash=?,must_change_password=1,
      temp_password_expires_at=?,failed_logins=0,locked_until=0,
      login_code_hash='',login_code_expires=0,login_code_attempts=0,
      session_epoch=COALESCE(session_epoch,0)+1 WHERE id=?`).run(hash,expiresAt,target.id);
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(target.id);
    auditOwner(owner,target.id,city?.id||null,'reset_password',
      {username:target.username,tempExpiresAt:expiresAt,mustChangePassword:true},reason);
  });
  securityEvent(target.id,'password_reset_by_owner');
  notify(target.id,'🔑 أعاد المالك تعيين كلمة مرورك بكلمة مؤقتة — غيّرها فور دخولك. إن لم تطلب ذلك فتواصل مع المالك.',
    '🔑 The owner reset your password with a temporary one — change it as soon as you sign in. If you did not ask for this, contact the owner.',
    {kind:'security'});
  sendJson(res,200,{ok:true,mode,username:target.username,tempPassword,expiresAt,
    noteAr:'تظهر الكلمة المؤقتة مرة واحدة فقط — أوصلها للاعب خارج اللعبة. تنتهي بعد 24 ساعة وسيُلزم بتغييرها عند أول دخول.'});
});
route('POST','/api/owner/ban', async (req,res)=>{
  const owner = requireOwner(req); const body = await readBody(req);
  const userId = Number(body.userId), duration = String(body.duration||''), reason = cleanText(body.reason||'',200);
  if (!BAN_DURATIONS[duration]) throw new HttpError(400,'مدة حظر غير صالحة (10m/1h/1d/2d/forever)','ban_duration_invalid');
  const target = db.prepare('SELECT * FROM users WHERE id=?').get(userId);
  if (!target) throw new HttpError(404,'المستخدم غير موجود','user_not_found');
  if (target.role==='owner') throw new HttpError(400,'لا يمكن حظر المالك','cannot_ban_owner');
  const until = now() + BAN_DURATIONS[duration];
  tx(()=>{
    db.prepare('UPDATE users SET banned_until=?, ban_reason=? WHERE id=?').run(until, reason, userId);
    db.prepare('INSERT INTO ban_log(user_id,actor_id,action,reason,until_at,created_at) VALUES(?,?,?,?,?,?)')
      .run(userId, owner.id, 'ban', reason, until, now());
  });
  sseSend(userId,'banned',{ until, reason });
  sendJson(res,200,{ ok:true, bannedUntil:until });
});
route('POST','/api/owner/unban', async (req,res)=>{
  const owner = requireOwner(req); const body = await readBody(req);
  const userId = Number(body.userId);
  tx(()=>{
    db.prepare("UPDATE users SET banned_until=0, ban_reason='' WHERE id=?").run(userId);
    db.prepare('INSERT INTO ban_log(user_id,actor_id,action,created_at) VALUES(?,?,?,?)').run(userId, owner.id, 'unban', now());
  });
  sseSend(userId,'unbanned',{});
  sendJson(res,200,{ ok:true });
});
route('POST','/api/owner/mute', async (req,res)=>{
  requireOwner(req); const body = await readBody(req);
  const userId = Number(body.userId), minutes = Math.min(10080, Math.max(0, Number(body.minutes||0)));
  db.prepare('UPDATE users SET muted_until=? WHERE id=?').run(minutes? now()+minutes*60e3 : 0, userId);
  sendJson(res,200,{ ok:true, mutedUntil: minutes? now()+minutes*60e3 : 0 });
});
route('GET','/api/owner/payment-links', async (req,res)=>{
  requireOwner(req); sendJson(res,200,{ packs: PACKS, links: paymentLinks() });
});
route('POST','/api/owner/payment-links', async (req,res)=>{
  requireOwner(req); const body = await readBody(req);
  const links = {};
  for (const p of PACKS) {
    const v = cleanText(body.links?.[p.id]||'', 500);
    if (!v) continue;
    let url; try { url = new URL(v); } catch { throw new HttpError(400,`رابط غير صالح لحزمة ${p.ar}`,'payment_link_invalid',{pack:p.id}); }
    if (url.protocol !== 'https:') throw new HttpError(400,'روابط الدفع يجب أن تكون https من بوابة دفع رسمية','payment_https_required');
    links[p.id] = url.toString();
  }
  db.prepare("INSERT INTO settings(key,value) VALUES('payment_links',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
    .run(JSON.stringify(links));
  sendJson(res,200,{ ok:true, links });
});
route('GET','/api/owner/packs', async (req,res)=>{
  requireOwner(req); sendJson(res,200,{ config: packConfig() });
});
route('POST','/api/owner/packs', async (req,res)=>{
  requireOwner(req); const body = await readBody(req);
  const packs = {}; const current = packConfig().packs;
  for (const id of Object.keys(GAME_PACKS)) {
    const s = body.packs?.[id] || {};
    const price = s.price==null ? current[id].price : Math.floor(Number(s.price));
    if (!(price>=0 && price<=10000000)) throw new HttpError(400,'سعر باقة غير صالح (0 إلى 10 ملايين ريال)','pack_price_invalid',{pack:id});
    packs[id] = { price, ar:cleanText(s.ar||'',60), en:cleanText(s.en||'',60),
      descAr:cleanText(s.descAr||'',160), descEn:cleanText(s.descEn||'',160), enabled:s.enabled==null?current[id].enabled:s.enabled!==false };
  }
  const cooldown = Number(body.restoreCooldownHours), maxAge = Number(body.snapshotMaxAgeDays);
  const relocCooldown = body.relocateCooldownHours==null ? packConfig().relocateCooldownHours : Number(body.relocateCooldownHours);
  if (!(cooldown>=0 && cooldown<=720)) throw new HttpError(400,'فترة التهدئة 0-720 ساعة','cooldown_invalid');
  if (!(relocCooldown>=0 && relocCooldown<=720)) throw new HttpError(400,'فترة تهدئة النقل 0-720 ساعة','cooldown_invalid');
  if (!(maxAge>=1 && maxAge<=90)) throw new HttpError(400,'عمر اللقطة 1-90 يومًا','snapshot_age_invalid');
  const cfg = { packs, restoreCooldownHours:cooldown, relocateCooldownHours:relocCooldown, snapshotMaxAgeDays:maxAge,
      readinessMinutes: Math.min(1440, Math.max(1, Number(body.readinessMinutes ?? packConfig().readinessMinutes))),
      readinessCost: Math.min(1000000, Math.max(0, Number(body.readinessCost ?? packConfig().readinessCost))),
      instantRatePerHour: Math.min(100000, Math.max(0, Number(body.instantRatePerHour ?? packConfig().instantRatePerHour))),
      productionDiscountPct: Math.min(90, Math.max(0, Number(body.productionDiscountPct ?? packConfig().productionDiscountPct))),
      resourcePrices: Object.fromEntries(RESOURCE_KEYS.map(k=>[k,
        Math.min(1000000,Math.max(0,Number(body.resourcePrices?.[k] ?? packConfig().resourcePrices[k])))])) };
  db.prepare("INSERT INTO settings(key,value) VALUES('pack_config',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
    .run(JSON.stringify(cfg));
  sendJson(res,200,{ ok:true, config: packConfig() });
});
route('DELETE','/api/owner/messages/:id', async (req,res,params)=>{
  requireOwner(req);
  db.prepare('DELETE FROM messages WHERE id=?').run(Number(params.id));
  sseBroadcast('message_deleted',{ id:Number(params.id) });
  sendJson(res,200,{ ok:true });
});

/* SSE endpoint */
route('GET','/api/events', async (req,res)=>{
  const u = requireUser(req);
  if (sseTotal >= MAX_SSE_TOTAL) throw new HttpError(503,'الخادم مزدحم بالاتصالات الحية، حاول بعد قليل','sse_capacity');
  if ((sseClients.get(u.id)?.size || 0) >= MAX_SSE_PER_USER)
    throw new HttpError(429,'اتصالات حية كثيرة من حسابك','sse_per_user');
  res.writeHead(200,{ 'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-cache',Connection:'keep-alive','X-Accel-Buffering':'no' });
  res.write(`event: ready\ndata: ${JSON.stringify({ userId:u.id, online:sseClients.size+1 })}\n\n`);
  if (!sseClients.has(u.id)) sseClients.set(u.id, new Set());
  sseClients.get(u.id).add(res); sseTotal++;
  if (!global.__presenceTimer) global.__presenceTimer = setTimeout(()=>{ global.__presenceTimer=null;
    sseBroadcast('presence',{ online:sseClients.size }); }, 1000);
  req.on('close', ()=>{ const s=sseClients.get(u.id); if(s && s.delete(res)){ sseTotal--; if(!s.size) sseClients.delete(u.id);} });
});

/* ---------- تقديم الملفات الثابتة ---------- */
const PUBLIC_DIR = path.join(__dirname,'public');
const MIME = { '.wasm':'application/wasm','.ktx2':'image/ktx2','.glb':'model/gltf-binary','.hdr':'application/octet-stream','.webp':'image/webp','.jpg':'image/jpeg',
  '.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon','.webmanifest':'application/manifest+json; charset=utf-8','.json':'application/json; charset=utf-8','.woff2':'font/woff2','.txt':'text/plain; charset=utf-8' };
const staticCache = new Map(); // path -> {mtime, body, gz, etag, type}
/* أيقونات PWA من وحدة نصية (base64): تعمل حتى لو لم تُرفع ملفات PNG الثنائية إلى المستودع */
const embeddedIconCache = new Map();
function serveEmbeddedIcon(req,res,pathname){
  const m = /^\/icons\/([a-z0-9-]+\.png)$/.exec(pathname);
  if (!m) return false;
  /* 3.6.62: أسماء أيقونات مversionة (icon-512-v3662.png) تُقدَّم من نفس الصورة
     المضمّنة، حتى لا يعيد الجوال استخدام أيقونة قديمة محفوظة بنفس العنوان */
  const key = Object.prototype.hasOwnProperty.call(EMBEDDED_ICONS, m[1]) ? m[1]
    : m[1].replace(/-v\d+\.png$/, '.png');
  if (!Object.prototype.hasOwnProperty.call(EMBEDDED_ICONS, key)) return false;
  let entry = embeddedIconCache.get(key);
  if (!entry) {
    const body = Buffer.from(EMBEDDED_ICONS[key], 'base64');
    entry = { body, gz: zlib.gzipSync(body,{level:9}), etag: '"' + sha256(body).slice(0,24) + '"' };
    embeddedIconCache.set(key, entry);
  }
  const headers = { 'Content-Type':'image/png', 'ETag':entry.etag, 'Vary':'Accept-Encoding',
    /* بلا تخزين طويل: إعادة التحقق بـETag رخيصة وتمنع أيقونة قديمة عند إعادة التثبيت */
    'Cache-Control':'no-cache' };
  if (req.headers['if-none-match'] === entry.etag) { res.writeHead(304, headers); res.end(); return true; }
  if (res._acceptGzip && entry.gz.length < entry.body.length) {
    headers['Content-Encoding']='gzip'; headers['Content-Length']=entry.gz.length;
    res.writeHead(200, headers); res.end(entry.gz); return true;
  }
  headers['Content-Length'] = entry.body.length;
  res.writeHead(200, headers); res.end(entry.body); return true;
}
/* 3.6.74 بطلب وليد: صور العتاد الحقيقية بالذكاء الاصطناعي من وحدة نصية base64 */
const embeddedUnitArtCache = new Map();
function serveEmbeddedUnitArt(req,res,pathname){
  const m = /^\/unit-art\/([a-z0-9_]+\.webp)$/.exec(pathname);
  if (!m || !Object.prototype.hasOwnProperty.call(EMBEDDED_UNIT_ART, m[1])) return false;
  let entry = embeddedUnitArtCache.get(m[1]);
  if (!entry) {
    const body = Buffer.from(EMBEDDED_UNIT_ART[m[1]], 'base64');
    entry = { body, etag: '"' + sha256(body).slice(0,24) + '"' };
    embeddedUnitArtCache.set(m[1], entry);
  }
  const headers = { 'Content-Type':'image/webp', 'ETag':entry.etag,
    'Cache-Control':'public, max-age=604800, immutable' };
  if (req.headers['if-none-match'] === entry.etag) { res.writeHead(304, headers); res.end(); return true; }
  headers['Content-Length'] = entry.body.length;
  res.writeHead(200, headers); res.end(entry.body); return true;
}

function serveStatic(req,res,pathname){
  let rel = pathname === '/' ? 'index.html' : pathname.slice(1);
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return false;
  const ext = path.extname(file), mtime = fs.statSync(file).mtimeMs;
  let entry = staticCache.get(file);
  if (!entry || entry.mtime !== mtime) {
    const body = fs.readFileSync(file);
    entry = { mtime, body, gz: /\.(?:ktx2|webp|hdr)$/.test(ext) ? body : zlib.gzipSync(body,{level:9}), /* المضغوط أصلًا لا يُضغط ثانية */
      etag: '"' + sha256(body).slice(0,24) + '"', type: MIME[ext]||'application/octet-stream' };
    staticCache.set(file, entry);
  }
  const base = path.basename(file);
  const headers = { 'Content-Type': entry.type, 'ETag': entry.etag, 'Vary':'Accept-Encoding',
    /* sw.js والـmanifest والـHTML والأيقونات: بلا تخزين طويل حتى تصل التحديثات فورًا */
    'Cache-Control': (ext==='.html' || ext==='.js' || base==='sw.js' || ext==='.webmanifest' || ext==='.png')
      ? 'no-store' : 'public, max-age=604800' };
  if (base === 'sw.js') headers['Service-Worker-Allowed'] = '/';
  /* محوّل KTX2 (Basis/WASM) يحتاج التجميع الديناميكي: يُسمح به داخل عامل المدينة
     المعزول وحده، وتبقى سياسة الصفحة نفسها صارمة كما هي */
  if (base === 'city-worker.js') headers['Content-Security-Policy'] = "default-src 'self'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; connect-src 'self'";
  if (req.headers['if-none-match'] === entry.etag) { res.writeHead(304, headers); res.end(); return true; }
  if (res._acceptGzip && entry.gz.length < entry.body.length) {
    headers['Content-Encoding']='gzip'; headers['Content-Length']=entry.gz.length;
    res.writeHead(200, headers); res.end(entry.gz); return true;
  }
  headers['Content-Length'] = entry.body.length;
  res.writeHead(200, headers); res.end(entry.body); return true;
}

const server = http.createServer(async (req,res)=>{
  res._acceptGzip = /\bgzip\b/.test(String(req.headers['accept-encoding']||''));
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Referrer-Policy','same-origin');
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; font-src 'self'; frame-ancestors 'none'");
  try {
    const url = new URL(req.url, 'http://localhost');
    if(AUTH_DEBUG&&(url.pathname.startsWith('/api/messages')||url.pathname.startsWith('/api/conversations')||['/api/login','/api/register','/api/session/resume','/api/me','/api/logout','/api/city','/api/events','/api/session/exit','/api/session/status'].includes(url.pathname))){
      const h=req.headers;
      const _tk=sessionToken(req); const _tid=_tk?sha256(_tk).slice(0,8):'-'; const _ts=new Date().toISOString().slice(11,19);
      const cnames=String(h.cookie||'').split(';').map(s=>s.split('=')[0].trim()).filter(Boolean).join(',');
      console.log('[authdebug]',_ts,req.method,url.pathname,'tok='+_tid,'origin='+(h.origin||'-'),'host='+(h.host||'-'),'xfh='+(h['x-forwarded-host']||'-'),'xoh='+(h['x-original-host']||'-'),'sfs='+(h['sec-fetch-site']||'-'),'authz='+(h.authorization?'Bearer':'-'),'qtoken='+(String(req.url||'').includes('token=')?'YES':'-'),'ua='+String(h['user-agent']||'').slice(0,45),'cookies=['+cnames+']','xff1='+String(h['x-forwarded-for']||'').split(',')[0]);
      res.on('finish',()=>console.log('[authdebug] ->',_ts,req.method,url.pathname,res.statusCode,'tok='+_tid));
    }
    if(req.method==='POST'&&req.headers.origin){
      try{
        const originHost=new URL(req.headers.origin).host;
        /* خلف بروكسي (معاينة/استضافة): الهوية العامة قد تصل في X-Forwarded-Host
           بينما Host الداخلي مختلف — نقبل أيًا منهما عند تفعيل TRUST_PROXY،
           وإلا رُفض الدخول والتسجيل من المتصفح رغم صحتهما (بلاغ: لا يدخلني) */
        const hosts=[req.headers.host];
        if(TRUST_PROXY&&req.headers['x-forwarded-host'])
          hosts.push(String(req.headers['x-forwarded-host']).split(',')[0].trim());
        if(TRUST_PROXY&&req.headers['x-original-host'])
          hosts.push(String(req.headers['x-original-host']).split(',')[0].trim());
        if(TRUST_PROXY&&req.headers.forwarded){
          const m=/host=([^;,"]+)/i.exec(String(req.headers.forwarded));
          if(m)hosts.push(m[1].trim().replace(/\]$/,''));
        }
        /* Fetch Metadata من المتصفح لا تُزوَّر من صفحة ويب: same-origin موثوق */
        const fetchSite=String(req.headers['sec-fetch-site']||'');
        if(!(TRUST_PROXY&&['same-origin','same-site','none'].includes(fetchSite))&&!hosts.includes(originHost))
          throw new HttpError(403,'طلب مرفوض لحماية حسابك (CSRF)','csrf_blocked');
      }catch(e){if(e instanceof HttpError)throw e;}
    }
    const parts = url.pathname.split('/').filter(Boolean);
    for (const r of routes) {
      if (r.method !== req.method || r.parts.length !== parts.length) continue;
      const params = {}; let ok = true;
      r.parts.forEach((p,i)=>{ if (p.startsWith(':')) params[p.slice(1)] = decodeURIComponent(parts[i]); else if (p !== parts[i]) ok=false; });
      if (ok) {
        const result=await r.handler(req,res,params,url.searchParams);
        try{
          const metric={'/api/city/build':'build','/api/city/train':'produce',
            '/api/city/produce':'produce','/api/recon':'recon','/api/invasion':'attack',
            '/api/attack':'attack','/api/market/metal':'trade','/api/market/stock':'trade',
            '/api/city/resource-buy':'trade'}[url.pathname];
          if(metric&&res.statusCode<300){const u=authUser(req);if(u)bumpDaily(u.id,metric);}
        }catch(e){}
        return result;
      }
    }
    if (req.method==='GET' && serveEmbeddedUnitArt(req,res,url.pathname)) return;
    if (req.method==='GET' && serveEmbeddedIcon(req,res,url.pathname)) return;
    if (req.method==='GET' && serveStatic(req,res,url.pathname)) return;
    sendJson(res,404,{ error:'غير موجود', code:'not_found' });
  } catch(e) {
    if (e instanceof HttpError) { if(!res.headersSent) sendJson(res,e.status,{ error:e.message, code:e.code, params:e.params }); }
    else { console.error('[error]', e.message); if(!res.headersSent) sendJson(res,500,{ error:'حدث خطأ في الخادم', code:'server_error' }); }
  }
});
server.maxConnections = Number(process.env.MAX_CONNECTIONS || 20000);
server.headersTimeout = 15000; server.requestTimeout = 30000; server.keepAliveTimeout = 10000;
setInterval(()=>{ try {
  const t = now();
  db.prepare('DELETE FROM sessions WHERE expires_at<?').run(t);
  db.prepare('DELETE FROM idempotency WHERE created_at<?').run(t - 86400e3);
  /* لا حذف تلقائي للإشعارات/التقارير/الرسائل: تبقى حتى يحذفها اللاعب بنفسه */
  db.prepare('DELETE FROM city_snapshots WHERE created_at<?').run(t - packConfig().snapshotMaxAgeDays*86400e3);
} catch(e){ console.error('[cleanup]', e.message); } }, 3600e3).unref();
setInterval(()=>{ try { processConstructions(); processProductions(); processDueAttacks(); } catch(e){ console.error('[attacks]', e.message); } }, 2000).unref();
/* ترحيل آلي عند الإقلاع (طلب وليد: لا مدن في البحر — كل المدن داخل الأرض):
   أي مدينة/قاعدة عالقةٌ فوق ماء أو قمة (بيانات قديمة قبل منع التوطين)
   تُنقل إلى أقرب خلية يابسة صالحة بعيدةٍ عن بقية المدن 240 وحدة كحدٍّ أدنى. */
function migrateStrandedOnLand(){
  const taken = db.prepare('SELECT id, map_x x, map_y y FROM cities WHERE map_x IS NOT NULL').all()
    .map(c => ({ kind:'city', id:c.id, x:c.x, y:c.y }));
  try {
    for (const b of db.prepare('SELECT id, map_x x, map_y y FROM military_bases WHERE map_x IS NOT NULL').all())
      taken.push({ kind:'base', id:b.id, x:b.x, y:b.y });
  } catch(e){ /* جدول القواعد قد لا يوجد بعد في قواعد قديمة */ }
  const tooClose = (x, y, self) => taken.some(o => o !== self && (x-o.x)*(x-o.x) + (y-o.y)*(y-o.y) < 240*240);
  const nearestLand = (from, self) => {
    for (let r = 0; r <= 4000; r += 8){
      const steps = Math.max(10, Math.floor(r * 0.9));
      for (let i = 0; i < steps; i++){
        const a = (i / steps) * Math.PI * 2;
        const x = Math.round(from.x + Math.cos(a) * r), y = Math.round(from.y + Math.sin(a) * r);
        if (x < 0 || x > 10000 || y < 0 || y > 10000) continue;
        if (settleRejection(x, y)) continue;
        if (tooClose(x, y, self)) continue;
        return { x, y };
      }
    }
    return null;
  };
  let moved = 0;
  for (const t of taken){
    if (!settleRejection(t.x, t.y)) continue;
    const spot = nearestLand(t, t);
    if (!spot) continue;
    if (t.kind === 'city') db.prepare('UPDATE cities SET map_x=?, map_y=? WHERE id=?').run(spot.x, spot.y, t.id);
    else db.prepare('UPDATE military_bases SET map_x=?, map_y=? WHERE id=?').run(spot.x, spot.y, t.id);
    t.x = spot.x; t.y = spot.y; moved++;
    console.log(`[dry-land] ${t.kind} ${t.id} كان في البحر/الجبال ← نُقل إلى اليابسة (${spot.x}, ${spot.y})`);
  }
  if (moved) console.log(`[dry-land] أعيد توطين ${moved} موقعًا على الأرض الجافة — لا مدن في البحر بعد الآن`);
}
if (require.main === module) {
  try { migrateStrandedOnLand(); } catch(e){ console.error('[dry-land]', e.message); }
  try { processDueAttacks(); } catch(e){ console.error('[attacks-boot]', e.message); }
  server.listen(PORT, HOST, ()=> console.log(`🏙️ البقاء للأقوى تعمل على http://${HOST}:${PORT} (قاعدة البيانات: ${DB_PATH})`));
}
module.exports = { server, db };
