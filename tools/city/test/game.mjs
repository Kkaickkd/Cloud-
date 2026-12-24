// drives the real game (server + UI) in headless Chromium: node game.mjs <dir> <tag> <w> <h> <mobile> [quality]
process.on('exit',()=>{try{globalThis.__srv?.kill('SIGKILL')}catch(e){}});
import {launch} from './br.mjs';import {spawn} from 'node:child_process';import {rmSync} from 'node:fs';
const [,,dir,tag,W,H,mob,q]=process.argv,PORT=3300;for(const s of['','-wal','-shm'])rmSync(`/tmp/t_${tag}.db`+s,{force:true});
const srv=spawn('node',['server.js'],{cwd:dir,env:{...process.env,LD_LIBRARY_PATH:'',PORT,DB_PATH:`/tmp/t_${tag}.db`,OWNER_USERNAME:'walid',OWNER_PASSWORD:'owner-secret-123',ALLOW_DEV_CODES:'1',BUILD_TIME_SCALE:process.env.BTS||'1'}});globalThis.__srv=srv;srv.stderr.on('data',d=>{if(!/Experimental|trace-warn/.test(d))process.stderr.write(d)});
await new Promise(r=>setTimeout(r,1500));const b=await launch({width:+W,height:+H,deviceScaleFactor:1,isMobile:mob==='1',hasTouch:mob==='1'});const p=await b.newPage();let bad=0;
p.on('console',m=>{const t=m.text();if(['error','warn','warning'].includes(m.type())&&!/GPU stall|swiftshader/i.test(t)){bad++;console.log('C',m.type(),t.slice(0,300),m.location()?.url||'')}});p.on('pageerror',e=>{bad++;console.log('E',e.message.slice(0,300))});p.on('requestfailed',r=>console.log('RF',r.url(),r.failure()?.errorText));p.on('response',r=>{if(r.status()>=400)console.log('HTTP',r.status(),r.url())});
const U=`http://127.0.0.1:${PORT}/`;await p.goto(U,{waitUntil:'domcontentloaded'});
const api=(u,b)=>p.evaluate(async(u,b)=>{const r=await fetch(u,{method:b?'POST':'GET',headers:{'Content-Type':'application/json'},body:b?JSON.stringify(b):undefined});return [r.status,await r.json()]},u,b);
console.log('login',(await api(process.env.PLAYER?'/api/register':'/api/login',process.env.PLAYER?{username:process.env.PLAYER,password:'password-t1'}:{username:'walid',password:'owner-secret-123'}))[0],'city',(await api('/api/city',{name:'عاصمة الصقر',color:'#2471a3'}))[0]);
if(q)await p.evaluate(q=>localStorage.setItem('cw_quality',q),q);
await p.reload({waitUntil:'domcontentloaded'});await new Promise(r=>setTimeout(r,2500));await p.evaluate(()=>document.getElementById('loginBtn')?.click());
const t0=Date.now();await p.waitForFunction('window.City3D&&City3D.getCityStats&&City3D.getCityStats().loaded',{timeout:240000,polling:500}).catch(e=>console.log('WAIT',e.message));console.log('loaded ms',Date.now()-t0);
export const stats=()=>p.evaluate(()=>{const s=City3D.getCityStats();delete s.hits;return s});console.log(JSON.stringify(await stats()));
await p.evaluate(()=>window.scrollTo(0,Math.max(0,document.getElementById('panorama').getBoundingClientRect().top+scrollY-70)));await new Promise(r=>setTimeout(r,2500));
export const shot=async n=>{await p.screenshot({path:`shots/${tag}_${n}.jpg`,type:'jpeg',quality:88});};
const cdp=await p.createCDPSession();export const tap=async(x,y)=>{const a=cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});const b=cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await Promise.all([a,b]);};
export {p,b,srv,api,cdp,stats as st};export const sleep=ms=>new Promise(r=>setTimeout(r,ms));export const end=async()=>{console.log('console problems',bad);await b.close();srv.kill();process.exit(0)};
if(process.argv[1].endsWith('game.mjs')){await shot('a');const r=await p.evaluate(()=>{const r=document.querySelector('#panorama canvas').getBoundingClientRect();return[r.left+r.width/2,r.top+r.height*.36,r.width,r.height]});console.log(r);
if(mob==='1')await tap(r[0],r[1]);else await p.mouse.click(r[0],r[1]);await sleep(6000);console.log('sel',(await stats()).selected);await shot('b');await end();}
