/* البقاء للأقوى — عالم المدينة العسكرية المفتوحة (الإصدار 4).
   محرّك المشهد: مصفوفات خامات PBR مضغوطة، نماذج GLB بثلاثة مستويات تفصيل،
   رسم بالنسخ (Instancing) مع قصّ وقطاعات، ظلال تتبع الكاميرا، وكاميرا مائلة ناعمة.
   التخطيط العمراني نفسه في city/layout.json (يولّده tools/city/plan.py ببذرة ثابتة). */
(function(){
'use strict';
if(typeof THREE==='undefined')return;
const VER='4.0.0',BASE='/city/',Q=`?v=${VER}`;
const reduced=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const clamp=(x,a,b)=>x<a?a:x>b?b:x,lerp=(a,b,t)=>a+(b-a)*t;
const smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t);};
const hash=n=>{const x=Math.sin(n*127.1+311.7)*43758.5453;return x-Math.floor(x);};

/* ---------------- ملفات الجودة ---------------- */
const TIERS={
  high:  {tex:1024,shadow:3072,shadowEvery:1,lod:1.0,trees:1,cars:1,post:true,normals:true,pr:2,msaa:4,ao:true,minPx:5},
  medium:{tex:512, shadow:2048,shadowEvery:2,lod:.72,trees:.8,cars:.65,post:false,normals:true,pr:1.5,msaa:0,ao:false,minPx:7},
  low:   {tex:256, shadow:1024,shadowEvery:5,lod:.42,trees:.5,cars:.35,post:false,normals:false,pr:1,msaa:0,ao:false,minPx:10},
};
/* ثيمات المدينة: لون الإبراز وصبغة الأرض وحرارة الضوء */
const THEMES={
  dubai:{accent:0x2f7fb8,ground:[1,1,1],sun:0xfff0d8},oasis:{accent:0x3f8f5c,ground:[1.02,.98,.88],sun:0xffecc8},
  coastal:{accent:0x2a9aa8,ground:[.97,1,1.02],sun:0xfff4e2},mountain:{accent:0x6d7f93,ground:[.92,.95,.97],sun:0xf6f3ee},
  classic:{accent:0xb0803a,ground:[1.04,.97,.84],sun:0xffe9c4},future:{accent:0x3f66d6,ground:[.9,.95,1.05],sun:0xeef3ff},
};

/* ---------------- تحميل الأصول ---------------- */
class Assets{
  constructor(renderer){
    this.r=renderer;this.gl=renderer.getContext();this.pending=new Map();this.id=0;this.total=0;this.done=0;this.bytes=0;
    this.packs=new Map();this.dead=false;this.onProgress=null;
    const gl=this.gl,has=n=>!!gl.getExtension(n);
    this.fmt=has('WEBGL_compressed_texture_etc')?'etc2':has('EXT_texture_compression_bptc')?'bc7'
      :has('WEBGL_compressed_texture_astc')?'astc'
      :(has('WEBGL_compressed_texture_s3tc')&&has('WEBGL_compressed_texture_s3tc_srgb'))?'s3tc':'rgba';
    const dec={supported:true,ready:Promise.resolve(),
      decodeGltfBufferAsync:(count,size,source,mode,filter)=>{const s=new Uint8Array(source);return this.job({op:'meshopt',count,size,source:s,mode,filter},[s.buffer]);}};
    this.gltf=new CityAddons.GLTFLoader();this.gltf.setMeshoptDecoder(dec);
  }
  /* العامل يعمل عند الحاجة فقط ويُغلق بعد التحميل لتحرير ذاكرته */
  spawn(){
    this.worker=new Worker('/city-worker.js'+Q);
    this.worker.onmessage=e=>{const p=this.pending.get(e.data.id);if(!p)return;this.pending.delete(e.data.id);
      e.data.error?p[1](new Error(e.data.error)):p[0](e.data.res);};
    this.worker.onerror=e=>{for(const p of this.pending.values())p[1](new Error('worker: '+(e.message||'load')));this.pending.clear();};
  }
  rest(){if(this.worker&&!this.pending.size){this.worker.terminate();this.worker=null;}}
  job(m,t){return new Promise((a,b)=>{if(this.dead)return b(new Error('disposed'));if(!this.worker)this.spawn();m.id=++this.id;this.pending.set(m.id,[a,b]);this.worker.postMessage(m,t||[]);});}
  async fetch(url,type='arrayBuffer'){
    this.total++;
    for(let k=0;;k++){
      try{const r=await fetch(url+Q);if(!r.ok)throw new Error(url+' '+r.status);const d=await r[type]();
        this.bytes+=d.byteLength||0;this.done++;this.onProgress&&this.onProgress(this.done/this.total);return d;}
      catch(e){if(k>=2||this.dead)throw e;await new Promise(z=>setTimeout(z,500*(k+1)));}
    }
  }
  glFormat(alpha){
    return this.fmt==='etc2'?(alpha?THREE.RGBA_ETC2_EAC_Format:THREE.RGB_ETC2_Format):this.fmt==='bc7'?THREE.RGBA_BPTC_Format
      :this.fmt==='astc'?THREE.RGBA_ASTC_4x4_Format:this.fmt==='s3tc'?(alpha?THREE.RGBA_S3TC_DXT5_Format:THREE.RGB_S3TC_DXT1_Format):THREE.RGBAFormat;
  }
  /* يجمع عدة ملفات KTX2 (٨ طبقات لكل ملف) في Texture Array واحدة */
  async array(kind,size,chunks,srgb,file){
    const want=size,src=Math.max(512,size),skip=src>want?Math.log2(src/want):0;
    const parts=await Promise.all(Array.from({length:chunks},async(_,i)=>{
      const buffer=await this.fetch(`${BASE}tex/${kind}${i}-${file||src}.ktx2`);
      return this.job({op:'ktx',buffer,fmt:this.fmt,skip},[buffer]);}));
    const layers=parts.reduce((n,p)=>n+p.layers,0),alpha=parts.some(p=>p.alpha);
    const mips=parts[0].mips.map((m,l)=>{const data=new Uint8Array(m.size*layers);let o=0;
      for(const p of parts){data.set(p.mips[l].data,o);o+=p.mips[l].data.length;}return {data,width:m.width,height:m.height};});
    let t;
    if(this.fmt==='rgba'){t=new THREE.DataArrayTexture(mips[0].data,mips[0].width,mips[0].height,layers);t.generateMipmaps=true;}
    else t=new THREE.CompressedArrayTexture(mips,mips[0].width,mips[0].height,layers,this.glFormat(alpha),THREE.UnsignedByteType);
    t.wrapS=t.wrapT=THREE.RepeatWrapping;t.minFilter=THREE.LinearMipmapLinearFilter;t.magFilter=THREE.LinearFilter;
    t.colorSpace=srgb?THREE.SRGBColorSpace:THREE.NoColorSpace;t.needsUpdate=true;
    t.userData={bytes:mips.reduce((n,m)=>n+m.data.length,0)};
    t.onUpdate=()=>{for(const m of mips)m.data=m.data.length?m.data:m.data;};
    return t;
  }
  async ktx2d(name,srgb,skip=0){
    const buffer=await this.fetch(`${BASE}tex/${name}.ktx2`),p=await this.job({op:'ktx',buffer,fmt:this.fmt,skip},[buffer]);
    let t;const mips=p.mips.map(m=>({data:m.data,width:m.width,height:m.height}));
    if(this.fmt==='rgba'){t=new THREE.DataTexture(mips[0].data,p.width,p.height);t.generateMipmaps=true;}
    else t=new THREE.CompressedTexture(mips,p.width,p.height,this.glFormat(p.alpha),THREE.UnsignedByteType);
    t.minFilter=THREE.LinearMipmapLinearFilter;t.magFilter=THREE.LinearFilter;t.colorSpace=srgb?THREE.SRGBColorSpace:THREE.NoColorSpace;
    t.wrapS=t.wrapT=THREE.RepeatWrapping;t.needsUpdate=true;t.userData={bytes:mips.reduce((n,m)=>n+m.data.length,0)};return t;
  }
  async image(name,o={}){
    const b=await this.fetch(BASE+name,'blob'),bmp=await createImageBitmap(b,{colorSpaceConversion:'none',premultiplyAlpha:'none',imageOrientation:o.flip?'flipY':'none'});
    const t=new THREE.Texture(bmp);t.flipY=false;t.colorSpace=o.srgb?THREE.SRGBColorSpace:THREE.NoColorSpace;
    t.wrapS=t.wrapT=o.repeat?THREE.RepeatWrapping:THREE.ClampToEdgeWrapping;t.generateMipmaps=!!o.mips;
    t.minFilter=o.mips?THREE.LinearMipmapLinearFilter:THREE.LinearFilter;t.needsUpdate=true;return t;
  }
  pack(name,opts={}){
    if(!this.packs.has(name))this.packs.set(name,(async()=>{
      const buf=await this.fetch(`${BASE}models/${name}.glb`);
      const g=await new Promise((a,b)=>this.gltf.parse(buf,'',a,b)),out={};
      g.scene.updateMatrixWorld(true);
      g.scene.traverse(o=>{if(!o.isMesh)return;const ge=o.geometry;
        /* KHR_mesh_quantization: نُبقي الإحداثيات المكمّمة ونحمل مصفوفة فك التكميم */
        ge.userData.dq=o.matrixWorld.clone();const at=ge.attributes;
        if(at.uv&&!opts.uv){ge.setAttribute('aUv',at.uv);ge.deleteAttribute('uv');}
        if(at.color){ge.setAttribute('aTint',at.color);ge.deleteAttribute('color');}
        if(at._layer){ge.setAttribute('aLay',at._layer);ge.deleteAttribute('_layer');}
        out[o.name||o.parent.name]=ge;});
      return out;})());
    return this.packs.get(name);
  }
  dispose(){this.dead=true;if(this.worker)this.worker.terminate();this.worker=null;for(const p of this.pending.values())p[1](new Error('disposed'));this.pending.clear();}
}

/* ---------------- الخامة الموحّدة ---------------- */
const GRADE=`vec3 cityGrade(vec3 c){c=pow(max(c,0.),vec3(1.07))*1.05;float l=dot(c,vec3(.2126,.7152,.0722));c=mix(vec3(l),c,1.05);return c*mix(vec3(.985,.995,1.02),vec3(1.02,1.,.965),smoothstep(.05,.6,l));}
`;
const GLSL_COMMON=GRADE+`
uniform float uTime;uniform vec3 uFogCol,uFogSun,uSunDir;uniform vec2 uFog;
vec3 cityFog(vec3 c,vec3 wp){
  vec3 v=wp-cameraPosition;float d=length(v);v/=d;
  float hf=clamp((1.-exp(-max(v.y*d,-420.)*.0032))/max(v.y*d*.0032,.0008),.0,3.);
  float f=1.-exp(-pow(max(0.,d-uFog.x)*uFog.y,1.25)*mix(1.,hf,.5));
  vec3 fc=mix(uFogCol,uFogSun,pow(max(dot(v,uSunDir),0.),6.)*.6);
  return mix(c,fc,clamp(f,0.,1.));}
float h21(vec2 p){p=fract(p*vec2(123.34,345.45));p+=dot(p,p+34.345);return fract(p.x*p.y);}
float vnoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
mat3 cityTBN(vec3 p,vec3 N,vec2 uv){
  vec3 q0=dFdx(p),q1=dFdy(p);vec2 s0=dFdx(uv),s1=dFdy(uv);
  vec3 q1p=cross(q1,N),q0p=cross(N,q0),T=q1p*s0.x+q0p*s1.x,B=q1p*s0.y+q0p*s1.y;
  float det=max(dot(T,T),dot(B,B));float s=det==0.?0.:inversesqrt(det);return mat3(T*s,B*s,N);}
`;
function patchCommon(sh,U){
  Object.assign(sh.uniforms,U);
  sh.vertexShader=sh.vertexShader.replace('#include <common>',`#include <common>\nvarying vec3 vWP;`)
    .replace('#include <project_vertex>',`#include <project_vertex>
      vec4 cwp=vec4(transformed,1.);
      #ifdef USE_INSTANCING
      cwp=instanceMatrix*cwp;
      #endif
      vWP=(modelMatrix*cwp).xyz;`);
  sh.fragmentShader=sh.fragmentShader.replace('#include <common>',`#include <common>\nvarying vec3 vWP;\n${GLSL_COMMON}`)
    .replace('#include <tonemapping_fragment>','gl_FragColor.rgb=cityFog(gl_FragColor.rgb,vWP);\n#include <tonemapping_fragment>')
    .replace('#include <fog_fragment>','').replace('#include <colorspace_fragment>','#ifdef TONE_MAPPING\ngl_FragColor.rgb=cityGrade(gl_FragColor.rgb);\n#endif\n#include <colorspace_fragment>');
}
function cityMaterial(U,tier){
  const m=new THREE.MeshStandardMaterial({color:0xffffff,roughness:1,metalness:0});
  m.defines=Object.assign(m.defines||{},{CITY_NORMALS:tier.normals?1:0,CITY_INST:1});
  m.onBeforeCompile=sh=>{
    patchCommon(sh,U);
    sh.vertexShader=sh.vertexShader.replace('#include <common>',`#include <common>
      attribute vec4 aTint;attribute vec4 aLay;attribute vec2 aUv;
      #ifdef USE_INSTANCING
      attribute vec4 aInst;varying vec4 vInst;
      #ifdef USE_INSTANCING_COLOR
      varying vec3 vAccent;
      #endif
      #endif
      varying vec4 vTint;flat varying vec4 vLay;varying vec2 vTUv;varying float vOY;`)
      .replace('#include <begin_vertex>',`#include <begin_vertex>
      vTint=vec4(pow(aTint.rgb,vec3(2.2))*1.6,aTint.a);vLay=aLay;vTUv=aUv*32.;
      #ifdef USE_INSTANCING
      vInst=aInst;vOY=(instanceMatrix*vec4(transformed,1.)).y;
      #ifdef USE_INSTANCING_COLOR
      vAccent=instanceColor;
      #endif
      #else
      vOY=transformed.y;
      #endif`).replace('#include <color_vertex>','');
    /* الكاميرا تنظر لأسفل دائمًا: الزجاج والمعدن يعكسان نصف السماء لا الأرض */
    sh.fragmentShader=sh.fragmentShader.replace('#include <envmap_physical_pars_fragment>',THREE.ShaderChunk.envmap_physical_pars_fragment.replace('reflectVec = inverseTransformDirection( reflectVec, viewMatrix );',
      'reflectVec = inverseTransformDirection( reflectVec, viewMatrix );reflectVec.y=abs(reflectVec.y)*.85+.05;reflectVec=normalize(reflectVec);'));
    sh.fragmentShader=sh.fragmentShader.replace('#include <common>',`#include <common>
      precision highp sampler2DArray;
      uniform sampler2DArray uAlb,uNrm,uOrm;uniform vec4 uSel;uniform float uNearFade;
      #ifdef CITY_INST
      varying vec4 vInst;varying vec3 vAccent; /* USE_INSTANCING معرّف في مظلل الرؤوس فقط */
      #endif
      varying vec4 vTint;flat varying vec4 vLay;varying vec2 vTUv;varying float vOY;vec3 cOrm;`)
      .replace('#include <map_fragment>',`
      float cd=distance(cameraPosition,vWP);
      if(cd<uNearFade){float k=cd/uNearFade;if(h21(gl_FragCoord.xy*.37)>k*k)discard;}
      #ifdef CITY_INST
      if(vInst.y>0.&&vInst.y<1.&&vOY>2.&&vOY>vInst.y*vInst.w)discard; /* مبنى قيد الإنشاء: يظهر حتى ارتفاع التقدّم */
      #endif
      vec4 tA=texture(uAlb,vec3(vTUv,vLay.x));
      vec3 tint=vTint.rgb;
      #ifdef CITY_INST
      tint*=mix(vec3(1.),vAccent,step(.5,vLay.w));
      #endif
      diffuseColor.rgb=tA.rgb*tint;
      float mac=vnoise(vWP.xz*.021)*.6+vnoise(vWP.xz*.13+vWP.y*.07)*.4;
      diffuseColor.rgb*=.91+.18*mac;
      #ifdef CITY_INST
      float dmg=vInst.x;
      if(dmg>.01){float n=(vnoise(vWP.xz*.17)+vnoise(vWP.xy*.15+31.)+vnoise(vWP.zy*.15+57.))*.24+(vnoise(vWP.xz*.8+9.)+vnoise(vWP.xy*.7)+vnoise(vWP.zy*.7+5.))*.095;
        float b=smoothstep(1.-dmg*1.05,1.12-dmg*.8,n);diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.028,.025,.022),b*.88);}
      #endif`)
      .replace('#include <color_fragment>','')
      .replace('#include <roughnessmap_fragment>',`cOrm=texture(uOrm,vec3(vTUv,vLay.x)).rgb;
      float roughnessFactor=clamp(cOrm.g*vLay.y*.01,.05,1.);`)
      .replace('#include <metalnessmap_fragment>',`float metalnessFactor=vLay.z>254.5?cOrm.b:vLay.z/254.;`)
      .replace('#include <normal_fragment_maps>',`
      #if CITY_NORMALS==1
      vec3 mN=texture(uNrm,vec3(vTUv,vLay.x)).xyz*2.-1.;mN.y*=-1.;
      normal=normalize(cityTBN(-vViewPosition,normal,vTUv)*mN);
      #endif`)
      .replace('#include <aomap_fragment>',`
      float cao=vTint.a*mix(1.,cOrm.r,.7);
      reflectedLight.indirectDiffuse*=cao;reflectedLight.indirectSpecular*=mix(cao,1.,.12);
      reflectedLight.directDiffuse*=mix(1.,cao,.4);reflectedLight.directSpecular*=mix(1.,cao,.4);`)
      .replace('#include <opaque_fragment>',`
      if(uSel.z>0.){vec2 q=abs(vWP.xz-uSel.xy)-uSel.zw;
        if(max(q.x,q.y)<0.){float fr=pow(1.-saturate(dot(normal,normalize(vViewPosition))),2.);
          float p=.55+.45*sin(uTime*3.2);
          outgoingLight+=vec3(.95,.62,.18)*(fr*.38*p+.03*p+.35*smoothstep(1.2,0.,abs(vWP.y-mod(uTime*26.,90.)))*step(1.,vWP.y));}}
      #include <opaque_fragment>`);
  };
  m.customProgramCacheKey=()=>'city'+(tier.normals?1:0);
  return m;
}
function terrainMaterial(U,tier,L,splat,world){
  const m=new THREE.MeshStandardMaterial({color:0xffffff,roughness:1,metalness:0});
  m.onBeforeCompile=sh=>{
    patchCommon(sh,Object.assign({uSplat:{value:splat},uWorld:{value:world}},U));
    sh.fragmentShader=sh.fragmentShader.replace('#include <common>',`#include <common>
      precision highp sampler2DArray;
      uniform sampler2DArray uAlb,uNrm,uOrm;uniform sampler2D uSplat;uniform vec4 uWorld;uniform vec3 uGround;
      vec3 tN;float tR;float tAO;
      void lay(float l,vec2 uv,float w,inout vec3 c,inout vec3 n,inout float r){ if(w<.01)return;
        c+=texture(uAlb,vec3(uv,l)).rgb*w;
        #if ${tier.normals?1:0}
        n+=(texture(uNrm,vec3(uv,l)).xyz*2.-1.)*w;
        #else
        n+=vec3(0,0,1)*w;
        #endif
        r+=texture(uOrm,vec3(uv,l)).g*w;}`)
      .replace('#include <map_fragment>',`
      vec2 suv=(vWP.xz-uWorld.xy)/uWorld.zw;vec4 sp=texture2D(uSplat,suv);
      float n1=vnoise(vWP.xz*.045),n2=vnoise(vWP.xz*.011+7.),n3=vnoise(vWP.xz*.0032+3.);
      float slope=1.-clamp(normalize(cross(dFdx(vWP),dFdy(vWP))).y,0.,1.);
      float n4=vnoise(vWP.xz*.17+11.);float wG=smoothstep(.30,.66,sp.r+(n1-.5)*.34+(n4-.5)*.16),wS=smoothstep(.34,.62,sp.g+(n1-.5)*.36+(n4-.5)*.2),wV=smoothstep(.3,.7,sp.b);
      float wR=smoothstep(.10,.26,slope+(n1-.5)*.07);
      float rest=1.;float g=wG*rest;rest-=g;float s=wS*rest;rest-=s;float v=wV*rest;rest-=v;float ro=wR*rest;rest-=ro;
      float sd=rest*smoothstep(.25,.75,n2+(n1-.5)*.4);rest-=sd;
      vec3 c=vec3(0);tN=vec3(0);tR=0.;
      lay(${L.grass}.,vWP.xz/7.,g*.6,c,tN,tR);lay(${L.grass}.,vWP.zx/19.,g*.4,c,tN,tR);
      lay(${L.soil}.,vWP.xz/12.,s*.55,c,tN,tR);lay(${L.soil}.,vWP.zx/31.,s*.45,c,tN,tR);lay(${L.gravel}.,vWP.xz/8.,v,c,tN,tR);
      lay(${L.rock}.,vWP.xz/34.,ro,c,tN,tR);
      lay(${L.sand}.,vWP.xz/16.,sd,c,tN,tR);lay(${L.desert}.,vWP.xz/21.,rest*.6,c,tN,tR);lay(${L.desert}.,vWP.zx/63.,rest*.4,c,tN,tR);
      c*=uGround;
      c*=mix(.78,1.14,n3)*mix(.88,1.08,n2)*mix(.95,1.04,n4);
      /* كثبان وتموجات ريح وبقع حصى في الصحراء المفتوحة */
      float des=(rest+sd)*(1.-wV);{vec2 q=vWP.xz+vec2(n1,n2)*26.;float rp=sin(dot(q,vec2(.115,.235))+n1*5.)*.5+.5,big=vnoise(q*vec2(.004,.011)+3.);
        c=mix(c,c*vec3(1.10,1.02,.90)*(.90+.16*rp),des*.8);c=mix(c,c*vec3(.72,.70,.69),des*smoothstep(.60,.80,big+(n4-.5)*.25)*.75);c=mix(c,c*vec3(.80,.86,.66),des*smoothstep(.66,.84,n2+(n4-.5)*.5)*.6);}c=mix(c,c*vec3(.80,.92,.70),g*n1*.7);
      tAO=1.;float wet=smoothstep(3.2,.0,vWP.y+1.2);c*=mix(1.,.62,wet);
      diffuseColor.rgb=c*(1.-.42*sp.a);tAO=1.-.45*sp.a;`)
      .replace('#include <roughnessmap_fragment>','float roughnessFactor=clamp(.55+tR*.55,.6,1.);')
      .replace('#include <normal_fragment_maps>',`{vec3 mN=normalize(vec3(tN.x,-tN.y,max(tN.z,.2)));mN.xy*=.8;
        normal=normalize(cityTBN(-vViewPosition,normal,vWP.xz/16.)*mN);}`)
      .replace('#include <aomap_fragment>','reflectedLight.indirectDiffuse*=tAO;');
  };
  m.customProgramCacheKey=()=>'terrain'+(tier.normals?1:0);
  return m;
}
function foliageMaterial(U,tex,tier){
  const m=new THREE.MeshStandardMaterial({map:tex,alphaTest:.42,side:THREE.DoubleSide,roughness:.82,metalness:0});
  m.onBeforeCompile=sh=>{
    patchCommon(sh,U);
    sh.vertexShader=sh.vertexShader.replace('#include <common>',`#include <common>
      uniform float uTime;attribute vec4 aTint;attribute vec4 aInst;varying vec4 vTint;varying float vSeed;`)
      .replace('#include <begin_vertex>',`#include <begin_vertex>
      vTint=vec4(pow(aTint.rgb,vec3(2.2))*1.6,aTint.a);vSeed=aInst.z;
      {vec3 ip=instanceMatrix[3].xyz;float w=sin(uTime*1.3+ip.x*.09+ip.z*.07)*.5+sin(uTime*2.7+ip.x*.31+position.x)*.22;
      float hh=max(0.,transformed.y-1.5);transformed.xz+=vec2(.018,.012)*w*hh;}`)
      .replace('#include <color_vertex>','');
    sh.fragmentShader=sh.fragmentShader.replace('#include <common>',`#include <common>\nvarying vec4 vTint;varying float vSeed;`)
      .replace('#include <map_fragment>',`vec4 tx=texture2D(map,vMapUv);
      /* نحافظ على تغطية الأوراق في المستويات البعيدة */
      vec2 fw=vMapUv*1024.;float ml=.5*log2(max(dot(dFdx(fw),dFdx(fw)),dot(dFdy(fw),dFdy(fw)))+1e-6);
      vec3 fc=tx.rgb*vTint.rgb*mix(vec3(.62,.74,.60),vec3(.96,.94,.84),vSeed);fc=mix(vec3(dot(fc,vec3(.3,.6,.1))),fc,.86);
      diffuseColor=vec4(fc,tx.a*(1.1+clamp(ml,0.,6.)*.24));`)
      .replace('#include <normal_fragment_begin>',`#include <normal_fragment_begin>
      normal=normalize(vNormal); /* عمودي السطح من شكل التاج لا من الورقة */`)
      .replace('#include <aomap_fragment>',`
      reflectedLight.indirectDiffuse*=vTint.a;reflectedLight.directDiffuse*=mix(.45,1.,vTint.a);reflectedLight.indirectSpecular*=vTint.a*.5;
      reflectedLight.directDiffuse+=diffuseColor.rgb*.10*vTint.a;`);
  };
  m.customProgramCacheKey=()=>'foliage';
  return m;
}
function waterMaterial(U,normals){
  const m=new THREE.MeshStandardMaterial({color:0x0f4a5c,roughness:.12,metalness:0,envMapIntensity:1.25});
  m.onBeforeCompile=sh=>{
    patchCommon(sh,Object.assign({uWN:{value:normals}},U));
    sh.fragmentShader=sh.fragmentShader.replace('#include <common>',`#include <common>\nuniform sampler2D uWN,uSplat;uniform vec4 uWorld;`)
      .replace('#include <map_fragment>',`vec2 suv=(vWP.xz-uWorld.xy)/uWorld.zw;float dep=texture2D(uSplat,suv).b;
      vec2 e=step(vec2(0.),suv)*step(suv,vec2(1.));float inn=e.x*e.y;float shore=mix(0.,1.-dep,0.);
      vec3 deep=vec3(.008,.050,.078),shal=vec3(.045,.205,.200);float sh=texture2D(uSplat,suv).a*inn;
      diffuseColor.rgb=mix(deep,shal,pow(sh,1.6));
      float fn=vnoise(vWP.xz*.35+uTime*.25)*.6+vnoise(vWP.xz*1.1-uTime*.3)*.4,wv=sin(sh*46.-uTime*1.1)*.5+.5;
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.78,.82,.82),smoothstep(.80,.97,sh+(fn-.5)*.16)*smoothstep(.35,.7,fn*.6+wv*.45)*.8);`)
      .replace('#include <normal_fragment_maps>',`{float dd=length(vWP-cameraPosition);
      vec3 a=texture2D(uWN,vWP.xz/43.+uTime*vec2(.010,.014)).xyz*2.-1.,b=texture2D(uWN,vWP.zx/17.-uTime*vec2(.021,.012)).xyz*2.-1.,
      c=texture2D(uWN,vWP.xz/160.+uTime*vec2(-.004,.003)).xyz*2.-1.;
      vec2 s=(a.xy*.55+b.xy*.4+c.xy*.7)*.16/(1.+dd*.0011);
      normal=normalize((viewMatrix*vec4(normalize(vec3(s.x,1.,s.y)),0.)).xyz);}`);
  };
  m.customProgramCacheKey=()=>'water';return m;
}
function waterNormals(){
  const N=256,h=new Float32Array(N*N),d=new Uint8Array(N*N*4);
  for(let k=0;k<46;k++){const a=(hash(k)-.5)*2.4+.6,f=2+Math.floor(hash(k+99)**1.6*26),fx=Math.round(Math.cos(a)*f),fy=Math.round(Math.sin(a)*f),
    ph=hash(k+7)*6.28,am=1/Math.pow(Math.max(1,Math.hypot(fx,fy)),1.05);
    for(let y=0;y<N;y++)for(let x=0;x<N;x++){const s=Math.sin((x*fx+y*fy)/N*6.28318+ph);h[y*N+x]+=am*(1-Math.pow(1-Math.abs(s),1.5))*Math.sign(s);}}
  for(let y=0;y<N;y++)for(let x=0;x<N;x++){const i=y*N+x,gx=h[y*N+(x+1)%N]-h[y*N+(x+N-1)%N],gy=h[((y+1)%N)*N+x]-h[((y+N-1)%N)*N+x],
    nx=-gx*2.2,ny=-gy*2.2,l=1/Math.hypot(nx,ny,1);d[i*4]=(nx*l*.5+.5)*255;d[i*4+1]=(ny*l*.5+.5)*255;d[i*4+2]=(l*.5+.5)*255;d[i*4+3]=255;}
  const t=new THREE.DataTexture(d,N,N);t.wrapS=t.wrapT=THREE.RepeatWrapping;t.minFilter=THREE.LinearMipmapLinearFilter;t.magFilter=THREE.LinearFilter;t.generateMipmaps=true;t.needsUpdate=true;return t;
}

/* ---------------- مُجمّع النسخ مع LOD وقصّ بالقطاعات ---------------- */
const CELL=110;
class Batcher{
  constructor(parent,shadow){this.parent=parent;this.shadow=shadow;this.models=new Map();this.items=[];this.cells=new Map();this.dirty=true;
    this.fr=new THREE.Frustum();this.pm=new THREE.Matrix4();this.sp=new THREE.Sphere();this.stats={inst:0,tris:0,draws:0};}
  model(name,meta,material,opts={}){
    let m=this.models.get(name);
    if(!m){m={name,meta,material,lods:null,meshes:null,count:0,cap:0,r:meta.r||20,h:meta.h||10,small:!!opts.small,bias:opts.bias||1,shadow:opts.shadow!==false,color:opts.color!==false};this.models.set(name,m);}
    return m;
  }
  setLods(name,lods){const m=this.models.get(name);if(m){m.lods=lods;m.cap=0;this.dirty=true;}}
  add(name,x,y,z,a=0,s=1,o={}){
    const m=this.models.get(name);if(!m)return null;
    const it={m,x,y,z,a,s,r:m.r*s,mat:new Float32Array(16),inst:[o.damage||0,o.build||0,o.seed??hash(x*3.1+z*1.7),o.h||m.h],col:o.color||null,dyn:!!o.dyn,vis:true};
    this.place(it);m.count++;this.items.push(it);
    if(it.dyn)(this.dynamic=this.dynamic||[]).push(it);else this.cell(it).push(it);
    this.dirty=true;return it;
  }
  cell(it){const k=Math.floor(it.x/CELL)+':'+Math.floor(it.z/CELL);let c=this.cells.get(k);
    if(!c){c=[];c.cx=(Math.floor(it.x/CELL)+.5)*CELL;c.cz=(Math.floor(it.z/CELL)+.5)*CELL;c.r=CELL*.71;c.top=0;this.cells.set(k,c);}
    c.r=Math.max(c.r,CELL*.71+it.r);it._c=c;return c;}
  place(it){const c=Math.cos(it.a)*it.s,n=Math.sin(it.a)*it.s,e=it.mat;
    e[0]=c;e[1]=0;e[2]=-n;e[3]=0;e[4]=0;e[5]=it.s;e[6]=0;e[7]=0;e[8]=n;e[9]=0;e[10]=c;e[11]=0;e[12]=it.x;e[13]=it.y;e[14]=it.z;e[15]=1;}
  remove(it){if(!it||it.gone)return;it.gone=true;it.m.count--;const i=this.items.indexOf(it);if(i>=0)this.items.splice(i,1);
    const l=it.dyn?this.dynamic:it._c;const j=l.indexOf(it);if(j>=0)l.splice(j,1);this.dirty=true;}
  ensure(m){
    if(m.meshes&&m.cap>=m.count)return;
    const cap=Math.max(4,Math.ceil(m.count*1.2));
    if(m.meshes)for(const me of m.meshes)this.kill(me);
    m.meshes=m.lods.map((g,l)=>{
      const ge=new THREE.BufferGeometry();for(const k in g.attributes)ge.setAttribute(k,g.attributes[k]);ge.setIndex(g.index);
      const ai=new THREE.InstancedBufferAttribute(new Float32Array(cap*4),4);ai.setUsage(THREE.DynamicDrawUsage);ge.setAttribute('aInst',ai);
      const me=new THREE.InstancedMesh(ge,m.material,cap);me.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      if(m.color){me.instanceColor=new THREE.InstancedBufferAttribute(new Float32Array(cap*3).fill(1),3);me.instanceColor.setUsage(THREE.DynamicDrawUsage);}
      me.frustumCulled=false;me.castShadow=m.shadow&&this.shadow;me.receiveShadow=true;me.count=0;me.visible=false;me.userData.tris=g.index.count/3;
      const cm=g.userData.depth;if(cm)me.customDepthMaterial=cm;
      me.userData.dq=g.userData.dq;this.parent.add(me);return me;});
    m.cap=cap;m.n=new Int32Array(m.lods.length);
  }
  kill(me){this.parent.remove(me);me.dispose();
    /* السمات المشتركة تبقى للنسخة التالية؛ نحرر سمة النسخة فقط */
    me.geometry.deleteAttribute('aInst');me.geometry.attributes={};me.geometry.index=null;me.geometry.dispose();}
  setShadow(on){this.shadow=on;for(const m of this.models.values())if(m.meshes)for(const me of m.meshes)me.castShadow=on&&m.shadow;}
  update(cam,vh,tier,sun){
    this.pm.multiplyMatrices(cam.projectionMatrix,cam.matrixWorldInverse);this.fr.setFromProjectionMatrix(this.pm);
    const f=vh/(2*Math.tan(cam.fov*Math.PI/360)),cp=cam.position,L=tier.lod,q=this._q||(this._q=new THREE.Matrix4()),dqm=this._d||(this._d=new THREE.Matrix4());
    for(const m of this.models.values()){if(!m.lods||!m.count)continue;this.ensure(m);m.n.fill(0);}
    const sh=this.shadow?1.35:.15; /* الظل يمتد خارج الشاشة: نوسّع كرة القص */
    const push=it=>{
      const m=it.m;if(!it.vis||!m.lods)return;
      const dx=it.x-cp.x,dy=it.y+m.h*.4-cp.y,dz=it.z-cp.z,d=Math.sqrt(dx*dx+dy*dy+dz*dz),px=it.r*2*f/d;
      if(px<(m.small?tier.minPx*1.4:tier.minPx))return;
      this.sp.center.set(it.x,it.y+m.h*.45*it.s,it.z);this.sp.radius=it.r+m.h*it.s*sh;
      if(!this.fr.intersectsSphere(this.sp))return;
      const p=px*L*m.bias,l=Math.min(m.lods.length-1,p>(m.small?64:210)?0:p>(m.small?22:74)?1:2),me=m.meshes[l],i=m.n[l]++;
      const dq=me.userData.dq;q.fromArray(it.mat);if(dq){dqm.copy(dq);q.multiply(dqm);}
      q.toArray(me.instanceMatrix.array,i*16);
      const a=me.geometry.attributes.aInst.array;a[i*4]=it.inst[0];a[i*4+1]=it.inst[1];a[i*4+2]=it.inst[2];a[i*4+3]=it.inst[3];
      if(m.color){const c=me.instanceColor.array,k=it.col||ONE;c[i*3]=k[0];c[i*3+1]=k[1];c[i*3+2]=k[2];}
    };
    for(const c of this.cells.values()){if(!c.length)continue;this.sp.center.set(c.cx,20,c.cz);this.sp.radius=c.r+(this.shadow?60:20);
      if(this.fr.intersectsSphere(this.sp))for(let i=0;i<c.length;i++)push(c[i]);}
    if(this.dynamic)for(const it of this.dynamic)push(it);
    let inst=0,tris=0,draws=0;
    for(const m of this.models.values()){if(!m.meshes)continue;m.meshes.forEach((me,l)=>{const n=m.count?m.n[l]:0;me.count=n;me.visible=n>0;
      if(n){inst+=n;tris+=n*me.userData.tris;draws++;
        me.instanceMatrix.clearUpdateRanges&&(me.instanceMatrix.clearUpdateRanges(),me.instanceMatrix.addUpdateRange(0,n*16));me.instanceMatrix.needsUpdate=true;
        const ai=me.geometry.attributes.aInst;ai.clearUpdateRanges&&(ai.clearUpdateRanges(),ai.addUpdateRange(0,n*4));ai.needsUpdate=true;
        if(m.color){me.instanceColor.needsUpdate=true;}}});}
    this.stats.inst=inst;this.stats.tris=tris;this.stats.draws=draws;this.dirty=false;
  }
  dispose(){for(const m of this.models.values()){if(m.meshes)for(const me of m.meshes)this.kill(me);if(m.lods)for(const g of m.lods)g.dispose();}this.models.clear();this.cells.clear();this.items=[];this.dynamic=null;}
}
const ONE=[1,1,1];

/* ---------------- الكاميرا المائلة ---------------- */
class Rig{
  constructor(el,cam,o){
    this.el=el;this.cam=cam;this.o=o;this.home={tx:o.home[0],tz:o.home[1],dist:o.home[2]};
    this.tx=this.gx=this.home.tx;this.tz=this.gz=this.home.tz;this.dist=this.gd=this.home.dist;
    this.vx=this.vz=0;this.az=0;this.pol=this.polFor(this.dist);this.touched=false;this.dragging=false;this.ptr=new Map();this.moved=true;this.fly=null;
    this.ray=new THREE.Raycaster();this.ndc=new THREE.Vector2();this.off=[];
    const on=(t,f,p)=>{el.addEventListener(t,f,p);this.off.push(()=>el.removeEventListener(t,f,p));};
    on('pointerdown',e=>this.down(e));on('pointermove',e=>this.move(e));on('pointerup',e=>this.up(e));on('pointercancel',e=>this.up(e,true));
    on('contextmenu',e=>e.preventDefault());
    on('wheel',e=>{e.preventDefault();this.lastInput=performance.now();this.touched=true;this.fly=null;const k=Math.exp(clamp(e.deltaY,-240,240)*(e.ctrlKey?.006:.0013));this.zoomAt(e.clientX,e.clientY,k);},{passive:false});
    el.tabIndex=el.tabIndex<0?0:el.tabIndex;
    on('keydown',e=>{const s=this.dist*.12,k={ArrowLeft:[-s,0],ArrowRight:[s,0],ArrowUp:[0,-s],ArrowDown:[0,s]}[e.key];
      if(k){e.preventDefault();this.fly=null;this.gx+=k[0];this.gz+=k[1];this.bound();}
      else if(e.key==='+'||e.key==='=')this.zoomTo(this.gd*.85);else if(e.key==='-')this.zoomTo(this.gd*1.18);});
  }
  /* الميل يتغير قليلًا مع التقريب: نظرة أعلى عند التقريب وأفق أوضح عند الإبعاد */
  polFor(d){return lerp(.92,1.0,smooth(this.o.min,420,d))+.20*smooth(420,this.o.max,d);}
  bound(hard){const b=this.o.bounds,m=hard?0:this.dist*.0;this.gx=clamp(this.gx,b[0]-m,b[2]+m);this.gz=clamp(this.gz,b[1]-m,b[3]+m);this.gd=clamp(this.gd,this.o.min,this.o.max);}
  ground(x,y,out){const r=this.el.getBoundingClientRect();this.ndc.set((x-r.left)/r.width*2-1,-(y-r.top)/r.height*2+1);
    this.ray.setFromCamera(this.ndc,this.cam);const o=this.ray.ray.origin,d=this.ray.ray.direction;if(d.y>-.05)return null;const t=-o.y/d.y;if(t>this.dist*3.2)return null;
    out.x=o.x+d.x*t;out.z=o.z+d.z*t;return out;}
  down(e){this.lastInput=performance.now();this.ptr.set(e.pointerId,{x:e.clientX,y:e.clientY});this.touched=true;this.dragging=true;this.fly=null;this.vx=this.vz=0;
    if(this.ptr.size===1){this.t0=e.timeStamp;this.sx=e.clientX;this.sy=e.clientY;this.travel=0;}else this.travel=99;
    try{this.el.setPointerCapture(e.pointerId);}catch(_){}}
  move(e){const p=this.ptr.get(e.pointerId);if(!p)return;
    const ox=p.x,oy=p.y;p.x=e.clientX;p.y=e.clientY;this.travel=Math.max(this.travel,Math.hypot(e.clientX-this.sx,e.clientY-this.sy));
    if(this.ptr.size>=2){const [a,b]=[...this.ptr.values()],d=Math.hypot(a.x-b.x,a.y-b.y),mx=(a.x+b.x)/2,my=(a.y+b.y)/2;
      if(this.pd){this.zoomAt(mx,my,this.pd/Math.max(10,d),true);this.pan(this.mx,this.my,mx,my);}this.pd=d;this.mx=mx;this.my=my;return;}
    if(this.travel<5)return;
    const now=e.timeStamp,bx=this.gx,bz=this.gz;this.pan(ox,oy,e.clientX,e.clientY);const dt=Math.max(8,now-(this.lt||now-16));this.lt=now;
    this.vx=lerp(this.vx,(this.gx-bx)/dt*1000,.45);this.vz=lerp(this.vz,(this.gz-bz)/dt*1000,.45);}
  /* النقطة تحت الإصبع تبقى تحته: سحب أرضي دقيق بدل معامل ثابت */
  pan(x0,y0,x1,y1){const a=this.ground(x0,y0,{}),b=this.ground(x1,y1,{});if(!a||!b)return;const lim=this.dist*.6,k=1;
    this.gx+=clamp(a.x-b.x,-lim,lim)*k;this.gz+=clamp(a.z-b.z,-lim,lim)*k;this.bound();
    this.tx=this.gx;this.tz=this.gz;this.apply(0);}
  up(e,cancel){if(!this.ptr.has(e.pointerId))return;const tap=!cancel&&this.ptr.size===1&&this.travel<9&&e.timeStamp-this.t0<800; /* زمن الحدث نفسه لا زمن معالجته: لا تضيع اللمسات على الأجهزة البطيئة */
    this.ptr.delete(e.pointerId);this.pd=0;if(this.ptr.size)return;this.dragging=false;
    if(e.timeStamp-(this.lt||0)>70)this.vx=this.vz=0;if(tap&&this.o.onTap)this.o.onTap(e.clientX,e.clientY);}
  zoomAt(x,y,k,now){const a=this.ground(x,y,{}),d0=this.gd;this.gd=clamp(d0*k,this.o.min,this.o.max);
    if(a){const f=1-this.gd/d0;this.gx+=(a.x-this.gx)*f*.9;this.gz+=(a.z-this.gz)*f*.9;}this.bound();
    if(now){this.dist=this.gd;this.tx=this.gx;this.tz=this.gz;}}
  zoomTo(d){this.fly=null;this.touched=true;this.gd=clamp(d,this.o.min,this.o.max);}
  flyTo(x,z,d,ms=900){const b=this.o.bounds;x=clamp(x,b[0],b[2]);z=clamp(z,b[1],b[3]);d=clamp(d,this.o.min,this.o.max);this.vx=this.vz=0;
    if(reduced||ms<=0){this.gx=this.tx=x;this.gz=this.tz=z;this.gd=this.dist=d;this.fly=null;this.moved=true;return;}
    this.fly={x0:this.tx,z0:this.tz,d0:this.dist,x,z,d,t:0,T:ms/1000,arc:Math.min(.5,Math.hypot(x-this.tx,z-this.tz)/1500)};}
  reset(){this.touched=false;this.flyTo(this.home.tx,this.home.tz,this.home.dist,700);}
  setStreet(){} setHome(){}
  apply(dt){
    const px=this.tx,pz=this.tz,pd=this.dist;
    if(this.fly){const f=this.fly;f.t+=dt/f.T;const k=clamp(f.t,0,1),e=k*k*k*(k*(k*6-15)+10);
      this.tx=lerp(f.x0,f.x,e);this.tz=lerp(f.z0,f.z,e);this.dist=lerp(f.d0,f.d,e)*(1+Math.sin(Math.PI*e)*f.arc);
      this.gx=this.tx;this.gz=this.tz;this.gd=this.dist;if(k>=1){this.gd=this.dist=f.d;this.fly=null;}
    }else if(dt>0){
      if(!this.dragging&&(Math.abs(this.vx)>.5||Math.abs(this.vz)>.5)){this.gx+=this.vx*dt;this.gz+=this.vz*dt;const b=Math.exp(-dt*3.6);this.vx*=b;this.vz*=b;this.bound();}
      const s=1-Math.exp(-dt*13);this.tx+=(this.gx-this.tx)*s;this.tz+=(this.gz-this.tz)*s;this.dist+=(this.gd-this.dist)*s;
      if(Math.abs(this.gx-this.tx)<.01)this.tx=this.gx;if(Math.abs(this.gz-this.tz)<.01)this.tz=this.gz;if(Math.abs(this.gd-this.dist)<.01)this.dist=this.gd;
    }
    this.pol=this.polFor(this.dist);
    const c=this.cam,ty=this.o.lift*smooth(this.o.min,this.o.max*.7,this.dist),sp=Math.sin(this.pol),cp=Math.cos(this.pol);
    const y=Math.max(ty+this.dist*cp,this.o.minY);
    c.position.set(this.tx,y,this.tz+this.dist*sp);c.lookAt(this.tx,ty,this.tz);const tilt=.115*smooth(520,this.o.max,this.dist);if(tilt>0)c.rotateX(tilt);
    c.near=Math.max(1,this.dist*.04);c.updateMatrixWorld();
    if(px!==this.tx||pz!==this.tz||pd!==this.dist)this.moved=true;
  }
  dispose(){this.off.forEach(f=>f());this.off=[];}
}
window.CityWorldCore={Assets,Batcher,Rig,TIERS,THEMES,cityMaterial,GRADE,terrainMaterial,foliageMaterial,waterMaterial,waterNormals,VER,BASE,Q,clamp,lerp,smooth,hash,reduced};
})();
