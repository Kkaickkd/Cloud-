/* اختبار ضغط: 200 مستخدم متزامن، طلبات مختلطة واقعية */
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';

const USERS = Number(process.env.LOAD_USERS || 200);
const PORT = 3211, BASE = `http://127.0.0.1:${PORT}`;
const dbFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(),'cw-load-')), 'load.db');
const server = spawn('node', ['server.js'], { cwd: new URL('..', import.meta.url).pathname,
  env: { ...process.env, PORT:String(PORT), DB_PATH:dbFile,
    OWNER_USERNAME:'owner', OWNER_PASSWORD:'owner-secret-123', ATTACK_COOLDOWN_MS:'0', REGISTER_LIMIT_PER_HOUR:'100000' },
  stdio: ['ignore','ignore','pipe'] });
server.stderr.on('data', d => process.stderr.write('[server] '+d));
const sleep = ms => new Promise(r=>setTimeout(r,ms));
async function waitHealth(){ for(let i=0;i<60;i++){ try{ const r=await fetch(BASE+'/api/health'); if(r.ok) return; }catch{} await sleep(200);} throw new Error('الخادم لم يعمل'); }

const latencies=[]; let errors=0, requests=0; const errSamples=[];
async function req(cookie, method, p, body){
  const t0=performance.now(); requests++;
  try{
    const r=await fetch(BASE+p,{method,headers:{'Content-Type':'application/json',Cookie:cookie},
      body:body?JSON.stringify(body):undefined});
    const data=await r.json().catch(()=>({}));
    latencies.push(performance.now()-t0);
    if(r.status>=400){ errors++; if(errSamples.length<5) errSamples.push(`${method} ${p} -> ${r.status} ${data.error||''}`); }
    return {status:r.status,data,cookie:r.headers.get('set-cookie')?.split(';')[0]||cookie};
  }catch(e){ errors++; latencies.push(performance.now()-t0);
    if(errSamples.length<5) errSamples.push(`${method} ${p} -> ${e.message}`); return {status:0,data:{},cookie}; }
}

try{
  await waitHealth();
  const t0=Date.now(); const phases=[]; let phaseStart=t0, phaseReq=0;
  const markPhase=name=>{const t=Date.now();phases.push(`${name}: ${((t-phaseStart)/1000).toFixed(1)}s / ${requests-phaseReq} طلب`);phaseStart=t;phaseReq=requests;};
  // تسجيل 200 مستخدم على دفعات متزامنة
  const sessions=[];
  for(let i=0;i<USERS;i+=50){
    const batch=await Promise.all(Array.from({length:Math.min(50,USERS-i)},(_,k)=>
      req('','POST','/api/register',{username:`load${i+k}`,password:'load-password-1'})));
    sessions.push(...batch.map(r=>r.cookie));
  }
  markPhase('تسجيل الحسابات (scrypt)');
  // إنشاء المدن بالتوازي
  await Promise.all(sessions.map((c,i)=>req(c,'POST','/api/city',{name:`مدينة ${i}`})));
  markPhase('إنشاء المدن');
  // جولتا طلبات مختلطة متزامنة بالكامل
  for(let round=0; round<2; round++){
    await Promise.all(sessions.map(async (c,i)=>{
      await req(c,'GET','/api/me');
      await req(c,'GET','/api/map?limit=20&sort=distance');
      if(round===0) await req(c,'POST','/api/messages',{body:`رسالة من اللاعب ${i}`});
      else await req(c,'GET','/api/messages/public?limit=20');
      if(i%4===0) await req(c,'POST','/api/city/train',{unit:'infantry',count:1});
    }));
  }
  markPhase('جولتا طلبات مختلطة');
  const totalSec=(Date.now()-t0)/1000;
  console.log('المراحل:', phases.join(' | '));
  latencies.sort((a,b)=>a-b);
  const pct=p=>latencies[Math.min(latencies.length-1,Math.floor(latencies.length*p))].toFixed(1);
  const health=await (await fetch(BASE+'/api/health')).json();
  console.log(`المستخدمون المتزامنون: ${USERS}`);
  console.log(`إجمالي الطلبات: ${requests} | ناجحة: ${requests-errors} | أخطاء: ${errors}`);
  console.log(`المدة الكلية: ${totalSec.toFixed(1)} ثانية | الإنتاجية: ${(requests/totalSec).toFixed(0)} طلب/ثانية`);
  console.log(`زمن الاستجابة ms: متوسط ${(latencies.reduce((a,b)=>a+b,0)/latencies.length).toFixed(1)} | p50 ${pct(.5)} | p95 ${pct(.95)} | p99 ${pct(.99)} | أقصى ${latencies[latencies.length-1].toFixed(1)}`);
  console.log(`حالة الخادم بعد الضغط: ${JSON.stringify(health)}`);
  if(errSamples.length) console.log('عينات أخطاء:', errSamples);
  if(errors>0) process.exitCode=1;
} finally { server.kill('SIGTERM'); }
