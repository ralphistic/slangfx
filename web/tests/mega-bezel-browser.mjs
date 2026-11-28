import {chromium} from 'playwright';
const browser=await chromium.launch({args:['--enable-unsafe-webgpu','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-vulkan-surface']});
try{
const page=await browser.newPage();
page.on('console',m=>console.log(m.type(),m.text()));
page.on('pageerror',e=>console.log(e.stack));
await page.goto('http://localhost:8765/web/demo/mega-bezel-smoke.html');
await page.waitForFunction(()=>window.done===true,{},{timeout:240000});
const results=await page.evaluate(()=>window.results);
console.log(JSON.stringify(results,null,2));
await page.screenshot({path:'mega-bezel-smoke.png',fullPage:true});
if(!results.length||results.some(r=>!r.ok))process.exitCode=1;
}finally{await browser.close()}
