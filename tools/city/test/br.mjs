process.env.LD_LIBRARY_PATH='/home/user/lab/clib/lib';
import chromium from '@sparticuz/chromium'; import puppeteer from 'puppeteer-core';
export async function launch(vp={width:1280,height:800,deviceScaleFactor:1}){
  const executablePath=await chromium.executablePath();
  return puppeteer.launch({executablePath,headless:'shell',defaultViewport:vp,protocolTimeout:900000,
    args:['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist','--enable-webgl','--disable-dev-shm-usage','--hide-scrollbars','--mute-audio']});
}
