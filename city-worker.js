/* عامل فك الضغط لأصول المدينة: KTX2/Basis → صيغة GPU المدعومة، وMeshopt لهندسة GLB.
   يعمل خارج الخيط الرئيسي فلا تتجمّد الواجهة أثناء التحميل. */
'use strict';
importScripts('/vendor/basis_transcoder.js','/vendor/meshopt_decoder.js');
let basis=null;
function basisReady(){
  return basis||(basis=fetch('/vendor/basis_transcoder.wasm').then(r=>{if(!r.ok)throw new Error('wasm '+r.status);return r.arrayBuffer();})
    .then(wasmBinary=>new Promise((res,rej)=>{const m={wasmBinary,onRuntimeInitialized(){m.initializeBasis();res(m);},onAbort:rej};BASIS(m);})));
}
/* أرقام صيغ المحوّل في Basis Universal */
const T={etc2:[0,1],bc7:[7,7],astc:[10,10],s3tc:[2,3],rgba:[13,13]};
async function transcode({buffer,fmt,skip}){
  const B=await basisReady(),f=new B.KTX2File(new Uint8Array(buffer));
  try{
    if(!f.isValid()||!f.startTranscoding())throw new Error('invalid ktx2');
    const layers=f.getLayers()||1,levels=f.getLevels(),alpha=!!f.getHasAlpha(),out=T[fmt][alpha?1:0],mips=[],transfer=[];
    for(let l=skip||0;l<levels;l++){
      const info=f.getImageLevelInfo(l,0,0),size=f.getImageTranscodedSizeInBytes(l,0,0,out),data=new Uint8Array(size*layers);
      for(let i=0;i<layers;i++){
        const one=new Uint8Array(size);
        if(!f.transcodeImage(one,l,i,0,out,0,-1,-1))throw new Error('transcode');
        data.set(one,size*i);
      }
      mips.push({data,width:info.origWidth,height:info.origHeight,size});transfer.push(data.buffer);
    }
    return {res:{mips,layers,alpha,width:mips[0].width,height:mips[0].height},transfer};
  }finally{f.close();f.delete();}
}
self.onmessage=async e=>{
  const m=e.data;
  try{
    if(m.op==='ktx'){const {res,transfer}=await transcode(m);self.postMessage({id:m.id,res},transfer);}
    else if(m.op==='meshopt'){
      await MeshoptDecoder.ready;const out=new Uint8Array(m.count*m.size);
      MeshoptDecoder.decodeGltfBuffer(out,m.count,m.size,m.source,m.mode,m.filter);
      self.postMessage({id:m.id,res:out},[out.buffer]);
    }
  }catch(err){self.postMessage({id:m.id,error:String(err&&err.message||err)});}
};
