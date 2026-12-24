/* البقاء للأقوى — مشهد المدينة (الإصدار 4): يبني العالم من layout.json ويربطه ببيانات اللاعب الحقيقية.
   setCity() تقارن الحالة الجديدة بالمعروضة وتغيّر ما تبدّل فقط؛ لا إعادة بناء كاملة عند كل تحديث. */
(function(){
'use strict';
const C=window.CityWorldCore;if(!C||typeof THREE==='undefined')return;
const {Assets,Batcher,Rig,TIERS,THEMES,clamp,lerp,smooth,hash,BASE}=C;
const V3=THREE.Vector3,PI=Math.PI,EN=n=>Number(n||0).toLocaleString('en');
const SUN=new V3(-.52,.74,.50).normalize();
const tierOf=lv=>lv>=20?3:lv>=10?2:1;
const LABEL_KEY={palace:'palace',residential:'residential',market:'market',power:'power',tank_factory:'factory',air_defense:'airDef',oil:'oil',
  missile_silo:'missiles',military_airport:'airport',farms:'farms',naval_base:'naval',fuel_station:'fuel',iron_mine:'iron',oil_refinery:'refinery',
  gas_plant:'gas',plastic_factory:'plastic',food_factory:'food',radar_north:'radar_north',radar_east:'radar_east',radar_west:'radar_west',radar_south:'radar_south'};
/* وحدات الجيش الحقيقية → مجسّماتها في الساحات والمدارج والمرسى */
const UNIT_MODEL={tank:'tank_b',light_tank:'ifv',leopard:'tank_a',abrams:'tank_a',merkava:'tank_c',armor:'apc',infantry:'truck_mil',
  missile:'missile_tel',tomahawk:'missile_tel',iskander:'missile_tel',minuteman:'missile_tel',patriot:'spaag',
  fighter:'jet_b',rafale:'jet_c',typhoon:'jet_a',f35:'jet_d',b52:'cargo',helicopter:'heli',spy_plane:'bizjet',drone:'jet_e',
  patrol_boat:'patrol',destroyer:'frigate',submarine:'sub',carrier:'frigate'};
/* ---------------- دخان ولهب وغبار: جسيمات تتحرك كلها في الشيدر ---------------- */
class Puffs{
  constructor(scene,U,max){
    this.max=max;this.src=[];this.dirty=true;
    const q=new THREE.PlaneGeometry(1,1),g=this.g=new THREE.InstancedBufferGeometry();g.index=q.index;g.setAttribute('position',q.attributes.position);g.setAttribute('uv',q.attributes.uv);
    this.a=new THREE.InstancedBufferAttribute(new Float32Array(max*4),4);this.b=new THREE.InstancedBufferAttribute(new Float32Array(max*4),4);
    g.setAttribute('aA',this.a);g.setAttribute('aB',this.b);g.instanceCount=0;
    this.m=new THREE.ShaderMaterial({transparent:true,depthWrite:false,uniforms:{uTime:U.uTime,uSunCol:{value:new THREE.Color(1.5,1.4,1.25)}},
      vertexShader:`attribute vec4 aA,aB;uniform float uTime;varying vec2 vU;varying float vL,vK,vS;
      void main(){float life=aB.y,t=fract(uTime/life+aB.z);vL=t;vK=aB.w;vS=aB.z;vU=uv;
        float s=aA.w*(vK>1.5?(vK>2.5?mix(.5,1.5,t):mix(1.,.25,t)):mix(.35,2.6,sqrt(t)));
        float w=aB.x*t*life;vec3 p=aA.xyz+vec3(w*.42+sin(t*9.+aB.z*40.)*aA.w*.18,w,w*-.12+cos(t*7.+aB.z*31.)*aA.w*.16);
        vec4 mv=viewMatrix*vec4(p,1.);float r=aB.z*6.28+t*1.4;if(vK>1.5&&vK<2.5)r=0.;mat2 R=mat2(cos(r),-sin(r),sin(r),cos(r));
        mv.xy+=R*(position.xy*s*(vK>1.5&&vK<2.5?vec2(.62,1.15):vec2(1.)));gl_Position=projectionMatrix*mv;}`,
      fragmentShader:`varying vec2 vU;varying float vL,vK,vS;uniform float uTime;uniform vec3 uSunCol;
      float h(vec2 p){p=fract(p*vec2(123.34,345.45));p+=dot(p,p+34.345);return fract(p.x*p.y);}
      float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
      void main(){vec2 p=vU*2.-1.;float r=length(p);if(r>1.)discard;
        float f=n(p*2.2+vS*37.)*.6+n(p*5.+vS*11.-uTime*.15)*.4,a;vec3 c;
        if(vK>1.5&&vK<2.5){float y=vU.y;float b=smoothstep(1.,.15,abs(p.x)*(1.1+y*1.7)+ (n(vec2(p.x*3.,y*3.-uTime*3.6+vS*9.))-.4)*.9*y);a=b*smoothstep(1.,.5,y)*(1.-vL*.4)*smoothstep(0.,.08,y);
          c=mix(vec3(6.,2.6,.55),vec3(3.2,.55,.06),clamp(y*1.2+r*.3,0.,1.));}
        else{float d=smoothstep(1.,.1,r+f*.75-.32);a=d*smoothstep(0.,.10,vL)*(1.-smoothstep(.35,1.,vL));float l=.72+.38*clamp(-p.x*.5+p.y*.6+f-.35,-.6,1.);
          vec3 base=vK<.5?vec3(.055,.05,.046):vK<1.5?vec3(.72,.74,.77):vec3(.55,.45,.32);a*=vK<.5?.82:vK<1.5?.42:.34;c=base*l*uSunCol;
          if(vK<.5)c+=vec3(1.6,.42,.05)*smoothstep(.16,.0,vL)*f;}
        gl_FragColor=vec4(c,a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`});
    this.mesh=new THREE.Mesh(g,this.m);this.mesh.frustumCulled=false;this.mesh.renderOrder=5;scene.add(this.mesh);
  }
  /* نوع: 0 دخان أسود، 1 بخار، 2 لهب، 3 غبار */
  set(key,list){this.src=this.src.filter(s=>s.key!==key);for(const s of list){s.key=key;this.src.push(s);}this.dirty=true;}
  update(density){if(!this.dirty)return;this.dirty=false;let i=0;
    for(const s of this.src){const n=Math.max(1,Math.round((s.n||8)*density));
      for(let k=0;k<n&&i<this.max;k++,i++){const e=(s.spread||0),r=hash(i*1.31+s.x);
        this.a.setXYZW(i,s.x+(hash(i+3)-.5)*e,s.y,s.z+(hash(i+9)-.5)*e,s.size*(.8+.4*r));this.b.setXYZW(i,s.rise||3,(s.life||7)*(.9+.2*r),(k+hash(i)*.4)/n,s.kind);}}
    this.g.instanceCount=i;this.a.needsUpdate=this.b.needsUpdate=true;}
  dispose(){this.g.dispose();this.m.dispose();}
}

/* ---------------- الملصقات: أطلس واحد ونداء رسم واحد، بحجم ثابت على الشاشة ---------------- */
const CW=288,CH=72,COLS=5;
class Labels{
  constructor(){
    this.map=new Map();this.rows=20;const cv=this.cv=document.createElement('canvas');cv.width=CW*COLS;cv.height=CH*this.rows;this.x=cv.getContext('2d');this.x.lineJoin='round';
    this.t=new THREE.CanvasTexture(cv);this.t.colorSpace=THREE.NoColorSpace;this.t.generateMipmaps=false;this.t.minFilter=this.t.magFilter=THREE.LinearFilter;this.t.flipY=false;
    this.free=Array.from({length:COLS*this.rows},(_,i)=>i).reverse();const N=this.N=COLS*this.rows;
    const q=new THREE.PlaneGeometry(1,1),g=this.g=new THREE.InstancedBufferGeometry();g.index=q.index;g.setAttribute('position',q.attributes.position);
    this.p=new THREE.InstancedBufferAttribute(new Float32Array(N*4),4);this.u=new THREE.InstancedBufferAttribute(new Float32Array(N*4),4);
    this.p.setUsage(THREE.DynamicDrawUsage);this.u.setUsage(THREE.DynamicDrawUsage);g.setAttribute('aP',this.p);g.setAttribute('aU',this.u);g.instanceCount=0;
    this.m=new THREE.ShaderMaterial({transparent:true,depthTest:false,depthWrite:false,toneMapped:false,uniforms:{t:{value:this.t},s:{value:new THREE.Vector2(1,1)},g:{value:new THREE.Vector2(CW/cv.width,CH/cv.height)}},
      vertexShader:`attribute vec4 aP,aU;uniform vec2 s,g;varying vec2 v;varying float a;
        void main(){v=(aU.xy+vec2(position.x*aU.z+.5,.5-position.y))*g;a=aU.w;gl_Position=vec4(aP.xy+position.xy*vec2(aP.z,aP.w)/s*2.,0.,1.);}`,
      fragmentShader:`uniform sampler2D t;varying vec2 v;varying float a;void main(){vec4 c=texture2D(t,v);c.rgb/=max(c.a,.001);gl_FragColor=vec4(c.rgb,c.a*a);}`});
    this.mesh=new THREE.Mesh(g,this.m);this.mesh.frustumCulled=false;this.mesh.renderOrder=9;this.v=new V3();
  }
  set(key,d){ /* {text,lv,sub,tone,x,y,z,pri,near,type} */
    let l=this.map.get(key);if(!l){if(!this.free.length)return;l={slot:this.free.pop(),alpha:0,on:0,sig:''};this.map.set(key,l);}
    Object.assign(l,d);const sig=[d.text,d.lv,d.sub,d.tone].join('|');if(sig!==l.sig){l.sig=sig;this.draw(l);}
  }
  drop(key){const l=this.map.get(key);if(l){this.free.push(l.slot);this.map.delete(key);}}
  draw(l){
    const x=this.x,cx=(l.slot%COLS)*CW,cy=Math.floor(l.slot/COLS)*CH;x.save();x.beginPath();x.rect(cx,cy,CW,CH);x.clip();x.clearRect(cx,cy,CW,CH);
    const F='"Segoe UI","Noto Naskh Arabic","Noto Sans Arabic",Tahoma,Arial,sans-serif',two=!!l.sub;let fs=two?25:28;
    x.font=`700 ${fs}px ${F}`;const lvW=l.lv?46:0;let tw=x.measureText(l.text).width;while(tw>CW-lvW-40&&fs>17){fs--;x.font=`700 ${fs}px ${F}`;tw=x.measureText(l.text).width;}
    let sw=0;if(two){x.font=`600 20px ${F}`;sw=x.measureText(l.sub).width;}
    const w=Math.min(CW-4,Math.max(tw+lvW,sw)+30),h=two?66:46,x0=cx+(CW-w)/2,y0=cy+(CH-h)/2;l.w=w+4;l.h=CH;l.vis=h;
    const g=x.createLinearGradient(0,y0,0,y0+h);const T={bad:['rgba(96,22,18,.90)','rgba(60,14,12,.90)'],work:['rgba(92,62,14,.92)','rgba(54,38,12,.92)'],land:['rgba(30,62,44,.80)','rgba(20,42,32,.80)'],lock:['rgba(52,54,60,.80)','rgba(36,38,44,.80)']}[l.tone]||['rgba(24,36,54,.86)','rgba(12,20,32,.86)'];
    g.addColorStop(0,T[0]);g.addColorStop(1,T[1]);x.fillStyle=g;x.strokeStyle=l.tone==='gold'?'rgba(240,196,92,.9)':'rgba(255,255,255,.22)';x.lineWidth=2;
    x.beginPath();x.roundRect?x.roundRect(x0+1,y0+1,w-2,h-2,11):x.rect(x0+1,y0+1,w-2,h-2);x.fill();x.stroke();
    x.textBaseline='middle';x.textAlign='center';const ty=two?y0+22:y0+h/2+1;
    if(l.lv){const bx=x0+w-lvW-3;x.fillStyle='rgba(238,186,70,.95)';x.beginPath();x.roundRect?x.roundRect(bx,ty-14,40,28,8):x.rect(bx,ty-14,40,28);x.fill();
      x.fillStyle='#1b1406';x.font=`800 20px ${F}`;x.fillText(String(l.lv),bx+20,ty+1);}
    x.fillStyle='#fff';x.font=`700 ${fs}px ${F}`;x.fillText(l.text,x0+(w-lvW)/2,ty);
    if(two){x.font=`600 20px ${F}`;x.fillStyle=l.tone==='bad'?'#ffc9bd':'#ffe2a6';x.fillText(l.sub,x0+w/2,y0+49);}
    x.restore();this.t.needsUpdate=true;
  }
  update(cam,W,H,dt,dist,sel){
    const v=this.v,list=[],k=clamp(1.06-dist*.00038,.60,.92)*(W<520?.47:.52);
    for(const l of this.map.values()){
      v.set(l.x,l.y,l.z).project(cam);const vis=v.z<1&&Math.abs(v.x)<1.1&&v.y>-1.05&&v.y<1.06&&(dist<(l.near||1e9)||l===sel);
      l.sx=v.x;l.sy=v.y;l.d=v.z;l.want=vis?1:0;if(vis)list.push(l);}
    list.sort((a,b)=>(b.pri+(b.on?.4:0))-(a.pri+(a.on?.4:0)));const put=[];
    for(const l of list){const px=l.sx*W/2,py=l.sy*H/2,w=l.w*k*.5+3,h=l.vis*k*.5+2;
      let ok=true;for(const q of put)if(Math.abs(q[0]-px)<q[2]+w&&Math.abs(q[1]-py)<q[3]+h){ok=false;break;}
      if(ok)put.push([px,py,w,h]);else l.want=0;l.on=l.want;l.px=[px+W/2,H/2-py,w,h];}
    const s=Math.min(1,dt*7);let i=0;
    for(const l of this.map.values()){l.alpha+=(l.want-l.alpha)*s;if(!l.want)l.px=null;if(l.alpha<.02)continue;
      const w=l.w*k,h=CH*k;this.p.setXYZW(i,l.sx,l.sy,w,h);this.u.setXYZW(i,l.slot%COLS,Math.floor(l.slot/COLS),l.w/CW,l.alpha);i++;}
    this.g.instanceCount=i;this.p.needsUpdate=this.u.needsUpdate=true;this.m.uniforms.s.value.set(W,H);
  }
  hit(x,y){for(const l of this.map.values())if(l.px&&l.alpha>.4&&Math.abs(l.px[0]-x)<l.px[2]&&Math.abs(l.px[1]-y)<l.px[3])return l;return null;}
  dispose(){this.t.dispose();this.g.dispose();this.m.dispose();}
}

/* ---------------- المعالجة اللاحقة: HDR + إظلام تماس + توهج محدود + تدرج لوني ---------------- */
class Post{
  constructor(r,tier){
    this.r=r;this.tier=tier;this.scene=new THREE.Scene();this.cam=new THREE.OrthographicCamera(-1,1,1,-1,0,1);
    this.q=new THREE.Mesh(new THREE.PlaneGeometry(2,2),null);this.q.frustumCulled=false;this.scene.add(this.q);
    const vs='varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}',mk=(u,f,o)=>new THREE.ShaderMaterial(Object.assign({uniforms:u,vertexShader:vs,fragmentShader:f,depthTest:false,depthWrite:false},o||{}));
    const S={value:null};
    this.ao=mk({d:{value:null},p:{value:new THREE.Vector4()},n:{value:new THREE.Vector2()},px:{value:new THREE.Vector2()},R:{value:7}},`varying vec2 v;uniform highp sampler2D d;uniform vec4 p;uniform vec2 n,px;uniform float R;
      float Z(vec2 u){float z=texture2D(d,u).x*2.-1.;return 2.*n.x*n.y/(n.y+n.x-z*(n.y-n.x));}
      vec3 P(vec2 u){float z=Z(u);return vec3((u*2.-1.)*p.xy*z,-z);}
      void main(){vec3 c=P(v);float cz=-c.z;if(cz>n.y*.6){gl_FragColor=vec4(1.,cz,0.,1.);return;}
        vec3 l=c-P(v-vec2(px.x,0.)),r=P(v+vec2(px.x,0.))-c,b=c-P(v-vec2(0.,px.y)),t=P(v+vec2(0.,px.y))-c;
        vec3 N=normalize(cross(abs(l.z)<abs(r.z)?l:r,abs(b.z)<abs(t.z)?b:t));
        float rad=R*p.z/cz;rad=min(rad,.12);float o=0.,a0=fract(52.9829189*fract(dot(floor(gl_FragCoord.xy),vec2(.06711056,.00583715))))*6.2832;
        for(int i=0;i<12;i++){float k=(float(i)+.5)/12.,a=a0+float(i)*2.39996;vec2 u=v+vec2(cos(a)*p.w,sin(a))*rad*k;vec3 q=P(u)-c;float vv=dot(q,q),vn=dot(q,N)-.02*cz*.02-.12;
          float f=max(1.-vv/(R*R),0.);o+=f*max(vn/sqrt(vv+.05),0.);}
        gl_FragColor=vec4(clamp(1.-o/12.*1.9,0.,1.),cz,0.,1.);}`);
    this.bl=mk({t:{value:null},px:{value:new THREE.Vector2()}},`varying vec2 v;uniform sampler2D t;uniform vec2 px;void main(){vec2 c=texture2D(t,v).xy;float s=0.,w=0.;
        for(int i=0;i<4;i++)for(int j=0;j<4;j++){vec2 q=texture2D(t,v+(vec2(float(i),float(j))-1.5)*px).xy;float k=exp(-abs(q.y-c.y)/(c.y*.01+.4));s+=q.x*k;w+=k;}gl_FragColor=vec4(s/w,c.y,0.,1.);}`);
    this.br=mk({t:{value:null},px:{value:new THREE.Vector2()}},`varying vec2 v;uniform sampler2D t;uniform vec2 px;vec3 g(vec2 o){return min(texture2D(t,v+o*px).rgb,vec3(12.));}
      void main(){vec3 c=(g(vec2(-1.,-1.))+g(vec2(1.,-1.))+g(vec2(-1.,1.))+g(vec2(1.,1.)))*.25;float l=max(c.r,max(c.g,c.b));gl_FragColor=vec4(c*smoothstep(1.35,3.2,l),1.);}`);
    this.gb=mk({t:{value:null},px:{value:new THREE.Vector2()}},`varying vec2 v;uniform sampler2D t;uniform vec2 px;void main(){vec3 c=texture2D(t,v).rgb*.196;
      c+=(texture2D(t,v+px*1.41).rgb+texture2D(t,v-px*1.41).rgb)*.297;c+=(texture2D(t,v+px*3.29).rgb+texture2D(t,v-px*3.29).rgb)*.094;c+=(texture2D(t,v+px*5.2).rgb+texture2D(t,v-px*5.2).rgb)*.011;gl_FragColor=vec4(c,1.);}`);
    this.fin=mk({t:{value:null},a:{value:null},b:{value:null},al:{value:0},ti:{value:0}},C.GRADE+`varying vec2 v;uniform sampler2D t,a,b;uniform float al,ti;
      void main(){vec3 c=texture2D(t,v).rgb;float o=texture2D(a,v).x;c*=mix(vec3(1.),mix(vec3(.20,.22,.27),vec3(1.),o),.85);c+=texture2D(b,v).rgb*.22;
        vec2 q=v-.5;c*=1.-dot(q,q)*.34;c=mix(c,c*vec3(1.25,.70,.66),al*(.28+.22*sin(ti*5.))*smoothstep(.16,.5,dot(q,q)));
        gl_FragColor=vec4(c,1.);
        #include <tonemapping_fragment>
        gl_FragColor.rgb=cityGrade(gl_FragColor.rgb);
        #include <colorspace_fragment>
      }`);
  }
  size(w,h){if(this.w===w&&this.h===h)return;this.free();this.w=w;this.h=h;const HF=THREE.HalfFloatType,rt=(x,y,o)=>new THREE.WebGLRenderTarget(Math.max(2,x|0),Math.max(2,y|0),Object.assign({type:HF,depthBuffer:false,generateMipmaps:false},o||{}));
    this.main=rt(w,h,{depthBuffer:true,samples:this.tier.msaa});this.main.depthTexture=new THREE.DepthTexture(w,h,THREE.UnsignedIntType);
    this.a1=rt(w/2,h/2);this.a2=rt(w/2,h/2);this.b1=rt(w/4,h/4);this.b2=rt(w/4,h/4);}
  free(){for(const k of['main','a1','a2','b1','b2'])if(this[k]){this[k].depthTexture&&this[k].depthTexture.dispose();this[k].dispose();this[k]=null;}this.w=0;}
  pass(m,to){this.q.material=m;this.r.setRenderTarget(to);this.r.render(this.scene,this.cam);}
  render(scene,cam,alarm,time){
    const r=this.r,s=r.getDrawingBufferSize(this._s||(this._s=new THREE.Vector2()));this.size(s.x,s.y);
    r.setRenderTarget(this.main);r.render(scene,cam);const ty=Math.tan(cam.fov*PI/360),u=this.ao.uniforms;
    u.d.value=this.main.depthTexture;u.p.value.set(ty*cam.aspect,ty,.5/ty,1/cam.aspect);u.n.value.set(cam.near,cam.far);u.px.value.set(2/this.w,2/this.h);this.pass(this.ao,this.a1);
    this.bl.uniforms.t.value=this.a1.texture;this.bl.uniforms.px.value.set(2/this.w,2/this.h);this.pass(this.bl,this.a2);
    this.br.uniforms.t.value=this.main.texture;this.br.uniforms.px.value.set(1.5/this.w,1.5/this.h);this.pass(this.br,this.b1);
    for(const k of[1,2.4]){this.gb.uniforms.t.value=this.b1.texture;this.gb.uniforms.px.value.set(4*k/this.w,0);this.pass(this.gb,this.b2);this.gb.uniforms.t.value=this.b2.texture;this.gb.uniforms.px.value.set(0,4*k/this.h);this.pass(this.gb,this.b1);}
    const f=this.fin.uniforms;f.t.value=this.main.texture;f.a.value=this.a2.texture;f.b.value=this.b1.texture;f.al.value=alarm?1:0;f.ti.value=time;this.pass(this.fin,null);
  }
  dispose(){this.free();for(const k of['ao','bl','br','gb','fin'])this[k].dispose();this.q.geometry.dispose();}
}

/* ---------------- المشهد ---------------- */
class World{
  constructor(renderer,el,o){
    this.r=renderer;this.el=el;this.o=o||{};this.scene=new THREE.Scene();this.scene.matrixWorldAutoUpdate=true;
    this.level=o.level||'high';this.tier=Object.assign({},TIERS[this.level]);this.cam=new THREE.PerspectiveCamera(36,1.6,10,9000);
    this.items=new Map();this.hits=[];this.time=0;this.ready=false;this.sel=null;this.dead=false;this.shadowTick=0;this.cars=[];this.raid=null;this.stats={};
    renderer.info.autoReset=false;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1;renderer.shadowMap.type=this.level==='low'?THREE.PCFShadowMap:THREE.PCFSoftShadowMap;
    renderer.shadowMap.enabled=true;renderer.shadowMap.autoUpdate=false;renderer.setClearColor(0x9fb0c2,1);
    this.overlay=new THREE.Scene();this.ocam=new THREE.Camera();this.labels=new Labels();this.overlay.add(this.labels.mesh);
    const rect=()=>renderer.domElement;
    this.rig=new Rig(rect(),this.cam,{home:[0,-6,470],bounds:[-900,-620,760,1000],min:130,max:980,lift:16,minY:42,onTap:(x,y)=>this.tap(x,y)});
    this.cam.aspect=1.6;this.rig.apply(0);this.lastCam=[0,0,0];
    this.bar=document.createElement('div');this.bar.className='cw-load';this.bar.innerHTML='<i></i><span></span>';el.appendChild(this.bar);
    this.promise=this.load().catch(e=>{if(!this.dead){console.error('city world',e);this.failed=true;this.o.onFail&&this.o.onFail(e);}});
  }
  progress(p){if(this.bar)this.bar.firstChild.style.transform=`scaleX(${clamp(p,0,1).toFixed(3)})`;}
  async load(){
    const A=this.A=new Assets(this.r),T=this.tier,J=await A.fetch(BASE+'layout.json','json');this.J=J;const M=this.M=J.meta;
    Object.assign(this.rig.o,{bounds:J.bounds});let done=0;A.onProgress=()=>this.progress(Math.min(.98,++done/56));
    const kinds=T.normals?['c','n','o']:['c','o'],sz=T.tex>512?512:T.tex,chunks=Math.ceil(Object.keys(J.layers).length/8);
    const [tex,hdr,splat,dome,flora,terr,road]=await Promise.all([Promise.all(kinds.map(k=>A.array(k,sz,chunks,k==='c'))),
      new Promise((a,b)=>new CityAddons.RGBELoader().load(BASE+'sky-ibl.hdr'+C.Q,a,undefined,b)),A.image('splat.webp',{}),A.image('sky-dome.webp',{}),A.image('flora.webp',{srgb:true,mips:true}),A.pack('terrain'),A.pack('roads')]);
    if(this.dead)return;
    const aniso=Math.min(this.level==='high'?8:this.level==='medium'?4:2,this.r.capabilities.getMaxAnisotropy());for(const t of[...tex,flora])t.anisotropy=aniso;
    const byK={};kinds.forEach((k,i)=>byK[k]=tex[i]);this.tex=[...tex,splat,dome,flora];
    this.U={uAlb:{value:byK.c},uNrm:{value:byK.n||byK.o},uOrm:{value:byK.o},uTime:{value:0},uFogCol:{value:new THREE.Color(.50,.57,.67)},uFogSun:{value:new THREE.Color(.86,.76,.62)},uSunDir:{value:SUN},
      uFog:{value:new THREE.Vector2(900,.00034)},uSel:{value:new THREE.Vector4()},uNearFade:{value:0},uGround:{value:new THREE.Color(1,1,1)}};
    this.sky(hdr,dome);this.buildStatic(J,T,flora,splat,terr,road);
    this.geo={};this.ready=true;this.lastCam=[1e9,0,0];if(this.args)this.apply(...this.args);
    /* تحميل تدريجي: مباني اللاعب بمستوياتها الحالية فقط (ملف لكل مستوى)، ثم الأحياء والنبات والمركبات */
    for(const p of['fill_city','civic','flora','fill_misc','fleet','props'])this.want(p);
    await this.idle();if(this.dead)return;this.loaded=true;this.progress(1);this.bar.classList.add('done');setTimeout(()=>this.bar&&this.bar.remove(),900);this.o.onReady&&this.o.onReady();
  }
  /* طلب حزمة عند أول حاجة إليها (ترقية مبنى لاحقًا تجلب مستواه الجديد وحده) */
  want(p){const W=this.packs||(this.packs={}),q=this.queue||(this.queue=[]);if(W[p]||!this.A)return;W[p]=1;q.push(p);this.pump();}
  pump(){this.busy=this.busy||0;while(this.busy<5&&this.queue.length&&!this.dead){const p=this.queue.shift();this.busy++;
      this.A.pack(p,p==='flora'?{uv:true}:{}).then(g=>{if(this.dead)return;const by={};for(const k in g){const m=/^(.*)@(\d)$/.exec(k);if(m)(by[m[1]]=by[m[1]]||[])[+m[2]]=g[k];}
        for(const k in by){for(const b of[this.B,this.D])if(b.models.has(k))b.setLods(k,by[k]);this.geo[k]=by[k];}this.wake();})
      .catch(e=>{if(!this.dead){console.warn('city pack',p,e);delete this.packs[p];}}).finally(()=>{this.busy--;if(this.dead)return;this.pump();
        if(!this.busy&&!this.queue.length){this.A.rest();(this.waiters||[]).splice(0).forEach(f=>f());}});}}
  idle(){return new Promise(r=>{if(!this.busy&&!(this.queue&&this.queue.length))r();else(this.waiters=this.waiters||[]).push(r);});}
  sky(hdr,dome){
    /* ندير السماء أفقيًا ليطابق قرصها اتجاه ضوء الشمس في المشهد */
    const w=hdr.image.width,h=hdr.image.height,d=hdr.image.data,ch=d.length/(w*h),want=Math.atan2(SUN.z,SUN.x)/(2*PI)+.5,sh=((want-.595)%1+1)%1,off=Math.round(sh*w)*ch;
    for(let y=0;y<h;y++){const row=d.subarray(y*w*ch,(y+1)*w*ch),c=row.slice();for(let x=0;x<c.length;x++)row[(x+off)%c.length]=c[x];}
    hdr.needsUpdate=true;hdr.mapping=THREE.EquirectangularReflectionMapping;const pm=new THREE.PMREMGenerator(this.r);this.env=pm.fromEquirectangular(hdr);pm.dispose();hdr.dispose();this.scene.environment=this.env.texture;
    dome.wrapS=THREE.RepeatWrapping;dome.needsUpdate=true;
    this.dome=new THREE.Mesh(new THREE.SphereGeometry(1,48,24),new THREE.ShaderMaterial({side:THREE.BackSide,depthWrite:false,uniforms:{t:{value:dome},s:{value:sh},f:this.U.uFogCol,ti:this.U.uTime},
      vertexShader:'varying vec3 d;void main(){d=position;vec4 p=projectionMatrix*vec4(mat3(viewMatrix)*position*100.,1.);gl_Position=p.xyww;}',
      fragmentShader:C.GRADE+`varying vec3 d;uniform sampler2D t;uniform float s,ti;uniform vec3 f;void main(){vec3 n=normalize(d);float u=atan(n.z,n.x)*.15915494+.5-s+ti*.00012,y=(.5-asin(clamp(n.y,-1.,1.))*.31830989)*1024./528.; /* الصورة نصف الكرة العلوي فقط */
        vec3 c=textureLod(t,vec2(u,y),0.).rgb;c=c*c/max(1.-c*c,.02);c=mix(vec3(dot(c,vec3(.3,.5,.2))),c,1.25)*vec3(.80,.90,1.04);c=mix(f,min(max(c,0.),vec3(4.)),smoothstep(-.005,.10,n.y));gl_FragColor=vec4(c,1.);
        #include <tonemapping_fragment>
        #ifdef TONE_MAPPING
        gl_FragColor.rgb=cityGrade(gl_FragColor.rgb);
        #endif
        #include <colorspace_fragment>
      }`}));this.dome.frustumCulled=false;this.dome.renderOrder=-5;this.scene.add(this.dome);
    const L=this.sun=new THREE.DirectionalLight(0xfff0d8,3.75);L.castShadow=true;L.shadow.mapSize.set(this.tier.shadow,this.tier.shadow);L.shadow.bias=-.0004;L.shadow.normalBias=.6;L.shadow.radius=2;L.shadow.camera.near=50;L.shadow.camera.far=2600;this.scene.add(L,L.target);
  }
  buildStatic(J,T,flora,splat,terr,road){
    const U=this.U,s=this.scene,world=new THREE.Vector4(...J.world);
    this.mats={city:C.cityMaterial(U,T),road:C.cityMaterial(U,T),terrain:C.terrainMaterial(U,T,J.layers,splat,world),flora:C.foliageMaterial(U,flora,T),water:null};
    /* المركبات والسفن والطائرات لا تتلون بإبراز المبنى المحدد */
    this.mats.dyn=C.cityMaterial(Object.assign({},U,{uSel:{value:new THREE.Vector4()}}),T);
    delete this.mats.road.defines.CITY_INST;for(const k of['city','dyn','road','terrain','flora'])this.mats[k].envMapIntensity=.78;
    const wn=C.waterNormals();this.tex.push(wn);this.mats.water=C.waterMaterial(Object.assign({uSplat:{value:splat},uWorld:{value:world}},U),wn);
    const add=(pack,mat,cast)=>{for(const k in pack){const g=pack[k],m=new THREE.Mesh(g,mat);m.matrixAutoUpdate=false;m.matrix.copy(g.userData.dq);m.receiveShadow=true;m.castShadow=cast;g.computeBoundingSphere();s.add(m);(this.stat=this.stat||[]).push(m);}};
    add(terr,this.mats.terrain,false);add(road,this.mats.road,false);
    const w=new THREE.Mesh(new THREE.PlaneGeometry(9000,12000).rotateX(-PI/2),this.mats.water);w.position.set(4950,J.sea,0);w.receiveShadow=true;s.add(w);this.water=w;
    const B=this.B=new Batcher(s,true),D=this.D=new Batcher(s,true),mk=(b,n,o)=>{const m=this.M[n];if(!m)return;b.model(n,{r:m[1],h:m[2]},m[0]==='flora'?this.mats.flora:m[0]==='fleet'?this.mats.dyn:this.mats.city,o||{});};
    for(const n in this.M){const p=this.M[n][0],small=p==='flora'||p==='props'||p==='fleet';mk(B,n,{small,bias:n==='scaffold'?3:1,color:p!=='flora',shadow:!(n==='bench'||n==='rock_a')});if(p==='fleet')mk(D,n,{small:true,shadow:this.level!=='low'});}
    /* نبات بكثافة تتبع الجودة */
    for(const n in J.trees)J.trees[n].forEach((t,i)=>{if(hash(i*1.7+n.length*3.1)<T.trees)B.add(n,t[0],t[4],t[1],t[2],t[3]);});
    for(const r of J.rocks)if(T.trees>.6||hash(r[1])<.5)B.add(r[0],r[1],r[5]-.15,r[2],r[3],r[4]);
    for(const p of J.poles)if(T.trees>.6||hash(p[0]*.7+p[1])<.5)B.add(p[3]===2?'light2':'light',p[0],.16,p[1],p[2]);
    for(const t of J.tl)for(const e of[[1,1,PI],[-1,-1,0]])B.add('tlight',t[0]+e[0]*t[2],.16,t[1]+e[1]*t[2]*.98,e[2]);
    for(const p of J.pylons)B.add('pylon',p[0],p[2],p[1],.25);for(const f of J.furn)B.add(f[0],f[1],.17,f[2],f[3]);for(const b of J.boards)B.add('billboard',b[0],.1,b[1],b[2]);
    for(const c of J.civic)B.add(c[0],c[1],.05,c[2],c[3]);
    this.fx=new Puffs(s,U,this.level==='low'?500:1400);this.lines(J);this.selMesh();this.traffic(J,T);this.fly(J);this.sea(J);
  }
  /* أسلاك أبراج الكهرباء */
  lines(J){const p=[];for(let i=0;i<J.pylons.length-1;i++){const a=J.pylons[i],b=J.pylons[i+1];for(const o of[-6,0,6])for(let k=0;k<8;k++)for(const t of[k/8,(k+1)/8]){
      const y=lerp(a[2],b[2],t)+25.5-(o?0:-2.4)-Math.sin(t*PI)*5;p.push(lerp(a[0],b[0],t)+o*.25,y,lerp(a[1],b[1],t)+o);}}
    const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(p,3));this.wire=new THREE.LineSegments(g,new THREE.LineBasicMaterial({color:0x3a4048,transparent:true,opacity:.55}));this.scene.add(this.wire);}
  selMesh(){const m=new THREE.ShaderMaterial({transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-4,polygonOffsetUnits:-4,uniforms:{s:{value:new THREE.Vector2(50,50)},t:this.U.uTime,k:{value:0}},
      vertexShader:'varying vec2 p;uniform vec2 s;void main(){p=position.xz*s;gl_Position=projectionMatrix*modelViewMatrix*vec4(position.x*s.x,0.,position.z*s.y,1.);}',
      fragmentShader:`varying vec2 p;uniform vec2 s;uniform float t,k;void main(){vec2 h=s-3.,q=abs(p)-h+8.;float d=length(max(q,0.))-8.;
        float l=smoothstep(1.6,.7,abs(d)),gl=exp(-abs(d)*.35)*.35*step(d,0.);vec2 c=h-abs(p);float cor=step(min(c.x,c.y),4.)*step(max(c.x,c.y),min(s.x,s.y)*.42);
        float a=(l*(.35+.65*cor)+gl*(.6+.4*sin(t*3.2)))*k;gl_FragColor=vec4(vec3(1.,.74,.26)*1.5,a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`});this.ring=new THREE.Mesh(new THREE.PlaneGeometry(2,2).rotateX(-PI/2),m);this.ring.frustumCulled=false;this.ring.visible=false;this.ring.renderOrder=4;this.scene.add(this.ring);}

  /* ---------- حركة المرور ---------- */
  traffic(J,T){
    this.lanes=J.lanes.map(l=>{const n=l.p.length/2,c=new Float32Array(n);for(let i=1;i<n;i++)c[i]=c[i-1]+Math.hypot(l.p[i*2]-l.p[i*2-2],l.p[i*2+1]-l.p[i*2-1]);return {p:l.p,h:l.h,s:l.s,v:l.v,c,L:c[n-1],cars:[]};});
    const COL=[[.86,.87,.88],[.05,.055,.065],[.42,.44,.47],[.60,.10,.08],[.10,.20,.42],[.80,.80,.76],[.30,.32,.34],[.66,.60,.46],[.92,.92,.92]],D=this.D;let n=0;
    for(const [li,l] of this.lanes.entries()){const k=Math.round(l.L/(l.h?210:l.v>12?74:92)*T.cars);
      for(let i=0;i<k;i++){const r=hash(li*31+i*7.7),r2=hash(li*3.3+i*17.1),name=l.h?(r<.4?'semi':r<.7?'car_a':'van'):r<.36?'car_a':r<.70?'car_b':r<.80?'van':r<.87?'bus':r<.92?'semi':r<.96?'humvee':'truck_mil';
        const c={l,s:(i+.2+.6*r2)*l.L/k,v:l.v*(.7+.3*r),k:.82+.3*r2,len:(this.M[name]?this.M[name][3]:5)/2,j:0,seg:0};c.it=D.add(name,0,-50,0,0,1,{dyn:true,color:name==='bus'?[.86,.62,.12]:COL[Math.floor(r2*COL.length)]});l.cars.push(c);n++;}
      l.cars.sort((a,b)=>a.s-b.s);}
    this.nCars=n;}
  drive(dt){const t=this.time;
    for(const l of this.lanes){const n=l.cars.length;
      for(let i=0;i<n;i++){const c=l.cars[i],nx=l.cars[(i+1)%n];let gap=nx===c?1e9:nx.s-c.s;if(gap<=0)gap+=l.L;gap-=nx.len+c.len+2.2;
        let lim=gap;for(const st of l.s){const d=st[0]-c.len-c.s;if(d>-1&&d<46){const ph=(t+st[1]*7.3)%30,green=st[2]?ph>=16&&ph<27:ph<12;if(!green&&d<lim&&(d>c.v*.5||c.v<2))lim=Math.max(0,d);}}
        const want=Math.min(l.v*c.k,Math.sqrt(Math.max(0,lim)*5.6)),a=want>c.v?2.6:7.5;c.v+=clamp(want-c.v,-a*dt,a*dt);c.s+=Math.max(0,c.v)*dt;}
      for(let i=n-1;i>=0;i--)if(l.cars[i].s>=l.L){const c=l.cars.pop();c.s-=l.L;c.seg=0;l.cars.unshift(c);i=n;if(l.cars[n-1].s<l.L)break;}
      for(const c of l.cars){const C_=l.c;while(c.seg<C_.length-2&&C_[c.seg+1]<c.s)c.seg++;while(c.seg>0&&C_[c.seg]>c.s)c.seg--;const i=c.seg,f=(c.s-C_[i])/Math.max(.01,C_[i+1]-C_[i]),p=l.p;
        const x=lerp(p[i*2],p[i*2+2],f),z=lerp(p[i*2+1],p[i*2+3],f),want=-Math.atan2(p[i*2+3]-p[i*2+1],p[i*2+2]-p[i*2]);let da=want-(c.a??want);while(da>PI)da-=2*PI;while(da<-PI)da+=2*PI;c.a=(c.a??want)+da*Math.min(1,dt*5);
        const it=c.it,e=Math.min(1,c.s/9,(l.L-c.s)/9);it.x=x;it.z=z;it.y=l.h?lerp(l.h[i],l.h[i+1],f):.08;it.a=c.a;it.s=Math.max(.01,e);it.vis=e>.05;this.D.place(it);}}
  }
  /* ---------- طيران ومروحيات وسفن: من جيش اللاعب ---------- */
  fly(){this.air=[];const D=this.D;this.airliner={it:D.add('airliner',0,-200,0,0,1,{dyn:true})};
    this.rot=[];}
  sea(J){void J;this.ships=[];}
  setArmy(c){
    const own=(c.army||[]).filter(a=>a.count>0),sig=own.map(a=>a.unit+a.count).join()+this.level;if(sig===this.armySig)return;this.armySig=sig;const D=this.D,B=this.B;
    for(const it of this.army||[])(it.dyn?D:B).remove(it);this.army=[];const J=this.J,show=n=>Math.min(18,Math.ceil(Math.log2(n+1)*1.6));
    const lists={ground:[],air:[],missile:[],naval:[]};for(const a of own){const m=UNIT_MODEL[a.unit]||{ground:'apc',air:'jet_b',missile:'missile_tel',naval:'patrol'}[a.branch];if(lists[a.branch])lists[a.branch].push([m,show(a.count),a]);}
    const rows=(list,slots)=>{let i=0;const q=list.map(l=>[...l]);while(i<slots.length&&q.some(l=>l[1]>0))for(const l of q)if(l[1]>0&&i<slots.length){const n=Math.min(l[1],9);for(let k=0;k<n&&i<slots.length;k++,i++){const s=slots[i];this.army.push(B.add(l[0],s[0],.13,s[1],s[2],1.22));}l[1]-=n;while(i%9&&i<slots.length)i++;}};
    const P=J.parked.map(p=>[p[1],p[2],p[3]]);rows(lists.ground,P.slice(0,36));rows(lists.missile,P.slice(36));
    const as=[];for(const ap of J.apron.slice(0,2))for(let r=0;r<3;r++)for(let k=0;k<4;k++)as.push([ap[0]-ap[2]/2+14+k*25,ap[1]-ap[3]/2+17+r*29,-PI/2-.35]);
    let i=0;const air=lists.air.map(l=>[...l]);while(i<as.length&&air.some(l=>l[1]>0))for(const l of air)if(l[1]>0&&i<as.length){const big=l[0]==='cargo';if(big&&(l.big=(l.big||0)+1)>1){l[1]=0;continue;}const s=as[i++];this.army.push(B.add(l[0],s[0],.12,s[1],s[2],big?.8:1));if(l[0]==='heli')this.army.push(B.add('rotor',s[0],.12+(this.M.heli[2]-.5),s[1],s[2]+.4));l[1]--;}
    /* طلعات فوق المدينة بأنواع يملكها اللاعب */
    const fl=lists.air.filter(l=>l[0].startsWith('jet')||l[0]==='cargo').sort((a,b)=>b[2].power-a[2].power).slice(0,3);this.air=fl.map((l,k)=>{const it=D.add(l[0],0,300,0,0,1.15,{dyn:true});this.army.push(it);return{it,r:430+k*130,h:150+k*34,sp:.115-.018*k,ph:k*2.1,cx:k%2?120:-60,cz:40-k*50};});
    if(lists.air.some(l=>l[0]==='heli')){const it=D.add('heli',0,90,0,0,1,{dyn:true}),ro=D.add('rotor',0,90,0,0,1,{dyn:true});this.army.push(it,ro);this.heli={it,ro};}else this.heli=null;
    /* سفن اللاعب: ترسو على أرصفة القاعدة أولًا ثم تنتشر في الخليج */
    this.ships=[];const nb=J.game.naval_base,t=tierOf(this.lv('naval_base')||1),W=[100,110,120][t-1],Dp=[110,120,130][t-1],np=[2,2,3][t-1],berth=[];
    for(let i=0;i<np;i++)for(const sd of[-1,1])berth.push([nb[0]+W*.14,nb[1]+(i-(np-1)/2)*Dp*(np===3?.42:.5),sd]);let k=0,bi=0;const big=lists.naval.filter(l=>l[0]!=='patrol'),sm=lists.naval.filter(l=>l[0]==='patrol');
    for(const l of[...big,...sm]){const n=Math.min(l[0]==='patrol'?4:3,Math.ceil(l[1]/3)),m=this.M[l[0]];for(let q=0;q<n;q++){const dk=l[0]==='sub'?-3.4:-.4;
      if(q===0&&this.lv('naval_base')&&bi<berth.length){const b=berth[bi];bi+=2;if(bi>=berth.length&&bi%2===0)bi=1;const it=D.add(l[0],b[0]+m[3]/2+3,J.sea+dk,b[1]+b[2]*(4.8+m[4]/2),0,1,{dyn:true});this.army.push(it);this.ships.push({it,dk,x:it.x,z:it.z,ph:k*1.7});}
      else{const x=900+(k%3)*90+(k>>2)*36,z=-260+k*84,it=D.add(l[0],x,J.sea+dk,z,PI/2,1,{dyn:true});this.army.push(it);this.ships.push({it,dk,x,z,mv:1,ph:k*1.7,r:50+20*(k%3)});k++;}}}
    this.D.dirty=this.B.dirty=true;}
  moveAir(dt){const t=this.time,D=this.D;
    for(const j of this.air){const a=t*j.sp+j.ph;const it=j.it;it.x=j.cx+Math.cos(a)*j.r;it.z=j.cz+Math.sin(a)*j.r*.72;it.y=j.h+Math.sin(t*.4+j.ph)*8;it.a=-Math.atan2(Math.cos(a)*.72,-Math.sin(a));D.place(it);this.bank(it,-.42);it.vis=!this.raid;}
    if(this.heli){const a=t*.13,h=this.heli;for(const it of[h.it,h.ro]){it.x=210+Math.cos(a)*170;it.z=20+Math.sin(a)*120;it.y=78+Math.sin(t*.7)*3;}h.it.a=-Math.atan2(Math.cos(a)*120,-Math.sin(a)*170);h.ro.y+=this.M.heli[2]-.5;h.ro.a=t*24;D.place(h.it);D.place(h.ro);}
    /* إقلاع مدني دوري على المدرج الغربي */
    const lv=this.lv('civil_airport'),p=this.airliner,T=46,k=t%T,it=p.it;it.vis=lv>0&&k<34;if(it.vis){const roll=Math.min(k,11),x=-505+roll*roll*1.55+Math.max(0,k-11)*34*2.4;const up=Math.max(0,k-10.2);it.x=x;it.z=-338;it.y=.2+up*up*.62*Math.min(1,up/4)+0;it.a=0;D.place(it);this.pitch(it,Math.min(.2,up*.05));}
    for(const s of this.ships){const it=s.it;if(s.mv){const a=t*.018+s.ph;it.x=s.x+40+Math.cos(a)*s.r;it.z=s.z+Math.sin(a)*s.r*3.2;it.a=-Math.atan2(Math.cos(a)*3.2,-Math.sin(a));}it.y=this.J.sea+s.dk+Math.sin(t*.6+s.ph)*.12;D.place(it);}
  }
  bank(it,r){const e=it.mat,c=Math.cos(r),s=Math.sin(r);for(let i=0;i<3;i++){const y=e[4+i],z=e[8+i];e[4+i]=y*c+z*s;e[8+i]=z*c-y*s;}}
  pitch(it,r){const e=it.mat,c=Math.cos(r),s=Math.sin(r);for(let i=0;i<3;i++){const x=e[i],y=e[4+i];e[i]=x*c+y*s;e[4+i]=y*c-x*s;}}

  /* ---------- بيانات اللاعب → المشهد ---------- */
  lv(t){const b=this.city&&this.city.buildings.find(b=>b.type===t);return b?b.level||0:0;}
  setCity(c,labels){this.args=[c,labels];this.city=c;if(this.ready)this.apply(c,labels);}
  spec(key,s){this.want(this.M[s.model][0]);const cur=this.items.get(key),sig=s.model+'|'+[s.x,s.z,s.s,s.damage.toFixed(2),(s.build||0).toFixed(2),s.scaf?1:0,s.col.map(v=>v.toFixed(2))].join();
    s.keep=1;if(cur&&cur.sig===sig){cur.keep=1;cur.meta=s;return;}
    if(cur)this.unspec(cur);const its=[this.B.add(s.model,s.x,s.y||.12,s.z,s.a||0,s.s,{damage:s.damage,build:s.build||0,color:s.col,h:this.M[s.model][2]*s.s})];
    if(s.scaf){const m=this.M[s.model],w=m[3]*s.s,d=m[4]*s.s,k=clamp((m[2]*s.s+15)/46,.72,1.7);its.push(this.B.add('scaffold',s.x+w*.40,.12,s.z+d*.18,PI*.94,k));
      if(w>70)its.push(this.B.add('scaffold',s.x-w*.36,.12,s.z-d*.30,.25,k*.86));}
    this.items.set(key,{sig,its,keep:1,meta:s});}
  unspec(cur){for(const it of cur.its)this.B.remove(it);}
  apply(c,L){
    const J=this.J,M=this.M,th=THEMES[c.theme]||THEMES.dubai,now=Date.now(),en=(L&&L.lang)==='en';L=L||{};
    const flag=new THREE.Color(c.color||'#2471a3'),ac=new THREE.Color(th.accent),col=[lerp(ac.r,flag.r,.55),lerp(ac.g,flag.g,.55),lerp(ac.b,flag.b,.55)];
    const ps={arabic:[.70,.50,.20],modern:[.30,.42,.55],future:[.25,.45,.85],coastal:[.16,.55,.60]}[(c.palace||{}).style]||col;
    this.U.uGround.value.setRGB(...th.ground);this.sun.color.set(th.sun);
    for(const i of this.items.values())i.keep=0;this.hits=[];const lab=new Set(),fx=[],work=[];
    const Q=(c.construction||[]),strip=s=>String(s||'').replace(/\s*⭐\s*\d+\s*$/,'').trim();
    const put=(key,type,b,x,z,o)=>{ /* b:{level,hp,maxHp} */
      const lv=b.level||0,q=o.q,t=tierOf(Math.max(lv,1)),base=type.startsWith('radar_')?'radar':type==='iron_mine'&&o.near?'steelworks':type,mn=M[base+t]?base+t:M[base]?base:'warehouse',m=M[lv||q?mn:'emptyplot'],model=lv||q?mn:'emptyplot';
      const s=o.fit?Math.min(1,o.fit[0]/m[3],o.fit[1]/m[4]):1,hp=lv&&b.maxHp?clamp(b.hp/b.maxHp,0,1):1,dmg=hp<.85?clamp((.9-hp)*1.15,.12,.95):0;
      const pr=q?clamp((now-q.startedAt)/Math.max(1,q.finishAt-q.startedAt),0,1):1,build=q&&!lv?clamp(Math.round(pr*20)/20,.15,.95):0;
      const ey=o.edge?0:.12;this.spec(key,{model,x,z,a:0,s:lv||q?s:Math.min(1,s),y:ey,damage:dmg,build,scaf:!!q,col:type==='palace'?ps:col});
      const w=m[3]*s,d=m[4]*s,h=m[2]*s;this.hits.push({type,key,x,z,w,d,h:Math.max(10,h*.72),top:h,lv,name:o.name,slot:o.slot||1});
      const st=q?`🏗️ ${dur(q.finishAt-now)}`:dmg?`⚠️ ${Math.round(hp*100)}%`:'';
      this.labels.set(key,{text:o.name,lv:o.nolv?0:lv,sub:st,tone:q?'work':dmg?'bad':type==='palace'?'gold':lv?'':'lock',x,y:Math.min(h*.86+9,92)*1,z,pri:(type==='palace'?90:q?60:dmg?55:lv?30:12)+(o.pri||0),near:o.near||1e9,type});lab.add(key);if(q)work.push([key,q]);
      if(dmg&&this.level!=='x'){const n=1+Math.round(dmg*2);for(let i=0;i<n;i++){const px=x+(hash(i+x)-.5)*w*.5,pz=z+(hash(i*3+z)-.5)*d*.45,y=h*.32;fx.push({x:px,y,z:pz,size:9+13*dmg,rise:7,life:8,n:12,kind:0,spread:4});if(hp<.45)fx.push({x:px,y:y-1,z:pz,size:7+9*dmg,rise:1.6,life:.9,n:5,kind:2,spread:5});}}
    };
    for(const type in J.game){const g=J.game[type],fuel=type==='fuel_station',b=fuel?{level:this.lv('oil')?1:0,hp:1,maxHp:1}:c.buildings.find(b=>b.type===type)||{level:0};const q=Q.find(q=>q.type===type&&(q.slot||1)===1&&!(q.plotId&&b.level));
      const nm=strip(L[LABEL_KEY[type]])||(en?b.en:b.ar)||type;put(type,type,b,g[0],g[1],{q,name:nm.replace(/^📡 /,''),nolv:fuel,fit:type==='palace'?[152,122]:type.includes('airport')?[190,74]:type==='naval_base'?[176,132]:type==='iron_mine'?[136,116]:[132,104]});}
    /* الأراضي الـ36: فارغة أو نسخ حقيقية بمستوياتها، أو قيد البناء */
    const LP=(c.landPlots||[]);LP.forEach((p,i)=>{const pos=J.land[i];if(!pos)return;const o=p.occupied,key='plot'+p.id;
      if(p.empty||!o){this.spec(key,{model:'emptyplot',x:pos[0],z:pos[1],s:1,damage:0,build:0,col});this.hits.push({type:'land:'+p.id,key,x:pos[0],z:pos[1],w:78,d:66,h:5,top:6,lv:0,name:strip(L.land)});
        this.labels.set(key,{text:strip(L.land)||'🌱',lv:0,sub:'',tone:'land',x:pos[0],y:11,z:pos[1],pri:5-(i*.01),near:560,type:'land:'+p.id});lab.add(key);return;}
      const B0=c.buildings.find(b=>b.type===o.type)||{},cp=(B0.copies||[]).find(x=>x.slot===o.slot)||{level:o.level||0,hp:o.hp||1,maxHp:o.maxHp||1},q=Q.find(q=>q.plotId===p.id||(q.type===o.type&&q.slot===o.slot));
      put(key,o.type,{level:cp.level||0,hp:cp.hp,maxHp:cp.maxHp},pos[0],pos[1],{q:q||((cp.level||0)?null:{startedAt:now-1,finishAt:now+1}),slot:o.slot||1,fit:[88,72],name:(en?o.en:o.ar)||o.type,near:760,pri:-6});});
    /* مدن الدولة حول العاصمة */
    (L.sats||[]).forEach((s,i)=>{const p=J.sats[i];if(!p)return;const key='sat'+i,g=this.gy(p);
      if(s.built)[['ap_cream',-26,-14],['ap_white',26,-14],['villas_a',0,24]].forEach((e,k)=>this.spec(key+k,{model:M[e[0]]?e[0]:'villas_a',x:p[0]+e[1],z:p[1]+e[2]*1.5,y:g,s:.82,damage:0,build:0,col}));
      else this.spec(key,{model:'emptyplot',x:p[0],z:p[1],y:g,s:1.1,damage:0,build:0,col});
      this.hits.push({type:s.type,key,x:p[0],z:p[1],w:104,d:88,h:s.built?30:6,top:28,lv:0,name:strip(s.label)});const lvm=/⭐\s*(\d+)/.exec(s.label||'');
      this.labels.set(key,{text:strip(s.label),lv:lvm?+lvm[1]:0,sub:'',tone:s.built?'':'lock',x:p[0],y:g+(s.built?40:16),z:p[1],pri:s.built?22:9,type:s.type});lab.add(key);});
    /* الأحياء تنمو مع مستوى القصر */
    const pl=(c.palace&&c.palace.level)||this.lv('palace')||1,grow=.50+.50*clamp(pl/24,0,1);
    J.fill.forEach((f,i)=>{const core=Math.hypot(f[1],f[2])<330?.18:0;const tower=f[0].startsWith('of_');if(f[0]==='stadium'?pl>=6:tower?hash(i*5.31+2)<.12+.95*pl/20:hash(i*5.31+2)<grow+core){const r=hash(i*2.7);this.spec('f'+i,{model:f[0],x:f[1],z:f[2],a:f[3],y:f[4]+.1,s:1,damage:0,build:0,col:[lerp(.55,.25,r),lerp(.42,.38,r),lerp(.30,.50,r)]});}});
    for(const [k,i] of this.items)if(!i.keep){this.unspec(i);this.items.delete(k);}
    for(const k of[...this.labels.map.keys()])if(!lab.has(k))this.labels.drop(k);
    if(c.underPeace){this.labels.set('peace',{text:en?'🕊️ Under peace':'🕊️ تحت السلام',lv:0,sub:'',tone:'',x:0,y:112,z:-62,pri:80,type:'palace'});}
    this.work=work;this.fxFor(c,fx);this.setArmy(c);
    if(this.sel){const h=this.hits.find(h=>h.key===this.sel.key);h?this.select(h,false):this.unselect();}
    this.wake();
  }
  gy(p){const f=this.J.satY;return f?f[this.J.sats.indexOf(p)]:0;}
  fxFor(c,fx){const J=this.J,g=t=>J.game[t],L=t=>this.lv(t);
    const S=(t,ox,y,oz,size,kind,o)=>{if(L(t))fx.push(Object.assign({x:g(t)[0]+ox,y,z:g(t)[1]+oz,size,kind,rise:5,life:9,n:9,spread:2},o||{}));};
    const pt=this.J.stacks||{};for(const t in pt)for(const s of pt[t]){if(L(t)&&(!s[5]||s[5]===tierOf(L(t))))S(t,s[0],s[1],s[2],s[3],s[4],s[4]===2?{rise:.9,life:.7,n:4,spread:.6}:{});}
    this.fx.set('city',fx);}
  /* ---------- تحديد ولمس ---------- */
  tap(x,y){
    const r=this.r.domElement.getBoundingClientRect(),px=x-r.left,py=y-r.top;let h=null;const l=this.labels.hit(px,py);if(l)h=this.hits.find(h=>this.labels.map.get(h.key)===l)||null;
    if(!h){const ray=this.rig.ray;this.rig.ndc.set(px/r.width*2-1,-(py/r.height)*2+1);ray.setFromCamera(this.rig.ndc,this.cam);const b=new THREE.Box3(),p=new V3();let best=1e9;
      for(const q of this.hits){b.min.set(q.x-q.w/2,-1,q.z-q.d/2);b.max.set(q.x+q.w/2,q.h,q.z+q.d/2);const i=ray.ray.intersectBox(b,p);if(i){const d=p.distanceTo(ray.ray.origin);if(d<best){best=d;h=q;}}}}
    if(!h){this.unselect();this.o.onPick&&this.o.onPick(null);return;}
    this.select(h,true);this.o.onPick&&this.o.onPick(h.type,h);
  }
  select(h,fly){this.sel=h;this.U.uSel.value.set(h.x,h.z,h.w/2+1,h.d/2+1);this.ring.visible=true;this.ring.position.set(h.x,(h.key.startsWith('sat')?this.gy(this.J.sats[+h.key.slice(3)]):0)+.32,h.z);this.ring.material.uniforms.s.value.set(h.w/2+7,h.d/2+7);this.wake();
    if(fly){const need=Math.max(h.w*1.05/Math.max(.55,this.cam.aspect),h.d,h.top)*2.0,d=clamp(need,170,430);this.back=this.back||{x:this.rig.gx,z:this.rig.gz,d:this.rig.gd};this.rig.flyTo(h.x,h.z+(this.o.inset||0)*d+h.d*.10-h.top*.12,Math.min(d,Math.max(this.rig.gd,d*.8)),950);}}
  unselect(){this.sel=null;if(this.U)this.U.uSel.value.set(0,0,0,0);if(this.ring)this.ring.visible=false;this.back=null;this.wake();}
  focus(type){const h=this.hits.find(h=>h.type===type);if(h)this.select(h,true);return !!h;}

  /* ---------- مشهد الغارة عند الإنذار ---------- */
  raidTick(on,dt){
    if(on&&!this.raid)this.raidStart();if(!this.raid)return;const R=this.raid,D=this.D;R.t+=dt;const t=R.t;if(!on&&t>14||t>86){this.raidEnd();return;}
    const vis=(it,v)=>{it.vis=v;},aim=(it,x,y,z,tx,ty,tz)=>{it.x=x;it.y=y;it.z=z;const dx=tx-x,dy=ty-y,dz=tz-z;it.a=-Math.atan2(dz,dx);D.place(it);this.pitch(it,Math.atan2(dy,Math.hypot(dx,dz)));};
    const hit=(k,x,y,z,s)=>{if(!R.hit[k]){R.hit[k]=1;R.boom.push({x,y,z,s,t:0});}};
    /* ١) صلية صواريخ من الشرق */
    R.bal.forEach((m,i)=>{const lt=t-.3-i*.32,k=lt/2.6,g=R.tg[i%R.tg.length];vis(m,k>=0&&k<1);if(m.vis){const P=q=>[lerp(1150,g[0],q),lerp(420,8,q*q)+Math.sin(q*PI)*90,lerp(-260,g[1],q)],a=P(k),b=P(Math.min(1.02,k+.02));aim(m,...a,...b);}if(k>=1)hit('b'+i,g[0],8,g[1],34);});
    /* ٢) طائرات تضرب وتحوم */
    R.jets.forEach((m,i)=>{const lt=t-1.6-i*.7;vis(m,lt>0&&lt<17);if(!m.vis)return;const P=u=>{if(u<3)return[lerp(1300,330,smooth(0,3,u)),150+i*26,lerp(i?-300:240,-20,smooth(0,3,u))];if(u<12){const a=(u-3)/9*PI*3+(i?.0:0);return[Math.cos(a)*330,150+i*26,-20+Math.sin(a)*240];}const e=smooth(12,17,u);return[lerp(-330,-1500,e),lerp(150+i*26,320,e),lerp(-20,i?300:-300,e)];},a=P(lt),b=P(lt+.05);aim(m,...a,...b);if(lt>3&&lt<12)this.bank(m,-.5);});
    R.agm.forEach((m,i)=>{const j=R.jets[i%2],lt=t-5.2-i*1.15,k=lt/.8,g=R.tg[(i+2)%R.tg.length];if(lt>0&&!m.src)m.src=[j.x,j.y,j.z];vis(m,k>=0&&k<1&&!!m.src);if(m.vis)aim(m,lerp(m.src[0],g[0],k),lerp(m.src[1],6,k*k),lerp(m.src[2],g[1],k),g[0],6,g[1]);if(k>=1&&m.src)hit('a'+i,g[0],8,g[1],26);});
    /* ٣) مضادات المدينة: من البطاريات والرادارات المبنية فعلًا */
    R.sam.forEach((m,i)=>{const s=R.site[i%R.site.length];if(!s){vis(m,false);return;}const lt=t-4.6-i*.9,k=lt/1.7,j=i===3?R.fall:R.jets[i%2];if(lt>0&&k<1)m.to=[j.x,j.y,j.z];vis(m,k>=0&&k<1&&!!m.to);if(m.vis)aim(m,lerp(s[0],m.to[0],k),lerp(14,m.to[1],Math.pow(k,1.4)),lerp(s[1],m.to[2],k),...m.to);if(k>=1&&m.to)hit('s'+i,...m.to,16);});
    { const f=R.fall,u=(t-9)/5,has=R.site.length>0;vis(f,has&&u>0&&u<1);if(f.vis){f.x=lerp(260,-120,u);f.y=lerp(180,2,u*u);f.z=lerp(-120,120,u);f.a=PI+u*4;D.place(f);this.bank(f,u*9);R.smoke=[f.x,f.y,f.z];}if(has&&u>=1)hit('f',-120,4,120,30);}
    /* ٤) مدرعات تتقدم من الجنوب الشرقي ثم تنسحب */
    R.tanks.forEach((m,i)=>{const lt=t-2-i*.5;vis(m,lt>0&&lt<30);if(!m.vis)return;const k=lt<12?smooth(0,12,lt):lt<20?1:1-smooth(20,30,lt),x=lerp(700,300,k)+i*17;m.x=x;m.z=832+(i%2?3.2:-3.2);m.y=.1;m.a=lt<20?PI:0;D.place(m);if(lt>12&&lt<20){const n=Math.floor((lt-12)/1.6);hit('t'+i+'_'+n,x-40-14*n-9*i,5,800-12*n,14);}});
    /* آثار الانفجارات */
    let dirty=false;const fx=[];for(const b of R.boom){b.t+=dt;if(!b.on){b.on=1;dirty=true;}if(b.t>3&&!b.old){b.old=1;dirty=true;}}
    if(dirty){for(const b of R.boom){if(b.y>60){if(!b.old)fx.push({x:b.x,y:b.y,z:b.z,size:b.s,rise:2,life:1.6,n:6,kind:0,spread:8});continue;}
      fx.push({x:b.x,y:b.y,z:b.z,size:b.s*(b.old?.55:.95),rise:9,life:7,n:b.old?8:13,kind:0,spread:b.s*.4});fx.push({x:b.x,y:b.y-3,z:b.z,size:b.s*(b.old?.42:.9),rise:1.5,life:.8,n:b.old?3:6,kind:2,spread:b.s*.35});}this.fx.set('raid',fx);}
    let near=null;for(const b of R.boom)if(b.t<.5&&(!near||b.t<near.t))near=b;const L=R.light;if(near){L.position.set(near.x,near.y+18,near.z);L.intensity=(1-near.t*2)*90000;}else L.intensity=0;
  }
  raidStart(){const D=this.D,a=(n,s)=>{const it=D.add(n,0,-300,0,0,s||1,{dyn:true,color:[.35,.08,.06]});it.vis=false;return it;};const c=this.city,J=this.J;
    const dmg=c.buildings.filter(b=>b.level&&J.game[b.type]&&b.type!=='palace').sort((x,y)=>(x.hp/x.maxHp)-(y.hp/y.maxHp)).slice(0,5).map(b=>J.game[b.type]);const tg=dmg.length?dmg:[[150,40],[-150,40],[200,200]];
    const site=['air_defense','radar_north','radar_east','radar_south','radar_west'].filter(t=>this.lv(t)).map(t=>J.game[t]);
    const L=new THREE.PointLight(0xffa24a,0,420,2);
    this.raid={t:0,hit:{},boom:[],tg,site,bal:[0,1,2,3].map(()=>a('rocket',2.6)),jets:[a('jet_e',1.3),a('jet_b',1.3)],agm:[0,1,2,3].map(()=>a('rocket',1.2)),sam:[0,1,2,3,4].map(()=>a('rocket',1.5)),fall:a('jet_e',1.2),tanks:['tank_a','apc','tank_b','ifv'].map(n=>a(n,1.05)),light:L};this.scene.add(L);
    /* إظهار الغارة: تراجع الكاميرا لتشمل الأهداف، ما لم يكن اللاعب يحرّك الخريطة أو يعاين مبنى */
    const r=this.rig;if(!this.sel&&performance.now()-(r.lastInput||-1e9)>6000){this.raid.cam=[r.gx,r.gz,r.gd];const n=tg.length,mx=tg.reduce((a,g)=>a+g[0],0)/n,mz=tg.reduce((a,g)=>a+g[1],0)/n;r.flyTo(mx*.8,mz*.8+20,clamp(640/Math.max(.6,this.cam.aspect),560,860),1600);}}
  raidEnd(){const R=this.raid;if(!R)return;if(R.cam&&performance.now()-(this.rig.lastInput||-1e9)>6000&&!this.sel)this.rig.flyTo(...R.cam,1400);for(const k of['bal','jets','agm','sam','tanks'])R[k].forEach(i=>this.D.remove(i));this.D.remove(R.fall);this.scene.remove(R.light);this.fx.set('raid',[]);this.raid=null;}

  /* ---------- الحلقة ---------- */
  wake(){this.dirty=true;if(this.B)this.B.dirty=true;}
  tick(dt,t,alarm){
    if(this.dead)return;const nw=performance.now(),rdt=this.lastT?clamp((nw-this.lastT)/1000,0,.3):dt;this.lastT=nw;const cdt=this.o.fixedStep?dt:Math.max(dt,rdt);this.time+=cdt;const W=this.el.clientWidth||390,H=this.el.clientHeight||400,rig=this.rig,cam=this.cam;
    /* حقل الرؤية يتكيف مع الشاشة الطولية */
    const asp=W/H,fov=asp<1?lerp(44,38,clamp((asp-.5)/.5,0,1)):lerp(38,31,clamp((asp-1)/1.2,0,1));if(Math.abs(cam.fov-fov)>.05||Math.abs(cam.aspect-asp)>.001){cam.fov=fov;cam.aspect=asp;cam.far=9000;cam.updateProjectionMatrix();this.wake();}
    /* الكاميرا بالزمن الحقيقي: على الأجهزة البطيئة لا يتحول الانتقال إلى حركة بطيئة */
        const near0=cam.near;for(let r=cdt;r>1e-4;r-=.04)rig.apply(Math.min(r,.04));if(Math.abs(cam.near-near0)>near0*.02)cam.updateProjectionMatrix();if(!this.ready)return;
    this.U.uTime.value=this.time;this.drive(Math.min(dt,.05));this.moveAir(dt);this.raidTick(!!alarm,cdt);this.alarm=alarm;
    const p=cam.position,l=this.lastCam,mv=Math.abs(p.x-l[0])+Math.abs(p.y-l[1])+Math.abs(p.z-l[2]),pr=this.r.getPixelRatio(),vh=H*Math.min(pr,1.5);
    if(mv>rig.dist*.004||this.B.dirty){this.B.update(cam,vh,this.tier);this.lastCam=[p.x,p.y,p.z];const q=this.shAt||[1e9,0,1];if(this.level==='high'||Math.hypot(rig.tx-q[0],rig.tz-q[1])>q[2]*.05||Math.abs(rig.dist/q[2]-1)>.07)this.shadowNow=true;}
    this.D.update(cam,vh,this.tier);
    if(--this.shadowTick<=0||this.shadowNow){this.shadowTick=this.tier.shadowEvery*(this.level==='high'?1:2);this.shadowNow=false;this.shAt=[rig.tx,rig.tz,rig.dist];this.fitShadow();this.r.shadowMap.needsUpdate=true;}
    if(this.sel){const u=this.ring.material.uniforms.k;u.value+=(1-u.value)*Math.min(1,dt*6);}else this.ring&&(this.ring.material.uniforms.k.value=0);
    this.fx.update(this.level==='low'?.5:1);this.dome.position.copy(p);
    if(this.work&&this.work.length&&(this.wt=(this.wt||0)+dt)>1){this.wt=0;const now=Date.now();for(const [k,q] of this.work){const l=this.labels.map.get(k);if(l)this.labels.set(k,{...l,sub:'🏗️ '+dur(q.finishAt-now)});}
      if(!this.asked&&this.work.some(w=>w[1].finishAt<now-1500)){this.asked=1;setTimeout(()=>{this.asked=0;},9000);this.o.onDone&&this.o.onDone();}}
    this.labels.update(cam,W,H,cdt,rig.dist,this.sel&&this.labels.map.get(this.sel.key));
  }
  fitShadow(){const rig=this.rig,d=rig.dist,e=clamp(d*.88,130,this.level==='low'?420:640),L=this.sun,S=L.shadow.camera,cx=rig.tx,cz=rig.tz-d*.10;
    if(S.right!==e){S.left=S.bottom=-e;S.right=S.top=e;S.updateProjectionMatrix();L.shadow.normalBias=clamp(e*.0024,.25,1.4);}
    /* تثبيت على شبكة تكسل الظل لمنع الوميض */
    const q=2*e/this.tier.shadow,f=this._f||(this._f=(()=>{const z=SUN.clone(),x=new V3(0,1,0).cross(z).normalize(),y=z.clone().cross(x);return{x,y};})());const v=this._v||(this._v=new V3());v.set(cx,0,cz);const a=v.dot(f.x),b=v.dot(f.y);
    v.addScaledVector(f.x,Math.round(a/q)*q-a).addScaledVector(f.y,Math.round(b/q)*q-b);L.target.position.copy(v);L.position.copy(v).addScaledVector(SUN,1300);L.target.updateMatrixWorld();L.updateMatrixWorld();}
  render(){const r=this.r;r.info.reset();
    if(this.tier.post&&this.ready){this.post=this.post||new Post(r,this.tier);this.post.render(this.scene,this.cam,this.alarm,this.time);}else{r.setRenderTarget(null);r.render(this.scene,this.cam);}
    if(this.ready){r.autoClear=false;const sh=r.shadowMap.needsUpdate;r.render(this.overlay,this.ocam);r.shadowMap.needsUpdate=sh;r.autoClear=true;}
    this.stats={calls:r.info.render.calls,tris:r.info.render.triangles,inst:(this.B?this.B.stats.inst:0)+(this.D?this.D.stats.inst:0),geo:r.info.memory.geometries,tex:r.info.memory.textures};}
  /* تغيير الجودة دون إعادة تحميل الأصول قدر الإمكان */
  setLevel(level){if(level===this.level)return false;this.level=level;const old=this.tier;this.tier=Object.assign({},TIERS[level]);if(!this.ready)return true;
    if(old.normals!==this.tier.normals||old.trees!==this.tier.trees||old.cars!==this.tier.cars)return 'rebuild';
    if(this.post&&!this.tier.post){this.post.dispose();this.post=null;}
    if(old.shadow!==this.tier.shadow){this.sun.shadow.mapSize.set(this.tier.shadow,this.tier.shadow);if(this.sun.shadow.map){this.sun.shadow.map.dispose();this.sun.shadow.map=null;}}
    this.wake();return true;}
  dispose(){this.dead=true;this.raid=null;this.rig.dispose();if(this.A)this.A.dispose();for(const b of[this.B,this.D])b&&b.dispose();for(const m of this.stat||[])m.geometry.dispose();for(const t of this.tex||[])t.dispose();for(const k in this.mats||{})this.mats[k]&&this.mats[k].dispose();
    if(this.geo)for(const k in this.geo)for(const g of this.geo[k])g&&g.dispose();if(this.fx)this.fx.dispose();this.labels.dispose();if(this.post)this.post.dispose();if(this.env)this.env.dispose();if(this.sun)this.sun.shadow.dispose&&this.sun.shadow.dispose();
    for(const m of[this.dome,this.water,this.wire,this.ring])if(m){m.geometry.dispose();m.material.dispose();}if(this.bar)this.bar.remove();this.scene.clear();}
}
function dur(ms){let s=Math.max(0,Math.ceil(ms/1000));const d=Math.floor(s/86400);s%=86400;const h=Math.floor(s/3600),m=Math.floor(s%3600/60),p=n=>String(n).padStart(2,'0');return d?`${d}d ${p(h)}:${p(m)}`:h?`${h}:${p(m)}:${p(s%60)}`:`${p(m)}:${p(s%60)}`;}
window.CityWorld={World,VER:C.VER,EN,dur,
  supported(){if(this._s!==undefined)return this._s;try{const c=document.createElement('canvas').getContext('webgl2');this._s=!!c&&typeof WebAssembly!=='undefined'&&typeof Worker!=='undefined'&&!!window.CityAddons&&!!window.createImageBitmap;c&&c.getExtension('WEBGL_lose_context')?.loseContext();}catch(e){this._s=false;}return this._s;}};
})();
