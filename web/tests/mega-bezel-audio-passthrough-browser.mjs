import {chromium} from 'playwright';
import {readFileSync,copyFileSync} from 'node:fs';
const browser=await chromium.launch({args:['--enable-unsafe-webgpu','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-vulkan-surface']});
try{
 const page=await browser.newPage({acceptDownloads:true});
 page.on('console',msg=>console.log('browser',msg.type(),msg.text()));
 page.on('pageerror',e=>console.error('browser page error',e.stack));
 await page.goto('http://localhost:8765/web/demo/offline-mega-bezel.html');
 await page.evaluate(()=>{
   const x=document.createElement('input');x.type='file';x.id='audio-original-fixture';document.body.append(x);
   const y=document.createElement('input');y.type='file';y.id='audio-rendered-fixture';document.body.append(y);
 });
 await page.locator('#audio-original-fixture').setInputFiles('/tmp/mb-audio-original.mp4');
 await page.locator('#audio-rendered-fixture').setInputFiles('/tmp/mb-video-only.mp4');
 const downloadPromise=page.waitForEvent('download',{timeout:120_000});
 const result=await page.evaluate(async()=>{
   const {copyOriginalAacIntoRenderedMp4}=await import('./mega-bezel-audio-passthrough.js');
   const original=document.getElementById('audio-original-fixture').files[0];
   const rendered=document.getElementById('audio-rendered-fixture').files[0];
   const root=await navigator.storage.getDirectory();
   const handle=await root.getFileHandle('mb-audio-passthrough-check.mp4',{create:true});
   const writer=await handle.createWritable();
   const data=await copyOriginalAacIntoRenderedMp4({original,rendered,writer,duration:0.4});
   try{await writer.close();}catch(e){console.log('writer already closed',String(e))}
   const file=await handle.getFile();
   if(file.size<1000)throw Error('Empty remuxed MP4');
   const url=URL.createObjectURL(file);
   const a=document.createElement('a');
   a.href=url;a.download='mega-bezel-passthrough-test.mp4';a.click();
   return {data,size:file.size};
 });
 const d=await downloadPromise;
 copyFileSync(await d.path(),'mega-bezel-passthrough-test.mp4');
 console.log('AUDIO_PASSTHROUGH_BROWSER_OK',JSON.stringify(result));
} finally {await browser.close();}
