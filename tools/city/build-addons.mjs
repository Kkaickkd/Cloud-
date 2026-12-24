// usage: node build-addons.mjs <node_modules dir> <out file>
import {createRequire} from 'node:module';import path from 'node:path';import {fileURLToPath} from 'node:url';
const [,,nm,out]=process.argv;const require=createRequire(path.join(nm,'x.js'));const esbuild=require('esbuild');
const here=path.dirname(fileURLToPath(import.meta.url));
await esbuild.build({entryPoints:[path.join(here,'addons-entry.js')],bundle:true,minify:true,format:'iife',target:'es2020',outfile:out,legalComments:'none',
 banner:{js:'/* three.js r160 addons (MIT, https://github.com/mrdoob/three.js) bundled for the global THREE build */'},
 plugins:[{name:'three-global',setup(b){
  b.onResolve({filter:/^three$/},()=>({path:'three',namespace:'g'}));
  b.onLoad({filter:/.*/,namespace:'g'},()=>({contents:'module.exports=window.THREE;',loader:'js'}));
  b.onResolve({filter:/^three\//},a=>({path:path.join(nm,a.path)}));}}]});
