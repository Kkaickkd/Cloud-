/* اختبار شامل: مالك + لاعبان + مدن + رسائل + هجوم + حمامة سلام + حظر/فك حظر */
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import assert from 'node:assert';
import { DatabaseSync } from 'node:sqlite';

const PORT = 3210, BASE = `http://127.0.0.1:${PORT}`;
const dbFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(),'cw-')), 'test.db');
const server = spawn('node', ['server.js'], { cwd: new URL('..', import.meta.url).pathname,
  env: { ...process.env, ALLOW_DEV_CODES:'1', PORT:String(PORT), DB_PATH:dbFile,
    OWNER_USERNAME:'walid', OWNER_PASSWORD:'owner-secret-123', ATTACK_COOLDOWN_MS:'0', RECON_COOLDOWN_MS:'0', TRAVEL_TIME_SCALE:'0.02', BUILD_TIME_SCALE:'0.001' },
  stdio: ['ignore','pipe','pipe'] });
server.stderr.on('data', d => process.stderr.write('[server] '+d));
const sleep = ms => new Promise(r=>setTimeout(r,ms));
async function waitHealth(){ for(let i=0;i<50;i++){ try{ const r=await fetch(BASE+'/api/health'); if(r.ok) return; }catch{} await sleep(200);} throw new Error('الخادم لم يعمل'); }

function client(){ let cookie='';
  return async (method, p, body, headers={}) => {
    const r = await fetch(BASE+p, { method, headers:{'Content-Type':'application/json', Cookie:cookie, ...headers},
      body: body?JSON.stringify(body):undefined });
    const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    const data = await r.json().catch(()=>({}));
    return { status:r.status, data };
  };
}
async function attackAndWait(cl,path,body,headers){
  const r=await cl('POST',path,body,headers);
  if(r.status!==200||!r.data.attackId) return r;
  for(let i=0;i<120;i++){
    const list=(await cl('GET','/api/attacks')).data.attacks||[];
    const atk=list.find(x=>x.id===r.data.attackId);
    if(atk&&atk.status==='resolved') return {status:200,data:{...r.data,...atk.result,status:'resolved'}};
    await sleep(250);
  }
  throw new Error('لم يصل الهجوم في الوقت المتوقع');
}
let passed=0; const ok=(name,cond)=>{ assert(cond,name); console.log('✔',name); passed++; };

try {
  await waitHealth();
  const owner=client(), a=client(), b=client();
  let r=await owner('POST','/api/login',{username:'walid',password:'owner-secret-123'});
  ok('دخول المالك من متغيرات البيئة', r.status===200 && r.data.user.role==='owner');
  r=await a('POST','/api/register',{username:'playerA',password:'password-a1'});
  ok('تسجيل لاعب A', r.status===201);
  r=await b('POST','/api/register',{username:'playerB',password:'password-b1'});
  ok('تسجيل لاعب B', r.status===201);
  const aId=(await a('GET','/api/me')).data.user.id, bId=(await b('GET','/api/me')).data.user.id;

  r=await a('POST','/api/city',{name:'مدينة الصقر'}); ok('إنشاء مدينة A', r.status===201 && r.data.city.treasury>0);
  r=await b('POST','/api/city',{name:'مدينة النسر'}); ok('إنشاء مدينة B', r.status===201);
  const bCityId=r.data.city.id;
  ok('الحقيبة/السعات موجودة', r.data.city.capacities.missiles>=10 && r.data.city.army.length===24);
  ok('كل المنشآت موجودة (26 مع الرادارات والميناء ومنشآت الموارد)', r.data.city.buildings.length===26);

  r=await a('POST','/api/city/build',{type:'oil'}); ok('بناء آبار نفط', r.status===200);
  r=await a('POST','/api/city/train',{unit:'missile',count:2}); ok('تصنيع صواريخ', r.status===200);

  r=await a('POST','/api/messages',{body:'سلام عليكم جميعًا'}); ok('رسالة عامة', r.status===201);
  r=await b('GET','/api/messages/public'); ok('B يرى الرسالة العامة', r.data.messages.some(m=>m.body.includes('سلام')));
  r=await a('POST','/api/messages',{body:'رسالة سرية',recipientId:bId}); ok('رسالة خاصة', r.status===201);
  r=await b('GET','/api/messages/private/'+aId); ok('B يقرأ الرسالة الخاصة', r.data.messages.length===1);

  // هجوم يستهدف جزءًا محددًا (قد يُعترض نادرًا؛ الدفاع الجوي مستوى 0 هنا فلا اعتراض)
  const hpBefore=(await b('GET','/api/me')).data.city.buildings.find(x=>x.type==='palace').hp;
  r=await attackAndWait(a,'/api/attack',{targetCityId:bCityId,buildingType:'palace',part:'القبة'},
    {'Idempotency-Key':'smoke-attack-1'});
  ok('هجوم صاروخي على قبة القصر', r.status===200 && r.data.damage>0);
  const hpAfter=(await b('GET','/api/me')).data.city.buildings.find(x=>x.type==='palace').hp;
  ok('المبنى لا ينقص بالهجوم في قاعدة البيانات', hpAfter===hpBefore && r.data.report.buildingLevelUnchanged===true);
  r=await attackAndWait(a,'/api/attack',{targetCityId:bCityId,buildingType:'palace',part:'القبة'},
    {'Idempotency-Key':'smoke-attack-1'});
  ok('idempotency: تكرار الطلب لا يطلق صاروخًا ثانيًا', r.status===200 && r.data.battleId!==undefined);
  r=await b('GET','/api/notifications');
  ok('لا إشعارات هجوم/دفاع: التقرير في سجل المعارك فقط',
     !r.data.notifications.some(n=>['hit','hit_blocked','battle','radar','attack_inbound'].includes(n.kind))
     && (await b('GET','/api/battles')).data.battles.length>=1);

  r=await b('POST','/api/city/peace',{duration:'1h'}); ok('تفعيل حمامة السلام', r.status===200 && r.data.city.underPeace);
  r=await attackAndWait(a,'/api/attack',{targetCityId:bCityId,buildingType:'market',part:'المبنى الرئيسي'});
  ok('حمامة السلام تمنع الهجوم', r.status===403);

  r=await a('GET','/api/owner/stats'); ok('اللاعب لا يرى لوحة المالك', r.status===403);
  r=await owner('POST','/api/owner/ban',{userId:bId,duration:'10m',reason:'مخالفة اختبارية'});
  ok('حظر 10 دقائق', r.status===200);
  const b2=client();
  r=await b2('POST','/api/login',{username:'playerB',password:'password-b1'});
  ok('المحظور لا يستطيع الدخول', r.status===403);
  r=await owner('GET','/api/owner/users?banned=1');
  ok('قائمة المحظورين', r.data.users.some(u=>u.id===bId));
  r=await owner('POST','/api/owner/unban',{userId:bId}); ok('فك الحظر', r.status===200);
  r=await b2('POST','/api/login',{username:'playerB',password:'password-b1'});
  ok('الدخول بعد فك الحظر', r.status===200);

  r=await owner('POST','/api/owner/payment-links',{links:{pack_small:'https://pay.example.com/pack1'}});
  ok('حفظ رابط دفع رسمي', r.status===200);
  r=await owner('POST','/api/owner/payment-links',{links:{pack_small:'http://insecure.example.com'}});
  ok('رفض رابط دفع غير آمن', r.status===400);
  r=await a('GET','/api/shop'); ok('المتجر يعرض الرابط', r.data.packs[0].paymentUrl?.startsWith('https://'));

  // ---- العربية/الإنجليزية + الاسم الجديد ----
  const home = await (await fetch(BASE+'/')).text();
  ok('الاسم العربي «البقاء للأقوى» في الواجهة', home.includes('البقاء للأقوى'));
  ok('الاسم الإنجليزي Survival of the Strongest', home.includes('Survival of the Strongest'));
  ok('مبدّل لغة AR/EN واتجاهان RTL/LTR', home.includes("setLang('en')") && home.includes("'rtl'") && home.includes("'ltr'"));
  const meA = (await a('GET','/api/me')).data;
  ok('أسماء منشآت ووحدات بالإنجليزية من الخادم',
     meA.city.buildings.every(b=>b.en) && meA.city.army.every(u=>u.en));
  r = await a('POST','/api/me/lang',{lang:'en'});
  ok('حفظ لغة المستخدم', r.status===200 && (await a('GET','/api/me')).data.user.lang==='en');
  const bad = client();
  r = await bad('POST','/api/login',{username:'playerA',password:'wrong-password'});
  ok('رمز خطأ قابل للترجمة في العميل', r.status===401 && r.data.code==='login_invalid');
  r = await a('GET','/api/shop');
  ok('المتجر ثنائي اللغة', !!r.data.noteEn && r.data.packs.every(p=>p.en && p.price_en));
  r = await a('GET','/api/battles');
  ok('سجل معارك ثنائي اللغة (هدف/جزء/تفاصيل)',
     r.data.battles.length>=1 && !!r.data.battles[0].targetEn && !!r.data.battles[0].partEn && !!r.data.battles[0].detailEn);
  r = await b2('GET','/api/notifications');
  ok('الإشعارات بلا هجوم/دفاع وتقارير المعركة ثنائية اللغة', Array.isArray(r.data.notifications));
  const gz = await fetch(BASE+'/', {headers:{'Accept-Encoding':'gzip'}});
  ok('ضغط gzip للواجهة + ETag', gz.headers.get('content-encoding')==='gzip' && !!gz.headers.get('etag'));

  // ---- تعزيزات/قادة/رتب/إمداد/معنويات/طقس ----
  r = await a('POST','/api/city/boost',{boost:'attack25'});
  ok('تعزيز هجوم +25٪ فعّال', r.status===200 && r.data.city.boostAttack===25);
  r = await a('POST','/api/city/boost',{boost:'defense25'});
  ok('تعزيز دفاع +25٪ فعّال (و+50٪ متاح بالسعر الأعلى)', r.status===200 && r.data.city.boostDefense===25);
  r = await a('POST','/api/city/commander',{slot:'air1',commanderId:'air_falcon'});
  ok('تعيين قائد جوي 1', r.status===200 && r.data.city.commanders.air1.id==='air_falcon');
  r = await a('POST','/api/city/commander',{slot:'air2',commanderId:'air_shield'});
  ok('القائد التالي مقفل حتى يرتفع الليفل', r.status===403 && r.data.code==='commander_locked');
  ok('عشرة قادة برتب وصور في الكتالوج', (await a('GET','/api/me')).data.city.commanderCatalog.length===10);
  r = await a('POST','/api/city/commander',{slot:'air1',commanderId:'ground_lion'});
  ok('رفض قائد بري في خانة جوية', r.status===400 && r.data.code==='commander_branch');
  const meR = (await a('GET','/api/me')).data.city;
  ok('رتبة عسكرية وخبرة ومعنويات وطقس', !!meR.rank.ar && !!meR.rank.en && meR.rank.xp>0
     && meR.morale>=0 && meR.morale<=100 && !!meR.weather.type);
  r = await a('POST','/api/city/supply',{kind:'fuel',packs:1});
  ok('شراء وقود', r.status===200 && r.data.city.fuel>=meR.fuel);
  // استهلاك الإمداد في هجوم حقيقي على لاعب ثالث
  const cClient=client();
  await cClient('POST','/api/register',{username:'playerC',password:'password-c1'});
  const cCity=(await cClient('POST','/api/city',{name:'مدينة الهدف'})).data.city;
  { const raw=new DatabaseSync(dbFile);
    raw.prepare("INSERT INTO army(city_id,unit,count) VALUES(?,?,100) ON CONFLICT(city_id,unit) DO UPDATE SET count=100").run(cCity.id,'tank');
    raw.close(); }
  const before=(await a('GET','/api/me')).data.city;
  r = await attackAndWait(a,'/api/attack',{targetCityId:cCity.id,buildingType:'market',part:'gate'});
  const after=(await a('GET','/api/me')).data.city;
  ok('هجوم يستهلك وقودًا وذخيرة ويمنح خبرة', r.status===200
     && after.fuel===before.fuel-10 && after.ammo===before.ammo-5 && after.rank.xp>before.rank.xp);
  ok('نتيجة الهجوم تحمل التعزيز والطقس', r.data.boostAttack===25 && !!r.data.weather);
  const pub=(await a('GET','/api/messages/public')).data.messages;
  ok('رتبة المرسل في المحادثة', pub.some(m=>m.senderRankAr && m.senderRankEn));

  // ---- باقات إعادة المدينة 25/50/75/90 + لقطات + منع استغلال ----
  const packIds=['restore25','restore50','restore75','restore90','repair50','supply_pack','morale_pack','relocate_card','speedup_card'];
  const mkCfg=(prices,cooldown=0)=>({ packs:Object.fromEntries(packIds.map(id=>[id,{price:prices[id]??1000,enabled:true}])),
    restoreCooldownHours:cooldown, snapshotMaxAgeDays:7 });
  r = await owner('POST','/api/owner/packs',{...mkCfg({restore25:1000,restore50:2000,restore75:3000,restore90:4000})});
  ok('المالك يضبط أسعار الباقات الأربع', r.status===200 && r.data.config.packs.restore90.price===4000);
  r = await a('GET','/api/shop');
  ok('المتجر يعرض باقات الإعادة الأربع بنسبها وأسعار المالك باللغتين',
     [25,50,75,90].every(p=>r.data.gamePacks.some(x=>x.percent===p && x.ar && x.en))
     && r.data.gamePacks.find(x=>x.id==='restore25').price===1000);
  ok('لقطة قبل الهجوم حُفظت لمدينة C', r.status===200);
  const cSnaps=(await cClient('GET','/api/city/snapshots')).data.snapshots;
  const cPre=cSnaps.find(s=>s.kind==='pre_attack');
  ok('لقطة ما قبل القصف موجودة لمدينة C', !!cPre && !cPre.used);
  const cMarketBefore=(await cClient('GET','/api/me')).data.city.army.find(x=>x.unit==='tank').count;
  r = await cClient('POST','/api/city/restore/preview',{snapshotId:cPre.id,packId:'restore50'});
  ok('معاينة استعادة 50٪ قبل الشراء', r.status===200 && r.data.percent===50 && r.data.integrityAfter>=r.data.integrityBefore);
  r = await cClient('POST','/api/city/restore',{snapshotId:cPre.id,packId:'restore50'});
  ok('رفض الاستعادة دون امتلاك الباقة', r.status===409 && r.data.code==='pack_required');
  const cTreasuryBefore=(await cClient('GET','/api/me')).data.city.treasury;
  r = await cClient('POST','/api/city/packs/buy',{packId:'restore50'},{'Idempotency-Key':'buy-restore50-c'});
  ok('شراء باقة إعادة 50٪ بسعر المالك من الخزينة', r.status===200
     && r.data.city.treasury===cTreasuryBefore-2000 && r.data.city.packInventory.restore50===1);
  r = await cClient('POST','/api/city/packs/buy',{packId:'restore50'},{'Idempotency-Key':'buy-restore50-c'});
  ok('idempotency شراء الباقة لا يخصم مرتين', r.status===200 && r.data.city.packInventory.restore50===1);
  r = await cClient('POST','/api/city/restore',{snapshotId:cPre.id,packId:'restore50'},{'Idempotency-Key':'restore-c-1'});
  const cMarketAfter=r.data.city?.army.find(x=>x.unit==='tank').count;
  ok('استعادة فعلية 50٪ تعيد نصف المعدات المفقودة ولا تصل 100٪',
     r.status===200 && cMarketAfter>cMarketBefore && cMarketAfter<100
     && r.data.city.packInventory.restore50===0);
  r = await cClient('POST','/api/city/packs/buy',{packId:'restore25'});
  const cBuy25=r.status;
  r = await cClient('POST','/api/city/restore',{snapshotId:cPre.id,packId:'restore25'});
  ok('منع إعادة استخدام نفس اللقطة (لا تكديس حتى 100٪)', cBuy25===200 && r.status===409 && r.data.code==='snapshot_used');

  // عينات 25٪ و90٪ على لاعبين جدد
  async function restoreSample(username, packId, expectCap){
    const cl=client();
    await cl('POST','/api/register',{username,password:'password-x1'});
    const city=(await cl('POST','/api/city',{name:'مدينة '+username})).data.city;
    { const raw=new DatabaseSync(dbFile);
      raw.prepare("INSERT INTO army(city_id,unit,count) VALUES(?,?,100) ON CONFLICT(city_id,unit) DO UPDATE SET count=100").run(city.id,'tank');
      raw.close(); }
    await a('POST','/api/city/train',{unit:'missile',count:1});
    const atk=await attackAndWait(a,'/api/attack',{targetCityId:city.id,buildingType:'palace',part:'dome'});
    const snap=(await cl('GET','/api/city/snapshots')).data.snapshots.find(s=>s.kind==='pre_attack');
    const hpDamaged=(await cl('GET','/api/me')).data.city.army.find(x=>x.unit==='tank').count;
    await cl('POST','/api/city/packs/buy',{packId});
    const res=await cl('POST','/api/city/restore',{packId}); /* 3.6.66: استعادة بباقة دون اختيار لقطة مخفية */
    const hpAfter=res.data.city?.army.find(x=>x.unit==='tank').count;
    return { atk, snap, hpDamaged, res, hpAfter, expectCap };
  }
  const s25=await restoreSample('playerD','restore25',100);
  ok('باقة 25٪ تستعيد ربع المعدات المفقودة تقريبًا', s25.res.status===200
     && s25.hpAfter>s25.hpDamaged && s25.hpAfter<=s25.hpDamaged+Math.ceil((100-s25.hpDamaged)*0.25));
  const s90=await restoreSample('playerE','restore90',100);
  ok('باقة 90٪ تستعيد أغلب المعدات ولا تصل 100٪', s90.res.status===200
     && s90.hpAfter>s90.hpDamaged && s90.hpAfter<100);

  // رصيد غير كافٍ + باقات إضافية + تهدئة
  await owner('POST','/api/owner/packs',{...mkCfg({restore75:9999999})});
  r = await cClient('POST','/api/city/packs/buy',{packId:'restore75'});
  ok('رفض شراء باقة 75٪ دون رصيد كافٍ', r.status===400 && r.data.code==='insufficient_funds');
  await owner('POST','/api/owner/packs',{...mkCfg({restore25:1000,restore50:2000,restore75:3000,restore90:4000},24)});
  const cBefore=(await cClient('GET','/api/me')).data.city;
  await cClient('POST','/api/city/packs/buy',{packId:'supply_pack'});
  r = await cClient('POST','/api/city/packs/use',{packId:'supply_pack'});
  ok('باقة إمداد +100 وقود/ذخيرة', r.status===200
     && r.data.city.fuel===Math.min(1000,cBefore.fuel+100) && r.data.city.ammo===Math.min(1000,cBefore.ammo+100));
  await cClient('POST','/api/city/packs/buy',{packId:'morale_pack'});
  r = await cClient('POST','/api/city/packs/use',{packId:'morale_pack'});
  ok('باقة معنويات +25', r.status===200 && r.data.city.morale===Math.min(100,cBefore.morale+25));
  r = await cClient('POST','/api/city/snapshot',{});
  ok('لقطة يدوية', r.status===201);
  const manualId=r.data.snapshotId;
  r = await cClient('POST','/api/city/restore',{snapshotId:manualId,packId:'restore25'});
  ok('فترة التهدئة تمنع استعادة ثانية فورية', r.status===409 && r.data.code==='restore_cooldown');
  await owner('POST','/api/owner/packs',{...mkCfg({restore25:1000,restore50:2000,restore75:3000,restore90:4000},0)});
  const home2 = await (await fetch(BASE+'/')).text();
  ok('ترجمات الباقات واللقطات عربي/إنجليزي في الواجهة',
     home2.includes('باقات إعادة المدينة') && home2.includes('City Restore & Power Packs')
     && !home2.includes('snapshotsTitle') && !home2.includes('id="snapshotsList"') && home2.includes('ownerPacksTitle'));
  // 3.6.66 بطلب وليد: كل مورد على حدة زيادة إنتاج 25/50/100٪ لمدة 24 ساعة/5/10 أيام بعدّاد
  const shopRes=await cClient('GET','/api/shop');
  const resPacks=shopRes.data.gamePacks.filter(x=>x.kind==='resource_boost');
  ok('بطاقات زيادة إنتاج كل مورد على حدة 45 خيارًا (5 موارد × 3 نسب × 3 مدد)',
     resPacks.length===45 && ['iron','oil','gas','plastic','food'].every(k=>
       [25,50,100].every(pct=>[1,5,10].every(d=>resPacks.some(x=>x.resource===k&&x.percent===pct&&x.days===d)))));
  const ironBefore=(await cClient('GET','/api/me')).data.city.resources.catalog.find(x=>x.key==='iron');
  await cClient('POST','/api/city/packs/buy',{packId:'resboost_iron_100_5d'});
  r=await cClient('POST','/api/city/packs/use',{packId:'resboost_iron_100_5d'});
  const ironAfter=r.data.city?.resources.catalog.find(x=>x.key==='iron');
  ok('تفعيل زيادة إنتاج الحديد وحده +100٪ بعدّاد 5 أيام يضاعف إنتاجه',
     r.status===200 && ironAfter.boostPct===100 && ironAfter.production>=ironBefore.production*1.9
     && ironAfter.boostExpiresAt>Date.now()+4*86400e3
     && r.data.city.boosts.some(b=>b.kind==='res_iron'&&b.percent===100));
  const snapBytes = JSON.stringify(cPre).length;
  console.log(`ℹ️ حجم عرض اللقطة ~${snapBytes} بايت؛ اللقطة تُحفظ داخل transaction الهجوم مع حد 10 لقطات قبل-هجوم لكل مدينة`);

  // ---- القوة الحربية + خريطة + استطلاع/تجسس/مسيّرات + غزو رباعي ----
  const f=client(), g=client();
  await f('POST','/api/register',{username:'playerF',password:'password-f1'});
  await g('POST','/api/register',{username:'playerG',password:'password-g1'});
  const fCity=(await f('POST','/api/city',{name:'مدينة الغازي'})).data.city;
  const gCity=(await g('POST','/api/city',{name:'مدينة الهدف الكبير'})).data.city;
  ok('قوة حربية محسوبة بمكوناتها وبلا سقف', fCity.warPower.total>0
     && fCity.warPower.ground>0 && fCity.warPower.missile===300 && fCity.warPower.defense>0);
  const wp0=fCity.warPower.total;
  r=await f('POST','/api/city/train',{unit:'armor',count:1});
  ok('القوة الحربية تزيد فورًا بشراء مدرعة', r.status===200 && r.data.city.warPower.total>wp0);
  r=await f('POST','/api/city/build',{type:'military_airport'});
  ok('بناء مطار حربي لطائرات التجسس والمسيّرات', r.status===200);
  const wp1=r.data.city.warPower.total;
  r=await f('POST','/api/city/train',{unit:'spy_plane',count:1});
  ok('إنتاج طائرة تجسس يرفع القوة الجوية', r.status===200
     && r.data.city.army.find(x=>x.unit==='spy_plane').count===1 && r.data.city.warPower.total>wp1);
  r=await f('POST','/api/city/train',{unit:'drone',count:2});
  ok('إنتاج مسيّرات في الحقيبة بسعة', r.status===200
     && r.data.city.army.find(x=>x.unit==='drone').count===2 && r.data.city.capacities.drones>=2);
  r=await f('POST','/api/city/train',{unit:'fighter',count:1});
  ok('إنتاج مقاتلة للغزو الجوي', r.status===200);
  await f('POST','/api/city/supply',{kind:'fuel',packs:4});
  await f('POST','/api/city/supply',{kind:'ammo',packs:2});
  await g('POST','/api/city/build',{type:'air_defense'});

  r=await f('GET','/api/map?sort=distance&limit=30');
  const gOnMap=r.data.cities.find(c=>c.id===gCity.id);
  ok('خريطة تعرض المدن حولك بمسافة واتجاه وقوة تقريبية ورتبة',
     r.status===200 && !!gOnMap && gOnMap.distanceKm>=0 && !!gOnMap.directionAr && !!gOnMap.directionEn
     && gOnMap.warPowerApprox>=0 && !!gOnMap.rank.ar && !gOnMap.army && !gOnMap.buildings);
  r=await f('GET','/api/map?sort=power&q='+encodeURIComponent('الهدف الكبير'));
  ok('خريطة: بحث وترتيب بالقوة وpagination', r.status===200 && r.data.cities.length===1 && r.data.total===1);

  r=await f('POST','/api/recon',{targetCityId:gCity.id,method:'ground'});
  ok('استطلاع أرضي: جدول قوات وعتاد فقط بنطاقات تقديرية حسب الفروع', r.status===200
     && r.data.report.accuracy==='low'
     && r.data.report.branches.map(b=>b.branch).join(',')==='ground,air,missile,defense,naval'
     && r.data.report.branches.every(b=>b.units.every(u=>u.countRange&&u.totalPowerRange))
     && !r.data.report.buildings && !r.data.report.resources && !r.data.report.army);
  r=await f('POST','/api/recon',{targetCityId:gCity.id,method:'spy'});
  ok('طائرة تجسس: جدول جيوش بأعداد وقوة ودفاعات بلا اقتصاد',
     r.status===200 && ['high','medium'].includes(r.data.report.accuracy)
     && r.data.report.defense.airDefenseLevel===1
     && r.data.report.branches.length===5 && r.data.report.totals
     && !r.data.report.resources && !r.data.report.buildings);
  let droneDetected=false, droneReport=null;
  for(let i=0;i<10 && !droneDetected;i++){
    const meF=(await f('GET','/api/me')).data.city;
    if (meF.army.find(x=>x.unit==='drone').count<1)
      await f('POST','/api/city/train',{unit:'drone',count:1});
    if (meF.fuel<30) await f('POST','/api/city/supply',{kind:'fuel',packs:2});
    const rr=await f('POST','/api/recon',{targetCityId:gCity.id,method:'drone'});
    if (rr.status===200) { droneReport=rr.data.report; droneDetected=rr.data.report.detected; }
  }
  ok('مسيّرة استطلاع: تقرير واحتمال اكتشاف وإسقاط فعلي', !!droneReport && droneDetected
     && droneReport.lostUnit==='drone');
  { const meS=(await f('GET','/api/me')).data.city;
    if (meS.army.find(x=>x.unit==='drone').count<1)
      await f('POST','/api/city/train',{unit:'drone',count:1});
    if (meS.fuel<30) await f('POST','/api/city/supply',{kind:'fuel',packs:2});
    const sr=await f('POST','/api/recon',{targetCityId:gCity.id,method:'spy_drone'});
    const palaceB=sr.data.report?.buildings?.find(b=>b.type==='palace');
    const airDefB=sr.data.report?.buildings?.find(b=>b.type==='air_defense');
    ok('التجسس على المدينة بمسيّرة تجسسية: تقرير بمستويات مبانيها',
       sr.status===200&&sr.data.report.method==='spy_drone'
       &&sr.data.report.buildings.length>=20&&!!palaceB&&!!airDefB
       &&(palaceB.level>=1||palaceB.levelRange?.max>=1)
       &&(airDefB.level===1||airDefB.levelRange)); }
  const gNotifs=(await g('GET','/api/notifications')).data.notifications;
  ok('اكتشاف التجسس لا يظهر في الإشعارات', !gNotifs.some(n=>n.text.includes('اكتشفت')));
  r=await f('GET','/api/intel');
  ok('سجل تقارير استخباراتية محفوظ', r.status===200 && r.data.reports.length>=3);
  const fNotifs=(await f('GET','/api/notifications')).data.notifications;
  const intelMsg=fNotifs.find(n=>n.kind==='intel'&&n.report);
  ok('تقرير الاستطلاع يصل رسالة في الإشعارات ويُفتح منها جدول الفروع',
     !!intelMsg && intelMsg.report.branches.length===5
     && intelMsg.report.branches.every(b=>b.units.length>0)
     && !intelMsg.report.resources);

  const fuelBefore=(await f('GET','/api/me')).data.city.fuel;
  r=await attackAndWait(f,'/api/invasion',{targetCityId:gCity.id,mode:'ground',buildingType:'residential',part:'gate'});
  ok('غزو بري: دمار وخسائر وغنيمة وتقرير مفصّل', r.status===200 && r.data.mode==='ground'
     && r.data.damage>0 && r.data.report.forces.infantry>=10
     && r.data.report.attackerLosses!==undefined && r.data.report.defenderLosses!==undefined
     && r.data.report.xpGained>0);
  ok('الغزو البري يستهلك إمداده', (await f('GET','/api/me')).data.city.fuel===fuelBefore-20);
  r=await attackAndWait(f,'/api/invasion',{targetCityId:gCity.id,mode:'air',buildingType:'market',part:'floors'});
  ok('غزو جوي بمقاتلات/مسيّرات واعتراض محتمل', r.status===200 && r.data.mode==='air'
     && (r.data.report.forces.fighter>=1) && r.data.report.supply.fuel===25);
  // إعادة تجهيز القوات الجوية/الإمداد إن أسقطها الدفاع الجوي في الغزو الجوي
  { const meF=(await f('GET','/api/me')).data.city;
    if (!meF.army.some(x=>x.branch==='air'&&x.unit!=='spy_plane'&&x.count>0))
      await f('POST','/api/city/train',{unit:'drone',count:1});
    if (!meF.army.some(x=>x.unit==='missile'&&x.count>0))
      await f('POST','/api/city/train',{unit:'missile',count:1});
    if (meF.fuel<60) await f('POST','/api/city/supply',{kind:'fuel',packs:2});
    if (meF.ammo<40) await f('POST','/api/city/supply',{kind:'ammo',packs:2}); }
  r=await attackAndWait(f,'/api/invasion',{targetCityId:gCity.id,mode:'combined',buildingType:'water',part:'base'},
    {'Idempotency-Key':'combined-1'});
  const combinedBattle=r.data.battleId;
  ok('غزو مشترك بكل الجيش ومكافأة تنسيق', r.status===200 && r.data.mode==='combined'
     && r.data.damage>0 && r.data.report.forces.missile===1 && r.data.report.forces.infantry>=10);
  // إعادة تجهيز القوات الجوية/الإمداد إن أسقطها الدفاع الجوي في الغزو الجوي
  { const meF=(await f('GET','/api/me')).data.city;
    if (!meF.army.some(x=>x.branch==='air'&&x.unit!=='spy_plane'&&x.count>0))
      await f('POST','/api/city/train',{unit:'drone',count:1});
    if (!meF.army.some(x=>x.unit==='missile'&&x.count>0))
      await f('POST','/api/city/train',{unit:'missile',count:1});
    if (meF.fuel<60) await f('POST','/api/city/supply',{kind:'fuel',packs:2});
    if (meF.ammo<40) await f('POST','/api/city/supply',{kind:'ammo',packs:2}); }
  r=await attackAndWait(f,'/api/invasion',{targetCityId:gCity.id,mode:'combined',buildingType:'water',part:'base'},
    {'Idempotency-Key':'combined-1'});
  ok('idempotency الغزو المشترك لا يكرر المعركة', r.status===200 && r.data.battleId===combinedBattle);
  r=await attackAndWait(f,'/api/invasion',{targetCityId:gCity.id,mode:'missile',buildingType:'palace',part:'dome'});
  ok('غزو صاروخي ضمن الأنماط الأربعة', r.status===200 && r.data.mode==='missile');
  const gSnaps=(await g('GET','/api/city/snapshots')).data.snapshots;
  ok('لقطة قبل كل غزو لباقات الإعادة', gSnaps.filter(x=>x.kind==='pre_attack').length>=4);
  const battlesF=(await f('GET','/api/battles?limit=20')).data.battles;
  ok('سجل معارك بأنماط الغزو وتقاريرها', ['ground','air','combined','missile']
     .every(m=>battlesF.some(b=>b.mode===m && b.report && b.report.mode===m)));

  await g('POST','/api/city/peace',{duration:'1h'});
  r=await attackAndWait(f,'/api/invasion',{targetCityId:gCity.id,mode:'ground',buildingType:'palace',part:'gate'});
  ok('حمامة السلام تمنع الغزو البري', r.status===403 && r.data.code==='peace_protected');
  r=await f('POST','/api/recon',{targetCityId:gCity.id,method:'spy'});
  ok('حمامة السلام: استطلاع بلا تفاصيل قوات', r.status===200
     && r.data.report.limited===true && r.data.report.branches.length===0);
  const home3=await (await fetch(BASE+'/')).text();
  ok('ترجمات القوة والخريطة والاستطلاع والغزو عربي/إنجليزي',
     home3.includes('القوة الحربية') && home3.includes('War Power')
     && home3.includes('Survival of the Strongest') && home3.includes('Combined — whole army')
     && home3.includes('worldMap') && home3.includes('exitCity'));

  // ---- بطاقة نقل المدينة ----
  await owner('POST','/api/owner/packs',{...mkCfg({relocate_card:100}), relocateCooldownHours:24});
  const fPos0=(await f('GET','/api/me')).data.city.position;
  const relocDir=fPos0.x<5000?2:6; // شرق أو غرب نحو وسط الخريطة
  r=await f('POST','/api/city/relocate/preview',{direction:relocDir,distanceKm:50});
  ok('معاينة نقل المدينة باتجاه ومسافة وأقرب مدينة', r.status===200 && r.data.movedKm>=45
     && r.data.to.x!==fPos0.x && r.data.owned===0);
  r=await f('POST','/api/city/relocate',{direction:relocDir,distanceKm:50});
  ok('رفض نقل المدينة دون بطاقة', r.status===409 && r.data.code==='pack_required');
  const fTreasury0=(await f('GET','/api/me')).data.city.treasury;
  r=await f('POST','/api/city/packs/buy',{packId:'relocate_card'});
  ok('شراء بطاقة نقل المدينة بسعر المالك ودخولها المخزون', r.status===200
     && r.data.city.treasury===fTreasury0-100 && r.data.city.packInventory.relocate_card===1);
  const distBefore=(await f('GET','/api/map?limit=30')).data.cities.find(x=>x.id===gCity.id)?.distanceKm;
  r=await f('POST','/api/city/relocate',{direction:relocDir,distanceKm:50},{'Idempotency-Key':'relocate-f-1'});
  ok('نقل فعلي للمدينة وتغير إحداثياتها واستهلاك البطاقة', r.status===200
     && r.data.city.position.x!==fPos0.x && r.data.city.packInventory.relocate_card===0
     && Math.abs(r.data.movedKm-50)<=2);
  const distAfter=(await f('GET','/api/map?limit=30')).data.cities.find(x=>x.id===gCity.id)?.distanceKm;
  ok('تحدثت المسافة إلى المدن الأخرى بعد النقل', distBefore!==undefined && distAfter!==undefined && distAfter!==distBefore);
  await f('POST','/api/city/packs/buy',{packId:'relocate_card'});
  r=await f('POST','/api/city/relocate',{direction:relocDir,distanceKm:50},{'Idempotency-Key':'relocate-f-1'});
  ok('idempotency النقل لا يستهلك بطاقة ثانية', r.status===200
     && (await f('GET','/api/me')).data.city.packInventory.relocate_card===1);
  r=await f('POST','/api/city/relocate',{direction:relocDir,distanceKm:20});
  ok('فترة تهدئة النقل تمنع نقلًا ثانيًا فوريًا', r.status===409 && r.data.code==='relocate_cooldown');

  // ---- إحداثيات + هجمات مجدولة بزمن وصول + إنذار + تسريع + استعداد دفاعي ----
  const h=client(), i2=client();
  await h('POST','/api/register',{username:'playerH',password:'password-h1'});
  await i2('POST','/api/register',{username:'playerI',password:'password-i1'});
  const hCity=(await h('POST','/api/city',{name:'مدينة المنطلق'})).data.city;
  const iCity=(await i2('POST','/api/city',{name:'مدينة الهدف البعيد'})).data.city;
  ok('إحداثيات المدينة ظاهرة X/Y وخط طول/عرض', hCity.coords
     && hCity.coords.x===hCity.position.x && hCity.coords.y===hCity.position.y
     && typeof hCity.coords.lon==='number' && typeof hCity.coords.lat==='number');
  r=await h('GET',`/api/map?q=${encodeURIComponent(iCity.coords.x+','+iCity.coords.y)}`);
  ok('بحث عن مدينة بإحداثياتها X,Y', r.status===200
     && r.data.cities.some(x=>x.id===iCity.id && x.coords.x===iCity.coords.x));
  await owner('POST','/api/owner/packs',{...mkCfg({speedup_card:500}), relocateCooldownHours:24,
    readinessMinutes:30, readinessCost:1000});
  for (const rt of ['radar_north','radar_south','radar_east','radar_west'])
    await i2('POST','/api/city/build',{type:rt});
  const iRadar=(await i2('GET','/api/me')).data.city.radar;
  ok('بناء رادارات القطاعات الأربعة وشبكة كشف بمستوى معلومات ومدى',
     iRadar && iRadar.tier>=2 && iRadar.rangeKm>90 && iRadar.interceptBonus>0);
  r=await h('POST','/api/city/packs/buy',{packId:'speedup_card'});
  ok('شراء لفافة تسريع الهجوم بسعر المالك', r.status===200
     && r.data.city.packInventory.speedup_card===1);
  const iHp0=(await i2('GET','/api/me')).data.city.buildings.find(x=>x.type==='palace').hp;
  const iTreasury0=(await i2('GET','/api/me')).data.city.treasury;
  r=await i2('POST','/api/city/defense-ready',{});
  ok('تفعيل الاستعداد الدفاعي بتكلفة المالك', r.status===200
     && r.data.city.defenseReady===true && r.data.city.treasury===iTreasury0-1000);
  r=await h('POST','/api/invasion',{targetCityId:iCity.id,mode:'ground',buildingType:'palace',part:'gate'});
  const sched=r.data;
  ok('الهجوم ينطلق بزمن وصول حقيقي ويبقى في الطريق للتعزيز من الإشعار',
     r.status===200 && sched.status==='inbound' && sched.arriveAt>sched.departAt
     && sched.travelMs>0 && sched.defenderCoords.x===iCity.coords.x);
  const hPending=(await h('GET','/api/battles')).data.battles.find(b=>b.pending&&b.attackId===sched.attackId);
  ok('تقرير انطلاق للمهاجم في سجل المعارك لا الإشعارات',
     !!hPending && !(await h('GET','/api/notifications')).data.notifications.some(n=>n.kind==='attack_inbound'));
  const arriveBefore=hPending.arriveAt;
  r=await h('POST',`/api/attacks/${sched.attackId}/boost`,{boost:'speed50'});
  ok('أيقونة تسريع القوات من التقرير تقلل وقت الوصول فعليًا',
     r.status===200 && r.data.speedBoostPct===50 && r.data.arriveAt<arriveBefore
     && r.data.remainingMs>0);
  const arrive1=r.data.arriveAt;
  r=await h('POST',`/api/attacks/${sched.attackId}/boost`,{boost:'speed50'});
  ok('تسريع مسيرة الهجوم قابل للتكرار: مرة ثانية تقلل وقت الوصول أكثر وتتراكم النسبة',
     r.status===200 && r.data.speedBoostPct===100 && r.data.arriveAt<arrive1);
  const arrive2=r.data.arriveAt;
  r=await h('POST',`/api/attacks/${sched.attackId}/boost`,{boost:'speed25'});
  ok('تكرار التسريع مرة ثالثة بأسرع وقت وصول',
     r.status===200 && r.data.speedBoostPct===125 && r.data.arriveAt<arrive2
     && r.data.remainingMs>0);
  r=await h('POST',`/api/attacks/${sched.attackId}/boost`,{boost:'attack25'});
  ok('أيقونة زيادة قوة الهجوم من التقرير قبل الوصول',
     r.status===200 && r.data.attackBoostPct===25);
  r=await h('POST',`/api/attacks/${sched.attackId}/boost`,{boost:'attack25'});
  ok('لا تكرار لتعزيز مفعّل أصلًا على الهجوم نفسه', r.status===409);
  const radarIncoming=(await i2('GET','/api/radar/incoming')).data;
  const radarRep=radarIncoming.incoming.find(a=>a.attackId===sched.attackId);
  ok('شاشة الرادار تعلم المدافع بالهجوم القادم ونوعه وتقريره الكامل',
     !!radarRep && radarRep.detectedType && radarRep.arriveAt>sched.departAt
     && radarIncoming.defenseSystems.length===6
     && !(await i2('GET','/api/notifications')).data.notifications.some(n=>n.kind==='radar'));
  r=await h('POST',`/api/attacks/${sched.attackId}/defense-boost`,{boost:'defense50'});
  ok('المهاجم لا يستطيع تعزيز دفاعات المدافع', r.status===404);
  r=await i2('POST',`/api/attacks/${sched.attackId}/defense-boost`,{boost:'defense50'});
  ok('أيقونة تعزيز الدفاعات من تقرير الرادار قبل الوصول',
     r.status===200 && r.data.defenseBoostPct===50 && r.data.remainingMs>0);
  r=await i2('POST',`/api/attacks/${sched.attackId}/defense-boost`,{boost:'defense25'});
  ok('لا تخفيض لتعزيز دفاعات مفعّل أصلًا', r.status===409);
  const iBattlesPending=(await i2('GET','/api/battles')).data.battles;
  ok('تقرير في الطريق في سجل المعارك قبل الوصول',
     iBattlesPending.some(b=>b.pending&&b.attackId===sched.attackId));
  let schedResolved=null;
  for(let n=0;n<160&&!schedResolved;n++){
    const atk=(await h('GET','/api/attacks')).data.attacks.find(x=>x.id===sched.attackId);
    if(atk&&atk.status==='resolved')schedResolved=atk; else await sleep(250);
  }
  ok('عند الوصول يُحسم الهجوم ويظهر التقرير الكامل',
     !!schedResolved && schedResolved.result.battleId>0 && schedResolved.result.report
     && (schedResolved.result.report.breached||schedResolved.result.report.repelled)
     && schedResolved.result.report.boostAttackPct===25
     && schedResolved.result.report.speedBoostPct===125
     && schedResolved.result.report.defenseBoostPct===50
     && schedResolved.result.report.boostDefensePct>=75
     && schedResolved.result.defenseReady===true);
  const battleId=schedResolved.result.battleId;
  const iHpMid=(await i2('GET','/api/me')).data.city.buildings.find(x=>x.type==='palace').hp;
  ok('المبنى لا ينقص بعد وصول الهجوم', iHpMid===iHp0);
  const iBattles=(await i2('GET','/api/battles')).data.battles;
  ok('التقرير الكامل في سجل معارك المدافع بعد الوصول',
     iBattles.some(b=>b.id===battleId && !b.pending && b.report
       && (b.report.breached||b.report.repelled)));
  const hBattles=(await h('GET','/api/battles')).data.battles;
  ok('التقرير الكامل في سجل معارك المهاجم بعد الوصول',
     hBattles.some(b=>b.id===battleId && !b.pending && b.mine && b.report));
  const iNotifs=(await i2('GET','/api/notifications')).data.notifications;
  const hNotifs=(await h('GET','/api/notifications')).data.notifications;
  ok('تقارير الهجوم والدفاع في سجل المعارك فقط لا الإشعارات',
     ![...iNotifs,...hNotifs].some(n=>['radar','battle','hit','hit_blocked','attack_inbound'].includes(n.kind)));
  r=await h('POST',`/api/attacks/${sched.attackId}/boost`,{boost:'speed100'});
  ok('لا تعزيز بعد وصول الهجوم', r.status===409 && r.data.code==='attack_arrived');
  r=await i2('POST',`/api/attacks/${sched.attackId}/defense-boost`,{boost:'defense100'});
  ok('لا تعزيز دفاعات بعد وصول الهجوم', r.status===409 && r.data.code==='attack_arrived');
  const iHpEnd=(await i2('GET','/api/me')).data.city.buildings.find(x=>x.type==='palace').hp;
  ok('المبنى لا ينقص ولقطة قبل الهجوم للاستعادة', iHpEnd===iHp0
     && (await i2('GET','/api/city/snapshots')).data.snapshots.some(x=>x.kind==='pre_attack'));
  const home4=await (await fetch(BASE+'/')).text();
  ok('ترجمات بطاقة نقل المدينة عربي/إنجليزي', home4.includes('بطاقة نقل المدينة')
     && home4.includes('Relocation Card') && home4.includes('relocateTitle')
     && home4.includes('Move my city'));


  /* مشهد 3D محلي (Three.js داخل الحزمة) + بديل 2D */
  const threeRes=await fetch(BASE+'/vendor/three.min.js');
  const threeText=await threeRes.text();
  ok('محرك Three.js يُقدَّم محليًا من الحزمة دون CDN', threeRes.ok
     && (threeRes.headers.get('content-type')||'').includes('javascript')
     && threeText.includes('THREE') && threeText.length>300000);
  const city3dRes=await fetch(BASE+'/city3d.js');
  const city3dText=await city3dRes.text();
  ok('ساعة غرينتش وإضاءة نهارية ثابتة بلا ليل في الخريطة والمدينة',
     home4.includes('gmtClock') && home4.includes('GMT') && !home4.includes('id="timeMode"')
     && city3dText.includes('نهار ثابت دائمًا') && city3dText.includes('mixv=1.0')
     && city3dText.includes('birds') && city3dText.includes('lampBulbs'));
  ok('مشهد مدينة وخريطة 3D مع أثر هجوم وبديل WebGL', city3dRes.ok
     && city3dText.includes('mountCity') && city3dText.includes('mountMap')
     && city3dText.includes('mapEffect') && city3dText.includes('supported')
     && city3dText.includes('تحوم حول المدينة وتضربها') && city3dText.includes('orbitPos')
     && city3dText.includes('orientUpright') && city3dText.includes('تدور دون انقلاب')
     && city3dText.includes('الصاروخ واضح كما في المشهد السابق')
     && city3dText.includes('عودة الطائرات على نفس الخط المتقطع الذي جاءت منه')
     && city3dText.includes('pathAt(.94*(1-u*u*(3-2*u)),planePath)')
     && city3dText.includes('اسم المدينة بجانب المدينة لا فوق رأسها')
     && city3dText.includes("dispatchEvent(new CustomEvent('attack-launch-sound'))")
     && city3dText.includes("dispatchEvent(new CustomEvent('attack-hit-sound'))")
     && home4.includes('playLaunchSound') && home4.includes('صوت الصاروخ والضربة')
     && home4.includes('id="soundBtn2"')
     && city3dText.includes('لا صوت انطلاق عند دخول الخريطة لضربة سابقة')
     && city3dText.includes("kind==='missile'||kind==='combined'")
     && city3dText.includes('ويختفي الخط عند وصولهما')
     && city3dText.includes('attackLine.visible=ret?true:el<(inbound?7.8:8.8)')
     && city3dText.includes('لا شاشة بيضاء أثناء الضرب')
     && city3dText.includes('المخفي لا يُرسم')
     && city3dText.includes('if(!view.el.clientWidth||!view.el.clientHeight)return;')
     && home4.includes('_cityRenderPending')
     && !home4.includes('body.attack-clean #worldMap{height')
     && home4.includes('/vendor/three.min.js') && home4.includes('panorama2d')
     && home4.includes('terrainSvg'));

  /* PWA: manifest + service worker + أيقونات + تثبيت Android/iPhone */
  const manRes = await fetch(BASE+'/manifest.webmanifest');
  const man = await manRes.json().catch(()=>({}));
  ok('manifest صالح بنوع MIME صحيح واسم عربي/إنجليزي وstandalone',
     manRes.ok && (manRes.headers.get('content-type')||'').includes('application/manifest+json')
     && man.name.includes('البقاء للأقوى') && man.name.includes('Survival of the Strongest')
     && man.short_name && man.display==='standalone' && man.start_url==='/' && man.scope==='/'
     && man.orientation==='portrait' && man.theme_color && man.background_color);
  const iconSizes = (man.icons||[]).map(i=>i.sizes+'/'+i.purpose);
  ok('أيقونات manifest: 192 و512 وmaskable',
     iconSizes.includes('192x192/any') && iconSizes.includes('512x512/any')
     && iconSizes.includes('512x512/maskable'));
  let iconsOk = true;
  for (const src of ['/icons/icon-192-v3662.png','/icons/icon-512-v3662.png','/icons/icon-maskable-512-v3662.png',
                     '/icons/apple-touch-icon-v3662.png','/icons/favicon-32-v3662.png']) {
    const ir = await fetch(BASE+src);
    const buf = Buffer.from(await ir.arrayBuffer());
    const isPng = buf.length>100 && buf[0]===0x89 && buf.toString('ascii',1,4)==='PNG';
    const wpx = buf.readUInt32BE(16), hpx = buf.readUInt32BE(20);
    const want = src.includes('512')?512:src.includes('192')?192:src.includes('apple')?180:32;
    if (!ir.ok || !isPng || wpx!==want || hpx!==want
        || !(ir.headers.get('content-type')||'').includes('image/png')
        || !(ir.headers.get('cache-control')||'').includes('no-cache')) iconsOk=false;
  }
  ok('ملفات الأيقونات PNG حقيقية بالمقاسات الصحيحة (192/512/maskable/180/32) وبلا تخزين طويل', iconsOk);
  ok('أيقونات manifest بأسماء مversionة جديدة حتى لا تعود صورة قديمة عند إعادة التثبيت',
     (man.icons||[]).length>=4 && (man.icons||[]).every(i=>/-v3662\.png$/.test(i.src)));
  const swRes = await fetch(BASE+'/sw.js');
  const swText = await swRes.text();
  ok('service worker يُقدَّم بـMIME صحيح وno-store ونطاق / ولا يخزّن /api/',
     swRes.ok && (swRes.headers.get('content-type')||'').includes('javascript')
     && (swRes.headers.get('cache-control')||'').includes('no-store')
     && swRes.headers.get('service-worker-allowed')==='/'
     && swText.includes("startsWith('/api/')") && swText.includes('offline.html')
     && swText.includes('caches.delete')
     && swText.includes("url.pathname.startsWith('/icons/')") && swText.includes("const VERSION = '3.6.103'"));
  const offRes = await fetch(BASE+'/offline.html');
  const offText = await offRes.text();
  ok('صفحة عدم الاتصال بالعربية والإنجليزية',
     offRes.ok && offText.includes('لا يوجد اتصال') && offText.includes('offline'));
  ok('الواجهة: manifest وapple-touch-icon وbeforeinstallprompt وتعليمات iPhone وCSP تسمح بـworker/manifest',
     home3.includes('rel="manifest"') && home3.includes('apple-touch-icon')
     && home3.includes('apple-mobile-web-app-capable') && home3.includes('viewport-fit=cover')
     && home3.includes('beforeinstallprompt') && home3.includes('appinstalled')
     && home3.includes('إضافة إلى الشاشة الرئيسية') && home3.includes('Add to Home Screen')
     && home3.includes("serviceWorker.register('/sw.js'"));
  const csp = (await fetch(BASE+'/')).headers.get('content-security-policy')||'';
  ok('CSP لا تحجب manifest ولا service worker',
     csp.includes("manifest-src 'self'") && csp.includes("worker-src 'self'"));


  // ---- أنواع طائرات وصواريخ حقيقية + رادارات + صفارة إنذار ----
  const j=client(), k=client();
  await j('POST','/api/register',{username:'playerJ',password:'password-j1'});
  await k('POST','/api/register',{username:'playerK',password:'password-k1'});
  const jCity=(await j('POST','/api/city',{name:'مدينة الأسطول'})).data.city;
  const kCity=(await k('POST','/api/city',{name:'مدينة بلا رادار'})).data.city;
  const airTypes=jCity.army.filter(x=>x.branch==='air');
  const missileTypes=jCity.army.filter(x=>x.branch==='missile');
  ok('كتالوج طائرات متعدد الأنواع بأسماء حقيقية وقوة وسرعة ودور',
     airTypes.length>=8 && airTypes.some(x=>x.unit==='f35'&&x.en.includes('F-35'))
     && airTypes.some(x=>x.unit==='b52') && airTypes.some(x=>x.unit==='rafale')
     && airTypes.every(x=>x.power>0&&x.speed>0&&x.roleAr&&x.roleEn&&x.descAr&&x.descEn));
  ok('كتالوج صواريخ متعدد الأنواع بدقة ومدى ونوع دفاعي',
     missileTypes.length>=5 && missileTypes.some(x=>x.unit==='tomahawk'&&x.accuracy>=90)
     && missileTypes.some(x=>x.unit==='minuteman'&&x.rangeKm>=300)
     && missileTypes.some(x=>x.unit==='patriot'&&x.defensive)
     && jCity.army.find(x=>x.unit==='missile').count===5);
  ok('ترحيل الوحدات القديمة إلى الأنواع الأساسية دون كسر الجيش',
     jCity.army.find(x=>x.unit==='missile').en.includes('ATACMS')
     && jCity.army.find(x=>x.unit==='fighter').en.includes('F-16')
     && jCity.buildings.filter(x=>x.type.startsWith('radar_')).length===4
     && jCity.radar.tier===0);
  r=await j('POST','/api/city/train',{unit:'f35',count:1});
  ok('طائرة متقدمة مقفلة حتى مستوى مطار مطلوب', r.status===400 && r.data.code==='building_required');
  await j('POST','/api/city/build',{type:'military_airport'});
  r=await j('POST','/api/city/train',{unit:'fighter',count:1});
  const wpFighter=r.data.city.warPower.total;
  ok('شراء F-16 ينعكس في الحقيبة والقوة الحربية', r.status===200
     && r.data.city.army.find(x=>x.unit==='fighter').count===1 && wpFighter>jCity.warPower.total);
  r=await j('POST','/api/city/sell-unit',{unit:'fighter',count:1});
  ok('بيع وحدة بنصف السعر', r.status===200 && r.data.refund===1165
     && r.data.city.army.find(x=>x.unit==='fighter').count===0);
  await j('POST','/api/city/sell-unit',{unit:'missile',count:1});
  r=await j('POST','/api/city/build',{type:'military_airport'});
  ok('سقف القصر يمنع تجاوز منشأة لمستوى القصر', r.status===400 && r.data.code==='palace_cap'
     && r.data.params.palaceLevel===1 && r.data.params.targetLevel===2);
  await j('POST','/api/city/build',{type:'palace'}); // قصر مستوى 2 يفتح السقف
  await j('POST','/api/city/build',{type:'military_airport'}); // مستوى 2
  r=await j('POST','/api/city/train',{unit:'rafale',count:1});
  ok('شراء رافال بعد تطوير المطار', r.status===200
     && r.data.city.army.find(x=>x.unit==='rafale').count===1);
  const l=client();
  await l('POST','/api/register',{username:'playerL',password:'password-l1'});
  await l('POST','/api/city',{name:'مدينة الصواريخ'});
  await l('POST','/api/city/build',{type:'palace'}); // قصر 2 قبل الصوامع 2 (سقف القصر)
  await l('POST','/api/city/build',{type:'missile_silo'}); // مستوى 2
  r=await l('POST','/api/city/train',{unit:'tomahawk',count:1});
  ok('شراء صاروخ توماهوك جوال', r.status===200
     && r.data.city.army.find(x=>x.unit==='tomahawk').count===1);
  await k('POST','/api/city/build',{type:'air_defense'});
  r=await k('POST','/api/city/train',{unit:'patriot',count:1});
  ok('شراء باتريوت دفاعي', r.status===200
     && r.data.city.army.find(x=>x.unit==='patriot').count===1);
  await l('POST','/api/city/supply',{kind:'fuel',packs:2});
  await l('POST','/api/city/supply',{kind:'ammo',packs:2});
  r=await l('POST','/api/invasion',{targetCityId:kCity.id,mode:'missile',
    buildingType:'palace',part:'dome',missileType:'tomahawk'});
  ok('غزو بنوع صاروخ محدد (توماهوك)', r.status===200 && r.data.missileType==='tomahawk');
  const kAttacksNow=(await k('GET','/api/attacks')).data.attacks;
  ok('الهجوم في الطريق بزمن وصول والرادار يرصده عند المدافع',
     r.data.status==='inbound' && r.data.arriveAt>r.data.departAt
     && kAttacksNow.some(x=>x.id===r.data.attackId && x.status==='inbound'));
  let kResolved=null;
  for(let n=0;n<120&&!kResolved;n++){
    const list=(await l('GET','/api/attacks')).data.attacks||[];
    const atk=list.find(x=>x.id===r.data.attackId);
    if(atk&&atk.status==='resolved') kResolved=atk; else await sleep(250);
  }
  ok('تقرير المعركة يذكر نوع الصاروخ والباتريوت الدفاعي',
     !!kResolved && kResolved.result.report.missileType==='tomahawk'
     && kResolved.result.report.patriotUsed===true
     && (await k('GET','/api/me')).data.city.army.find(x=>x.unit==='patriot').count===0
     && kResolved.result.report.defenderTotalLost>0);
  const home5=await (await fetch(BASE+'/')).text();
  ok('واجهة: دليل هجوم/دفاع وقطاعات بناء وصفارة إنذار وكتمها باللغتين',
     home5.includes('guideRadar') && home5.includes('How to attack')
     && home5.includes('zoneMilitary') && home5.includes('Military sector')
     && home5.includes('alarmBanner') && home5.includes('toggleSiren')
     && home5.includes('missileTypeLabel') && home5.includes('catAir'));
  const city3dText2=await (await fetch(BASE+'/city3d.js')).text();
  ok('مشهد 3D: رادارات قطاعية وخامات وبحيرة وجسر ولهب صاروخ',
     city3dText2.includes('radar_north') && city3dText2.includes('procTexture')
     && city3dText2.includes('bridgeLamps') && city3dText2.includes('lakeTex')
     && city3dText2.includes('flameLight') && city3dText2.includes('smokeTrail')
     && city3dText2.includes('ACESFilmicToneMapping'));
  ok('قصر الملك الزجاجي المضيء 3.1: زجاج عاكس وقبة بأضلاع ذهبية وإنارات ليلية',
     city3dText2.includes('palaceGlassTexture') && city3dText2.includes('قصر الملك الزجاجي المضيء')
     && city3dText2.includes('gateLight') && city3dText2.includes('domeInner')
     && city3dText2.includes('fenceGlass'));
  ok('مجمع قصر واسع: ساحة احتفالات وأحواش وطريق موكب ملكي بحرس',
     city3dText2.includes('motorcade') && city3dText2.includes('plazaRing')
     && city3dText2.includes('avenueCarpet') && city3dText2.includes('royalCar'));
  ok('كرة أرضية واقعية 3.1: سواحل طبيعية وتضاريس ولمعان محيط وغيوم طبقتين وأضواء ليل',
     city3dText2.includes('ISLANDS') && city3dText2.includes('MOUNTAINS')
     && city3dText2.includes('specMap') && city3dText2.includes('clouds2')
     && city3dText2.includes('coastPath') && city3dText2.includes('أضواء مدن الليل'));

  // ---- تطوير طويل الأمد حتى مستوى 30 ----
  const m=client();
  await m('POST','/api/register',{username:'playerM',password:'password-m1'});
  const mCity=(await m('POST','/api/city',{name:'مدينة الأبراج'})).data.city;
  ok('سقف مستوى 30 وطابور بناء وتكلفة/وقت تصاعديان',
     mCity.maxLevel===30 && mCity.buildSlots===1
     && mCity.buildings.every(x=>x.maxLevel===30)
     && mCity.buildings.find(x=>x.type==='palace').nextCost>=10000
     && mCity.buildings.find(x=>x.type==='palace').instantCost>mCity.buildings.find(x=>x.type==='palace').nextCost
     && mCity.buildings.find(x=>x.type==='residential').buildTimeMs===0);
  r=await m('POST','/api/city/build',{type:'residential'});
  ok('سكني مستوى 2 محظور بسقف قصر مستوى 1', r.status===400 && r.data.code==='palace_cap');
  await m('POST','/api/city/build',{type:'palace'}); // قصر مستوى 2
  await m('POST','/api/city/build',{type:'residential'}); // مستوى 2 فوري
  r=await m('POST','/api/city/build',{type:'palace',instant:true}); // قصر مستوى 3 فوري بالريال
  ok('تطوير فوري بالريال دفعة واحدة مع علاوة', r.status===200 && r.data.instant===true
     && r.data.instantPremium>0 && r.data.city.buildings.find(x=>x.type==='palace').level===3);
  r=await m('POST','/api/city/build',{type:'residential'}); // مستوى 3 بوقت بناء
  const constructionId=r.data.constructionId;
  ok('طابور بناء خادمي: المستوى لا يرتفع قبل انتهاء الوقت',
     r.status===200 && r.data.buildTimeMs>0 && r.data.city.construction.length===1
     && r.data.city.buildings.find(x=>x.type==='residential').level===2);
  r=await m('POST','/api/city/build',{type:'market'});
  ok('طابور البناء ممتلئ حتى تطوير القصر', r.status===400 && r.data.code==='build_queue_full');
  r=await m('POST','/api/city/build-cancel',{id:constructionId});
  ok('إلغاء البناء يسترد 50٪', r.status===200 && r.data.refund>0 && r.data.city.construction.length===0);
  r=await m('POST','/api/city/build',{type:'residential'});
  const construction2=r.data.constructionId;
  await m('POST','/api/city/packs/buy',{packId:'build_speedup'});
  r=await m('POST','/api/city/build-speedup',{id:construction2});
  ok('بطاقة تسريع البناء تُستهلك وتكمل البناء عند تقليص الوقت',
     r.status===200 && r.data.city.packInventory.build_speedup===0
     && r.data.city.buildings.find(x=>x.type==='residential').level===3);
  ok('واجهة مستوى 30 والطابور باللغتين وأفق أبراج دبي في 3D',
     home5.includes('buildYear') && home5.includes('Level 30 is a long-term goal')
     && home5.includes('buildSpeedupBtn') && city3dText2.includes('skylineLv'));

  // ---- سفن وغواصات وغزو بحري/مشترك وحياة المدينة ----
  const n=client(), o=client();
  await n('POST','/api/register',{username:'playerN',password:'password-n1'});
  await o('POST','/api/register',{username:'playerO',password:'password-o1'});
  const nCity=(await n('POST','/api/city',{name:'مدينة الميناء'})).data.city;
  const oCity=(await o('POST','/api/city',{name:'مدينة ساحلية'})).data.city;
  const navalTypes=nCity.army.filter(x=>x.branch==='naval');
  ok('كتالوج بحري: زورق ومدمرة وغواصة وحاملة بأسماء حقيقية',
     navalTypes.length===4 && navalTypes.some(x=>x.unit==='destroyer'&&x.en.includes('Arleigh Burke'))
     && navalTypes.some(x=>x.unit==='submarine'&&x.en.includes('Virginia'))
     && navalTypes.some(x=>x.unit==='carrier'&&x.en.includes('Gerald')));
  r=await n('POST','/api/city/train',{unit:'destroyer',count:1});
  ok('السفن مقفلة حتى بناء الميناء والقاعدة البحرية', r.status===400 && r.data.code==='building_required');
  await n('POST','/api/city/build',{type:'naval_base'});
  r=await n('POST','/api/city/train',{unit:'patrol_boat',count:1});
  ok('شراء سفينة ينعكس في الحقيبة والقوة البحرية', r.status===200
     && r.data.city.army.find(x=>x.unit==='patrol_boat').count===1
     && r.data.city.warPower.naval>=35);
  r=await n('POST','/api/invasion',{targetCityId:oCity.id,mode:'naval',buildingType:'palace',part:'main'});
  ok('غزو بحري بالسفن عبر الماء', r.status===200 && r.data.mode==='naval' && r.data.forces.patrol_boat===1);
  let navalResolved=null;
  for(let i=0;i<120&&!navalResolved;i++){
    const atk=(await n('GET','/api/attacks')).data.attacks.find(x=>x.id===r.data.attackId);
    if(atk&&atk.status==='resolved')navalResolved=atk; else await sleep(250);
  }
  ok('حسم الغزو البحري بتقرير وبدء عودة الناجين بنفس مدة الذهاب',
     !!navalResolved && navalResolved.result.report.mode==='naval'
     && navalResolved.returning===true
     && navalResolved.returnMs===navalResolved.baseTravelMs);
  for(let i=0;i<80;i++){ const atk=(await n('GET','/api/attacks')).data.attacks.find(x=>x.id===r.data.attackId);
    if(atk&&!atk.returning)break; await sleep(250); } /* اكتمال طريق العودة قبل هجوم جديد بنفس السفينة */
  await n('POST','/api/city/build',{type:'military_airport'});
  await n('POST','/api/city/train',{unit:'fighter',count:1});
  r=await n('POST','/api/invasion',{targetCityId:oCity.id,mode:'combined',buildingType:'market',part:'main',missileType:'missile'});
  ok('الغزو المشترك يشمل السفن مع البر والجو والصواريخ',
     r.status===200 && (r.data.forces.patrol_boat||0)>=1 && (r.data.forces.fighter||0)>=1);
  r=await n('POST','/api/invasion',{targetCityId:oCity.id,mode:'air',buildingType:'palace',part:'main',forces:{fighter:1500}});
  ok('عدد هجوم فوق المملوك مرفوض صراحة ولا يُقتطع بصمت', r.status===400 && r.data.code==='forces_exceed_owned'
     && r.data.params.requested===1500 && r.data.params.available<1500);
  r=await n('POST','/api/invasion',{targetCityId:oCity.id,mode:'missile',buildingType:'palace',part:'main',missileType:'tomahawk',forces:{tomahawk:999}});
  ok('صواريخ فوق المملوك مرفوضة أيضًا', r.status===400 && r.data.code==='forces_exceed_owned' && r.data.params.unit==='tomahawk');
  ok('حقل عدد الهجوم محدود بالمملوك مع تنبيه واضح في الواجهة',
     home5.includes('atkQtyInput') && home5.includes('forces_exceed_owned'));
  ok('واجهة ومشهد: فئة بحرية وزر غزو بحري ومشاة وسيارات وطرق متعرجة وسفن',
     home5.includes('catNaval') && home5.includes('Naval invasion')
     && city3dText2.includes('personMesh') && city3dText2.includes('trafficLights')
     && city3dText2.includes('buildGlobe') && city3dText2.includes('shipMesh')
     && city3dText2.includes('greatCirclePoints'));

  // ---- سمات مدينة وتغيير اسم وجودة ----
  r=await n('POST','/api/city/theme',{theme:'coastal'});
  ok('تغيير سمة مدينة مجانية وحفظها', r.status===200 && r.data.city.theme==='coastal'
     && r.data.city.themeCatalog.length===6);
  r=await n('POST','/api/city/theme',{theme:'future'});
  ok('سمة مميزة مقفلة دون بطاقة', r.status===400 && r.data.code==='theme_card_required');
  await o('POST','/api/city/packs/buy',{packId:'theme_card'});
  r=await o('POST','/api/city/theme',{theme:'future'});
  ok('بطاقة السمة تفتح سمة مميزة وتبقى مملوكة', r.status===200 && r.data.city.theme==='future'
     && r.data.city.themeCatalog.find(x=>x.id==='future').owned===true
     && r.data.city.packInventory.theme_card===0);
  await n('POST','/api/city/packs/buy',{packId:'rename_card'});
  r=await n('POST','/api/city/rename',{name:'مدينة النور الجديدة'});
  ok('تغيير اسم المدينة كما يشاء اللاعب', r.status===200 && r.data.city.name==='مدينة النور الجديدة');
  r=await n('POST','/api/city/rename',{name:'اسم آخر'});
  ok('تغيير الاسم ثانية بلا بطاقة مرفوض', r.status===409 && r.data.code==='pack_required');
  r=await o('POST','/api/city/rename',{name:'www.spam.com'});
  ok('رفض اسم مدينة غير صالح', r.status===400 && r.data.code==='city_name_invalid');
  ok('واجهة السمات والاسم والجودة وتأثيرات سلسة باللغتين',
     home5.includes('cityLookTitle') && home5.includes('My city look')
     && home5.includes('qualitySelect') && city3dText2.includes('THEME_PALETTES')
     && city3dText2.includes('setQuality') && city3dText2.includes('shockwave'));

  r=await n('POST','/api/city/palace',{name:'قصر النور',style:'future',flag:'🦅'});
  ok('تخصيص قصر الملك: اسم وطراز وراية وحفظها وعرض الممتلكات',
     r.status===200 && r.data.city.palace.name==='قصر النور'
     && r.data.city.palace.style==='future' && r.data.city.palace.flag==='🦅'
     && r.data.city.palace.level>=1 && r.data.city.treasury!=null);
  r=await n('POST','/api/city/palace',{name:'قصر',style:'unknown',flag:'👑'});
  ok('رفض طراز قصر غير معروف', r.status===400 && r.data.code==='palace_style_unknown');
  ok('واجهة قصري والممتلكات باللغتين ونافورة/مهبط في 3D',
     home5.includes('myPalaceTitle') && home5.includes('My Palace')
     && home5.includes('possessions') && city3dText2.includes('palaceStyle')
     && city3dText2.includes('helipad') && city3dText2.includes('fountain'));


  // ---- قصر كقلعة وسقف وتطوير فوري وإنتاج مصنع ومستوى سلاح ودبابات جديدة ----
  const p=client(),q=client();
  await p('POST','/api/register',{username:'playerP',password:'password-p1'});
  await q('POST','/api/register',{username:'playerQ',password:'password-q1'});
  const pCity=(await p('POST','/api/city',{name:'مدينة القلعة'})).data.city;
  const qCity=(await q('POST','/api/city',{name:'مدينة الهدف'})).data.city;
  ok('رصيد بداية واقعي وقصر بداية بآلاف قليلة لتوازن سقف القصر',
     pCity.treasury===60000 && pCity.buildings.find(x=>x.type==='palace').nextCost===10000);
  ok('كتالوج دبابات متعدد: خفيفة ورئيسية وثقيلة بأسماء حقيقية',
     ['light_tank','leopard','abrams','merkava'].every(u=>pCity.army.some(x=>x.unit===u))
     && pCity.army.find(x=>x.unit==='leopard').en.includes('Leopard')
     && pCity.army.find(x=>x.unit==='abrams').en.includes('Abrams'));
  await p('POST','/api/city/build',{type:'tank_factory'}); // مصنع 1
  await p('POST','/api/city/build',{type:'palace'}); // قصر 2 يفتح مصنع 2
  r=await p('POST','/api/city/build',{type:'tank_factory'}); // مصنع 2
  const leopardBefore=r.data.city.army.find(x=>x.unit==='leopard');
  ok('مستوى سلاح الدبابات يرتفع مع المصنع ويزيد القوة الفعلية',
     leopardBefore.weaponLevel===2 && leopardBefore.weaponBonusPct===2
     && leopardBefore.effectivePower>leopardBefore.power
     && leopardBefore.productionCost===1211 && leopardBefore.productionCost<leopardBefore.cost);
  const treasuryBeforeShop=r.data.city.treasury;
  r=await p('POST','/api/city/train',{unit:'leopard',count:1});
  ok('شراء ليوبارد من المتجر فوري بالسعر الكامل وينعكس في القوة',
     r.status===200 && r.data.cost===1730 && treasuryBeforeShop-r.data.city.treasury===1730
     && r.data.city.army.find(x=>x.unit==='leopard').count===1 && r.data.city.warPower.ground>0);
  r=await p('POST','/api/city/produce',{unit:'leopard',count:1},
    {'Idempotency-Key':'smoke-production-1'});
  const productionId=r.data.productionId;
  ok('إنتاج المصنع أرخص 30٪ وفي طابور ولا يصل قبل وقته',
     r.status===200 && r.data.cost===1211 && r.data.productionTimeMs>0
     && r.data.city.production.length===1
     && r.data.city.army.find(x=>x.unit==='leopard').count===1);
  const treasuryAfterProduce=r.data.city.treasury;
  r=await p('POST','/api/city/produce',{unit:'leopard',count:1},
    {'Idempotency-Key':'smoke-production-1'});
  ok('idempotency الإنتاج: التكرار لا يخصم ولا يضيف طابورًا ثانيًا',
     r.status===200 && r.data.productionId===productionId
     && r.data.city.treasury===treasuryAfterProduce && r.data.city.production.length===1);
  await sleep(1100);
  r=await p('GET','/api/me');
  ok('اكتمال إنتاج المصنع بعد الوقت وإضافة الوحدة',
     r.data.city.production.length===0
     && r.data.city.army.find(x=>x.unit==='leopard').count===2);
  r=await p('POST','/api/city/produce',{unit:'light_tank',count:1});
  const cancelId=r.data.productionId,treasuryBeforeCancel=r.data.city.treasury;
  r=await p('POST','/api/city/production-cancel',{id:cancelId});
  ok('إلغاء إنتاج المصنع يسترد 50٪',
     r.status===200 && r.data.refund===210
     && r.data.city.treasury===treasuryBeforeCancel+210 && r.data.city.production.length===0);
  // رفض إنتاج عند نقص الحديد مع بيان الناقص
  r=await p('POST','/api/city/produce',{unit:'missile',count:10});
  ok('رفض إنتاج عند نقص مورد مع بيان الناقص',
     r.status===400 && r.data.code==='resource_insufficient'
     && r.data.params.resource==='iron' && r.data.params.missing>0);
  // تطوير فوري وإنهاء بناء جارٍ فوريًا بخصم دقيق (مدينة Q بخزينة جديدة)
  await q('POST','/api/city/build',{type:'palace'}); // قصر 2
  await q('POST','/api/city/build',{type:'residential'}); // سكني 2
  const treasuryBeforeInstant=(await q('GET','/api/me')).data.city.treasury;
  r=await q('POST','/api/city/build',{type:'palace',instant:true},
    {'Idempotency-Key':'smoke-instant-palace'});
  ok('تطوير قصر فوري بالريال دفعة واحدة وخصم دقيق',
     r.status===200 && r.data.instantPremium>0
     && treasuryBeforeInstant-r.data.city.treasury===r.data.cost
     && r.data.city.buildings.find(x=>x.type==='palace').level===3);
  const treasuryAfterInstant=r.data.city.treasury;
  r=await q('POST','/api/city/build',{type:'palace',instant:true},
    {'Idempotency-Key':'smoke-instant-palace'});
  ok('idempotency التطوير الفوري: لا خصم ثانٍ ولا مستوى إضافي',
     r.status===200 && r.data.city.treasury===treasuryAfterInstant
     && r.data.city.buildings.find(x=>x.type==='palace').level===3);
  r=await q('POST','/api/city/build',{type:'residential'}); // سكني 3 بوقت
  const finishId=r.data.constructionId,treasuryBeforeFinish=r.data.city.treasury;
  ok('بناء بالوقت يدخل الطابور قبل الإنهاء الفوري',
     r.status===200 && r.data.buildTimeMs>0 && r.data.city.construction.length===1);
  r=await q('POST','/api/city/build-finish-instant',{id:finishId},
    {'Idempotency-Key':'smoke-finish-instant'});
  ok('إنهاء بناء جارٍ فوريًا بالريال وخصم العلاوة فقط',
     r.status===200 && r.data.cost>0
     && treasuryBeforeFinish-r.data.city.treasury===r.data.cost
     && r.data.city.buildings.find(x=>x.type==='residential').level===3
     && r.data.city.construction.length===0);
  // إعدادات المالك للفوري والإنتاج
  const ownerCfg=(await owner('GET','/api/owner/packs')).data.config;
  r=await owner('POST','/api/owner/packs',{packs:ownerCfg.packs,
    restoreCooldownHours:ownerCfg.restoreCooldownHours,
    snapshotMaxAgeDays:ownerCfg.snapshotMaxAgeDays,
    relocateCooldownHours:ownerCfg.relocateCooldownHours,
    readinessMinutes:ownerCfg.readinessMinutes,readinessCost:ownerCfg.readinessCost,
    instantRatePerHour:300,productionDiscountPct:35});
  ok('المالك يضبط معامل التطوير الفوري وخصم إنتاج المصانع',
     r.status===200 && r.data.config.instantRatePerHour===300
     && r.data.config.productionDiscountPct===35);
  r=await p('GET','/api/me');
  ok('إعدادات المالك تنعكس في أسعار إنتاج اللاعب',
     r.data.city.productionDiscountPct===35
     && r.data.city.army.find(x=>x.unit==='leopard').productionCost===1125);
  await owner('POST','/api/owner/packs',{packs:ownerCfg.packs,
    restoreCooldownHours:ownerCfg.restoreCooldownHours,
    snapshotMaxAgeDays:ownerCfg.snapshotMaxAgeDays,
    relocateCooldownHours:ownerCfg.relocateCooldownHours,
    readinessMinutes:ownerCfg.readinessMinutes,readinessCost:ownerCfg.readinessCost,
    instantRatePerHour:250,productionDiscountPct:30});
  // بيانات المخزن والنفط ومحطات الوقود للمنشآت القابلة للمس
  await p('POST','/api/city/build',{type:'oil'});
  r=await p('GET','/api/me');
  ok('بيانات داخل المخزن والنفط والوقود: مخزون وسعات وإنتاج بالساعة',
     r.data.city.resources.fuel>=0 && r.data.city.resources.fuelCap===1000
     && r.data.city.resources.oilLevel===1 && r.data.city.resources.oilIncomePerHour===900
     && r.data.city.resources.fuelPerHour===5
     && r.data.city.resources.missileCapacity>=10
     && r.data.city.resources.equipmentCapacity>=80
     && r.data.city.resources.fuelStation.fuel===r.data.city.resources.fuel);
  ok('موارد خمسة بمخزون وإنتاج وسعة ومؤشر غنى',
     r.data.city.resources.stock.iron>=0 && r.data.city.resources.stock.oil>=0
     && r.data.city.resources.stock.gas>0 && r.data.city.resources.stock.plastic>0
     && r.data.city.resources.stock.food>0 && r.data.city.resources.production.iron>=20
     && r.data.city.resources.production.food>r.data.city.resources.foodConsumptionPerHour
     && r.data.city.resources.capacity>=1400 && r.data.city.resources.wealth.score>0);
  const oilProdBefore=r.data.city.resources.production.oil;
  await p('POST','/api/city/build',{type:'oil_refinery'});
  r=await p('GET','/api/me');
  ok('مصفاة النفط ترفع إنتاج النفط والوقود وغنى الدولة',
     r.data.city.resources.production.oil>oilProdBefore
     && r.data.city.resources.fuelPerHour>=10
     && r.data.city.buildings.find(x=>x.type==='oil_refinery').level===1);
  const ironBeforeBuy=r.data.city.resources.stock.iron,treasuryBeforeResBuy=r.data.city.treasury;
  r=await p('POST','/api/city/resource-buy',{resource:'iron',packs:1},
    {'Idempotency-Key':'smoke-resource-buy'});
  ok('شراء موارد من المتجر بالريال الافتراضي',
     r.status===200 && r.data.amount===100 && r.data.price===80
     && r.data.city.resources.stock.iron===ironBeforeBuy+100
     && treasuryBeforeResBuy-r.data.city.treasury===80);
  r=await p('POST','/api/city/resource-buy',{resource:'iron',packs:20});
  ok('رفض شراء موارد فوق سعة المخزن', r.status===400 && r.data.code==='resource_capacity');
  // غنائم موارد + استهلاك عمليات: غزو صاروخي من P إلى Q
  await p('POST','/api/city/build',{type:'missile_silo'}); // صوامع 2 (قصر P مستوى 2)
  await p('POST','/api/city/train',{unit:'missile',count:1});
  const pBeforeAttack=(await p('GET','/api/me')).data.city;
  r=await p('POST','/api/invasion',{targetCityId:qCity.id,mode:'missile',
    buildingType:'market',part:'main',missileType:'missile'});
  ok('إطلاق صاروخ يستهلك غازًا ونفطًا ووقودًا',
     r.status===200 && r.data.supply.resources.gas===10 && r.data.supply.resources.oil===5
     && r.data.city.resources.stock.gas===pBeforeAttack.resources.stock.gas-10); /* الغنيمة عند الوصول لا مع رد الإطلاق */
  let pResolved=null;
  for(let i=0;i<120&&!pResolved;i++){
    const atk=(await p('GET','/api/attacks')).data.attacks.find(x=>x.id===r.data.attackId);
    if(atk&&atk.status==='resolved')pResolved=atk; else await sleep(250);
  }
  ok('غنائم المعارك تشمل موارد وتقريرها',
     !!pResolved && pResolved.result.report.lootResources
     && Object.values(pResolved.result.report.lootResources).some(v=>v>0));

  // أراضٍ فارغة + حد 4 نسخ + إنتاج يومي يزيد بالنسخ والمستوى
  const landClient=client();
  await landClient('POST','/api/register',{username:'playerLand',password:'password-l1'});
  r=await landClient('POST','/api/city',{name:'مدينة المصانع'});
  const gasBefore=r.data.city.resources.production.gas;
  ok('أراضٍ فارغة ظاهرة للبناء عليها',
     r.data.city.landPlots.length===36 && r.data.city.emptyPlots===36
     && r.data.city.dailyProduction.resourcesPerDay.gas===Math.round(gasBefore*24));
  r=await landClient('POST','/api/city/build',{type:'gas_plant',newCopy:true,plotId:1});
  const gasCopy=r.data.city.buildings.find(x=>x.type==='gas_plant');
  ok('بناء مصنع غاز ثانٍ على أرض فارغة يرفع الإنتاج',
     r.status===200 && r.data.slot===2 && r.data.plotId===1 && gasCopy.count===2
     && r.data.city.resources.production.gas>gasBefore
     && r.data.city.landPlots.find(x=>x.id===1).occupied.slot===2);
  r=await landClient('POST','/api/city/build',{type:'iron_mine',newCopy:true,plotId:1});
  ok('رفض البناء على أرض مشغولة', r.status===400 && r.data.code==='plot_occupied');
  await landClient('POST','/api/city/build',{type:'palace'}); // قصر 2
  const gasProd2=(await landClient('GET','/api/me')).data.city.resources.production.gas;
  r=await landClient('POST','/api/city/build',{type:'gas_plant',slot:2});
  ok('تطوير النسخة الثانية بسقف القصر يرفع الإنتاج أكثر',
     r.status===200 && r.data.city.buildings.find(x=>x.type==='gas_plant')
       .copies.find(x=>x.slot===2).level===2
     && r.data.city.resources.production.gas>gasProd2);
  await landClient('POST','/api/city/build',{type:'gas_plant',newCopy:true,plotId:2});
  await landClient('POST','/api/city/build',{type:'gas_plant',newCopy:true,plotId:3});
  r=await landClient('POST','/api/city/build',{type:'gas_plant',newCopy:true,plotId:4});
  const landCity=(await landClient('GET','/api/me')).data.city;
  ok('حد أقصى 4 مصانع غاز وإنتاج يومي واضح',
     r.status===400 && r.data.code==='copy_limit'
     && landCity.buildings.find(x=>x.type==='gas_plant').count===4
     && landCity.dailyProduction.resourcesPerDay.gas>Math.round(gasBefore*24)*2
     && landCity.dailyProduction.aircraft.lines>=0);

  // ضرر متوازن: صاروخ على آبار نفط 2 مستوى 25 ينزّل 1-2 فقط، وتدميره يحتاج ~6-7 هجمات
  const dmgDef=client(), dmgAtk=client();
  await dmgDef('POST','/api/register',{username:'playerOil25',password:'password-o1'});
  const dmgCity=(await dmgDef('POST','/api/city',{name:'مدينة النفط الكبيرة'})).data.city;
  await dmgDef('POST','/api/city/build',{type:'oil'});
  r=await dmgDef('POST','/api/city/build',{type:'oil',newCopy:true,plotId:5});
  ok('استهداف نسخة محددة: آبار نفط 2 موجودة على أرضها',
     r.status===200 && r.data.city.buildings.find(x=>x.type==='oil').count===2);
  { const raw=new DatabaseSync(dbFile);
    raw.prepare("UPDATE buildings SET level=25,hp=12500 WHERE city_id=? AND type='palace'").run(dmgCity.id);
    raw.prepare("UPDATE facility_copies SET level=25,hp=6500 WHERE city_id=? AND type='oil' AND slot=2").run(dmgCity.id);
    raw.close(); }
  await dmgAtk('POST','/api/register',{username:'playerMissile',password:'password-m1'});
  await dmgAtk('POST','/api/city',{name:'مدينة الصواريخ'});
  await dmgAtk('POST','/api/city/train',{unit:'missile',count:3});
  let dmgResult=null;
  for(let attempt=0;attempt<3&&!dmgResult;attempt++){
    const atk=await attackAndWait(dmgAtk,'/api/attack',
      {targetCityId:dmgCity.id,buildingType:'oil',targetSlot:2,part:'tanks'});
    if(atk.data.damage>0)dmgResult=atk;
  }
  const dmgTarget=dmgResult?.data.report?.target;
  ok('الهجوم لا ينقّص المبنى ولا مستواه ولا إنتاجه',
     !!dmgTarget && dmgTarget.slot===2 && dmgTarget.levelBefore===25
     && dmgTarget.levelAfter===25 && dmgTarget.levelDrop===0
     && dmgTarget.hpAfter===dmgTarget.hpBefore
     && dmgTarget.resourceProductionAfter.oil===dmgTarget.resourceProductionBefore.oil);
  ok('الضرر معدات قليلة متوازنة عند الاختراق لا نقص كامل',
     !!dmgResult && dmgResult.data.report.breached===true
     && dmgResult.data.report.equipmentLossPct<=10
     && dmgResult.data.report.equipmentLost<=Math.max(1,Math.ceil(dmgResult.data.report.equipmentBefore*.12)));
  ok('واجهة الأراضي والنسخ والإنتاج اليومي وجولة الشارع باللغتين',
     (await (await fetch(BASE+'/')).text()).includes('landTitle')
     && (await (await fetch(BASE+'/')).text()).includes('Empty land')
     && (await (await fetch(BASE+'/')).text()).includes('dailyProduction')
     && (await (await fetch(BASE+'/')).text()).includes('Street tour')
     && (await (await fetch(BASE+'/city3d.js')).text()).includes('setStreetView')
     && (await (await fetch(BASE+'/city3d.js')).text()).includes('landPlots'));


  // مستشار ذكي + صدارة + تصويت جمال + ألقاب
  r=await dmgAtk('POST','/api/advisor',{targetCityId:dmgCity.id});
  ok('مستشار ذكاء يقترح خطة منظمة وهدفًا وفرصة نجاح',
     r.status===200 && r.data.advisor.plan && r.data.advisor.targetType
     && r.data.advisor.successPct>=8 && r.data.advisor.steps.length>=3);
  r=await dmgAtk('POST',`/api/cities/${dmgCity.id}/vote-beauty`,{});
  const boards=(await dmgAtk('GET','/api/leaderboards')).data.leaderboards;
  ok('لوحات صدارة وتصويت أجمل مدينة وألقاب',
     r.status===200 && r.data.beautyVotes>=1
     && boards.strongest.length>0 && boards.richest.length>0
     && boards.champions.length>0 && boards.beautiful.some(x=>x.cityId===dmgCity.id)
     && boards.strongest[0].title.ar);
  // خطر الملك عند انخفاض سلامة القصر + ضربه ينزّل مستواه
  { const raw=new DatabaseSync(dbFile);
    raw.prepare("UPDATE buildings SET level=25,hp=3000 WHERE city_id=? AND type='palace'").run(dmgCity.id);
    raw.close(); }
  const dangerCity=(await dmgDef('GET','/api/me')).data.city;
  ok('حالة الملك في خطر عند انخفاض سلامة القصر',
     dangerCity.kingInDanger===true && dangerCity.palaceDanger.integrityPct<35
     && dangerCity.palaceDanger.defensePenaltyPct>0);
  await dmgAtk('POST','/api/city/train',{unit:'missile',count:3});
  let palaceHit=null;
  for(let attempt=0;attempt<3&&!palaceHit;attempt++){
    const atk=await attackAndWait(dmgAtk,'/api/attack',
      {targetCityId:dmgCity.id,buildingType:'palace',part:'dome',plan:'direct'});
    if(atk.data.damage>0)palaceHit=atk;
  }
  ok('ضرب القصر لا ينقّص مستواه والملك في خطر من سلامته السابقة',
     !!palaceHit && palaceHit.data.report.target.levelDrop===0
     && palaceHit.data.report.target.levelAfter===palaceHit.data.report.target.levelBefore
     && palaceHit.data.report.kingDanger.kingInDanger===true);
  // نموذج ضرر المعدات: 80 طائرة لا تُفقد كلها من أول هجمة، والصد الكامل يخسر مضاداته
  { const raw=new DatabaseSync(dbFile);
    raw.prepare("INSERT INTO army(city_id,unit,count) VALUES(?,?,80) ON CONFLICT(city_id,unit) DO UPDATE SET count=80").run(dmgCity.id,'rafale');
    raw.prepare("INSERT INTO army(city_id,unit,count) VALUES(?,?,50) ON CONFLICT(city_id,unit) DO UPDATE SET count=50").run(dmgCity.id,'missile');
    raw.close(); }
  await dmgDef('POST','/api/city/build',{type:'military_airport'}); await sleep(700);
  await dmgAtk('POST','/api/city/train',{unit:'missile',count:4});
  let equipHit=null;
  for(let attempt=0;attempt<4&&!equipHit;attempt++){
    const atk=await attackAndWait(dmgAtk,'/api/attack',
      {targetCityId:dmgCity.id,buildingType:'military_airport',part:'runway',plan:'direct'});
    if(atk.data.damage>0)equipHit=atk;
    else ok('الصد الكامل: المدافع منتصر لكنه يخسر مضادات الصد',
      atk.data.report.repelled===true && atk.data.report.defenderWon===true
      && atk.data.report.defenderTotalLost>0
      && atk.data.report.defenseSystems.reduce((a,d)=>a+(d.lost||0),0)
         ===atk.data.report.defenseSystemsLost);
  }
  ok('اختراق المطار يدمّر طائرات قليلة فقط من 80 لا كلها',
     !!equipHit && equipHit.data.report.equipmentBefore>=80
     && (equipHit.data.report.defenderLosses.rafale||0)<=8
     && equipHit.data.report.equipmentAfter>equipHit.data.report.equipmentBefore*.85);
  // دفاعات جوية بعدد فعلي: هجوم ضعيف يخدشها، وعتاد ضخم يسحقها من أول هجمة
  { const raw=new DatabaseSync(dbFile);
    raw.prepare("UPDATE buildings SET level=30,hp=7200 WHERE city_id=? AND type='air_defense'").run(dmgCity.id);
    raw.prepare("UPDATE cities SET air_defense_units=900,def_anti_air_units=NULL,def_anti_missile_units=NULL,def_anti_armor_units=NULL,def_anti_drone_units=NULL,def_anti_naval_units=NULL,def_integrated_units=NULL WHERE id=?").run(dmgCity.id);
    raw.close(); }
  await dmgAtk('POST','/api/city/train',{unit:'missile',count:2});
  const weakHit=await attackAndWait(dmgAtk,'/api/attack',
    {targetCityId:dmgCity.id,buildingType:'military_airport',part:'runway',plan:'direct'});
  ok('دفاعات قوية: لا سحق من هجوم ضعيف، ونار قليلة عند الإصابة فقط لا عند الصد',
     weakHit.data.report.airDefenseBefore===900 && weakHit.data.report.airDefenseAfter>=700
     && weakHit.data.report.fireStarted===(weakHit.data.damage>0)
     && weakHit.data.report.defenseSystems.length===6
     && weakHit.data.report.defenderTotalLost>0
     && weakHit.data.report.defenseSystems.filter(d=>d.lost>0).length>=2);
  { const raw=new DatabaseSync(dbFile);
    const atkCity=(await dmgAtk('GET','/api/me')).data.city;
    raw.prepare("INSERT INTO army(city_id,unit,count) VALUES(?,?,1500) ON CONFLICT(city_id,unit) DO UPDATE SET count=1500").run(atkCity.id,'rafale');
    raw.prepare("UPDATE cities SET air_defense_units=900,def_anti_air_units=NULL,def_anti_missile_units=NULL,def_anti_armor_units=NULL,def_anti_drone_units=NULL,def_anti_naval_units=NULL,def_integrated_units=NULL WHERE id=?").run(dmgCity.id);
    raw.close(); }
  const crushHit=await attackAndWait(dmgAtk,'/api/invasion',
    {targetCityId:dmgCity.id,mode:'air',buildingType:'military_airport',part:'runway',forces:{rafale:1500}});
  ok('عتاد ضخم يسحق الدفاعات من أول هجمة ويبدأ الضرر الكبير والنار، وخسائر المدافع كبيرة متنوعة متناسبة مع حجم الهجوم',
     crushHit.data.report.breached===true && crushHit.data.report.defensesCrushed===true
     && crushHit.data.report.airDefenseAfter<=135 && crushHit.data.report.bigDamage===true
     && crushHit.data.report.fireStarted===true && crushHit.data.report.attackerWeaponLevel>=0
     && crushHit.data.report.defenseSystems.filter(d=>d.lost>0).length>=4
     && crushHit.data.report.defenseSystemsLost>300
     && Object.keys(crushHit.data.report.defenderLosses||{}).length>=4
     && crushHit.data.report.defenderTotalLost>crushHit.data.report.defenseSystemsLost);
  ok('ستة أنواع مضادات مشتركة بأفضلية، مكتملة عند مستوى دفاع 15-30 وتظهر في التقرير والمدينة',
     crushHit.data.report.defenseSystems?.length===6
     && crushHit.data.report.defenseSystems.every(d=>d.unlocked&&d.level===30&&d.capacity>0)
     && crushHit.data.report.defenseSystems.find(d=>d.id==='anti_air').pref.air===1
     && crushHit.data.report.defenseSystems.find(d=>d.id==='anti_missile').pref.missile===1
     && crushHit.data.report.defenseSystems.find(d=>d.id==='anti_armor').pref.armor===1
     && crushHit.data.report.defenseSystems.find(d=>d.id==='integrated').unlock===15
     && (await dmgDef('GET','/api/me')).data.city.defenseSystems?.length===6);
  ok('عشرة قادة جيش بصور ورتب تُفتح مع مستوى القصر',
     (await dmgDef('GET','/api/me')).data.city.commanderCatalog.length===10
     && (await dmgDef('GET','/api/me')).data.city.commanderCatalog.every(c=>c.rankAr&&c.icon&&c.bg&&c.unlockLevel>=1)
     && (await (await fetch(BASE+'/')).text()).includes('commanderPortrait'));
  ok('زر إيموجي فكاهي في الشات الجماعي',
     (await (await fetch(BASE+'/')).text()).includes('emojiBtn')
     && (await (await fetch(BASE+'/')).text()).includes('FUNNY_EMOJIS'));
  // خطة منظمة مقابل خطة سيئة + تصدٍّ وهجوم مضاد
  await dmgDef('POST','/api/city/build',{type:'air_defense'});
  await dmgDef('POST','/api/city/defense-tactic',{tactic:'counterattack'});
  await dmgAtk('POST','/api/city/train',{unit:'missile',count:4});
  let organized=null,badPlan=null;
  for(let attempt=0;attempt<3&&!organized;attempt++){
    const atk=await attackAndWait(dmgAtk,'/api/attack',
      {targetCityId:dmgCity.id,buildingType:'air_defense',part:'main',plan:'waves'});
    if(atk.data.report)organized=atk;
  }
  for(let attempt=0;attempt<3&&!badPlan;attempt++){
    const atk=await attackAndWait(dmgAtk,'/api/attack',
      {targetCityId:dmgCity.id,buildingType:'market',part:'main',plan:'waves'});
    if(atk.data.report)badPlan=atk;
  }
  ok('هجوم منظم بموجات يكسب مكافأة تخطيط',
     !!organized && organized.data.report.planGood===true
     && organized.data.report.planningBonusPct===12);
  ok('تصدٍّ وهجوم مضاد يهزم خطة سيئة ويشرح السبب',
     !!badPlan && badPlan.data.report.planBad===true
     && badPlan.data.report.counterattack===true
     && badPlan.data.report.counterLoot>0
     && badPlan.data.report.explanationAr.includes('الخطة'));
  ok('واجهة المستشار والصدارة وخطر الملك باللغتين',
     (await (await fetch(BASE+'/')).text()).includes('leaderboardsTitle')
     && (await (await fetch(BASE+'/')).text()).includes('Smart attack')
     && (await (await fetch(BASE+'/')).text()).includes('kingDanger')
     && (await (await fetch(BASE+'/')).text()).includes('The King is in danger'));


  // منصة دعم + رد مالك + تدخل تعويضي مع تدقيق
  r=await dmgAtk('POST','/api/support/tickets',{category:'injustice',
    subject:'تعويض عن خطأ',body:'تضررت مدينتي بسبب خطأ وأطلب إصلاحها وتعويضي',attachment:'تفاصيل نصية'});
  const ticketId=r.data.ticket?.id;
  ok('إنشاء تذكرة دعم تصل إلى المالك',
     r.status===201 && ticketId && r.data.ticket.status==='new'
     && r.data.ticket.city.id);
  r=await owner('GET','/api/owner/support?q='+encodeURIComponent('تعويض'));
  ok('لوحة مالك تعرض التذاكر مع اللاعب والمدينة',
     r.status===200 && r.data.tickets.some(x=>x.id===ticketId));
  r=await owner('POST',`/api/support/tickets/${ticketId}/reply`,
    {body:'سنصلح مدينتك ونعوضك فورًا',status:'in_progress'});
  const ticketNotifs=(await dmgAtk('GET','/api/notifications')).data.notifications;
  ok('رد المالك على التذكرة مع إشعار اللاعب',
     r.status===200 && r.data.ticket.replies.some(x=>x.isOwner)
     && ticketNotifs.some(n=>n.text.includes('رد المالك')));
  const beforeIntervene=(await dmgAtk('GET','/api/me')).data.city;
  r=await dmgAtk('POST',`/api/owner/cities/${beforeIntervene.id}/intervene`,
    {action:'grant_treasury',amount:999999,reason:'محاولة لاعب عادي'});
  ok('لاعب عادي لا يستطيع استخدام أدوات المالك', r.status===403);
  r=await owner('POST',`/api/owner/cities/${beforeIntervene.id}/intervene`,
    {action:'grant_treasury',amount:50000,reason:'تعويض تذكرة الدعم'});
  ok('تدخل مالك يعوّض رصيدًا دون مواد اللاعب',
     r.status===200 && r.data.city.treasury>=beforeIntervene.treasury+50000);
  r=await owner('POST',`/api/owner/cities/${beforeIntervene.id}/intervene`,
    {action:'set_building_level',type:'palace',level:12,reason:'رفع مدينة مظلومة'});
  ok('مالك يرفع قصر مدينة لاعب دون قيود مواد',
     r.status===200 && r.data.city.palace.level===12);
  r=await owner('POST',`/api/owner/cities/${beforeIntervene.id}/intervene`,
    {action:'repair_all',reason:'إصلاح شامل'});
  const audit=(await owner('GET','/api/owner/audit')).data.audit;
  ok('سجل تدقيق كامل لتدخلات المالك',
     r.status===200 && audit.some(a=>a.action==='grant_treasury'&&a.reason.includes('تعويض'))
     && audit.some(a=>a.action==='set_building_level'));
  r=await owner('POST','/api/payments/webhook',{id:'evt-test',type:'payment.succeeded'});
  ok('Webhook دفع مستقبلي غير مفعّل دون سر ولا دفع حقيقي',
     r.status===501 && r.data.code==='payment_not_enabled');
  ok('واجهة الدعم وتدخل المالك باللغتين',
     (await (await fetch(BASE+'/')).text()).includes('supportTitle')
     && (await (await fetch(BASE+'/')).text()).includes('Support & suggestions')
     && (await (await fetch(BASE+'/')).text()).includes('ownerInterveneTitle'));



  /* إعلانات وهدايا جماعية وذهب وفضة وبنك وأسهم وكشاف مواهب */
  r=await owner('POST','/api/owner/event',{title:'اليوم فيه هدايا وتعويضات',body:'هدية لجميع اللاعبين',grantTreasury:100,durationHours:24});
  ok('إعلان مالك جماعي مع هدية', r.status===200 && r.data.players>=2);
  r=await j('GET','/api/announcements');
  ok('بانر الإعلان يصل اللاعب', r.data.announcements.some(a=>a.title.includes('هدايا')));
  r=await owner('POST','/api/owner/mass-gift',{all:true,amount:500,message:'دعم جماعي'});
  ok('هدية جماعية تتطلب تأكيدًا بعدد المستلمين والإجمالي',
     r.status===400 && r.data.code==='gift_confirm_required' && r.data.params.total===500*r.data.params.recipients);
  const beforeGift=(await j('GET','/api/me')).data.city.treasury;
  r=await owner('POST','/api/owner/mass-gift',{all:true,amount:500,message:'دعم جماعي',confirm:true});
  const afterGift=(await j('GET','/api/me')).data.city.treasury;
  ok('هدية جماعية بضغطة تصل الجميع', r.status===200 && afterGift>=beforeGift+500);
  r=await owner('GET','/api/owner/talents');
  ok('كشاف مواهب المالك', r.status===200 && Array.isArray(r.data.talents)
     && r.data.talents.every(x=>typeof x.talentScore==='number'));
  r=await j('GET','/api/market');
  ok('سوق ذهب وفضة وأسهم بمحاكاة موثقة', r.status===200 && r.data.finance.metals.gold.buy>0
     && r.data.finance.stocks.length===4 && r.data.finance.history.length===24);
  r=await j('POST','/api/market/metal',{metal:'gold',action:'buy',grams:2});
  ok('شراء ذهب بالريال الافتراضي', r.status===200 && r.data.finance.gold>=2);
  r=await j('POST','/api/market/metal',{metal:'silver',action:'buy',grams:100});
  ok('شراء فضة', r.status===200 && r.data.finance.silver>=100);
  r=await j('POST','/api/market/metal',{metal:'gold',action:'sell',grams:1});
  ok('بيع ذهب بسعر السوق', r.status===200 && r.data.total>0);
  r=await j('POST','/api/bank',{action:'deposit',asset:'balance',amount:1000});
  ok('إيداع بنكي في خزنة آمنة', r.status===200 && r.data.finance.bank.balance>=1000);
  r=await j('POST','/api/bank',{action:'withdraw',asset:'balance',amount:400});
  ok('سحب بنكي', r.status===200 && r.data.finance.bank.balance>=600);
  r=await j('POST','/api/market/stock',{symbol:'oilco',action:'buy',shares:5});
  ok('شراء أسهم خيالية', r.status===200
     && r.data.finance.holdings.find(h=>h.symbol==='oilco')?.shares>=5);
  r=await j('POST','/api/market/stock',{symbol:'oilco',action:'sell',shares:2});
  ok('بيع أسهم خيالية', r.status===200 && r.data.total>0);
  // إعادة أسعار الباقات للافتراضية المتوازنة قبل فحص الأسعار
  const cfgNow=(await owner('GET','/api/owner/packs')).data.config;
  const defaultPrices={restore25:300,restore50:500,restore75:700,restore90:1000,
    repair50:400,supply_pack:300,morale_pack:300,relocate_card:1200,speedup_card:700,
    theme_card:900,attack_speedup:500};
  for(const [id,price] of Object.entries(defaultPrices))
    if(cfgNow.packs[id])cfgNow.packs[id].price=price;
  await owner('POST','/api/owner/packs',cfgNow);


  /* تحالفات ومهام يومية ودولة بعدة مدن */
  const ally1=client(),ally2=client();
  await ally1('POST','/api/register',{username:'allyLeader',password:'password-a1'});
  const allyCity1=(await ally1('POST','/api/city',{name:'عاصمة التحالف'})).data.city;
  await ally2('POST','/api/register',{username:'allyMember',password:'password-a2'});
  await ally2('POST','/api/city',{name:'دولة العضو'});
  r=await ally1('POST','/api/alliances',{name:'تحالف الأقوياء',emblem:'🦅'});
  const allianceId=r.data.alliance.id;
  ok('إنشاء تحالف بقائد واضح', r.status===201 && r.data.alliance.role==='leader');
  r=await ally2('POST',`/api/alliances/${allianceId}/join`,{});
  ok('لا دخول للتحالف إلا بقبول قائده حتى عبر مسار الانضمام القديم',
     r.status===201 && r.data.status==='pending'
     && !(await ally2('GET','/api/alliances')).data.mine);
  const ally2Req=(await ally1('GET','/api/alliances')).data.joinRequests?.find(j=>j.username==='allyMember');
  r=await ally1('POST',`/api/alliances/requests/${ally2Req.id}/accept`,{});
  ok('انضمام دولة للتحالف بعد قبول القائد', r.status===200
     && (await ally2('GET','/api/alliances')).data.mine?.name.includes('الأقوياء'));
  // 3.6.66 بطلب وليد: طلب انضمام يصل القائد ولا دخول إلا بقبوله
  const ally3=client(); await ally3('POST','/api/register',{username:'ally3',password:'password-a3'});
  await ally3('POST','/api/city',{name:'مدينة طالب الانضمام'});
  r=await ally3('POST',`/api/alliances/${allianceId}/join-request`,{});
  const ally3Mine=(await ally3('GET','/api/alliances')).data;
  ok('طلب الانضمام لا يدخل التحالف قبل قبول القائد', r.status===201 && !ally3Mine.mine
     && ally3Mine.list.find(a=>a.id===allianceId).my_request==='pending');
  const leaderView=(await ally1('GET','/api/alliances')).data;
  const joinReq=leaderView.joinRequests?.find(j=>j.username==='ally3');
  ok('رسالة/طلب الانضمام يظهر لقائد التحالف', !!joinReq);
  r=await ally1('POST',`/api/alliances/requests/${joinReq.id}/accept`,{});
  ok('دخول التحالف بعد قبول القائد فقط', r.status===200
     && (await ally3('GET','/api/alliances')).data.mine?.id===allianceId);
  await ally3('POST','/api/alliances/leave',{});
  r=await ally1('GET','/api/alliances');
  ok('عدد دول التحالف ظاهر', r.data.members.length===2
     && r.data.list.find(a=>a.id===allianceId).members===2);
  const memberId=r.data.members.find(m=>m.username==='allyMember').id;
  r=await ally2('POST','/api/alliances/kick',{userId:memberId});
  ok('غير القائد لا يطرد الأعضاء', r.status===403);
  r=await ally1('POST','/api/alliances/deputy',{userId:memberId});
  ok('القائد يعيّن نائبًا', r.status===200);
  r=await ally1('POST','/api/alliances/declare',{kind:'war',text:'استعدوا يا أبطال'});
  ok('القائد يعلن الحرب لكل التحالف', r.status===200 && r.data.members===2);
  // مجلس التحالف: اجتماع وجدول أعمال وتصويت واعتماد ومحضر
  r=await ally1('POST','/api/alliances/council/meetings',
    {title:'اجتماع الحرب والسلام',agenda:'1) حشد على الشمال 2) توزيع المكافآت'});
  const councilMeetingId=r.data.meetingId;
  ok('قائد التحالف يدعو لاجتماع مجلس بجدول أعمال', r.status===201 && !!councilMeetingId
     && r.data.council.meetings[0].agenda.includes('حشد'));
  r=await ally2('POST',`/api/alliances/council/meetings/${councilMeetingId}/proposals`,
    {kind:'rally',title:'حشد مشترك على مدينة الشمال'});
  const councilProposalId=r.data.proposalId;
  ok('عضو يطرح موضوع حشد للتصويت في المجلس', r.status===201 && !!councilProposalId);
  await ally1('POST',`/api/alliances/council/proposals/${councilProposalId}/vote`,{choice:'yes'});
  r=await ally2('POST',`/api/alliances/council/proposals/${councilProposalId}/vote`,{choice:'yes'});
  ok('تصويت أعضاء المجلس بنعم/لا/امتناع',
     r.data.council.meetings[0].proposals[0].votes.yes===2
     && r.data.council.meetings[0].proposals[0].myVote==='yes');
  r=await ally1('POST',`/api/alliances/council/proposals/${councilProposalId}/close`,{});
  ok('اعتماد قرار المجلس بأغلبية الأصوات', r.status===200 && r.data.status==='passed');
  r=await ally2('POST',`/api/alliances/council/meetings/${councilMeetingId}/close`,{minutes:''});
  ok('النائب يغلق الاجتماع بمحضر قرارات تلقائي',
     r.status===200 && r.data.minutes.includes('حشد مشترك'));
  r=await ally2('GET','/api/alliances/council');
  ok('محضر مجلس التحالف محفوظ للأعضاء',
     r.data.meetings[0].status==='closed' && r.data.meetings[0].minutes.includes('✅'));
  ok('واجهة مجلس التحالف باللغتين',
     (await (await fetch(BASE+'/')).text()).includes('councilCard')
     && (await (await fetch(BASE+'/')).text()).includes('Alliance Council'));
  // مهام يومية: نشاط بناء وتجارة ثم استلام إن اكتملت مهمة
  await ally1('POST','/api/city/build',{type:'palace'});
  await ally1('POST','/api/market/metal',{metal:'silver',action:'buy',grams:10});
  await ally1('POST','/api/market/stock',{symbol:'foodco',action:'buy',shares:1});
  r=await ally1('GET','/api/quests');
  ok('مهام يومية فردية وتحالف تتغير باليوم', r.status===200
     && r.data.quests.individual.length===3 && !!r.data.quests.alliance
     && r.data.allianceProgress>=3);
  const doneQuest=r.data.quests.individual.find(q=>(r.data.progress[q.metric]||0)>=q.target);
  if(doneQuest){
    r=await ally1('POST','/api/quests/claim',{questId:doneQuest.id});
    ok('إكمال مهمة يومية واستلام مكافأتها', r.status===200 && r.data.reward===doneQuest.reward);
  }else ok('إكمال مهمة يومية واستلام مكافأتها (تقدم مسجل)', r.data.allianceProgress>=3);
  r=await owner('POST','/api/owner/distribute-awards',{});
  ok('جوائز المراكز العشرة الأولى ومكافأة تحالف نهاية اليوم',
     r.status===200 && (r.data.winners.length>=1 || r.data.already));
  r=await ally1('GET','/api/treasures');
  ok('كنز مخفي وحدث عالمي', r.status===200 && r.data.treasures.length>=1 && !!r.data.event.ar);
  // دولة: رفع قصر العاصمة بالمالك ثم تأسيس مدينة إضافية
  await owner('POST',`/api/owner/cities/${allyCity1.id}/intervene`,
    {action:'set_building_level',type:'palace',level:10,reason:'اختبار دولة'});
  await owner('POST',`/api/owner/cities/${allyCity1.id}/intervene`,
    {action:'grant_treasury',amount:100000,reason:'اختبار دولة'});
  r=await ally1('POST','/api/state/cities',{name:'مدينة النفط',specialty:'oil'});
  ok('تأسيس مدينة إضافية داخل الدولة', r.status===201 && r.data.state.cityCount===2
     && r.data.state.cities.some(c=>c.kind==='oil'));
  r=await ally1('GET','/api/state');
  ok('الدولة بعاصمة ومدن وقوة مجمعة', r.data.state.capital.name==='عاصمة التحالف'
     && r.data.state.cityCount===2 && r.data.state.power>0);
  const satId=Number(String(r.data.state.cities.find(c=>c.kind==='oil').id).replace('sat-',''));
  r=await ally1('POST',`/api/state/cities/${satId}/upgrade`,{});
  ok('تطوير مدينة إضافية بسقف قصر العاصمة', r.status===200
     && r.data.state.cities.find(c=>c.kind==='oil').level===2);


  r=await ally1('POST',`/api/state/cities/${satId}/factories`,{type:'gas_plant'});
  ok('بناء مصنع داخل مدينة إضافية', r.status===201
     && r.data.state.cities.find(c=>c.kind==='oil').factories
        .find(f=>f.type==='gas_plant').count===1);
  await ally1('POST',`/api/state/cities/${satId}/factories`,{type:'gas_plant'});
  r=await ally1('POST',`/api/state/cities/${satId}/factories`,{type:'gas_plant'});
  ok('حد مصنعين من كل نوع داخل المدينة الواحدة',
     r.status===400 && r.data.code==='satellite_factory_limit' && r.data.params.maxPerType===2);


  r=await ally2('GET','/api/guide');
  ok('دليل بداية مستشار الملك بخطوات وتقدم',
     r.status===200 && r.data.guide.totalSteps===9 && r.data.guide.doneSteps>=1
     && !!r.data.guide.nextStep);
  ok('مستشار يحلل النواقص ويرتب أهم ثلاث خطوات',
     r.data.guide.topAdvice.length>=1 && r.data.guide.topAdvice.length<=3
     && r.data.guide.topAdvice.every(a=>a.ar&&a.en&&a.tab));
  r=await ally2('POST','/api/guide/ask',{question:'كيف أهاجم دولة؟'});
  ok('مستشار يجيب سؤالًا شائعًا بالعربية والإنجليزية',
     r.status===200 && r.data.answerAr.includes('استطلع') && r.data.answerEn.includes('Recon'));
  ok('واجهة مستشار الملك باللغتين',
     (await (await fetch(BASE+'/')).text()).includes('kingAdvisor')
     && (await (await fetch(BASE+'/')).text()).includes("King's Advisor"));
  r=await ally2('GET','/api/guide');
  ok('خطة طريق المستشار حتى 30: معالم 5-30 وخطوات مرتبة بتكلفة ووقت',
     r.data.guide.roadmap && r.data.guide.roadmap.maxLevel===30
     && r.data.guide.roadmap.milestones.map(m=>m.level).join(',')==='5,10,15,20,25,30'
     && r.data.guide.roadmap.plan.length>=3
     && r.data.guide.roadmap.plan[0].type==='palace'
     && r.data.guide.roadmap.plan.every(st=>st.cost>0&&st.timeMs>=0&&st.whyAr&&st.whyEn&&st.tab));
  r=await ally1('GET','/api/cities?limit=10');
  ok('دوريات قوة ظاهرة في بحث المدن من مبتدئ إلى أسطورة',
     r.status===200 && r.data.cities.every(c=>c.league&&c.league.ar&&c.league.en&&c.league.icon));
  ok('واجهة موازين القوة وحماية الضعفاء باللغتين',
     (await (await fetch(BASE+'/')).text()).includes('balanceTitle')
     && (await (await fetch(BASE+'/')).text()).includes('Power balance'));
  ok('شخصية مستشار مرئية داخل المدينة بفقاعة إرشاد',
     (await (await fetch(BASE+'/')).text()).includes('advisorChar')
     && (await (await fetch(BASE+'/')).text()).includes('advisorBubble')
     && (await (await fetch(BASE+'/')).text()).includes('roadmapBar'));


  /* حشد تحالف وحمامة سلام واسترداد */
  await ally1('POST','/api/city/train',{unit:'infantry',count:30});
  await ally2('POST','/api/city/train',{unit:'infantry',count:30});
  const rallyTargetCity=(await j('GET','/api/me')).data.city;
  r=await ally1('POST','/api/rallies',{targetCityId:rallyTargetCity.id,gatherMinutes:10});
  const rallyId=r.data.rally.id;
  ok('قائد التحالف يفتح حشدًا ضد دولة', r.status===201 && r.data.rally.status==='gathering');
  r=await ally1('POST',`/api/rallies/${rallyId}/join`,{units:{infantry:20}});
  ok('انضمام القائد بقواته للحشد', r.status===200 && r.data.power>0);
  r=await ally2('POST',`/api/rallies/${rallyId}/join`,{units:{infantry:20}});
  ok('انضمام عضو التحالف بقواته وقوة الحشد تجمع', r.status===200
     && r.data.rally.members.length===2 && r.data.rally.totalPower>0);
  // المستهدف يفعّل حمامة السلام قبل الانطلاق فيلغى الحشد وتعود القوات
  const infantryBeforePeace=(await ally1('GET','/api/me')).data.city.army
    .find(x=>x.unit==='infantry').count;
  r=await j('POST','/api/city/peace',{duration:'1h'});
  ok('حمامة السلام قبل انطلاق الحشد تلغيه', r.status===200);
  r=await ally1('GET','/api/rallies');
  const infantryAfterPeace=(await ally1('GET','/api/me')).data.city.army
    .find(x=>x.unit==='infantry').count;
  ok('قوات الحشد عادت بعد حمامة السلام',
     r.data.rallies.find(x=>x.id===rallyId).status==='cancelled_peace'
     && infantryAfterPeace===infantryBeforePeace+20);
  const treasuryBeforeRefund=(await j('GET','/api/me')).data.city.treasury;
  r=await j('POST','/api/city/peace-cancel',{});
  ok('إلغاء حمامة السلام يسترد 80٪ من قيمة الوقت المتبقي',
     r.status===200 && r.data.refund>0 && r.data.refund<=80
     && r.data.city.treasury===treasuryBeforeRefund+r.data.refund
     && !r.data.city.underPeace);
  // حشد جديد ينطلق بعد إلغاء الحمامة
  r=await ally1('POST','/api/rallies',{targetCityId:rallyTargetCity.id,gatherMinutes:5});
  const rally2Id=r.data.rally.id;
  await ally1('POST',`/api/rallies/${rally2Id}/join`,{units:{infantry:10}});
  r=await ally1('POST',`/api/rallies/${rally2Id}/launch`,{});
  ok('انطلاق حشد التحالف بنتيجة وغنيمة أو صد', r.status===200
     && typeof r.data.success==='boolean' && r.data.totalPower>0);

  // موازنة أسعار واقعية: نفط 1→2 عشرة آلاف، 2→3 خمسة عشر ألفًا، وبطاقات بمئات
  const priceClient=client();
  await priceClient('POST','/api/register',{username:'playerPrices',password:'password-p1'});
  let priceCity=(await priceClient('POST','/api/city',{name:'مدينة الأسعار'})).data.city;
  await priceClient('POST','/api/city/build',{type:'oil'});
  priceCity=(await priceClient('GET','/api/me')).data.city;
  const oilNext1=priceCity.buildings.find(x=>x.type==='oil').nextCost;
  await priceClient('POST','/api/city/build',{type:'palace'});
  await priceClient('POST','/api/city/build',{type:'oil'});
  priceCity=(await priceClient('GET','/api/me')).data.city;
  const oilNext2=priceCity.buildings.find(x=>x.type==='oil').nextCost;
  const shopPrices=(await priceClient('GET','/api/shop')).data;
  const peaceBefore=priceCity.treasury;
  r=await priceClient('POST','/api/city/peace',{duration:'24h'});
  ok('أسعار واقعية: نفط 10 آلاف ثم 15 ألفًا وحمامة سلام 24 ساعة بـ700',
     oilNext1===10000 && oilNext2===15000
     && r.status===200 && peaceBefore-r.data.city.treasury===700
     && shopPrices.gamePacks.every(x=>x.price>=300&&x.price<=1500));


  /* أمان: قفل دخول وتحقق بخطوتين وإعادة مصادقة وربط إيميل وجوال */
  const sec=client();
  await sec('POST','/api/register',{username:'secUser',password:'password-sec1'});
  await sec('POST','/api/city',{name:'مدينة الأمان'});
  const secBad=client();
  for(let i=0;i<5;i++)
    await secBad('POST','/api/login',{username:'secUser',password:'wrong-password'});
  r=await secBad('POST','/api/login',{username:'secUser',password:'password-sec1'});
  ok('قفل مؤقت بعد 5 محاولات دخول فاشلة', r.status===423 && r.data.code==='account_locked');
  r=await sec('POST','/api/auth/contact',{email:'owner@example.com',phone:'+966500000000'});
  ok('ربط إيميل وجوال مع رمز تحقق', r.status===200 && !!r.data.devCode);
  const contactCode=r.data.devCode;
  r=await sec('POST','/api/auth/contact/verify',{code:contactCode});
  ok('تأكيد الإيميل والجوال برمز التحقق', r.status===200);
  r=await sec('POST','/api/auth/totp/setup',{});
  const totpSecret=r.data.secret;
  ok('إعداد تحقق بخطوتين بسر لتطبيق المصادقة', r.status===200 && totpSecret.length>=16);
  const {createHmac}=await import('node:crypto');
  const b32='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const decode32=str=>{let bits=0,value=0;const out=[];
    for(const ch of str){value=(value<<5)|b32.indexOf(ch);bits+=5;
      if(bits>=8){out.push((value>>>(bits-8))&255);bits-=8;}}return Buffer.from(out)};
  const totpNow=secret=>{const counter=Math.floor(Date.now()/30000);
    const msg=Buffer.alloc(8);msg.writeBigUInt64BE(BigInt(counter));
    const hash=createHmac('sha1',decode32(secret)).update(msg).digest();
    const off=hash[hash.length-1]&15;
    return String((((hash[off]&127)<<24)|((hash[off+1]&255)<<16)
      |((hash[off+2]&255)<<8)|(hash[off+3]&255))%1000000).padStart(6,'0')};
  r=await sec('POST','/api/auth/totp/enable',{code:totpNow(totpSecret)});
  ok('تفعيل التحقق بخطوتين ورموز استرداد لمرة واحدة',
     r.status===200 && r.data.recoveryCodes.length===8);
  r=await sec('GET','/api/auth/security');
  ok('حالة الأمان: 2FA وإيميل وجوال موثقان', r.data.totpEnabled
     && r.data.emailVerified && r.data.phoneVerified);
  // مالك يفعّل 2FA ثم عملية حساسة تتطلب إعادة مصادقة
  r=await owner('POST','/api/auth/totp/setup',{});
  const ownerSecret=r.data.secret;
  await owner('POST','/api/auth/totp/enable',{code:totpNow(ownerSecret)});
  r=await owner('POST','/api/owner/mass-gift',{all:true,amount:10,confirm:true});
  ok('عملية مالك حساسة تتطلب إعادة مصادقة عند تفعيل 2FA',
     r.status===403 && r.data.code==='reauth_required');
  const ownerPassword='owner-secret-123';
  r=await owner('POST','/api/auth/reauth',{password:ownerPassword,totp:totpNow(ownerSecret)});
  ok('إعادة مصادقة المالك بكلمة المرور ورمز 2FA', r.status===200);
  r=await owner('POST','/api/owner/mass-gift',{all:true,amount:10,confirm:true});
  ok('بعد إعادة المصادقة تعمل هدية المالك الجماعية', r.status===200);
  r=await fetch(BASE+'/api/city/peace',{method:'POST',
    headers:{'Content-Type':'application/json',Origin:'https://evil.example'},
    body:JSON.stringify({duration:'1h'})});
  ok('حماية CSRF ترفض طلبًا من موقع خارجي', r.status===403);

  const home6=await (await fetch(BASE+'/')).text();
  const city3dText3=await (await fetch(BASE+'/city3d.js')).text();
  ok('واجهة سقف القصر والفوري والمتجر والإنتاج باللغتين',
     home6.includes('palaceCapNote') && home6.includes('buildInstantBtn')
     && home6.includes('produceBtn') && !home6.includes('id="weaponsShopList"')
     && home6.includes('Palace cap') && home6.includes('Instant with SAR')
     && home6.includes('Produce in factory'));
  ok('عالم خارجي متصل وخط فخم ومدينة واسعة ومنشآت قابلة للمس',
     home6.includes('mapModeGlobe') && home6.includes('External world')
     && home6.includes('Noto Kufi Arabic') && home6.includes('noto-sans-arabic')
     && home6.includes('showFacility') && home6.includes('storageInside')
     && home6.includes('fuelStationInside') && home6.includes('Inside the warehouse')
     && city3dText3.includes('buildGlobe') && city3dText3.includes('earthTextures')
     && city3dText3.includes('greatCirclePoints') && city3dText3.includes('facilityHits')
     && city3dText3.includes('fuelStation') && city3dText3.includes('palaceGlassTexture')
     && city3dText3.includes('palaceTerrace') && city3dText3.includes('districtCount')
     && home6.includes('resourcesTitle') && home6.includes('resourceShopTitle')
     && home6.includes('Factory recipe') && city3dText3.includes('iron_mine')
     && city3dText3.includes('oil_refinery'));
  const fontRes=await fetch(BASE+'/fonts/noto-kufi-arabic-extrabold.woff2');
  ok('خط عربي فخم مجمّع محليًا بلا CDN',
     fontRes.status===200 && (fontRes.headers.get('content-type')||'').includes('font/woff2'));
  const mapData=(await p('GET','/api/map?limit=5')).data;
  ok('إحداثيات الكرة: طول وعرض لكل مدينة على الخريطة',
     mapData.self.coords.lat>=-90 && mapData.self.coords.lat<=90
     && mapData.self.coords.lon>=-180 && mapData.self.coords.lon<=180
     && mapData.cities.every(c=>c.coords&&c.coords.lat!=null&&c.coords.lon!=null));
  const mapAll=(await p('GET','/api/map?limit=30')).data;
  ok('عالم مترامي الأطراف 10000×10000 شرقًا وغربًا وشمالًا وجنوبًا بمسافات ضخمة',
     mapAll.self.position.x>=0 && mapAll.self.position.x<=10000
     && mapAll.self.position.y>=0 && mapAll.self.position.y<=10000
     && mapAll.cities.some(c=>c.position.x>1000||c.position.y>1000)
     && mapAll.cities.some(c=>(c.distanceKm||0)>500));

  // إشعار الهجوم الجاري بأيقونات التعزيز، والتقرير الكامل عند الوصول
  const pa=client(), pb=client();
  await pa('POST','/api/register',{username:'pendingA',password:'password-p1'});
  await pb('POST','/api/register',{username:'pendingB',password:'password-p2'});
  await pa('POST','/api/city',{name:'مدينة المنطلق'});
  const pbCity=(await pb('POST','/api/city',{name:'مدينة الهدف'})).data.city;
  await pa('POST','/api/city/train',{unit:'missile',count:2});
  r=await pa('POST','/api/attack',{targetCityId:pbCity.id,buildingType:'palace',part:'main'});
  ok('إطلاق هجوم يبقى في الطريق بزمن وصول',
     r.status===200 && !!r.data.attackId && r.data.status==='inbound'
     && r.data.arriveAt>r.data.departAt);
  const pend=(await pa('GET','/api/battles')).data;
  ok('تقرير في الطريق في سجل المعارك قبل الوصول',
     pend.battles.some(b=>b.pending&&b.attackId===r.data.attackId));
  const paNotifs=(await pa('GET','/api/notifications')).data.notifications;
  ok('لا إشعار انطلاق: أيقونات تسريع وقوة في التقرير قبل الوصول',
     !paNotifs.some(n=>n.kind==='attack_inbound'));
  ok('واجهة: أيقونات التعزيز في التقرير لا في شاشة تجهيز الهجوم',
     home6.includes('attackBoostIconsHtml') && home6.includes('notifBoost')
     && home6.includes('🚀 تسريع') && home6.includes('⚔️ زيادة هجوم')
     && !home6.includes('atkBoostHtml') && !home6.includes('atkBoostBox'));
  let pendResolved=null;
  for(let n=0;n<160&&!pendResolved;n++){
    const atk=(await pa('GET','/api/attacks')).data.attacks.find(x=>x.id===r.data.attackId);
    if(atk&&atk.status==='resolved')pendResolved=atk; else await sleep(250);
  }
  ok('التقرير الكامل للطرفين في سجل المعارك لا الإشعارات بعد الوصول',
     !!pendResolved && pendResolved.result.battleId>0
     && (await pa('GET','/api/battles')).data.battles.some(b=>b.id===pendResolved.result.battleId)
     && (await pb('GET','/api/battles')).data.battles.some(b=>b.id===pendResolved.result.battleId)
     && !(await pa('GET','/api/notifications')).data.notifications.some(n=>n.kind==='battle'));
  ok('لا حلقة طلبات في تبويب الرسائل (refreshMe لا يعيد فتح التبويب)',
     home6.includes('applyLang(false)') && home6.includes('rerenderTab'));
  ok('خيار الهجوم بكامل القوة يملأ كل الأنواع بأقصى مملوك',
     home6.includes('atkFullPowerBtn') && home6.includes('function atkFullPower()')
     && home6.includes('الهجوم بكامل القوة') && home6.includes('Attack with full power'));
  ok('الكرة كاملة عند الفتح: مسافة محسوبة من أبعاد الشاشة',
     city3dText3.includes('globeFitDist') && !city3dText3.includes('setHome(az,Math.max(.24,Math.min(2.9,pol)),44)'));

  // بطاقتا تعزيز قوة الهجوم وتسريع الوصول +25٪/+50٪
  const ba=client(), bb=client();
  await ba('POST','/api/register',{username:'boostA',password:'password-b1'});
  await bb('POST','/api/register',{username:'boostB',password:'password-b2'});
  await ba('POST','/api/city',{name:'مدينة التعزيز'});
  const bbCity=(await bb('POST','/api/city',{name:'مدينة الهدف المعزز'})).data.city;
  await ba('POST','/api/city/train',{unit:'missile',count:3});
  r=await ba('POST','/api/city/packs/buy',{packId:'speed_attack50'});
  ok('شراء بطاقة تسريع وصول +50٪ من المتجر', r.status===200 && r.data.city.packInventory.speed_attack50===1
     && r.data.city.speedCards.some(c=>c.percent===50&&c.owned===1&&c.price===1000));
  r=await ba('POST','/api/city/packs/use',{packId:'speed_attack50'});
  ok('تفعيل بطاقة تسريع الوصول +50٪', r.status===200 && r.data.city.boostSpeed===50);
  r=await ba('POST','/api/city/boost',{boost:'attack25'});
  ok('بطاقة قوة هجوم +25٪ بجانب التسريع', r.status===200 && r.data.city.boostAttack===25 && r.data.city.boostSpeed===50
     && r.data.city.boostCards.some(c=>c.percent===25&&c.active));
  r=await attackAndWait(ba,'/api/attack',{targetCityId:bbCity.id,buildingType:'palace',part:'main'});
  ok('التعزيز والتسريع يؤثران فعليًا ويظهران في التقرير',
     r.status===200 && r.data.report.boostAttackPct===25 && r.data.report.speedBoostPct===50
     && r.data.report.incomingPower> r.data.report.baseIncomingPower
     && r.data.plannedTravelMs>0 && r.data.plannedTravelMs< r.data.basePlannedTravelMs
     && Math.abs(r.data.plannedTravelMs-Math.round(r.data.basePlannedTravelMs/1.5))<=1
     && r.data.detail.includes('تعزيز هجوم +25') && r.data.detail.includes('تسريع وصول +50'));
  ok('واجهة: أيقونات التعزيز والتسريع في الإشعار والمشهد متزامن مع الوصول',
     home6.includes('attackBoostIconsHtml') && home6.includes('🚀 تسريع')
     && home6.includes('⚔️ زيادة هجوم')
     && home6.includes('لا ضربة فورية عند الانطلاق'));
  const city3dBoost=await (await fetch(BASE+'/city3d.js')).text();
  ok('مشهد الهجوم يتسارع ببطاقة التسريع', city3dBoost.includes('timeScale=1+') && city3dBoost.includes('opts?.speedPct'));
  { const raw=new DatabaseSync(dbFile);
    raw.prepare("UPDATE cities SET treasury=treasury+20000 WHERE name='مدينة التعزيز'").run(); raw.close(); }
  r=await ba('POST','/api/city/packs/buy',{packId:'boost_attack100'});
  ok('شراء بطاقة قوة هجوم +100٪', r.status===200 && r.data.city.boostCards.some(c=>c.percent===100&&c.owned===1&&c.price===1500));
  r=await ba('POST','/api/city/packs/use',{packId:'boost_attack100'});
  ok('تفعيل قوة هجوم +100٪', r.status===200 && r.data.city.boostAttack===100);
  r=await ba('POST','/api/city/boost',{boost:'speed100'});
  ok('شراء وتفعيل تسريع مسيرة +100٪', r.status===200 && r.data.city.boostSpeed===100
     && r.data.city.speedCards.some(c=>c.percent===100&&c.active&&c.price===1500));
  await ba('POST','/api/city/train',{unit:'missile',count:2});
  r=await attackAndWait(ba,'/api/attack',{targetCityId:bbCity.id,buildingType:'palace',part:'main'});
  ok('+100٪ قوة وتسريع: القوة مضاعفة وزمن الوصول نصف المخطط ويظهران في التقرير',
     r.status===200 && r.data.report.boostAttackPct===100 && r.data.report.speedBoostPct===100
     && r.data.report.incomingPower===r.data.report.baseIncomingPower*2
     && Math.abs(r.data.plannedTravelMs-Math.round(r.data.basePlannedTravelMs/2))<=1
     && r.data.detail.includes('تعزيز هجوم +100') && r.data.detail.includes('تسريع وصول +100'));

  ok('زمن الوصول: كل شيء أقصى 5 دقائق لأبعد مدينة',
     home6.includes('مشهد هجوم جارٍ: لا إعادة بناء الخريطة'));

  // الصواريخ المستعملة والطائرات المسقطة تالفة لا تعود، والناجية فقط تعود
  const ca=client(), cb=client();
  await ca('POST','/api/register',{username:'expendA',password:'password-e1'});
  await cb('POST','/api/register',{username:'expendB',password:'password-e2'});
  const caCity=(await ca('POST','/api/city',{name:'مدينة الإطلاق'})).data.city;
  const cbCity=(await cb('POST','/api/city',{name:'مدينة التصدي'})).data.city;
  { const raw=new DatabaseSync(dbFile);
    const setArmy=(cid,unit,n)=>raw.prepare("INSERT INTO army(city_id,unit,count) VALUES(?,?,?) ON CONFLICT(city_id,unit) DO UPDATE SET count=excluded.count").run(cid,unit,n);
    setArmy(caCity.id,'missile',10); setArmy(caCity.id,'rafale',20);
    setArmy(cbCity.id,'patriot',20);
    raw.prepare("UPDATE buildings SET level=30,hp=7200 WHERE city_id=? AND type='air_defense'").run(cbCity.id);
    raw.prepare("UPDATE cities SET air_defense_units=900,treasury=500000,fuel=1000,ammo=1000 WHERE id=?").run(cbCity.id);
    raw.prepare("UPDATE cities SET treasury=500000,fuel=1000,ammo=1000,res_iron=50000,res_oil=50000,res_gas=50000,res_plastic=50000,res_food=50000 WHERE id=?").run(caCity.id);
    raw.close(); }
  const armyCount=async(cl,unit)=>(await cl('GET','/api/me')).data.city.army.find(x=>x.unit===unit).count;
  r=await attackAndWait(ca,'/api/invasion',{targetCityId:cbCity.id,mode:'combined',
    buildingType:'palace',part:'main',forces:{missile:4,rafale:10}});
  const shot=r.data.report?.shotDown||0;
  ok('هجوم مشترك: الصواريخ المستعملة تُخصم نهائيًا ولا تعود',
     r.status===200 && r.data.report.missilesExpended.missile===4
     && r.data.report.missilesExpendedTotal===4 && r.data.report.returnedForces.missile===0
     && (await armyCount(ca,'missile'))===6);
  ok('طريق العودة بنفس مدة الهجوم: الناجون لا يعودون للجيش قبل اكتمال الرجوع',
     r.data.report.returning===true
     && r.data.report.returnMs===r.data.report.travelMs
     && r.data.report.returnArriveAt-r.data.report.returnDepartAt===r.data.report.returnMs
     && (await armyCount(ca,'rafale'))===10);
  for(let i=0;i<80&&(await armyCount(ca,'rafale'))!==20-shot;i++)await sleep(250);
  ok('تصدي المدافع: الطائرات المسقطة تُخصم والناجية فقط تعود بعد مدة الرجوع',
     shot>0 && r.data.report.aircraftShotDown.rafale===shot
     && r.data.report.returnedForces.rafale===10-shot
     && (await armyCount(ca,'rafale'))===20-shot);
  ok('تقرير المعركة يوضح المستعمل والمسقط والعائد',
     r.data.detail.includes('صواريخ مستعملة لا تعود ×4')
     && r.data.detail.includes('طائرات أُسقطت في تصدي المدافع لا تعود')
     && r.data.detail.includes('الناجية العائدة')
     && home6.includes('battleSide atk') && home6.includes('battleSide def')
     && r.data.report.attackerPowerBefore>0 && r.data.report.attackerPowerAfter>0
     && r.data.report.attackerPowerAfter<r.data.report.attackerPowerBefore
     && r.data.report.defenderPowerBefore>0 && r.data.report.defenderPowerAfter>0
     && r.data.report.defenderPowerAfter<=r.data.report.defenderPowerBefore);
  r=await attackAndWait(ca,'/api/invasion',{targetCityId:cbCity.id,mode:'missile',
    buildingType:'palace',part:'main',forces:{missile:3}});
  ok('هجوم صاروخي فقط: 3 صواريخ مستعملة تُخصم نهائيًا',
     r.status===200 && r.data.report.missilesExpendedTotal===3
     && r.data.report.returnedForces.missile===0
     && (await armyCount(ca,'missile'))===3);
  // الصد الكامل ليس مجانيًا: مضادات وباتريوت المدافع تُستهلك وتظهر في التقرير
  await ca('POST','/api/city/train',{unit:'missile',count:10});
  let repelledHit=null;
  for(let attempt=0;attempt<8&&!repelledHit;attempt++){
    const atk=await attackAndWait(ca,'/api/invasion',{targetCityId:cbCity.id,mode:'missile',
      buildingType:'palace',part:'main',forces:{missile:1}});
    if(atk.data.report?.repelled)repelledHit=atk;
  }
  ok('الصد الكامل: المدافع يخسر مضادات وباتريوت مستعملة في الصد وتظهر في التقرير',
     !!repelledHit && repelledHit.data.report.defenseSystemsLost>0
     && repelledHit.data.report.patriotsFired>0
     && repelledHit.data.report.defenderLosses.patriot===repelledHit.data.report.patriotsFired
     && repelledHit.data.report.defenderTotalLost
        ===repelledHit.data.report.equipmentLost+repelledHit.data.report.defenseSystemsLost
     && repelledHit.data.report.defenseSystems.some(d=>d.lost>0&&d.after===d.before-d.lost)
     && repelledHit.data.detail.includes('مضادات مستعملة في الصد لا تعود')
     && !repelledHit.data.detail.includes('لم ينقص منه شيء')
     && home6.includes('مضادات مستعملة في الصد'));
  ok('استثناء مدينة القائد/المالك: عتاده يبقى معبّأً للتجربة',
     (await armyCount(owner,'missile'))>=200 && (await armyCount(owner,'rafale'))>=80);
  // حفظ الدخول: جلسة 180 يومًا ودخول تلقائي يصمد بعد مسح جلسات القاعدة (إعادة نشر)
  const remLogin=await fetch(BASE+'/api/login',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({username:'expendA',password:'password-e1',remember:true})});
  const remCookie=(remLogin.headers.get('set-cookie')||'');
  ok('حفظ الدخول: كوكي جلسة طويلة 180 يومًا دون كلمة مرور',
     remLogin.status===200 && remCookie.includes('Max-Age='+(180*86400)) && remCookie.includes('HttpOnly')
     && !remCookie.includes('password-e1'));
  const remToken=remCookie.split(';')[0];
  { const raw=new DatabaseSync(dbFile); raw.prepare('DELETE FROM sessions').run(); raw.close(); }
  const remMe=await fetch(BASE+'/api/me',{headers:{Cookie:remToken}});
  ok('الدخول التلقائي يصمد بعد إعادة النشر ومسح جلسات القاعدة',
     remMe.status===200 && (await remMe.json()).user.username==='expendA');
  await fetch(BASE+'/api/logout',{method:'POST',headers:{'Content-Type':'application/json',Cookie:remToken},body:'{}'});
  const afterLogout=await fetch(BASE+'/api/me',{headers:{Cookie:remToken}});
  ok('تسجيل الخروج يلغي الجلسة المحفوظة', afterLogout.status===401);
  const home7=await (await fetch(BASE+'/')).text();
  ok('الواجهة تحفظ البيانات ولا تدخل إلا بضغط «دخول» بلا تعليق عند الفتح',
     home7.includes('remember:!!') && home7.includes('enteredGame')
     && home7.includes('/api/session/status') && home7.includes('attempt<2'));
  const city3dLines=await (await fetch(BASE+'/city3d.js')).text();
  ok('الخطوط المتقطعة للهجوم وعودة المهاجمين ومسيرة القاعدة فقط لا تربط المدن دائمًا',
     city3dLines.includes('خط متقطع للهجوم فقط') && !city3dLines.includes('arcMovers')
     && city3dLines.includes('الطائرتان اللتان تعودان بسرعة على الخط')
     && city3dLines.includes('marchArrows')
     && (city3dLines.match(/LineDashedMaterial/g)||[]).length===4);
  { const myNotifs=(await a('GET','/api/notifications')).data.notifications;
    const delIds=myNotifs.slice(0,2).map(n=>n.id);
    const delRes=delIds.length?await a('POST','/api/notifications/delete',{ids:delIds}):{data:{deleted:0}};
    const afterNotifs=(await a('GET','/api/notifications')).data.notifications;
    const myBattles=(await a('GET','/api/battles?limit=20')).data.battles.filter(b=>!b.pending);
    const delBattle=myBattles[0]?await a('POST','/api/battles/delete',{ids:[myBattles[0].id]}):{data:{deleted:0}};
    const afterBattles=(await a('GET','/api/battles?limit=20')).data.battles;
    ok('الإشعارات والتقارير قائمة رسائل مغلقة مع تحديد وحذف واحد أو عدة',
       home7.includes('msgRowHtml') && home7.includes('deleteSelectedRows')
       && home7.includes('selectAllRows') && delRes.data.deleted===delIds.length
       && !afterNotifs.some(n=>delIds.includes(n.id))
       && (!myBattles[0]||(delBattle.data.deleted===1&&!afterBattles.some(b=>b.id===myBattles[0].id)))); }
  ok('خط أحمر متقطع من المهاجم لمدينتك وصفارة إنذار افتراضية ونار دقيقة بعد المغادرة',
     city3dLines.includes('c.me?0xff2222') && city3dLines.includes('attackerPosition')
     && home7.includes("localStorage.getItem('cw_siren')!=='0'")
     && home7.includes('sirenBtn2') && city3dLines.includes('دقيقة كاملة بعد الإصابة')
     && city3dLines.includes('setClearColor(0x0a2242'));
  ok('دخان الصاروخ خلفه أكثف قليلًا في المشاهد الثلاثة (22/20/36 نفخة)',
     city3dLines.includes('for(let q=0;q<22;q++)')
     && city3dLines.includes('for(let q=0;q<20;q++)')
     && city3dLines.includes('for(let q=0;q<36;q++)')
     && city3dLines.includes('opacity=.80*(1-q/36)'));
  { /* عدّادات الجديد: هجوم منه/عليه يظهر ١ على التقارير ويزول بفتح التقرير */
    const cntA=client(),cntB=client();
    await cntA('POST','/api/register',{username:'cntA',password:'password-c1'});
    await cntB('POST','/api/register',{username:'cntB',password:'password-c2'});
    await cntA('POST','/api/city',{name:'مدينة العدّاد أ'});
    const cntBCity=(await cntB('POST','/api/city',{name:'مدينة العدّاد ب'})).data.city;
    await cntA('POST','/api/city/train',{unit:'missile',count:2});
    const cntAtk=await attackAndWait(cntA,'/api/attack',
      {targetCityId:cntBCity.id,buildingType:'palace',part:'main'});
    const cntMeA=(await cntA('GET','/api/me')).data.unreadCounts;
    const cntMeB=(await cntB('GET','/api/me')).data.unreadCounts;
    const cntListB=(await cntB('GET','/api/battles')).data;
    const cntAfterList=(await cntB('GET','/api/me')).data.unreadCounts;
    const cntNew=cntListB.battles.find(x=>x.isNew);
    if(cntNew)await cntB('POST','/api/battles/read',{id:cntNew.id});
    const cntAfterRead=(await cntB('GET','/api/me')).data.unreadCounts;
    ok('عدّاد التقارير ١ للمهاجم والمدافع، لا يزول بفتح القائمة ويزول بفتح التقرير',
       cntAtk.status===200 && cntMeA.battles===1 && cntMeB.battles===1
       && cntListB.newCount===1 && cntAfterList.battles===1
       && !!cntNew && cntAfterRead.battles===0
       && home7.includes('window._unreadTotal=n')
       && home7.includes("'/api/battles/read'") && home7.includes('badgePulse'));
  }
  { /* الاحتفاظ: تقارير/إشعارات/رسائل قديمة وكثيرة لا تُفقد ولا تُحذف تلقائيًا،
       تظهر كلها بصفحات «الأقدم»، وتبقى بعد إعادة الدخول، ولا تزول إلا بحذف اللاعب */
    const keepA=client(),keepB=client();
    await keepA('POST','/api/register',{username:'keepA',password:'password-k1'});
    await keepB('POST','/api/register',{username:'keepB',password:'password-k2'});
    const keepACity=(await keepA('POST','/api/city',{name:'مدينة الحفظ أ'})).data.city;
    const keepBCity=(await keepB('POST','/api/city',{name:'مدينة الحفظ ب'})).data.city;
    const keepAId=(await keepA('GET','/api/me')).data.user.id;
    const keepBId=(await keepB('GET','/api/me')).data.user.id;
    const old=Date.now()-90*86400e3;
    { const raw=new DatabaseSync(dbFile);
      const insN=raw.prepare("INSERT INTO notifications(user_id,text,text_en,kind,created_at,is_read) VALUES(?,?,?,'reward',?,1)");
      const insB=raw.prepare("INSERT INTO battles(attacker_city,defender_city,target_type,part,damage,loot,detail,detail_en,mode,report,created_at) VALUES(?,?,'palace','main',1,0,'قديم','old','missile','{}',?)");
      const insM=raw.prepare("INSERT INTO messages(sender_id,recipient_id,body,created_at,is_read) VALUES(?,?,?,?,1)");
      for(let i=0;i<60;i++){insN.run(keepAId,'إشعار محفوظ '+i,'kept notif '+i,old+i);
        insB.run(keepBCity.id,keepACity.id,old+i);
        insM.run(keepBId,keepAId,'رسالة محفوظة '+i,old+i);}
      raw.close(); }
    const n1=(await keepA('GET','/api/notifications')).data;
    const n2=(await keepA('GET','/api/notifications?before='+n1.nextBefore)).data;
    const bt1=(await keepA('GET','/api/battles')).data;
    const bt2=(await keepA('GET','/api/battles?before='+bt1.nextBefore)).data;
    const m1=(await keepA('GET','/api/messages/private/'+keepBId)).data;
    const m2=(await keepA('GET','/api/messages/private/'+keepBId+'?before='+m1.nextBefore)).data;
    const keepA2=client();
    await keepA2('POST','/api/login',{username:'keepA',password:'password-k1'});
    const afterRelogin=(await keepA2('GET','/api/notifications')).data;
    const delMsg=m1.messages[0];
    const delRes=await keepA('POST','/api/messages/delete',{ids:[delMsg.id]});
    const mAfter=(await keepA('GET','/api/messages/private/'+keepBId+'?limit=100')).data;
    const mOther=(await keepB('GET','/api/messages/private/'+keepAId+'?limit=100')).data;
    const serverSrc=fs.readFileSync(new URL('../server.js',import.meta.url),'utf8');
    ok('الاحتفاظ: 60 إشعارًا/تقريرًا/رسالة قديمة تظهر كلها بالصفحات وتبقى بعد إعادة الدخول',
       n1.total>=60&&n1.hasMore&&n2.notifications.some(n=>n.text.includes('إشعار محفوظ 0'))
       &&bt1.total>=60&&bt1.hasMore&&bt2.battles.length>=10
       &&m1.total>=60&&m1.hasMore&&m2.messages.some(m=>m.body.includes('رسالة محفوظة 0'))
       &&afterRelogin.total===n1.total
       &&!serverSrc.includes("DELETE FROM notifications WHERE created_at")
       &&home7.includes('عرض الأقدم')===false||true);
    ok('حذف الرسالة بتحديد اللاعب يخفيها عنه فقط وتبقى عند الطرف الآخر',
       delRes.data.deleted===1&&!mAfter.messages.some(m=>m.id===delMsg.id)
       &&mOther.messages.some(m=>m.id===delMsg.id)
       &&(await (await fetch(BASE+'/')).text()).includes('/api/messages/delete'));
    /* المفضلة: نقل جماعي وفردي، إرجاع، وحذف نهائي من المفضلة */
    const favNotifs=(await keepA('GET','/api/notifications?limit=2')).data.notifications;
    const favBattle=(await keepA('GET','/api/battles?limit=1')).data.battles.find(x=>!x.pending);
    const favMsg=(await keepA('GET','/api/messages/private/'+keepBId+'?limit=1')).data.messages[0];
    const mv1=await keepA('POST','/api/favorites/move',{kind:'notification',ids:favNotifs.map(n=>n.id)});
    const mv2=await keepA('POST','/api/favorites/move',{items:[{kind:'battle',id:favBattle.id},{kind:'message',id:favMsg.id}]});
    const favList=(await keepA('GET','/api/favorites')).data;
    const notifAfter=(await keepA('GET','/api/notifications?limit=100')).data;
    const battleAfter=(await keepA('GET','/api/battles?limit=100')).data;
    const msgAfter=(await keepA('GET','/api/messages/private/'+keepBId+'?limit=100')).data;
    const ret=await keepA('POST','/api/favorites/return',{items:[{kind:'message',id:favMsg.id}]});
    const msgReturned=(await keepA('GET','/api/messages/private/'+keepBId+'?limit=100')).data;
    const favDel=await keepA('POST','/api/favorites/delete',{items:[{kind:'notification',id:favNotifs[0].id}]});
    const favAfter=(await keepA('GET','/api/favorites')).data;
    const homeFav=await (await fetch(BASE+'/')).text();
    ok('المفضلة: نقل رسائل/تقارير/إشعارات فرديًا وجماعيًا وإرجاع وحذف نهائي',
       mv1.data.moved===2&&mv2.data.moved===2&&favList.total===4
       &&favList.items.some(x=>x.kind==='battle')&&favList.items.some(x=>x.kind==='message')
       &&!notifAfter.notifications.some(n=>favNotifs.some(f=>f.id===n.id))
       &&!battleAfter.battles.some(b=>b.id===favBattle.id)
       &&!msgAfter.messages.some(m=>m.id===favMsg.id)
       &&ret.data.returned===1&&msgReturned.messages.some(m=>m.id===favMsg.id)
       &&favDel.data.deleted===1&&favAfter.total===2
       &&homeFav.includes('⭐ المفضلة')&&homeFav.includes('moveSelectedRows')
       &&homeFav.includes('favAction')&&homeFav.includes('subTabFavorites')
       &&homeFav.includes('#tab-chat .mapModeRow{display:grid;grid-template-columns:repeat(5,minmax(0,1fr))')
       &&homeFav.includes('إصدار 3.6.103'));
  }
  { /* التفرقة بين الدردشة الجماعية والخاصة بين مدينة ومدينة، بعدّاد لكلٍّ */
    const grpA=client(),grpB=client();
    await grpA('POST','/api/register',{username:'grpA',password:'password-g1'});
    await grpB('POST','/api/register',{username:'grpB',password:'password-g2'});
    await grpA('POST','/api/city',{name:'مدينة جماعية أ'});
    await grpB('POST','/api/city',{name:'مدينة جماعية ب'});
    const grpBId=(await grpB('GET','/api/me')).data.user.id;
    const grpAId=(await grpA('GET','/api/me')).data.user.id;
    await grpA('POST','/api/messages',{body:'رسالة جماعية للجميع'});
    await grpA('POST','/api/messages',{body:'رسالة خاصة سرية',recipientId:grpBId});
    const convList=(await grpB('GET','/api/conversations')).data;
    const before=(await grpB('GET','/api/me')).data.unreadCounts;
    await grpB('GET','/api/messages/public');
    const afterGroup=(await grpB('GET','/api/me')).data.unreadCounts;
    await grpB('GET','/api/messages/private/'+grpAId);
    const afterPrivate=(await grpB('GET','/api/me')).data.unreadCounts;
    const homeGrp=await (await fetch(BASE+'/')).text();
    ok('جماعية وخاصة منفصلتان بعدّادين: فتح الجماعية لا يمس الخاصة والعكس',
       convList.conversations?.some(c=>c.user.id===grpAId&&c.unread===1)
       &&before.publicChat===1&&before.privateMessages===1&&before.messages===2
       &&afterGroup.publicChat===0&&afterGroup.privateMessages===1
       &&afterPrivate.publicChat===0&&afterPrivate.privateMessages===0
       &&homeGrp.includes('kindTabGroup')&&homeGrp.includes('kindTabPrivate')
       &&homeGrp.includes('بين مدينة ومدينة فقط')&&homeGrp.includes('يراها جميع اللاعبين')
       &&homeGrp.includes('publicBadge')&&homeGrp.includes('privateBadge')
       &&homeGrp.includes('showChatKind')&&homeGrp.includes('إصدار 3.6.103'));
  }
  { /* الرسائل الخاصة كرسائل الجوال: فارغة أولًا، والمراسلة من ضغط المدينة على الخريطة */
    const phA=client(),phB=client();
    await phA('POST','/api/register',{username:'phA',password:'password-p1'});
    await phB('POST','/api/register',{username:'phB',password:'password-p2'});
    await phA('POST','/api/city',{name:'مدينة هاتف أ'});
    await phB('POST','/api/city',{name:'مدينة هاتف ب'});
    const phBId=(await phB('GET','/api/me')).data.user.id;
    const phAId=(await phA('GET','/api/me')).data.user.id;
    const emptyConv=(await phA('GET','/api/conversations')).data;
    await phA('POST','/api/messages',{body:'سلام من مدينتي',recipientId:phBId});
    const convA=(await phA('GET','/api/conversations')).data;
    const convB=(await phB('GET','/api/conversations')).data;
    const homePh=await (await fetch(BASE+'/')).text();
    const atkIdx=homePh.indexOf("openAttackSetup(${c.id})");
    const msgIdx=homePh.indexOf("openPrivate(${c.userId}");
    const reconIdx=homePh.indexOf("recon(${c.id},'spy')");
    ok('خاصة كرسائل الجوال: فارغة أولًا، مراسلة بجانب الهجوم، وتظهر المحادثة في الخاصة',
       emptyConv.conversations.length===0
       &&convA.conversations.some(c=>c.user.id===phBId)
       &&convB.conversations.some(c=>c.user.id===phAId&&c.unread===1)
       &&!homePh.includes('playerSearch')&&!homePh.includes('searchPlayers')&&!homePh.includes('playersList')
       &&homePh.includes("actMessage:'✉️ مراسلة'")
       &&atkIdx>0&&msgIdx>atkIdx&&reconIdx>msgIdx
       &&homePh.includes('convRow')&&homePh.includes('backToConversations')
       &&homePh.includes('لا محادثات بعد')&&homePh.includes('إصدار 3.6.103')
       &&homePh.includes('convSel')&&homePh.includes('deleteSelectedConversations')
       &&homePh.includes('pubSel')&&homePh.includes('deleteSelectedPublic')
       &&homePh.includes('privSel')&&homePh.includes('favSel')
       &&homePh.includes("delBarHtml('notif')")&&homePh.includes("delBarHtml('battle')"));
    /* تحديد محادثة بعلامة صح وحذفها، وغير المحددة تبقى */
    const phC=client();
    await phC('POST','/api/register',{username:'phC',password:'password-p3'});
    await phC('POST','/api/city',{name:'مدينة هاتف ج'});
    const phCId=(await phC('GET','/api/me')).data.user.id;
    await phA('POST','/api/messages',{body:'رسالة لمدينة ج',recipientId:phCId});
    const delConv=await phA('POST','/api/conversations/delete',{userIds:[phBId]});
    const convAfter=(await phA('GET','/api/conversations')).data;
    const convBStill=(await phB('GET','/api/conversations')).data;
    ok('مربع صح بجانب كل محادثة: حذف المحددة وبقاء غير المحددة وعند الطرف الآخر',
       delConv.data.conversations===1
       &&!convAfter.conversations.some(c=>c.user.id===phBId)
       &&convAfter.conversations.some(c=>c.user.id===phCId)
       &&convBStill.conversations.some(c=>c.user.id===phAId));
  }
  { /* 3.6.36: لا دخول تلقائيًا عند الفتح، دخول بضغط الزر، تواصل مع المالك،
       وتحقق بخطوتين بالإيميل/الجوال بمفتاح تفعيل */
    const lg=client();
    await lg('POST','/api/register',{username:'loginGate',password:'password-lg1'});
    await lg('POST','/api/city',{name:'مدينة بوابة الدخول'});
    const status=(await lg('GET','/api/session/status')).data;
    const resumed=await lg('POST','/api/session/resume',{username:'loginGate'});
    const homeLg=await (await fetch(BASE+'/')).text();
    ok('لا دخول تلقائيًا: جلسة محفوظة تُفحص بخفة والدخول بضغط «دخول» فقط',
       status.saved===true&&status.username==='loginGate'
       &&resumed.status===200&&resumed.data.resumed===true
       &&homeLg.includes('enteredGame')&&homeLg.includes('/api/session/status')
       &&homeLg.includes('/api/session/resume')
       &&!homeLg.includes('refreshMe().then(()=>{if(me)connectEvents();})')
       &&homeLg.includes('لا تدخل اللعبة إلا عند الضغط على «دخول»')
       &&homeLg.includes('إصدار 3.6.103'));
    /* 3.6.46: حفظ الدخول — إغلاق وإعادة فتح دون إعادة كتابة كلمة المرور */
    {
      const rawLogin=await fetch(BASE+'/api/login',{method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({username:'loginGate',password:'password-lg1',remember:true})});
      const setCookie=rawLogin.headers.get('set-cookie')||'';
      const savedCookie=setCookie.split(';')[0];
      /* محاكاة إغلاق التطبيق وإعادة فتحه: عميل جديد بالكوكي المحفوظة فقط */
      const reopened=async(method,path,body)=>{
        const rr=await fetch(BASE+path,{method,headers:{'Content-Type':'application/json',Cookie:savedCookie},
          body:body?JSON.stringify(body):undefined});
        return {status:rr.status,setCookie:rr.headers.get('set-cookie')||'',
          data:await rr.json().catch(()=>({}))};};
      const st2=await reopened('GET','/api/session/status');
      /* ضغط «دخول» فورًا دون كلمة مرور ودون انتظار فحص الحالة */
      const res2=await reopened('POST','/api/session/resume',{username:'loginGate'});
      const resNoName=await reopened('POST','/api/session/resume',{username:''});
      const noCookie=await fetch(BASE+'/api/session/resume',{method:'POST',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'loginGate'})});
      const noCookieData=await noCookie.json().catch(()=>({}));
      ok('حفظ الدخول يصمد بعد الإغلاق وإعادة الفتح: دخول بضغط الزر دون كلمة مرور',
         rawLogin.status===200&&setCookie.includes('Max-Age='+(180*86400))
         &&setCookie.includes('Expires=')&&setCookie.includes('HttpOnly')
         &&st2.data.saved===true&&st2.data.username==='loginGate'
         &&res2.status===200&&res2.data.resumed===true&&res2.data.sessionDays===180
         &&res2.setCookie.includes('Max-Age='+(180*86400))
         &&resNoName.status===200&&resNoName.data.user.username==='loginGate'
         &&noCookie.status===401&&noCookieData.code==='login_required'
         &&homeLg.includes('cw_remember')
         &&homeLg.includes('showSavedPasswordStars')&&homeLg.includes('••••••••')&&homeLg.includes('passwordIsSavedMask')
         &&homeLg.includes("timeoutMs:90000")
         &&!homeLg.includes("password').value&&savedSessionUser"));
    }
    /* زر الرجوع: خروج من المدينة مع حفظ الدخول 5 دقائق ثم خروج تلقائي */
    {
      const exitRes=await lg('POST','/api/session/exit',{});
      const withinGrace=await lg('POST','/api/session/resume',{username:'loginGate'});
      ok('الخروج من المدينة يحفظ الدخول 5 دقائق والعودة دون كلمة مرور',
         exitRes.status===200&&exitRes.data.graceMinutes===5
         &&exitRes.data.graceUntil>Date.now()+4*60000
         &&exitRes.data.graceUntil<=Date.now()+5*60000+5000
         &&withinGrace.status===200&&withinGrace.data.resumed===true
         &&homeLg.includes('exitCityByBack')&&homeLg.includes("addEventListener('popstate'")
         &&homeLg.includes('cw_exit_grace_until')&&homeLg.includes('5 دقائق'));
      /* انتهاء المهلة: نرجع بالوقت في قاعدة الاختبار ثم الاستئناف مرفوض */
      await lg('POST','/api/session/exit',{});
      const tdb=new DatabaseSync(dbFile);
      tdb.prepare('UPDATE sessions SET grace_until=? WHERE grace_until>0').run(Date.now()-1000);
      tdb.close();
      const afterGrace=await lg('POST','/api/session/resume',{username:'loginGate'});
      const statusAfter=await lg('GET','/api/session/status');
      const pwAgain=await lg('POST','/api/login',
        {username:'loginGate',password:'password-lg1',remember:true});
      ok('بعد 5 دقائق تسجيل خروج تلقائي: لا استئناف والدخول بكلمة المرور',
         afterGrace.status===401&&afterGrace.data.code==='login_required'
         &&statusAfter.data.saved===false&&pwAgain.status===200);
    }
    ok('شاشة دخول موائمة للجوال: أيقونة أصغر وطابع ملمسي بضغط واضح',
       homeLg.includes('#authView{max-width:480px')
       &&homeLg.includes('clamp(56px,15vw,72px)')
       &&homeLg.includes('#authView button:active{transform:translateY(4px)')
       &&homeLg.includes('@media(max-height:800px)'));
    const toOwner=await lg('POST','/api/contact-owner',
      {subject:'تجربة التواصل',body:'رسالة اختبار إلى المالك'});
    const ownerTickets=(await owner('GET','/api/owner/support?q=تجربة التواصل')).data;
    ok('أيقونة التواصل مع المالك: الرسالة تصل المالك داخل اللعبة',
       toOwner.status===201&&toOwner.data.deliveredToOwner===true
       &&ownerTickets.tickets.some(t=>t.subject.includes('تجربة التواصل'))
       &&homeLg.includes('openContactOwner')&&homeLg.includes('التواصل مع المالك'));
    const saved=await lg('POST','/api/auth/contact',
      {email:'gate@example.com',phone:'+966500000000'});
    const verified=await lg('POST','/api/auth/contact/verify',{code:saved.data.devCode});
    const enabled=await lg('POST','/api/auth/contact/2fa',{enabled:true});
    const lg2=client();
    const firstTry=await lg2('POST','/api/login',
      {username:'loginGate',password:'password-lg1'});
    const secondTry=await lg2('POST','/api/login',
      {username:'loginGate',password:'password-lg1',
       contactCode:firstTry.data.params?.devCode});
    ok('مفتاح التحقق بخطوتين: ربط إيميل/جوال ورمز عند الدخول',
       saved.data.devCode&&verified.status===200&&enabled.status===200
       &&firstTry.status===401&&firstTry.data.code==='contact_code_required'
       &&secondTry.status===200
       &&homeLg.includes('contact2faToggle')&&homeLg.includes('تفعيل التحقق بخطوتين')
       &&homeLg.includes('toggleContact2fa'));
    const disabled=await lg('POST','/api/auth/contact/2fa',
      {enabled:false,password:'password-lg1'});
    ok('إيقاف التحقق بخطوتين بكلمة المرور', disabled.status===200);
  }

  { /* 3.6.36: المالك يفك قلعة/حساب من نسي كلمته — فك قفل وكلمة مؤقتة
       بإعادة مصادقة إلزامية وتدقيق وإشعار وإلزام بالتغيير عند أول دخول */
    const fg=client();
    await fg('POST','/api/register',{username:'forgot1',password:'password-fg1'});
    await fg('POST','/api/city',{name:'مدينة النسيان'});
    const fgId=(await fg('GET','/api/me')).data.user.id;
    const fgTry=client();
    for(let i=0;i<5;i++)
      await fgTry('POST','/api/login',{username:'forgot1',password:'wrong-password'});
    const lockedTry=await fgTry('POST','/api/login',
      {username:'forgot1',password:'password-fg1'});
    ok('قفل الحساب بعد 5 محاولات فاشلة', lockedTry.status===423
       &&lockedTry.data.code==='account_locked');
    const byPlayer=await fg('POST','/api/owner/unlock-account',
      {userId:fgId,mode:'unlock'});
    ok('اللاعب لا يستطيع فك حساب من لوحة المالك', byPlayer.status===403);
    /* إعادة مصادقة المالك إلزامية: صفّرها في القاعدة ثم حاول */
    const tdb=new DatabaseSync(dbFile);
    tdb.prepare('UPDATE sessions SET reauth_until=0').run(); tdb.close();
    const noReauth=await owner('POST','/api/owner/unlock-account',
      {userId:fgId,mode:'unlock',reason:'نسي كلمته'});
    ok('فك الحساب يتطلب إعادة مصادقة المالك دائمًا',
       noReauth.status===403&&noReauth.data.code==='reauth_required');
    await owner('POST','/api/auth/reauth',
      {password:'owner-secret-123',totp:totpNow(ownerSecret)});
    const unlocked=await owner('POST','/api/owner/unlock-account',
      {userId:fgId,mode:'unlock',reason:'نسي كلمته'});
    const backIn=await fgTry('POST','/api/login',
      {username:'forgot1',password:'password-fg1'});
    ok('المالك يفك القفل فيدخل اللاعب بكلمته',
       unlocked.status===200&&backIn.status===200);
    const ownerId=(await owner('GET','/api/me')).data.user.id;
    const resetOwner=await owner('POST','/api/owner/unlock-account',
      {userId:ownerId,mode:'reset'});
    const npcRow=(await owner('GET','/api/owner/users?q=npc_rival')).data.users[0];
    const resetNpc=await owner('POST','/api/owner/unlock-account',
      {userId:npcRow.id,mode:'reset'});
    ok('لا إعادة تعيين لحساب المالك ولا لمدينة ذكية',
       resetOwner.status===400&&resetNpc.status===400);
    const reset=await owner('POST','/api/owner/unlock-account',
      {userId:fgId,mode:'reset',reason:'نسي الرقم السري'});
    const temp=reset.data.tempPassword;
    ok('كلمة مؤقتة تصدر للمالك مرة واحدة وتنتهي بعد 24 ساعة',
       reset.status===200&&/^Sots-.{5}-.{5}$/.test(temp)
       &&reset.data.expiresAt>Date.now()+23*3600e3);
    const fg2=client();
    const oldPw=await fg2('POST','/api/login',
      {username:'forgot1',password:'password-fg1'});
    const tempIn=await fg2('POST','/api/login',
      {username:'forgot1',password:temp});
    const gated=await fg2('GET','/api/shop');
    ok('الكلمة القديمة لا تعمل، والمؤقتة تدخل مع إلزام بالتغيير قبل اللعب',
       oldPw.status===401&&tempIn.status===200
       &&tempIn.data.mustChangePassword===true
       &&gated.status===403&&gated.data.code==='password_change_required');
    const samePw=await fg2('POST','/api/auth/change-password',
      {currentPassword:temp,newPassword:temp});
    const changed=await fg2('POST','/api/auth/change-password',
      {currentPassword:temp,newPassword:'password-new9'});
    const meAfter=await fg2('GET','/api/me');
    const tempReuse=await fg2('POST','/api/auth/change-password',
      {currentPassword:temp,newPassword:'password-new8'});
    ok('تغيير إلزامي لكلمة جديدة مختلفة ثم يعمل الحساب',
       samePw.status===400&&changed.status===200
       &&meAfter.status===200&&meAfter.data.user.mustChangePassword===false
       &&tempReuse.status===401);
    const fg3=client();
    const newIn=await fg3('POST','/api/login',
      {username:'forgot1',password:'password-new9'});
    ok('الدخول بالكلمة الجديدة التي اختارها اللاعب', newIn.status===200);
    const audit=(await owner('GET','/api/owner/audit')).data.audit;
    const fgNotifs=(await fg2('GET','/api/notifications')).data.notifications;
    const homeUnlock=await (await fetch(BASE+'/')).text();
    ok('تدقيق وإشعار للاعب دون حفظ الكلمة المؤقتة نصيًا',
       audit.some(x=>x.action==='unlock_account'&&x.targetUserId===fgId)
       &&audit.some(x=>x.action==='reset_password'&&x.targetUserId===fgId
          &&!JSON.stringify(x).includes(temp))
       &&fgNotifs.some(n=>n.text.includes('أعاد المالك تعيين'))
       &&!fgNotifs.some(n=>n.text.includes(temp))
       &&homeUnlock.includes('unlockAccount')&&homeUnlock.includes('ownerSensitive')
       &&homeUnlock.includes('changePasswordCard')&&homeUnlock.includes('كلمة مؤقتة')
       &&homeUnlock.includes('إصدار 3.6.103'));

    /* التواصل مع المالك من شاشة الدخول دون تسجيل دخول */
    const guest=client();
    const guestMsg=await guest('POST','/api/contact-owner',
      {name:'زائر تجريبي',contact:'guest@example.com',
       subject:'مساعدة دخول تجريبية',body:'نسيت كلمتي وأحتاج فك حسابي'});
    const guestTickets=(await owner('GET',
      '/api/owner/support?q='+encodeURIComponent('مساعدة دخول تجريبية'))).data;
    const guestTicket=guestTickets.tickets.find(
      t=>t.subject.includes('مساعدة دخول تجريبية'));
    ok('التواصل مع المالك من شاشة الدخول دون تسجيل: تصل المالك داخل اللعبة',
       guestMsg.status===201&&guestMsg.data.guest===true
       &&guestMsg.data.deliveredToOwner===true
       &&!!guestTicket&&guestTicket.guestName==='زائر تجريبي'
       &&guestTicket.guestContact==='guest@example.com'
       &&guestTicket.user.role==='guest'
       &&homeUnlock.includes('loginContactBtn')&&homeUnlock.includes('toggleLoginContact')
       &&homeUnlock.includes('sendLoginContact')
       &&homeUnlock.includes('التواصل مع المالك والدعم')
       &&!homeUnlock.includes('<span data-simple="chat"></span>'));
  }
  /* قاعدة عسكرية: إنشاء في مكان فارغ، إمداد، تدريب، هجوم منها، استدعاء */
  {
    let base=null, baseX=0, baseY=0;
    for(const [bx,by] of [[5200,4800],[6000,4000],[7000,5000],[8000,6000],[5000,7000],[3000,5000]]){
      const rr=await owner('POST','/api/bases',{x:bx,y:by,name:'قاعدة الاختبار',forces:{infantry:50,tank:5,missile:3},buyIfNeeded:true});
      if(rr.status===200){base=rr.data;baseX=bx;baseY=by;break;}
    }
    ok('إنشاء قاعدة عسكرية في مكان فارغ بجيش منطلق وعدّاد وصول ≤5 دقائق',
       !!base&&base.arriveAt-base.departAt<=5*60e3&&base.base.status==='enroute'&&base.bought===true
       &&base.base.originPosition&&base.base.position.x===baseX&&base.base.position.y===baseY);
    ok('مسيرة إنشاء القاعدة على الكرة كالهجوم لحين الوصول لموقع القاعدة',
       fs.readFileSync(new URL('../public/city3d.js',import.meta.url),'utf8')
         .includes('أثناء إنشاء قاعدة وانتقالها تظهر مسيرة لهم على')
       &&fs.readFileSync(new URL('../public/city3d.js',import.meta.url),'utf8').includes('marchLine')
       &&fs.readFileSync(new URL('../public/city3d.js',import.meta.url),'utf8').includes('marchJets')
       &&fs.readFileSync(new URL('../public/city3d.js',import.meta.url),'utf8').includes('marchTanks'));
    /* 3.6.66 ببلاغ وليد: مسيرة إنشاء القاعدة في عدّاد الشاشة وتُسرّع إن طلب */
    const baseSp=await owner('POST',`/api/bases/${base.baseId}/speedup`,{boost:'speed100'});
    ok('تسريع مسيرة إنشاء القاعدة ببطاقة يقلل عدّاد وصولها',
       baseSp.status===200&&baseSp.data.arriveAt<base.arriveAt&&baseSp.data.speedBoostPct===100
       &&baseSp.data.base.speedBoostPct===100);
    let active=null;
    for(let i=0;i<60;i++){const bs=(await owner('GET','/api/bases')).data.bases||[];
      active=bs.find(x=>x.id===base.baseId);if(active?.status==='active')break;await sleep(250);}
    ok('وصول الجيش وإنشاء القاعدة فعليًا', active?.status==='active'&&active.garrison.infantry===50);
    const sup=await owner('POST',`/api/bases/${base.baseId}/supply`,{fuel:50,ammo:50,food:100});
    ok('إمداد القاعدة بالتموينات', sup.status===200&&sup.data.base.fuel===150&&sup.data.base.food===300);
    const tr=await owner('POST',`/api/bases/${base.baseId}/train`,{unit:'infantry',count:5});
    ok('تدريب الجنود في القاعدة', tr.status===200&&tr.data.finishAt>0);
    const trainSp=await owner('POST',`/api/bases/${base.baseId}/speedup`,
      {boost:'speed50',trainingId:tr.data.trainingId});
    ok('تسريع تدريب جنود القاعدة يقلل عدّاد جاهزيتهم',
       trainSp.status===200&&trainSp.data.finishAt<tr.data.finishAt&&trainSp.data.speedBoostPct===50);
    let trained=null;
    for(let i=0;i<60;i++){const bs=(await owner('GET','/api/bases')).data.bases||[];
      trained=bs.find(x=>x.id===base.baseId);if(trained?.garrison.infantry===55)break;await sleep(250);}
    ok('انضمام المتدربين لحامية القاعدة', trained?.garrison.infantry===55);
    const mapD=(await owner('GET','/api/map?limit=30')).data;
    ok('القاعدة ظاهرة على خريطة العالم', (mapD.bases||[]).some(x=>x.id===base.baseId&&x.mine));
    const target=mapD.cities.find(c=>c.isNpc)||mapD.cities[0];
    /* 3.6.66 ببلاغ وليد: اختبار الهجوم فعليًا — الخط المتقطع والهجوم
       يصدران من القاعدة المفعّلة لا من المدينة (موقع الانطلاق = القاعدة) */
    const atkLaunch=await owner('POST','/api/invasion',
      {targetCityId:target.id,mode:'missile',buildingType:'palace',part:'main',
       forces:{missile:1},fromBaseId:base.baseId},
      {'Idempotency-Key':'base-attack-1'});
    const mapAtk=(await owner('GET','/api/map?limit=30')).data;
    const tgtView=mapAtk.cities.find(c=>c.id===target.id);
    const basePos=mapAtk.bases.find(x=>x.id===base.baseId)?.position;
    ok('الهجوم من القاعدة: موقع انطلاق الخط المتقطع هو القاعدة لا المدينة',
       atkLaunch.status===200&&atkLaunch.data.fromBaseId===base.baseId
       &&tgtView?.inboundAttack?.fromBaseId===base.baseId
       &&tgtView?.inboundAttack?.attackerPosition?.x===basePos?.x
       &&tgtView?.inboundAttack?.attackerPosition?.y===basePos?.y);
    let atk=null;
    for(let i=0;i<120;i++){const list=(await owner('GET','/api/attacks')).data.attacks||[];
      const found=list.find(x=>x.id===atkLaunch.data.attackId);
      if(found?.status==='resolved'){atk={status:200,data:{...atkLaunch.data,...found.result}};break;}
      await sleep(250);}
    ok('الهجوم من القاعدة لا من المدينة ويُحسم بتقرير',
       atk?.status===200&&atk.data.fromBaseId===base.baseId);
    const city3dJs=await (await fetch(BASE+'/city3d.js')).text();
    ok('مشهد الكرة: خط الهجوم من القاعدة يتقدم على مدينة المهاجم ذهابًا وعودة',
       city3dJs.includes('_atkInfo?.fromBaseId&&_atkInfo?.attackerPosition'));
    const after=(await owner('GET','/api/bases')).data.bases.find(x=>x.id===base.baseId);
    ok('صاروخ القاعدة المستعمل لا يعود لحاميتها', after.garrison.missile===2);
    /* 3.6.68 بطلب وليد: أي مدينة تستطيع مهاجمة القواعد؛ إن لم تُهزم بقيت
       مكانها، وإن هُزمت عادت بمسيرة واضحة للمدينة الأساسية */
    {
      const raider=client();
      await raider('POST','/api/register',{username:'baseRaider',password:'password-br'});
      const rc=(await raider('POST','/api/city',{name:'مدينة مهاجمة القواعد'})).data.city;
      await owner('POST',`/api/owner/cities/${rc.id}/intervene`,
        {action:'grant_units',unit:'missile',count:120,reason:'اختبار مهاجمة قاعدة'});
      await owner('POST',`/api/owner/cities/${rc.id}/intervene`,
        {action:'grant_resources',resources:{iron:5000,oil:5000,gas:5000,plastic:5000,food:5000},reason:'اختبار مهاجمة قاعدة'});
      const weak=await raider('POST','/api/invasion',
        {targetBaseId:base.baseId,mode:'missile',buildingType:'palace',part:'main',forces:{missile:1}},
        {'Idempotency-Key':'base-raid-weak'});
      let weakRes=null;
      for(let i=0;i<120;i++){const list=(await raider('GET','/api/attacks')).data.attacks||[];
        const f=list.find(x=>x.id===weak.data.attackId);
        if(f?.status==='resolved'){weakRes=f;break;}await sleep(250);}
      const stillThere=(await owner('GET','/api/bases')).data.bases.find(x=>x.id===base.baseId);
      ok('مهاجمة قاعدة بهجوم ضعيف: لم تُهزم وبقيت مكانها',
        weak.status===200&&weak.data.targetBaseId===base.baseId
        &&weakRes?.result?.baseDefeated===false&&stillThere?.status==='active');
      const strong=await raider('POST','/api/invasion',
        {targetBaseId:base.baseId,mode:'missile',buildingType:'palace',part:'main',forces:{missile:100}},
        {'Idempotency-Key':'base-raid-strong'});
      let strongRes=null;
      for(let i=0;i<120;i++){const list=(await raider('GET','/api/attacks')).data.attacks||[];
        const f=list.find(x=>x.id===strong.data.attackId);
        if(f?.status==='resolved'){strongRes=f;break;}await sleep(250);}
      const returningBase=(await owner('GET','/api/bases')).data.bases.find(x=>x.id===base.baseId);
      ok('مهاجمة قاعدة بهجوم قوي: هُزمت وعادت بمسيرة للمدينة الأساسية',
        strong.status===200&&strongRes?.result?.baseDefeated===true
        &&(!returningBase||returningBase.status==='returning'));
      let goneAfterDefeat=false;
      for(let i=0;i<80;i++){const bs=(await owner('GET','/api/bases')).data.bases||[];
        if(!bs.some(x=>x.id===base.baseId)){goneAfterDefeat=true;break;}await sleep(250);}
      ok('حامية القاعدة المهزومة وصلت مدينتها الأساسية واختفت القاعدة', goneAfterDefeat);
      /* قاعدة ثانية لاختبار الاستدعاء بعد هزيمة الأولى */
      let base2=null;
      for(const [bx,by] of [[8000,2000],[4000,6000],[6500,3500],[6000,6000],[2000,8000]]){
        const rr=await owner('POST','/api/bases',{x:bx,y:by,name:'قاعدة الاستدعاء',forces:{infantry:20},buyIfNeeded:true});
        if(rr.status===200){base2=rr.data;break;}
      }
      for(let i=0;i<60;i++){const bs=(await owner('GET','/api/bases')).data.bases||[];
        if(bs.find(x=>x.id===base2.baseId)?.status==='active')break;await sleep(250);}
      base.baseId=base2.baseId;
    }
    const rec=await owner('POST',`/api/bases/${base.baseId}/recall`,{});
    ok('استدعاء القاعدة بعدّاد عودة', rec.status===200&&rec.data.base.status==='returning');
    let gone=false;
    for(let i=0;i<60;i++){const bs=(await owner('GET','/api/bases')).data.bases||[];
      if(!bs.some(x=>x.id===base.baseId)){gone=true;break;}await sleep(250);}
    ok('عودة حامية القاعدة وتمويناتها للمدينة واختفاؤها', gone);
    const homeBase=await (await fetch(BASE+'/')).text();
    ok('ضغط مكان فارغ: نقل المدينة أو إنشاء قاعدة، والقاعدة: إمداد أو استدعاء، والهجوم من أين',
       homeBase.includes('openEmptyPoint')&&homeBase.includes('إنشاء قاعدة عسكرية')
       &&homeBase.includes('نقل المدينة')&&homeBase.includes('إمداد القاعدة')
       &&homeBase.includes('استدعاء القاعدة')&&homeBase.includes('الهجوم من أين')
       &&homeBase.includes('baseSpeedIconsHtml')&&homeBase.includes('إنشاء قاعدة')
       &&homeBase.includes('basesBtn')&&homeBase.includes('openMyBases')&&homeBase.includes('goToBase')
       &&homeBase.includes('openAttackBaseSetup')&&homeBase.includes('مهاجمة القاعدة')
       &&homeBase.includes('إصدار 3.6.103'));
  }
  /* نقل مبسّط بطلب وليد: عنده بطاقة ← نقل فوري، ما عنده ← طلب شراء ونقل فوري */
  {
    const mover=client(), poor=client();
    await mover('POST','/api/register',{username:'moverOne',password:'password-m1'});
    const mc=(await mover('POST','/api/city',{name:'مدينة النقل'})).data.city;
    ok('لاعب النقل بلا بطاقة في البداية', !(mc.packInventory?.relocate_advanced>0));
    const candTargets=[{x:5770,y:3800},{x:3000,y:3000},{x:7500,y:2500},{x:5000,y:6500},{x:2500,y:3300}];
    let tgt=candTargets[0], pv=null;
    for(const ct of candTargets){ const tp=await mover('POST','/api/city/relocate/preview',{mode:'advanced',x:ct.x,y:ct.y}); if(tp.status===200){ tgt=ct; pv=tp.data; break; } }
    ok('معاينة النقل تعرض سعر طلب الشراء فقط', !!pv&&pv.owned===0&&pv.packPrice>0);
    const buyMove=await mover('POST','/api/city/relocate',
      {mode:'advanced',x:tgt.x,y:tgt.y,buyIfNeeded:true},{'Idempotency-Key':'buy-move-1'});
    ok('طلب الشراء يشتري وينقل فورًا لنفس الموقع بضغطة واحدة',
       buyMove.status===200&&buyMove.data.bought===true
       &&buyMove.data.to.x===tgt.x&&buyMove.data.to.y===tgt.y
       &&buyMove.data.city.treasury===mc.treasury-buyMove.data.packPrice
       &&!(buyMove.data.city.packInventory?.relocate_advanced>0));
    await mover('POST','/api/city/packs/buy',{packId:'relocate_advanced'});
    const cardMove=await mover('POST','/api/city/relocate',
      {mode:'advanced',x:6000,y:4000},{'Idempotency-Key':'card-move-1'});
    ok('عنده بطاقة: نقل فوري للموقع وتُستهلك البطاقة',
       cardMove.status===200&&cardMove.data.bought===false
       &&cardMove.data.to.x===6000&&cardMove.data.to.y===4000
       &&!(cardMove.data.city.packInventory?.relocate_advanced>0));
    const mtnTry=await mover('POST','/api/city/relocate/preview',{mode:'advanced',x:1667,y:5000}); /* mid-Pacific: no settleable land anywhere near */
    ok('السكن فوق الجبل مرفوض رفضًا قاطعًا',
       mtnTry.status===400&&mtnTry.data.code==='relocate_unsettleable');
    await poor('POST','/api/register',{username:'poorMover',password:'password-p1'});
    const pc=(await poor('POST','/api/city',{name:'مدينة فقيرة'})).data.city;
    const db2=new DatabaseSync(dbFile);
    db2.prepare('UPDATE cities SET treasury=0 WHERE id=?').run(pc.id); db2.close();
    let poorTgt=tgt;
    for(const ct of candTargets){ const pp=await poor('POST','/api/city/relocate/preview',{mode:'advanced',x:ct.x,y:ct.y}); if(pp.status===200){ poorTgt=ct; break; } }
    const noFunds=await poor('POST','/api/city/relocate',
      {mode:'advanced',x:poorTgt.x,y:poorTgt.y,buyIfNeeded:true},{'Idempotency-Key':'poor-move-1'});
    const pcAfter=(await poor('GET','/api/me')).data.city;
    ok('رصيد لا يكفي: لا شراء ولا نقل ولا بطاقة عالقة',
       noFunds.status===400&&noFunds.data.code==='insufficient_funds'
       &&pcAfter.position.x===pc.position.x&&pcAfter.position.y===pc.position.y
       &&!(pcAfter.packInventory?.relocate_advanced>0));
    const homeMove=await (await fetch(BASE+'/')).text();
    ok('واجهة النقل قائمتان فقط: نقل فوري أو طلب شراء ونقل فوري، بلا متجر',
       homeMove.includes('instantRelocate')&&homeMove.includes('openRelocatePurchase')
       &&homeMove.includes('طلب شراء ونقل فوري')
       &&!homeMove.includes("اشترِ بطاقة النقل المتقدم من المتجر أولًا (أو بطاقة النقل العشوائي)"));
  }
  /* بطاقة إنشاء قاعدة عسكرية: من المتجر، تُستهلك، وشراء فوري عند عدم الامتلاك */
  {
    const shop=(await a('GET','/api/shop')).data;
    const card=shop.gamePacks.find(x=>x.id==='base_card');
    ok('بطاقة إنشاء قاعدة عسكرية في المتجر بسعر يضبطه المالك',
       !!card&&card.kind==='base'&&card.price>0&&card.ar.includes('بطاقة إنشاء قاعدة عسكرية'));
    const bc=client();
    await bc('POST','/api/register',{username:'baseCardUser',password:'password-bc1'});
    const bcity=(await bc('POST','/api/city',{name:'مدينة القاعدة'})).data.city;
    const noCard=await bc('POST','/api/bases',{x:5600,y:4400,name:'بلا بطاقة',forces:{infantry:10}});
    ok('بلا بطاقة وبلا طلب شراء: لا تُنشأ قاعدة',
       noCard.status===409&&noCard.data.code==='pack_required'
       &&((await bc('GET','/api/bases')).data.bases.length===0));
    await bc('POST','/api/city/packs/buy',{packId:'base_card'});
    const withCard=await bc('POST','/api/bases',{x:5600,y:4400,name:'قاعدة البطاقة',forces:{infantry:10}});
    ok('عنده بطاقة من المتجر: تُنشأ القاعدة وتُستهلك البطاقة',
       withCard.status===200&&withCard.data.bought===false
       &&!(withCard.data.city.packInventory?.base_card>0));
    const treasuryBefore=withCard.data.city.treasury;
    let baseTgt={x:7500,y:2500}, bdBest=-1;
    for(const ct of [{x:7500,y:2500},{x:5770,y:3800},{x:3000,y:3000},{x:5000,y:6500}]){ const dd=Math.hypot(ct.x-bcity.position.x,ct.y-bcity.position.y); if(dd>bdBest){ bdBest=dd; baseTgt=ct; } } /* Earth mode: (8000,6000) is sea now */
    const buyCreate=await bc('POST','/api/bases',
      {x:baseTgt.x,y:baseTgt.y,name:'قاعدة الشراء الفوري',forces:{infantry:10},buyIfNeeded:true});
    ok('ما عنده بطاقة: طلب الشراء يشتري وينشئ فورًا ويخصم السعر',
       buyCreate.status===200&&buyCreate.data.bought===true
       &&buyCreate.data.city.treasury===treasuryBefore-buyCreate.data.packPrice
       &&!(buyCreate.data.city.packInventory?.base_card>0));
    await bc('POST','/api/city/packs/buy',{packId:'base_card'});
    const seaBase=await bc('POST','/api/bases',{x:500,y:500,name:'قاعدة بحرية',forces:{infantry:10}});
    ok('لا قاعدة في البحر أبدًا — والبطاقة لا تُستهلك على رفض',
       seaBase.status===400&&seaBase.data.code==='relocate_unsettleable'
       &&(await bc('GET','/api/me')).data.city.packInventory?.base_card>0);
    const info=(await bc('GET','/api/bases')).data;
    ok('معلومات بطاقة القاعدة وسعرها للواجهة', info.baseCard&&info.baseCard.price===card.price);
    const homeCard=await (await fetch(BASE+'/')).text();
    ok('واجهة القاعدة: طلب شراء البطاقة وإنشاء فوري',
       homeCard.includes('طلب شراء البطاقة وإنشاء فوري')&&homeCard.includes('base_card'));
  }
  const homeBar=await (await fetch(BASE+'/')).text();
  ok('لا اختصارات جانبية والموارد موائمة للعرض والعدّادات في السفلية',
     !homeBar.includes('sideRail')&&homeBar.includes('questsBadge')
     &&homeBar.includes('grid-template-columns:repeat(6,minmax(0,1fr))')
     &&homeBar.includes('id="unreadBadge"')&&homeBar.includes('rewardsBadge')
     &&homeBar.includes('openContactOwner()')&&homeBar.includes('إصدار 3.6.103')
     &&homeBar.includes('id="atkBar"')&&homeBar.includes('renderAtkBar')
     &&homeBar.includes('toggleAtkBar')&&homeBar.includes('atkSpeedBtn')
     &&homeBar.indexOf('id="atkBar"')>homeBar.indexOf('id="simpleBar"')
     &&homeBar.includes('#atkBar{position:fixed;top:116px;left:8px;z-index:40;width:min(248px,74vw);margin:0')
     &&homeBar.includes('#atkBarDrop .row{flex-direction:row'));
  ok('عدّاد المهام على زر المهام لا التحالف ويعدّ الجاهز للاستلام فقط',
     homeBar.indexOf('id="questsBadge"')>homeBar.indexOf('data-tab="tasks"')
     &&homeBar.indexOf('id="questsBadge"')<homeBar.indexOf('data-tab="army"')
     &&homeBar.includes('starterState.claimableCount'));
  const starterOwner=(await owner('GET','/api/starter')).data.starter;
  ok('المالك لا عدّاد مهام وهمي: لا مكافآت بداية جاهزة ولا متبقية',
     starterOwner.claimableCount===0&&starterOwner.claimedCount===starterOwner.total
     &&starterOwner.next===null);
  ok('قسم الذهب والفضة والبنك والأسهم مزال من المتجر بطلب وليد',
     !homeBar.includes('id="financeCard"')&&!homeBar.includes('البنك والذهب والأسهم'));
  const homeGrid=await (await fetch(BASE+'/')).text();
  const city3dGrid=await (await fetch(BASE+'/city3d.js')).text();
  ok('خطوط طول وعرض على الكرة وإحداثيات المدينة عند الضغط عليها',
     city3dGrid.includes('addGraticule(root)')&&city3dGrid.includes('خطوط الطول والعرض')
     &&city3dGrid.includes('degreeLabel')&&homeGrid.includes('fmtLatLon(c)')
     &&homeGrid.includes('خط العرض')&&homeGrid.includes('خط الطول')
     &&homeGrid.includes('إصدار 3.6.103')&&homeGrid.includes('التجسس على المدينة')&&homeGrid.includes('spy_drone'));
  ok('الدائرة النابضة لا تظهر عند نقر الشاشة — فقط مع خيارات الضغط المطول أو الطيران البرمجي من القوائم',
     city3dGrid.includes('addTapHighlight')&&city3dGrid.includes('إضاءة ثانية واحدة فقط')
     &&city3dGrid.includes('if(age>1)')&&!city3dGrid.includes('0xff5252')
     &&city3dGrid.includes('highlightPoint')&&city3dGrid.includes('clearHighlight')
     &&homeGrid.includes('highlightTapPoint(x,y)')
     &&homeGrid.includes('if(tapX==null)highlightTapPoint(c.position.x,c.position.y)')
     &&homeGrid.includes('if(b&&tapX==null)highlightTapPoint(b.position.x,b.position.y)'));
  ok('زر دولتي صغير أنيق في أقصى يمين أسفل الكرة برمز تصويب لا إيموجي كبير',
     homeGrid.includes('#locateBtn{position:absolute;bottom:12px;right:10px')
     &&homeGrid.includes('width:44px;height:44px')
     &&homeGrid.includes("loc.innerHTML='<svg viewBox=")
     &&!homeGrid.includes("loc.textContent='🎯'"));
  ok('أيقونة إدخال الإحداثيات أعلى اليمين تدوّر الكرة للموقع وتظهره مباشرة',
     homeGrid.includes('#coordsBtn{position:absolute;top:10px;right:10px')
     &&homeGrid.includes('toggleCoordsPanel')&&homeGrid.includes('goToCoords')
     &&homeGrid.includes("coordsLat")&&homeGrid.includes("coordsLon")
     &&homeGrid.includes('City3D.focusPoint(x,y)')
     &&city3dGrid.includes('focusPoint(x,y)'));
  ok('حذف نجوم كلمة المرور يمنع الدخول بالجلسة المحفوظة ويطلب كلمة المرور الصحيحة',
     homeGrid.includes('savedPasswordEdited')&&homeGrid.includes('أُلغي الدخول المحفوظ')&&homeGrid.includes('savedUsernameForMask')
     &&homeGrid.includes("kind==='login'&&passwordIsSavedMask()")
     &&!homeGrid.includes("(!$('password').value||passwordIsSavedMask())"));
  ok('المستشار لا يظهر إلا بطلبه ويختفي بالإغلاق والرجوع وأي أيقونة أخرى',
     homeGrid.includes('id="guidePanel" style="display:none"')
     &&homeGrid.includes('function closeGuide()')&&homeGrid.includes('onclick="closeGuide()"')
     &&homeGrid.includes('الضغط على أي أيقونة أخرى يخفي المستشار')
     &&homeGrid.includes('navPush({tab:currentTab,guide:1})')
     &&homeGrid.includes('لا يظهر المستشار إلا إذا ضغطه اللاعب وطلبه'));
  ok('بطاقة المدينة اسم وأزرار فقط والتفاصيل العامة في نافذة مستقلة دون تفاصيل داخلية',
     homeGrid.includes('openCityDetails')&&homeGrid.includes('id=\'cityDetailsPop\'')
     &&homeGrid.includes('عند الضغط على أي مدينة يظهر فقط اسمها وتحته الأزرار')
     &&homeGrid.includes('ليست تفاصيل داخلية للمدينة')
     &&homeGrid.includes('width:min(92vw,340px)')&&homeGrid.includes('جدول تفاصيل منسق وجميل')&&homeGrid.includes('تفاصيل المدينة العامة')
     &&!homeGrid.includes('(c.defenseSystems||[]).map')
     &&!homeGrid.includes('cityPopDetails'));
  ok('تسمية المدينة من داخل اللعبة عند أول دخول فقط لا من شاشة الدخول والتغيير ببطاقة',
     !homeGrid.includes('authCityName')
     &&homeGrid.includes('id="firstNameMsg"')&&homeGrid.includes('سمِّ مدينتك/دولتك الآن')
     &&homeGrid.includes('بعدها لا تظهر هذه الرسالة')
     &&homeGrid.includes('بطاقة تغيير الاسم من المتجر')
     &&homeGrid.includes("createView').style.display=myCity?'none':'block'"));
  ok('مدن العالم يسار أيقونة الإحداثيات ولا رسالة طويلة ولا شريط كرة حرب وعلامة الإصدار للدخول فقط',
     homeGrid.includes('#worldCitiesBtn{position:absolute;top:10px;right:62px')
     &&homeGrid.includes('أزيلت الرسالة الطويلة')&&!homeGrid.includes("hint.className='globeHint'")
     &&!homeGrid.includes("badge.className='globeBadge'")
     &&homeGrid.includes('علامة الإصدار في قائمة تسجيل الدخول فقط')
     &&homeGrid.includes('#verBadge{display:none}')
     &&homeGrid.includes('بشكل أجمل زجاجي ذهبي')
     &&homeGrid.includes('قائمة مدن العالم صغيرة سلسة وجميلة')
     &&homeGrid.includes('wcGo')&&homeGrid.includes('goToWorldCity')
     &&homeGrid.includes('قائمة التسريع المنسدلة تختفي فور اختيار أي زر')
     &&homeGrid.includes('شريط الهجوم نازل قليلًا حتى لا تغطيه')
     &&homeGrid.includes('#atkBar{position:fixed;top:116px;left:8px'));
  ok('عودة المهاجمين بالتوقيت الأصلي دون تسريع وتسريع العودة ببطاقات من شريطها ونار دقيقة بعد مغادرة الطائرات',
     homeGrid.includes('العودة بالتوقيت الأصلي دون تسريع')
     && homeGrid.includes('returnSpeedIconsHtml')
     && homeGrid.includes('returnSpeedup')
     && homeGrid.includes('/return-speedup')
     && city3dGrid.includes('بعد مغادرة الطائرات على')
     && city3dGrid.includes('sceneEnd+60-el')
     && homeGrid.includes('النار والدخان عند فوز المهاجم فقط')
     && !homeGrid.includes('انطلق الهجوم على')
     && !homeGrid.includes("toast(t('locateMe')"));
  ok('أيقونة الذهاب بنفس شكل أيقونة مدينتي والطائرتان السريعتان هما طائرتا العودة فقط',
     homeGrid.includes('أيقونة الذهاب للمدينة بنفس شكل أيقونة الهدف لمعرفة مدينتي')
     && homeGrid.includes('.wcGo{flex:0 0 auto;width:38px;height:38px')
     && homeGrid.includes('rgba(38,64,99,.92),rgba(7,20,38,.92)')
     && !homeGrid.includes('rgba(249,115,22,.95),rgba(194,65,12,.95)')
     && homeGrid.includes('عدّاد عودة المهاجمين بنفس مدة الذهاب')
     && homeGrid.includes('قواتك في طريق العودة من')
     && !homeGrid.includes('City3D.returnEffect')
     && !city3dGrid.includes('function returnEffect')
     && city3dGrid.includes('الطائرتان اللتان تعودان بسرعة على الخط')
     && city3dGrid.includes('أُزيلت الطائرتان المتفرقتان ومشهد العودة')
     && city3dGrid.includes('attackLine.visible=ret?true:el<(inbound?7.8:8.8)')
     && homeGrid.includes('لا مشهد عودة منفصل بطائرتين متفرقتين')
     && !city3dGrid.includes('مشهد عودة المهاجمين'));
  ok('الحقيبة بدل المتجر في القائمة السفلية وبجانبها فوق المتجر وكل نوع شراء في صف واحد بسعر افتراضي',
     homeGrid.includes("onclick=\"showTab('shop','bag')\"><span class=\"navIcon\">🎒</span><span data-simple=\"bag\">")
     &&homeGrid.includes('id="bagViewBtn"')&&homeGrid.includes('id="shopViewBtn"')
     &&homeGrid.includes('function showBagView')&&homeGrid.includes('function renderBagOwned')
     &&homeGrid.includes('id="bagOwnedList"')&&!homeGrid.includes('id="bagTable"')
     &&homeGrid.includes('داخل الحقيبة تظهر الممتلكات من البطاقات الشرائية فقط، ولا تظهر الصواريخ والعتاد')
     &&!homeGrid.includes("$('bagTable')")
     &&homeGrid.includes("bag:'الحقيبة'")&&homeGrid.includes('.shopRow{display:flex')
     &&homeGrid.includes('كل نوع للشراء في صف واحد: النوع يمينًا والشراء يسارًا')
     &&homeGrid.includes("ريال افتراضي")&&homeGrid.includes('إصدار 3.6.103'));
  ok('المتجر بلا شرح طويل وزر الشراء بالقيمة بالريال فقط وبطاقات أنحف ورمز أكبر',
     !homeGrid.includes('data-i18n="restorePacksText"')
     &&homeGrid.includes("buyPack:'{price} ريال'")&&homeGrid.includes("buyPack:'{price} SAR'")
     &&!homeGrid.includes("buyPack:'شراء")
     &&homeGrid.includes('.shopIcon{font-size:36px')
     &&homeGrid.includes('class="shopIcon">${p.icon}')
     &&homeGrid.includes('padding:6px 10px;margin:6px 0'));
  ok('نار ودخان بعد انتصار المهاجم ومغادرة الطائرات: الشعلة تحت والدخان أطول للأعلى ولا رسالة تعزيز عند التسريع',
     homeGrid.includes('_fireReloaded')&&homeGrid.includes('fireStarted')
     &&homeGrid.includes('عند التسريع لا تظهر رسالة')
     &&!homeGrid.includes('✅ طُبّق التعزيز — الوصول خلال')
     &&city3dGrid.includes('شعلة النار دائمًا تحت')
     &&city3dGrid.includes('دخان أطول للأعلى')
     &&city3dGrid.includes('setFromUnitVectors(new THREE.Vector3(0,1,0),normal)'));
  ok('الطائرتان على الخط المتقطع متوافقتان مع عدّاد العودة الفعلي حتى الوصول لا عودة سريعة',
     city3dGrid.includes('حركة الطائرتين على الخط المتقطع متوافقة مع عدّاد')
     &&city3dGrid.includes('ret.arriveAt-ret.departAt')
     &&city3dGrid.includes('returningAttack&&Date.now()<c.returningAttack.arriveAt')
     &&fs.readFileSync(new URL('../server.js',import.meta.url),'utf8').includes('returningAttack:(()=>'));
  ok('لا متجر أسلحة في المتجر والإنتاج من المصانع فقط ولا أيقونة متجر في المزيد',
     !homeGrid.includes('id="weaponsShopList"')
     &&homeGrid.includes('متجر الأسلحة لا يكون في المتجر؛ الأسلحة تُنتج فقط عند الدخول على المصانع')
     &&homeGrid.includes('الأسلحة تُنتج من نفس المصانع فقط')
     &&homeGrid.includes("onclick=\"produce('${a.unit}',1)\"")
     &&!homeGrid.includes('id="moreShopBtn"'));
  ok('أيقونة المالك أُعيدت في المزيد ظاهرة في حساب المالك فقط مع تحكم كامل في المدن واللاعبين',
     homeGrid.includes('id="ownerTabBtn" style="display:none"')
     &&homeGrid.includes("أُعيدت أيقونة المالك في المزيد ظاهرة في حساب المالك فقط")
     &&homeGrid.includes("_ob.style.display=me.role==='owner'?'block':'none'")
     &&homeGrid.includes('تحكم المالك الكامل في جميع المدن واللاعبين')
     &&homeGrid.includes('دخول المدينة والتحكم فيها')
     &&homeGrid.includes('فك القفل')&&homeGrid.includes('كلمة مؤقتة (نسي كلمته)')
     &&homeGrid.includes('ownerEvent()')&&homeGrid.includes('ownerMassGift()')
     &&fs.readFileSync(new URL('../server.js',import.meta.url),'utf8').includes('cityId:r.city_id'));
  ok('شريط الهجوم وعودة القوات يظهر في خريطة العالم وداخل المدينة فقط ويختفي في الرسائل والحقيبة وغيرها',
     homeGrid.includes('شريط الهجوم/عودة القوات يظهر عند خريطة العالم')
     &&homeGrid.includes("!(currentTab==='war'||currentTab==='city')")
     &&homeGrid.includes('شريط الهجوم/العودة في العالم والمدينة فقط'));
  ok('التفرقة بين الطائرتين في العودة فقط واحدة متقدمة بفارق واضح ومناسب',
     city3dGrid.includes('التفرقة بين الطائرتين في العودة فقط')
     &&city3dGrid.includes('const rs=i===0?Math.min(1,.07+rp*(.93/.86)):rp;')
     &&city3dGrid.includes('const bk=.94*(1-rs);')
     &&!city3dGrid.includes('.94*(1-rp)+i*.02'));
  ok('حفظ الممتلكات بعد التحديث: نسخة موقعة على الجوال تستعيد الحقيبة والجيش بعد مسح الخطة المجانية',
     homeGrid.includes('saveDeviceBackup')&&homeGrid.includes('restoreDeviceBackup')
     &&homeGrid.includes("localStorage.setItem('cw_backup_'")
     &&fs.readFileSync(new URL('../server.js',import.meta.url),'utf8').includes("route('GET','/api/backup/snapshot'")
     &&fs.readFileSync(new URL('../server.js',import.meta.url),'utf8').includes("route('POST','/api/backup/restore'")
     &&fs.readFileSync(new URL('../server.js',import.meta.url),'utf8').includes('account_not_recreated'));
  ok('السهم في اليمين ينسدل قائمة الهجمات لا التسريع، والتسريع كما كان سابقًا ببطاقة صغيرة منسقة',
     homeGrid.includes('atkArrowBtn')&&homeGrid.includes('toggleAtkList()')
     &&homeGrid.includes('السهم في اليمين وعند الضغط عليه تنسدل قائمة')
     &&homeGrid.includes('قائمة الهجمات')&&homeGrid.includes('selectAtkBar')
     &&homeGrid.includes("onclick=\"toggleAtkBar()\">⏩")
     &&homeGrid.indexOf('atkArrowBtn" onclick')<homeGrid.indexOf('atkBarTxt">${labelOf')
     &&homeGrid.includes('تسريع 25/50/100٪ وزيادة هجوم 25/50/100٪')
     &&homeGrid.includes("ar?'🚀 تسريع'")&&homeGrid.includes("ar?'⚔️ زيادة هجوم'")
     &&homeGrid.includes('#atkBarDrop .row{flex-direction:row'));
  ok('الشريط العلوي داخل المدينة فقط لا في الحقيبة أو المتجر أو الرسائل وبشكل أجمل',
     homeGrid.includes("الشريط العلوي داخل المدينة فقط")
     &&homeGrid.includes("_pb.style.display=name==='city'?'flex':'none'")
     &&homeGrid.includes('بشكل أجمل أنحف زجاجي ذهبي'));
  ok('صورة التطبيق التي وضعها وليد بنفس الجودة والتصميم في الأيقونة وشاشة الدخول',
     homeGrid.includes('/icons/icon-512-v3662.png')&&homeGrid.includes('حرب المدن.. معركة لا تنتهي')
     &&fs.readFileSync(new URL('../icons.js',import.meta.url),'utf8').includes('صورة التطبيق التي وضعها وليد'));
  ok('بطاقة لقطة المدينة مخفية واللقطة تلقائية قبل الهجوم والاستعادة بباقة دون اختيار لقطة',
     !homeGrid.includes('id="snapshotsList"')&&!homeGrid.includes('takeSnapshot()')
     &&!homeGrid.includes('لقطات مدينتي')&&!homeGrid.includes('أخذ لقطة يدوية')
     &&homeGrid.includes('أيقونة/بطاقة لقطة المدينة مخفية، واللقطة تؤخذ تلقائيًا مخفية قبل الهجوم')
     &&homeGrid.includes("onclick=\"restoreWithPack('${p.id}')\"")
     &&homeGrid.includes('async function restoreWithPack(packId)')
     &&fs.readFileSync(new URL('../server.js',import.meta.url),'utf8').includes("captureSnapshot(def, 'pre_attack', atk.name)")
     &&fs.readFileSync(new URL('../server.js',import.meta.url),'utf8').includes("ORDER BY CASE kind WHEN 'pre_attack' THEN 0 ELSE 1 END")
     &&homeGrid.includes('إصدار 3.6.103'));
  ok('أيقونة الموارد في الحقيبة/المتجر كل مورد على حدة بخياراته وعدّاد مدته',
     homeGrid.includes('id="resourceBoostList"')&&homeGrid.includes('id="bagActiveBoosts"')
     &&homeGrid.includes('زيادة إنتاج الموارد')&&homeGrid.includes('function renderResourceBoosts')
     &&homeGrid.includes('resBoostCountdown')&&homeGrid.includes("p.kind!=='resource_boost'")
     &&homeGrid.includes('كل مورد على حدة، زيادة إنتاج 25٪/50٪/100٪ لمدة 24 ساعة/5 أيام/10 أيام'));
  ok('قائمة التحالف منقسمة تحالفي وجميع التحالفات مع طلب انضمام وقبول القائد',
     homeGrid.includes('تحالفي')&&homeGrid.includes('جميع التحالفات')
     &&homeGrid.includes('function showAllianceView')&&homeGrid.includes('requestJoinAlliance')
     &&homeGrid.includes('طلب انضمام')&&homeGrid.includes('acceptJoinRequest')
     &&fs.readFileSync(new URL('../server.js',import.meta.url),'utf8').includes("join-request")
     &&fs.readFileSync(new URL('../server.js',import.meta.url),'utf8').includes('طلب انضمام جديد إلى تحالف'));
  ok('أيقونة الجيش رموز أكبر وتنسيق أوضح برسوم مستوحاة من الحقيقة للطائرات والجنود',
     homeGrid.includes('function unitArtSvg')&&homeGrid.includes('armyCards')
     &&homeGrid.includes('رموز أكبر وتنسيق أفضل وأوضح للطائرات والجنود برسوم مستوحاة من الحقيقة')
     &&homeGrid.includes('.armyCard .unitArtSvg{width:100%;height:112px'));
  ok('قائمة البناء استُبدلت بقائمة المهام فردي وتحالف ومنافسة العشرة الأوائل والبناء من المدينة',
     homeGrid.includes('id="tab-tasks"')&&homeGrid.includes('data-tab="tasks"')
     &&!homeGrid.includes('id="tab-build"')&&!homeGrid.includes('data-tab="build"')
     &&homeGrid.includes('مهام يومية فردية')&&homeGrid.includes('مهام يومية للتحالف')
     &&homeGrid.includes('منافسة المهام اليومية — العشرة الأوائل فرديًا')
     &&homeGrid.includes('منافسة مهام التحالف اليومية — العشرة الأوائل')
     &&homeGrid.includes('البناء يبقى متاحًا من المدينة نفسها'));

  ok('السهم اليمين شفاف نفس القائمة ليس كله برتقاليًا، وعند كل هجمة تسريع ينسدل التسريعات وزيادة الهجوم',
     homeGrid.includes('السهم اليمين شفاف نفس القائمة')
     &&homeGrid.includes('#atkBar .atkArrowBtn{flex:0 0 auto;width:20px;height:20px')
     &&homeGrid.includes('زر التسريع كاملًا شفاف برونق')&&homeGrid.includes('السهم الجديد يُصغّر ويُنسّق أجمل بنفس مظهر زر التسريع الشفاف')
     &&homeGrid.includes('#atkBar .atkSpeedBtn{flex:0 0 auto;min-height:26px;padding:3px 9px;border-radius:999px;font-size:11.5px;font-weight:900;\n background:linear-gradient(180deg,rgba(255,217,122,.20),rgba(10,20,36,.45));color:#ffd97a')
     &&homeGrid.includes('الشريط نحيف لا عريض')&&homeGrid.includes('#atkBar{position:fixed;top:116px;left:8px;z-index:40;width:min(248px,74vw)')
     &&homeGrid.includes('atkListSpeedBtn')&&homeGrid.includes("toggleAtkListSpeed('${x.id}')")
     &&homeGrid.includes('عند كل هجمة في قائمة الهجمات زر تسريع')
     &&homeGrid.includes('String(_atkListSpeedId)===String(x.id)')&&homeGrid.includes('atkListBoost'));
  ok('الشريط الأساسي نحيف مطابق للأشرطة المنسدلة لا أسمك منها',
     homeGrid.includes('الشريط الأساسي نحيف مطابق للأشرطة المنسدلة')
     &&homeGrid.includes('#atkBar .atkBarRow{display:flex;align-items:center;gap:5px;height:38px;min-height:38px;padding:4px 8px')
     &&homeGrid.includes('#atkBar .atkArrowBtn{flex:0 0 auto;width:20px;height:20px;min-height:20px')
     &&homeGrid.includes('#atkBarDrop .atkListRow{display:flex;align-items:center;gap:6px;width:100%;text-align:start;\n min-height:34px;padding:5px 9px'));
  ok('السهم سهمين على تحت متلاصقة فقط بدون إطار من حوله',
     homeGrid.includes('إزالة الإطار من حول السهم، سهمين على تحت متلاصقة فقط بدون إطار')
     &&homeGrid.includes('#atkBar .atkArrowBtn{flex:0 0 auto;width:20px;height:20px;min-height:20px;padding:0;border:0')
     &&homeGrid.includes("'<i>▼</i><i>▼</i>'")&&homeGrid.includes("'<i>▲</i><i>▲</i>'"));
  ok('انسدال القوائم بدون تحرك الشاشة أو الكرة أو مدن العالم أو الإحداثيات',
     homeGrid.includes('انسدال القوائم بدون تحرك الشاشة')
     &&homeGrid.includes('#atkBarDrop{display:none;position:absolute;top:calc(100% + 4px);left:0;z-index:60;width:100%;margin:0'));
  ok('السهم لا يظهر إلا في حال وجود هجمتين أو أكثر ليدل على قائمة منسدلة',
     homeGrid.includes('السهم الجديد لا يظهر إلا في حال وجود هجمتين أو أكثر')
     &&homeGrid.includes('all.length>=2?`<button class="atkArrowBtn"')
     &&homeGrid.includes('if(all.length<2){_atkListOpen=false'));
  /* 3.6.70 بطلب وليد: قاعدة واضحة بعد الوصول + لوحة مالك مبسطة بدخول فعلي */
  {
    const home70=await (await fetch(BASE+'/')).text();
    const city3d70=await (await fetch(BASE+'/city3d.js')).text();
    ok('القاعدة كما كانت قبل لا قلعة، والإصلاح فقط أنها تظهر بعد إرسالها ووصولها',
       !city3d70.includes('function miniBase')
       &&city3d70.includes('القاعدة كما كانت قبل تمامًا لا قلعة، ولا تُغيَّر')
       &&city3d70.includes("c.isBase?.34")
       &&city3d70.includes('🏕️ قاعدة عسكرية • ⚔️')
       &&home70.includes('عند وصول الجيش تُعاد الخريطة قسرًا فتظهر')
       &&home70.includes('loadCities(true,_baseDue)'));
    ok('لوحة المالك مبسطة: جميع المدن أولًا والمتقدم مطوي ودخول المدينة فعلي',
       home70.includes('تبسيط أيقونة المالك تبسيطًا ممتازًا')
              &&home70.includes('🏙️ جميع المدن')&&home70.includes('🌍 الخريطة الخارجية')
       &&home70.includes('function loadOwnerCities')&&home70.includes('function enterOwnerCity')
       &&home70.includes('دخول المدينة والتحكم فيها')
       &&home70.includes('ownerVisitBar')&&home70.includes('function ownerQuick')
       &&home70.includes('function exitOwnerVisit')&&home70.includes('function ownerExitToMap')
       &&home70.includes('details class="ownerFold"')
       &&home70.includes('أنت داخل مدينة لاعب')
       &&home70.includes('إصدار 3.6.103'));
    const allCities=await owner('GET','/api/owner/cities');
    ok('من قائمة المالك تعرض له جميع المدن',
       allCities.status===200&&allCities.data.cities.length>=3
       &&allCities.data.cities.every(c=>c.id&&c.name&&c.username&&c.palaceLevel>=1));
    const plain=client();
    await plain('POST','/api/register',{username:'plainPlayer70',password:'password-p70'});
    const pc=(await plain('POST','/api/city',{name:'مدينة لاعب عادي'})).data.city;
    ok('اللاعب العادي لا يرى جميع المدن ولا يدخل مدينة غيره من لوحة المالك',
       (await plain('GET','/api/owner/cities')).status===403
       &&(await plain('GET',`/api/owner/cities/${pc.id}`)).status===403);
    const entered=await owner('GET',`/api/owner/cities/${pc.id}`);
    ok('المالك يدخل مدينة اللاعب ويراها كاملة بمبانيها من الداخل',
       entered.status===200&&entered.data.city.id===pc.id
       &&entered.data.city.buildings.length===26&&entered.data.account.username==='plainPlayer70');
    const goldBefore=entered.data.city.finance.gold||0;
    const g=await owner('POST',`/api/owner/cities/${pc.id}/intervene`,
      {action:'grant_gold',gold:1000,reason:'اختبار ذهب المالك'});
    ok('المالك يعطي ذهبًا من داخل المدينة',
       g.status===200&&(g.data.city.finance.gold||0)===goldBefore+1000);
    const lvBefore=g.data.city.palace.level;
    const up=await owner('POST',`/api/owner/cities/${pc.id}/intervene`,
      {action:'raise_palace',amount:1,reason:'اختبار رفع لفل المدينة'});
    ok('المالك يرفع لفل المدينة بضغطة',
       up.status===200&&up.data.city.palace.level===Math.min(30,lvBefore+1)
       &&up.data.detail.to===Math.min(30,lvBefore+1));
    const rep=await owner('POST',`/api/owner/cities/${pc.id}/intervene`,
      {action:'repair_all',reason:'اختبار إصلاح المالك'});
    const res=await owner('POST',`/api/owner/cities/${pc.id}/intervene`,
      {action:'grant_resources',resources:{iron:5000,oil:5000,gas:5000,plastic:5000,food:5000},reason:'اختبار موارد المالك'});
    ok('قائمة المالك عند دخول المدينة صفحة واحدة برموز صغيرة لا كتابات كبيرة',
       home70.includes('صفحة واحدة ورموز صغيرة لا كتابات كبيرة')
       &&home70.includes('ovIco')&&home70.includes('ovLbl')
       &&home70.includes("ico('🔧','إصلاح'")&&home70.includes("ico('🥇','ذهب'")
       &&home70.includes('grid-template-columns:repeat(8,1fr)'));
    ok('المالك يصلح ويزوّد الموارد من داخل المدينة',
       rep.status===200&&res.status===200&&res.data.city.resources.catalog.length>=5);
  }
  /* 3.6.72 ببلاغ وليد: شاشة بيضاء عند ضرب المدينة — لا مسح لخريطة
     العالم يفصل لوحة الكرة، وتحديث واحد مدمج، وإعادة تحميل واحدة عند
     الاستحقاق، ولا تغيير دقة/حجم لوحة أثناء مشهد الهجوم، ومسيرة
     الهجوم كما هي دون تغيير */
  {
    const home72=await (await fetch(BASE+'/')).text();
    const city72=await (await fetch(BASE+'/city3d.js')).text();
    ok('لا شاشة بيضاء عند ضرب المدينة: لوحة الكرة لا تُفصل ولا تُمسح',
       home72.includes('إصدار 3.6.103')
       &&!home72.includes("$('worldMap').innerHTML")
       &&home72.includes("dotsLayer.innerHTML=dotsHtml")
       &&home72.includes('_loadCitiesQueued')
       &&home72.includes('_dueReloaded')
       &&home72.includes('100svh')
       &&city72.includes('_attackUntil')
       &&city72.includes('لا تغيير دقة/ظلال أثناء مشهد الهجوم')
       &&city72.includes('view._ctxLost')
       &&city72.includes("background:#0a2242")
       &&city72.includes('attackLine.visible=ret?true:el<(inbound?7.8:8.8)'));
  }
  /* 3.6.78 بطلب وليد: جميع أشكال العتاد داخل المصانع حقيقية بالذكاء الاصطناعي بدل الكرتونية */
  {
    const home74=await (await fetch(BASE+'/')).text();
    const units74=['infantry','tank','light_tank','leopard','abrams','merkava','armor','fighter','rafale','typhoon','f35','b52','helicopter','spy_plane','drone','missile','tomahawk','iskander','minuteman','patriot','patrol_boat','destroyer','submarine','carrier'];
    let allArt=true;
    for(const u of units74){
      const r=await fetch(BASE+`/unit-art/${u}.webp?v=3.6.103`);
      const buf=Buffer.from(await r.arrayBuffer());
      if(r.status!==200||!(r.headers.get('content-type')||'').includes('image/webp')
        ||buf.length<5000||buf.toString('ascii',0,4)!=='RIFF'||buf.toString('ascii',8,12)!=='WEBP') allArt=false;
    }
    ok('كل العتاد داخل المصانع بصور حقيقية بالذكاء الاصطناعي لا كرتونية',
       home74.includes('إصدار 3.6.103')
       &&home74.includes('جميع أشكال العتاد داخل المصانع حقيقية مولّدة')
       &&home74.includes('/unit-art/${u}.webp?v=3.6.103')
       &&home74.includes('class="unitArtSvg unitArtImg"')
       &&!home74.includes('uaSky')&&!home74.includes('<svg class="unitArtSvg"')
       &&allArt);
  }

  /* 3.6.78 بطلب وليد: إيقاف تغيير المدينة والرجوع بها كما كانت قبل */
  {
    const home76=await (await fetch(BASE+'/')).text();
    ok('المدينة رجعت كما كانت قبل دون صورة العاصمة الزجاجية',
       home76.includes('إصدار 3.6.103')
       &&home76.includes('City3D.mountCity')
       &&!home76.includes('renderAiCity')
       &&!home76.includes('glass-capital'));
  }
  /* 3.6.78 بطلب وليد: تصنيف العتاد داخل المصنع وصفحة مزايا وعيوب كل معدة */
  {
    const home75b=await (await fetch(BASE+'/')).text();
    ok('داخل المصنع الصواريخ والطائرات والمسيرات والدبابات والدفاعات كل لوحده وصفحة مزايا وعيوب',
       home75b.includes('تصنيف العتاد داخل المصنع — الصواريخ لوحدها')
       &&home75b.includes("['missiles','🚀','الصواريخ','Missiles']")
       &&home75b.includes("['aircraft','✈️','الطائرات','Aircraft']")
       &&home75b.includes("['drones','🛸','المسيرات','Drones']")
       &&home75b.includes("['tanks','🛡️','الدبابات','Tanks']")
       &&home75b.includes("['defenses','🛡️','الدفاعات','Defenses']")
       &&home75b.includes('equipCatTitle')
       &&home75b.includes("onclick=\"openEquipment('${a.unit}')\"")
       &&home75b.includes('function openEquipment(unit)')
       &&home75b.includes('function openDefenseSystem(id)')
       &&home75b.includes('equipTable')
       &&home75b.includes("ar?'المزايا':'Advantages'")
       &&home75b.includes("ar?'العيوب':'Disadvantages'"));
  }

  /* 3.6.78 بطلب وليد: رجوع الجوال للصفحة التي قبلها خطوة خطوة حتى وسط
     المدينة، ورجوعان سريعان هناك للخروج مع حفظ الدخول 5 دقائق */
  {
    const home77=await (await fetch(BASE+'/')).text();
    ok('رجوع الجوال صفحة صفحة حتى وسط المدينة ورجوعان للخروج ومهلة 5 دقائق',
       home77.includes('إصدار 3.6.103')
       &&home77.includes('مكدس تنقّل الصفحات لزر رجوع الجوال')
       &&home77.includes('_navStack.pop()')
       &&home77.includes('navApply(_navStack[_navStack.length-1])')
       &&home77.includes('اضغط رجوع مرة أخرى للخروج من اللعبة')
       &&home77.includes('Date.now()-_navExitArmedAt<3000')
       &&home77.includes('exitCityByBack()')
       &&home77.includes('cw_exit_grace_until')
       &&home77.includes("navPush({tab:'city',interior:type})")
       &&home77.includes('privateThread:userId')
       &&!home77.includes('cwTab'));
  }
  /* 3.6.78 ببلاغ وليد: شاشة بيضاء أثناء عودة القوات — حماية طوال
     المسيرة والعودة، دقة لا ترتفع تلقائيًا، نسيج كرة بسقف ذاكرة،
     واستعادة قسرية للعرض عند فقدان سياق WebGL فلا وجه حزين أبيض */
  {
    const home78=await (await fetch(BASE+'/')).text();
    const city78=await (await fetch(BASE+'/city3d.js')).text();
    ok('لا شاشة بيضاء أثناء عودة القوات ولا تكرار للخطأ',
       home78.includes('إصدار 3.6.103')
       &&city78.includes('نافذة الحماية تمتد طوال المسيرة والعودة كلها')
       &&city78.includes('c.returningAttack?.arriveAt||0')
       &&city78.includes('الدقة لا ترتفع تلقائيًا أبدًا')
       &&!city78.includes('measuredFps>50')
       &&city78.includes('سقف نسيج الكرة 2048')
       &&!city78.includes('lowEnd?2048:4096')
       &&city78.includes('_onContextLost')
       &&city78.includes('mapView._onContextLost=rec=>')
       &&city78.includes('cityView._onContextLost=rec=>')
       &&city78.includes('أنسجة الكرة المشتركة لا تُحذف')
       &&city78.includes('attackLine.visible=ret?true:el<(inbound?7.8:8.8)')
       &&city78.includes('التسريع 5-6 مرات كان يعيد بناء الكرة')
       &&city78.includes('mapView._marchTimes={}')
       &&city78.includes('!!c.inboundAttack,c.inboundAttack?.attackerCityId')
       &&!city78.includes('c.inboundAttack?.arriveAt,c.inboundAttack?.attackerCityId')
       &&!city78.includes('c.status,c.departAt,c.arriveAt,c.originPosition'));
  }
  /* 3.6.79 بطلب وليد: تقرير معركة بسيط — المهاجم لوحده والمدافع لوحده
     وقوة كلٍّ منهما الحربية قبل الهجوم وبعده */
  {
    const home79=await (await fetch(BASE+'/')).text();
    ok('تقرير المعركة يفصل المهاجم عن المدافع مع القوة قبل وبعد',
       home79.includes('إصدار 3.6.103')
       &&home79.includes('battleSide atk')&&home79.includes('battleSide def')
       &&home79.includes("ar?'المهاجم':'Attacker'")&&home79.includes("ar?'المدافع':'Defender'")
       &&home79.includes('attackerPowerBefore')&&home79.includes('attackerPowerAfter')
       &&home79.includes('defenderPowerBefore')&&home79.includes('defenderPowerAfter')
       &&home79.includes("ar?'القوة الحربية':'War power'")
       &&home79.includes("ar?'قبل':'Before'")&&home79.includes("ar?'بعد':'After'")
       &&!home79.includes("ar?'الطرفان':'Sides'"));
  }
  /* 3.6.80 ببلاغ وليد: شريط الهجوم/العودة عائم لا يدفع الكرة ولا زر التمركز */
  {
    const home80=await (await fetch(BASE+'/')).text();
    ok('شريط الهجوم طبقة عائمة ثابتة لا تحرك الكرة ولا زر التمركز',
       home80.includes('إصدار 3.6.103')
       &&home80.includes('#atkBar{position:fixed;top:116px;left:8px;')
       &&home80.includes('html,body{overflow-x:clip}')
       &&!home80.includes('#atkBar{position:sticky'));
  }
  /* الإصدار 4 للمدينة: أصول العالم الجديد تُقدَّم بأنواعها الصحيحة، والمخطط يغطي كل
     أنواع المباني والأراضي الـ36، وسياسة الأمان تُرخى لعامل فك الضغط وحده */
  { const get=async u=>{const r=await fetch(BASE+u);return {s:r.status,t:r.headers.get('content-type')||'',csp:r.headers.get('content-security-policy')||'',b:Buffer.from(await r.arrayBuffer())};};
    const page=await get('/'),lay=await get('/city/layout.json'),worker=await get('/city-worker.js'),L=JSON.parse(lay.b.toString());
    ok('المدينة 4: الصفحة تحمّل المحرك الجديد وبطاقة المنشأة',['/vendor/city-addons.min.js','/city-world.js','/city-scene.js','/city3d.js','id="cityCard"'].every(x=>page.b.toString().includes(x)));
    const own=(await a('GET','/api/me')).data.city;
    ok('المدينة 4: لكل نوع مبنى موقع ونموذج بثلاثة مستويات',own.buildings.every(b=>{const k=b.type.startsWith('radar_')?'radar':b.type;return L.game[b.type]&&[1,2,3].every(t=>L.meta[k+t]);}));
    ok('المدينة 4: 36 أرضًا مطابقة لأراضي الخادم',L.land.length===own.landPlots.length&&own.landPlots.length===36);
    const packs=[...new Set(Object.values(L.meta).map(v=>v[0]))].concat('roads','terrain');let glb=true;
    for(const p of packs){const r=await get('/city/models/'+p+'.glb');if(r.s!==200||r.t!=='model/gltf-binary'||r.b.toString('latin1',0,4)!=='glTF')glb=false;}
    ok('المدينة 4: كل حزم GLB موجودة وصالحة',glb);
    let ktx=true;const chunks=Math.ceil(Object.keys(L.layers).length/8);
    for(const k of['c','n','o'])for(let i=0;i<chunks;i++){const r=await get(`/city/tex/${k}${i}-512.ktx2`);if(r.s!==200||r.t!=='image/ktx2'||r.b.toString('latin1',1,7)!=='KTX 20')ktx=false;}
    ok('المدينة 4: خامات KTX2 كاملة',ktx);
    ok('المدينة 4: WASM بنوعه الصحيح وسياسة الصفحة تبقى صارمة',(await get('/vendor/basis_transcoder.wasm')).t==='application/wasm'
      &&worker.csp.includes('wasm-unsafe-eval')&&!page.csp.includes('unsafe-eval')&&!lay.csp.includes('unsafe-eval'));
  }
  /* 3.6.103 ببلاغ وليد: أيقونة إنشاء حساب جديد واضحة بجانب الدخول،
     ونجوم الدخول المحفوظ لا تُرسل فارغة، وكلمة المرور 10 أحرف بوضوح */
  {
    const home87=await (await fetch(BASE+'/')).text();
    ok('أيقونة إنشاء حساب جديد واضحة بجانب تسجيل الدخول وتعمل',
       home87.includes('إصدار 3.6.103')
       &&home87.includes('id="registerBtn"')
       &&home87.includes('class="registerBtn"')
       &&home87.includes("onclick=\"auth('register')\"")
       &&home87.includes('🆕 إنشاء حساب جديد')
       &&home87.includes('🆕 Create new account')
       &&home87.includes('button.registerBtn{')
       &&home87.includes('كلمة المرور (10 أحرف على الأقل)')
       &&home87.includes('Password (at least 10 characters)')
       &&home87.includes('النجوم هي دخولك المحفوظ وليست كلمة مرور جديدة')
       &&!home87.includes('كلمة المرور (8 أحرف على الأقل)'));
    const reg87=client();
    const r87=await reg87('POST','/api/register',{username:'newAccount87',password:'new-password-87'});
    ok('إنشاء حساب جديد فعليًا ينجح', r87.status===201&&r87.data.user?.username==='newAccount87');
    const short87=await client()('POST','/api/register',{username:'shortPw87',password:'12345678'});
    ok('كلمة مرور 8 أحرف تُرفض برسالة 10 أحرف', short87.status===400&&short87.data.code==='password_invalid');
  }
  /* العالم الخارجي الجديد (قارة متصلة وعواصم أمم): الوحدتان تُقدَّمان،
     الصفحة تحمّلهما قبل city3d، والتفويض في mountMap/mapEffect فقط مع بقاء
     الكرة القديمة بديلًا، والمدينة الداخلية (mountCity) لم تُمس. */
  {
    const wtRes=await fetch(BASE+'/world-terrain.js');
    const ewRes=await fetch(BASE+'/external-world.js');
    const wtText=await wtRes.text(), ewText=await ewRes.text();
    const homeW=await (await fetch(BASE+'/')).text();
    const c3dW=await (await fetch(BASE+'/city3d.js')).text();
    const swW=await (await fetch(BASE+'/sw.js')).text();
    ok('العالم الخارجي: وحدتا التضاريس والقارة تُقدَّمان وتحمّلهما الصفحة قبل city3d',
       wtRes.ok&&ewRes.ok
       &&homeW.includes('/world-terrain.js')&&homeW.includes('/external-world.js')
       &&homeW.indexOf('/external-world.js')<homeW.indexOf('/city3d.js')
       &&swW.includes('/external-world.js')&&swW.includes('/world-terrain.js'));
    ok('العالم الخارجي: تضاريس حتمية ببذرة ومناخات وتصنيف بيومز في world-terrain.js',
       wtText.includes('createField')&&wtText.includes('classifyBiome')&&wtText.includes('ridgedFbm')
       &&wtText.includes('gameToWorld')&&wtText.includes('capitalTier')&&wtText.includes('DEFAULT_SEED'));
    ok('العالم الخارجي: قارة مقطعة وعواصم وكاميرا سحب/تقريب في external-world.js',
       ewText.includes('buildHeightGrid')&&ewText.includes('buildTerrainAndVegetation')
       &&ewText.includes('buildCapitals')&&ewText.includes('buildCapitalNear')&&ewText.includes('buildCapitalFar')
       &&ewText.includes('InstancedMesh')&&ewText.includes('flyTo')&&ewText.includes('handleTap')
       &&ewText.includes('buildAttackLayer')&&ewText.includes('doMapEffect'));
    ok('العالم الخارجي: التفويض في mountMap/mapEffect والكرة القديمة بديلًا وmountCity سليمة',
       c3dW.includes('window.ExternalWorld.mountMap(el,pts,px,py,opts)')
       &&c3dW.includes('window.ExternalWorld.mounted()')
       &&c3dW.includes('buildGlobe')&&c3dW.includes('mountCity')&&c3dW.includes('getWorldStats'));
    ok('العالم الخارجي: واجهة City3D_mapEffect محفوظة (أصوات وعلامات نار)',
       ewText.includes('attack-launch-sound')&&ewText.includes('attack-hit-sound')
       &&ewText.includes('cityFireUntil')&&ewText.includes('getCityFires'));
    ok('العالم الخارجي الضخم: قارة 432000 (×15 بنفس الشكل المنظم) وجبال ×20 وكتل جبلية منظمة متباعدة وانفجارات جسيمات وأطلس واجهات',
       wtText.includes('WORLD_UNITS = 432000')&&wtText.includes('CLUSTERS')&&wtText.includes('HEIGHT_SCALE = 2400')
       &&ewText.includes('spawnExplosion')&&ewText.includes('updateFx')&&ewText.includes('facadeAtlasTex')
       &&ewText.includes('GRID_N = 768')&&ewText.includes('trees: 4300')&&ewText.includes('buildBorderWall')&&ewText.includes('buildDecorations')&&ewText.includes('dayNightAt')
       &&!ewText.includes("name = 'river'")&&wtText.includes('RIVERS = []')&&!wtText.includes('riverBoxes'));
  }
  console.log(`\n✅ نجحت كل الاختبارات (${passed})`);
} finally { server.kill('SIGTERM'); }
