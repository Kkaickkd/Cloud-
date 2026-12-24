// End-to-end test of the city inside the real game (server + SQLite + UI + WebGL).
process.env.PLAYER='tester';process.env.BTS='60';process.argv=[process.argv[0],process.argv[1],process.argv[2]||'/home/user/run-dev','e2e',process.argv[3]||'412',process.argv[4]||'892',process.argv[5]||'1','low'];
const g=await import('./game.mjs');const {p,b,sleep,end,st,shot,tap,cdp,api}=g;const {DatabaseSync}=await import('node:sqlite');
let pass=0,fail=0;const ok=(n,c,x)=>{c?pass++:fail++;console.log((c?'PASS ':'FAIL ')+n+(x!==undefined?'  '+JSON.stringify(x):''));};
const db=new DatabaseSync('/tmp/t_e2e.db');db.exec('PRAGMA busy_timeout=4000');const cid=db.prepare("SELECT c.id FROM cities c JOIN users u ON u.id=c.user_id WHERE u.username='tester'").get().id;
const types=(await p.evaluate(()=>myCity.buildings.map(b=>b.type)));const put=db.prepare('INSERT INTO buildings(city_id,type,level,hp) VALUES(?,?,?,?) ON CONFLICT(city_id,type) DO UPDATE SET level=excluded.level,hp=excluded.hp');const mx=t=>db.prepare('SELECT hp,level FROM buildings WHERE city_id=? AND type=?').get(cid,t);
const E=f=>p.evaluate(f),W='City3D.getCityStats()',wait=(f,ms=60000)=>p.waitForFunction(f,{timeout:ms,polling:200}).then(()=>true,()=>false);
const refresh=async()=>{await E('refreshMe()');await sleep(600);};
ok('init: engine v4 loaded in the game',(await E(W)).loaded===true);
const s0=await E(W);ok('every building type of the player is selectable in the city',await E(()=>{const h=new Set(City3D.getCityStats().hits);return myCity.buildings.every(x=>h.has(x.type))}));
ok('36 land parcels present',(await E(()=>City3D.getCityStats().hits.filter(t=>t.startsWith('land:')).length))===36);
// ---- mid-game city written straight into the database
for(const t of types)put.run(cid,t,t==='palace'?20:12,100000);db.prepare('UPDATE cities SET treasury=90000000 WHERE id=?').run(cid);
put.run(cid,'market',0,0);put.run(cid,'food_factory',9,100000);put.run(cid,'power',25,100000);
const refresh2=async()=>{await E('refreshMe()');await sleep(900);};await refresh2();
await E(()=>{window.__lab=()=>{};});ok('levels written to SQLite reach the client state',await E(()=>myCity.buildings.find(b=>b.type==='market').level===0&&myCity.buildings.find(b=>b.type==='power').level===25));
ok('each level selects its model tier (12→2, 25→3, unbuilt→parcel)',await wait("(()=>{const m=City3D.getCityModels();return m.oil==='oil2'&&m.power==='power3'&&m.market==='emptyplot'&&m.palace==='palace3'})()",8000),await E("(()=>{const m=City3D.getCityModels();return [m.oil,m.power,m.market,m.palace]})()"));
await wait('City3D.getCityStats().loaded',60000);await sleep(2500);
// ---- selection by touch
const c=await E(()=>{const r=document.querySelector('#panorama canvas').getBoundingClientRect();return{x:r.left,y:r.top,w:r.width,h:r.height}});
await E("City3D.focusBuilding('market')");await sleep(3500);ok('focus moves the camera to the building',await E(()=>{const s=City3D.getCityControlState();return Math.abs(s.tx+170)<12&&Math.abs(s.tz-27)<90}),await E('City3D.getCityControlState()'));
await tap(c.x+c.w/2,c.y+c.h*.42);await sleep(1500);ok('tap selects the building',(await E(W)).selected==='market',(await E(W)).selected);
ok('info card shows and offers building',await E(()=>{const c=document.getElementById('cityCard');return c.classList.contains('on')&&/ابن|بناء/.test(c.textContent)}),await E("document.getElementById('cityCard').innerText.slice(0,120)"));await shot('card_unbuilt');
// ---- construction through the existing action
await E("[...document.querySelectorAll('#cityCard button')].find(b=>(b.getAttribute('onclick')||'').startsWith('build(')).click()");await sleep(2500);
let q=db.prepare("SELECT * FROM construction_queue WHERE city_id=? AND type='market'").get(cid);ok('first build goes through the server queue (levels 1-2 are instant by game design)',!!q&&q.target_level===1,q&&{target:q.target_level,status:q.status});
ok('new building appears in the city',await wait("myCity.buildings.find(b=>b.type==='market').level===1",40000));await sleep(1500);await shot('built');
ok('card updates to level 1 with upgrade action',await wait("/مستوى 1/.test(document.getElementById('cityCard').textContent)",8000));
// ---- upgrade across a visual tier: level 9 -> 10 loads the next model on demand
await E("City3D.focusBuilding('food_factory')");await sleep(2500);await E("showCityCard('food_factory',{slot:1})");await sleep(300);
const up=await E("[...document.querySelectorAll('#cityCard button')].map(b=>b.getAttribute('onclick'))");await E("build('food_factory')");await sleep(1500);q=db.prepare("SELECT * FROM construction_queue WHERE city_id=? AND type='food_factory' ORDER BY id DESC").get(cid);
ok('upgrade starts from the card action',up.some(x=>x==="build('food_factory')")&&q?.target_level===10,q?.target_level);
ok('timed upgrade is stored in the database as building',q?.status==='building'&&q.finish_at>Date.now(),q&&{status:q.status,min:Math.round((q.finish_at-Date.now())/60000)});await E("City3D.focusBuilding('food_factory')");await E("showCityCard('food_factory',{slot:1})");await sleep(2500);ok('card shows the running upgrade with a timer',await E(()=>!!document.querySelector('#cityCard .cEta')));await shot('constructing');
let reqs=[];p.on('request',r=>{if(/models\//.test(r.url()))reqs.push(r.url().split('/').pop())});db.prepare('UPDATE construction_queue SET finish_at=? WHERE id=?').run(Date.now()+500,q.id);ok('city refreshes itself when the timer ends (no manual reload)',await wait("myCity.buildings.find(b=>b.type==='food_factory').level===10",30000));await sleep(3000);ok('new tier model fetched on demand',reqs.some(r=>r.startsWith('b_food_factory2')),reqs);await shot('upgraded');
// ---- land parcel copy
await E('closeCityCard()');ok('closing the card clears the selection',(await E(W)).selected===null);
await E("City3D.focusBuilding('land:7')");await sleep(2500);await E("showCityCard('land:7',{})");await sleep(200);ok('empty land card',await E(()=>/أرض فارغة/.test(document.getElementById('cityCard').textContent)));
await E("window.confirm=()=>true;void buildOnLand('oil',7,true)");await sleep(2500);const cp=db.prepare("SELECT * FROM facility_copies WHERE city_id=? AND type='oil'").get(cid);ok('instant copy on parcel 7 stored in the database',cp?.plot_id===7,cp&&{slot:cp.slot,level:cp.level,plot:cp.plot_id});
ok('parcel 7 now selects the copy, 35 parcels left',await E(()=>{const h=City3D.getCityStats().hits;return !h.includes('land:7')&&h.filter(t=>t.startsWith('land:')).length===35&&h.filter(t=>t==='oil').length===2}));await sleep(1500);await shot('copy');
// ---- damage + repair
db.prepare("UPDATE buildings SET hp=700 WHERE city_id=? AND type='barracks'").run(cid);await refresh();await E("City3D.focusBuilding('barracks')");await sleep(3000);await E("showCityCard('barracks',{slot:1})");await sleep(800);await shot('damaged');
ok('damage state and repair button',await E(()=>/متضرر/.test(document.getElementById('cityCard').textContent)&&!!document.querySelector('#cityCard button.ok')));
await E("document.querySelector('#cityCard button.ok').click()");await sleep(2000);const br=db.prepare("SELECT hp,level FROM buildings WHERE city_id=? AND type='barracks'").get(cid);ok('repair restores HP in the database',await E(()=>{const b=myCity.buildings.find(b=>b.type==='barracks');return b.hp===b.maxHp}),br);
// ---- enter the original building page
await E('openCityCard()');await sleep(500);ok('Enter opens the original building page',await E(()=>document.getElementById('factoryWrap').classList.contains('on')&&/الثكنات/.test(document.getElementById('factoryWrap').textContent)));await E('closeInterior()');await sleep(400);await E('closeCityCard()');
// ---- camera
await E('resetCityView()');await sleep(2500);const a0=await E('City3D.getCityControlState()');
const T=(type,pts)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:pts});const X=c.x+c.w/2,Y=c.y+c.h/2;
await T('touchStart',[{x:X,y:Y}]);for(let i=1;i<=8;i++)await T('touchMove',[{x:X-i*14,y:Y-i*6}]);await T('touchEnd',[]);await sleep(1800);const a1=await E('City3D.getCityControlState()');ok('one finger pans smoothly, no rotation',a1.tx>a0.tx+20&&a1.az===a0.az,[a0,a1].map(o=>[Math.round(o.tx),Math.round(o.tz),Math.round(o.dist)]));
await T('touchStart',[{x:X-40,y:Y},{x:X+40,y:Y}]);for(let i=1;i<=8;i++)await T('touchMove',[{x:X-40-i*8,y:Y},{x:X+40+i*8,y:Y}]);await T('touchEnd',[]);await sleep(1500);const a2=await E('City3D.getCityControlState()');ok('pinch zooms in',a2.dist<a1.dist*.8,[a1.dist,a2.dist].map(Math.round));
await p.mouse.move(X,Y);for(let i=0;i<30;i++)await p.mouse.wheel({deltaY:240});await sleep(3000);const a3=await E('City3D.getCityControlState()');ok('wheel zooms out and stops at the limit',a3.dist<=981&&a3.dist>900,Math.round(a3.dist));await shot('far');
for(let k=0;k<10;k++){await T('touchStart',[{x:X,y:Y}]);await T('touchMove',[{x:X+150,y:Y+150}]);await T('touchMove',[{x:X+180,y:Y+200}]);await T('touchEnd',[]);}await sleep(2500);const a4=await E('City3D.getCityControlState()');ok('camera stays inside the bounds',a4.tx>=-901&&a4.tz>=-621,[Math.round(a4.tx),Math.round(a4.tz)]);await shot('edge');
await E('resetCityView()');await sleep(2500);
// ---- repeated refresh: no rebuild, no leak
const m0=await E(W);for(let i=0;i<25;i++)await E('renderCity()');await sleep(1500);const m1=await E(W);ok('25 refreshes: no GPU resource growth',m1.geo<=m0.geo+2&&m1.tex<=m0.tex+1,[m0.geo,m1.geo,m0.tex,m1.tex]);
// ---- theme, quality, war tab
await E("City3D.setAlarm(true)");await sleep(32000);await shot('raid');await E("City3D.setAlarm(false)");
for(const l of['medium','high','low']){await E(`setQuality('${l}')`);const r=await wait(`City3D.getCityStats().loaded&&City3D.getCityStats().level==='${l}'`,60000);await sleep(4000);const s=await E(W);ok('switch to '+l,r,[s.calls,s.tris,s.geo,s.tex]);if(l==='high')await shot('high');}
const m2=await E(W);for(const l of['medium','low','medium','low']){await E(`setQuality('${l}')`);await wait(`City3D.getCityStats().loaded&&City3D.getCityStats().level==='${l}'`,60000);await sleep(4000);}const m3=await E(W);ok('4 more quality switches: no leak',m3.geo<=m2.geo+3&&m3.tex<=m2.tex+2,[m2.geo,m3.geo,m2.tex,m3.tex]);
await E("showTab('war')");await sleep(6000);ok('war globe still mounts',await E(()=>!!City3D.getGlobeState()));await shot('globe');await E("showTab('city')");await sleep(2500);ok('city is alive after the war tab',(await E(W)).ready);
// ---- context loss
await E(()=>{const c=document.querySelector('#panorama canvas');const gl=c.getContext('webgl2');gl.getExtension('WEBGL_lose_context').loseContext();});ok('recovers from a lost WebGL context',await wait('City3D.getCityStats().loaded',60000));await sleep(1000);
// ---- persistence
await p.reload({waitUntil:'domcontentloaded'});await sleep(3000);await E("document.getElementById('loginBtn')?.click()");ok('reload: city returns',await wait('window.City3D&&City3D.getCityStats&&City3D.getCityStats().loaded',90000));
ok('reload: levels and parcel persist',await E(()=>myCity.buildings.find(b=>b.type==='market').level===1&&myCity.buildings.find(b=>b.type==='food_factory').level===10&&!!myCity.landPlots.find(x=>x.id===7).occupied));
await E("setLang('en')");await sleep(2500);await E("City3D.focusBuilding('power')");await sleep(1500);await E("showCityCard('power',{slot:1})");await sleep(300);ok('English UI: card is translated',await E(()=>/Power/.test(document.getElementById('cityCard').textContent)&&/Lv 25/.test(document.getElementById('cityCard').textContent)),await E("document.getElementById('cityCard').innerText.slice(0,60)"));await shot('english');
console.log(`\nRESULT ${pass} passed, ${fail} failed`);await end();
