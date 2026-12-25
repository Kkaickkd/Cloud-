/* البقاء للأقوى — مشهد مدينة وخريطة حرب ثلاثي الأبعاد (Three.js محلي، بلا CDN).
   3D خفيف للجوال: تفاصيل أقل على الأجهزة الضعيفة، إيقاف عند الإخفاء،
   وبديل 2D في الصفحة الرئيسية إن لم يدعم الجهاز WebGL. */
(function(){
'use strict';
if (typeof THREE === 'undefined') { window.City3D = null; return; }
const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const lowEnd = (navigator.hardwareConcurrency||8) <= 4;
let PR = Math.min(window.devicePixelRatio||1, lowEnd ? 1.25 : 1.5); /* سقف 1.5: دقة 2 مع شيدر الكرة كانت تجمّد الجوال أثناء الهجوم */
let qualityMode='auto', qualityLevel=lowEnd?'medium':'high', measuredFps=0;
const THEME_PALETTES={
 dubai:{ground:0xffffff,towers:[['#a5f3fc','#0e7490','#164e63'],['#7dd3fc','#2563eb','#172554'],['#c4b5fd','#5b5bd6','#312e81']]},
 oasis:{ground:0xe8d9a8,towers:[['#fde68a','#d97706','#78350f'],['#fef3c7','#b45309','#451a03'],['#a7f3d0','#059669','#022c22']]},
 coastal:{ground:0xbfe8d8,towers:[['#cffafe','#0891b2','#164e63'],['#dbeafe','#3b82f6','#172554'],['#fef9c3','#eab308','#713f12']]},
 mountain:{ground:0xc7d2c0,towers:[['#e2e8f0','#64748b','#1e293b'],['#bae6fd','#0369a1','#0c2d48'],['#ddd6fe','#6d28d9','#2e1065']]},
 classic:{ground:0xe6d3a3,towers:[['#fef3c7','#b45309','#451a03'],['#fde68a','#92400e','#451a03'],['#d1fae5','#047857','#022c22']]},
 future:{ground:0x9fb4d8,towers:[['#a5f3fc','#0891b2','#020617'],['#f0abfc','#a21caf','#2e1065'],['#bbf7d0','#059669','#020617']]},
};
const rnd = s => { const x = Math.sin(s*127.1)*43758.5453; return x - Math.floor(x); };
/* إضاءة نهارية ثابتة مضيئة دائمًا بقرار المالك: لا ليل ولا غروب
   في الخريطة ولا المدينة، مهما كان توقيت غرينتش. */
let previewHour=null;
function solarForHour(h){
  const elevation=Math.sin((h-6)/12*Math.PI); // -1 منتصف الليل .. 1 الظهر
  const daylight=Math.max(0,Math.min(1,elevation*1.25+.18));
  const darkness=Math.max(0,Math.min(1,.52-elevation*.85));
  const phase=h<4.5?'night':h<6.8?'dawn':h<17?'day':h<19.6?'dusk':'night';
  return {hour:h,elevation,daylight,darkness,phase,
    sunAzimuth:(h-6)/12*Math.PI};
}
function solarNow(){return solarForHour(11);} /* نهار ثابت دائمًا */
function phase(){const p=solarNow().phase;return p==='dawn'?'dusk':p;}
function mat(color, opts){
  const {shininess=18,specular,...o}=opts||{};
  return new THREE.MeshStandardMaterial(Object.assign({color,envMapIntensity:.55,
    roughness:Math.max(.25,Math.min(.85,1-shininess/120)),metalness:shininess>50?.4:.08},o));}
/* حواف مشطوفة ناعمة للمجسمات */
function roundedBox(w,h,d){
  const half=[w/2,h/2,d/2],r=Math.min(.09,Math.min(w,h,d)*.2);
  if(Math.min(w,h,d)<.25)return new THREE.BoxGeometry(w,h,d);
  const geo=new THREE.BoxGeometry(2,2,2,3,3,3),p=geo.attributes.position,n=geo.attributes.normal,
        v=new THREE.Vector3(),e=new THREE.Vector3();
  for(let i=0;i<p.count;i++){v.fromBufferAttribute(p,i);const a=v.toArray();
    e.fromArray(a.map(x=>Math.abs(x)>.9?Math.sign(x):0)).normalize();
    v.fromArray(a.map((x,k)=>Math.sign(x)*(half[k]-r))).addScaledVector(e,r);
    p.setXYZ(i,v.x,v.y,v.z);n.setXYZ(i,e.x,e.y,e.z);}
  return geo;
}
/* سماء متدرجة تنعكس على المعادن والزجاج */
let skyEnv=null;
function skyTexture(){
  if(skyEnv)return skyEnv;
  const cv=document.createElement('canvas');cv.width=256;cv.height=128;const x=cv.getContext('2d');
  const gr=x.createLinearGradient(0,0,0,128);
  [[0,'#3f78c4'],[.45,'#cfe6ff'],[.52,'#e8d9b8'],[.6,'#6b6250'],[1,'#2b2a26']].forEach(s=>gr.addColorStop(s[0],s[1]));
  x.fillStyle=gr;x.fillRect(0,0,256,128);
  const s=x.createRadialGradient(70,30,0,70,30,18);s.addColorStop(0,'#fff');s.addColorStop(1,'rgba(255,240,200,0)');
  x.fillStyle=s;x.fillRect(0,0,256,128);
  skyEnv=new THREE.CanvasTexture(cv);skyEnv.mapping=THREE.EquirectangularReflectionMapping;
  skyEnv.colorSpace=THREE.SRGBColorSpace;return skyEnv;
}
/* لوح مسطح بشكل حر (أجنحة وأبدان) */
function plate(pts,t,color,parent,y){
  const s=new THREE.Shape();pts.forEach((q,i)=>i?s.lineTo(q[0],q[1]):s.moveTo(q[0],q[1]));
  const geo=new THREE.ExtrudeGeometry(s,{depth:t,bevelEnabled:true,bevelSize:.03,bevelThickness:.03,bevelSegments:2});
  geo.rotateX(Math.PI/2);const m=new THREE.Mesh(geo,mat(color,{shininess:55}));
  m.position.y=y;m.castShadow=true;m.receiveShadow=true;parent.add(m);return m;
}
function box(w,h,d,color,x,y,z,parent){
  const m=new THREE.Mesh(roundedBox(w,h,d), mat(color));
  m.position.set(x,y,z); m.castShadow=true; m.receiveShadow=true;
  (parent).add(m); return m;
}
function cyl(rt,rb,h,color,x,y,z,parent,seg){
  const m=new THREE.Mesh(new THREE.CylinderGeometry(rt,rb,h,seg||14), mat(color));
  m.position.set(x,y,z); m.castShadow=true; m.receiveShadow=true;
  (parent).add(m); return m;
}
const _winTexCache={};
/* واجهات حجرية تاريخية بنوافذ مقوسة ومشربيات */
const _fac={};
function heritageFacade(n){
  if(_fac[n%4])return _fac[n%4];
  const cv=document.createElement('canvas');cv.width=cv.height=256;const x=cv.getContext('2d');
  const gr=x.createLinearGradient(0,0,256,256);const p=[['#1b2f66','#3b6fc4'],['#2a1d5c','#7a4fb5'],['#0d4658','#2aa3a8'],['#4a2350','#c06a7c']][n%4];
  gr.addColorStop(0,p[0]);gr.addColorStop(1,p[1]);x.fillStyle=gr;x.fillRect(0,0,256,256);
  for(let j=0;j<8;j++)for(let i=0;i<8;i++){if((i*5+j*3+n)%4){x.fillStyle=(i+j)%3?'#ffd98a':'#fff4d6';x.fillRect(i*32+9,j*32+6,14,21);}}
  x.fillStyle='#f4c95d';for(let i=0;i<=8;i+=2)x.fillRect(i*32-2,0,4,256);for(let j=0;j<=8;j+=4)x.fillRect(0,j*32-3,256,5);
  const t=new THREE.CanvasTexture(cv);t.wrapS=t.wrapT=THREE.RepeatWrapping;t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=4;
  return _fac[n%4]=t;
}
function windowTexture(base,litRatio,seed){return heritageFacade(Math.abs(Math.floor(seed||0)));}
function palaceGlassTexture(){return heritageFacade(2);}
const _texCache={};
function procTexture(kind,repeat){
  const key=kind+'_'+(repeat||1);
  if(_texCache[key])return _texCache[key];
  const cv=document.createElement('canvas');cv.width=cv.height=256;
  const g=cv.getContext('2d');
  const pal={grass:['#2f6b55','#285c4a','#3b7d63','#1f4d40'],
    asphalt:['#3a3f5c','#32374f','#464c6c','#2a2e44'],
    stone:['#c9b083','#b89c68','#dcc49a','#a98d5c'],
    sand:['#dec27e','#d2b26c','#ecd49a','#c4a35e'],
    rock:['#6a5a8c','#574a78','#8a74a4','#453a62'],
    water:['#1673a8','#0f5f92','#1d8fc9','#0b4a73']}[kind]||['#888','#777','#999','#666'];
  g.fillStyle=pal[0];g.fillRect(0,0,256,256);
  for(let i=0;i<5200;i++){
    g.fillStyle=pal[1+Math.floor(rnd(i*3+kind.length)*3)];
    g.globalAlpha=.25+rnd(i+7)*.6;
    const x=rnd(i*1.7)*256,y=rnd(i*2.3+5)*256;
    if(kind==='grass')g.fillRect(x,y,1.6,4+rnd(i)*5);
    else if(kind==='water'){g.beginPath();g.ellipse(x,y,7+rnd(i)*13,1.6,0,0,7);g.fill();}
    else if(kind==='stone')g.fillRect(x,y,10+rnd(i)*22,5+rnd(i+2)*8);
    else g.fillRect(x,y,2+rnd(i)*4,2+rnd(i+1)*4);
  }
  g.globalAlpha=1;
  if(kind==='stone'){g.strokeStyle='rgba(90,70,40,.55)';g.lineWidth=2;
    for(let y=0;y<=256;y+=32){g.beginPath();g.moveTo(0,y);g.lineTo(256,y);g.stroke();
      for(let x=(y/32%2)*32;x<=256;x+=64){g.beginPath();g.moveTo(x,y);g.lineTo(x,y+32);g.stroke();}}}
  if(kind==='asphalt')for(let y=0;y<16;y++)for(let x=0;x<17;x++){g.beginPath();
    g.ellipse(x*16-(y%2)*8,y*16+8,7,6.5,0,0,7);g.fillStyle=['#4b5173','#3f4563','#575e82'][(x*5+y*3)%3];g.fill();}
  const tx=new THREE.CanvasTexture(cv);
  tx.wrapS=tx.wrapT=THREE.RepeatWrapping;tx.repeat.set(repeat||1,repeat||1);
  tx.anisotropy=4;_texCache[key]=tx;return tx;
}
function texMat(kind,repeat,opts){
  return new THREE.MeshLambertMaterial(Object.assign({map:procTexture(kind,repeat)},opts||{}));
}
let swayCrowns=[];
function labelSprite(text, scale){
  const cv=document.createElement('canvas'); cv.width=256; cv.height=56;
  const g=cv.getContext('2d');
  g.fillStyle='rgba(6,16,32,.68)';
  const w=Math.min(248, 34+text.length*13);
  g.beginPath(); g.roundRect((256-w)/2,8,w,38,19); g.fill();
  g.strokeStyle='rgba(255,255,255,.35)'; g.stroke();
  g.font='700 29px "Noto Kufi Arabic","Noto Sans Arabic",Tahoma,Arial'; g.textAlign='center'; g.textBaseline='middle';
  g.fillStyle='#fff'; g.fillText(text,128,28);
  const sp=new THREE.Sprite(new THREE.SpriteMaterial({map:new THREE.CanvasTexture(cv),transparent:true,depthWrite:false}));
  sp.scale.set(scale||9,(scale||9)*0.22,1); return sp;
}

/* لهب واقعي جسيمي: كرات متوهجة متطبقة تتناقص للأعلى — لا مخاريط/مثلثات أبدًا */
function makeFlame(h){
  const g=new THREE.Group();const H=h||3;
  const cols=[0xdc2626,0xea580c,0xf97316,0xf59e0b,0xfde68a];
  const n=14;
  for(let i=0;i<n;i++){
    const u=i/(n-1), r=(1-u*.72)*H*.30;
    const m=new THREE.Mesh(new THREE.SphereGeometry(Math.max(.12,r),10,8),
      new THREE.MeshBasicMaterial({color:cols[Math.min(cols.length-1,Math.floor(u*cols.length))],
        transparent:true,opacity:.55+u*.4,blending:THREE.AdditiveBlending,depthWrite:false}));
    m.position.set((rnd(i*7+H)-.5)*H*.22,u*H,(rnd(i*11+H)-.5)*H*.22);
    m.scale.y=1.5;g.add(m);
  }
  const glow=new THREE.Mesh(new THREE.SphereGeometry(H*.42,12,9),
    new THREE.MeshBasicMaterial({color:0xff7a1a,transparent:true,opacity:.30,
      blending:THREE.AdditiveBlending,depthWrite:false}));
  glow.position.y=H*.32;g.add(glow);
  g.userData.isFlame=true;return g;
}
const _labelTexCache={};
function cityLabelSprite(name, sub, danger){
  const _lk=name+'|'+sub+'|'+(danger?1:0);
  if(_labelTexCache[_lk]){const sp0=new THREE.Sprite(new THREE.SpriteMaterial(
    {map:_labelTexCache[_lk],transparent:true,depthWrite:false,depthTest:false}));
    sp0.scale.set(17,sub?5.35:3.4,1);sp0.renderOrder=999;return sp0;}
  const cv=document.createElement('canvas'); cv.width=420; cv.height=sub?132:84;
  const g=cv.getContext('2d');
  g.fillStyle=danger?'rgba(69,10,10,.86)':'rgba(6,16,32,.82)';
  g.beginPath(); g.roundRect(10,10,400,sub?112:64,26); g.fill();
  g.strokeStyle=danger?'rgba(248,113,113,.9)':'rgba(255,217,122,.75)'; g.lineWidth=3; g.stroke();
  g.textAlign='center'; g.textBaseline='middle';
  g.font='800 40px "Noto Kufi Arabic","Noto Sans Arabic",Tahoma,Arial'; g.fillStyle='#fff';
  g.fillText(String(name).slice(0,22),210,sub?46:42,390);
  g.font='700 31px "Noto Kufi Arabic","Noto Sans Arabic",Tahoma,Arial';
  g.fillStyle=danger?'#fca5a5':'#ffd97a'; g.fillText(String(sub).slice(0,30),210,94,390);
  const _ltx=new THREE.CanvasTexture(cv);_labelTexCache[_lk]=_ltx;
  const sp=new THREE.Sprite(new THREE.SpriteMaterial({map:_ltx,transparent:true,depthWrite:false,depthTest:false}));
  sp.scale.set(17,sub?5.35:3.4,1); sp.renderOrder=999; return sp;
}
function tree(parent,x,z,s,palm){
  const g=new THREE.Group();g.position.set(x,0,z);parent.add(g);
  const trunk=cyl(.11*s,.17*s,(palm?2.6:1.15)*s,0x6b4a2f,0,(palm?1.3:.58)*s,0,g,7);
  trunk.rotation.z=palm?.12:0;
  const crown=new THREE.Group();crown.position.y=(palm?2.65:1.55)*s;g.add(crown);
  if(palm){
    for(let i=0;i<8;i++){const fr=box(2.3*s,.06*s,.42*s,i%2?0x2e8b47:0x1e7a3a,0,0,0,crown);
      fr.geometry.translate(1.05*s,0,0);fr.rotation.y=i/8*Math.PI*2;fr.rotation.z=-.42;}
    for(let i=0;i<3;i++){const nut=new THREE.Mesh(new THREE.SphereGeometry(.17*s,8,6),mat(0x8a6a35));
      nut.position.set(Math.cos(i*2.1)*.3*s,-.25*s,Math.sin(i*2.1)*.3*s);crown.add(nut);}
  }else{
    const layers=[[0,0,0,1.02,0x2e7d32],[.48,.34,.2,.74,0x388e3c],[-.5,.3,-.15,.7,0x1e5631],
      [.1,.78,-.3,.62,0x43a047],[-.22,.72,.38,.56,0x2f6b33]];
    for(const [ox,oy,oz,r,col] of layers){
      const c=new THREE.Mesh(new THREE.SphereGeometry(r*s,10,8),mat(col));
      c.position.set(ox*s,oy*s,oz*s);c.castShadow=true;crown.add(c);}
    for(const a of[.7,2.4,4.2]){const br=cyl(.045*s,.07*s,1.05*s,0x5d4037,
      Math.cos(a)*.42*s,-.28*s,Math.sin(a)*.42*s,g,6);
      br.rotation.z=Math.cos(a)*.75;br.rotation.x=-Math.sin(a)*.75;}
  }
  swayCrowns.push({crown,ph:rnd(x*3+z)*6.28});
  return g;
}
function underWingMissile(x,z,g,big){
  const m=cyl(.11,.13,big?1.9:1.45,0xe8edf2,x,-.52,z,g,8);m.rotation.z=Math.PI/2;
  const tip=new THREE.Mesh(new THREE.SphereGeometry(.11,16,12),mat(0xc0392b,{shininess:80}));
  tip.rotation.z=-Math.PI/2;tip.scale.set(1,3.6,1);tip.position.set(x+(big?.95:.72),-.52,z);g.add(tip);
  for(const a of[0,Math.PI/2]){const f=box(.34,.5,.05,0x475569,x-(big?.8:.6),-.52,z,g);f.rotation.x=a;}
  box(.16,.3,.08,0x334155,x,-.28,z,g); // حامل التعليق
}
function heliMesh(){
  const g=new THREE.Group();const camo=0x3f4a2e,dark=0x2c3520;
  const body=box(3.4,1.15,1.25,camo,0,0,0,g);
  const nose=new THREE.Mesh(new THREE.SphereGeometry(.68,12,9),mat(0x1e3a4c));
  nose.scale.set(1.25,.85,.9);nose.position.set(1.75,.08,0);g.add(nose); // قمرة زجاجية مدرعة
  box(1.5,.5,.9,dark,-.4,.72,0,g); // غطاء المحرك
  const tail=cyl(.16,.3,3.4,camo,-3.1,.25,0,g,8);tail.rotation.z=Math.PI/2-.12;
  box(.12,1.15,.5,dark,-4.75,.75,0,g); // زعنفة ذيل
  const tr=box(.06,1.5,.16,0x111827,-4.85,.75,.3,g); // مروحة ذيل
  const mast=cyl(.09,.09,.7,0x111827,.1,1.15,0,g,6);
  const rotor=new THREE.Group();rotor.position.set(.1,1.52,0);g.add(rotor);
  for(let i=0;i<4;i++){const bl=box(6.4,.05,.34,0x1c2416,0,0,0,rotor);bl.rotation.y=i*Math.PI/4;}
  const dome=new THREE.Mesh(new THREE.SphereGeometry(.34,10,8),mat(0x222b1a));
  dome.position.set(.1,1.78,0);g.add(dome); // رادار فوق الدوار (أباتشي)
  for(const zz of[-1.05,1.05]){ // أجنحة قصيرة بصواريخ هيلفاير وقاذفات
    box(.9,.14,1.15,camo,.1,-.25,zz,g);
    for(let i=0;i<4;i++){const hm=cyl(.09,.1,.95,0x556b2f,.25,-.62,zz+(i%2?.22:-.22),g,6);
      hm.rotation.z=Math.PI/2;}
    const pod=cyl(.24,.24,1.15,0x3a4526,.15,-.62,zz*1.28,g,10);pod.rotation.z=Math.PI/2;}
  const gun=cyl(.07,.09,1.15,0x111827,1.95,-.72,0,g,6);gun.rotation.z=Math.PI/2+.18; // مدفع 30مم
  for(const zz of[-.55,.55]){cyl(.05,.05,.8,0x94a3b8,.9,-.95,zz,g,6);
    const w=cyl(.24,.24,.15,0x111827,.9,-1.35,zz,g,10);w.rotation.x=Math.PI/2;}
  g.userData.rotor=rotor;
  return g;
}
function civilJet(color){
  const g=new THREE.Group(); // طائرة مدنية: بيضاء بنوافذ — للمطار المدني فقط
  const body=new THREE.Mesh(new THREE.CylinderGeometry(.52,.58,7.6,14),mat(0xf4f7fa));
  body.rotation.z=Math.PI/2;body.castShadow=true;g.add(body);
  const nose=new THREE.Mesh(new THREE.ConeGeometry(.52,1.3,14),mat(0xf4f7fa));
  nose.rotation.z=-Math.PI/2;nose.position.x=4.45;g.add(nose);
  for(let i=0;i<9;i++)for(const zz of[-.54,.54])
    box(.34,.26,.04,0x1e3a4c,2.6-i*.72,.18,zz,g);
  const wing=box(1.5,.09,6.8,0xd7e0ea,-.3,-.15,0,g);wing.rotation.y=.32;
  box(.9,.08,2.6,0xd7e0ea,-3.6,.35,0,g);
  const fin=box(1.1,1.5,.09,color||0x2471a3,-3.65,1,0,g);fin.rotation.z=.3;
  for(const zz of[-1.7,1.7]){const e=cyl(.34,.38,1.3,0x8fa3b8,.1,-.62,zz,g,12);e.rotation.z=Math.PI/2;}
  return g;
}
function jet(color,type){
  if(type==='helicopter')return heliMesh();
  const g=new THREE.Group();
  const stealth=type==='stealth'||type==='f35', bomber=type==='bomber'||type==='b52',
        spy=type==='spy'||type==='spy_plane', droneT=type==='drone';
  /* تمويه عسكري رمادي/زيتي — لا أبيض مدني */
  const bodyCol=stealth?0x2b3440:bomber?0x4c5a4a:spy||droneT?0x9aa7b4:0x5d6d7e;
  const wingCol=stealth?0x232b36:bomber?0x42503f:0x4b5a6a;
  const L=bomber?7.6:spy?6.4:droneT?4.2:4.9, R=bomber?.55:spy?.4:.36;
  const body=new THREE.Mesh(new THREE.CylinderGeometry(R*.78,R*1.15,L,14),mat(bodyCol));
  body.rotation.z=Math.PI/2;body.castShadow=true;g.add(body);
  // بقع تمويه على البدن
  for(let i=0;i<5;i++){const p=box(.9,.06,R*1.5,i%2?0x46543e:0x39434f,
    -L/2+.8+i*(L/5),R*.82,0,g);p.rotation.y=i*.7;}
  const np=[],nl=stealth?1.9:1.5;for(let i=0;i<=10;i++){const t=i/10;np.push(new THREE.Vector2(Math.max(.001,R*.78*(1-t*t)),t*nl));}
  const nose=new THREE.Mesh(new THREE.LatheGeometry(np,20),mat(0x222b36,{shininess:60}));
  nose.rotation.z=-Math.PI/2;nose.position.x=L/2;g.add(nose);
  cyl(.03,.03,.9,0x111827,L/2+1.75,0,0,g,5).rotation.z=Math.PI/2; // أنبوب بيتو
  if(!droneT){const canopy=new THREE.Mesh(new THREE.SphereGeometry(R*.74,12,9),
    new THREE.MeshLambertMaterial({color:0x1c4e6e,transparent:true,opacity:.95}));
    canopy.scale.set(2,.66,.86);canopy.position.set(L*.24,R*.8,0);g.add(canopy);}
  else{const dome=new THREE.Mesh(new THREE.SphereGeometry(.42,12,9),mat(0xe8edf2));
    dome.position.set(L*.3,.34,0);g.add(dome); // قبة اتصالات المسيّرة
    box(.55,.45,.55,0x222b36,L*.34,-.5,0,g);} // كاميرا/حساس أسفل المقدمة
  /* أجنحة مقاتلة مائلة للخلف (دلتا/سهمية) لا أجنحة مدنية مستقيمة */
  const span=bomber?10:spy?11:droneT?7.6:stealth?5.8:5.2;
  for(const zz of[-1,1]){
    const half=span/2,ch=bomber?2.3:1.9,sw=half*Math.tan(bomber?.42:spy?.14:.6),x0=bomber?1:.65,z0=zz*R*.7;
    plate([[x0,z0],[x0-sw,zz*half],[x0-sw-.55,zz*half],[x0-ch,z0]],.06,wingCol,g,.02);
  }
  if(type==='rafale'||type==='typhoon'||stealth){
    for(const zz of[-1,1]){const can=box(.8,.07,1.5,0x39434f,L*.3,.2,zz*1,g);can.rotation.y=zz*.55;}
  }
  if(spy){ // جناح طويل + قبة رادار + هوائيات
    const dome=new THREE.Mesh(new THREE.SphereGeometry(.66,14,10),mat(0xeef2f6));
    dome.position.set(L*.34,.66,0);dome.scale.y=.74;g.add(dome);
    box(1.6,.4,.5,0x64748b,-.4,-.62,0,g);}
  /* ذيل عسكري: زعنفتان مائلتان للمقاتلات، وذيل V للمسيّرة */
  box(.95,.08,bomber?3.8:2.2,wingCol,-L/2+.25,.18,0,g);
  const fins=droneT?[-.5,.5]:stealth||type==='rafale'?[-.55,.55]:[0];
  for(const zz of fins){const fin=box(1.15,1.2,.09,0x39434f,-L/2+.2,.68,zz,g);
    fin.rotation.z=.32;if(fins.length>1)fin.rotation.x=zz>0?.45:-.45;}
  if(droneT)box(.1,.9,.4,0x39434f,-L/2+.1,-.55,0,g);
  const engines=bomber?[-3.4,-1.25,1.25,3.4]:spy||droneT?[0]:[-.6,.6];
  for(const zz of engines){
    const eng=cyl(.26,.32,bomber?1.6:1.15,0x2b3440,bomber?.1:-.6,-.36,zz,g,10);
    eng.rotation.z=Math.PI/2;
    const glow=new THREE.Mesh(new THREE.CircleGeometry(.21,10),
      new THREE.MeshBasicMaterial({color:0xff8c42,transparent:true,opacity:.95}));
    glow.position.set((bomber?.1:-.6)-.62,-.36,zz);glow.rotation.y=-Math.PI/2;g.add(glow); // حارق لاحق
  }
  /* تسليح ظاهر: صواريخ تحت الأجنحة وقنابل */
  if(!spy){
    const stations=bomber?[-3.2,-1.9,1.9,3.2]:droneT?[-1.5,1.5]:[-1.85,-1.15,1.15,1.85];
    for(const zz of stations)underWingMissile(-.35,zz,g,bomber);
    if(bomber)for(const zz of[-.7,.7]){const b=cyl(.24,.24,1.7,0x556b2f,-.2,-.78,zz,g,10);
      b.rotation.z=Math.PI/2;}
  }
  if(!spy&&!droneT){const gun=cyl(.05,.05,.8,0x111827,L*.32,-.3,R*.95,g,5);
    gun.rotation.z=Math.PI/2;} // مدفع رشاش
  for(const zz of[-.42,.42]){const wheel=cyl(.2,.2,.13,0x111827,.55,-.74,zz,g,10);
    wheel.rotation.x=Math.PI/2;cyl(.05,.05,.52,0x94a3b8,.55,-.44,zz,g,6);}
  return g;
}
/* توجيه الطائرة باتجاه حركتها مع بقائها قائمة دون انقلاب: الأعلى نحو
   سطح الكرة/السماء دائمًا، فتدور وتقصف واضحة كما في المشهد السابق */
function orientUpright(obj,forward,upHint){
  const f=forward.clone();if(f.lengthSq()<0.0001)return;f.normalize();
  let side=new THREE.Vector3().crossVectors(f,upHint);
  if(side.lengthSq()<0.0001)side=new THREE.Vector3(0,0,1);side.normalize();
  const up=new THREE.Vector3().crossVectors(side,f).normalize();
  obj.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(f,up,side));
}
function tankMesh(){
  const g=new THREE.Group();
  for(const z of[-.82,.82]){
    box(2.85,.58,.42,0x1c2a12,0,.42,z,g); // جنازير
    for(let i=0;i<5;i++){const w=cyl(.27,.27,.46,0x2c3a20,-1.1+i*.55,.42,z,g,12);
      w.rotation.x=Math.PI/2;
      const hub=cyl(.11,.11,.48,0x8a9a6a,-1.1+i*.55,.42,z,g,8);hub.rotation.x=Math.PI/2;}
  }
  box(2.6,.55,1.35,0x3d5a1e,0,.82,0,g);
  const glacis=box(1.05,.5,1.3,0x466628,1.35,.78,0,g);glacis.rotation.z=-.42;
  const turret=cyl(.78,.92,.58,0x466628,-.18,1.32,0,g,8);turret.scale.z=.82;
  box(1.15,.34,.95,0x3d5a1e,-.72,1.62,0,g);
  const barrel=cyl(.075,.1,2.5,0x22330f,1.55,1.42,0,g,9);barrel.rotation.z=Math.PI/2;
  const muzzle=cyl(.14,.14,.34,0x1a2e05,2.72,1.42,0,g,9);muzzle.rotation.z=Math.PI/2;
  cyl(.3,.3,.16,0x2c3a20,-.45,1.72,0,g,12); // فتحة القائد
  box(.08,.85,.08,0x111827,-1.15,2.05,-.45,g); // هوائي
  return g;
}
function apcMesh(){
  const g=new THREE.Group(); /* مدرعة ناقلة جنود بعجلات وبرج رشاش */
  box(3.4,.85,1.55,0x4a5d23,0,.85,0,g);
  const nose=box(1,.7,1.45,0x556b2f,1.95,.72,0,g);nose.rotation.z=-.35;
  box(1.7,.55,1.3,0x3d4f1e,-.35,1.5,0,g);
  const turret=cyl(.5,.6,.45,0x466628,.75,1.55,0,g,8);
  const gun=cyl(.05,.07,1.7,0x22330f,1.75,1.62,0,g,8);gun.rotation.z=Math.PI/2;
  for(const x of[-1.25,-.4,.55,1.4])for(const z of[-.85,.85]){
    const w=cyl(.42,.42,.24,0x1c2a12,x,.42,z,g,12);w.rotation.x=Math.PI/2;
    const hub=cyl(.18,.18,.26,0x8a9a6a,x,.42,z,g,8);hub.rotation.x=Math.PI/2;}
  box(.7,.3,.06,0x1e3a4c,1.15,1.18,.8,g);box(.7,.3,.06,0x1e3a4c,1.15,1.18,-.8,g);
  return g;
}
function missileMesh(type){
  const g=new THREE.Group();
  const big=type==='icbm'||type==='minuteman', cruise=type==='cruise'||type==='tomahawk',
        patriot=type==='patriot', ballistic=type==='ballistic'||type==='iskander';
  const L=big?5.6:cruise?4.1:3.6, R=big?.46:.31, N=big?1.5:1.15;
  const bodyCol=patriot?0xe8e4d8:ballistic?0x9fb2c3:0xf1f5f9;
  const accent=patriot?0x2471a3:big?0x7f1d1d:0xc62828;
  const gloss=c=>mat(c,{shininess:85,specular:0x8899aa});
  const add=(geo,m,y)=>{const o=new THREE.Mesh(geo,m);o.position.y=y||0;o.castShadow=true;g.add(o);return o;};
  const ring=(r,h,c,y)=>add(new THREE.CylinderGeometry(r,r,h,28),gloss(c),y);
  add(new THREE.CylinderGeometry(R,R,L,28),gloss(bodyCol));
  /* رأس انسيابي منحني بدل المخروط */
  const pts=[];for(let i=0;i<=12;i++){const t=i/12;pts.push(new THREE.Vector2(Math.max(.001,R*Math.cos(t*Math.PI/2)),t*N));}
  add(new THREE.LatheGeometry(pts,28),gloss(accent),L/2);
  ring(R*1.04,.07,0xd4a017,L/2);ring(R*1.035,.3,accent,L*.22);
  ring(R*1.025,.05,0x334155,0);ring(R*1.025,.05,0x334155,-L*.26);
  /* زعانف مائلة حادة */
  const fin=(y,span,chord,c)=>{
    const s=new THREE.Shape();s.moveTo(R*.95,chord);s.lineTo(R+span,chord*.2);
    s.lineTo(R+span,-chord*.08);s.lineTo(R*.95,0);
    const geo=new THREE.ExtrudeGeometry(s,{depth:.05,bevelEnabled:false});geo.translate(0,0,-.025);
    for(let i=0;i<4;i++)add(geo,gloss(c),y).rotation.y=i*Math.PI/2;};
  fin(-L/2,big?.6:.48,big?1.3:.95,accent);
  if(!big&&!cruise)fin(L*.24,.22,.42,0x475569);
  if(cruise){box(.16,.07,2.6,0x64748b,0,-.25,0,g);box(.55,.42,.5,0x475569,0,-L*.28,-.4,g);}
  add(new THREE.CylinderGeometry(R*.62,R*.86,.32,24,1,true),
    mat(0x2b2f36,{side:THREE.DoubleSide,shininess:60}),-L/2-.14);
  const fire=(r,h,c,op,y,name)=>{const o=add(new THREE.ConeGeometry(r,h,20,1,true),
    new THREE.MeshBasicMaterial({color:c,transparent:true,opacity:op,depthWrite:false,
      blending:THREE.AdditiveBlending,side:THREE.DoubleSide}),y);
    o.castShadow=false;o.rotation.x=Math.PI;o.name=name;return o;};
  fire(R*1.25,2.5,0xff6a12,.8,-L/2-1.5,'flame');
  fire(R*.68,1.5,0xfff3b0,.95,-L/2-1.0,'flameCore');
  const light=new THREE.PointLight(0xff9a3c,1.6,17);light.position.y=-L/2-.8;
  light.name='flameLight';g.add(light);
  g.userData.missileType=type||'missile';
  return g;
}
function shipMesh(type){
  const g=new THREE.Group();const carrier=type==='carrier',sub=type==='submarine',patrol=type==='patrol';
  if(sub){
    const hull=new THREE.Mesh(new THREE.CapsuleGeometry(.85,6.4,5,12),mat(0x243447));
    hull.rotation.z=Math.PI/2;hull.position.y=.15;hull.castShadow=true;g.add(hull);
    box(1.5,1.05,.85,0x1b2a3d,.4,1.05,0,g);cyl(.06,.06,1.5,0x94a3b8,.7,1.9,0,g,6);
    box(.16,.75,2.1,0x1b2a3d,-3.7,.45,0,g);
    const wake=box(5.5,.05,1.5,0xdff4ff,-6.4,.03,0,g);wake.material=new THREE.MeshBasicMaterial({color:0xdff4ff,transparent:true,opacity:.35});
    return g;
  }
  const L=carrier?13:patrol?5.5:9.5,W=carrier?3.8:patrol?1.7:2.5;
  const prow=k=>[[-L/2*k,-W*.42*k],[L*.22,-W/2*k],[L/2+.9,-W*.26*k],[L/2+2.1*k,0],
    [L/2+.9,W*.26*k],[L*.22,W/2*k],[-L/2*k,W*.42*k]];
  plate(prow(1),1.02,0x475569,g,1.05);
  plate(prow(.9),.16,0x94a3b8,g,1.26);
  if(carrier){
    box(L*.96,.28,W*1.55,0x334155,0,1.48,0,g);
    for(let i=0;i<6;i++)box(1.4,.08,.22,0xf8fafc,-L/2+1.4+i*1.9,1.65,0,g);
    box(1.7,2.5,1.3,0x64748b,2.8,2.8,-W*.62,g);
    const mini=jet(0x2471a3,'fighter');mini.scale.setScalar(.48);mini.position.set(-2.4,2,0);g.add(mini);
  }else{
    box(2.2,1.25,W*.72,0xe2e8f0,-.4,1.85,0,g);
    cyl(.09,.12,3.2,0x334155,-1.5,3.4,0,g,7);
    box(1.15,.65,1.15,0x64748b,L/2-1.2,1.6,0,g);
    const gun=cyl(.09,.09,1.9,0x1f2937,L/2-.35,1.95,0,g,7);gun.rotation.z=Math.PI/2.25;
    for(let i=0;i<4;i++)box(.28,.8,.28,0x7f1d1d,-2.7+i*.55,1.55,W*.28,g);
  }
  const wake=box(L*.75,.05,W*1.15,0xdff4ff,-L*.82,.04,0,g);
  wake.material=new THREE.MeshBasicMaterial({color:0xdff4ff,transparent:true,opacity:.3});
  return g;
}
function personMesh(color){
  const g=new THREE.Group();
  const body=cyl(.16,.2,.72,color,0,.72,0,g,8);
  const head=new THREE.Mesh(new THREE.SphereGeometry(.19,10,8),mat(0xd9a066));
  head.position.y=1.28;head.castShadow=true;g.add(head);
  const l1=box(.13,.42,.13,0x334155,-.1,.21,0,g),l2=box(.13,.42,.13,0x334155,.1,.21,0,g);
  const a1=box(.1,.48,.1,color,-.28,.76,0,g),a2=box(.1,.48,.1,color,.28,.76,0,g);
  g.userData.limbs=[l1,l2,a1,a2];return g;
}
function makeRenderer(el){
  const r=new THREE.WebGLRenderer({antialias:!lowEnd,alpha:false,powerPreference:'high-performance'});
  r.setClearColor(0x0a2242,1); /* لا شاشة بيضاء أبدًا عند مسح اللوحة */
  r.setPixelRatio(PR); r.shadowMap.enabled=true;
  if(THREE.ACESFilmicToneMapping)r.toneMapping=THREE.ACESFilmicToneMapping;
  r.toneMappingExposure=1.12;
  if(THREE.SRGBColorSpace)r.outputColorSpace=THREE.SRGBColorSpace;
  r.shadowMap.type=THREE.PCFSoftShadowMap;
  r.domElement.style.cssText='width:100%;height:100%;display:block;touch-action:none;cursor:grab;background:#0a2242'; /* خلفية داكنة: أي مسح للوحة لا يظهر أبيض */
  el.appendChild(r.domElement); return r;
}
function lights(scene, ph){
  scene.environment=skyTexture();
  const sol=solarNow();
  const skyNight=new THREE.Color(0x0a1836),skyDusk=new THREE.Color(0xc97a5a),skyDay=new THREE.Color(0xb9719a);
  const sky=sol.elevation<0?skyNight.clone().lerp(skyDusk,Math.max(0,1+sol.elevation*2.2))
    :skyDusk.clone().lerp(skyDay,Math.min(1,sol.elevation*1.7));
  scene.background=sky;
  scene.fog=new THREE.Fog(sky.getHex(), 125, 330);
  scene.add(new THREE.HemisphereLight(ph==='night'?0x8fb4ff:0xb9c4ff, 0x4a3050,
    .92+sol.daylight*.3));
  const sun=new THREE.DirectionalLight(sol.elevation<.35?0xffb37a:0xffb46b,
    .5+sol.daylight*.92);
  sun.position.set(Math.cos(sol.sunAzimuth)*58,
    Math.max(9,Math.sin(sol.sunAzimuth)*58), 26); sun.castShadow=true;
  sun.shadow.mapSize.set(lowEnd?512:1024, lowEnd?512:1024);
  sun.shadow.camera.left=-55; sun.shadow.camera.right=55;
  sun.shadow.camera.top=55; sun.shadow.camera.bottom=-55; sun.shadow.camera.far=160;
  scene.add(sun); return sun;
}
function orbit(el, cam, target, dist, opts){
  opts=opts||{};
  const minDist=opts.minDist||24,maxDist=opts.maxDist||125;
  const minPol=opts.minPol??.34,maxPol=opts.maxPol??1.36;
  const home={az:opts.az??.62,pol:opts.pol??1.02,dist:dist||62,
    tx:target.x,ty:target.y,tz:target.z};
  const st={...home,touched:false,velAz:0,velPol:0,velPanX:0,velPanZ:0,dragging:false,street:false};
  if(opts.panOnly){/* قفل صلب: زاويتا كاميرا المدينة لا تتغيران أبدًا مهما حدث */
    const lockedAz=st.az,lockedPol=st.pol;
    Object.defineProperty(st,'az',{get:()=>lockedAz,set:()=>{},enumerable:true});
    Object.defineProperty(st,'pol',{get:()=>lockedPol,set:()=>{},enumerable:true});
  }
  let drag=null,downAt=0,downPos=null,moved=0;const pointers=new Map();
  const clampTarget=()=>{const lim=opts.panLimit||76;
    st.tx=Math.max(-lim,Math.min(lim,st.tx));
    st.tz=opts.panOnly?Math.max(opts.panZMin??-72,Math.min(opts.panZMax??42,st.tz))
      :Math.max(-lim,Math.min(lim,st.tz));};
  const panBy=(dx,dy)=>{
    if(!opts.pan)return;
    const scale=st.dist/520;
    const rightX=Math.cos(st.az),rightZ=-Math.sin(st.az);
    const fwdX=-Math.sin(st.az),fwdZ=-Math.cos(st.az);
    st.tx+=(-rightX*dx+fwdX*dy)*scale;
    st.tz+=(-rightZ*dx+fwdZ*dy)*scale;
    clampTarget();
  };
  el.addEventListener('pointerdown',e=>{
    pointers.set(e.pointerId,[e.clientX,e.clientY]);
    drag=[e.clientX,e.clientY];downPos=[e.clientX,e.clientY];downAt=performance.now();moved=0;
    st.touched=true;st.dragging=true;st.velAz=0;st.velPol=0;st.velPanX=0;st.velPanZ=0;
    try{el.setPointerCapture(e.pointerId);}catch(_){}
  });
  el.addEventListener('pointermove',e=>{
    if(!pointers.has(e.pointerId))return;
    const prev=pointers.get(e.pointerId);pointers.set(e.pointerId,[e.clientX,e.clientY]);
    if(downPos)moved=Math.max(moved,Math.hypot(e.clientX-downPos[0],e.clientY-downPos[1]));
    if(pointers.size===2){
      const pts=[...pointers.values()];
      const d=Math.hypot(pts[0][0]-pts[1][0],pts[0][1]-pts[1][1]);
      const mid=[(pts[0][0]+pts[1][0])/2,(pts[0][1]+pts[1][1])/2];
      if(st._pinch)st.dist=Math.max(minDist,Math.min(maxDist,st.dist*st._pinch/Math.max(1,d)));
      if(st._mid)panBy(mid[0]-st._mid[0],mid[1]-st._mid[1]);
      st._pinch=d;st._mid=mid;drag=[e.clientX,e.clientY];return;
    }
    if(!drag)return;
    const dx=e.clientX-drag[0],dy=e.clientY-drag[1];
    if(opts.panOnly){
      /* مدينة طولية: إصبع واحد سحب عرضًا وطولًا دون أي تدوير */
      const beforeX=st.tx,beforeZ=st.tz;
      panBy(dx,dy*.85);
      st.velPanX=st.tx-beforeX;st.velPanZ=st.tz-beforeZ;
    }
    else if(opts.pan&&(e.shiftKey||e.button===2||e.button===1))panBy(dx,dy);
    else{
      const dAz=-dx*.0062,dPol=-dy*.0052;
      st.az+=dAz;st.pol=Math.max(minPol,Math.min(maxPol,st.pol+dPol));
      st.velAz=dAz;st.velPol=dPol;
    }
    drag=[e.clientX,e.clientY];
  });
  const up=e=>{
    const wasTap=pointers.size===1&&moved<9&&performance.now()-downAt<480;
    pointers.delete(e.pointerId);st._pinch=null;st._mid=null;
    if(!pointers.size){drag=null;st.dragging=false;
      if(wasTap&&opts.onTap)opts.onTap(e.clientX,e.clientY,e);}
  };
  el.addEventListener('pointerup',up);el.addEventListener('pointercancel',up);
  el.addEventListener('contextmenu',e=>{if(opts.pan)e.preventDefault();});
  el.addEventListener('wheel',e=>{e.preventDefault();st.touched=true;
    st.dist=Math.max(minDist,Math.min(maxDist,st.dist*(e.deltaY>0?1.09:.92)));},{passive:false});
  st.reset=()=>{Object.assign(st,{...home,touched:false,velAz:0,velPol:0,street:false});};
  st.setStreet=()=>{st.street=false;st.velAz=0;st.velPol=0;
    if(opts.panOnly){st.az=home.az;st.pol=home.pol;}};
  st.setHome=(az,pol,dist)=>{home.az=az;home.pol=pol;if(dist)home.dist=dist;
    if(!st.touched){st.az=az;st.pol=pol;if(dist)st.dist=dist;}};
  st.apply=(t)=>{
    if(opts.panOnly){st.az=home.az;st.pol=home.pol;st.velAz=0;st.velPol=0;st.street=false;}
    if(!st.dragging){
      if(opts.panOnly&&(Math.abs(st.velPanX)>.004||Math.abs(st.velPanZ)>.004)){
        st.tx+=st.velPanX;st.tz+=st.velPanZ;clampTarget();
        st.velPanX*=.9;st.velPanZ*=.9;
      }else if(Math.abs(st.velAz)>.00012||Math.abs(st.velPol)>.00012){
        st.az+=st.velAz;st.pol=Math.max(minPol,Math.min(maxPol,st.pol+st.velPol));
        st.velAz*=.92;st.velPol*=.92;
      }else if(!opts.panOnly&&!st.touched&&!reduced&&opts.autoRotate!==false)st.az+=opts.autoSpeed??.0004;
    }
    cam.position.set(st.tx+st.dist*Math.sin(st.pol)*Math.sin(st.az),
      st.ty+st.dist*Math.cos(st.pol),st.tz+st.dist*Math.sin(st.pol)*Math.cos(st.az));
    cam.lookAt(st.tx,st.ty,st.tz);
  };
  return st;
}
function runLoop(view){
  let raf=0,last=performance.now(),visible=true,frames=0,fpsStart=performance.now();
  const io=new IntersectionObserver(en=>{visible=en[0].isIntersecting;},{threshold:.02});
  io.observe(view.el);
  view.renderer.domElement.addEventListener('webglcontextlost',e=>{e.preventDefault();view._ctxLost=true;
    /* 3.6.78 ببلاغ وليد (شاشة بيضاء أثناء عودة القوات ووجه حزين): فقدان
       سياق WebGL على الجوال قد لا يستعيده المتصفح أبدًا فتبقى اللوحة
       بيضاء؛ إن لم يُستعد خلال ثانية نعيد إنشاء العرض بلوحة جديدة */
    clearTimeout(view._ctxTimer);
    view._ctxTimer=setTimeout(()=>{if(view._ctxLost&&view._onContextLost){
      const now=Date.now();view._ctxRecoveries=(view._ctxRecoveries||[]).filter(t=>now-t<60000);
      if(view._ctxRecoveries.length<4){view._ctxRecoveries.push(now);
        try{view._onContextLost(view._ctxRecoveries);}catch(err){console.warn('ctx recover',err);}}}},900);});
  view.renderer.domElement.addEventListener('webglcontextrestored',()=>{view._ctxLost=false;visible=true;view._forceResize=true;
    clearTimeout(view._ctxTimer);
    view.sig=''; /* إعادة بناء المشهد بعد استعادة السياق فلا تبقى اللوحة بيضاء/فارغة */});
  const frame=(now)=>{
    raf=requestAnimationFrame(frame);
    const dt=Math.min(.05,(now-last)/1000); last=now;
    if(document.hidden)return;
    /* تعليق الهجوم: المشهد المخفي (تبويب آخر) كان يُرسم كل إطار مع المشهد
       الظاهر لأن عرضه صفر فيُستبدل بـ390 فيبدو «متغير الحجم» دائمًا؛
       مدينة كاملة بظلالها تُرسم خلف الكرة فتتجمّد الواجهة. المخفي لا يُرسم */
    if(!view.el.clientWidth||!view.el.clientHeight)return;
    if(view._ctxLost)return; /* السياق مفقود: لا رسم حتى يُستعاد ثم يُعاد البناء والرسم */
    /* لا شاشة بيضاء أثناء الضرب: تغيير حجم اللوحة يمسحها، فإن توقف
       الرسم لعدم الظهور بقيت بيضاء؛ نرسم دائمًا إطار تغيير الحجم */
    const _w0=view.el.clientWidth||390,_h0=view.el.clientHeight||300;
    const PR_=view.pr||PR; /* المدينة الجديدة لها دقتها حسب ملف جودتها */
    const _resized=view._forceResize||view.renderer.domElement.width!==Math.floor(_w0*PR_)
      ||view.renderer.domElement.height!==Math.floor(_h0*PR_);
    /* لوحة متصلة بالصفحة ولها حجم تُرسم دائمًا: حالة IO قديمة بعد فصل/
       إعادة إرفاق كانت تترك اللوحة الممسوحة بيضاء دون إعادة رسم */
    if(!visible&&!_resized&&!view.el.isConnected)return;
    if(view.world&&!visible&&!_resized&&view.world.loaded)return; /* المدينة خارج الشاشة (تمرير الصفحة): لا رسم ولا استهلاك بطارية */
    try{view.tick(dt,now/1000);}catch(e){console.warn('tick',e);}
    frames++; if(now-fpsStart>1000){measuredFps=Math.round(frames*1000/(now-fpsStart));
      frames=0;fpsStart=now;
      /* 3.6.72 ببلاغ وليد: لا تغيير دقة/ظلال أثناء مشهد الهجوم — تغيير
         الدقة يعيد تخصيص اللوحة ويمسحها لحظة ضرب المدينة فتبيضّ الشاشة */
      const _atkScene=(view.effects&&view.effects.length)||Date.now()<(view._attackUntil||0);
      /* 3.6.78: الدقة لا ترتفع تلقائيًا أبدًا — التذبذب صعودًا وهبوطًا كان
         يعيد تخصيص اللوحة كل ثانية حتى يفقد الجوال سياق WebGL وتبيضّ
         الشاشة أثناء عودة القوات؛ الهبوط فقط وبفاصل 8 ثوانٍ على الأقل */
      if(view.world)view.adapt(measuredFps,now);
      else if(!_atkScene&&qualityMode==='auto'&&measuredFps<24&&PR>1
        &&now-(view._prChangedAt||0)>8000){view._prChangedAt=now;
        PR=measuredFps<14?1:Math.max(1,PR-.35);
        view.renderer.setPixelRatio(PR);view.renderer.shadowMap.enabled=PR>1.1;}}
    const w=view.el.clientWidth||390,h=view.el.clientHeight||300;
    const _needSize=view.renderer.domElement.width!==Math.floor(w*PR_)
      ||view.renderer.domElement.height!==Math.floor(h*PR_);
    /* تغيير حجم اللوحة يمسحها: أثناء ضرب المدينة يُؤجَّل حتى ينتهي
       المشهد (اللوحة تتمدد CSS قليلًا ولا تبيضّ)، إلا الاستعادة القسرية */
    const _atkNow=(view.effects&&view.effects.length)||Date.now()<(view._attackUntil||0);
    if(view._forceResize||(_needSize&&!(_atkNow&&view._sizedOnce))){
      view._forceResize=false;view._sizedOnce=true;
      view.renderer.setSize(w,h,false);
      view.cam.aspect=w/h; view.cam.updateProjectionMatrix();
    }
    try{if(view.world)view.world.render();
      else view.renderer.render(view.scene,view.cam);}catch(e){console.warn('render',e);}
  };
  raf=requestAnimationFrame(frame);
  view.stop=()=>{cancelAnimationFrame(raf);io.disconnect();};
}
function disposeGroup(g){
  g.traverse(o=>{
    if(o.geometry)o.geometry.dispose();
    if(o.material){(Array.isArray(o.material)?o.material:[o.material]).forEach(m=>{
      /* أنسجة الكرة المشتركة لا تُحذف عند إعادة البناء: حذفها وإعادة رفعها
         مرارًا يضغط ذاكرة الرسوم ويساهم في فقدان السياق والشاشة البيضاء */
      const _shared=(typeof earthTextures!=='undefined'&&earthTextures._cache)?Object.values(earthTextures._cache):[];
      if(m.map&&!_shared.includes(m.map)&&!Object.values(_texCache).includes(m.map)&&!Object.values(_winTexCache).includes(m.map)&&!Object.values(_labelTexCache).includes(m.map))m.map.dispose(); m.dispose();});}
  });
}

/* ================= مشهد المدينة ================= */
let cityView=null;
function buildCity(view,c,labels){
  const scene=view.scene;
  while(scene.children.length){const o=scene.children.pop();disposeGroup(o);scene.remove(o);}
  const ph=phase(); lights(scene,ph);
  const night=ph==='night', dusk=ph==='dusk';
  const B=ty=>c.buildings.find(b=>b.type===ty)||{level:0,hp:0,maxHp:1};
  const lv=ty=>B(ty).level||0;
  const hp=ty=>{const b=B(ty);return b.level&&b.maxHp?Math.max(0,Math.min(1,b.hp/b.maxHp)):0;};
  const anim=view.anim=[]; const smokeAt=[]; swayCrowns=[];
  const themePal=THEME_PALETTES[c.theme]||THEME_PALETTES.dubai;
  const root=new THREE.Group(); scene.add(root);
  /* نمو المدينة مع مستوى القصر: قرية صغيرة مستوى 1 إلى عاصمة شاهقة مستوى 30 */
  const palaceLvGrowth=Math.max(1,lv('palace')||1);
  const growthStage=Math.min(5,Math.ceil(palaceLvGrowth/6));
  const cityRadius=54+growthStage*9;
  view.growthStage=growthStage;view.palaceLevel=palaceLvGrowth;

  // قبة سماء متدرجة واقعية
  const skyGeo=new THREE.SphereGeometry(210,24,14);
  const skyCols=[];const skyPos=skyGeo.attributes.position;
  const horizon=new THREE.Color(night?0x1b2c52:dusk?0xf2a56b:0xff9e6b);
  const zenith=new THREE.Color(night?0x050d24:dusk?0x3b4a7a:0x171c55);
  for(let i=0;i<skyPos.count;i++){
    const h=Math.max(0,Math.min(1,skyPos.getY(i)/210*.5+.5));
    const col=horizon.clone().lerp(zenith,Math.pow(h,1.35));
    skyCols.push(col.r,col.g,col.b);}
  skyGeo.setAttribute('color',new THREE.Float32BufferAttribute(skyCols,3));
  const skyDome=new THREE.Mesh(skyGeo,new THREE.MeshBasicMaterial(
    {vertexColors:true,side:THREE.BackSide,fog:false}));
  root.add(skyDome);
  // أرض بعشب إجرائي وطرق أسفلت وأرصفة ونهر وبحيرة وجسر مفصل
  const ground=new THREE.Mesh(new THREE.PlaneGeometry(240,180),
    texMat('grass',42,{color:night?0x5a7a5e:themePal.ground}));
  ground.rotation.x=-Math.PI/2; ground.receiveShadow=true; root.add(ground);
  const sand=new THREE.Mesh(new THREE.PlaneGeometry(240,13),texMat('sand',28));
  sand.rotation.x=-Math.PI/2;sand.position.set(0,.02,27);sand.receiveShadow=true;root.add(sand);
  const waterTex=procTexture('water',10).clone();waterTex.needsUpdate=true;
  const river=new THREE.Mesh(new THREE.PlaneGeometry(240,9.5),
    new THREE.MeshLambertMaterial({map:waterTex,color:night?0x7fb6d9:0xffffff,
      transparent:true,opacity:.96}));
  river.rotation.x=-Math.PI/2; river.position.set(0,.07,27); river.receiveShadow=true; root.add(river);
  const lakeTex=procTexture('water',5).clone();lakeTex.needsUpdate=true;
  const lake=new THREE.Mesh(new THREE.CircleGeometry(15,36),
    new THREE.MeshLambertMaterial({map:lakeTex,color:night?0x7fb6d9:0xffffff,
      transparent:true,opacity:.96}));
  lake.rotation.x=-Math.PI/2;lake.position.set(-46,.08,39);lake.scale.set(1.35,.62,1);
  lake.receiveShadow=true;root.add(lake);
  const lakeSand=new THREE.Mesh(new THREE.RingGeometry(14.4,16.4,36),texMat('sand',8));
  lakeSand.rotation.x=-Math.PI/2;lakeSand.position.set(-46,.045,39);
  lakeSand.scale.set(1.35,.62,1);root.add(lakeSand);
  const sparkles=[];
  for(let i=0;i<(lowEnd?16:34);i++){
    const sp=new THREE.Mesh(new THREE.PlaneGeometry(2.6,.22),
      new THREE.MeshBasicMaterial({color:0xeaf7ff,transparent:true,opacity:.35}));
    sp.rotation.x=-Math.PI/2;
    sp.position.set(-70+rnd(i*3)*140,.13,23.6+rnd(i*7)*6.8);
    root.add(sp);sparkles.push(sp);}
  anim.push((dt,t)=>{waterTex.offset.x=(t*.018)%1;waterTex.offset.y=Math.sin(t*.4)*.012;
    lakeTex.offset.x=(t*.011)%1;
    sparkles.forEach((sp,i)=>{sp.material.opacity=.16+Math.abs(Math.sin(t*1.7+i*1.3))*.5;
      sp.position.x+=dt*1.1;if(sp.position.x>74)sp.position.x=-74;});});
  const road=(w,d,x,z,rot)=>{
    const walk=box(rot?w+1.6:w,.06,rot?d:d+1.6,0x9aa5ad,x,.035,z,root);
    walk.material=texMat('stone',Math.max(2,Math.round(Math.max(w,d)/7)));
    walk.castShadow=false;
    const r=box(w,.09,d,0x263238,x,.06,z,root);
    r.material=texMat('asphalt',Math.max(2,Math.round(Math.max(w,d)/6)));
    r.castShadow=false;
    const n=Math.floor(Math.max(w,d)/4);
    for(let i=0;i<n;i++){const dash=box(rot?.24:2,.1,rot?2:.24,0xf8fafc,
      rot?x:x-w/2+3+i*4,.12,rot?z-d/2+3+i*4:z,root);dash.castShadow=false;}
    for(const side of[-1,1]){const edge=box(rot?.22:w,.1,rot?d:.22,0xf1c40f,
      rot?x+side*(w/2-.35):x,.12,rot?z:z+side*(d/2-.35),root);edge.castShadow=false;}};
  road(150,6,0,17); road(7,64,-24,-8); road(7,64,26,-8); road(120,5,0,-19);
  road(6,24,0,29,1);
  /* شوارع واسعة تربط الأحياء المتباعدة وتتوسع مع نمو المدينة */
  road(190,7,0,-34); road(8,92,-52,-12,1); road(8,92,54,-12,1);
  if(growthStage>=2)road(205,7,0,-48);
  if(growthStage>=3){road(9,120,-76,-8,1);road(9,120,78,-8,1);road(190,6,0,44);}
  if(growthStage>=4)road(220,7,0,-62);
  /* محور ملكي فخم: جسر وبحيرة في المقدمة، شارع واسع، درج، وقصر على مرتفع في آخر المدينة */
  road(10,58,0,-2,1);
  const palaceTerrace=cyl(31,36,3.2,0x8fae6a,0,1.6,-36,root,36);
  palaceTerrace.scale.z=.72;palaceTerrace.material=texMat('grass',10);
  const terraceStone=cyl(27,30,1.15,0xcbb083,0,3.35,-36,root,36);
  terraceStone.scale.z=.7;terraceStone.material=texMat('stone',8);
  for(let i=0;i<7;i++){
    const step=box(16-i*.7,.48,2.2,0xd9c9a3,0,.28+i*.48,-12.5-i*1.55,root);
    step.material=texMat('stone',4);
  }
  for(const sx of[-8.6,8.6]){
    const rail=box(.45,1.1,15,0xe7c46a,sx,2.2,-17,root);rail.rotation.x=.22;
    for(let i=0;i<5;i++)cyl(.16,.2,2.6,0xf3e2b3,sx,1.5+i*.42,-11.5-i*2.8,root,8);
  }
  for(let i=0;i<6;i++){
    const z=20-i*6.2;
    for(const sx of[-6.4,6.4]){
      cyl(.1,.13,4.8,0x334155,sx,2.4,z,root,8);
      const bulb=new THREE.Mesh(new THREE.SphereGeometry(.36,10,8),
        new THREE.MeshBasicMaterial({color:0x64748b}));
      bulb.position.set(sx,5,z);root.add(bulb);
      anim.push(()=>{bulb.material.color.setHex(solarNow().darkness>.42?0xffd97a:0x64748b);});
    }
    if(i%2===0){tree(root,-8.5,z-2,1.05,true);tree(root,8.5,z-2,1.05,true);}
  }
  const royalFountain=cyl(3.4,3.9,.7,0x9db4c8,0,.36,8,root,24);
  const royalWater=cyl(3,3,.2,0x2aa5d8,0,.78,8,root,24);
  const royalJet=new THREE.Mesh(new THREE.ConeGeometry(.7,4.4,14),
    new THREE.MeshLambertMaterial({color:0xbfe9ff,transparent:true,opacity:.78}));
  royalJet.position.set(0,2.8,8);root.add(royalJet);
  anim.push((dt,t)=>{royalJet.scale.y=1+Math.sin(t*3.2)*.15;});
  // بحيرة ثانية وقناة منسوجة في التخطيط يمينًا
  const lake2=new THREE.Mesh(new THREE.CircleGeometry(13,34),
    new THREE.MeshLambertMaterial({map:lakeTex,color:night?0x7fb6d9:0xffffff,transparent:true,opacity:.96}));
  lake2.rotation.x=-Math.PI/2;lake2.position.set(66,.08,45);lake2.scale.set(1.25,.58,1);root.add(lake2);
  const lake2Sand=new THREE.Mesh(new THREE.RingGeometry(12.4,14.3,34),texMat('sand',8));
  lake2Sand.rotation.x=-Math.PI/2;lake2Sand.position.set(66,.045,45);lake2Sand.scale.set(1.25,.58,1);root.add(lake2Sand);
  const canal=box(34,.12,4.6,0x1d7fb8,43,.1,39,root);canal.rotation.y=-.28;
  canal.material=new THREE.MeshLambertMaterial({color:0x1d7fb8,transparent:true,opacity:.9});
  // كوبري مفصل: سطح وأقواس وأعمدة وحواجز وإنارة
  const bridgeG=new THREE.Group();bridgeG.position.set(0,0,27);root.add(bridgeG);
  const deck=box(6.4,.55,17,0x8d7a5c,0,1.55,0,bridgeG);
  deck.material=texMat('stone',5);
  const deckRoad=box(5.2,.16,17,0x263238,0,1.9,0,bridgeG);
  deckRoad.material=texMat('asphalt',5);
  for(let i=0;i<5;i++)box(.24,.18,1.8,0xf8fafc,0,2.02,-6.4+i*3.2,bridgeG).castShadow=false;
  for(const zz of[-5.6,0,5.6]){
    const arch=new THREE.Mesh(new THREE.TorusGeometry(2.9,.42,9,22,Math.PI),
      texMat('stone',3));
    arch.position.set(0,.25,zz);arch.rotation.y=Math.PI/2;arch.castShadow=true;bridgeG.add(arch);
    for(const xx of[-2.7,2.7])cyl(.48,.62,2.3,0xa87f3d,xx,.55,zz,bridgeG,10);
  }
  for(const xx of[-3.05,3.05]){
    box(.22,.75,17,0xb8c6d4,xx,2.45,0,bridgeG);
    for(let i=0;i<7;i++)cyl(.09,.09,1.05,0x64748b,xx,2.35,-7.5+i*2.5,bridgeG,7);
  }
  const bridgeLamps=[];
  for(const zz of[-6.8,0,6.8])for(const xx of[-2.85,2.85]){
    cyl(.08,.1,3.1,0x334155,xx,3.4,zz,bridgeG,7);
    const bulb=new THREE.Mesh(new THREE.SphereGeometry(.34,10,8),
      new THREE.MeshBasicMaterial({color:0x64748b}));
    bulb.position.set(xx,5.1,zz);bridgeG.add(bulb);bridgeLamps.push(bulb);
    const halo=new THREE.Mesh(new THREE.SphereGeometry(.85,12,9),
      new THREE.MeshBasicMaterial({color:0xffd97a,transparent:true,opacity:0}));
    halo.position.copy(bulb.position);bridgeG.add(halo);bridgeLamps.push(halo);
  }
  const bridgeCar=new THREE.Group();
  box(1.65,.72,3.5,0x2471a3,0,.62,0,bridgeCar);
  box(1.45,.66,1.85,0x1d4e79,0,1.28,-.15,bridgeCar);
  for(const xx of[-.82,.82])for(const zz of[-1.18,1.18]){
    const w=cyl(.37,.37,.22,0x111827,xx,.37,zz,bridgeCar,10);w.rotation.z=Math.PI/2;}
  bridgeCar.position.set(-1.35,1.98,18);root.add(bridgeCar);
  anim.push((dt,t)=>{const d=solarNow().darkness;
    bridgeLamps.forEach((b,i)=>{if(b.material.transparent)b.material.opacity=d>.42?.2:0;
      else b.material.color.setHex(d>.42?0xffd97a:0x64748b);});
    bridgeCar.position.z-=dt*6.2;
    bridgeCar.position.y=1.98+Math.max(0,1-Math.abs(bridgeCar.position.z-27)/9)*.35;
    if(bridgeCar.position.z<15)bridgeCar.position.z=40;});
  for(let i=0;i<9;i++){
    const x=-72+i*18, h=17+rnd(i+4)*15;
    const m=new THREE.Mesh(new THREE.ConeGeometry(13+rnd(i)*7,h,6),
      texMat('rock',3,{color:night?0x8fa3bd:0xffffff}));
    m.position.set(x,h/2-1,-52-rnd(i+9)*10); root.add(m);
    const snow=new THREE.Mesh(new THREE.ConeGeometry(4.4,h*.3,6),mat(0xf8fafc));
    snow.position.set(x,h*.86-1,m.position.z); root.add(snow);
  }
  if(night){const pts=[];for(let i=0;i<260;i++)pts.push((rnd(i)-.5)*220,34+rnd(i+9)*55,-70-rnd(i+3)*50);
    const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(pts,3));
    root.add(new THREE.Points(geo,new THREE.PointsMaterial({color:0xffffff,size:.55,transparent:true,opacity:Math.max(0,solarNow().darkness-.25)})));}
  const orb=new THREE.Mesh(new THREE.SphereGeometry(night?3.2:4.2,20,16),
    new THREE.MeshBasicMaterial({color:night?0xf8fafc:dusk?0xfb923c:0xfde68a}));
  const sol=solarNow();
  orb.position.set(night?-48:Math.cos(sol.sunAzimuth)*66,
    night?38:Math.max(8,Math.sin(sol.sunAzimuth)*52),-72); root.add(orb);
  const clouds=[];
  for(let i=0;i<(lowEnd?4:7);i++){const cl=new THREE.Group();
    for(let j=0;j<4;j++){const s=new THREE.Mesh(new THREE.SphereGeometry(2.6+rnd(i+j)*1.8,10,8),
      new THREE.MeshLambertMaterial({color:dusk?0xf7c8a8:0xffffff,transparent:true,opacity:night?.34:.86}));
      s.position.set(j*3-4.5,rnd(j+i)*.8,rnd(i-j)*2);s.scale.y=.42;cl.add(s);}
    cl.position.set(-62+i*19,31+rnd(i+2)*9,-44+rnd(i)*18);root.add(cl);clouds.push(cl);}
  anim.push((dt,t)=>{clouds.forEach((cl,i)=>{cl.position.x+=dt*(.35+i*.05);
    if(cl.position.x>82)cl.position.x=-82;});});

  const lit=.14+solarNow().darkness*.72;
  /* أبراج احترافية متنوعة: متدرجة/ملتوية/مدببة/زجاجية على طراز دبي،
     بقاعدة ومدخل وأعمدة وزعانف وتيجان وإضاءة، لا صناديق متشابهة. */
  const tower=(x,z,w,d,h,palette,ty,seed)=>{
    if(!lv(ty))return null;
    const g=new THREE.Group();g.position.set(x,0,z);root.add(g);
    const n=Math.abs(Math.floor(seed||0)),R=Math.min(w,d)/2,map=heritageFacade(n);
    const face=new THREE.MeshStandardMaterial({map,emissive:0xffffff,emissiveMap:map,emissiveIntensity:.42,roughness:.25,metalness:.35});
    const gold=mat(0xf2c14e,{shininess:100});
    const part=(geo,m,py)=>{const o=new THREE.Mesh(geo,m);o.position.y=py;o.castShadow=true;g.add(o);return o;};
    cyl(R*1.35,R*1.5,1.6,0xf6f1e6,0,.8,0,g,8);
    let y=1.6;const tiers=h>24?4:3,th=(h-1.6)/tiers;
    for(let i=0;i<tiers;i++){const r=R*1.15*(1-i*.19);
      part(new THREE.CylinderGeometry(r*.86,r,th,8),face,y+th/2);y+=th;
      part(new THREE.CylinderGeometry(r*.98,r*.98,.35,8),gold,y);}
    part(new THREE.ConeGeometry(R*.55,R*3.2,8),gold,y+R*1.6);
    part(new THREE.OctahedronGeometry(R*.34),new THREE.MeshBasicMaterial({color:0xbff6ff}),y+R*3.5);
    glow(g,0x8fe8ff,R*3,0,y+R*3.5,0);
    if(hp(ty)<.55)smokeAt.push([x,y+1,z,hp(ty)]);
    return g;
  };
  const label=(text,x,y,z,s)=>{if(!text)return;const sp=labelSprite(text,(s||9.5)*1.75);
    sp.position.set(x,y,z);root.add(sp);};

  // قصر الملك الزجاجي المضيء — قصر ملكي حديث فخم بواجهات زجاج عاكسة وإنارات
  if(lv('palace')){
    const palaceStyle=c.palace?.style||'arabic';
    const palaceGlassTint={arabic:'#0e7c86',modern:'#2563eb',future:'#7c3aed',coastal:'#0891b2'}[palaceStyle]||'#0e7c86';
    const palaceAccent={arabic:0x0f766e,modern:0x2563eb,future:0xa21caf,coastal:0x0891b2}[palaceStyle]||0x0f766e;
    const PL=Math.min(30,lv('palace')), pStage=Math.min(5,Math.ceil(PL/6));
    const g=new THREE.Group();g.position.set(0,3.85,-36);
    const palaceScale=.9+PL*.013;g.scale.setScalar(palaceScale);root.add(g);
    const glassTex=palaceGlassTexture(palaceGlassTint,solarNow().darkness,PL);
    const glassMat=new THREE.MeshPhongMaterial({map:glassTex,shininess:110,specular:0xcfefff,
      emissive:0x000000});
    const goldMat=new THREE.MeshPhongMaterial({color:0xd9a441,shininess:95,specular:0xffe9a8});
    const marbleMat=texMat('stone',4,{color:0xf5ecd7});
    const glowMats=[];
    const glowMat=(color)=>{const m=new THREE.MeshBasicMaterial({color,transparent:true,opacity:.55});
      glowMats.push(m);return m;};
    const warmGlow=glowMat(0xffc46b), coolGlow=glowMat(0x8fe3ff);
    anim.push(()=>{const d=solarNow().darkness;
      glowMats.forEach(m=>{m.opacity=.28+d*.72;});
      glassMat.emissive.setRGB(d*.30,d*.17,d*.045);});
    // قاعدة رخامية متدرجة ودرج ملكي واسع بسجاد أحمر
    const podium=cyl(17.5,19.5,1.6,0xe9dcc0,0,.8,0,g,40);podium.scale.z=.72;podium.material=marbleMat;
    const podium2=cyl(15,16.5,1.3,0xf3e8cf,0,2.2,0,g,40);podium2.scale.z=.72;podium2.material=marbleMat;
    const ringTrim=new THREE.Mesh(new THREE.TorusGeometry(16.2,.22,10,64),goldMat);
    ringTrim.rotation.x=Math.PI/2;ringTrim.scale.y=.72;ringTrim.position.y=2.9;g.add(ringTrim);
    for(let i=0;i<6;i++){
      const st=box(11-i*.8,.42,1.7,0xe9dcc0,0,.24+i*.42,12.6-i*1.25,g);st.material=marbleMat;
      const carpet=box(3.6,.1,1.75,0x9f1239,0,.5+i*.42,12.6-i*1.25,g);carpet.castShadow=false;
    }
    for(const sx of[-5.9,5.9])for(let i=0;i<4;i++){
      cyl(.14,.18,2.6,0xd9a441,sx-i*.32,1.5+i*.42,12.2-i*1.7,g,8);
      const orbL=new THREE.Mesh(new THREE.SphereGeometry(.34,12,9),warmGlow);
      orbL.position.set(sx-i*.32,3.05+i*.42,12.2-i*1.7);g.add(orbL);
    }
    // البرج المركزي المنحني: طبقات زجاجية متضيقة بحلقات ذهبية مضيئة
    const towerH=15+PL*1.05;
    const tiers=5+Math.min(3,pStage);
    for(let i=0;i<tiers;i++){
      const t0=i/tiers, segH=towerH/tiers+.1;
      const rB=7.6*(1-t0*.42), rT=7.6*(1-(i+1)/tiers*.42);
      const seg=new THREE.Mesh(new THREE.CylinderGeometry(rT,rB,segH,28,1,false),glassMat);
      seg.scale.z=.78;seg.position.y=2.85+towerH*t0+segH/2;
      seg.castShadow=true;seg.receiveShadow=true;g.add(seg);
      const ring=new THREE.Mesh(new THREE.TorusGeometry(rB+.14,.17,9,44),
        i%2?goldMat:warmGlow);
      ring.rotation.x=Math.PI/2;ring.scale.y=.78;ring.position.y=2.85+towerH*t0;g.add(ring);
    }
    // أعمدة ضوئية عمودية على الواجهة الأمامية
    for(let i=-2;i<=2;i++){
      const strip=box(.3,towerH*.94,.3,0xffc46b,i*2.55,2.85+towerH/2,5.35-Math.abs(i)*.55,g);
      strip.material=warmGlow;strip.castShadow=false;
    }
    const crownY=2.85+towerH;
    // قبة زجاجية بأضلاع ذهبية وقلب مضيء
    const domeR=4.9;
    const domeInner=new THREE.Mesh(new THREE.SphereGeometry(domeR*.8,24,14,0,Math.PI*2,0,Math.PI/2),warmGlow);
    domeInner.position.y=crownY;g.add(domeInner);
    const dome=new THREE.Mesh(new THREE.SphereGeometry(domeR,32,18,0,Math.PI*2,0,Math.PI/2),
      new THREE.MeshPhongMaterial({color:new THREE.Color(palaceGlassTint),transparent:true,opacity:.52,
        shininess:130,specular:0xffffff,side:THREE.DoubleSide}));
    dome.position.y=crownY;dome.castShadow=true;g.add(dome);
    for(let i=0;i<12;i++){
      const rib=new THREE.Mesh(new THREE.TorusGeometry(domeR+.06,.1,7,26,Math.PI/2),goldMat);
      rib.position.y=crownY;rib.rotation.y=i/12*Math.PI*2;g.add(rib);
    }
    for(let i=1;i<=3;i++){
      const rr=domeR*Math.cos(i*.42), yy=crownY+domeR*Math.sin(i*.42);
      const lat=new THREE.Mesh(new THREE.TorusGeometry(rr,.08,7,40),goldMat);
      lat.rotation.x=Math.PI/2;lat.position.y=yy;g.add(lat);
    }
    cyl(.1,.14,4.8,0xd9a441,0,crownY+domeR+2.1,0,g,8);
    const crownOrb=new THREE.Mesh(new THREE.SphereGeometry(.62,16,12),warmGlow);
    crownOrb.position.y=crownY+domeR+3.1;g.add(crownOrb);
    const flag=box(3.6,1.8,.08,new THREE.Color(c.color||'#2471a3').getHex(),1.95,crownY+domeR+4.15,0,g);
    anim.push((dt,t)=>{flag.rotation.y=Math.sin(t*3.2)*.28;
      crownOrb.scale.setScalar(1+Math.sin(t*2.4)*.12);});
    // أجنحة زجاجية منحنية يمينًا ويسارًا تتسع مع المراحل
    for(const sx of[-1,1]){
      const wingW=8.5+pStage*1.1, wingH=8.5+pStage*1.7;
      const wing=new THREE.Group();wing.position.set(sx*(10.5+pStage*.7),2.85,1.2);
      wing.rotation.y=-sx*.22;g.add(wing);
      for(let i=0;i<3;i++){
        const seg=new THREE.Mesh(new THREE.CylinderGeometry(wingW/2*(1-(i+1)*.09),wingW/2*(1-i*.09),wingH/3+.08,24),glassMat);
        seg.scale.z=.66;seg.position.y=wingH/6+i*wingH/3;seg.castShadow=true;wing.add(seg);
        const ring=new THREE.Mesh(new THREE.TorusGeometry(wingW/2*(1-i*.09)+.12,.14,8,40),warmGlow);
        ring.rotation.x=Math.PI/2;ring.scale.y=.66;ring.position.y=i*wingH/3;wing.add(ring);
      }
      const wDome=new THREE.Mesh(new THREE.SphereGeometry(wingW*.34,24,13,0,Math.PI*2,0,Math.PI/2),
        new THREE.MeshPhongMaterial({color:new THREE.Color(palaceGlassTint),transparent:true,opacity:.55,
          shininess:120,specular:0xffffff,side:THREE.DoubleSide}));
      wDome.position.y=wingH;wDome.castShadow=true;wing.add(wDome);
      const wCore=new THREE.Mesh(new THREE.SphereGeometry(wingW*.26,18,11,0,Math.PI*2,0,Math.PI/2),warmGlow);
      wCore.position.y=wingH;wing.add(wCore);
      for(let i=0;i<8;i++){
        const rib=new THREE.Mesh(new THREE.TorusGeometry(wingW*.34+.05,.07,6,20,Math.PI/2),goldMat);
        rib.position.y=wingH;rib.rotation.y=i/8*Math.PI*2;wing.add(rib);
      }
      cyl(.07,.1,3,0xd9a441,0,wingH+wingW*.34+1.3,0,wing,7);
      const wFlag=box(1.9,.95,.07,new THREE.Color(c.color||'#2471a3').getHex(),1.05,wingH+wingW*.34+2.2,0,wing);
      anim.push((dt,t)=>{wFlag.rotation.y=Math.sin(t*3+sx)*.3;});
    }
    // رواق أعمدة ذهبية وبوابة زجاجية مقوسة مضيئة
    for(let i=0;i<8;i++){
      const cx=-8.75+i*2.5;
      cyl(.34,.42,7.6,0xf3e2b3,cx,6.6,7.6-Math.abs(i-3.5)*.32,g,12);
      const cap=box(1.05,.5,1.05,0xd9a441,cx,10.6,7.6-Math.abs(i-3.5)*.32,g);
      const lamp=new THREE.Mesh(new THREE.SphereGeometry(.3,10,8),warmGlow);
      lamp.position.set(cx,9.9,8.15-Math.abs(i-3.5)*.32);g.add(lamp);
    }
    const entablature=box(20.5,.85,1.5,0xd9a441,0,11.15,7.05,g);
    const entGlow=box(20.5,.22,.24,0xffc46b,0,10.62,7.85,g);entGlow.material=warmGlow;
    const gateGlass=new THREE.Mesh(new THREE.CylinderGeometry(3.4,3.4,7.8,24,1,false,Math.PI*.08,Math.PI*.84),
      new THREE.MeshPhongMaterial({color:0x9fe8ff,transparent:true,opacity:.5,shininess:130,
        specular:0xffffff,side:THREE.DoubleSide,emissive:0x442a08}));
    gateGlass.position.set(0,6.7,4.6);g.add(gateGlass);
    const gateArch=new THREE.Mesh(new THREE.TorusGeometry(3.55,.3,10,32,Math.PI),goldMat);
    gateArch.position.set(0,10.55,7.9);g.add(gateArch);
    const gateLight=new THREE.PointLight(0xffb45e,1.15,34);gateLight.position.set(0,7,11);g.add(gateLight);
    const domeLight=new THREE.PointLight(0xffc46b,.9,42);domeLight.position.set(0,crownY+3,6);g.add(domeLight);
    anim.push(()=>{const d=solarNow().darkness;
      gateLight.intensity=.25+d*1.5;domeLight.intensity=.15+d*1.25;});
    // سور زجاجي منخفض بأعمدة ذهبية وبوابة حدائق بدل الأسوار الحجرية
    const wallX=17+pStage*1.5, wallZ=12.5+pStage*1.05;
    const fenceGlass=new THREE.MeshPhongMaterial({color:0xaee9ff,transparent:true,opacity:.34,
      shininess:110,specular:0xffffff,side:THREE.DoubleSide});
    const mkFence=(w,d,x,z)=>{
      const panel=box(w,2.5,d,0xaee9ff,x,1.65,z,g);panel.material=fenceGlass;panel.castShadow=false;
      const rail=box(w==.18?.34:w,.24,d==.18?.34:d,0xd9a441,x,3.02,z,g);
      const n=Math.max(3,Math.round(Math.max(w,d)/4.2));
      for(let i=0;i<=n;i++){const t=i/n;
        cyl(.17,.22,3.3,0xd9a441,w>d?x-w/2+t*w:x,1.65,d>w?z-d/2+t*d:z,g,9);
        const ball=new THREE.Mesh(new THREE.SphereGeometry(.3,10,8),warmGlow);
        ball.position.set(w>d?x-w/2+t*w:x,3.55,d>w?z-d/2+t*d:z);g.add(ball);}
    };
    mkFence(wallX*2,.18,0,-wallZ);mkFence(.18,wallZ*2,-wallX,0);mkFence(.18,wallZ*2,wallX,0);
    mkFence(wallX-3.6,.18,-(wallX+3.6)/2,wallZ);mkFence(wallX-3.6,.18,(wallX+3.6)/2,wallZ);
    for(const gx of[-4.3,4.3]){
      cyl(.55,.7,6.4,0xf3e2b3,gx,3.2,wallZ,g,14);
      const gDome=new THREE.Mesh(new THREE.SphereGeometry(1.25,18,11,0,Math.PI*2,0,Math.PI/2),
        new THREE.MeshPhongMaterial({color:new THREE.Color(palaceGlassTint),transparent:true,opacity:.6,shininess:120,specular:0xffffff}));
      gDome.position.set(gx,6.4,wallZ);g.add(gDome);
      const gOrb=new THREE.Mesh(new THREE.SphereGeometry(.4,12,9),warmGlow);
      gOrb.position.set(gx,7.95,wallZ);g.add(gOrb);
    }
    const mainArch=new THREE.Mesh(new THREE.TorusGeometry(4.3,.36,10,36,Math.PI),goldMat);
    mainArch.position.set(0,6.35,wallZ);g.add(mainArch);
    const archGlow=new THREE.Mesh(new THREE.TorusGeometry(3.85,.14,8,36,Math.PI),warmGlow);
    archGlow.position.set(0,6.35,wallZ+.25);g.add(archGlow);
    // أبراج زجاجية ركنية نحيلة بإضاءة
    for(const [tx,tz] of [[-wallX,-wallZ],[wallX,-wallZ],[-wallX,wallZ],[wallX,wallZ]]){
      const th=10+pStage*2.3;
      const tw=new THREE.Mesh(new THREE.CylinderGeometry(1.25,1.85,th,18),glassMat);
      tw.position.set(tx,th/2,tz);tw.castShadow=true;g.add(tw);
      for(let i=1;i<=3;i++){
        const ring=new THREE.Mesh(new THREE.TorusGeometry(1.85-(i*.16)+.1,.1,7,26),warmGlow);
        ring.rotation.x=Math.PI/2;ring.position.set(tx,th*i/3.4,tz);g.add(ring);
      }
      const spire=new THREE.Mesh(new THREE.ConeGeometry(1.55,4.6+pStage*.5,18),
        new THREE.MeshPhongMaterial({color:new THREE.Color(palaceGlassTint),transparent:true,opacity:.68,shininess:125,specular:0xffffff}));
      spire.position.set(tx,th+2.2+pStage*.25,tz);spire.castShadow=true;g.add(spire);
      const orb=new THREE.Mesh(new THREE.SphereGeometry(.42,12,9),warmGlow);
      orb.position.set(tx,th+4.8+pStage*.5,tz);g.add(orb);
      const twFlag=box(1.7,.85,.07,new THREE.Color(c.color||'#2471a3').getHex(),tx+.95,th+5.6+pStage*.5,tz,g);
      anim.push((dt,t)=>{twFlag.rotation.y=Math.sin(t*3+tx)*.3;});
    }
    if(pStage>=2){ // بحيرة عاكسة حول القصر وجسر مضيء
      const moat=cyl(wallX+5,wallX+5,.24,0x1d7fb8,0,.12,0,g,44);
      moat.scale.z=(wallZ+5)/(wallX+5);
      moat.material=new THREE.MeshPhongMaterial({color:0x1479b8,transparent:true,opacity:.82,shininess:140,specular:0xbfe9ff});
      const inner=cyl(wallX+1.5,wallX+1.5,.3,0x7fae5a,0,.15,0,g,44);
      inner.scale.z=(wallZ+1.5)/(wallX+1.5);
      const bridge=box(5.2,.5,9.5,0xe9dcc0,0,.48,wallZ+4.4,g);bridge.material=marbleMat;
      for(const bx of[-2.45,2.45]){
        const rail=box(.3,.28,9.5,0xd9a441,bx,1.35,wallZ+4.4,g);
        for(let i=0;i<4;i++){
          cyl(.11,.14,1.25,0xd9a441,bx,.85,wallZ+1+i*2.3,g,8);
          const ball=new THREE.Mesh(new THREE.SphereGeometry(.27,10,8),warmGlow);
          ball.position.set(bx,1.72,wallZ+1+i*2.3);g.add(ball);
        }
      }
    }
    // رايات ملونة على الواجهة وتماثيل حراسة ذهبية
    for(let i=0;i<5;i++){
      const banner=box(1.15,3.6,.08,i%2?palaceAccent:new THREE.Color(c.color||'#2471a3').getHex(),
        -6+i*3,8.6,7.95,g);
      anim.push((dt,t)=>{banner.rotation.y=Math.sin(t*2.6+i)*.16;});
    }
    for(const sx of[-3.6,3.6]){
      box(1.1,1.4,2.2,0xe9dcc0,sx,.9,wallZ+2.4,g);
      const head=new THREE.Mesh(new THREE.SphereGeometry(.6,14,10),goldMat);
      head.position.set(sx,2.05,wallZ+3.1);head.castShadow=true;g.add(head);
      box(.16,3.9,.16,0xd9a441,sx+(sx<0?-.85:.85),2.35,wallZ+2.4,g);
      const spear=new THREE.Mesh(new THREE.ConeGeometry(.3,.95,10),goldMat);
      spear.position.set(sx+(sx<0?-.85:.85),4.75,wallZ+2.4);g.add(spear);
    }
    if(hp('palace')<.55)smokeAt.push([0,crownY+6,-36,hp('palace')]);
    // حديقة ونافورة مضيئة ومهبط مروحية
    const fountain=cyl(2.7,3.1,.6,0xe9dcc0,0,.3,16.5,g,24);fountain.material=marbleMat;
    const fWater=cyl(2.35,2.35,.18,0x2aa5d8,0,.66,16.5,g,24);
    fWater.material=new THREE.MeshPhongMaterial({color:0x2aa5d8,transparent:true,opacity:.9,shininess:140,specular:0xffffff,emissive:0x0a2e44});
    const jetWater=new THREE.Mesh(new THREE.ConeGeometry(.6,3.8,14),
      new THREE.MeshLambertMaterial({color:0xbfe9ff,transparent:true,opacity:.78}));
    jetWater.position.set(0,2.5,16.5);g.add(jetWater);
    for(let i=0;i<8;i++){
      const a=i/8*Math.PI*2;
      const sideJet=new THREE.Mesh(new THREE.ConeGeometry(.22,1.9,9),
        new THREE.MeshLambertMaterial({color:0xd8f4ff,transparent:true,opacity:.65}));
      sideJet.position.set(Math.cos(a)*1.7,1.55,16.5+Math.sin(a)*1.7);
      sideJet.rotation.z=Math.cos(a)*.55;sideJet.rotation.x=-Math.sin(a)*.55;g.add(sideJet);
      const fl=new THREE.Mesh(new THREE.SphereGeometry(.2,9,7),i%2?warmGlow:coolGlow);
      fl.position.set(Math.cos(a)*2.75,.85,16.5+Math.sin(a)*2.75);g.add(fl);
    }
    anim.push((dt,t)=>{jetWater.scale.y=1+Math.sin(t*3.4)*.16;
      fWater.position.y=.66+Math.sin(t*2.2)*.04;});
    for(const x of[-9,-5,5,9])tree(g,x,15.5,1.1,x%9===0);
    for(const [tx,tz] of [[-14,9],[14,9],[-14,-7],[14,-7]])tree(g,tx,tz,1.15,true);
    const helipad=cyl(3.4,3.4,.22,0x334155,14.5,.12,8,g,26);
    box(.28,.06,2.4,0xfacc15,14.5,.27,8,g);box(1.5,.06,.28,0xfacc15,14.5,.27,8,g);
    /* مجمع قصر واسع فخم: ساحة احتفالات وأحواش وحدائق وطريق موكب ملكي */
    const plaza=cyl(24,25,.32,0xe9dcc0,0,.16,20,g,44);
    plaza.scale.z=.58;plaza.material=marbleMat;
    const plazaRing=new THREE.Mesh(new THREE.TorusGeometry(22.5,.3,10,72),goldMat);
    plazaRing.rotation.x=Math.PI/2;plazaRing.scale.y=.58;plazaRing.position.set(0,.36,20);g.add(plazaRing);
    const plazaGlow=new THREE.Mesh(new THREE.TorusGeometry(19,.16,8,64),warmGlow);
    plazaGlow.rotation.x=Math.PI/2;plazaGlow.scale.y=.58;plazaGlow.position.set(0,.4,20);g.add(plazaGlow);
    // أحواش جانبية: حدائق هندسية ونوافير وأشجار مصفوفة
    for(const sx of[-1,1]){
      const court=box(15,.3,17,0x4c8a3e,sx*24,.15,6,g);court.material=texMat('grass',6);
      const courtEdge=box(15.6,.42,17.6,0xd9a441,sx*24,.1,6,g);courtEdge.material=goldMat;
      for(let i=0;i<4;i++)for(let j=0;j<3;j++){
        const hx=sx*24-5.4+i*3.6,hz=.5+j*5.2;
        const hedge=new THREE.Mesh(new THREE.SphereGeometry(1.25,12,9),mat(i%2?0x2e7d32:0x1e5631));
        hedge.scale.y=.72;hedge.position.set(hx,.95,hz);hedge.castShadow=true;g.add(hedge);
        if((i+j)%2===0){
          const fl=new THREE.Mesh(new THREE.SphereGeometry(.3,9,7),warmGlow);
          fl.position.set(hx,1.95,hz);g.add(fl);
        }
      }
      const cf=cyl(2.1,2.4,.55,0xe9dcc0,sx*24,.3,6,g,22);cf.material=marbleMat;
      const cw=cyl(1.8,1.8,.16,0x2aa5d8,sx*24,.62,6,g,22);
      cw.material=new THREE.MeshPhongMaterial({color:0x2aa5d8,transparent:true,opacity:.9,shininess:140,specular:0xffffff});
      const cj=new THREE.Mesh(new THREE.ConeGeometry(.45,2.9,12),
        new THREE.MeshLambertMaterial({color:0xbfe9ff,transparent:true,opacity:.75}));
      cj.position.set(sx*24,2.1,6);g.add(cj);
      anim.push((dt,t)=>{cj.scale.y=1+Math.sin(t*3.1+sx)*.15;});
      for(const [tx,tz] of [[-6.5,-6.5],[6.5,-6.5],[-6.5,6.5],[6.5,6.5]])
        tree(g,sx*24+tx,6+tz,1.2,true);
      // بوابة حوش جانبية
      for(const gx of[-2.6,2.6]){
        cyl(.4,.5,4.6,0xf3e2b3,sx*24+gx,2.3,15.2,g,12);
        const orb=new THREE.Mesh(new THREE.SphereGeometry(.42,12,9),warmGlow);
        orb.position.set(sx*24+gx,5,15.2);g.add(orb);
      }
      const cArch=new THREE.Mesh(new THREE.TorusGeometry(2.6,.26,9,28,Math.PI),goldMat);
      cArch.position.set(sx*24,4.55,15.2);g.add(cArch);
    }
    // طريق موكب ملكي واسع من الساحة إلى البوابة بسجاد وأعلام وحرس
    const avenue=box(9,.22,26,0x334155,0,.2,27,g);avenue.material=texMat('asphalt',8);
    const avenueCarpet=box(3.4,.1,26,0x9f1239,0,.34,27,g);avenueCarpet.castShadow=false;
    for(const sx of[-4.7,4.7]){
      const trim=box(.4,.3,26,0xd9a441,sx,.28,27,g);trim.material=goldMat;
      for(let i=0;i<5;i++){
        const fz=16+i*5.4;
        cyl(.09,.12,6.4,0xe8eef4,sx,3.2,fz,g,8);
        const pFlag=box(2.1,1.15,.07,i%2?palaceAccent:new THREE.Color(c.color||'#2471a3').getHex(),
          sx+(sx<0?-1.1:1.1),5.7,fz,g);
        anim.push((dt,t)=>{pFlag.rotation.y=Math.sin(t*3+i+sx)*.3;});
        const lamp=new THREE.Mesh(new THREE.SphereGeometry(.36,11,8),warmGlow);
        lamp.position.set(sx,6.65,fz);g.add(lamp);
        // حرس ملكي مصطف على جانبي الموكب
        const guard=personMesh(0x7f1d1d);
        guard.position.set(sx*.82,0,fz+1.6);guard.scale.setScalar(1.25);
        guard.rotation.y=sx<0?Math.PI/2:-Math.PI/2;g.add(guard);
        const spear=box(.07,3.1,.07,0xd9a441,sx*.82+(sx<0?.45:-.45),1.9,fz+1.6,g);
      }
    }
    // موكب ملكي متحرك: سيارة ملكية ومرافقة
    const motorcade=new THREE.Group();g.add(motorcade);
    const royalCar=new THREE.Group();motorcade.add(royalCar);
    box(2.1,.85,5.2,0x111827,0,.75,0,royalCar);
    const carGlass=box(1.85,.8,2.9,0x9fe8ff,0,1.5,-.2,royalCar);
    carGlass.material=new THREE.MeshPhongMaterial({color:0x9fe8ff,transparent:true,opacity:.75,shininess:130,specular:0xffffff});
    box(2.2,.22,5.3,0xd9a441,0,.34,0,royalCar);
    const carFlag=box(1.15,.62,.06,new THREE.Color(c.color||'#2471a3').getHex(),.62,2.35,1.9,royalCar);
    cyl(.05,.05,1.1,0xd9a441,0,2.1,1.9,royalCar,6);
    for(const wx of[-1.02,1.02])for(const wz of[-1.75,1.75]){
      const wh=cyl(.46,.46,.26,0x0b1220,wx,.46,wz,royalCar,14);wh.rotation.z=Math.PI/2;
      const hub=cyl(.2,.2,.28,0xd9a441,wx,.46,wz,royalCar,10);hub.rotation.z=Math.PI/2;
    }
    const headlight=new THREE.Mesh(new THREE.SphereGeometry(.2,10,8),warmGlow);
    headlight.position.set(-.7,.85,2.65);royalCar.add(headlight);
    const headlight2=headlight.clone();headlight2.position.x=.7;royalCar.add(headlight2);
    for(const off of[-6.4,6.4]){
      const escort=new THREE.Group();escort.position.z=off;motorcade.add(escort);
      box(1.9,.8,4.4,0x1f2937,0,.72,0,escort);
      box(1.65,.72,2.3,0x164e63,0,1.42,-.15,escort);
      for(const wx of[-.92,.92])for(const wz of[-1.45,1.45]){
        const wh=cyl(.42,.42,.24,0x0b1220,wx,.42,wz,escort,12);wh.rotation.z=Math.PI/2;
      }
      const beacon=new THREE.Mesh(new THREE.SphereGeometry(.24,10,8),coolGlow);
      beacon.position.set(0,1.95,0);escort.add(beacon);
    }
    anim.push((dt,t)=>{
      const u=(t*.045)%1;
      motorcade.position.z=40-u*27;
      motorcade.position.x=Math.sin(u*Math.PI*2)*.4;
      carFlag.rotation.y=Math.sin(t*4)*.3;
    });
    label(labels.palace,0,crownY+domeR+10+PL*.35,-36,12);
  }
  // أبراج سكنية زجاجية
  const resH=15+Math.min(30,lv('residential'))*1.65; // تنمو الأبراج حتى مستوى 30
  tower(-25,-13,7,7,resH-5,themePal.towers[0],'residential',17);
  tower(-35,-16,8,8,resH,themePal.towers[1],'residential',23);
  tower(-16,-18,6.5,6.5,resH-8,themePal.towers[2],'residential',29);
  if(lv('residential'))label(labels.residential,-26,resH+6,-15,10.5);
  /* أفق أبراج حديثة على طراز دبي ينمو مع القصر/السكني: برج أيقوني شاهق عند المستويات العليا */
  const skylineLv=Math.max(lv('palace'),lv('residential'));
  if(skylineLv>=5){
    const iconH=26+skylineLv*2.1;
    const icon=tower(-46,-27,5.2,5.2,iconH,['#bae6fd','#0284c7','#0c2d48'],'residential',41);
    const spire=new THREE.Mesh(new THREE.ConeGeometry(1.5,10+skylineLv*.35,10),mat(0x93c5fd));
    spire.position.set(-46,iconH+7+skylineLv*.17,-27);spire.castShadow=true;root.add(spire);
    tower(34,-27,6,6,20+skylineLv*1.25,['#fde68a','#d97706','#451a03'],'residential',43);
    if(skylineLv>=12)tower(-58,-22,5.6,5.6,22+skylineLv*1.35,['#ddd6fe','#7c3aed','#2e1065'],'residential',47);
    if(skylineLv>=20)tower(47,-23,5.4,5.4,24+skylineLv*1.45,['#a7f3d0','#059669','#022c22'],'residential',53);
  }
  /* أحياء خارجية تنمو عددًا وارتفاعًا مع كل مستوى قصر حتى 30 */
  const districtSlots=[];
  for(const dx of[-86,-73,-60,-47,-34,34,47,60,73,86])districtSlots.push([dx,-46-(Math.abs(dx)%3)*3]);
  for(let i=0;i<7;i++){districtSlots.push([-68,-30+i*9]);districtSlots.push([70,-30+i*9]);}
  for(let i=0;i<6;i++){districtSlots.push([-72+i*7,45]);districtSlots.push([46+i*7,45]);}
  const districtCount=Math.min(districtSlots.length,5+palaceLvGrowth);
  for(let i=0;i<districtCount;i++){
    const [dx,dz]=districtSlots[i];
    const villa=palaceLvGrowth<7&&i%2===0;
    const dh=villa?4.5+rnd(i*3)*2:9+growthStage*3.2+rnd(i*7)*(7+growthStage*3);
    const dw=villa?6.5:4.6+rnd(i*5)*2.4;
    const palette=themePal.towers[i%themePal.towers.length];
    const tex=windowTexture(palette,lit,300+i*17);
    const side=new THREE.MeshPhongMaterial({map:tex,shininess:58,specular:0x9fd8ff});
    const bld=new THREE.Mesh(new THREE.BoxGeometry(dw,dh,dw),
      [side,side,mat(0x334155),mat(0x334155),side,side]);
    bld.position.set(dx,dh/2,dz);bld.rotation.y=(rnd(i*11)-.5)*.35;
    bld.castShadow=true;bld.receiveShadow=true;root.add(bld);
    if(villa){
      const roof=new THREE.Mesh(new THREE.ConeGeometry(dw*.78,2.6,4),mat(0x9a3412));
      roof.position.set(dx,dh+1.3,dz);roof.rotation.y=Math.PI/4+bld.rotation.y;
      roof.castShadow=true;root.add(roof);
    }else if(i%3===0){
      const sp=new THREE.Mesh(new THREE.ConeGeometry(dw*.3,4.5+growthStage,10),mat(0x93c5fd));
      sp.position.set(dx,dh+2.2+growthStage*.5,dz);sp.castShadow=true;root.add(sp);
    }else{
      box(dw+.5,.4,dw+.5,i%2?0xd9a441:0x0f766e,dx,dh+.2,dz,root);
    }
    if(i%4===0)tree(root,dx+dw*.8,dz+3.4,.9,i%8===0);
  }
  // ميادين وحدائق ومصابيح شوارع تزيد مع النمو
  for(let i=0;i<growthStage+2;i++){
    const px=-62+i*26,pz=i%2?-27:11;
    const plaza=cyl(5.2,5.2,.16,0xcbb083,px,.09,pz,root,24);plaza.material=texMat('stone',4);
    cyl(1.5,1.8,.55,0x9db4c8,px,.35,pz,root,16);
    const fw=cyl(1.25,1.25,.16,0x2aa5d8,px,.68,pz,root,16);
  }
  /* محطات وقود عصرية: مظلة ومضخات ولافتة وسيارات، مرتبطة بمخزون الوقود */
  const fuelStation=new THREE.Group();fuelStation.position.set(23,0,10.5);root.add(fuelStation);
  const fsBase=box(13,.28,8.5,0x9aa5ad,0,.14,0,fuelStation);fsBase.material=texMat('stone',4);
  box(6.5,3.4,4.6,0xf8fafc,-3.2,1.95,-1.4,fuelStation);
  box(6.7,.55,4.8,0xdc2626,-3.2,3.9,-1.4,fuelStation);
  box(4.8,1.7,.22,0x164e63,-3.2,2.15,.98,fuelStation);
  const canopy=box(8.6,.42,6.4,0xdc2626,2.7,4.65,.7,fuelStation);
  box(8.8,.3,6.6,0xf8fafc,2.7,4.38,.7,fuelStation);
  for(const [cx,cz] of [[-.8,-1.8],[6.2,-1.8],[-.8,3.2],[6.2,3.2]])
    cyl(.2,.24,4.4,0xe2e8f0,cx,2.2,cz,fuelStation,10);
  for(let i=0;i<3;i++){
    box(.95,1.65,.72,0xf1f5f9,.4+i*2.35,.95,.7,fuelStation);
    box(.68,.62,.08,0x0ea5e9,.4+i*2.35,1.32,1.1,fuelStation);
    box(.16,.72,.16,0x111827,.95+i*2.35,.82,1.02,fuelStation);
  }
  cyl(.18,.22,6.8,0x334155,6.7,3.4,-3.4,fuelStation,10);
  const fsSign=box(2.7,1.7,.24,0xf59e0b,6.7,7.1,-3.4,fuelStation);
  fsSign.material=new THREE.MeshBasicMaterial({color:night?0xffd97a:0xf59e0b});
  const fsCar=new THREE.Group();fsCar.position.set(2.6,0,2.9);fuelStation.add(fsCar);
  box(3.5,.72,1.65,0x2563eb,0,.62,0,fsCar);box(1.85,.66,1.45,0x164e63,-.15,1.26,0,fsCar);
  for(const wx of[-1.15,1.15])for(const wz of[-.84,.84]){
    const wh=cyl(.38,.38,.22,0x111827,wx,.38,wz,fsCar,10);wh.rotation.x=Math.PI/2;}
  label(labels.fuel,23,10.5,10.5,8.5);
  tower(14,-16,6,6,13+lv('hospital')*1.1,['#e0f2fe','#38bdf8','#075985'],'hospital',83);
  if(lv('hospital')){box(2.4,2.4,.25,0xffffff,14,16+lv('hospital')*1.1,-12.8,root);
    box(.62,1.8,.3,0xdc2626,14,16+lv('hospital')*1.1,-12.65,root);
    box(1.8,.62,.3,0xdc2626,14,16+lv('hospital')*1.1,-12.65,root);}
  // سوق
  if(lv('market')){const g=new THREE.Group();g.position.set(15,0,-2);root.add(g);
    box(13,5.5,9,0xb45309,0,2.75,0,g);
    for(let i=0;i<4;i++){const aw=new THREE.Mesh(new THREE.ConeGeometry(2.5,1.7,4),
      mat(i%2?0xc0392b:0xe67e22));aw.position.set(-4.8+i*3.2,6.4,3.6);aw.rotation.y=Math.PI/4;
      aw.castShadow=true;g.add(aw);}
    const sign=new THREE.Mesh(new THREE.SphereGeometry(1.15,14,10),
      new THREE.MeshBasicMaterial({color:0xf1c40f}));sign.position.set(0,8.2,0);g.add(sign);
    if(hp('market')<.55)smokeAt.push([15,7,-2,hp('market')]);
    const marketDome=new THREE.Mesh(new THREE.SphereGeometry(4.7,22,12,0,Math.PI*2,0,Math.PI/2),
      new THREE.MeshPhongMaterial({color:0x2dd4bf,shininess:80,specular:0xffffff,transparent:true,opacity:.9}));
    marketDome.position.set(0,5.5,0);marketDome.castShadow=true;g.add(marketDome);
    for(let i=0;i<5;i++){const a=new THREE.Mesh(new THREE.TorusGeometry(1.05,.16,7,16,Math.PI),mat(0xf3e2b3));
      a.position.set(-5+i*2.5,2.5,4.62);g.add(a);
      box(1.55,2.5,.16,night?0xffd97a:0x164e63,-5+i*2.5,1.25,4.56,g)
        .material=new THREE.MeshBasicMaterial({color:night?0xffd97a:0x2b6ea8});}
    box(7.5,1.15,.3,0x7c2d12,0,6.15,4.72,g);
    label(labels.market,15,13,-2,8.5);}
  // كهرباء: أبراج تبريد وبخار
  if(lv('power')){const g=new THREE.Group();g.position.set(31,0,-12);root.add(g);
    for(const x of[-4,3.5]){const ct=cyl(2.5,3.7,11+lv('power')*.5,0x9fb2c3,x,(11+lv('power')*.5)/2,0,g,18);
      const steam=new THREE.Mesh(new THREE.SphereGeometry(1.9,10,8),
        new THREE.MeshLambertMaterial({color:0xe2e8f0,transparent:true,opacity:.5}));
      steam.position.set(x,12.6+lv('power')*.5,0);g.add(steam);
      anim.push((dt,t)=>{steam.position.y=12.6+lv('power')*.5+Math.sin(t*1.4+x)*.7;
        steam.scale.setScalar(1+Math.sin(t*1.1+x)*.22);});}
    box(8,4,7,0x475569,9,2,1,g);
    for(const px of[-11,15]){
      for(const lx of[-1.5,1.5]){const leg=box(.28,10,.28,0x475569,px+lx,5,-5,g);leg.rotation.z=lx>0?.16:-.16;}
      box(5.6,.3,.3,0x475569,px,9.6,-5,g);box(4.4,.3,.3,0x475569,px,7.8,-5,g);
    }
    const wireMat=new THREE.LineBasicMaterial({color:0x1f2937,transparent:true,opacity:.75});
    for(const wy of[9.6,7.8])for(const wz of[-5.7,-4.3]){
      const pts=[];for(let i=0;i<=16;i++){const t=i/16;
        pts.push(new THREE.Vector3(-11+t*26,wy-Math.sin(t*Math.PI)*1.25,wz));}
      g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts),wireMat));
    }
    label(labels.power,31,18.5,-12,9.5);}
  // مصنع دبابات ومداخن
  if(lv('tank_factory')){const g=new THREE.Group();g.position.set(45,0,-4);root.add(g);
    box(14+Math.min(10,lv('tank_factory')*.35),5.5+Math.min(6,lv('tank_factory')*.22),10,0x8a4a1d,0,2.75+Math.min(3,lv('tank_factory')*.11),0,g);
    const roof=box(14.6,.6,10.6,0x7f1d1d,0,5.8,0,g);
    for(const x of[-4,2,...(lv('tank_factory')>=10?[7]:[]),...(lv('tank_factory')>=20?[-8]:[])]){cyl(1,1.25,10+Math.min(12,lv('tank_factory')*.4),0x9a3412,x,10+Math.min(6,lv('tank_factory')*.2),-2,g,12);
      const sm=new THREE.Mesh(new THREE.SphereGeometry(1.6,10,8),
        new THREE.MeshLambertMaterial({color:0x64748b,transparent:true,opacity:.48}));
      sm.position.set(x,16,-2);g.add(sm);
      anim.push((dt,t)=>{sm.position.y=16+Math.sin(t*1.2+x)*1.1;sm.position.x=x+Math.sin(t*.7)*.8;});}
    for(let i=0;i<4;i++){const saw=box(3.4,.35,10.4,0x64748b,-5.4+i*3.6,6.35,0,g);saw.rotation.z=.34;}
    box(6.8,4.4,.28,0x334155,0,2.2,5.14,g);
    for(let i=0;i<5;i++)box(6.8,.16,.32,0x94a3b8,0,.7+i*.85,5.2,g);
    const displayTank=tankMesh();displayTank.position.set(8.6,0,6.8);displayTank.rotation.y=-.5;g.add(displayTank);
    cyl(.24,.3,11,0xd97706,-8.5,5.5,4.5,g,9);
    const craneArm=box(9,.35,.35,0xd97706,-4.4,10.8,4.5,g);craneArm.rotation.z=-.08;
    box(.14,3.8,.14,0x334155,-.4,8.8,4.5,g);box(1.5,1.1,1.5,0x7c2d12,-.4,6.5,4.5,g);
    label(labels.factory,45,20,-4,10);}
  // ثكنات ودفاع جوي رادار
  if(lv('barracks')){box(12,4.6,8,0x4d7c0f,58,2.3,-13,root);
    box(9,3.6,6,0x5b8a1d,58,1.8,-22,root);
    const parade=box(15,.14,7,0xcbb083,58,.08,-6.5,root);parade.material=texMat('stone',5);
    cyl(.09,.11,8.5,0xe2e8f0,52,4.25,-6.5,root,8);
    const bFlag=box(2.8,1.45,.08,new THREE.Color(c.color||'#2471a3').getHex(),53.5,7.7,-6.5,root);
    anim.push((dt,t)=>{bFlag.rotation.y=Math.sin(t*3.1)*.24;});
    for(let i=0;i<6;i++)box(1.15,1.7,.16,night?0xffd97a:0x164e63,53.5+i*1.8,2.7,-8.9,root)
      .material=new THREE.MeshBasicMaterial({color:night?0xffd97a:0x2b6ea8});
    const rf=new THREE.Mesh(new THREE.ConeGeometry(8.6,3,4),mat(0x365314));
    rf.position.set(58,6.1,-13);rf.rotation.y=Math.PI/4;rf.scale.z=.72;rf.castShadow=true;root.add(rf);}
  if(lv('air_defense')){cyl(.5,1.5,7,0x475569,58,3.5,-2,root,10);
    const dish=new THREE.Group();dish.position.set(58,7.6,-2);root.add(dish);
    const d=new THREE.Mesh(new THREE.SphereGeometry(2.7,16,8,0,Math.PI*2,0,Math.PI/2.6),
      new THREE.MeshLambertMaterial({color:0x7dd3fc,side:THREE.DoubleSide}));
    d.rotation.x=Math.PI/2.4;dish.add(d);
    anim.push((dt)=>{dish.rotation.y+=dt*.9;});
    const launcher=new THREE.Group();launcher.position.set(52,0,2.5);launcher.rotation.y=-.55;root.add(launcher);
    box(3.8,.8,2.2,0x365314,0,.65,0,launcher);
    for(let i=0;i<4;i++){const tube=cyl(.3,.36,4.8,0x475569,-.8+(i%2)*1.6,2.25,-.55+Math.floor(i/2)*1.1,launcher,10);
      tube.rotation.z=-.82;}
    label(labels.airDef,58,13,-2,9);}
  // رادارات القطاعات الأربعة حول المدينة: أبراج وأطباق دوّارة وحلقات كشف
  /* الرادارات في أركان المدينة الأربعة: شمالي غربي، شرقي شمالي، غربي جنوبي، جنوبي شرقي */
  const radarSpots={radar_north:[-64,-60],radar_east:[64,-60],
    radar_west:[-64,42],radar_south:[64,42]};
  view.alarmBeacons=[];
  for(const [ty,[rx,rz]] of Object.entries(radarSpots)){
    const level=lv(ty);
    const pad=cyl(3.4,3.8,.35,level?0x475569:0x6b7a6a,rx,.18,rz,root,8);
    pad.material=texMat('stone',2,{transparent:!level,opacity:level?1:.55});
    if(!level){
      const ghost=new THREE.Mesh(new THREE.TorusGeometry(3.1,.09,7,36),
        new THREE.MeshBasicMaterial({color:0x9db4c8,transparent:true,opacity:.4}));
      ghost.rotation.x=Math.PI/2;ghost.position.set(rx,.45,rz);root.add(ghost);
      label((labels[ty]||labels.radar)+' 🔒',rx,5,rz,8);
      continue;
    }
    const h=8+level*1.25;
    cyl(.55,1.35,h,0x5b6b7d,rx,h/2,rz,root,10);
    box(3.4,1.5,3,0x334155,rx,.95,rz,root);
    const dishG=new THREE.Group();dishG.position.set(rx,h+.7,rz);root.add(dishG);
    const dish=new THREE.Mesh(new THREE.SphereGeometry(2.35+level*.16,18,10,0,Math.PI*2,0,Math.PI/2.55),
      new THREE.MeshLambertMaterial({color:0xbfe3f7,side:THREE.DoubleSide}));
    dish.rotation.x=Math.PI/2.35;dish.castShadow=true;dishG.add(dish);
    const feed=cyl(.06,.06,2.2,0x334155,0,.75,.9,dishG,6);feed.rotation.x=1.05;
    const beacon=new THREE.Mesh(new THREE.SphereGeometry(.34,10,8),
      new THREE.MeshBasicMaterial({color:0x22c55e}));
    beacon.position.set(rx,h+2.25,rz);root.add(beacon);view.alarmBeacons.push(beacon);
    const ring=new THREE.Mesh(new THREE.TorusGeometry(4.2+level*.75,.1,7,44),
      new THREE.MeshBasicMaterial({color:0x38bdf8,transparent:true,opacity:.55}));
    ring.rotation.x=Math.PI/2;ring.position.set(rx,.5,rz);root.add(ring);
    anim.push((dt,t)=>{dishG.rotation.y+=dt*(.75+level*.08);
      const pulse=1+Math.sin(t*2.1+rx)*.14;ring.scale.set(pulse,pulse,1);
      ring.material.opacity=.3+Math.abs(Math.sin(t*2.1+rx))*.4;
      beacon.material.color.setHex(view.alarm
        ?(Math.sin(t*9)>0?0xff2222:0x7f1d1d):0x22c55e);});
    if(hp(ty)<.55)smokeAt.push([rx,h+1,rz,hp(ty)]);
    label((labels[ty]||labels.radar)+' ⭐'+level,rx,h+4.6,rz,8.5);
  }
  // آبار نفط بمضخات متحركة وخزانات
  if(lv('oil')){const pumps=[];
    for(const x of[-56,-47]){const g=new THREE.Group();g.position.set(x,0,2);root.add(g);
      const leg1=box(.42,7,.42,0x334155,-1.6,3.5,0,g);leg1.rotation.z=.24;
      const leg2=box(.42,7,.42,0x334155,1.6,3.5,0,g);leg2.rotation.z=-.24;
      const arm=new THREE.Group();arm.position.y=7;g.add(arm);
      box(8.4,.55,.55,0x7c2d12,0,0,0,arm);
      box(1.1,1.7,.8,0x431407,4.2,-.7,0,arm);pumps.push(arm);}
    anim.push((dt,t)=>pumps.forEach((a,i)=>{a.rotation.z=Math.sin(t*2.1+i*1.7)*.17;}));
    for(const x of[-58,-50])cyl(2.7,2.7,4.6,0xb8c6d4,x,2.3,10,root,18);
    for(const px of[-56,-47]){const pipe=cyl(.28,.28,8,0x94a3b8,px,1.1,6,root,10);pipe.rotation.x=Math.PI/2;}
    cyl(.32,.48,12,0x7c2d12,-61,6,8,root,10);
    const flare=new THREE.Mesh(new THREE.ConeGeometry(.85,3.2,12),
      new THREE.MeshBasicMaterial({color:0xff8a1e,transparent:true,opacity:.95}));
    flare.position.set(-61,13.4,8);root.add(flare);
    anim.push((dt,t)=>{flare.scale.set(1+Math.sin(t*11)*.16,1+Math.sin(t*13)*.24,1);});
    label(labels.oil,-52,14.5,4,9.5);}
  // صواريخ على منصات
  const siloMissiles=[];
  if(lv('missile_silo')){
    const owned=(c.army||[]).filter(a=>a.branch==='missile'&&a.count>0);
    const show=owned.length?owned.slice(0,4):[{unit:'missile',visual:'missile'}];
    show.forEach((a,i)=>{const x=-64+i*6.2;
      box(4.6,.7,4.6,0x475569,x,.35,13,root);
      const m=missileMesh(a.visual||a.unit);
      m.position.set(x,3.25,13);m.scale.setScalar(a.unit==='minuteman'?.82:1);
      root.add(m);siloMissiles.push(m);
      const fl=m.getObjectByName('flame'),core=m.getObjectByName('flameCore'),
            li=m.getObjectByName('flameLight');
      if(fl)fl.visible=false;if(core)core.visible=false;if(li)li.intensity=0;});
    label(labels.missiles,-55.5,10.5,13,9);}
  view.siloMissiles=siloMissiles;
  // مخازن ومياه ومزارع
  if(lv('missile_storage')||lv('equipment_storage')){
    box(11,3.6,7,0x8a8378,34,1.8,7,root);
    const r1=cyl(3.6,3.6,11,0x78716c,34,3.6,7,root,14);r1.rotation.z=Math.PI/2;r1.scale.y=1;
    box(9,3.2,6.5,0x6b655c,46,1.6,8,root);
    for(let i=0;i<6;i++)box(3.2,1.45,1.7,[0xdc2626,0x2563eb,0x059669][i%3],
      31+(i%3)*3.6,.78+(i>2?1.5:0),12.8,root);
    box(5.6,3,.24,0x334155,34,1.55,10.62,root);
    for(let i=0;i<4;i++)box(5.6,.14,.28,0x94a3b8,34,.55+i*.72,10.68,root);
    box(1.5,1.15,2.3,0xf59e0b,42.5,.72,12.6,root); // رافعة مخزن
    box(.16,2.8,.16,0x334155,42.5,1.8,13.85,root);
    label(labels.storage,40,9.5,7.5,8.5);}
  if(lv('water')){for(const x of[-18,-14.5]){const l=box(.4,8,.4,0x64748b,x,4,6,root);l.rotation.z=x<-16?.18:-.18;}
    const tank=new THREE.Mesh(new THREE.SphereGeometry(3.1,16,12),mat(0x2b7fb8));
    tank.position.set(-16.2,9.4,6);tank.scale.y=.78;tank.castShadow=true;root.add(tank);}
  if(lv('farms')){for(let i=0;i<6;i++)box(4.6,.16,13,i%2?0x65a30d:0x4d7c0f,-66+i*5,.1,8,root);
    label(labels.farms,-53,3.4,2,8);}
  // مطار: مدرج وبرج وطائرة
  if(lv('military_airport')||lv('civil_airport')){
    const runway=box(52,.12,8,0x2b3440,34,.08,21.5,root);runway.castShadow=false;
    for(let i=0;i<9;i++)box(3,.16,.5,0xf8fafc,13+i*5.4,.16,21.5,root).castShadow=false;
    for(const zz of[18.1,24.9])box(52,.14,.34,0xf8fafc,34,.15,zz,root).castShadow=false;
    for(let i=0;i<6;i++)box(2.6,.15,.55,0xf1c40f,11.5,0.16,19.2+i*.92,root).castShadow=false;
    const hangar=box(13,4.6,9,0x5b6b7d,52,2.3,13.5,root);
    const hangarRoof=cyl(4.6,4.6,13,0x475569,52,4.6,13.5,root,16);
    hangarRoof.rotation.z=Math.PI/2;hangarRoof.scale.y=1;
    for(let i=0;i<9;i++){const lamp=new THREE.Mesh(new THREE.SphereGeometry(.3,8,6),
      new THREE.MeshBasicMaterial({color:0xfde68a}));
      lamp.position.set(10+i*6,.45,17.8);root.add(lamp);}
    cyl(1.15,1.5,10,0x9fb2c3,58,5,13,root,12);
    box(4.2,2,4.2,0x164e63,58,11,13,root);
    const ownedAir=(c.army||[]).filter(a=>a.branch==='air'&&a.count>0)
      .sort((a,b)=>b.power-a.power);
    if(lv('military_airport')){
      /* صف مقاتلات مسلحة + مروحية أباتشي على ساحة المطار الحربي */
      const types=[ownedAir[0]?.visual||'fighter','rafale','fighter'];
      types.forEach((tp,i)=>{const p=jet(0x5d6d7e,tp==='helicopter'?'fighter':tp);
        p.position.set(20+i*9,1.25,21.5);p.rotation.y=.14;p.scale.setScalar(1.4);root.add(p);});
      const heli=heliMesh();heli.position.set(50,1.6,21.5);heli.rotation.y=-.3;
      heli.scale.setScalar(1.25);root.add(heli);
      if(heli.userData.rotor)anim.push(dt=>{heli.userData.rotor.rotation.y+=dt*9;});
      label(labels.airport,40,9.5,21,8.5);
    }else{
      const parked=civilJet(new THREE.Color(c.color||'#2471a3').getHex());
      parked.position.set(32,1.2,21.5);parked.rotation.y=.15;parked.scale.setScalar(1.3);root.add(parked);
      label(labels.airport,40,8.5,21,8.5);
    }
  }
  /* منشآت الموارد: منجم حديد ومصفاة وغاز وبلاستيك وغذاء، مميزة الشكل وقابلة للمس */
  const resourcePlant=(type,x,z,labelText,build)=>{
    const level=lv(type);
    const pad=cyl(5.4,5.8,.32,level?0x8d9aa8:0x6b7a6a,x,.16,z,root,8);
    pad.material=texMat('stone',3,{transparent:!level,opacity:level?1:.5});
    if(!level)return;
    const g=new THREE.Group();g.position.set(x,0,z);root.add(g);build(g,level);
    label(labelText,x,13+level*.5,z,8);
    if(hp(type)<.55)smokeAt.push([x,10,z,hp(type)]);
  };
  resourcePlant('iron_mine',-64,-20,labels.iron,(g,level)=>{
    const hill=new THREE.Mesh(new THREE.ConeGeometry(5.6,7+level*.5,7),texMat('rock',3));
    hill.position.set(-1.5,(7+level*.5)/2,-1);hill.castShadow=true;g.add(hill);
    box(3.4,2.8,.4,0x1f2937,-1.5,1.5,2.7,g);
    const belt=box(8,.35,1.1,0x475569,2.8,3.4,1.8,g);belt.rotation.z=-.32;
    for(let i=0;i<4;i++)box(1.15,.8,1.15,0x7c4a21,4.6,1.2+i*.82,2.6,g);
    cyl(.5,.7,8+level*.4,0x9a3412,3.8,4+level*.2,-2.4,g,12);
  });
  resourcePlant('oil_refinery',-66,17,labels.refinery,(g,level)=>{
    for(const tx of[-3.4,0,3.4])cyl(1.55,1.55,5.5,0xd7e0ea,tx,2.75,2.2,g,18);
    for(const tx of[-2.6,2.6]){cyl(.75,1,10+level*.6,0x9fb2c3,tx,5+level*.3,-2.2,g,14);
      for(let i=0;i<4;i++){const ring=new THREE.Mesh(new THREE.TorusGeometry(1.02,.09,7,20),mat(0xd97706));
        ring.rotation.x=Math.PI/2;ring.position.set(tx,2.4+i*2.2,-2.2);g.add(ring);}}
    const pipe=cyl(.3,.3,8.5,0x94a3b8,0,6.8,-.4,g,10);pipe.rotation.z=Math.PI/2;
    const flare=new THREE.Mesh(new THREE.ConeGeometry(.65,2.6,12),
      new THREE.MeshBasicMaterial({color:0xff8a1e,transparent:true,opacity:.95}));
    flare.position.set(4.8,11+level*.5,-3);g.add(flare);
    cyl(.22,.34,10+level*.5,0x7c2d12,4.8,5+level*.25,-3,g,9);
    anim.push((dt,t)=>{flare.scale.y=1+Math.sin(t*12)*.22;});
  });
  resourcePlant('gas_plant',65,8,labels.gas,(g,level)=>{
    for(const tx of[-3,0,3]){
      const sphere=new THREE.Mesh(new THREE.SphereGeometry(2.15,20,14),
        new THREE.MeshPhongMaterial({color:0xe8eef4,shininess:65,specular:0xffffff}));
      sphere.position.set(tx,3.1,-1);sphere.castShadow=true;g.add(sphere);
      for(const lx of[-1.2,1.2])cyl(.14,.18,2.4,0x64748b,tx+lx,1.2,-1,g,7);
    }
    box(7.5,3.2,3.6,0x33566e,0,1.6,3,g);
    cyl(.42,.58,9+level*.5,0x0f766e,4.6,4.5+level*.25,2.6,g,12);
  });
  resourcePlant('plastic_factory',67,-25,labels.plastic,(g,level)=>{
    box(9,4.6,6.5,0x155e75,0,2.3,0,g);
    const roof=cyl(3.4,3.4,9,0x0e7490,0,4.6,0,g,16);roof.rotation.z=Math.PI/2;
    for(let i=0;i<5;i++){
      const tank=cyl(.85,.85,3.8,[0x22d3ee,0xf472b6,0xa3e635,0xfacc15,0x818cf8][i],
        -3.6+i*1.8,1.9,4.4,g,14);
    }
    cyl(.55,.75,8+level*.4,0x67e8f9,-4.2,4+level*.2,-2.6,g,12);
  });
  resourcePlant('food_factory',-39,10,labels.food,(g,level)=>{
    box(9.5,4.2,6.5,0xb45309,0,2.1,0,g);
    const roof=new THREE.Mesh(new THREE.ConeGeometry(6.4,3,4),mat(0x92400e));
    roof.position.y=5.7;roof.rotation.y=Math.PI/4;roof.scale.z=.72;roof.castShadow=true;g.add(roof);
    for(const tx of[-3.2,3.2]){cyl(1.25,1.45,7+level*.35,0xe8dcc0,tx,3.5+level*.17,3.6,g,16);
      const cap=new THREE.Mesh(new THREE.ConeGeometry(1.55,1.7,14),mat(0xd97706));
      cap.position.set(tx,7.8+level*.35,3.6);g.add(cap);}
    box(5.8,1.25,.28,0xf59e0b,0,3.2,3.4,g);
  });
  // أشجار ونخيل وحديقة
  const treeSpots=[[-66,-16],[-24,9],[-8,8],[9,7],[22,10],[54,10],[66,4],[-40,12],[2,-24],[38,-24],[-58,-22],[64,-22]];
  treeSpots.forEach(([x,z],i)=>tree(root,x,z,.9+(i%3)*.28,i%3===0));
  // حديقة بممرات ومقاعد ومصابيح قرب البحيرة
  const gardenPath=box(30,.08,2.2,0xcbb083,-42,.06,31.5,root);
  gardenPath.material=texMat('stone',7);gardenPath.castShadow=false;
  for(let i=0;i<4;i++){const bx=-54+i*8;
    box(2.6,.18,.75,0x8a5a33,bx,.62,30.2,root);
    box(2.6,.65,.16,0x8a5a33,bx,1.02,29.9,root);
    cyl(.08,.1,3.4,0x334155,bx+3.4,1.7,30.4,root,7);
    const gb=new THREE.Mesh(new THREE.SphereGeometry(.3,10,8),
      new THREE.MeshBasicMaterial({color:0x64748b}));
    gb.position.set(bx+3.4,3.6,30.4);root.add(gb);
    anim.push(()=>{gb.material.color.setHex(solarNow().darkness>.42?0xffd97a:0x64748b);});
    tree(root,bx+1.8,33.4,1.05,i%2===0);}
  anim.push((dt,t)=>{swayCrowns.forEach(({crown,ph})=>{
    crown.rotation.z=Math.sin(t*1.35+ph)*.045;
    crown.rotation.x=Math.cos(t*1.1+ph)*.03;});});
  for(let i=0;i<(lowEnd?14:30);i++)tree(root,-70+rnd(i+21)*140,-30+rnd(i+41)*12,.7+rnd(i)*.7);
  // سيارات ودبابات متحركة
  const cars=[];
  [[0xe11d48,15.2,7],[0x2563eb,18.8,-6],[0xf59e0b,15.2,3.4]].forEach(([col,z,sp],i)=>{
    const g=new THREE.Group();
    box(3.4,.75,1.6,col,0,.62,0,g);box(1.8,.68,1.45,col,-.15,1.28,0,g);
    for(const x of[-1.15,1.15])for(const zz of[-.82,.82]){
      const w=cyl(.38,.38,.22,0x111827,x,.38,zz,g,10);w.rotation.x=Math.PI/2;}
    if(night||dusk){const hl=new THREE.Mesh(new THREE.SphereGeometry(.22,8,6),
      new THREE.MeshBasicMaterial({color:0xffe082}));hl.position.set(1.78,.66,0);g.add(hl);}
    g.position.set(-60+i*38,0,z);if(sp<0)g.rotation.y=Math.PI;root.add(g);
    cars.push({g,sp});});
  const tanks=[tankMesh(),tankMesh()];
  tanks[0].position.set(-44,0,12.6);tanks[1].position.set(30,0,-16.5);tanks[1].rotation.y=Math.PI;
  tanks.forEach(tk=>root.add(tk));
  anim.push(dt=>{
    cars.forEach(({g,sp})=>{g.position.x+=sp*dt;
      if(g.position.x>76)g.position.x=-76;if(g.position.x<-76)g.position.x=76;});
    tanks[0].position.x+=dt*2.2;if(tanks[0].position.x>70)tanks[0].position.x=-70;
    tanks[1].position.x-=dt*1.8;if(tanks[1].position.x<-70)tanks[1].position.x=70;
  });
  /* حياة المدينة: مشاة على الأرصفة والممرات وحافلات وإشارات مرور.
     الكثافة حسب السكان وتقل ليلًا، وبحد مضبوط لأداء الجوال. */
  const people=[];const popDensity=Math.max(.35,Math.min(1,(c.population||3000)/12000));
  const peopleCount=Math.round((lowEnd?14:28)*popDensity);
  const peopleColors=[0x2563eb,0xdc2626,0x059669,0xf59e0b,0x7c3aed,0x0f766e,0xe2e8f0];
  for(let i=0;i<peopleCount;i++){
    const person=personMesh(peopleColors[i%peopleColors.length]);
    const lane=i%4;
    const baseZ=lane===0?13.1:lane===1?20.9:lane===2?31.5:8.5;
    person.position.set(-68+rnd(i*7)*136,0,baseZ+(rnd(i*3)-.5)*1.1);
    person.scale.setScalar(.92+rnd(i)*.22);root.add(person);
    people.push({g:person,sp:(i%2?1:-1)*(.75+rnd(i*5)*.8),ph:rnd(i*11)*6.28,baseZ});
  }
  const bus=new THREE.Group();
  box(7.2,2.15,2.25,0xf59e0b,0,1.45,0,bus);
  box(6.7,.82,2.32,0x164e63,0,1.92,0,bus);
  box(7.25,.28,2.3,0xffffff,0,.48,0,bus);
  for(const x of[-2.5,2.5])for(const zz of[-1.16,1.16]){
    const w=cyl(.48,.48,.24,0x111827,x,.48,zz,bus,12);w.rotation.x=Math.PI/2;}
  bus.position.set(-42,0,15.15);root.add(bus);
  const trafficLights=[];
  for(const x of[-24,26])for(const z of[13.4,20.6]){
    cyl(.08,.1,3.8,0x1f2937,x,1.9,z,root,7);
    box(.48,1.25,.36,0x111827,x,4.25,z,root);
    const bulbs=[0xef4444,0xfacc15,0x22c55e].map((col,i)=>{
      const b=new THREE.Mesh(new THREE.SphereGeometry(.14,9,7),
        new THREE.MeshBasicMaterial({color:0x334155}));
      b.position.set(x,4.66-i*.4,z+(z<17?.22:-.22));root.add(b);return b;});
    trafficLights.push(bulbs);
  }
  anim.push((dt,t)=>{
    const day=solarNow().daylight;
    people.forEach((p,i)=>{
      p.g.visible=day>.18||i%3===0;
      if(!p.g.visible)return;
      p.g.position.x+=p.sp*dt*(day>.18?1:.55);
      if(p.g.position.x>72)p.g.position.x=-72;
      if(p.g.position.x<-72)p.g.position.x=72;
      p.g.position.y=Math.abs(Math.sin(t*5.2+p.ph))*.07;
      p.g.rotation.y=p.sp>0?Math.PI/2:-Math.PI/2;
      const swing=Math.sin(t*5.2+p.ph)*.55;
      p.g.userData.limbs[0].rotation.x=swing;p.g.userData.limbs[1].rotation.x=-swing;
      p.g.userData.limbs[2].rotation.x=-swing*.7;p.g.userData.limbs[3].rotation.x=swing*.7;
    });
    bus.position.x+=dt*5.4;if(bus.position.x>78)bus.position.x=-78;
    const phaseLight=Math.floor(t/4)%3;
    trafficLights.forEach(bulbs=>bulbs.forEach((b,i)=>
      b.material.color.setHex(i===phaseLight?[0xef4444,0xfacc15,0x22c55e][i]:0x334155)));
  });
  /* ميناء وقاعدة بحرية على النهر/البحيرة: أرصفة ورافعات وسفن وغواصة تتحرك في الماء */
  if(lv('naval_base')){
    const port=new THREE.Group();port.position.set(43,0,35);root.add(port);
    const quay=box(24,.65,5.5,0x8d9aa8,0,.32,2.4,port);quay.material=texMat('stone',6);
    box(9,3.6,5,0x33566e,-6,2.1,5.2,port);
    for(const x of[-8,0,8]){
      cyl(.22,.3,9,0xd97706,x,4.5,2.2,port,8);
      const arm=box(7.5,.32,.32,0xd97706,x+2.4,8.8,1.2,port);arm.rotation.z=-.18;
      box(.18,3.6,.18,0x334155,x+5.4,6.9,1.2,port);
    }
    for(let i=0;i<6;i++)box(2.2,1.25,1.5,[0xdc2626,0x2563eb,0x059669][i%3],-9+i*3.4,.95,4.2,port);
    label(labels.naval,43,13.5,37,10);
    if(hp('naval_base')<.55)smokeAt.push([43,6,37,hp('naval_base')]);
  }
  const ownedNaval=(c.army||[]).filter(a=>a.branch==='naval'&&a.count>0)
    .sort((a,b)=>b.power-a.power);
  const cityShips=[];
  const shipTypes=ownedNaval.length?ownedNaval.map(a=>a.visual):['patrol'];
  for(let i=0;i<Math.min(lowEnd?2:3,shipTypes.length+1);i++){
    const type=shipTypes[i%shipTypes.length];
    const ship=shipMesh(type);ship.scale.setScalar(type==='carrier'?.72:.86);
    ship.position.set(-58+i*42,.08,27+(i%2?2.1:-2));
    if(i%2)ship.rotation.y=Math.PI;
    root.add(ship);cityShips.push({g:ship,sp:(i%2?-1:1)*(2.1+i*.45),type,ph:i*2.1});
  }
  anim.push((dt,t)=>cityShips.forEach(s=>{
    s.g.position.x+=s.sp*dt;
    s.g.position.y=.08+Math.sin(t*1.25+s.ph)*.08-(s.type==='submarine'?.34:0);
    s.g.rotation.z=Math.sin(t*.9+s.ph)*.018;
    if(s.g.position.x>76)s.g.position.x=-76;
    if(s.g.position.x<-76)s.g.position.x=76;
  }));
  // طائرات ومروحية ومسيّرة تحلق
  const jets=[];
  const jetCount=lowEnd?2:3;
  const flyTypes=(c.army||[]).filter(a=>a.branch==='air'&&a.unit!=='spy_plane'&&a.count>0)
    .sort((a,b)=>b.power-a.power).map(a=>a.visual);
  for(let i=0;i<jetCount;i++){
    const j=jet(new THREE.Color(c.color||'#2471a3').getHex(),
      flyTypes[i%Math.max(1,flyTypes.length)]||'fighter');
    j.scale.setScalar(.92);root.add(j);jets.push({j,r:38+i*9,h:27+i*4.5,sp:.16+i*.035,ph:i*2.2});}
  const heli=new THREE.Group();
  const hb=new THREE.Mesh(new THREE.SphereGeometry(1.25,14,10),mat(0x365314));
  hb.scale.set(1.5,.85,.9);hb.castShadow=true;heli.add(hb);
  box(3.6,.34,.4,0x2c4a10,-2.8,.25,0,heli);
  const rotor=box(6.8,.07,.42,0x1f2937,0,1.25,0,heli);
  heli.position.set(18,19,4);root.add(heli);
  const drone=new THREE.Group();
  box(1.5,.34,1.5,0x334155,0,0,0,drone);
  const droneRotors=[];
  for(const x of[-1,1])for(const z of[-1,1]){
    const r=box(1.25,.05,.2,0x111827,x,.28,z,drone);droneRotors.push(r);}
  root.add(drone);
  anim.push((dt,t)=>{
    jets.forEach(({j,r,h,sp,ph})=>{const a=t*sp+ph;
      j.position.set(Math.cos(a)*r,h+Math.sin(t*.8+ph)*1.2,Math.sin(a)*r*.62-4);
      j.rotation.y=-a-Math.PI/2;j.rotation.z=.32;});
    heli.position.x=18+Math.sin(t*.24)*15;heli.position.z=4+Math.cos(t*.24)*8;
    heli.rotation.y=-t*.24;rotor.rotation.y+=dt*22;
    const da=t*.5;drone.position.set(Math.cos(da)*25,15.5+Math.sin(t*1.7)*.8,Math.sin(da)*17);
    drone.rotation.y=-da;droneRotors.forEach(r=>r.rotation.y+=dt*30);
  });
  /* مشهد الهجوم داخل المدينة عند الإنذار بنفس التسلسل: أولًا الصواريخ تضرب،
     ثم الطائرات تضرب المدينة وتحوم وتدور حولها، ثم تذهب وتأتي المدرعات
     والدبابات فتضرب المدينة */
  const raidJets=[],raidMissiles=[],raidBooms=[];
  for(let i=0;i<2;i++){
    const j=jet(0x7f1d1d,i?'rafale':'fighter');j.scale.setScalar(1.15);
    j.visible=false;root.add(j);raidJets.push({j,ph:i*2.6,h:34+i*5});
    for(let k=0;k<2;k++){
      const m=new THREE.Group();
      const mb=cyl(.14,.17,1.9,0xe8edf2,0,0,0,m,8);mb.rotation.z=Math.PI/2;
      const mt=new THREE.Mesh(new THREE.ConeGeometry(.14,.5,8),mat(0xc0392b));
      mt.rotation.z=-Math.PI/2;mt.position.x=1.2;m.add(mt);
      const trail=new THREE.Mesh(new THREE.ConeGeometry(.3,2.6,8),
        new THREE.MeshBasicMaterial({color:0xffb020,transparent:true,opacity:.85}));
      trail.rotation.z=Math.PI/2;trail.position.x=-2.1;m.add(trail);
      m.visible=false;m.renderOrder=2;root.add(m);
      raidMissiles.push({m,jet:i,off:k*.5});
      const boom=new THREE.Mesh(new THREE.SphereGeometry(2.6,14,10),
        new THREE.MeshBasicMaterial({color:0xff7a1a,transparent:true,opacity:0,
          blending:THREE.AdditiveBlending,depthWrite:false}));
      boom.renderOrder=2;root.add(boom);raidBooms.push(boom);
    }
  }
  const cityBal=[],cityBalBooms=[],cityBalTrails=[];
  for(let i=0;i<4;i++){
    const m=missileMesh('ballistic');m.scale.setScalar(1.15);
    m.visible=false;m.renderOrder=2;root.add(m);cityBal.push(m);
    const boom=new THREE.Mesh(new THREE.SphereGeometry(3,14,10),
      new THREE.MeshBasicMaterial({color:0xff7a1a,transparent:true,opacity:0,
        blending:THREE.AdditiveBlending,depthWrite:false}));
    boom.renderOrder=2;root.add(boom);cityBalBooms.push(boom);
    const tr=[];for(let q=0;q<22;q++){
      const puff=new THREE.Mesh(new THREE.SphereGeometry(.8,9,7),
        new THREE.MeshLambertMaterial({color:0xc7d0da,transparent:true,opacity:0,depthWrite:false}));
      puff.visible=false;puff.renderOrder=1;root.add(puff);tr.push(puff);}
    cityBalTrails.push(tr);}
  const raidTanks=[],raidTankBooms=[],raidShells=[];
  for(let i=0;i<4;i++){
    const tk=i%2?apcMesh():tankMesh();tk.scale.setScalar(1.25);
    tk.visible=false;tk.renderOrder=2;root.add(tk);raidTanks.push(tk);
    const boom=new THREE.Mesh(new THREE.SphereGeometry(2.4,12,9),
      new THREE.MeshBasicMaterial({color:0xff8a1e,transparent:true,opacity:0,
        blending:THREE.AdditiveBlending,depthWrite:false}));
    boom.renderOrder=2;root.add(boom);raidTankBooms.push(boom);
    const shell=new THREE.Mesh(new THREE.SphereGeometry(.42,10,8),
      new THREE.MeshBasicMaterial({color:0xffd97a,transparent:true,opacity:.98}));
    shell.visible=false;shell.renderOrder=3;root.add(shell);raidShells.push(shell);}
  /* مدار دوران الطائرات حول المدينة */
  const cityOrbitPos=(i,lt)=>{
    const a0=i*.55; /* الدخول من اليمين */
    const a=a0+Math.max(0,Math.min(1,(lt-2.2)/4.0))*Math.PI*1.5;
    return new THREE.Vector3(Math.cos(a)*46,36+i*5,Math.sin(a)*28-8);};
  const cityJetPos=(i,lt)=>{
    const entry=cityOrbitPos(i,2.2),exit=cityOrbitPos(i,6.2);
    const awayRight=new THREE.Vector3(145,48+i*5,i?-30:18);
    const awayLeft=new THREE.Vector3(-150,52+i*5,i?18:-30);
    if(lt<2.2){const u=lt/2.2;return awayRight.clone().lerp(entry,u*u*(3-2*u));}
    if(lt<6.2)return cityOrbitPos(i,lt); /* تحوم حول المدينة وتضربها */
    const u=Math.min(1,(lt-6.2)/2.2);return exit.clone().lerp(awayLeft,u*u*(3-2*u));}; /* تعود من الجهة الأخرى */
  /* نار واقعية على المباني المضروبة فقط (smokeAt = منشآت متضررة فعلًا):
     ألسنة صغيرة متطبقة على الأسطح مع دخان، لا مخاريط عائمة، وعددها وحجمها
     بقدر الضرر. إن صُدّ الهجوم كاملًا فلا مبانٍ متضررة ولا نار إطلاقًا. */
  const cityRaidFlames=[];
  smokeAt.forEach(([x,y,z,r],bi)=>{
    const sev=Math.max(.25,Math.min(1,(0.85-r)/0.85)); /* شدة الضرر */
    const n=1+Math.round(sev*2);
    for(let fi=0;fi<n;fi++){
      const fx=x+(fi-(n-1)/2)*2.4, fz=z+(fi%2?1.2:-1.0);
      const flame=makeFlame(3.4*sev+1.4);
      flame.position.set(fx,y-1.6,fz);flame.visible=false;flame.renderOrder=2;
      flame.userData.i=bi*3+fi;root.add(flame);cityRaidFlames.push(flame);
      const core=makeFlame(2.0*sev+.9);
      core.position.set(fx,y-2.0,fz);core.visible=false;core.renderOrder=2;
      core.userData.i=bi*3+fi+20;root.add(core);cityRaidFlames.push(core);
    }
  });
  let raidStart=0;
  anim.push((dt,t)=>{
    const alarmOn=!!view.alarm;
    if(alarmOn&&(!raidStart||t-raidStart>86))raidStart=t;
    const on=alarmOn||(raidStart&&t-raidStart<86); /* المشهد والنار يستمران دقيقة بعد الضربات */
    if(!on)raidStart=0;
    const raidT=raidStart?t-raidStart:0;view._raidT=raidT;
    /* ١) الصواريخ من اليمين أولًا بدخان خلفها تضرب المدينة من جهتها اليمنى */
    cityBal.forEach((m,i)=>{
      const lt=raidT-i*.14,k=Math.max(0,Math.min(1,lt/.95)); /* كما أول مرة: صلية صواريخ مثيرة سريعة بدخان خلفها منذ البداية */
      const tx=(i%2?18:-16)+i*4,tz=-14+i*8;
      const posAt=kk=>new THREE.Vector3(125+(tx-125)*kk,
        62+(2-62)*kk*kk+Math.sin(kk*Math.PI)*16,-40+(tz+40)*kk);
      m.visible=on&&lt>=0&&k<1;
      if(m.visible){m.position.copy(posAt(k));
        const ahead=posAt(Math.min(1,k+.03));
        m.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),
          ahead.sub(m.position).normalize());}
      cityBalTrails[i].forEach((puff,q)=>{
        const tk=k-q*.024;
        if(on&&lt>=0&&tk>0&&k<1){puff.visible=true;puff.position.copy(posAt(tk));
          puff.scale.setScalar(1.0+q*.19);puff.material.opacity=.80*(1-q/22);}
        else puff.visible=false;});
      const bt=lt-.95,b=cityBalBooms[i];
      if(on&&bt>=0&&bt<.6){b.position.set(tx,2.6,tz);
        b.scale.setScalar(.8+bt*6);b.material.opacity=.92*(1-bt/.6);}
      else b.material.opacity=0;
    });
    /* ٣) ثم الطائرات من نفس الاتجاه تحوم حول المدينة وتضربها وتعود من الجهة الأخرى */
    raidJets.forEach(({j,ph,h},i)=>{
      const lt=raidT-i*.4; /* الطائرات أولًا */
      j.visible=on&&lt>=0&&lt<8.4;
      if(!j.visible)return;
      const pos=cityJetPos(i,lt),ahead=cityJetPos(i,Math.min(8.4,lt+.06));
      j.position.copy(pos);
      orientUpright(j,ahead.clone().sub(pos),new THREE.Vector3(0,1,0)); /* تدور دون انقلاب */
    });
    raidMissiles.forEach((rm,i)=>{
      const launchAt=3.0+rm.off*3.6; /* إطلاقان أثناء الحوم حول المدينة */
      const lt=raidT-rm.jet*.4-launchAt;
      const k=Math.max(0,Math.min(1,lt/.4));
      const tx=(i%2?16:-14)+rm.jet*8,tz=-10+i*7;
      rm.m.visible=on&&lt>=0&&k<1;
      if(rm.m.visible){
        const src=cityJetPos(rm.jet,launchAt);
        rm.m.position.set(src.x+(tx-src.x)*k,src.y+(2-src.y)*k*k,src.z+(tz-src.z)*k);
        rm.m.lookAt(tx,2,tz);rm.m.rotateY(-Math.PI/2);
        raidBooms[i].material.opacity=0;
      }else{
        const bt=lt-.4;
        if(on&&bt>=0&&bt<.55){raidBooms[i].position.set(tx,2.4,tz);
          raidBooms[i].scale.setScalar(.7+bt*5.5);
          raidBooms[i].material.opacity=.88*(1-bt/.55);}
        else raidBooms[i].material.opacity=0;
      }
    });
    /* نار كبيرة صريحة بعد الضربات تبقى مشتعلة مع الدخان دقيقة كاملة */
    cityRaidFlames.forEach(f=>{const i=f.userData.i;
      f.visible=on&&raidT>1.05&&raidT<84; /* نار ودخان دقيقة بعد انتهاء الضربات */
      if(f.visible){const fl=1+Math.sin(raidT*13+i*1.7)*.38;
        f.scale.set(fl,fl*(1+Math.sin(raidT*16+i)*.3),fl);}});
    /* ٢) تتبعها الدبابات من اليمين ببطء واقعي: تقدم، ضرب واضح، مغادرة وعودة بوضوح */
    raidTanks.forEach((tk,i)=>{
      const lt=raidT-i*.35; /* الدبابات تتقدم مع المشهد كما أول مرة */
      tk.visible=on&&lt>=0&&lt<11.3;
      if(!tk.visible){raidShells[i].visible=false;raidTankBooms[i].material.opacity=0;return;}
      let k;if(lt<4.5)k=lt/4.5;else if(lt<7.3)k=1;else k=1-(lt-7.3)/4.0;
      const x=92-k*56,z=20+i*5.5; /* من اليمين حتى حافة المدينة ثم تعود */
      tk.position.set(x,0,z);tk.rotation.y=lt<7.3?Math.PI:0;
      const tx=6+i*7,tz=-6+i*5,fireT=lt-4.2;
      if(fireT>=0&&lt<7.3){
        const cyc=(fireT%0.5)/0.5;
        raidShells[i].visible=cyc<.6;
        raidShells[i].position.set(x-3+(tx-x+3)*Math.min(1,cyc/.6),
          1.8+Math.sin(Math.min(1,cyc/.6)*Math.PI)*2.2,
          z+(tz-z)*Math.min(1,cyc/.6));
        if(cyc>=.6){raidTankBooms[i].position.set(tx,2.4,tz);
          raidTankBooms[i].scale.setScalar(.7+(cyc-.6)*7);
          raidTankBooms[i].material.opacity=.88*(1-(cyc-.6)/.4);}
        else raidTankBooms[i].material.opacity=0;
      }else{raidShells[i].visible=false;raidTankBooms[i].material.opacity=0;}
    });
  });
  /* مضادات المدينة: صواريخ باتريوت وخطوط نار من الأركان + طائرة تسقط */
  const aaMissiles=[],aaBooms=[];
  const aaSpots=[[-64,-60],[64,-60],[-64,42],[64,42],[58,-2]];
  for(let i=0;i<5;i++){
    const m=new THREE.Group();
    const mb=cyl(.13,.16,2.2,0xe8edf2,0,0,0,m,8);mb.rotation.z=Math.PI/2;
    const mt=new THREE.Mesh(new THREE.ConeGeometry(.13,.55,8),mat(0x2471a3));
    mt.rotation.z=-Math.PI/2;mt.position.x=1.35;m.add(mt);
    const tr=new THREE.Mesh(new THREE.ConeGeometry(.34,3,8),
      new THREE.MeshBasicMaterial({color:0xffb020,transparent:true,opacity:.9}));
    tr.rotation.z=Math.PI/2;tr.position.x=-2.4;m.add(tr);
    m.visible=false;m.renderOrder=2;root.add(m);
    aaMissiles.push({m,spot:aaSpots[i],off:i*.19});
    const boom=new THREE.Mesh(new THREE.SphereGeometry(2.2,12,9),
      new THREE.MeshBasicMaterial({color:0xffd97a,transparent:true,opacity:0,
        blending:THREE.AdditiveBlending,depthWrite:false}));
    boom.renderOrder=2;root.add(boom);aaBooms.push(boom);
  }
  const fallingJet=jet(0x7f1d1d,'fighter');fallingJet.scale.setScalar(1.1);
  fallingJet.visible=false;root.add(fallingJet);
  const fallSmoke=[];
  for(let i=0;i<6;i++){const p=new THREE.Mesh(new THREE.SphereGeometry(.9+i*.4,9,7),
    new THREE.MeshLambertMaterial({color:0x27272a,transparent:true,opacity:.55,depthWrite:false}));
    p.visible=false;p.renderOrder=1;root.add(p);fallSmoke.push(p);}
  anim.push((dt,t)=>{
    const on=!!view.alarm;
    aaMissiles.forEach((am,i)=>{
      am.m.visible=on;if(!on){aaBooms[i].material.opacity=0;return;}
      const cycle=Math.min(1,Math.max(0,((view._raidT||0)-2.8)/4.5+am.off)); /* المضادات أثناء حوم الطائرات */
      const sx=am.spot[0],sz=am.spot[1];
      const _jp=cityJetPos(i%2,Math.min(6.2,Math.max(2.2,(view._raidT||0)-(i%2)*.4)));
      const tx=_jp.x,ty=_jp.y,tz=_jp.z;
      if(cycle<.8){const k=cycle/.8;
        am.m.position.set(sx+(tx-sx)*k,3+(ty-3)*k*k,sz+(tz-sz)*k);
        am.m.lookAt(tx,ty,tz);am.m.rotateY(-Math.PI/2);
        aaBooms[i].material.opacity=0;
      }else{am.m.visible=false;const bk=(cycle-.8)/.2;
        aaBooms[i].position.set(tx,ty,tz);
        aaBooms[i].scale.setScalar(.6+bk*2.2);
        aaBooms[i].material.opacity=.9*(1-bk);}
    });
    /* طائرة مصابة تسقط دوّارة بدخان */
    fallingJet.visible=on;
    fallSmoke.forEach(p=>p.visible=on);
    if(on){
      const u=Math.min(1,Math.max(0,((view._raidT||0)-6)/5));
      const fx=-30+u*46,fy=32-u*u*30,fz=-6+u*14;
      fallingJet.position.set(fx,Math.max(2.5,fy),fz);
      fallingJet.rotation.set(u*7,u*3,u*9);
      fallSmoke.forEach((p,i)=>{p.position.set(fx-i*2.2,Math.max(2.5,fy)+i*1.5,fz-i);
        p.material.opacity=.55*(1-i/7);});
    }
  });
  // مصابيح شوارع تشتغل ليلًا وتطفأ نهارًا
  const lampBulbs=[];
  for(let i=0;i<7;i++){const x=-60+i*20;
    cyl(.09,.12,4.6,0x334155,x,2.3,13.6,root,7);
    const bulb=new THREE.Mesh(new THREE.SphereGeometry(.34,10,8),
      new THREE.MeshBasicMaterial({color:0x64748b}));
    bulb.position.set(x,4.85,13.6);root.add(bulb);lampBulbs.push(bulb);}
  const lampLight=new THREE.PointLight(0xffc46b,0,55);lampLight.position.set(0,7,15);root.add(lampLight);
  anim.push(()=>{const d=solarNow().darkness;
    lampBulbs.forEach(b=>b.material.color.setHex(d>.42?0xffd97a:0x64748b));
    lampLight.intensity=d>.42?1.15:0;});
  // طيور تحلق نهارًا وتهدأ ليلًا
  const birds=new THREE.Group();const birdWings=[];
  for(let i=0;i<7;i++){const b=new THREE.Group();
    const w1=box(1.15,.05,.34,0x1e293b,-.55,0,0,b);const w2=box(1.15,.05,.34,0x1e293b,.55,0,0,b);
    w1.geometry.translate(-.55,0,0);w2.geometry.translate(.55,0,0);
    b.position.set((i%3-1)*3.2,Math.floor(i/3)*1.1,(i%2)*2.4);
    birds.add(b);birdWings.push([w1,w2]);}
  root.add(birds);
  anim.push((dt,t)=>{const sol2=solarNow();birds.visible=sol2.daylight>.22;
    if(!birds.visible)return;
    const a=t*.14;birds.position.set(Math.cos(a)*42,29+Math.sin(t*.7)*2.2,Math.sin(a)*26-8);
    birds.rotation.y=-a;
    birdWings.forEach(([w1,w2],i)=>{const f=Math.sin(t*8+i)*.65;
      w1.rotation.z=f;w2.rotation.z=-f;});});
  // دخان ونار المنشآت المتضررة
  smokeAt.forEach(([x,y,z,r],idx)=>{
    const puffs=[];
    for(let i=0;i<(qualityLevel==='low'?5:9);i++){const p=new THREE.Mesh(new THREE.SphereGeometry(1.7+i*.62,10,8),
      new THREE.MeshLambertMaterial({color:i%2?0x27272a:0x44403c,transparent:true,opacity:.58}));
      p.position.set(x,y+i*2.3,z);root.add(p);puffs.push(p);}
    if(r<.55){for(let fi=0;fi<3;fi++){
      const fire=makeFlame(fi?2.6:3.6);
      fire.position.set(x+(fi-1)*1.7,y-2.2,z+(fi%2?1.1:-.8));root.add(fire);
      anim.push((dt,t)=>{const f=1+Math.sin(t*10+idx+fi*2)*.3;fire.scale.set(f,1+Math.sin(t*12+idx+fi)*.36,f);});}}
    anim.push((dt,t)=>puffs.forEach((p,i)=>{
      p.position.y=y+i*2.3+Math.sin(t*1.3+i)*.8;p.position.x=x+Math.sin(t*.8+i)*1.1;}));
  });
  if(c.underPeace){
    const dove=new THREE.Group();
    const body=new THREE.Mesh(new THREE.SphereGeometry(1.05,14,10),mat(0xffffff));
    body.scale.set(1.45,.82,.9);dove.add(body);
    const head=new THREE.Mesh(new THREE.SphereGeometry(.52,12,9),mat(0xffffff));
    head.position.set(1.45,.55,0);dove.add(head);
    const w1=box(1.9,.1,2.7,0xf1f5f9,-.2,.55,1.25,dove);
    const w2=box(1.9,.1,2.7,0xf1f5f9,-.2,.55,-1.25,dove);
    dove.position.set(0,31,-6);root.add(dove);
    anim.push((dt,t)=>{const a=t*.34;
      dove.position.set(Math.cos(a)*24,31+Math.sin(t*1.6)*1.1,Math.sin(a)*15-6);
      dove.rotation.y=-a-Math.PI/2;
      w1.rotation.x=Math.sin(t*7)*.55;w2.rotation.x=-Math.sin(t*7)*.55;});
  }
  /* مناطق لمس كبيرة للمنشآت: الضغط يفتح داخل المخزن/النفط/الوقود/المنشأة */
  const hitMat=new THREE.MeshBasicMaterial({transparent:true,opacity:0,depthWrite:false,colorWrite:false});
  const hitDefs=[
    ['palace',0,-36,46,42,38],['residential',-26,-15,28,34,18],['hospital',14,-16,12,24,12],
    ['market',15,-2,16,14,13],['power',31,-12,24,20,16],['tank_factory',45,-4,24,20,18],
    ['barracks',58,-13,18,14,18],['air_defense',58,-2,14,16,12],['oil',-52,6,24,16,20],
    ['missile_silo',-55,13,28,13,12],['missile_storage',34,7,14,10,12],
    ['equipment_storage',46,8,13,10,12],['water',-16,6,10,14,10],['farms',-53,8,30,7,16],
    ['military_airport',40,20,56,15,16],['naval_base',43,35,28,15,16],
    ['fuel_station',23,10.5,15,10,11],['iron_mine',-64,-20,14,15,14],
    ['oil_refinery',-66,17,15,16,14],['gas_plant',65,8,15,15,14],
    ['plastic_factory',67,-25,15,14,14],['food_factory',-39,10,15,13,14],
    ['radar_north',-64,-60,13,20,13],['radar_east',64,-60,13,20,13],
    ['radar_west',-64,42,13,20,13],['radar_south',64,42,13,20,13]];
  /* مدن الدولة الإضافية على جانبي العاصمة: مبنية أو أرض مقفلة بمستوى قصر */
  (labels.sats||[]).forEach((sat,i)=>{
    const x=(i%2?63:-63), z=-36+Math.floor(i/2)*32;
    const g=new THREE.Group();g.position.set(x,0,z);root.add(g);
    const plot=cyl(11,11.6,.5,sat.built?0x8a9a6a:0x6b6257,0,.25,0,g,28);
    if(sat.built){
      for(let k=0;k<5;k++){const bx=-6+(k%3)*6,bz=-4+Math.floor(k/3)*8,bh=5+((k*7+i*3)%6);
        box(4.4,bh,4.4,[0xd6c39a,0xb8c6d4,0xcbb083][k%3],bx,bh/2,bz,g);
        cyl(.2,2.6,2.2,0x9a3b2e,bx,bh+1.1,bz,g,4);}
      cyl(1.6,2,9,0xe7c46a,0,4.5,0,g,10);
    }else{
      const ring=new THREE.Mesh(new THREE.TorusGeometry(8.6,.35,8,36),
        new THREE.MeshBasicMaterial({color:0xf59e0b}));
      ring.rotation.x=Math.PI/2;ring.position.y=.7;g.add(ring);
      box(5,.4,5,0x57534e,0,.45,0,g);
    }
    label(sat.label,x,15.5,z,9);
    hitDefs.push([sat.type,x,z,24,17,24]);
  });
  /* شارع رئيسي بمستوى العين: واجهات حجرية ونوافذ ومظلات وأرصفة
     على جانبي المحور الملكي، والقصر في نهاية الشارع. */
  const anyDamage=c.buildings.some(b=>b.level&&b.maxHp&&b.hp/b.maxHp<.85);
  for(const side of[-1,1])for(let i=0;i<6;i++){
    const z=19-i*5.4,x=side*13.5,h=7+((i*37)%5),g=new THREE.Group();
    g.position.set(x,0,z);g.rotation.y=side>0?-Math.PI/2:Math.PI/2;root.add(g);
    const facade=box(5.2,h,4.6,[0xcbb083,0xb8a888,0xd6c39a,0xa89a82][i%4],0,h/2,0,g);
    facade.material=texMat('stone',3);
    box(5.6,.45,5,0x6b5136,0,h+.2,0,g);
    for(let f=0;f<Math.floor(h/2.2);f++)for(let wnd=-1;wnd<=1;wnd++){
      const win=box(.82,1.15,.12,(f+wnd+i)%3?0x9fd4ee:0x334155,wnd*1.55,1.7+f*2.15,2.36,g);
      win.material=new THREE.MeshPhongMaterial({color:(f+wnd+i)%3?0x9fd4ee:0x334155,shininess:80});
      box(1.05,.14,.22,0xe7c46a,wnd*1.55,2.38+f*2.15,2.42,g);
    }
    const awning=box(4.6,.16,1.5,[0x9a3b2e,0x1f6f5b,0x245a8a][i%3],0,2.65,2.85,g);
    awning.rotation.x=.32;
    box(4.9,.18,1.1,0x9aa5ad,0,.09,3.05,g);
    if(anyDamage&&i%2===0){
      for(let k=0;k<7;k++)box(.72,.34,.45,0x8a7a52,-1.8+k*.6,.22+(k%2)*.3,3.55,g)
        .rotation.y=(k%3-1)*.18; // أكياس رمل
      for(let k=0;k<5;k++){const rub=box(.55,.4,.5,0x6b6257,-1.6+k*.8,.2,4.15,g);
        rub.rotation.set(k*.3,k*.7,k*.2);} // ركام
      const scorch=box(1.7,2.6,.08,0x2b2118,1.2,2.2,2.42,g);
      scorch.material=new THREE.MeshLambertMaterial({color:0x2b2118,transparent:true,opacity:.72});
    }
  }
  /* أراضٍ فارغة ونسخ مصانع إضافية (حتى 4 من كل نوع) بأشكال مميزة وملصقات */
  const plotList=(c.landPlots&&c.landPlots.length)?c.landPlots:
    [-102,-90,-78,78,90,102].flatMap(x=>[-45,-30,-15,0,15,30].map(z=>({id:0,x,z,empty:true})));
  const copyColors={oil:0x334155,oil_refinery:0x64748b,gas_plant:0x7dd3fc,iron_mine:0x92400e,
    plastic_factory:0x38bdf8,food_factory:0xf59e0b,tank_factory:0x4d7c0f,military_airport:0x2563eb,
    missile_silo:0xdc2626,naval_base:0x0e7490,residential:0x60a5fa,market:0xf59e0b,
    power:0xfacc15,barracks:0x65a30d,air_defense:0x7c3aed};
  for(const plot of plotList){
    const g=new THREE.Group();g.position.set(plot.x,0,plot.z);root.add(g);
    if(plot.empty){
      const pad=box(10.4,.16,10.4,0x4d7c4f,0,.08,0,g);pad.material=texMat('grass',4);pad.castShadow=false;
      for(const [w,d,x,z] of [[10.4,.28,0,-5.2],[10.4,.28,0,5.2],[.28,10.4,-5.2,0],[.28,10.4,5.2,0]])
        box(w,.22,d,0xf8e58a,x,.18,z,g).castShadow=false;
      cyl(.09,.11,3.2,0x475569,3.8,1.6,3.8,g,8);
      box(2.2,1.25,.16,0x14532d,3.8,3.35,3.8,g);
      const sp=labelSprite(labels.land||'🌱 أرض فارغة',7.5);
      sp.position.set(0,5.4,0);g.add(sp);
      if(plot.id)hitDefs.push(['land:'+plot.id,plot.x,plot.z,11,8,11]);
    }else{
      const occ=plot.occupied,type=occ.type,lv=Math.max(1,occ.level||1);
      const h=4.5+Math.min(8,lv*.45),col=copyColors[type]||0x64748b;
      const base=box(8,h,7,col,0,h/2,0,g);base.material=texMat('stone',3);
      box(8.5,.5,7.5,0x334155,0,h+.25,0,g);
      for(let i=0;i<4;i++)box(1.15,1.35,.14,0xbfe9ff,-2.7+i*1.8,h*.55,3.57,g);
      if(['oil','oil_refinery','gas_plant'].includes(type)){
        cyl(1.7,1.7,4.6,0xd7dde6,-2.4,2.3,4.6,g,18);
        cyl(1.35,1.35,3.8,0xb8c6d4,.6,1.9,4.6,g,18);
        cyl(.32,.42,7.5,0x475569,3.1,3.75,-2.4,g,10);
        const flame=makeFlame(1.8);
        flame.position.set(3.1,8.4,-2.4);g.add(flame);
        anim.push((dt,t)=>{flame.scale.y=1+Math.sin(t*8+plot.id)*.22;});
      }else if(type==='military_airport'){
        box(11,.18,3.2,0x263238,0,.12,5.2,g);
        box(3.6,.5,1.1,0xe2e8f0,0,1,5.2,g);box(1.2,.35,3.4,0x94a3b8,0,1.15,5.2,g);
      }else if(type==='missile_silo'||type==='air_defense'){
        const tube=cyl(.55,.7,6.5,0xe2e8f0,0,3.2,4.2,g,12);tube.rotation.z=-.55;
        box(2.6,1.1,2.2,0x475569,-2.6,.55,4.2,g);
      }else if(type==='tank_factory'||type==='barracks'){
        box(4.2,1.1,2.1,0x4d7c0f,0,.75,4.7,g);
        const barrel=cyl(.16,.16,3.4,0x365314,2.4,1.35,4.7,g,8);barrel.rotation.z=Math.PI/2;
        cyl(1.15,1.15,.8,0x365314,-.4,1.65,4.7,g,14);
      }else if(type==='naval_base'){
        box(7,.7,2.4,0x334155,0,.55,5,g);box(2.2,2.2,1.8,0xe2e8f0,-1,1.8,5,g);
        cyl(.16,.2,4.6,0x64748b,2.2,2.8,5,g,8);
      }else{
        cyl(.34,.44,6.8,0x7c4a2d,3,3.4,-2.2,g,10);
        const dome=new THREE.Mesh(new THREE.SphereGeometry(2.15,18,10,0,Math.PI*2,0,Math.PI/2),
          mat(col));dome.position.set(-1.6,h+.45,0);dome.castShadow=true;g.add(dome);
      }
      const sp=labelSprite((labels.lang==='en'?occ.en:occ.ar)||occ.ar,8.5);
      sp.position.set(0,h+3.4,0);g.add(sp);
      hitDefs.push([type,plot.x,plot.z,11,h+5,11]);
    }
  }
  /* آثار حرب حول المنشآت المتضررة: ركام وأكياس رمل وجدران محترقة */
  for(const [type,x,z,w,h,d] of hitDefs){
    if(type.startsWith('land:'))continue;
    const b=B(type);if(!b.level||!b.maxHp)continue;
    const ratio=b.hp/b.maxHp;if(ratio>=.85)continue;
    const severity=1-ratio,g=new THREE.Group();g.position.set(x,0,z+d/2+1.2);root.add(g);
    const rubbleN=Math.round(4+severity*10);
    for(let i=0;i<rubbleN;i++){
      const rub=box(.6+((i*29)%5)*.18,.42,.55,[0x6b6257,0x8a7a66,0x4b4238][i%3],
        -w/3+((i*37)%Math.max(4,Math.round(w*.66))),.22,((i*23)%3)-1,g);
      rub.rotation.set(i*.31,i*.73,i*.19);
    }
    for(let i=0;i<Math.round(5+severity*7);i++)
      box(.78,.36,.48,0x8a7a52,-3.2+i*.82,.24+(i%2)*.34,1.7,g).rotation.y=(i%3-1)*.16;
    const scorch=box(Math.min(5,w*.45),Math.min(6,h*.45),.1,0x241a12,0,2.6,-d/2-.4,g);
    scorch.material=new THREE.MeshLambertMaterial({color:0x241a12,transparent:true,
      opacity:.35+severity*.45});
    if(ratio<.45){
      const fire=makeFlame(3.6);
      fire.position.set(1.8,1.8,-.5);g.add(fire);
      anim.push((dt,t)=>{fire.scale.y=1+Math.sin(t*9+x)*.25;});
    }
  }
  /* مخطط طولي لشاشة الجوال: عمق شمال-جنوب أكبر من العرض،
     القصر في الخلف/الأعلى، والمباني تحتفظ بأبعادها دون تشويه */
  const DEEP_X=.7, DEEP_Z=1.45, DEEP_OFF=-6;
  for(const child of root.children){
    if(child.geometry?.type==='SphereGeometry'&&child.position.length()===0)continue;
    child.position.x*=DEEP_X;
    child.position.z=child.position.z*DEEP_Z+DEEP_OFF;
    if(child.isMesh&&child.position.y<.25){
      child.scale.x*=DEEP_X;
      if(Math.abs(child.rotation.x+Math.PI/2)<.01)child.scale.y*=DEEP_Z;
      else child.scale.z*=DEEP_Z;
    }
  }
  view.facilityHits=hitDefs.map(([type,x,z,w,h,d])=>{
    const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),hitMat);
    m.position.set(x*DEEP_X,h/2,z*DEEP_Z+DEEP_OFF);m.userData.facilityType=type;root.add(m);return m;});
  heritageTones(root);
  /* الإصدار 4: المدينة مفتوحة بلا أسوار في كل المسارات */
  royalWonder(root,view.facilityHits,anim);
  view.tick=(dt,t)=>{view.orbit.apply(t);
    anim.forEach(f=>{try{f(dt,t);}catch(e){}});
    (view.effects||[]).slice().forEach(e=>{try{e.update(dt,t);}catch(err){
      const i=view.effects.indexOf(e);if(i>=0)view.effects.splice(i,1);
      scene.remove(e.group);disposeGroup(e.group);}});};
}
let _glow=null;
function glow(parent,color,size,x,y,z){
  if(!_glow){const cv=document.createElement('canvas');cv.width=cv.height=64;const g=cv.getContext('2d');
    const r=g.createRadialGradient(32,32,0,32,32,32);r.addColorStop(0,'rgba(255,255,255,1)');r.addColorStop(.25,'rgba(255,255,255,.45)');r.addColorStop(1,'rgba(255,255,255,0)');
    g.fillStyle=r;g.fillRect(0,0,64,64);_glow=new THREE.CanvasTexture(cv);}
  const s=new THREE.Sprite(new THREE.SpriteMaterial({map:_glow,color,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending}));
  s.position.set(x,y,z);s.scale.setScalar(size);parent.add(s);return s;
}
function royalWonder(root,hits,anim){
  const h=hits.find(o=>o.userData.facilityType==='palace');if(!h)return;
  const x=h.position.x,z=h.position.z-14,light=(c,o)=>new THREE.MeshBasicMaterial({color:c,transparent:true,opacity:o,depthWrite:false,blending:THREE.AdditiveBlending,fog:false,side:THREE.DoubleSide});
  const add=(geo,m,px,py,pz)=>{const o=new THREE.Mesh(geo,m);o.position.set(px,py,pz);root.add(o);return o;};
  const rings=[[19,.55,0xffc94d],[22,.22,0x7fe9ff],[25,.12,0xffffff]].map(([r,t,c])=>add(new THREE.TorusGeometry(r,t,10,96),light(c,.75),x,17,z));
  add(new THREE.CylinderGeometry(.7,2.4,90,24,1,true),light(0xffe2a0,.4),x,45,z);
  glow(root,0xff9a2e,32,x,22,z-1);
  const beams=[-1,1].map(s=>{const geo=new THREE.ConeGeometry(4,55,20,1,true);geo.translate(0,-27.5,0);geo.rotateX(Math.PI);
    return add(geo,light(0x9fc8ff,.13),x+s*27,1,z+4);});
  const orbs=[];for(let i=0;i<36;i++)orbs.push(glow(root,i%3?0xffc86b:0x8fe8ff,1.5,x+((i*37)%70)-35,4+(i*7)%18,z+8+(i*23)%55));
  const works=[0,1,2].map(k=>{const n=90,pos=new Float32Array(n*3),dir=[];
    for(let i=0;i<n;i++){const u=i/n*2-1,a=i*2.4,r=Math.sqrt(1-u*u);dir.push([r*Math.cos(a),u,r*Math.sin(a)]);}
    const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.BufferAttribute(pos,3));
    const m=new THREE.PointsMaterial({color:[0xffd35c,0x6fe8ff,0xff6fae][k],size:.9,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,fog:false});
    const p=new THREE.Points(geo,m);p.position.set(x+(k-1)*24,27+k%2*5,z+3);p.frustumCulled=false;root.add(p);return{geo,m,dir,k};});
  anim.push((dt,t)=>{
    rings.forEach((r,i)=>{r.rotation.y=Math.sin(t*.35+i*2)*.45;r.rotation.x=Math.sin(t*.25+i)*.18;});
    beams.forEach((b,i)=>b.rotation.z=Math.sin(t*.5+i*3)*.4);
    orbs.forEach((o,i)=>o.position.y=4+(i*7)%18+Math.sin(t+i)*1.2);
    works.forEach(w=>{const q=(t*.45+w.k/3)%1,R=q<.02?0:9*(1-Math.pow(1-q,3)),a=w.geo.attributes.position;
      w.dir.forEach((d,i)=>a.setXYZ(i,d[0]*R,d[1]*R-q*q*4,d[2]*R));a.needsUpdate=true;w.m.opacity=1-q;});
  });
}
function heritageTones(root){
  const water=[0x2aa5d8,0x1479b8],hsl={};
  root.traverse(o=>{const m=o.material;
    if(!o.isMesh||!m||Array.isArray(m)||m.map||m.isMeshBasicMaterial||!m.color||water.includes(m.color.getHex()))return;
    m.color.getHSL(hsl);
    if(hsl.s<.36&&hsl.l>.2)m.color.setHSL(.62,.14,Math.min(.9,hsl.l*1.08));
    else if(hsl.h>.45&&hsl.h<.64&&m.transparent){m.color.setHex(0x1f8f8a);m.opacity=1;m.transparent=false;}
  });
}
/* حلقة ذهبية تؤكد لمس المنشأة */
function tapPulse(view,p){
  const r=new THREE.Mesh(new THREE.TorusGeometry(3,.22,8,40),new THREE.MeshBasicMaterial({color:0xffd56a,transparent:true}));
  r.rotation.x=Math.PI/2;r.position.set(p.x,1,p.z);view.scene.add(r);let life=0;
  (view.effects=view.effects||[]).push({group:r,update(dt){life+=dt;r.scale.setScalar(1+life*2);r.material.opacity=Math.max(0,1-life*1.6);
    if(life>.65){view.effects.splice(view.effects.indexOf(this),1);view.scene.remove(r);r.geometry.dispose();r.material.dispose();}}});
}
/* ================= مدينة الإصدار 4: city-world.js + city-scene.js =================
   mountCity تبقى نقطة الدخول الوحيدة. إن لم يدعم الجهاز WebGL2 أو تعذّر تحميل
   الأصول يعمل المشهد السابق كاحتياط (دون أسوار) فلا يفقد اللاعب مدينته. */
let worldFailed=false,autoLevel=null;
function gpuName(gl){try{const x=gl.getExtension('WEBGL_debug_renderer_info');return String(gl.getParameter(x?x.UNMASKED_RENDERER_WEBGL:gl.RENDERER));}catch(e){return '';}}
function worldLevel(gl){
  if(qualityMode!=='auto')return qualityMode;
  if(!autoLevel){
    const nav=navigator,mobile=/Android|iPhone|iPad|iPod|Mobile/i.test(nav.userAgent)||(nav.maxTouchPoints>1&&Math.min(screen.width,screen.height)<900);
    const cores=nav.hardwareConcurrency||4,mem=nav.deviceMemory||4,g=gl?gpuName(gl):'';
    autoLevel=/SwiftShader|llvmpipe|Software|Mali-(4|T)|Adreno \(TM\) (3|4|50)/i.test(g)||mem<=2||cores<=2?'low':mobile||/Intel.*(HD|UHD)/i.test(g)||mem<=4?'medium':'high';
    try{const o=JSON.parse(localStorage.getItem('cw_auto_level')||'null'),R=['low','medium','high'];
      if(o&&Date.now()-o.t<7*864e5&&R.indexOf(o.l)>=0&&R.indexOf(o.l)<R.indexOf(autoLevel))autoLevel=o.l;}catch(e){}
  }
  return autoLevel;
}
const worldPR=l=>Math.min(window.devicePixelRatio||1,l==='high'?2:l==='medium'?1.5:1);
function dropCity(){if(!cityView)return;try{cityView.stop();}catch(e){}
  if(cityView.world){try{cityView.world.dispose();}catch(e){}cityView.renderer.forceContextLoss&&setTimeout((r=>()=>{try{r.forceContextLoss();}catch(e){}})(cityView.renderer),0);}
  try{cityView.renderer.dispose();}catch(e){}cityView=null;}
function mountWorld(el,c,labels,opts){
  if(worldFailed||!window.CityWorld||!CityWorld.supported())return false;
  if(!cityView||cityView.el!==el||!cityView.world){
    dropCity();el.innerHTML='';
    const renderer=new THREE.WebGLRenderer({antialias:true,alpha:false,powerPreference:'high-performance'});
    if(!renderer.capabilities.isWebGL2){renderer.dispose();return false;}
    renderer.outputColorSpace=THREE.SRGBColorSpace;
    renderer.domElement.style.cssText='width:100%;height:100%;display:block;touch-action:none;cursor:grab;background:#8fa3b8;outline:none';
    renderer.domElement.setAttribute('aria-label','City');el.appendChild(renderer.domElement);
    const view=cityView={el,renderer,effects:[],alarm:false,sig:'',facilityHits:[]};
    const make=level=>{
      const old=view.world,w=view.world=new CityWorld.World(renderer,el,{level,inset:.10,
        onPick:(type,hit)=>{if(view.onFocus)view.onFocus(type,hit);else if(type&&view.onSelect)view.onSelect(type);},
        onDone:()=>{if(view.onDone)view.onDone();},
        onFail:()=>{if(cityView!==view)return;worldFailed=true;const a=view._lastArgs;dropCity();if(a)mountCity(...a);}});
      if(old){Object.assign(w.rig,{tx:old.rig.tx,tz:old.rig.tz,gx:old.rig.gx,gz:old.rig.gz,dist:old.rig.dist,gd:old.rig.gd});old.dispose();}
      view.scene=w.scene;view.cam=w.cam;view.orbit=w.rig;view.level=level;view.pr=worldPR(level);
      renderer.setPixelRatio(view.pr);renderer.setSize(el.clientWidth||390,el.clientHeight||300,false);
      if(view._lastArgs)w.setCity(view._lastArgs[1],view._lastArgs[2]);};
    view.applyLevel=()=>{const l=worldLevel(renderer.getContext());if(l===view.level)return;
      const r=view.world.setLevel(l);if(r==='rebuild')make(l);
      else{view.level=l;view.pr=worldPR(l);renderer.setPixelRatio(view.pr);view._forceResize=true;}};
    /* الوضع التلقائي: هبوط فقط، وبعد ثلاث ثوانٍ متتالية من البطء والأصول محمّلة */
    view.adapt=(fps,now)=>{if(qualityMode!=='auto'||!view.world.loaded||view.alarm){view._slow=0;return;}
      view._ready=view._ready||now;if(now-view._ready<4000)return;
      view._slow=fps<24?(view._slow||0)+1:0;if(view._slow<3||view.level==='low')return;
      view._slow=0;view._ready=now;autoLevel=view.level==='high'?'medium':'low';
      try{localStorage.setItem('cw_auto_level',JSON.stringify({l:autoLevel,t:Date.now()}));}catch(e){}view.applyLevel();};
    view.tick=(dt,t)=>view.world.tick(dt,t,view.alarm);
    el.style.height='min(calc(100dvh - 292px),760px)';el.style.minHeight='440px';
    make(worldLevel(renderer.getContext()));runLoop(view);
  }
  const v=cityView;v._lastArgs=[el,c,labels,opts];v.onSelect=opts.onSelect||null;v.onFocus=opts.onFocus||null;v.onDone=opts.onDone||null;
  v._onContextLost=rec=>{const a=v._lastArgs;v.stop();try{v.world.dispose();v.renderer.dispose();}catch(_){}
    cityView=null;if(a&&mountCity(...a)&&cityView)cityView._ctxRecoveries=rec;};
  v.world.setCity(c,labels);
  return true;
}
function mountCity(el,c,labels,opts){
  opts=opts||{};
  try{if(mountWorld(el,c,labels,opts))return true;}
  catch(e){console.warn('CityWorld fallback',e);worldFailed=true;dropCity();}
  try{
    if(!cityView || cityView.el!==el){
      if(cityView){cityView.stop();cityView.renderer.dispose();}
      el.innerHTML='';
      const renderer=makeRenderer(el);
      const scene=new THREE.Scene();
      const cam=new THREE.PerspectiveCamera(46,1.6,.1,520);
      cityView={el,renderer,scene,cam,anim:[],effect:null,sig:'',facilityHits:[]};
      cityView.orbit=orbit(renderer.domElement,cam,{x:0,y:7,z:-16},108,{
        minDist:24,maxDist:205,minPol:.3,maxPol:1.42,pan:true,panOnly:true,panLimit:54,panZMin:-96,panZMax:64,az:0,pol:1.1,
        onTap:(clientX,clientY)=>{
          if(!cityView.onSelect||!cityView.facilityHits?.length)return;
          const rect=renderer.domElement.getBoundingClientRect();
          const mouse=new THREE.Vector2(((clientX-rect.left)/rect.width)*2-1,
            -((clientY-rect.top)/rect.height)*2+1);
          const ray=new THREE.Raycaster();ray.setFromCamera(mouse,cam);
          const hit=ray.intersectObjects(cityView.facilityHits,false)[0];
          if(hit){tapPulse(cityView,hit.object.position);cityView.onSelect(hit.object.userData.facilityType);}
        }});
      el.style.height='min(calc(100dvh - 292px),760px)';el.style.minHeight='440px'; /* المدينة تملأ الشاشة طوليًا دون فراغ سفلي */
      runLoop(cityView);
    }
    cityView._lastArgs=[el,c,labels,opts];
    cityView._onContextLost=rec=>{const a=cityView._lastArgs;
      try{cityView.stop();cityView.renderer.dispose();}catch(_){}
      cityView=null;if(a&&mountCity(...a)&&cityView)cityView._ctxRecoveries=rec;};
    cityView.onSelect=opts.onSelect||null;
    const sig=JSON.stringify([c.name,c.color,c.theme,JSON.stringify(c.palace||{}),c.underPeace,phase(),(c.army||[]).map(a=>[a.unit,a.count]),
      c.buildings.map(b=>[b.type,b.level,b.count,Math.round((b.maxHp?b.hp/b.maxHp:0)*4),(b.copies||[]).map(x=>[x.slot,x.level,Math.round((x.maxHp?x.hp/x.maxHp:0)*4),x.plotId])]),(c.landPlots||[]).map(x=>[x.id,x.occupied?.type,x.occupied?.slot]),Math.round(solarNow().hour*2),
      labels]);
    if(sig!==cityView.sig){buildCity(cityView,c,labels);cityView.sig=sig;} /* لا نثبّت التوقيع قبل نجاح البناء حتى لا يبقى المشهد فارغًا */
    return true;
  }catch(e){ console.warn('City3D fallback',e); return false; }
}

/* ================= خريطة الحرب: كرة أرضية دوّارة =================
   كوكب واسع بقارات وبحار وغلاف جوي وغيوم ونجوم، مدن متباعدة على سطحه
   بإحداثيات طول/عرض حقيقية من الخادم، سحب للتدوير وقرص للتقريب،
   لمس مدينة لاختيارها، أقواس مسارات، وليل/نهار بتوقيت غرينتش. */
let mapView=null;
const GLOBE_R=30;
function latLonToVec3(lat,lon,r){
  const phi=(90-lat)*Math.PI/180, theta=(lon+180)*Math.PI/180;
  return new THREE.Vector3(-r*Math.sin(phi)*Math.cos(theta),
    r*Math.cos(phi), r*Math.sin(phi)*Math.sin(theta));
}
function cityLatLon(c){
  if(c.coords&&c.coords.lat!=null&&c.coords.lon!=null)
    return {lat:Math.max(-72,Math.min(78,c.coords.lat)),lon:c.coords.lon};
  const pos=c.position||{x:500,y:500};
  return {lat:Math.max(-72,Math.min(78,90-pos.y/10000*180)),lon:pos.x/10000*360-180}; /* عالم 10000×10000 مترامي الأطراف */
}
const CONTINENTS=[
 // أمريكا الشمالية (ألاسكا، كندا وخليج هدسون، الولايات، المكسيك، أمريكا الوسطى)
 [[-168,66],[-161,70],[-156,71],[-145,70],[-140,70],[-133,69],[-125,70],[-117,69],[-110,68],[-102,69],[-95,69],[-90,69],[-85,66],[-82,66],[-80,62],[-78,58],[-77,52],[-79,51],[-82,55],[-85,59],[-88,63],[-92,66],[-94,69],[-93,66],[-90,62],[-85,60],[-82,58],[-79,54],[-76,50],[-70,49],[-65,50],[-60,52],[-55,52],[-56,50],[-60,46],[-66,45],[-68,44],[-70,42],[-72,41],[-74,40],[-75,38],[-76,35],[-79,33],[-81,31],[-81,26],[-82,28],[-84,30],[-87,30],[-89,30],[-91,29],[-94,30],[-97,28],[-97,26],[-97,22],[-96,19],[-94,18],[-91,19],[-90,21],[-88,21],[-88,16],[-86,13],[-83,9],[-79,9],[-77,7],[-80,8],[-83,9],[-85,11],[-87,13],[-90,14],[-92,15],[-95,16],[-97,16],[-100,18],[-103,20],[-105,20],[-108,23],[-110,24],[-112,29],[-114,31],[-117,33],[-118,34],[-120,35],[-122,37],[-124,40],[-124,46],[-123,49],[-128,51],[-131,55],[-135,57],[-140,60],[-147,61],[-152,60],[-156,58],[-160,56],[-163,60],[-166,60],[-168,66]],
 // غرينلاند
 [[-45,60],[-42,61],[-40,63],[-32,68],[-24,70],[-20,74],[-20,77],[-25,80],[-35,82],[-48,81],[-55,79],[-58,76],[-56,71],[-54,66],[-52,61],[-48,60]],
 // أمريكا الجنوبية
 [[-77,7],[-75,10],[-72,12],[-68,11],[-64,10],[-60,8],[-54,6],[-50,0],[-44,-3],[-38,-5],[-35,-8],[-37,-11],[-39,-14],[-39,-18],[-40,-21],[-42,-23],[-46,-24],[-49,-27],[-52,-32],[-54,-35],[-58,-35],[-58,-39],[-62,-39],[-62,-41],[-65,-41],[-65,-45],[-67,-46],[-67,-50],[-69,-52],[-68,-55],[-71,-54],[-73,-52],[-74,-48],[-73,-44],[-73,-40],[-72,-35],[-71,-30],[-70,-24],[-70,-19],[-73,-16],[-76,-14],[-78,-9],[-80,-5],[-81,-1],[-80,3],[-77,5]],
 // أفريقيا (بقرنها ومدغشقر منفصلة في الجزر)
 [[-6,35],[-2,35],[3,37],[10,37],[11,34],[15,32],[20,32],[25,32],[30,31],[32,31],[34,28],[35,24],[37,22],[38,20],[39,16],[41,13],[43,12],[46,11],[48,11],[51,12],[50,15],[48,11],[51,10],[48,5],[46,0],[42,-2],[40,-6],[40,-11],[39,-15],[36,-20],[35,-24],[33,-27],[30,-30],[27,-33],[25,-34],[20,-35],[18,-33],[17,-30],[15,-27],[14,-22],[13,-18],[12,-15],[13,-12],[12,-6],[9,-1],[9,4],[6,4],[3,6],[-2,5],[-7,4],[-12,8],[-16,12],[-17,15],[-17,20],[-16,24],[-15,27],[-13,28],[-10,29],[-9,32],[-6,35]],
 // أوروبا وآسيا (إيبيريا، اسكندنافيا، إيطاليا، اليونان، تركيا، سيبيريا، الصين، كوريا، كامتشاتكا)
 [[-9,37],[-9,39],[-9,43],[-6,44],[-2,44],[-1,46],[-2,49],[0,49],[2,51],[5,53],[8,54],[8,57],[10,59],[5,60],[5,61],[8,63],[11,65],[13,67],[16,68],[19,70],[25,71],[30,70],[33,67],[35,65],[40,65],[44,67],[48,68],[54,68],[60,69],[66,69],[72,72],[78,72],[85,73],[92,75],[100,77],[108,74],[115,73],[122,72],[130,72],[140,72],[150,70],[158,70],[166,69],[173,67],[178,66],[178,64],[170,66],[162,60],[160,56],[157,52],[156,51],[150,59],[145,59],[142,54],[141,49],[140,44],[138,43],[135,44],[132,43],[130,42],[129,39],[126,38],[124,40],[122,38],[120,35],[121,31],[120,28],[118,25],[114,22],[110,20],[109,18],[108,14],[109,12],[106,9],[104,8],[103,5],[101,3],[100,6],[99,9],[98,13],[97,16],[94,17],[92,16],[91,22],[89,22],[86,20],[83,18],[80,15],[80,13],[77,8],[76,10],[74,14],[72,19],[70,21],[67,24],[64,25],[61,25],[57,26],[54,26],[51,28],[50,29],[48,30],[47,29],[49,27],[52,25],[55,24],[57,26],[59,22],[58,20],[55,17],[52,15],[48,14],[45,12],[43,12],[42,15],[40,20],[38,24],[35,29],[34,31],[36,36],[30,36],[27,37],[26,39],[23,36],[22,37],[21,39],[19,42],[16,40],[16,38],[15,38],[16,40],[14,42],[12,44],[10,44],[8,44],[7,44],[6,43],[3,43],[3,42],[0,40],[-1,38],[-2,37],[-5,36],[-6,36],[-9,37]],
 // الجزيرة العربية مفصلة
 [[35,29],[38,31],[42,31],[47,30],[49,29],[50,27],[52,25],[54,24],[56,26],[58,24],[59,22],[58,20],[55,17],[52,15],[48,14],[45,12],[43,12],[42,15],[40,20],[38,24],[36,27],[35,29]],
 // الهند
 [[67,24],[70,22],[72,21],[73,18],[74,14],[76,10],[77,8],[79,10],[80,13],[80,16],[82,18],[85,19],[87,21],[89,22],[88,24],[85,26],[80,29],[76,30],[72,28],[69,26]],
 // جنوب شرق آسيا وشبه جزيرة الملايو
 [[92,17],[94,17],[96,15],[97,13],[98,10],[99,7],[100,5],[101,3],[103,1],[104,2],[103,5],[102,7],[100,8],[100,11],[99,13],[98,16],[96,17],[94,17]],
 // أستراليا (كيب يورك وخليج كاربنتاريا)
 [[113,-22],[114,-26],[115,-31],[115,-34],[118,-35],[122,-34],[126,-32],[130,-32],[132,-32],[134,-33],[136,-35],[137,-35],[138,-36],[140,-38],[144,-38],[146,-39],[148,-38],[150,-37],[151,-34],[153,-30],[153,-27],[153,-24],[151,-21],[149,-20],[146,-19],[146,-16],[144,-14],[142,-11],[142,-14],[141,-17],[141,-13],[139,-18],[136,-15],[136,-12],[133,-12],[130,-13],[126,-14],[122,-17],[119,-20],[116,-21],[113,-22]],
 // اليابان
 [[130,31],[132,33],[134,34],[136,35],[138,35],[140,36],[141,38],[141,40],[141,42],[142,44],[140,44],[139,40],[138,38],[136,36],[134,35],[132,34],[131,33],[130,32]],
 // بريطانيا
 [[-5,50],[-3,50],[-1,51],[1,51],[1,53],[-1,55],[-2,57],[-4,58],[-6,57],[-6,55],[-5,54],[-4,53],[-5,51]],
 // إندونيسيا الكبرى (سلسلة جزر)
 [[95,5],[99,2],[103,-1],[106,-3],[108,-5],[110,-3],[114,-2],[118,-1],[121,0],[124,-1],[127,-2],[131,-3],[136,-3],[141,-3],[146,-5],[148,-8],[143,-8],[138,-7],[133,-8],[128,-8],[122,-9],[117,-9],[112,-8],[107,-7],[102,-5],[97,1],[95,5]],
];
const ISLANDS=[
 [[43,-13],[46,-14],[49,-13],[50,-16],[49,-19],[47,-23],[45,-25],[44,-24],[43,-20],[43,-17]], // مدغشقر
 [[167,-45],[170,-43],[172,-42],[174,-41],[175,-38],[177,-38],[176,-40],[174,-41],[172,-43],[169,-46],[166,-46]], // نيوزيلندا
 [[-22,64],[-18,63],[-15,64],[-14,66],[-17,66],[-20,66],[-23,65]], // آيسلندا
 [[-10,52],[-6,52],[-6,54],[-8,55],[-10,54]], // أيرلندا
 [[79,6],[81,6],[82,8],[81,10],[80,9],[79,8]], // سريلانكا
 [[109,1],[112,4],[116,6],[118,3],[118,0],[116,-3],[112,-3],[110,-1]], // بورنيو
 [[95,5],[99,2],[103,-2],[106,-5],[104,-5],[100,-1],[97,2]], // سومطرة
 [[105,-6],[110,-7],[114,-7],[114,-9],[109,-8],[106,-7]], // جاوة
 [[119,0],[121,1],[123,0],[121,-3],[120,-5],[119,-3]], // سولاويزي
 [[131,-1],[137,-2],[142,-3],[147,-6],[150,-9],[146,-9],[141,-8],[136,-7],[132,-4]], // غينيا الجديدة
 [[117,6],[120,8],[122,11],[121,14],[120,17],[121,18],[119,16],[118,12],[117,9]], // الفلبين
 [[-85,22],[-80,23],[-75,21],[-74,20],[-78,21],[-83,22]], // كوبا
 [[-74,20],[-70,19],[-69,18],[-72,18],[-74,19]], // هيسبانيولا
 [[120,22],[122,23],[122,25],[120,25]], // تايوان
 [[145,-40],[148,-41],[148,-43],[146,-44],[145,-42]], // تسمانيا
 [[-52,60],[-45,60],[-42,62],[-45,63],[-50,62]], // جنوب غرينلاند
 [[126,34],[128,35],[129,37],[128,39],[126,38]], // كوريا
 [[-78,62],[-75,66],[-72,68],[-68,66],[-70,62],[-75,60]], // جزيرة بافن
 [[-110,68],[-105,69],[-100,68],[-102,66],[-108,66]], // جزر القطب الكندي
 [[55,-4],[56,-5],[55,-6]], // سيشل تقريبي
];
const MOUNTAINS=[
 [[-152,64],[-145,62],[-138,58],[-130,54],[-124,50],[-120,46],[-115,42],[-112,38],[-109,35],[-106,31]], // روكي
 [[-76,10],[-74,5],[-73,0],[-72,-8],[-70,-16],[-69,-22],[-70,-28],[-70,-34],[-72,-40],[-73,-47],[-72,-53]], // الأنديز
 [[68,35],[72,35],[76,35],[80,31],[84,28],[88,28],[92,28],[96,29]], // الهيمالايا
 [[5,44],[8,46],[11,47],[14,47],[18,48],[22,48],[26,47]], // الألب والكاربات
 [[-8,32],[-4,34],[0,35],[5,36],[9,37]], // الأطلس
 [[36,7],[38,10],[40,13],[41,15]], // إثيوبيا
 [[145,-16],[147,-20],[149,-25],[150,-30],[149,-35],[147,-37]], // شرق أستراليا
 [[42,42],[46,42],[50,38],[54,36],[58,34],[62,35]], // القوقاز وزاغروس
 [[20,-14],[25,-18],[29,-23],[30,-28],[28,-32]], // دراكنزبرغ
 [[58,52],[60,57],[59,62],[58,67]], // الأورال
 [[70,42],[76,42],[82,43],[88,44],[94,45]], // تيان شان وألتاي
 [[-82,35],[-79,38],[-75,41],[-71,44],[-68,47]], // الأبالاتشي
 [[-48,-18],[-44,-20],[-42,-23],[-44,-26]], // مرتفعات البرازيل
 [[100,30],[104,30],[108,32],[112,34]], // جبال الصين الوسطى
 [[-104,24],[-102,20],[-100,18]], // سييرا مادري
 [[36,38],[40,39],[44,39]], // الأناضول
];
const RIVERS=[
 [[-62,-3],[-56,-2],[-50,0]], // الأمازون
 [[-90,30],[-90,35],[-91,40],[-93,45]], // المسيسيبي
 [[31,31],[31,26],[32,20],[32,15]], // النيل
 [[88,22],[85,25],[81,27],[78,28]], // الغانج
 [[121,31],[115,31],[108,30],[102,29]], // اليانغتسي
 [[48,30],[46,34],[43,37]], // دجلة والفرات
 [[6,52],[8,50],[9,48]], // الراين/الدانوب
 [[-58,-35],[-58,-30],[-57,-24]], // بارانا
 [[105,10],[104,14],[102,18],[100,21]], // ميكونغ
 [[67,24],[69,28],[71,32]], // السند
 [[49,46],[46,50],[44,55]], // الفولغا
 [[16,48],[20,46],[26,45],[29,45]], // الدانوب
 [[-8,12],[-4,14],[0,15],[4,11]], // النيجر
 [[89,24],[92,26],[95,29]], // براهمابوترا
 [[141,-35],[144,-36],[147,-37]], // موراي
];
/* جزر وتفاصيل إضافية لأرض أصدق شكلًا */
function earthTextures(){
  if(earthTextures._cache)return earthTextures._cache;
  /* 3.6.78: سقف نسيج الكرة 2048 — خمسة أنسجة 4096 كانت تلتهم ذاكرة
     رسوم الجوال حتى ينهار سياق WebGL وتبيضّ الشاشة أثناء العودة */
  const W=2048,H=W/2;
  const day=document.createElement('canvas');day.width=W;day.height=H;
  const night=document.createElement('canvas');night.width=W;night.height=H;
  const cloud=document.createElement('canvas');cloud.width=W;cloud.height=H;
  const spec=document.createElement('canvas');spec.width=W;spec.height=H;
  const bump=document.createElement('canvas');bump.width=W;bump.height=H;
  const g=day.getContext('2d'),ng=night.getContext('2d'),cg=cloud.getContext('2d'),sg=spec.getContext('2d'),bg=bump.getContext('2d');
  bg.fillStyle='#202020';bg.fillRect(0,0,W,H);
  const X=lon=>(lon+180)/360*W, Y=lat=>(90-lat)/180*H;
  // محيطات بعمق متدرج من القطبين لخط الاستواء
  const ocean=g.createLinearGradient(0,0,0,H);
  ocean.addColorStop(0,'#0a3558');ocean.addColorStop(.22,'#0e5d94');
  ocean.addColorStop(.5,'#1273b4');ocean.addColorStop(.78,'#0d5b96');ocean.addColorStop(1,'#082f52');
  g.fillStyle=ocean;g.fillRect(0,0,W,H);
  ng.fillStyle='#030d1a';ng.fillRect(0,0,W,H);
  sg.fillStyle='#ffffff';sg.fillRect(0,0,W,H); // المحيط يعكس الشمس
  // تيارات ودوامات محيطية خفيفة
  for(let i=0;i<(lowEnd?220:420);i++){
    const x=rnd(i*1.31)*W,y=H*.1+rnd(i*2.77)*H*.8,r=18+rnd(i*3)*70;
    const rg=g.createRadialGradient(x,y,0,x,y,r);
    const lite=rnd(i*7)>.5;
    rg.addColorStop(0,lite?'rgba(140,210,250,.10)':'rgba(4,40,80,.14)');
    rg.addColorStop(1,'rgba(0,0,0,0)');
    g.fillStyle=rg;g.beginPath();g.ellipse(x,y,r*1.9,r*.5,rnd(i)*.8-.4,0,7);g.fill();
  }
  /* سواحل طبيعية: تقسيم حواف المضلعات مع اهتزاز إجرائي صغير */
  const coastPath=(ctx,poly,seed)=>{
    ctx.beginPath();
    const pts=poly.map(([lon,lat])=>[X(lon),Y(lat)]);
    for(let i=0;i<pts.length;i++){
      const a=pts[i],b=pts[(i+1)%pts.length];
      const dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);
      const steps=Math.max(1,Math.min(14,Math.round(len/(W/220))));
      for(let s=0;s<steps;s++){
        const t=s/steps;
        const jitter=(rnd(seed+i*31+s*7)-.5)*Math.min(3.2,len/steps*.22);
        const px=a[0]+dx*t+(-dy/(len||1))*jitter, py=a[1]+dy*t+(dx/(len||1))*jitter;
        if(i===0&&s===0)ctx.moveTo(px,py);else ctx.lineTo(px,py);
      }
    }
    ctx.closePath();
  };
  const allLand=[...CONTINENTS,...ISLANDS];
  // رف قاري ضحل فاتح حول السواحل
  g.save();g.strokeStyle='rgba(120,205,240,.5)';g.lineWidth=W/130;g.lineJoin='round';
  allLand.forEach((poly,i)=>{coastPath(g,poly,i*3+1);g.stroke();});g.restore();
  g.save();g.strokeStyle='rgba(190,235,255,.55)';g.lineWidth=W/420;g.lineJoin='round';
  allLand.forEach((poly,i)=>{coastPath(g,poly,i*3+1);g.stroke();});g.restore();
  // يابسة بتدرج مناخي حسب خط العرض
  allLand.forEach((poly,i)=>{
    coastPath(ng,poly,i*3+1);ng.fillStyle='#0a1f33';ng.fill();
    coastPath(sg,poly,i*3+1);sg.fillStyle='#000000';sg.fill();
    coastPath(bg,poly,i*3+1);bg.fillStyle='#6a6a6a';bg.fill();
    const grad=g.createLinearGradient(0,Y(78),0,Y(-58));
    grad.addColorStop(0,'#9db38f');grad.addColorStop(.18,'#5d9153');
    grad.addColorStop(.38,'#3f7d43');grad.addColorStop(.52,'#2f7040');
    grad.addColorStop(.68,'#5c8a4c');grad.addColorStop(.86,'#7d9a5e');grad.addColorStop(1,'#93a878');
    coastPath(g,poly,i*3+1);g.fillStyle=grad;g.fill();
  });
  // تضاريس داخل اليابسة فقط: بقع لونية وملمس
  g.save();
  allLand.forEach((poly,i)=>{coastPath(g,poly,i*3+1);});
  // قصّ بمسارات مجمعة
  g.beginPath();
  allLand.forEach((poly,i)=>{
    const pts=poly.map(([lon,lat])=>[X(lon),Y(lat)]);
    pts.forEach(([x,y],j)=>j?g.lineTo(x,y):g.moveTo(x,y));g.closePath();
  });
  g.clip();
  const terrainCols=['rgba(46,110,52,.35)','rgba(120,160,80,.32)','rgba(168,140,84,.30)',
    'rgba(90,120,70,.34)','rgba(30,86,44,.36)','rgba(196,172,110,.26)'];
  for(let i=0;i<(lowEnd?2600:5200);i++){
    const x=rnd(i*1.73)*W,y=rnd(i*2.91+3)*H,r=6+rnd(i*3.3)*(W/90);
    g.fillStyle=terrainCols[i%terrainCols.length];
    g.beginPath();g.ellipse(x,y,r*1.7,r*.62,rnd(i)*3,0,7);g.fill();
  }
  // صحارى
  const deserts=[ /* صحارى حقيقية المواقع */
    [[-17,16],[-10,27],[0,31],[10,32],[20,31],[30,29],[32,24],[28,18],[18,16],[6,15],[-6,15]], // الصحراء الكبرى
    [[35,29],[42,31],[48,29],[54,25],[58,22],[55,17],[48,14],[43,13],[39,19],[36,25]], // العربية
    [[113,-23],[120,-20],[130,-20],[138,-24],[141,-29],[136,-32],[128,-31],[120,-30],[115,-27]], // أستراليا
    [[-116,35],[-108,32],[-102,27],[-104,23],[-110,25],[-114,30]], // سونورا وتشيهواهوا
    [[48,42],[60,45],[74,44],[86,42],[80,38],[62,37],[50,39]], // آسيا الوسطى
    [[-70,-17],[-67,-20],[-68,-27],[-70,-30],[-70,-23]], // أتاكاما
    [[20,-21],[25,-23],[26,-28],[21,-28],[19,-25]], // ناميب وكالاهاري
    [[62,29],[66,30],[68,27],[64,26]], // صحراء إيران وباكستان
    [[22,48],[28,47],[32,46],[28,45]], // سهوب
  ];
  for(const d of deserts){coastPath(g,d,77);g.fillStyle='rgba(226,194,120,.92)';g.fill();}
  for(let i=0;i<900;i++){ // كثبان
    const zones=[[-6,23],[44,22],[128,-26],[66,40]];
    const z=zones[i%zones.length];
    const x=X(z[0])+(rnd(i*3)-.5)*W*.09,y=Y(z[1])+(rnd(i*5)-.5)*H*.07;
    g.strokeStyle='rgba(190,150,80,.35)';g.lineWidth=1.4;
    g.beginPath();g.arc(x,y,4+rnd(i)*9,Math.PI*.15,Math.PI*.85);g.stroke();
  }
  // غابات مطيرة داكنة
  const forests=[ /* غابات مطيرة حقيقية المواقع */
    [[-74,4],[-64,2],[-52,-2],[-50,-6],[-58,-12],[-68,-12],[-74,-6]],
    [[9,4],[18,3],[27,-1],[24,-7],[14,-5],[9,-2]],
    [[96,5],[104,2],[112,-1],[116,-3],[108,-5],[99,0]],
    [[-86,13],[-82,9],[-79,9],[-83,15],[-88,16]],
    [[92,22],[96,20],[98,16],[94,16]], // بورما
    [[122,32],[116,30],[110,28],[114,26],[120,28]], // جنوب الصين
  ];
  for(const f of forests){coastPath(g,f,55);g.fillStyle='rgba(20,84,40,.8)';g.fill();}
  // تايغا سيبيريا وكندا وتندرا قطبية بألوان باهتة واقعية
  const taiga=[[[-140,66],[-120,66],[-100,64],[-84,62],[-80,58],[-95,55],[-115,54],[-132,58]],
    [[30,66],[60,66],[95,68],[130,68],[160,66],[150,60],[110,58],[70,58],[40,60]]];
  for(const f of taiga){coastPath(g,f,61);g.fillStyle='rgba(58,92,66,.55)';g.fill();}
  g.fillStyle='rgba(214,224,214,.5)';g.fillRect(0,0,W,Y(72));g.fillRect(0,Y(-66),W,H-Y(-66));
  // سلاسل جبلية بظل وقمم ثلجية
  for(const range of MOUNTAINS){
    for(let i=0;i<range.length-1;i++){
      const [lon1,lat1]=range[i],[lon2,lat2]=range[i+1];
      const steps=16;
      for(let s=0;s<steps;s++){
        const t=s/steps,lon=lon1+(lon2-lon1)*t,lat=lat1+(lat2-lat1)*t;
        const x=X(lon)+(rnd(i*19+s*3)-.5)*W/160,y=Y(lat)+(rnd(i*23+s*5)-.5)*H/120;
        const r=W/360+rnd(s+i)*W/420;
        g.fillStyle='rgba(96,86,76,.52)';
        g.beginPath();g.moveTo(x-r,y+r*.7);g.lineTo(x,y-r);g.lineTo(x+r,y+r*.7);g.closePath();g.fill();
        bg.fillStyle='rgba(255,255,255,.85)';
        bg.beginPath();bg.moveTo(x-r,y+r*.7);bg.lineTo(x,y-r);bg.lineTo(x+r,y+r*.7);bg.closePath();bg.fill();
        g.fillStyle='rgba(248,252,255,.78)';
        g.beginPath();g.moveTo(x-r*.38,y-r*.32);g.lineTo(x,y-r);g.lineTo(x+r*.38,y-r*.32);g.closePath();g.fill();
      }
    }
  }
  // أنهار
  g.strokeStyle='rgba(90,180,235,.75)';g.lineWidth=Math.max(1.2,W/1100);g.lineCap='round';
  for(const river of RIVERS){
    g.beginPath();
    river.forEach(([lon,lat],i)=>i?g.lineTo(X(lon),Y(lat)):g.moveTo(X(lon),Y(lat)));
    g.stroke();
  }
  g.restore();
  // قبعات قطبية بحواف غير منتظمة
  const polar=(ctx,top,fill)=>{
    ctx.fillStyle=fill;ctx.beginPath();
    if(top){ctx.moveTo(0,0);ctx.lineTo(W,0);
      for(let x=W;x>=0;x-=W/48)ctx.lineTo(x,Y(79+Math.sin(x/W*19)*2.2+rnd(x)*1.6));}
    else{ctx.moveTo(0,H);ctx.lineTo(W,H);
      for(let x=W;x>=0;x-=W/48)ctx.lineTo(x,Y(-71-Math.sin(x/W*15)*2.4-rnd(x+9)*1.8));}
    ctx.closePath();ctx.fill();
  };
  polar(g,true,'rgba(248,252,255,.97)');polar(g,false,'rgba(244,250,255,.97)');
  polar(ng,true,'rgba(150,190,225,.45)');polar(ng,false,'rgba(150,190,225,.45)');
  polar(sg,true,'#666666');polar(sg,false,'#666666');
  // جليد بحري متكسر قرب القطبين
  for(let i=0;i<260;i++){
    const top=i%2===0,x=rnd(i*3.7)*W,y=top?Y(76+rnd(i)*6):Y(-66-rnd(i)*6);
    g.fillStyle='rgba(240,250,255,.75)';
    g.beginPath();g.ellipse(x,y,4+rnd(i)*16,2+rnd(i+2)*5,rnd(i)*3,0,7);g.fill();
  }
  // أضواء مدن الليل: عناقيد متوهجة حول مناطق مأهولة
  const hubs=[[-74,40],[-87,41],[-95,29],[-118,34],[-122,37],[-99,19],[-58,-34],[-47,-15],
    [-43,-22],[0,51],[3,49],[7,51],[13,52],[19,47],[28,41],[31,30],[37,55],[44,33],[51,35],
    [55,25],[47,24],[67,24],[72,19],[77,28],[80,13],[90,23],[100,13],[107,11],[114,22],
    [121,31],[116,40],[127,37],[139,35],[151,-33],[145,-37],[28,-26],[18,-33],[3,6],[36,-1],
    [31,-29],[-79,43],[-71,42],[103,1],[101,3],[106,-6],[120,14]];
  for(const [lon,lat] of hubs){
    const cx=X(lon),cy=Y(lat);
    const glow=ng.createRadialGradient(cx,cy,0,cx,cy,W/90);
    glow.addColorStop(0,'rgba(255,190,90,.34)');glow.addColorStop(1,'rgba(255,190,90,0)');
    ng.fillStyle=glow;ng.beginPath();ng.arc(cx,cy,W/90,0,7);ng.fill();
    for(let i=0;i<(lowEnd?40:80);i++){
      const a=rnd(i*3+lon)*6.28,d=Math.pow(rnd(i*5+lat),1.6)*W*.022;
      const x=cx+Math.cos(a)*d,y=cy+Math.sin(a)*d*.62;
      ng.fillStyle=`rgba(255,${195+Math.floor(rnd(i)*45)},110,${.4+rnd(i)*.6})`;
      ng.beginPath();ng.arc(x,y,.7+rnd(i+1)*(W/900),0,7);ng.fill();
    }
  }
  // غيوم واقعية: عناقيد نفخات ودوامات عواصف وأحزمة
  cg.clearRect(0,0,W,H);
  const puff=(x,y,r,a)=>{
    const grad=cg.createRadialGradient(x,y,0,x,y,r);
    grad.addColorStop(0,`rgba(255,255,255,${a})`);
    grad.addColorStop(.62,`rgba(244,250,255,${a*.55})`);
    grad.addColorStop(1,'rgba(255,255,255,0)');
    cg.fillStyle=grad;cg.beginPath();cg.ellipse(x,y,r*1.55,r*.6,0,0,7);cg.fill();
  };
  for(let i=0;i<(lowEnd?170:300);i++){
    const band=rnd(i*1.9);
    const y=H*(.1+band*.8)+(rnd(i*3)-.5)*H*.05;
    const x=rnd(i*1.37)*W,base=16+rnd(i*2.3)*(W/46);
    const n=4+Math.floor(rnd(i*7)*5);
    for(let j=0;j<n;j++)
      puff(x+(j-n/2)*base*.85+(rnd(i+j)-.5)*base*.5,
           y+(rnd(i*3+j)-.5)*base*.42,base*(.55+rnd(i+j*3)*.6),.24+rnd(i+j)*.3);
  }
  for(let i=0;i<7;i++){ // دوامات إعصارية
    const cx=rnd(i*13+4)*W,cy=H*(.24+rnd(i*7)*.52);
    for(let a=0;a<46;a++){
      const t=a/46,ang=t*9+i,r=t*W/26;
      puff(cx+Math.cos(ang)*r,cy+Math.sin(ang)*r*.55,W/150*(1-t*.5),.4-t*.18);
    }
  }
  const mk=cv=>{const tx=new THREE.CanvasTexture(cv);tx.anisotropy=16;
    if(THREE.SRGBColorSpace)tx.colorSpace=THREE.SRGBColorSpace;return tx;};
  earthTextures._cache={day:mk(day),night:mk(night),cloud:mk(cloud),spec:mk(spec),bump:mk(bump)};
  return earthTextures._cache;
}
function sunDirection(){
  const h=solarNow().hour;
  let lon=180-15*h;while(lon>180)lon-=360;while(lon<-180)lon+=360;
  const d=new Date(),start=Date.UTC(d.getUTCFullYear(),0,0);
  const doy=(Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate())-start)/86400e3;
  const lat=14; /* شمس نهارية ثابتة */
  return latLonToVec3(lat,lon,1).normalize();
}
function miniCity(color,tier,me){
  const g=new THREE.Group();
  const base=new THREE.Mesh(new THREE.CylinderGeometry(3.1,3.5,.55,6),
    mat(me?0x8a6a1d:0x2d5a34));
  base.position.y=.28;base.receiveShadow=true;g.add(base);
  const heights=tier===0?[1.6]:tier===1?[2.6,3.8]:tier===2?[3.6,5.6,4.4]:[4.6,7.4,5.6,3.8];
  heights.forEach((h,i)=>{
    const tex=windowTexture(['#a5d8f5','#2c6ea8','#173a5e'],.14+solarNow().darkness*.72,31+i*7);
    const side=new THREE.MeshPhongMaterial({map:tex,shininess:55,specular:0x9fd8ff});
    const m=new THREE.Mesh(new THREE.BoxGeometry(1.65,h,1.65),
      [side,side,mat(0x334155),mat(0x334155),side,side]);
    m.position.set((i-(heights.length-1)/2)*1.85,h/2+.5,(i%2? .85:-.7));
    m.castShadow=true;g.add(m);});
  if(tier>=3||me){const dome=new THREE.Mesh(new THREE.SphereGeometry(1.55,16,10,0,Math.PI*2,0,Math.PI/2),
      mat(0x0f766e));dome.position.y=8;g.add(dome);
    const flag=box(1.7,.85,.07,new THREE.Color(color||'#2471a3').getHex(),.9,10.1,0,g);
    cyl(.05,.05,2.2,0xe7c46a,0,9.6,0,g,6);}
  return g;
}
function greatCirclePoints(a,b,alt,segments){
  const pts=[],va=a.clone().normalize(),vb=b.clone().normalize();
  const angle=va.angleTo(vb);
  for(let i=0;i<=(segments||48);i++){
    const t=i/(segments||48);
    let v;
    if(angle<.0001)v=va.clone();
    else{
      const s=Math.sin(angle);
      v=va.clone().multiplyScalar(Math.sin((1-t)*angle)/s)
        .add(vb.clone().multiplyScalar(Math.sin(t*angle)/s));
    }
    pts.push(v.normalize().multiplyScalar(GLOBE_R+Math.sin(t*Math.PI)*(alt||4)));
  }
  return pts;
}
/* مسافة كاميرا تُظهر الكرة كاملة عند الفتح دون تصغير يدوي، وتبقى كبيرة تملأ عرض الشاشة:
   تُحسب من نسبة أبعاد الحاوية وزاوية الرؤية، فعلى الجوال الطولي تبتعد بما يكفي لاحتواء القطر كاملًا. */
function globeFitDist(el){
  const w=el?.clientWidth||390,h=el?.clientHeight||700;
  const aspect=Math.max(.3,Math.min(2.4,w/Math.max(1,h)));
  const vHalf=42*Math.PI/360; /* نصف زاوية الرؤية العمودية */
  const hHalf=Math.atan(Math.tan(vHalf)*aspect);
  const fitR=GLOBE_R*1.24; /* الكرة + الغلاف الجوي + هامش للعلامات */
  return Math.max(86,Math.min(215,fitR/Math.sin(Math.min(vHalf,hHalf))));
}

/* خطوط الطول والعرض على الكرة (graticule): شبكة كل 15° يستطيع بها
   اللاعب تحديد موقع كل مدينة، وخط الاستواء وخط غرينتش أبرز بالذهبي،
   مع تسميات درجات صغيرة على الاستواء وخط غرينتش. */
const _degTexCache={};
function degreeLabel(text){
  if(!_degTexCache[text]){
    const cv=document.createElement('canvas');cv.width=160;cv.height=64;
    const g=cv.getContext('2d');
    g.fillStyle='rgba(6,16,32,.72)';g.beginPath();g.roundRect(6,8,148,48,20);g.fill();
    g.strokeStyle='rgba(125,211,252,.8)';g.lineWidth=2;g.stroke();
    g.textAlign='center';g.textBaseline='middle';
    g.font='800 30px Tahoma,Arial';g.fillStyle='#e0f2fe';g.fillText(text,80,33);
    _degTexCache[text]=new THREE.CanvasTexture(cv);}
  const sp=new THREE.Sprite(new THREE.SpriteMaterial(
    {map:_degTexCache[text],transparent:true,depthWrite:false,depthTest:true}));
  sp.scale.set(6,2.4,1);sp.renderOrder=4;return sp;
}
function addGraticule(root){
  const R=GLOBE_R*1.006, minor=[], major=[];
  const seg=(arr,a,b)=>{arr.push(a.x,a.y,a.z,b.x,b.y,b.z);};
  for(let lat=-75;lat<=75;lat+=15) /* خطوط العرض */
    for(let lon=-180;lon<180;lon+=3)
      seg(lat===0?major:minor,latLonToVec3(lat,lon,R),latLonToVec3(lat,lon+3,R));
  for(let lon=-180;lon<180;lon+=15) /* خطوط الطول */
    for(let lat=-87;lat<87;lat+=3)
      seg(lon===0?major:minor,latLonToVec3(lat,lon,R),latLonToVec3(lat+3,lon,R));
  const mk=(arr,color,opacity)=>{
    const geo=new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(arr,3));
    const lines=new THREE.LineSegments(geo,new THREE.LineBasicMaterial(
      {color,transparent:true,opacity,depthWrite:false}));
    lines.renderOrder=3;root.add(lines);};
  mk(minor,0xbfe3ff,.45);   /* شبكة خفيفة لا تحجب القارات */
  mk(major,0xffd97a,.9);    /* الاستواء وغرينتش ذهبيان واضحان */
  for(let lon=-150;lon<=180;lon+=30){ /* تسميات الطول على الاستواء */
    const sp=degreeLabel(lon===0?'0°':Math.abs(lon)+'°'+(lon>0?'E':'W'));
    sp.position.copy(latLonToVec3(0,lon,GLOBE_R*1.035));root.add(sp);}
  for(let lat=-60;lat<=60;lat+=30){ if(!lat)continue; /* تسميات العرض على غرينتش */
    const sp=degreeLabel(Math.abs(lat)+'°'+(lat>0?'N':'S'));
    sp.position.copy(latLonToVec3(lat,0,GLOBE_R*1.035));root.add(sp);}
}

/* إضاءة خفيفة مؤقتة عند نقطة الضغط على الكرة (مكان نقل/قاعدة أو مدينة مضغوطة):
   نبضة توهج ذهبية خفيفة تدل على المكان المضغوط ثم تنطفئ وحدها بعد ثوانٍ */
function addTapHighlight(view,root,anim){
  if(!view.tapHighlight)return;
  const {x,y}=view.tapHighlight;
  const ll=cityLatLon({position:{x,y}});
  const normal=latLonToVec3(ll.lat,ll.lon,1).normalize();
  const group=new THREE.Group();
  const glow=new THREE.Mesh(new THREE.CircleGeometry(4.6,36),
    new THREE.MeshBasicMaterial({color:0xffd34d,transparent:true,opacity:.38,
      blending:THREE.AdditiveBlending,depthWrite:false}));
  glow.position.copy(normal.clone().multiplyScalar(GLOBE_R+.32));
  glow.quaternion.setFromUnitVectors(new THREE.Vector3(0,0,1),normal);
  glow.renderOrder=7;group.add(glow);
  const ring=new THREE.Mesh(new THREE.TorusGeometry(3.5,.3,10,56),
    new THREE.MeshBasicMaterial({color:0xffd34d,transparent:true,opacity:.98}));
  ring.position.copy(normal.clone().multiplyScalar(GLOBE_R+.42));
  ring.quaternion.setFromUnitVectors(new THREE.Vector3(0,0,1),normal);
  ring.renderOrder=8;group.add(ring);
  const ring2=new THREE.Mesh(new THREE.TorusGeometry(4.9,.16,8,56),
    new THREE.MeshBasicMaterial({color:0x67e8f9,transparent:true,opacity:.9}));
  ring2.position.copy(normal.clone().multiplyScalar(GLOBE_R+.4));
  ring2.quaternion.setFromUnitVectors(new THREE.Vector3(0,0,1),normal);
  ring2.renderOrder=8;group.add(ring2);
  const beam=new THREE.Mesh(new THREE.CylinderGeometry(.22,.5,9,10),
    new THREE.MeshBasicMaterial({color:0xffd34d,transparent:true,opacity:.55,
      blending:THREE.AdditiveBlending,depthWrite:false}));
  beam.position.copy(normal.clone().multiplyScalar(GLOBE_R+4.6));
  beam.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),normal);
  beam.renderOrder=8;group.add(beam);
  const dot=new THREE.Mesh(new THREE.SphereGeometry(.62,16,12),
    new THREE.MeshBasicMaterial({color:0xffffff,transparent:true,opacity:.98}));
  dot.position.copy(normal.clone().multiplyScalar(GLOBE_R+.55));dot.renderOrder=9;group.add(dot);
  group.traverse(o=>{if(o.material)o.material.userData.baseOpacity=o.material.opacity;});
  root.add(group);view.tapHighlightGroup=group;
  const born=performance.now();
  anim.push((dt,t)=>{
    if(view.tapHighlightGroup!==group)return;
    const age=(performance.now()-born)/1000;
    if(age>1){ /* إضاءة ثانية واحدة فقط ثم تنطفئ وحدها بعد أن تدل على المكان */
      view.tapHighlight=null;view.tapHighlightGroup=null;
      if(group.parent)group.parent.remove(group);disposeGroup(group);return;}
    const fade=age<.55?1:Math.max(0,1-(age-.55)/.45);
    group.traverse(o=>{if(o.material)o.material.opacity=(o.material.userData.baseOpacity??.9)*fade;});
    const pulse=1+Math.sin(t*4.2)*.13;
    ring.scale.set(pulse,pulse,1);
    const pulse2=1+Math.sin(t*4.2+1.4)*.1;
    ring2.scale.set(pulse2,pulse2,1);
    glow.material.opacity=(.3+Math.abs(Math.sin(t*4.2))*.25)*fade;
  });
}

function buildGlobe(view,pts,opts){
  const scene=view.scene;
  const savedEffects=view.effects||[]; /* مشاهد هجوم جارية لا تُحذف عند إعادة بناء الكرة */
  while(scene.children.length){const o=scene.children.pop();scene.remove(o);
    if(!savedEffects.some(e=>e.group===o))disposeGroup(o);}
  scene.background=new THREE.Color(0x0a2242);scene.fog=null; /* سماء زرقاء مضيئة لا سواد */
  const root=new THREE.Group();scene.add(root);const anim=view.anim=[];view.globeRoot=root;view.tapHighlightGroup=null;
  savedEffects.forEach(e=>scene.add(e.group));
  scene.add(new THREE.HemisphereLight(0xd8ecff,0x33506e,.95)); /* إضاءة محيطة قوية: الغيوم والمدن واضحة حتى ليلًا */
  scene.add(new THREE.AmbientLight(0xbdd8ff,.55));
  const sun=new THREE.DirectionalLight(0xfff2cc,1.7);scene.add(sun);
  // نجوم حول الكرة
  const starPts=[];
  for(let i=0;i<(lowEnd?500:1100);i++){
    const v=new THREE.Vector3(rnd(i)-.5,rnd(i+31)-.5,rnd(i+57)-.5).normalize()
      .multiplyScalar(165+rnd(i+7)*70);
    starPts.push(v.x,v.y,v.z);
  }
  const starGeo=new THREE.BufferGeometry();
  starGeo.setAttribute('position',new THREE.Float32BufferAttribute(starPts,3));
  root.add(new THREE.Points(starGeo,new THREE.PointsMaterial(
    {color:0xffffff,size:.75,sizeAttenuation:true,transparent:true,opacity:.9})));
  const tex=earthTextures();
  const earthMat=new THREE.ShaderMaterial({
    uniforms:{dayMap:{value:tex.day},nightMap:{value:tex.night},specMap:{value:tex.spec},bumpMap:{value:tex.bump},
      sunDir:{value:sunDirection()}},
    vertexShader:`varying vec2 vUv;varying vec3 vNormal;varying vec3 vWorldPos;
      void main(){vUv=uv;vNormal=normalize(mat3(modelMatrix)*normal);
      vec4 wp=modelMatrix*vec4(position,1.0);vWorldPos=wp.xyz;
      gl_Position=projectionMatrix*viewMatrix*wp;}`,
    fragmentShader:`uniform sampler2D dayMap;uniform sampler2D nightMap;uniform sampler2D specMap;
      uniform sampler2D bumpMap;
      uniform vec3 sunDir;varying vec2 vUv;varying vec3 vNormal;varying vec3 vWorldPos;
      float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
      float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
        return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
                   mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
      float fbm(vec2 p){float v=0.0,a=0.5;
        for(int i=0;i<5;i++){v+=a*noise(p);p*=2.03;a*=0.5;}return v;}
      vec3 perturb(vec3 N,vec3 pos,vec2 uv){
        vec3 qx=dFdx(pos),qy=dFdy(pos);
        float H=texture2D(bumpMap,uv).r;
        float hx=dFdx(H),hy=dFdy(H);
        vec3 R1=cross(qy,N),R2=cross(N,qx);
        float det=dot(qx,R1);
        vec3 grad=sign(det)*(hx*R1+hy*R2);
        return normalize(abs(det)*N-2.6*grad);}
      void main(){vec3 N=perturb(normalize(vNormal),vWorldPos,vUv);
      vec3 S=normalize(sunDir);
      vec3 V=normalize(cameraPosition-vWorldPos);
      float d=dot(N,S);
      float mixv=1.0; /* نهار ثابت على الكرة كلها: لا جانب ليلي */
      float detail=fbm(vUv*vec2(420.0,210.0));
      float micro=fbm(vUv*vec2(1500.0,750.0));
      vec3 dayTex=texture2D(dayMap,vUv).rgb;
      vec3 day=dayTex*(0.9+0.24*detail)*(0.96+0.1*micro)
        *(0.94+0.3*max(d,0.0)); /* نهار ساطع واضح على كل الوجوه */
      /* ليل خفيف واقعي: قارات وبحار مقروءة بضوء قمري + أضواء مدن، لا ظلام دامس */
      vec3 night=dayTex*vec3(0.34,0.42,0.58)+texture2D(nightMap,vUv).rgb*1.5;
      vec3 col=mix(night,day,mixv);
      float ocean=texture2D(specMap,vUv).r;
      vec3 H=normalize(S+V);
      float spec=pow(max(dot(N,H),0.0),90.0)*ocean*(0.35+0.65*smoothstep(-0.4,0.5,d))*(0.65+0.7*micro);
      col+=vec3(1.0,0.93,0.78)*spec*0.85;
      float fres=pow(1.0-max(dot(N,V),0.0),3.0);
      col+=vec3(0.3,0.6,1.0)*fres*(0.18+0.5*mixv);
      /* لا توهج غروب: نهار ثابت */
      /* الشيدر المخصص لا يحوّل الألوان تلقائيًا: بلا هذا التحويل تبدو الخريطة مظلمة جدًا */
      col=pow(max(col,vec3(0.0)),vec3(0.4545));
      gl_FragColor=vec4(col,1.0);}`});
  const earth=new THREE.Mesh(new THREE.SphereGeometry(GLOBE_R,lowEnd?56:88,lowEnd?38:60),earthMat);
  root.add(earth);view.earth=earth;
  const clouds=new THREE.Mesh(new THREE.SphereGeometry(GLOBE_R*1.02,lowEnd?44:64,lowEnd?30:44),
    new THREE.MeshLambertMaterial({map:tex.cloud,transparent:true,opacity:.58,depthWrite:false})); /* غيوم أخف لا تحجب الخريطة */
  root.add(clouds);
  const clouds2=new THREE.Mesh(new THREE.SphereGeometry(GLOBE_R*1.045,lowEnd?36:52,lowEnd?24:36),
    new THREE.MeshLambertMaterial({map:tex.cloud,transparent:true,opacity:.2,depthWrite:false}));
  clouds2.rotation.y=2.1;clouds2.rotation.z=.06;root.add(clouds2);
  const atmosphere=new THREE.Mesh(new THREE.SphereGeometry(GLOBE_R*1.17,56,38),
    new THREE.ShaderMaterial({side:THREE.BackSide,transparent:true,depthWrite:false,
      blending:THREE.AdditiveBlending,
      vertexShader:`varying vec3 vNormal;void main(){
        vNormal=normalize(normalMatrix*normal);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
      fragmentShader:`varying vec3 vNormal;void main(){
        float intensity=pow(0.7-dot(vNormal,vec3(0.0,0.0,1.0)),3.4);
        gl_FragColor=vec4(0.28,0.6,1.0,1.0)*intensity*1.5;}`}));
  root.add(atmosphere);
  const rim=new THREE.Mesh(new THREE.SphereGeometry(GLOBE_R*1.012,56,38),
    new THREE.ShaderMaterial({transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,
      vertexShader:`varying vec3 vNormal;varying vec3 vView;
        void main(){vNormal=normalize(mat3(modelMatrix)*normal);
        vec4 wp=modelMatrix*vec4(position,1.0);
        vView=normalize(cameraPosition-wp.xyz);
        gl_Position=projectionMatrix*viewMatrix*wp;}`,
      fragmentShader:`varying vec3 vNormal;varying vec3 vView;void main(){
        float f=pow(1.0-abs(dot(normalize(vNormal),normalize(vView))),4.0);
        gl_FragColor=vec4(0.45,0.75,1.0,1.0)*f*0.75;}`}));
  root.add(rim);
  addGraticule(root); /* خطوط الطول والعرض لتحديد موقع كل مدينة */
  addTapHighlight(view,root,anim); /* نبضة الإضاءة المؤقتة */
  const moonCv=document.createElement('canvas');moonCv.width=256;moonCv.height=128;
  if(!buildGlobe._moonTex){
  const mg=moonCv.getContext('2d');mg.fillStyle='#c8ccd2';mg.fillRect(0,0,256,128);
  for(let i=0;i<260;i++){const x=rnd(i*3)*256,y=rnd(i*7)*128,r=1.5+rnd(i*11)*9;
    const rg=mg.createRadialGradient(x,y,0,x,y,r);
    rg.addColorStop(0,'rgba(90,96,106,.55)');rg.addColorStop(.8,'rgba(150,156,166,.35)');
    rg.addColorStop(1,'rgba(255,255,255,0)');mg.fillStyle=rg;
    mg.beginPath();mg.arc(x,y,r,0,7);mg.fill();}
  buildGlobe._moonTex=new THREE.CanvasTexture(moonCv);}
  const moon=new THREE.Mesh(new THREE.SphereGeometry(3.4,24,18),
    new THREE.MeshPhongMaterial({map:buildGlobe._moonTex,shininess:4}));
  moon.position.set(-72,42,-95);root.add(moon);
  const self=pts[0],selfLL=cityLatLon(self);
  const selfVec=latLonToVec3(selfLL.lat,selfLL.lon,GLOBE_R);
  view.cityPos={};view.cityHits=[];
  const hitMat=new THREE.MeshBasicMaterial({transparent:true,opacity:0,depthWrite:false,colorWrite:false});
  /* منع تداخل بطاقات المدن: بطاقة المدينة القريبة من أخرى تُرفع وتُصغّر */
  const _normals=pts.map(c=>{const ll=cityLatLon(c);
    return latLonToVec3(ll.lat,ll.lon,1).normalize();});
  const _labelAlt=pts.map((c,i)=>{
    let near=0;
    for(let j=0;j<i;j++)if(_normals[i].angleTo(_normals[j])<0.17)near++;
    return {alt:3.4+near*3.4,scale:near?Math.max(.62,1-near*.16):1,hide:near>=3&&!c.me};
  });
  pts.forEach((c,idx)=>{
    const ll=cityLatLon(c),vec=latLonToVec3(ll.lat,ll.lon,GLOBE_R);
    const normal=vec.clone().normalize();
    view.cityPos[c.me?'me':c.id]=vec.clone();
    const hideMarker=!!(c.isOwner&&!c.me); /* مدينتك تظهر لك دائمًا؛ عاصمة المالك لا تظهر للاعبين الآخرين */
    const p=c.me?99999:(c.warPowerApprox||0);
    const tier=c.me?3:p>=9000?3:p>=3000?2:p>=800?1:0;
    /* 3.6.71 بطلب وليد: القاعدة كما كانت قبل تمامًا لا قلعة، ولا تُغيَّر
       أي صورة سابقة؛ الإصلاح فقط أنها تظهر بعد إرسالها ووصولها */
    const g=miniCity(c.color,tier,!!c.me);
    g.scale.setScalar(c.me?.52:c.isBase?.34:.44);
    g.position.copy(normal.clone().multiplyScalar(GLOBE_R+.12));
    g.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),normal);
    const baseMarch=!!(c.isBase&&['enroute','returning'].includes(c.status)&&c.arriveAt>Date.now()-1000);
    if(!hideMarker&&!baseMarch)root.add(g); /* القاعدة لا تظهر مبنية قبل وصول مسيرتها */
    const selected=opts.selectedId&&c.id===opts.selectedId;
    const ring=new THREE.Mesh(new THREE.TorusGeometry(c.me?3.6:selected?3.4:2.9,.16,8,48),
      new THREE.MeshBasicMaterial({color:c.me||selected?0xf1c40f:c.underPeace?0xffffff:0x7dd3fc,
        transparent:true,opacity:.95}));
    ring.position.copy(normal.clone().multiplyScalar(GLOBE_R+.3));
    ring.quaternion.setFromUnitVectors(new THREE.Vector3(0,0,1),normal);
    if(!hideMarker)root.add(ring);
    anim.push((dt,t)=>{const s=1+Math.sin(t*2.7+idx)*.08;ring.scale.set(s,s,1);});
    const beam=new THREE.Mesh(new THREE.CylinderGeometry(.13,.24,c.me?7:5.6,8),
      new THREE.MeshBasicMaterial({color:c.me?0xf1c40f:0x7dd3fc,transparent:true,opacity:.72}));
    beam.position.copy(normal.clone().multiplyScalar(GLOBE_R+3.1));
    beam.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),normal);
    if(!hideMarker&&!baseMarch)root.add(beam);
    /* 3.6.68 ببلاغ وليد: أثناء إنشاء قاعدة وانتقالها تظهر مسيرة لهم على
       الكرة كالهجوم لحين الوصول لموقع القاعدة المنشأة: خط متقطع أخضر من
       مدينة صاحبها إلى موقع القاعدة، وطائرتان ودبابات/مدرعات تتحرك بنسبة
       عدّاد الوصول الفعلي (والتسريع يقرّبها)، وتختفي المسيرة والخط عند
       الوصول فتظهر القاعدة. الاستدعاء مسيرة عودة بنفس المشهد عكسيًا. */
    if(baseMarch){
      const originPos=c.originPosition||(c.mine?pts[0].position:null);
      if(originPos){
        const oLL=cityLatLon({position:originPos});
        const originVec=latLonToVec3(oLL.lat,oLL.lon,GLOBE_R+2.2);
        const destVec=vec.clone().normalize().multiplyScalar(GLOBE_R+2.2);
        const fromVec=c.status==='returning'?destVec:originVec;
        const toVec=c.status==='returning'?originVec:destVec;
        const marchPts=[];for(let q=0;q<=56;q++){const k=q/56;
          marchPts.push(fromVec.clone().lerp(toVec,k).normalize()
            .multiplyScalar(GLOBE_R+2.5+Math.sin(k*Math.PI)*13));}
        const marchLine=new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(marchPts),
          new THREE.LineDashedMaterial({color:0x4ade80,transparent:true,opacity:.95,
            dashSize:1.4,gapSize:.8}));
        marchLine.renderOrder=8;marchLine.computeLineDistances();root.add(marchLine);
        const marchPos=(k,alt)=>fromVec.clone().lerp(toVec,Math.max(0,Math.min(1,k))).normalize()
          .multiplyScalar(GLOBE_R+alt+Math.sin(Math.max(0,Math.min(1,k))*Math.PI)*13);
        const marchJets=[],marchTanks=[],marchArrows=[];
        /* أسهم واضحة على المسيرة باتجاه الحركة حتى تُرى خروجًا وعودة */
        for(let i=0;i<3;i++){const arw=new THREE.Mesh(
          new THREE.ConeGeometry(.85,2.6,10),
          new THREE.MeshBasicMaterial({color:0x4ade80,transparent:true,opacity:.95}));
          arw.visible=false;arw.renderOrder=9;root.add(arw);marchArrows.push(arw);}
        for(let i=0;i<2;i++){const j=jet(0x14532d,i?'rafale':'fighter');
          j.scale.setScalar(.72);j.visible=false;j.renderOrder=3;root.add(j);marchJets.push(j);}
        for(let i=0;i<3;i++){const tk=i===1?apcMesh():tankMesh();
          tk.scale.setScalar(1.0);tk.visible=false;tk.renderOrder=3;root.add(tk);marchTanks.push(tk);}
        anim.push(()=>{
          const nowMs=Date.now();
          /* 3.6.78: أوقات المسيرة حيّة من آخر تحديث — التسريع يقرّبها
             دون إعادة بناء الكرة كل مرة فلا تبيضّ الشاشة */
          const _lt=(view._marchTimes||{})[c.id]||{};
          const _arr=_lt.baseArrive||c.arriveAt;
          const depart=_lt.baseDepart||c.departAt||(_arr-60000);
          const prog=Math.max(0,Math.min(1,(nowMs-depart)/Math.max(1000,_arr-depart)));
          const on=nowMs<_arr;
          marchLine.visible=on;
          marchJets.forEach((j,i)=>{
            const k=Math.max(0,Math.min(1,prog+(i?-.018:.018))); /* طائرتان متفرقتان على المسيرة */
            j.visible=on;if(!on)return;
            const pos=marchPos(k,5.2+i*1.1),ahead=marchPos(Math.min(1,k+.03),5.2+i*1.1);
            j.position.copy(pos);
            orientUpright(j,ahead.sub(pos),pos.clone().normalize());
          });
          marchArrows.forEach((arw,i)=>{
            const k=Math.max(0,Math.min(1,prog-.10+i*.10));
            arw.visible=on;if(!on)return;
            const pos=marchPos(k,3.4),ahead=marchPos(Math.min(1,k+.03),3.4);
            arw.position.copy(pos);
            const tan=ahead.sub(pos);
            if(tan.lengthSq()>0.0001)arw.quaternion.setFromUnitVectors(
              new THREE.Vector3(0,1,0),tan.normalize());
          });
          marchTanks.forEach((tk,i)=>{
            const k=Math.max(0,Math.min(1,prog-i*.022));
            tk.visible=on;if(!on)return;
            const pos=marchPos(k,.9),ahead=marchPos(Math.min(1,k+.03),.9);
            tk.position.copy(pos);
            const tan=ahead.sub(pos);
            if(tan.lengthSq()>0.0001)tk.quaternion.setFromUnitVectors(
              new THREE.Vector3(1,0,0),tan.normalize());
          });
        });
      }
    }
    /* شعلة نار صغيرة واقعية على المدينة المضروبة لمدة دقيقة بعد الضربات المصيبة فقط
       (recentHitAt من الخادم لا يُحسب إلا لمعركة damage>0، فلا نار إن صُدّ الهجوم) */
    const burning=!!c.recentHitAt&&Date.now()-c.recentHitAt<60e3;
    const clientFire=((view.cityFireUntil||{})[c.id]||0)>Date.now();
    if(burning&&!clientFire){ /* إن اشتعلت نار المشهد فور الإصابة فلا نكررها */
      const hitAt=c.recentHitAt;
      const base=normal.clone().multiplyScalar(GLOBE_R+.55); /* شعلة النار دائمًا تحت عند قاعدة المدينة */
      /* دخان ونار قليلة واضحة على المدينة المضروبة تبقى دقيقة بعد
         مغادرة الطائرات: ثلاث شعلات صغيرة ودخان متصاعد حولها */
      const flames=[];
      let _ft=new THREE.Vector3(0,1,0).cross(normal);
      if(_ft.lengthSq()<0.01)_ft=new THREE.Vector3(1,0,0).cross(normal);
      _ft.normalize(); const _fb=normal.clone().cross(_ft).normalize();
      for(let fi=0;fi<3;fi++){
        const flame=makeFlame(fi?3.6:4.8);
        flame.position.copy(base).add(_ft.clone().multiplyScalar((fi-1)*1.9))
          .add(_fb.clone().multiplyScalar(fi===1?1.2:-.7));
        flame.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),normal);
        flame.renderOrder=6;flame.traverse(o=>{if(o.material){o.material.depthTest=true;o.renderOrder=6;}});
        root.add(flame);flames.push(flame); /* تختفي خلف الكرة */
      }
      const smokes=[];
      for(let j=0;j<16;j++){ /* دخان أطول للأعلى فوق الشعلة */
        const puff=new THREE.Mesh(new THREE.SphereGeometry(.42+j*.13,9,7),
          new THREE.MeshLambertMaterial({color:j%2?0x3f3a36:0x57504a,transparent:true,opacity:.5,depthWrite:false}));
        puff.renderOrder=5;puff.userData={j};root.add(puff);smokes.push(puff);
      }
      anim.push((dt,t)=>{
        const age=(Date.now()-hitAt)/1000;
        const facing=normal.dot(view.cam.position.clone().normalize())>-0.25;
        const on=age>=0&&age<60&&facing; /* دقيقة كاملة بعد الإصابة ثم تختفي */
        flames.forEach((flame,fi)=>{flame.visible=on;
          if(on){const f=1+Math.sin(t*11+idx+fi*2)*.18;
            flame.scale.set(f,1+Math.sin(t*13+idx+fi)*.24,f);}});
        smokes.forEach((puff,j)=>{
          const k=((t*.30+j*.15)%1);
          puff.visible=on;
          if(on){puff.position.copy(base).add(normal.clone().multiplyScalar(2.6+k*12.5))
              .add(_ft.clone().multiplyScalar(Math.sin(j*2.4)*1.3+k*1.6));
            puff.scale.setScalar(.9+k*2.3);puff.material.opacity=.55*(1-k*.75);}
        });
      });
    }
    if(!hideMarker&&(idx<18||c.me||c.isBase||selected)&&(!_labelAlt[idx].hide||c.isBase)){
      const eta=c.inboundAttack?Math.max(0,Math.ceil((c.inboundAttack.arriveAt-Date.now())/1000)):null;
      /* 3.6.70: بطاقة القاعدة دائمة تبين أن هنا قاعدة عسكرية وقوتها،
         حتى يعرف وليد واللاعبون أن الموقع قاعدة بعد وصول الجيش */
      const sub=c.isBase
        ?(c.status==='active'
          ?`🏕️ قاعدة عسكرية • ⚔️ ${Math.round(c.warPowerApprox||0).toLocaleString('en')}`
          :c.status==='returning'?'↩️ قاعدة عائدة لمدينتها':'🚀 قاعدة في الطريق')
        :(selected||c.me)
        ?`⭐ ${c.palaceLevel??'—'} • ⚔️ ${Math.round(c.warPowerApprox||0).toLocaleString('en')}`
          +((c.damagePct||0)>=5?` • 🔥 ${c.damagePct}%`:'')
          +(eta!=null?` • ⏳ ${Math.floor(eta/60)}:${String(eta%60).padStart(2,'0')}`:'')
        :''; /* الاسم دائمًا، وبقية المعلومات عند الضغط فقط */
      const label=cityLabelSprite(c.me?(opts.labels?.you||'Your city'):c.name,sub,burning);
      /* اسم المدينة بجانب المدينة لا فوق رأسها حتى يظهر الهجوم ولا يغطي
         الاسم على الهجمة: إزاحة جانبية مماسية مع ارتفاع قليل */
      let _side=new THREE.Vector3(0,1,0).cross(normal);
      if(_side.lengthSq()<0.01)_side=new THREE.Vector3(1,0,0).cross(normal);
      _side.normalize();
      label.position.copy(normal.clone().multiplyScalar(GLOBE_R+_labelAlt[idx].alt)
        .add(_side.multiplyScalar(11.5)));
      label.scale.multiplyScalar(_labelAlt[idx].scale);
      label.material.depthTest=true; /* اسم المدينة يختفي خلف الكرة أيضًا */
      root.add(label);
    }
    /* هجوم جوي على الكرة: مقاتلات تحلّق وتطلق صواريخ تنفجر على المدينة */
    const airRaid=(c.inboundAttack&&['air','combined','missile','ground'].includes(c.inboundAttack.mode))
      ||(c.recentHitAt&&Date.now()-c.recentHitAt<90e3)
      ||(c.returningAttack&&Date.now()<c.returningAttack.arriveAt); /* الطائرتان عائدتان بعدّاد العودة الفعلي */
    if(airRaid){
      /* نافذة مشهد الهجوم: لا تغيير دقة/حجم لوحة فيها حتى لا تبيضّ الشاشة عند الضربة */
      /* 3.6.78 ببلاغ وليد: نافذة الحماية تمتد طوال المسيرة والعودة كلها
         لا حول لحظة الضربة فقط — أثناء عودة القوات (دقائق) كان تغيير
         الدقة/الحجم يعود فيمسح اللوحة وتبيضّ الشاشة بعدّاد العودة */
      const _marchEnd=Math.max(c.inboundAttack?.arriveAt||0,
        c.returningAttack?.arriveAt||0,(c.recentHitAt||0)+90000);
      if(_marchEnd>Date.now())
        view._attackUntil=Math.max(view._attackUntil||0,_marchEnd+5000);
      /* تسلسل وليد: صواريخ من اليمين بدخان تضرب من الجهة اليمنى، تتبعها
         الدبابات ببطء تضرب ثم تغادر، ثم الطائرات من نفس الاتجاه تحوم حول
         المدينة وتضربها وتعود من الجهة الأخرى. سرعات واقعية. */
      const _camDir2=view.cam.getWorldDirection(new THREE.Vector3());
      let tangent2=_camDir2.clone().cross(new THREE.Vector3(0,1,0)).normalize();
      tangent2=tangent2.sub(normal.clone().multiplyScalar(tangent2.dot(normal))).normalize();
      if(tangent2.lengthSq()<0.01)tangent2=new THREE.Vector3(0,1,0).cross(normal).normalize();
      const bitangent2=normal.clone().cross(tangent2).normalize();
      const target=normal.clone().multiplyScalar(GLOBE_R+1.6);
const _atk=pts.find(p=>((c.inboundAttack&&p.id===c.inboundAttack.attackerCityId)||(c.returningAttack&&p.id===c.returningAttack.attackerCityId)));
      /* 3.6.66 ببلاغ وليد: الهجوم من القاعدة يصدر خطه المتقطع وهجومه من
         القاعدة التي فعّلها لا من المدينة — موقع الانطلاق المحفوظ (from_x/y)
         يتقدم على مدينة المهاجم متى كان الهجوم من قاعدة، ذهابًا وعودة */
      const _atkInfo=c.inboundAttack||c.returningAttack;
      const _atkPos=(_atkInfo?.fromBaseId&&_atkInfo?.attackerPosition)
        ?{position:_atkInfo.attackerPosition}
        :(_atk||(c.inboundAttack?.attackerPosition?{position:c.inboundAttack.attackerPosition}:(c.returningAttack?.attackerPosition?{position:c.returningAttack.attackerPosition}:null)));
      const originVec=_atkPos?latLonToVec3(cityLatLon(_atkPos).lat,cityLatLon(_atkPos).lon,GLOBE_R+2.2)
        :selfVec.clone().normalize().multiplyScalar(GLOBE_R+2.2); /* من مدينة المهاجم فعليًا */
      const ballisticPos=(k,alt)=>originVec.clone().lerp(vec,k).normalize()
        .multiplyScalar(GLOBE_R+alt);
      /* خط متقطع للهجوم فقط: يظهر على المدينة المقصودة أثناء الهجوم ويتبعه
         الصاروخ والطائرات، وفي عدم الهجوم لا خطوط تربط المدن */
      const attackLinePts=[];for(let q=0;q<=56;q++){const k=q/56;
        attackLinePts.push(originVec.clone().lerp(vec,k).normalize()
          .multiplyScalar(GLOBE_R+2.5+Math.sin(k*Math.PI)*16));}
      /* خط متقطع أحمر واضح من مدينة المهاجم إلى مدينتك أثناء الهجوم عليك،
         يختفي بانتهاء الهجوم وعودة القوات؛ وهجومك أنت خطه ذهبي */
      const attackLine=new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(attackLinePts),
        new THREE.LineDashedMaterial({color:c.me?0xff2222:0xffd97a,transparent:true,opacity:.95,
          dashSize:1.4,gapSize:.8}));
      attackLine.renderOrder=8;
      attackLine.computeLineDistances();root.add(attackLine);
      const mkMissile=(scale,trailCol)=>{
        const m=new THREE.Group();
        const mb=cyl(.1,.12,1.5,0xe8edf2,0,0,0,m,8);mb.rotation.z=Math.PI/2;
        const mt=new THREE.Mesh(new THREE.ConeGeometry(.1,.4,8),mat(0xc0392b));
        mt.rotation.z=-Math.PI/2;mt.position.x=.95;m.add(mt);
        const trail=new THREE.Mesh(new THREE.ConeGeometry(.26,2.4,8),
          new THREE.MeshBasicMaterial({color:trailCol,transparent:true,opacity:.92}));
        trail.rotation.z=Math.PI/2;trail.position.x=-1.9;m.add(trail);
        m.scale.setScalar(scale);m.renderOrder=2;m.visible=false;root.add(m);return m;};
      const mkBoom=()=>{const b=new THREE.Mesh(new THREE.SphereGeometry(1.9,14,10),
          new THREE.MeshBasicMaterial({color:0xff7a1a,transparent:true,opacity:0,
            blending:THREE.AdditiveBlending,depthWrite:false}));
        b.renderOrder=2;b.visible=false;root.add(b);return b;};
      /* المرحلة ١: صلية صواريخ بدخان خلفها */
      const balMissiles=[],balBooms=[],balTrails=[];
      for(let i=0;i<4;i++){
        balMissiles.push(mkMissile(1.25,0xff8c42));balBooms.push(mkBoom());
        const tr=[];for(let q=0;q<20;q++){
          const puff=new THREE.Mesh(new THREE.SphereGeometry(.42,8,6),
            new THREE.MeshLambertMaterial({color:0xc7d0da,transparent:true,opacity:0,depthWrite:false}));
          puff.visible=false;puff.renderOrder=1;root.add(puff);tr.push(puff);}
        balTrails.push(tr);}
      /* المرحلة ٣: طائرات من نفس الاتجاه تحوم حول المدينة وتضربها وتعود من الجهة الأخرى */
      const raidJ=[],raidM=[],raidB=[];
      for(let i=0;i<2;i++){
        const j=jet(0x7f1d1d,i?'rafale':'fighter');j.scale.setScalar(.62);
        j.visible=false;j.renderOrder=2;root.add(j);raidJ.push(j);
        for(let k2=0;k2<2;k2++){raidM.push(mkMissile(.8,0xffb020));raidB.push(mkBoom());}}
      const orbitC=normal.clone().multiplyScalar(GLOBE_R+5.4);
      const orbitPos=(i,lt)=>{
        const a0=i*.55;
        const a=a0+Math.max(0,Math.min(1,(lt-2.2)/4.0))*Math.PI*1.5;
        return orbitC.clone()
          .add(tangent2.clone().multiplyScalar(Math.cos(a)*7.6))
          .add(bitangent2.clone().multiplyScalar(Math.sin(a)*7.6));};
      const jetPosAt=(i,lt)=>{
        const entry=orbitPos(i,2.2),exit=orbitPos(i,6.2);
const awayRight=originVec.clone().normalize().multiplyScalar(GLOBE_R+5.4);
        if(lt<2.2){const u=lt/2.2;return awayRight.clone().lerp(entry,u*u*(3-2*u));}
        if(lt<6.2)return orbitPos(i,lt);
        const u=Math.min(1,(lt-6.2)/2.2);
        /* عودة الطائرات على نفس الخط المتقطع الذي جاءت منه وبنفس مسار
           الهجوم عكسيًا إلى مدينة المهاجم، والدخان والنار القليلة باقية
           على المدينة المضروبة أثناء عودتها كما في السابق */
        const bk=.94*(1-u*u*(3-2*u));
        const back=originVec.clone().lerp(vec,bk).normalize()
          .multiplyScalar(GLOBE_R+2.5+Math.sin(bk*Math.PI)*16);
        const join=Math.min(1,u/.22),jw=join*join*(3-2*join);
        return exit.clone().lerp(back,jw);};
      /* المرحلة ٢: دبابات ومدرعات من اليمين ببطء واقعي تضرب ثم تغادر وتعود */
      const raidTanks=[],tankBooms=[];
const flank=originVec.clone(); /* الدبابات من مدينة المهاجم */
      for(let i=0;i<3;i++){
        const tk=i===1?apcMesh():tankMesh();tk.scale.setScalar(.85);
        tk.visible=false;tk.renderOrder=2;root.add(tk);raidTanks.push(tk);
        tankBooms.push(mkBoom());}
      let anchor=(c.recentHitAt||c.inboundAttack?.arriveAt||c.returningAttack?.departAt||Date.now())/1000;
      let inbound=(c.inboundAttack&&c.inboundAttack.arriveAt)?c.inboundAttack:null;
      let _launchSnd=false,_hitSnd=false; /* صوت انطلاق الصاروخ وصوت الضربة مرة واحدة لكل هجوم */
      anim.push((dt,t)=>{
        const nowMs=Date.now();
        /* 3.6.78 ببلاغ وليد: التسريع 5-6 مرات كان يعيد بناء الكرة كل مرة
           (توقيعها يحمل وقت الوصول) حتى ينهار سياق WebGL وتبيضّ الشاشة؛
           الآن الأوقات تُقرأ حيّة هنا والتسريع يقرّب القوات دون أي إعادة بناء */
        const _lt=(view._marchTimes||{})[c.id];
        if(_lt){inbound=(_lt.inbound&&_lt.inbound.arriveAt)?_lt.inbound:null;
          anchor=((_lt.recentHitAt||_lt.inbound?.arriveAt||_lt.returning?.departAt)||anchor*1000)/1000;}
        /* مزامنة مع عدّاد الوصول: القوات تُرى قادمة وكلما سارت اقتربت من
           المدينة، وتسريع المسيرة (ولو كُرّر) يقرّبها فورًا، وعند لحظة
           الوصول تنقضّ بسرعة رهيبة وتضرب بمشهد التحديث السابق الجمالي */
        if(inbound&&nowMs<inbound.arriveAt){attackLine.visible=true; /* الخط الأحمر طوال قدوم الهجوم */
          /* صوت الصاروخ لحظة انطلاقه فقط وبوجود صواريخ فعلًا: لا صوت
             عند دخول الخريطة وهجوم قديم في الطريق أو بلا صواريخ */
          if(!_launchSnd){_launchSnd=true;
            const _dep=inbound.departAt||0;
            if(['missile','combined'].includes(inbound.mode)&&_dep&&nowMs-_dep<4000)
              try{window.dispatchEvent(new CustomEvent('attack-launch-sound'));}catch(e){}}
          const depart=inbound.departAt||(inbound.arriveAt-60000);
          const prog=Math.max(0,Math.min(1,(nowMs-depart)/Math.max(1000,inbound.arriveAt-depart)));
          const pk=prog*0.9; /* تقترب حتى جوار المدينة ثم تنقضّ عند الوصول */
          balMissiles.forEach((m,i)=>{
            const kk=Math.max(0,pk-i*.012);
            const bp=ballisticPos(kk,2.5+Math.sin(kk*Math.PI)*16);
            m.visible=true;m.position.copy(bp);
            m.lookAt(ballisticPos(Math.min(1,kk+.03),2.5+Math.sin(Math.min(1,kk+.03)*Math.PI)*16));
            m.rotateY(-Math.PI/2);
            balTrails[i].forEach((puff,q)=>{
              const tk=kk-q*.026;
              if(tk>0){puff.visible=true;
                puff.position.copy(ballisticPos(tk,2.5+Math.sin(tk*Math.PI)*16));
                puff.scale.setScalar(.92+q*.16);puff.material.opacity=.78*(1-q/20);}
              else puff.visible=false;});
            balBooms[i].visible=false;
          });
          raidJ.forEach((j,i)=>{
            const home=originVec.clone().normalize().multiplyScalar(GLOBE_R+5.4);
            const pos=home.lerp(orbitPos(i,2.2),prog*prog*(3-2*prog));
            j.visible=true;j.position.copy(pos);
            const ahead=home.clone().lerp(orbitPos(i,2.2),Math.min(1,prog+.02));
            orientUpright(j,ahead.sub(pos),pos.clone().normalize()); /* قادمة دون انقلاب */
          });
          raidM.forEach(m=>m.visible=false);raidB.forEach(b2=>b2.visible=false);
          raidTanks.forEach((tk,i)=>{
            const k=prog*.8;
            const pos=flank.clone().lerp(vec.clone().normalize()
              .multiplyScalar(GLOBE_R+1.0),k)
              .add(tangent2.clone().multiplyScalar((i-1)*2.6*Math.sin(k*Math.PI)));
            tk.visible=true;tk.position.copy(pos);
            orientUpright(tk,target.clone().sub(pos),normal);
            tankBooms[i].visible=false;
          });
          return;
        }
        const el=nowMs/1000-anchor+1.2; /* لحظة الوصول: الانقضاض والضربة */
        /* 3.6.54 بطلب وليد: الطائرتان اللتان تعودان بسرعة على الخط
           المتقطع هما طائرتا العودة فقط، ويختفي الخط عند وصولهما
           إلى مدينته (آخر طائرة تنهي عودتها عند lt=8.4) */
        const _retLive=((view._marchTimes||{})[c.id]||{}).returning||c.returningAttack;
        const ret=_retLive&&nowMs<_retLive.arriveAt?_retLive:null;
        /* 3.6.56 ببلاغ وليد: الخط والطائرتان حتى وصول العودة الفعلي */
        attackLine.visible=ret?true:el<(inbound?7.8:8.8);
        /* لا صوت انطلاق عند دخول الخريطة لضربة سابقة: المشهد المعاد
           من recentHitAt لا يُسمع، الصوت من مشهد الهجوم الحي فقط */
        if(!_launchSnd)_launchSnd=true;
        /* ١) الصواريخ أولًا */
        balMissiles.forEach((m,i)=>{
          /* عند الوصول تنقضّ من جوار المدينة بسرعة رهيبة متسارعة لتضربها */
          const lt=(inbound?el-1.2:el)-i*.14,k=Math.max(0,Math.min(1,lt/.95));
          m.visible=lt>=0&&k<1;
          const diveFrom=inbound?ballisticPos(.9-i*.012,2.5+Math.sin(.9*Math.PI)*16):null;
          if(m.visible){
            const bp=inbound?diveFrom.clone().lerp(target,k*k)
              :ballisticPos(k,2.5+Math.sin(k*Math.PI)*16);
            m.position.copy(bp);
            if(inbound)m.lookAt(target);
            else m.lookAt(ballisticPos(Math.min(1,k+.03),2.5+Math.sin(Math.min(1,k+.03)*Math.PI)*16));
            m.rotateY(-Math.PI/2);
          }
          balTrails[i].forEach((puff,q)=>{
            const tk=k-q*.026;
            if(lt>=0&&tk>0&&k<1){puff.visible=true;
              puff.position.copy(inbound?diveFrom.clone().lerp(target,tk*tk)
                :ballisticPos(tk,2.5+Math.sin(tk*Math.PI)*16));
              puff.scale.setScalar(.92+q*.16);puff.material.opacity=.78*(1-q/20);}
            else puff.visible=false;});
          const bt=lt-.95,b=balBooms[i];
          if(bt>=0&&!_hitSnd){_hitSnd=true; /* صوت الضربة لحظة الإصابة فقط لا عند دخول الخريطة بعدها */
            if(Math.abs(nowMs-anchor*1000)<4000)
              try{window.dispatchEvent(new CustomEvent('attack-hit-sound'));}catch(e){}}
          if(bt>=0&&bt<.55){b.visible=true;b.position.copy(target);
            b.scale.setScalar(.7+bt*7);b.material.opacity=.92*(1-bt/.55);}
          else b.visible=false;
        });
        /* ٣) ثم الطائرات من نفس الاتجاه تحوم حول المدينة وتعود من الجهة الأخرى */
        raidJ.forEach((j,i)=>{
          const lt=(inbound?el+1.0:el)-i*.4; /* عند الوصول تبدأ الدوران والقصف دون انقلاب */
          if(ret&&lt>=6.2){
            /* 3.6.56: حركة الطائرتين على الخط المتقطع متوافقة مع عدّاد
               العودة الفعلي حتى الوصول: الموضع بنسبة الزمن المنقضي من
               العودة، فلا تعودان بسرعة قبل انتهاء العدّاد */
            const rp=Math.max(0,Math.min(1,(nowMs-ret.departAt)/Math.max(1000,ret.arriveAt-ret.departAt)));
            /* 3.6.59 بطلب وليد: التفرقة بين الطائرتين في العودة فقط،
               واحدة متقدمة على الأخرى بفارق واضح ومناسب على نفس الخط
               المتقطع: المتقدمة تبدأ أسبق وتصل مدينته عند 86% من عدّاد
               العودة فتختفي عند وصولها، والثانية تكمل حتى نهاية العدّاد
               فيختفي الخط عند وصولها. القدوم والدوران كما هما دون تغيير */
            const rs=i===0?Math.min(1,.07+rp*(.93/.86)):rp;
            const bk=.94*(1-rs);
            const back=originVec.clone().lerp(vec,bk).normalize()
              .multiplyScalar(GLOBE_R+2.5+Math.sin(bk*Math.PI)*16);
            const join=Math.min(1,(lt-6.2)/1.0),jw=join*join*(3-2*join);
            const pos=orbitPos(i,6.2).lerp(back,jw);
            const bkA=bk-.03; /* اتجاه العودة ثابت حتى عند الوصول للمدينة */
            const ahead=originVec.clone().lerp(vec,bkA).normalize()
              .multiplyScalar(GLOBE_R+2.5+Math.sin(bkA*Math.PI)*16);
            j.visible=rs<1;j.position.copy(pos);
            orientUpright(j,ahead.sub(pos),pos.clone().normalize()); /* عائدة دون انقلاب */
            return;
          }
          j.visible=lt>=0&&lt<8.4;
          if(!j.visible)return;
          const pos=jetPosAt(i,lt),ahead=jetPosAt(i,Math.min(8.4,lt+.06));
          j.position.copy(pos);
          orientUpright(j,ahead.clone().sub(pos),normal); /* تدور دون انقلاب */
        });
        raidM.forEach((m,idx)=>{
          const i=Math.floor(idx/2),launchAt=3.0+(idx%2)*1.8;
          const lt=el-i*.4-(inbound?launchAt-1.0:launchAt),k=Math.max(0,Math.min(1,lt/.35));
          m.visible=lt>=0&&k<1;
          if(m.visible){
            m.position.copy(jetPosAt(i,launchAt).lerp(target,k));
            m.lookAt(target);m.rotateY(-Math.PI/2);
          }
          const bt=lt-.35,b=raidB[idx];
          if(bt>=0&&bt<.5){b.visible=true;b.position.copy(target);
            b.scale.setScalar(.6+bt*6.5);b.material.opacity=.9*(1-bt/.5);}
          else b.visible=false;
        });
        /* ٢) تتبعها الدبابات ببطء: تقدم، ضرب واضح، مغادرة وعودة بوضوح */
        raidTanks.forEach((tk,i)=>{
          const lt=(inbound?el+3.3:el)-i*.35; /* وصلت جوار المدينة فتضرب ثم تغادر */
          tk.visible=lt>=0&&lt<11.3;
          if(!tk.visible){tankBooms[i].visible=false;return;}
          let k;if(lt<4.5)k=(lt/4.5)*.8;else if(lt<7.3)k=.8;
          else k=.8*(1-(lt-7.3)/4.0);
          const pos=flank.clone().lerp(vec.clone().normalize()
            .multiplyScalar(GLOBE_R+1.0),k)
            .add(tangent2.clone().multiplyScalar((i-1)*2.6*Math.sin(k*Math.PI)));
          tk.position.copy(pos);
          const tan=(lt<7.3?target.clone().sub(pos):pos.clone().sub(target));
          if(tan.lengthSq()>0.0001)tk.quaternion.setFromUnitVectors(
            new THREE.Vector3(1,0,0),tan.normalize());
          const fireT=lt-4.2,b=tankBooms[i];
          if(fireT>=0&&lt<7.3){
            const cyc=(fireT%0.5)/0.5;
            if(cyc>=.6){b.visible=true;b.position.copy(target);
              b.scale.setScalar(.7+(cyc-.6)*8);b.material.opacity=.88*(1-(cyc-.6)/.4);}
            else b.visible=false;
          }else b.visible=false;
        });
      });
    }
    if(c.underPeace){
      const dove=new THREE.Mesh(new THREE.SphereGeometry(.9,12,9),mat(0xffffff));
      dove.scale.set(1.45,.82,.9);
      dove.position.copy(normal.clone().multiplyScalar(GLOBE_R+5.4));root.add(dove);
      anim.push((dt,t)=>{dove.position.copy(normal.clone()
        .multiplyScalar(GLOBE_R+5.4+Math.sin(t*2.2+idx)*.4));});
    }
    const hit=new THREE.Mesh(new THREE.SphereGeometry(4.6,10,8),hitMat);
    hit.position.copy(normal.clone().multiplyScalar(GLOBE_R+2.4));
    hit.userData.cityId=c.me?'me':c.id;if(!hideMarker){root.add(hit);view.cityHits.push(hit);}
  });
  // حلقات رادار على سطح الكرة حول مدينتك
  const selfNormal=selfVec.clone().normalize();
  const tangent=new THREE.Vector3(0,1,0).cross(selfNormal).normalize();
  const bitangent=selfNormal.clone().cross(tangent).normalize();
  if(self.radar&&self.radar.tier>0)for(let i=0;i<3;i++){
    const ang=.16+i*.13,ringPts=[];
    for(let j=0;j<=64;j++){const a=j/64*Math.PI*2;
      ringPts.push(selfNormal.clone().multiplyScalar(Math.cos(ang))
        .add(tangent.clone().multiplyScalar(Math.sin(ang)*Math.cos(a)))
        .add(bitangent.clone().multiplyScalar(Math.sin(ang)*Math.sin(a)))
        .normalize().multiplyScalar(GLOBE_R+.34));}
    root.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(ringPts),
      new THREE.LineBasicMaterial({color:0x38bdf8,transparent:true,opacity:.62-i*.14})));
  }
  anim.push((dt,t)=>{
    clouds.rotation.y+=dt*.006;clouds2.rotation.y+=dt*.0095;
    const sd=sunDirection();earthMat.uniforms.sunDir.value.copy(sd);
    sun.position.copy(sd.clone().multiplyScalar(120));
  });
  // توجيه الكاميرا أول مرة نحو مدينتك على الكرة
  const pol=Math.acos(Math.max(-1,Math.min(1,selfNormal.y)));
  const az=Math.atan2(selfNormal.x,selfNormal.z);
  if(view._globeSelfId!==self.id){view._globeSelfId=self.id;view.orbit.touched=false;}
  view.orbit.setHome(az,Math.max(.24,Math.min(2.9,pol)),globeFitDist(view.el)); /* كاملة عند الفتح وكبيرة تملأ الشاشة */
  view.tick=(dt,t)=>{view.orbit.apply(t);
    anim.forEach(f=>{try{f(dt,t);}catch(e){}});
    (view.effects||[]).slice().forEach(e=>{try{e.update(dt,t);}catch(err){
      const i=view.effects.indexOf(e);if(i>=0)view.effects.splice(i,1);
      scene.remove(e.group);disposeGroup(e.group);}});};
}
function mountMap(el,pts,px,py,opts){
  opts=opts||{};
  /* العالم الخارجي الجديد (قارة متصلة) يُقدَّم أولًا؛ الكرة القديمة أسفله
     تبقى بديلًا تلقائيًا عند أي فشل. لا علاقة لهذا بمدينة اللاعب الداخلية. */
  if(window.ExternalWorld&&window.ExternalWorld.mountMap){try{if(window.ExternalWorld.mountMap(el,pts,px,py,opts))return true;}catch(e){console.warn('ExternalWorld fallback to globe',e);}}
  try{
    if(!mapView||mapView.el!==el){
      if(mapView){mapView.stop();mapView.renderer.dispose();}
      const holder=document.createElement('div');
      holder.style.cssText='position:absolute;inset:0;z-index:0;background:#0a2242';
      el.prepend(holder);
      const renderer=makeRenderer(holder);
      const scene=new THREE.Scene();
      const cam=new THREE.PerspectiveCamera(42,1,.1,520);
      mapView={el,holder,renderer,scene,cam,anim:[],effects:[],sig:'',cityPos:{},cityHits:[]};
      mapView.orbit=orbit(renderer.domElement,cam,{x:0,y:0,z:0},globeFitDist(el),{
        minDist:34,maxDist:230,minPol:.18,maxPol:2.96,pan:false,az:.4,pol:1.15,
        autoSpeed:.00055,
        onTap:(clientX,clientY)=>{
          const rect=renderer.domElement.getBoundingClientRect();
          const mouse=new THREE.Vector2(((clientX-rect.left)/rect.width)*2-1,
            -((clientY-rect.top)/rect.height)*2+1);
          const ray=new THREE.Raycaster();ray.setFromCamera(mouse,cam);
          if(mapView.pickMode&&mapView.onPickPoint&&mapView.earth){
            const eh=ray.intersectObject(mapView.earth,false)[0];
            if(eh){const pt=eh.point.clone().normalize();
              const lat=90-Math.acos(Math.max(-1,Math.min(1,pt.y)))*180/Math.PI;
              let lon=Math.atan2(pt.z,-pt.x)*180/Math.PI-180;
              while(lon<-180)lon+=360;while(lon>180)lon-=360;
              const x=Math.max(0,Math.min(10000,Math.round((lon+180)/360*10000)));
              const y=Math.max(0,Math.min(10000,Math.round((90-lat)/180*10000)));
              mapView.pickMode=false;mapView.onPickPoint(x,y,lat,lon);return;}
          }
          const hit=mapView.cityHits?.length?ray.intersectObjects(mapView.cityHits,false)[0]:null;
          if(!hit){ /* ضغط مكان فارغ على الكرة: خيارات نقل المدينة أو إنشاء قاعدة عسكرية */
            if(mapView.onEmptyPoint&&mapView.earth){
              const eh=ray.intersectObject(mapView.earth,false)[0];
              if(eh){const pt=eh.point.clone().normalize();
                const lat=90-Math.acos(Math.max(-1,Math.min(1,pt.y)))*180/Math.PI;
                let lon=Math.atan2(pt.z,-pt.x)*180/Math.PI-180;
                while(lon<-180)lon+=360;while(lon>180)lon-=360;
                const x=Math.max(0,Math.min(10000,Math.round((lon+180)/360*10000)));
                const y=Math.max(0,Math.min(10000,Math.round((90-lat)/180*10000)));
                mapView.onEmptyPoint(x,y,clientX,clientY);}}
            return;}
          const id=hit.object.userData.cityId;
          if(id==='me'){if(mapView.onOwn)mapView.onOwn();}
          else if(mapView.onSelect)mapView.onSelect(id,clientX,clientY);
        }});
      runLoop(mapView);
    }else if(mapView.holder.parentNode!==el){
      el.prepend(mapView.holder);
    }
    mapView.onSelect=opts.onSelect||null;mapView.onOwn=opts.onOwn||null;mapView.onPickPoint=opts.onPickPoint||null;mapView.onEmptyPoint=opts.onEmptyPoint||null;
    mapView._lastArgs=[el,pts,px,py,opts];
    mapView._onContextLost=rec=>{const a=mapView._lastArgs,holder=mapView.holder;
      try{mapView.stop();mapView.renderer.dispose();}catch(_){}
      if(holder&&holder.parentNode)holder.parentNode.removeChild(holder);
      mapView=null;if(a&&mountMap(...a)&&mapView)mapView._ctxRecoveries=rec;};
    /* أوقات المسيرات حيّة: تُحدَّث هنا كل مرة ويقرأها المشهد، فالتسريع
       المتكرر لا يعيد بناء الكرة ولا يبيّض الشاشة (بلاغ وليد 3.6.78) */
    mapView._marchTimes={};
    pts.forEach(c=>{mapView._marchTimes[c.id]={inbound:c.inboundAttack||null,
      returning:c.returningAttack||null,recentHitAt:c.recentHitAt||null,
      baseDepart:c.departAt||null,baseArrive:c.arriveAt||null};
      const _end=Math.max(c.inboundAttack?.arriveAt||0,c.returningAttack?.arriveAt||0,
        (c.isBase?c.arriveAt||0:0),(c.recentHitAt||0)+90000);
      if(_end>Date.now())mapView._attackUntil=Math.max(mapView._attackUntil||0,_end+5000);});
    const sig=JSON.stringify([phase(),Math.round(solarNow().hour*2),opts.selectedId,opts.labels,
      pts.map(c=>[c.id,c.name,c.coords,c.position,c.warPowerApprox,c.underPeace,c.me,c.radar?.tier,c.palaceLevel,c.damagePct,c.recentHitAt,!!c.inboundAttack,c.inboundAttack?.attackerCityId,c.inboundAttack?.fromBaseId,c.inboundAttack?.attackerPosition,!!c.returningAttack,c.returningAttack?.fromBaseId,c.returningAttack?.attackerPosition,c.isBase,c.status,c.originPosition,c.mine])]);
    if(sig!==mapView.sig){buildGlobe(mapView,pts,opts);mapView.sig=sig;} /* البناء أولًا ثم التوقيع: فشل البناء لا يترك شاشة بيضاء/فارغة */
    return true;
  }catch(e){console.warn('Globe fallback',e);return false;}
}
/* أثر هجوم على الكرة: قوس حول الكوكب ثم انفجار عند المدينة */
function mapEffect(kind,targetId,missileType,opts){ /* مشهد الهجوم الأصلي من 3.5.0 حرفيًا على أحدث إصدار؛ opts.defensePct/speedPct من مزايا الإصدار الأحدث */
  if(window.ExternalWorld&&window.ExternalWorld.mounted&&window.ExternalWorld.mounted()){try{window.ExternalWorld.mapEffect(kind,targetId,missileType,opts);return;}catch(e){console.warn('ExternalWorld mapEffect fallback',e);}}
  if(!mapView||!mapView.cityPos)return;
  const from=(opts?.fromId&&mapView.cityPos[opts.fromId])||mapView.cityPos.me,to=mapView.cityPos[targetId];
  if(!from||!to)return;
  /* الكاميرا تتجه لمدينة الهدف وتقرّب حتى يُرى الهجوم بوضوح لا من بعيد */
  {const _tn=from.clone().normalize().add(to.clone().normalize()).normalize(); /* منتصف مدينتك والهدف: ترى الانطلاق والضربة */
   mapView.orbit.az=Math.atan2(_tn.x,_tn.z);
   mapView.orbit.pol=Math.max(.24,Math.min(2.9,Math.acos(Math.max(-1,Math.min(1,_tn.y)))));
   mapView.orbit.dist=98;mapView.orbit.touched=true;}
  mapView._attackUntil=Date.now()+20000; /* لا تغيير دقة/حجم لوحة أثناء مشهد الهجوم */
  const scene=mapView.scene,group=new THREE.Group();scene.add(group);
  group.add(new THREE.AmbientLight(0xffffff,1.6)); /* إضاءة مشهد الهجوم حتى يُرى ليلًا */
  const _pl=new THREE.PointLight(0xffc46b,2.5,220);_pl.position.copy(to.clone().normalize().multiplyScalar(GLOBE_R+26));group.add(_pl);
  const strongDefense=(opts?.defensePct||0)>.35; /* دفاعات قوية: اعتراض ظاهر ونار قليلة عند الإصابة فقط */
  const noFire=opts?.fire===false; /* صد كامل: لا نار إطلاقًا */
  const interceptors=[];
  if(strongDefense)for(let i=0;i<3;i++){const im=missileMesh('patriot');im.scale.setScalar(.7);
    im.visible=false;group.add(im);interceptors.push(im);}
  const alt=kind==='missile'||kind==='combined'?18:kind==='air'?8:2.4; /* قوس باليستي عالٍ مثير */
  const _fn=from.clone().normalize(),_tn2=to.clone().normalize();
  /* اتجاهات الشاشة كما طلب وليد: الصواريخ تنطلق من اليمين وتضرب المدينة من
     جهتها اليمنى، تتبعها الدبابات من نفس الجهة، ثم الطائرات من نفس الاتجاه
     تحوم حول المدينة وتعود من الجهة الأخرى (اليسار) */
  const _camDir=mapView.cam.getWorldDirection(new THREE.Vector3());
  let _rightT=_camDir.clone().cross(new THREE.Vector3(0,1,0)).normalize();
  _rightT=_rightT.sub(_tn2.clone().multiplyScalar(_rightT.dot(_tn2))).normalize();
  if(_rightT.lengthSq()<0.01)_rightT=new THREE.Vector3(0,1,0).cross(_tn2).normalize();
  const _northT=_tn2.clone().cross(_rightT).normalize();
  const _fromRight=_tn2.clone().multiplyScalar(Math.cos(.58))
    .add(_rightT.clone().multiplyScalar(Math.sin(.58))).normalize()
    .multiplyScalar(GLOBE_R+2.2);
  const path=greatCirclePoints(from,to,alt,72); /* الصواريخ تنطلق من مدينة المهاجم نفسها */
  const planePath=greatCirclePoints(from,to,8,72); /* الطائرات من مدينة المهاجم */
  const dashLines=[]; /* الخطوط المتقطعة تختفي عند عودة الطائرات لمدينتها */
  if(kind==='missile'||kind==='combined'){
    const trail=new THREE.Line(new THREE.BufferGeometry().setFromPoints(path),
      new THREE.LineDashedMaterial({color:opts?.incoming?0xff2222:0xffd97a,transparent:true,opacity:.95,dashSize:1.4,gapSize:.8}));
    trail.computeLineDistances();group.add(trail);dashLines.push(trail);} /* خط متقطع أثناء الهجوم فقط يتبعه الصاروخ */
  if(kind==='air'||kind==='combined'){
    const pTrail=new THREE.Line(new THREE.BufferGeometry().setFromPoints(planePath),
      new THREE.LineDashedMaterial({color:opts?.incoming?0xff2222:0x7dd3fc,transparent:true,opacity:.9,dashSize:1.4,gapSize:.8}));
    pTrail.computeLineDistances();group.add(pTrail);dashLines.push(pTrail);} /* خط متقطع أثناء الهجوم فقط تتبعه الطائرات */
  const movers=[];
  const addMover=(obj,delay,off,axis,type)=>{
    group.add(obj);movers.push({o:obj,delay,off:off||0,axis:axis||'x',type:type||'other'});};
  const salvoBooms=[];
  const addBoom=()=>{const b=new THREE.Mesh(new THREE.SphereGeometry(1.7,14,10),
      new THREE.MeshBasicMaterial({color:0xff8a1e,transparent:true,opacity:0,
        blending:THREE.AdditiveBlending,depthWrite:false}));
    b.renderOrder=3;b.visible=false;group.add(b);salvoBooms.push(b);return b;};
  /* كما كانت أول مرة أعجبت وليد: مشهد واحد مثير بلا تسلسلات معقدة — صلية
     صواريخ سريعة بدخان خلفها، وطائرات تحوم حول المدينة وتضربها، ودبابات
     ومدرعات تتقدم وتطلق النار، ثم نار ودخان يبقيان دقيقة بعد الضربات. */
  const JET_T0=0;
  if(kind==='missile'||kind==='combined')for(let i=0;i<6;i++){
    const mm=missileMesh(missileType||'missile');mm.scale.setScalar(2.1); /* الصاروخ واضح كما في المشهد السابق */
    const fl=mm.getObjectByName('flame');if(fl)fl.scale.set(1.7,1.9,1.7); /* لهب كبير واضح */
    const fc=mm.getObjectByName('flameCore');if(fc)fc.scale.set(1.6,1.8,1.6);
    addMover(mm,i*.12,(i-2.5)*1.15,'y','missile');}
  if(kind==='air'||kind==='combined')for(let i=0;i<3;i++){
    const j=jet(0xc0392b,i?'rafale':'fighter');j.scale.setScalar(1.5);
    addMover(j,JET_T0+i*.4,(i-1)*2.2,'x','jet');
    movers[movers.length-1].jetIndex=i;
    for(let k2=0;k2<2;k2++){ /* صاروخان لكل طائرة أثناء دورانها حول المدينة */
      const pm=missileMesh('cruise');pm.scale.setScalar(.55);
      addMover(pm,JET_T0+i*.4+3.0+k2*1.8,(i-1)*1.4,'y','planeMissile');
      movers[movers.length-1].jetIndex=i;movers[movers.length-1].launchAt=3.0+k2*1.8;}}
  /* الدبابات والمدرعات تتقدم على الأرض من مدينة المهاجم نحو الهدف في ممر واضح
     أسفل قوس الصواريخ وبعيدًا عن جهة الطائرات، ثم تطلق النار عند الاقتراب */
  /* الهجوم من ثلاث جهات واضحة: الصواريخ من مدينتك، الطائرات من الجهة المعاكسة،
     والدبابات والمدرعات من جهة ثالثة جانبية عمودية على محور الصواريخ */
const flank=from.clone(); /* الدبابات والمدرعات تنطلق من مدينة المهاجم */
  const groundPath=greatCirclePoints(flank,to,1.1,72);
  if(kind==='ground'||kind==='combined'){
    const gTrail=new THREE.Line(new THREE.BufferGeometry().setFromPoints(groundPath),
      new THREE.LineBasicMaterial({color:0xa3e635,transparent:true,opacity:.5}));
    group.add(gTrail);dashLines.push(gTrail);
    for(let i=0;i<4;i++){
      const tk=tankMesh();tk.scale.setScalar(1.5);
      addMover(tk,i*.35,(i-1.5)*2.8,'x','tank'); /* الدبابات تتقدم مع المشهد كما أول مرة */}
    for(let i=0;i<3;i++){
      const ap=apcMesh();ap.scale.setScalar(1.35);
      addMover(ap,.35+i*.35,(i-1)*3.1,'x','tank');}
  }
  if(kind==='naval'){
    const ship=shipMesh('destroyer');
    ship.scale.setScalar(.5);addMover(ship,.15,2.2,'x','other');}
  movers.forEach(mv=>{
    if(mv.type==='missile'||mv.type==='planeMissile'||mv.type==='tank')mv.boom=addBoom();
    if(mv.type==='missile'){
      mv.trail=[];
      for(let q=0;q<36;q++){
        const puff=new THREE.Mesh(new THREE.SphereGeometry(.55,9,7),
          new THREE.MeshLambertMaterial({color:q%3?0xd7dde6:0x9aa5b1,transparent:true,opacity:0,depthWrite:false}));
        puff.visible=false;puff.renderOrder=1;group.add(puff);mv.trail.push(puff);}
    }
    if(mv.type==='tank'){
      mv.shell=new THREE.Mesh(new THREE.SphereGeometry(.34,10,8),
        new THREE.MeshBasicMaterial({color:0xffd97a,transparent:true,opacity:.98}));
      mv.shell.visible=false;mv.shell.renderOrder=3;group.add(mv.shell);
      mv.flash=new THREE.Mesh(new THREE.SphereGeometry(.8,10,8),
        new THREE.MeshBasicMaterial({color:0xffa726,transparent:true,opacity:0,
          blending:THREE.AdditiveBlending,depthWrite:false}));
      mv.flash.renderOrder=3;group.add(mv.flash);
    }});
  const boomAt=kind==='air'?3.35:kind==='ground'?4.6:1.05; /* النار والدخان بعد أول ضربات */
  const sceneEnd=kind==='combined'?12.6:kind==='air'?9.6:kind==='missile'?4.6:12.6;
  let boom=null,particles=null,shockwave=null,impactSmoke=[],impactFlames=[],debris=null;
  const smokeTrail=[];
  for(let i=0;i<(qualityLevel==='low'?36:qualityLevel==='medium'?72:120);i++){
    const puff=new THREE.Mesh(new THREE.SphereGeometry(.5,9,7),
      new THREE.MeshLambertMaterial({color:i%3?0xd7dde6:0x8a939e,transparent:true,opacity:0}));
    puff.visible=false;group.add(puff);smokeTrail.push(puff);}
  const start=performance.now()/1000;
  /* صوت انطلاق الصاروخ عند بدء مشهد الهجوم وبوجود صواريخ فقط:
     هجوم طائرات/بر/بحر بلا صواريخ لا يُسمع صوت صاروخ */
  if(kind==='missile'||kind==='combined')
    try{window.dispatchEvent(new CustomEvent('attack-launch-sound'));}catch(e){}
  const timeScale=1+Math.max(0,Math.min(100,opts?.speedPct||0))/100; /* بطاقة تسريع الإصدار الأحدث */
  let fireStartWall=null;
  const entry={group,update:null};
  (mapView.effects=mapView.effects||[]).push(entry);
  while(mapView.effects.length>24){const old=mapView.effects.shift();scene.remove(old.group);disposeGroup(old.group);}
  /* مشهد هجوم نظيف: عند وصول الضربات تختفي بطاقات/معلومات المدن مؤقتًا
     ويبقى مشهد المدينة والهجوم فقط، ثم تعود المعلومات بعد انتهاء المشهد */
  const labelSprites=[];
  scene.traverse(o=>{if(o.isSprite)labelSprites.push(o);});
  let cleanOn=false;
  const setClean=on=>{
    if(on===cleanOn)return;cleanOn=on;
    labelSprites.forEach(sp=>sp.visible=!on);
    try{window.dispatchEvent(new CustomEvent('attack-clean-scene',{detail:{on}}));}catch(e){}
  };
  const pathAt=(u,pts)=>{
    const arr=pts||path;
    const pos=Math.max(0,Math.min(1,u))*(arr.length-1),i=Math.floor(pos),f=pos-i;
    return arr[i].clone().lerp(arr[Math.min(i+1,arr.length-1)],f);
  };
  const standoff=pathAt(.62,planePath);
  /* دوران الطائرات حول المدينة كما في الطريقة السابقة: مدار دائري فوق المدينة
     تضرب منه ثم تغادر */
  const _orbitN=to.clone().normalize();
  const _orbitT=_rightT.clone(); /* يمين الشاشة: دخول الطائرات */
  const _orbitB=_northT.clone();
  const _orbitC=_orbitN.clone().multiplyScalar(GLOBE_R+5.4);
  const orbitPos=(jetIndex,lt)=>{
    const a0=jetIndex*.55; /* الدخول من جهة اليمين */
    const orbitA=a0+Math.max(0,Math.min(1,(lt-2.2)/4.0))*Math.PI*1.5; /* حوم حول المدينة */
    return _orbitC.clone()
      .add(_orbitT.clone().multiplyScalar(Math.cos(orbitA)*7.6))
      .add(_orbitB.clone().multiplyScalar(Math.sin(orbitA)*7.6));
  };
  const jetPosAt=(jetIndex,lt)=>{
    const entry=orbitPos(jetIndex,2.2),exit=orbitPos(jetIndex,6.2);
const awayRight=from.clone().normalize().multiplyScalar(GLOBE_R+5.4)
      .add(_northT.clone().multiplyScalar(jetIndex*2)); /* الإقلاع من مدينة المهاجم */
    const awayLeft=awayRight.clone(); /* والعودة إلى مدينة المهاجم */
    if(lt<2.2){const u=lt/2.2; /* اقتراب واقعي من نفس اتجاه الصواريخ والدبابات */
      return awayRight.clone().lerp(entry,u*u*(3-2*u));}
    if(lt<6.2)return orbitPos(jetIndex,lt); /* تحوم حول المدينة وتضربها بوقت كافٍ */
    const u=Math.min(1,(lt-6.2)/2.2);
    /* عودة الطائرات على نفس الخط المتقطع الذي جاءت منه وبنفس مسار الهجوم:
       تلتحق الطائرة بالخط المتقطع قرب المدينة المستهدفة ثم ترجع عليه
       عكسيًا إلى مدينة المهاجم، والدخان والنار القليلة باقية على المدينة
       المضروبة أثناء عودتها كما في السابق */
    const back=pathAt(.94*(1-u*u*(3-2*u)),planePath);
    const join=Math.min(1,u/.22),jw=join*join*(3-2*join);
    return exit.clone().lerp(back,jw);
  };
  entry.update=(dt,t)=>{
    const el=(t-start)*timeScale;let done=true;
    /* يختفي الخط المتقطع عند وصول الطائرات عائدة إلى مدينتها
       (آخر طائرة تنهي عودتها عند 9.2ث)، وللصواريخ وحدها بعد الضربة */
    const _dashUntil=(kind==='air'||kind==='combined')?9.2:kind==='missile'?2.2:11.3;
    dashLines.forEach(l=>{l.visible=el<_dashUntil;});
    setClean(el>=boomAt-0.15&&el<sceneEnd-0.4); /* إخفاء معلومات المدينة أثناء مشهد الهجوم كاملًا */
    movers.forEach(mv=>{
      const lt=el-mv.delay;
      let k,pts=path,dir=1;
      if(mv.type==='jet'){
        /* بعد الصواريخ: الطائرة تقترب، تحوم وتدور حول المدينة وهي تضربها،
           ثم تغادر وتختفي قبل قدوم المدرعات والدبابات */
        if(lt<0){mv.o.visible=false;done=false;return;}
        if(lt>=8.4){mv.o.visible=false;return;} /* غادرت من الجهة الأخرى */
        mv.o.visible=true;done=false;
        const jp=jetPosAt(mv.jetIndex||0,lt);
        const jAhead=jetPosAt(mv.jetIndex||0,Math.min(8.4,lt+0.06));
        mv.o.position.copy(jp);
        const jTan=jAhead.clone().sub(jp);
        if(jTan.lengthSq()>0.0001)orientUpright(mv.o,jTan,_orbitN); /* تدور دون انقلاب: الأعلى نحو السماء */
        mv.o.rotateX(lt>=2.2&&lt<6.2?0.55:0.12); /* ميلان أثناء الحوم حول المدينة */
        return;
      }else if(mv.type==='planeMissile'){
        k=Math.max(0,Math.min(1,lt/.35)); /* مقذوفات الطائرات سريعة كصواريخ المنصات */
        mv.o.visible=lt>=0&&k<1;if(lt<.35)done=false;
        pts=null;
      }else if(mv.type==='tank'){
        /* دبابات بطيئة واقعيًا: تقدم ٤٫٥ث من اليمين، ضرب واضح، ثم مغادرة
           وعودة ببطء ٤ث من حيث أتت قبل قدوم الطائرات */
        if(lt<4.5)k=(lt/4.5)*.8;
        else if(lt<7.3)k=.8;
        else if(lt<11.3){k=.8*(1-(lt-7.3)/4.0);dir=-1;}
        else k=0;
        mv.o.visible=lt>=0&&lt<11.3;if(lt<11.3)done=false;
        pts=groundPath;
      }else if(mv.type==='missile'){
        k=Math.max(0,Math.min(1,lt/.9)); /* صلية سريعة كثيفة مثيرة كالسابق */
        mv.o.visible=lt>=0&&k<1;if(lt<.9)done=false;
      }else{
        k=Math.max(0,Math.min(1,lt/2.1));if(k<1)done=false;
      }
      const pos=pts?pathAt(k,pts)
        :jetPosAt(mv.jetIndex||0,mv.launchAt||3.0)
          .lerp(to.clone().normalize().multiplyScalar(GLOBE_R+1.6),k);
      const next=pts?pathAt(Math.max(0,Math.min(1,k+dir*.015)),pts)
        :to.clone().normalize().multiplyScalar(GLOBE_R+1.6);
      const normal=pos.clone().normalize();
      const side=normal.clone().cross(next.clone().sub(pos)).normalize();
      mv.o.position.copy(pos.clone().add(side.multiplyScalar(mv.off*Math.sin(k*Math.PI))));
      const tangent=next.clone().sub(pos).normalize();
      if(tangent.lengthSq()>0)mv.o.quaternion.setFromUnitVectors(
        mv.axis==='y'?new THREE.Vector3(0,1,0):new THREE.Vector3(1,0,0),tangent);
      if(mv.axis==='y'){
        const fl=mv.o.getObjectByName('flame'),core=mv.o.getObjectByName('flameCore'),
              li=mv.o.getObjectByName('flameLight');
        const flick=1+Math.sin(el*46)*.28;
        if(fl){fl.visible=k<1;fl.scale.set(flick,1+Math.sin(el*38)*.35,flick);}
        if(core){core.visible=k<1;core.scale.setScalar(flick);}
        if(li)li.intensity=k<1?2.2+Math.sin(el*42)*.7:0;
        /* دخان الصاروخ يمشي خلفه من انطلاقه حتى يضرب المدينة */
        if(mv.type==='missile'&&mv.trail){
          mv.trail.forEach((puff,q)=>{
            const tk=k-q*.019;
            if(lt>=0&&tk>0&&k<1){
              puff.visible=true;
              puff.position.copy(pathAt(tk,path));
              puff.scale.setScalar(.92+q*.17);
              puff.material.opacity=.80*(1-q/36);
            }else puff.visible=false;
          });
        }
      }
      /* انفجارات متتابعة عند وصول كل صاروخ */
      if(mv.boom&&mv.type!=='tank'){
        const dur=mv.type==='missile'?.9:.35,bt=lt-dur;
        if(bt>=0&&bt<.55){mv.boom.visible=true;
          mv.boom.position.copy(to.clone().normalize()
            .multiplyScalar(GLOBE_R+1.5));
          mv.boom.scale.setScalar(1+bt*7.5);
          mv.boom.material.opacity=.95*(1-bt/.55);done=false;}
        else mv.boom.visible=false;
      }
      /* نيران الدبابات والمدرعات: قذائف متتابعة من فوهة المدفع إلى الهدف */
      if(mv.type==='tank'&&mv.shell){
        const fireStart=mv.delay+4.2;
        if(el>=fireStart&&el<mv.delay+7.3){ /* ضرب واضح قبل المغادرة */
          const cyc=((el-fireStart)%0.45)/0.45; /* قذائف مدفعية سريعة باتجاه المدينة */
          const muzzle=mv.o.position.clone()
            .add(to.clone().sub(mv.o.position).normalize().multiplyScalar(2.2));
          const tgt=to.clone().normalize().multiplyScalar(GLOBE_R+1.5);
          mv.shell.visible=cyc<.62;
          mv.shell.position.copy(muzzle.clone().lerp(tgt,Math.min(1,cyc/.62)));
          mv.flash.visible=cyc<.18;
          mv.flash.position.copy(muzzle);
          mv.flash.material.opacity=cyc<.18?.95*(1-cyc/.18):0;
          if(mv.boom&&cyc>=.62){mv.boom.visible=true;mv.boom.position.copy(tgt);
            mv.boom.scale.setScalar(.8+(cyc-.62)*9);
            mv.boom.material.opacity=.9*(1-(cyc-.62)/.38);}
          done=false;
        }else{mv.shell.visible=false;mv.flash.visible=false;}
      }
    });
    if(interceptors.length){ /* صواريخ اعتراضية من المدينة المدافعة (ميزة الإصدار الأحدث) */
      const ik=Math.max(0,Math.min(1,(el-0.35)/0.65));
      interceptors.forEach((im,i)=>{
        im.visible=el>0.35&&el<1.25;
        const meet=pathAt(.86,path);
        const pos=to.clone().lerp(meet,ik);
        pos.add(pos.clone().normalize().multiplyScalar(Math.sin(ik*Math.PI)*2.2+(i-1)*.7));
        im.position.copy(pos);
        const dir=meet.clone().sub(to).normalize();
        if(dir.lengthSq()>0)im.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),dir);
      });}
    if(el>boomAt&&!boom){
      /* صوت الضربة/الانفجار لحظة إصابة المدينة */
      try{window.dispatchEvent(new CustomEvent('attack-hit-sound'));}catch(e){}
      fireStartWall=Date.now();
      /* 3.6.52 تذكير وليد: إذا هُزمت المدينة فبعد مغادرة الطائرات على
         طول يبدأ الدخان واشتعال النيران منها لمدة دقيقة ثم تنطفئ؛
         النار تشتعل فور الإصابة وتبقى حتى نهاية المشهد (مغادرة
         الطائرات) + 60 ثانية كاملة، ولا نار عند الصد الكامل */
      if(!noFire)(mapView.cityFireUntil=mapView.cityFireUntil||{})[targetId]=
        fireStartWall+Math.max(60e3,(sceneEnd+60-el)/timeScale*1000);
      const normal=to.clone().normalize();
      boom=new THREE.Mesh(new THREE.SphereGeometry(1,18,14),
        new THREE.MeshBasicMaterial({color:0xffa726,transparent:true,opacity:.95}));
      boom.position.copy(normal.clone().multiplyScalar(GLOBE_R+1.2));group.add(boom);
      const pCount=qualityLevel==='low'?70:qualityLevel==='medium'?130:210;
      const pts=[];for(let i=0;i<pCount;i++)pts.push(boom.position.x,boom.position.y,boom.position.z);
      const geo=new THREE.BufferGeometry();
      geo.setAttribute('position',new THREE.Float32BufferAttribute(pts,3));
      particles=new THREE.Points(geo,new THREE.PointsMaterial(
        {color:0xffcc66,size:.5,transparent:true,opacity:1}));
      const tangent=new THREE.Vector3(0,1,0).cross(normal).normalize();
      const bitangent=normal.clone().cross(tangent).normalize();
      particles.userData={base:boom.position.clone(),normal,tangent,bitangent,
        vel:Array.from({length:pCount},(_,i)=>[(rnd(i)-.5)*9,rnd(i+31)*7+2,(rnd(i+57)-.5)*9])};
      group.add(particles);
      shockwave=new THREE.Mesh(new THREE.TorusGeometry(1,.13,8,48),
        new THREE.MeshBasicMaterial({color:0xffd97a,transparent:true,opacity:.85}));
      shockwave.position.copy(normal.clone().multiplyScalar(GLOBE_R+.45));
      shockwave.quaternion.setFromUnitVectors(new THREE.Vector3(0,0,1),normal);
      group.add(shockwave);
      /* نار واضحة بعد الانفجار: ألسنة لهب كبيرة حول المدينة المضروبة */
      const _tan=new THREE.Vector3(0,1,0).cross(normal).normalize();
      const _bit=normal.clone().cross(_tan).normalize();
      for(let i=0;i<(noFire?0:strongDefense?5:12);i++){ /* نار قليلة واضحة حتى ضد دفاع قوي إن أُصيبت المدينة */
        const off=_tan.clone().multiplyScalar((rnd(i*3+5)-.5)*6.5)
          .add(_bit.clone().multiplyScalar((rnd(i*7+9)-.5)*6.5));
        const flame=makeFlame(strongDefense?5.2:6.8);
        flame.position.copy(normal.clone().multiplyScalar(GLOBE_R+.55).add(off));
        flame.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),normal); /* شعلة النار دائمًا تحت والدخان للأعلى */
        flame.renderOrder=10;flame.userData.i=i;group.add(flame);impactFlames.push(flame);
        const core=makeFlame(strongDefense?4.4:5.8);
        core.position.copy(flame.position);core.quaternion.copy(flame.quaternion);
        core.renderOrder=10;core.userData.i=i+20;group.add(core);impactFlames.push(core);
      }
      const fireGlow=new THREE.Mesh(new THREE.SphereGeometry(5.2,16,12),
        new THREE.MeshBasicMaterial({color:0xff7a1a,transparent:true,opacity:.4,
          blending:THREE.AdditiveBlending,depthWrite:false}));
      fireGlow.position.copy(normal.clone().multiplyScalar(GLOBE_R+3.4));
      fireGlow.renderOrder=9;group.add(fireGlow);impactFlames.glow=fireGlow;
      /* ثم دخان كثيف يتصاعد (تحت الكتابة دائمًا: renderOrder أقل من بطاقات المدن) */
      for(let i=0;i<(noFire?0:qualityLevel==='low'?22:qualityLevel==='medium'?36:56);i++){ /* دخان أطول للأعلى */
        const puff=new THREE.Mesh(new THREE.SphereGeometry(.5+Math.min(i,14)*.045,10,8),
          new THREE.MeshLambertMaterial({color:i%3?0x4a4238:0x2b241c,transparent:true,opacity:.5,depthWrite:false}));
        puff.renderOrder=1;
        const soff=_tan.clone().multiplyScalar((rnd(i*13+3)-.5)*4.6)
          .add(_bit.clone().multiplyScalar((rnd(i*17+7)-.5)*4.6));
        puff.position.copy(normal.clone().multiplyScalar(GLOBE_R+2.2+i*.36).add(soff));
        puff.userData={i,off:soff};group.add(puff);impactSmoke.push(puff);
      }
      const dCount=qualityLevel==='low'?35:qualityLevel==='medium'?70:120;
      const dPts=[];for(let i=0;i<dCount;i++)dPts.push(boom.position.x,boom.position.y,boom.position.z);
      const dGeo=new THREE.BufferGeometry();
      dGeo.setAttribute('position',new THREE.Float32BufferAttribute(dPts,3));
      debris=new THREE.Points(dGeo,new THREE.PointsMaterial(
        {color:0x8a7a66,size:.62,transparent:true,opacity:1}));
      debris.userData={base:boom.position.clone(),normal,tangent,bitangent,
        vel:Array.from({length:dCount},(_,i)=>[(rnd(i+91)-.5)*11,rnd(i+113)*8+1,(rnd(i+137)-.5)*11])};
      group.add(debris);
    }
    if(boom){
      const bk=Math.min(1,(el-boomAt)/(sceneEnd+60-boomAt)); /* النار والدخان دقيقة كاملة بعد انتهاء الضربات */
      const bkFast=Math.min(1,(el-boomAt)/1.1); /* الانفجار نفسه سريع */
      boom.scale.setScalar(1+bkFast*13);boom.material.opacity=.95*(1-bkFast);
      shockwave.scale.setScalar(1+bkFast*11);shockwave.material.opacity=.85*(1-bkFast);
      impactFlames.forEach(f=>{const i=f.userData.i;
        const fl=(1+Math.sin(el*13+i*1.7)*.38)*(bkFast<.3?bkFast/.3:1);
        f.scale.set(fl,fl*(1+Math.sin(el*16+i)*.3),fl);
        f.visible=bkFast>.05&&to.clone().normalize().dot(mapView.cam.position.clone().normalize())>0.12;}); /* نار صريحة دقيقة، لا عبر الكرة */
      if(impactFlames.glow){impactFlames.glow.visible=!noFire;impactFlames.glow.material.opacity=
        .34+Math.abs(Math.sin(el*6))*.22;
        impactFlames.glow.scale.setScalar(1+Math.sin(el*7)*.16);}
      const arr=particles.geometry.attributes.position,u=particles.userData;
      u.vel.forEach((v,i)=>{
        const pos=u.base.clone()
          .add(u.tangent.clone().multiplyScalar(v[0]*bkFast))
          .add(u.normal.clone().multiplyScalar(v[1]*bkFast-4.5*bkFast*bkFast))
          .add(u.bitangent.clone().multiplyScalar(v[2]*bkFast));
        arr.setXYZ(i,pos.x,pos.y,pos.z);});
      arr.needsUpdate=true;particles.material.opacity=1-bkFast;
      impactSmoke.forEach((puff,i)=>{
        const n=to.clone().normalize();
        puff.position.copy(n.multiplyScalar(GLOBE_R+2.2+i*.36+bk*17)
          .add(puff.userData.off||new THREE.Vector3()));
        puff.scale.setScalar(.9+bk*2.4);
        puff.material.opacity=bk>.005?.5*(1-bk*.55):0; /* النار والدخان معًا فور الانفجار ويستمران دون حجب المدينة */
      });
      if(debris){
        const dArr=debris.geometry.attributes.position,du=debris.userData;
        du.vel.forEach((v,i)=>{
          const pos=du.base.clone()
            .add(du.tangent.clone().multiplyScalar(v[0]*bkFast))
            .add(du.normal.clone().multiplyScalar(v[1]*bkFast-6*bkFast*bkFast))
            .add(du.bitangent.clone().multiplyScalar(v[2]*bkFast));
          dArr.setXYZ(i,pos.x,pos.y,pos.z);});
        dArr.needsUpdate=true;debris.material.opacity=1-bkFast*.7;
      }
      if(bk<1)done=false;
    }
    if(done&&el>sceneEnd+60&&(fireStartWall==null||Date.now()-fireStartWall>=60e3)){setClean(false);scene.remove(group);disposeGroup(group);
      const i=(mapView.effects||[]).indexOf(entry);if(i>=0)mapView.effects.splice(i,1);
      if(mapView.cityFireUntil)delete mapView.cityFireUntil[targetId];} /* إطفاء النار بعد دقيقة كاملة */
  };
}
/* 3.6.54 بطلب وليد: وحُد مشهد العودة — الطائرتان اللتان تعودان
   بسرعة على الخط المتقطع في مشهد الهجوم هما الطائرتان فقط اللتان
   تعودان في العودة، وأُزيلت الطائرتان المتفرقتان ومشهد العودة
   المنفصل نهائيًا، ويختفي الخط عند وصولهما إلى مدينته.
   لا يمسّ مشهد الهجوم المعتمد mapEffect. */
window.City3D={mountCity,mountMap,mapEffect,solarForHour,solarNow,
  getActiveEffects:()=>{try{if(window.ExternalWorld&&window.ExternalWorld.mounted())return window.ExternalWorld.getActiveEffects()||0;}catch(_){} return mapView?(mapView.effects||[]).length:0;},
  getCityFires:()=>{try{if(window.ExternalWorld&&window.ExternalWorld.mounted())return window.ExternalWorld.getCityFires();}catch(_){} const now=Date.now(),out={};
    for(const [id,until] of Object.entries((mapView&&mapView.cityFireUntil)||{}))
      if(until>now)out[id]=Math.ceil((until-now)/1000);return out;},
  setPickMode(on){if(window.ExternalWorld&&window.ExternalWorld.mounted()){window.ExternalWorld.setPickMode(on);return;} if(mapView)mapView.pickMode=!!on;},
  highlightPoint(x,y){if(window.ExternalWorld&&window.ExternalWorld.mounted()){window.ExternalWorld.highlightPoint(x,y);return;} if(!mapView)return;mapView.tapHighlight={x,y};
    if(mapView.tapHighlightGroup&&mapView.globeRoot){mapView.globeRoot.remove(mapView.tapHighlightGroup);disposeGroup(mapView.tapHighlightGroup);mapView.tapHighlightGroup=null;}
    if(mapView.globeRoot)addTapHighlight(mapView,mapView.globeRoot,mapView.anim);},
  clearHighlight(){if(window.ExternalWorld&&window.ExternalWorld.mounted()){window.ExternalWorld.clearHighlight();return;} if(!mapView)return;mapView.tapHighlight=null;
    if(mapView.tapHighlightGroup&&mapView.globeRoot){mapView.globeRoot.remove(mapView.tapHighlightGroup);disposeGroup(mapView.tapHighlightGroup);}
    mapView.tapHighlightGroup=null;},
  getTapHighlight:()=>{try{if(window.ExternalWorld&&window.ExternalWorld.mounted())return window.ExternalWorld.getTapHighlight();}catch(_){} return mapView&&mapView.tapHighlight?{...mapView.tapHighlight}:null;},
  resetCityView(){if(cityView)cityView.orbit.reset();},
  getCityControlState(){if(!cityView)return null;const o=cityView.orbit;
    return {az:o.az,pol:o.pol,tx:o.tx,tz:o.tz,dist:o.dist};},
  setStreetView(on){if(cityView&&cityView.orbit.setStreet)cityView.orbit.setStreet(on);},
  resetGlobeView(){if(window.ExternalWorld&&window.ExternalWorld.mounted()){window.ExternalWorld.resetGlobeView();return;} if(mapView&&mapView.orbit.reset)mapView.orbit.reset();},
  focusSelf(){if(window.ExternalWorld&&window.ExternalWorld.mounted()){window.ExternalWorld.focusSelf();return;} if(mapView&&mapView.orbit){mapView.orbit.reset();mapView.orbit.dist=globeFitDist(mapView.el);mapView.orbit.touched=true;}},
  /* تدوير الكرة بسلاسة لموقع بإحداثيات X,Y وإظهاره في المنتصف */
  focusPoint(x,y){if(window.ExternalWorld&&window.ExternalWorld.mounted()){window.ExternalWorld.focusPoint(x,y);return;} if(!mapView||!mapView.orbit)return;
    const ll=cityLatLon({position:{x,y}});
    const n=latLonToVec3(ll.lat,ll.lon,1).normalize();
    const o=mapView.orbit;
    const azTo=Math.atan2(n.x,n.z);
    const polTo=Math.max(.24,Math.min(2.9,Math.acos(Math.max(-1,Math.min(1,n.y)))));
    let dAz=azTo-o.az;while(dAz>Math.PI)dAz-=Math.PI*2;while(dAz<-Math.PI)dAz+=Math.PI*2;
    const azFrom=o.az,polFrom=o.pol,distFrom=o.dist;
    const distTo=Math.max(52,Math.min(distFrom,globeFitDist(mapView.el)*.82));
    o.touched=true;o.velAz=0;o.velPol=0;
    const born=performance.now(),dur=850;
    const step=now=>{const k=Math.min(1,(now-born)/dur);
      const e=k<.5?2*k*k:1-Math.pow(-2*k+2,2)/2;
      o.az=azFrom+dAz*e;o.pol=polFrom+(polTo-polFrom)*e;
      o.dist=distFrom+(distTo-distFrom)*e;
      if(k<1&&mapView&&mapView.orbit===o)requestAnimationFrame(step);};
    requestAnimationFrame(step);},
  getGlobeState(){try{if(window.ExternalWorld&&window.ExternalWorld.mounted())return window.ExternalWorld.getGlobeState();}catch(_){} if(!mapView)return null;const o=mapView.orbit;
    return {az:o.az,pol:o.pol,dist:o.dist};},
  setQuality(q){qualityMode=['auto','high','medium','low'].includes(q)?q:'auto';
    qualityLevel=qualityMode==='auto'?(lowEnd?'medium':'high'):qualityMode;
    PR=qualityLevel==='high'?Math.min(window.devicePixelRatio||1,2)
      :qualityLevel==='medium'?Math.min(window.devicePixelRatio||1,1.4):1;
    for(const v of[cityView,mapView])if(v){if(v.world){v.applyLevel();continue;}
      v.renderer.setPixelRatio(PR);
      v.renderer.shadowMap.enabled=qualityLevel!=='low';v.sig='';}try{if(window.ExternalWorld&&window.ExternalWorld.setQuality)window.ExternalWorld.setQuality(q);}catch(_){}},
  /* واجهات المدينة الجديدة */
  focusBuilding(type){return !!(cityView&&cityView.world&&cityView.world.focus(type));},
  clearSelection(){if(cityView&&cityView.world&&cityView.world.ready)cityView.world.unselect();},
  /* نموذج كل مبنى معروض الآن (للاختبار والتشخيص) */
  getCityModels(){const w=cityView&&cityView.world,o={};if(w)for(const [k,i] of w.items)if(!/^f\d/.test(k))o[k]=i.meta.model;return o;},
  getCityStats(){const w=cityView&&cityView.world;return w?{engine:CityWorld.VER,level:cityView.level,pixelRatio:cityView.pr,ready:w.ready,loaded:!!w.loaded,
    fps:measuredFps,raid:w.raid?{t:w.raid.t,strikes:w.raid.boom.length}:null,selected:w.sel?w.sel.type:null,hits:w.hits.map(h=>h.type),...w.stats}:{engine:'legacy'};},
  getFps:()=>measuredFps,getQuality:()=>({mode:qualityMode,level:qualityLevel,pixelRatio:PR}),
  getWorldStats:()=>{try{return window.ExternalWorld?window.ExternalWorld.getWorldStats():null;}catch(_){return null;}},
  setAlarm(on){if(cityView)cityView.alarm=!!on;},
  setPreview(mode){previewHour=11; /* نهار ثابت: لا معاينة ليل */
    if(cityView)cityView.sig='';if(mapView)mapView.sig='';try{if(window.ExternalWorld&&window.ExternalWorld.invalidate)window.ExternalWorld.invalidate();}catch(_){}},
  supported:()=>{try{const cv=document.createElement('canvas');
    return !!(window.WebGLRenderingContext&&(cv.getContext('webgl')||cv.getContext('experimental-webgl')));}
    catch(e){return false;}}};
})();
