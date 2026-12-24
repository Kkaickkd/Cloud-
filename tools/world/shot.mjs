// يحتاج lab/br.mjs (متصفح بدون GPU). يشغّل tools/world/view.html على المنفذ 3600.
import { launch } from '/home/user/lab/br.mjs';
const b = await launch({width:1280,height:800,deviceScaleFactor:1});
const p = await b.newPage(); const errs=[];
p.on('console',m=>{if(m.type()==='error')errs.push(m.text().slice(0,160))}); p.on('pageerror',e=>errs.push('PAGE '+e.message.slice(0,160)));
await p.goto('http://127.0.0.1:3600/tools/world/view.html?span=4',{waitUntil:'load'});
await p.waitForFunction('window.__ready===true',{timeout:240000,polling:500});
await new Promise(r=>setTimeout(r,1500));
console.log(JSON.stringify(await p.evaluate('window.__stats')));
await p.screenshot({path:'../../docs/world-v5/terrain-test-4x4.jpg',type:'jpeg',quality:85});
console.log('errors:',errs.length?errs:'none'); await b.close(); process.exit(0);
