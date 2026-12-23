// تشغيل منزلي سهل: يطبع رابط الشبكة المحلية لفتح اللعبة من جوالين على نفس الواي فاي
const os=require('node:os');
const port=process.env.PORT||3000;
const nets=os.networkInterfaces();
const ips=[];
for(const list of Object.values(nets))
  for(const net of list||[])
    if(net.family==='IPv4'&&!net.internal)ips.push(net.address);
console.log('\n🏙️ البقاء للأقوى — Survival of the Strongest');
console.log('على هذا الكمبيوتر:  http://localhost:'+port);
for(const ip of ips)
  console.log('من الجوال على نفس الواي فاي:  http://'+ip+':'+port);
console.log('\nأنشئ حسابًا لك وحسابًا لابنك، وكل واحد يبني دولته ويجرّب الحرب.');
console.log('ملاحظة: التثبيت الكامل كتطبيق PWA يحتاج HTTPS، أما التجربة المنزلية فتعمل بالمتصفح.\n');
require('./server.js');
