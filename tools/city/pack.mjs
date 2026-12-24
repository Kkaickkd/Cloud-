// usage: node pack.mjs <node_modules> <rawDir> <outDir> [names...]
import {createRequire} from 'node:module';import path from 'node:path';import {readdirSync,statSync,mkdirSync} from 'node:fs';import {pathToFileURL} from 'node:url';
const [,,nm,raw,out,...only]=process.argv;const imp=async p=>import(pathToFileURL(path.join(nm,p)));
const {NodeIO,Accessor}=await imp('@gltf-transform/core/dist/index.modern.js').catch(()=>imp('@gltf-transform/core/dist/index.js'));
const {EXTMeshoptCompression,KHRMeshQuantization}=await imp('@gltf-transform/extensions/dist/index.modern.js').catch(()=>imp('@gltf-transform/extensions/dist/index.js'));
const {meshopt}=await imp('@gltf-transform/functions/dist/index.modern.js').catch(()=>imp('@gltf-transform/functions/dist/index.js'));
const {MeshoptEncoder,MeshoptDecoder}=await imp('meshoptimizer/index.js');
await MeshoptEncoder.ready;await MeshoptDecoder.ready;mkdirSync(out,{recursive:true});
let tot=0; // tile-unit uv are stored /32 (decoded in the shader); foliage atlas uv stay 0..1
for(const f of readdirSync(raw).filter(f=>f.endsWith('.glb')&&(!only.length||only.includes(f.slice(0,-4))))){
  const io=new NodeIO().registerExtensions([EXTMeshoptCompression,KHRMeshQuantization]).registerDependencies({'meshopt.encoder':MeshoptEncoder,'meshopt.decoder':MeshoptDecoder});
  const d=await io.read(path.join(raw,f));
  for(const m of d.getRoot().listMeshes())for(const p of m.listPrimitives()){
    const u=p.getAttribute('TEXCOORD_0');if(u&&u.getComponentType()===5126){const s=u.getArray(),a=new Int16Array(s.length),UVS=f==='flora.glb'?1:32;let over=0;
      for(let i=0;i<s.length;i++){const v=s[i]/UVS;if(Math.abs(v)>1)over++;a[i]=Math.max(-32767,Math.min(32767,Math.round(v*32767)));}
      if(over)console.warn('uv overflow',f,m.getName(),over);u.setArray(a).setNormalized(true);}
  }
  const big=f==='roads.glb'||f==='terrain.glb';if(f==='terrain.glb')for(const m of d.getRoot().listMeshes())for(const p of m.listPrimitives())for(const k of p.listSemantics())if(k!=='POSITION'&&k!=='NORMAL')p.setAttribute(k,null);
  await d.transform(meshopt({encoder:MeshoptEncoder,level:'medium',quantizePosition:big?16:14,quantizeNormal:8,quantizeColor:8,quantizationVolume:'mesh'}));
  await io.write(path.join(out,f),d);const n=statSync(path.join(out,f)).size;tot+=n;
  console.log(f,(statSync(path.join(raw,f)).size/1024|0)+'KB ->',(n/1024|0)+'KB',d.getRoot().listNodes().length,'nodes');
}
console.log('total',(tot/1048576).toFixed(2),'MB');
