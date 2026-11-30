import {chromium} from 'playwright';
import {readFileSync,copyFileSync} from 'node:fs';

const sample=process.env.SAMPLE_VIDEO||'/tmp/mega-bezel-aac-source.mp4';
const size=Number(process.env.SIZE||512);
const seconds=Number(process.env.SECONDS||0.2);
if(![512,2048].includes(size)||seconds<=0)throw Error('Invalid export benchmark parameters');
if(readFileSync(sample).length<2000)throw Error('Synthetic source video was not generated');
// Headless Linux cannot reliably present a WebGPU canvas swapchain.
const headed=process.env.MEGA_BEZEL_HEADED==='1';
const gpuArgs=headed
 ? ['--enable-unsafe-webgpu','--enable-features=Vulkan','--use-angle=vulkan','--use-vulkan=swiftshader','--use-webgpu-adapter=swiftshader','--disable-vulkan-surface']
 : ['--enable-unsafe-webgpu','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-vulkan-surface'];
console.log('MEGA_BEZEL_TEST_BROWSER',headed?'headed-vulkan-swiftshader':'headless-swiftshader');
const browser=await chromium.launch({headless:!headed,args:gpuArgs});
try{
 const page=await browser.newPage({acceptDownloads:true});
 let translatorRequests=0;
 await page.route(/\/vendor\/(?:glslang|twgsl)[^/]*$/,route=>{translatorRequests++;return route.abort()});
 page.on('console',msg=>{if(/Mega Bezel|MEGA_BEZEL|slangfx:|Error/.test(msg.text()))console.log(msg.type(),msg.text())});
 page.on('crash',()=>console.error('MEGA_BEZEL_PAGE_CRASH'));
 page.on('pageerror',e=>console.error('Browser exception',e.stack));
 await page.goto('http://localhost:8765/web/demo/offline-mega-bezel.html?probe=1');
 await page.locator('#file').setInputFiles(sample);
 await page.waitForFunction(()=>!document.querySelector('#prepare').disabled,{},{timeout:30_000});
 await page.locator('#size').selectOption(String(size));
 await page.locator('#audio-mode').selectOption('video-only');
 await page.locator('#seconds').fill(String(seconds));
 await page.locator('#prepare').click();
 await page.waitForFunction(()=>!document.querySelector('#start').disabled||/Preparation failed:/.test(document.querySelector('#status').textContent),{},{timeout:720_000});
 const prepared=await page.locator('#status').textContent();
 if(!prepared.includes('Ready:')){await page.screenshot({path:'mega-bezel-failure-'+size+'.png'}).catch(()=>{});throw Error('Preparation failed: '+prepared);}
 const downloadPromise=page.waitForEvent('download',{timeout:900_000}).catch(error=>({downloadError:String(error)}));
 const startTime=Date.now();
 await page.locator('#start').click();
 await page.waitForFunction(()=>/MP4 finished:|Export stopped after/.test(document.querySelector('#status').textContent),{},{timeout:1_800_000});
 const status=await page.locator('#status').textContent();
 const count=Math.ceil(seconds*30);
 if(!status.includes('MP4 finished: '+count+' frames')){console.error('EXPORT_STATUS_FAILURE',status);await page.screenshot({path:'mega-bezel-failure-'+size+'.png'});throw Error('Video-only export did not finish: '+status);}
 const download=await downloadPromise;
 if(download.downloadError)throw Error('No downloadable file despite completion: '+download.downloadError+'; status='+status);
 if(!download.suggestedFilename().includes('VIDEO_ONLY'))throw Error('Not a silent export: '+download.suggestedFilename());
 const bytes=readFileSync(await download.path());
 const brand=bytes.subarray(4,12).toString('latin1');
 if(bytes.length<1024||!brand.includes('ftyp'))throw Error('Exported MP4 missing valid header, length '+bytes.length+' head '+brand);
 copyFileSync(await download.path(),'mega-bezel-video-only-'+size+'.mp4');
 if(translatorRequests!==0)throw Error('Runtime translator requested '+translatorRequests+' times');
 console.log('RUNTIME_TRANSLATORS_NOT_REQUESTED');
 console.log('OFFLINE_EXPORT_FILE_SAVED mega-bezel-video-only-'+size+'.mp4');
 console.log('VIDEO_ONLY_BENCHMARK',JSON.stringify({size,seconds,count,elapsedSeconds:(Date.now()-startTime)/1000,bytes:bytes.length,status,filename:download.suggestedFilename()}));
}finally{await browser.close();}
