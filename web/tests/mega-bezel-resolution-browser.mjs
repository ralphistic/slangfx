import {chromium} from 'playwright';
const size=Number(process.env.SIZE||1024);
if(![1024,2048].includes(size))throw Error('Invalid high-resolution smoke size');
const browser=await chromium.launch({args:['--enable-unsafe-webgpu','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-vulkan-surface']});
try {
  const page=await browser.newPage({viewport:{width:Math.max(1150,size+70),height:Math.max(850,size+80)}});
  page.on('console',msg=>{
    const m=msg.text();
    if(/MEGA_BEZEL_SMOKE_SIZE|rendered|FINAL_CENTER_CHROMA|INTRO_DISABLED_FOR_OFFLINE|ERROR|error slangfx/.test(m))
      console.log(msg.type(),m);
  });
  page.on('pageerror',e=>console.error('Page error',e.stack));
  const url='http://localhost:8765/web/demo/mega-bezel-smoke.html?preset=MBZ__3__STD&size='+size+'&fast=1';
  await page.goto(url);
  await page.waitForFunction(()=>window.done===true,{},{timeout:1_200_000});
  const result=await page.evaluate(()=>window.results);
  console.log('HIGH_RESOLUTION_RESULT',size,JSON.stringify(result));
  if(result.length!==1||!result[0].ok)throw Error('High-resolution STD failed: '+JSON.stringify(result));
  const canvas=page.locator('canvas').first();
  const dimensions=await canvas.evaluate(c=>({w:c.width,h:c.height}));
  if(dimensions.w!==size||dimensions.h!==size)throw Error('Unexpected render dimensions '+JSON.stringify(dimensions));
  await canvas.screenshot({path:'mega-bezel-'+size+'.png',timeout:120_000});
  console.log('HIGH_RESOLUTION_VERIFIED',size,size+'x'+size);
} finally {
  await browser.close();
}
