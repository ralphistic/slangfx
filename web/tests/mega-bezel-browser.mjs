import {chromium} from 'playwright';
const browser=await chromium.launch({args:['--enable-unsafe-webgpu','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-vulkan-surface']});
try{
const page=await browser.newPage();
page.on('console',m=>console.log(m.type(),m.text()));
page.on('pageerror',e=>console.log(e.stack));
const selected=process.env.PRESET;
const target='http://localhost:8765/web/demo/mega-bezel-smoke.html'+(selected ? '?preset='+encodeURIComponent(selected) : '');
await page.goto(target);
try {
  await page.waitForFunction(()=>window.done===true,{},{timeout:600000});
} catch (error) {
  console.error('Partial results:', await page.evaluate(()=>window.results).catch(()=>null));
  await page.screenshot({path:'mega-bezel-smoke.png',fullPage:true,timeout:15000}).catch(()=>{});
  throw error;
}
const results=await page.evaluate(()=>window.results);
console.log(JSON.stringify(results,null,2));
await page.screenshot({path:'mega-bezel-smoke.png',fullPage:true});
if(!results.length||results.some(r=>!r.ok))process.exitCode=1;
}finally{await browser.close()}
