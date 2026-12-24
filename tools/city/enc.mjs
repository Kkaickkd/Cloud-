// encode layer PNGs into KTX2 (ETC1S) 2D-array chunks
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';import sharp from 'sharp';
import {pathToFileURL} from 'node:url';
const B='/home/user/lab/node_modules/ktx2-encoder/dist/basis/';
const {default:F}=await import(pathToFileURL(B+'basis_encoder.js'));
const mod=await F({wasmBinary:readFileSync(B+'basis_encoder.wasm')});mod.initializeBasis();
const [,,outDir,kindsArg,sizeArg,chunkArg='8',qArg='190']=process.argv;mkdirSync(outDir,{recursive:true});
const names=JSON.parse(readFileSync('layers.json'));const N=names.length,CH=+chunkArg;
for(const kind of kindsArg.split(','))for(let c=0;c*CH<N;c++){
  const t0=Date.now();const S=+sizeArg;const n=Math.min(CH,N-c*CH);
  const e=new mod.BasisEncoder();
  e.setCreateKTX2File(true);e.setUASTC(false);
  (e.setKTX2AndBasisSRGBTransferFunc||e.setKTX2SRGBTransferFunc).call(e,kind==='c');
  e.setPerceptual(kind==='c');e.setMipGen(true);e.setMipSRGB?.(kind==='c');
  if(kind==='n')(e.setNormalMapPreset||e.setNormalMap).call(e);
  e.setQualityLevel(+qArg);(e.setETC1SCompressionLevel||e.setCompressionLevel).call(e,1);
  e.setTexType(n>1?1:0);
  for(let i=0;i<n;i++){const d=await sharp(`/tmp/layers/${String(c*CH+i).padStart(2,'0')}_${kind}.png`).resize(S,S,{kernel:'lanczos3'}).ensureAlpha().raw().toBuffer();
    if(e.setSliceSourceImage(i,new Uint8Array(d),S,S,0)===false)throw new Error('slice');}
  const out=new Uint8Array(S*S*4*n+65536);const len=e.encode(out);e.delete();
  if(!len)throw new Error('encode failed');
  const f=`${outDir}/${kind}${c}-${S}.ktx2`;writeFileSync(f,out.subarray(0,len));
  console.log(f,(len/1024).toFixed(0)+'KB',(Date.now()-t0)/1000+'s');
}
