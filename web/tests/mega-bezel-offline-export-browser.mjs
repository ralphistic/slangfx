import {chromium} from 'playwright';
import {readFileSync,copyFileSync} from 'node:fs';

const sample=process.env.SAMPLE_VIDEO||'/tmp/mega-bezel-aac-source.mp4';
if(readFileSync(sample).length<2000)throw Error('Synthetic source video was not generated');
const browser=await chromium.launch({args:['--enable-unsafe-webgpu','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-vulkan-surface']});
try{
 const page=await browser.newPage({acceptDownloads:true});
 let translatorRequests=0;
 await page.route(/\/vendor\/(?:glslang|twgsl)[^/]*$/,route=>{translatorRequests++;return route.abort()});
 page.on('console',msg=>{if(/Mega Bezel export|slangfx:|Error/.test(msg.text()))console.log(msg.type(),msg.text())});
 page.on('pageerror',e=>console.error('Browser exception',e.stack));
 await page.goto('http://localhost:8765/web/demo/offline-mega-bezel.html');
 await page.locator('#file').setInputFiles(sample);
 await page.waitForFunction(()=>!document.querySelector('#prepare').disabled,{},{timeout:30_000});
 await page.locator('#seconds').fill('0.2');
 await page.locator('#prepare').click();
 await page.waitForFunction(()=>!document.querySelector('#start').disabled||/Preparation failed:/.test(document.querySelector('#status').textContent),{},{timeout:720_000});
 const prepared=await page.locator('#status').textContent();
 if(!prepared.includes('Ready:'))throw Error('Preparation failed: '+prepared);
 const downloadPromise=page.waitForEvent('download',{timeout:360_000});
 await page.locator('#start').click();
 await page.waitForFunction(()=>/MP4 finished:|Export stopped after/.test(document.querySelector('#status').textContent),{},{timeout:360_000});
 const status=await page.locator('#status').textContent();
 if(!status.includes('Original AAC soundtrack copied without recompression'))throw Error('AAC passthrough not reported: '+status);
 if(!status.includes('MP4 finished: 6 frames'))throw Error('Video-only export did not finish all six frames: '+status);
 const download=await downloadPromise;
 if(!download.suggestedFilename().includes('ORIGINAL_AAC'))throw Error('Not the preserved-audio download: '+download.suggestedFilename());
 const bytes=readFileSync(await download.path());
 const brand=bytes.subarray(4,12).toString('latin1');
 if(bytes.length<1024||!brand.includes('ftyp'))throw Error('Exported MP4 missing valid header, length '+bytes.length+' head '+brand);
 copyFileSync(await download.path(),'mega-bezel-test-6frames.mp4');
 if(translatorRequests!==0)throw Error('Runtime translator requested '+translatorRequests+' times');
 console.log('RUNTIME_TRANSLATORS_NOT_REQUESTED');
 console.log('OFFLINE_EXPORT_FILE_SAVED mega-bezel-test-6frames.mp4');
 console.log('OFFLINE_EXPORT_VERIFIED',JSON.stringify({bytes:bytes.length,status,filename:download.suggestedFilename()}));
}finally{await browser.close();}
