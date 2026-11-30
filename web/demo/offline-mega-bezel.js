/* Experimental Mega Bezel STD offline exporter.
 * This is deliberately isolated from app-v5.js / offline-v5.html.
 * The first prototype is VIDEO ONLY. Audio preservation is not implemented.
 */
import {openMp4Output} from './mega-bezel-mp4-output.js';
import {SlangFx} from '../src/index.js';
import {makeFramePlan,containRect,getExportBitrate} from './mega-bezel-export-core.js';
import {copyOriginalAacIntoRenderedMp4,validateOriginalAudio} from './mega-bezel-audio-passthrough.js';

const el = id => document.getElementById(id);
const video=el('video'),preview=el('preview'),fileInput=el('file');
const status=el('status'),progress=el('progress');
const prepareButton=el('prepare'),startButton=el('start'),cancelButton=el('cancel');
const sizeSelect=el('size'),secondsInput=el('seconds'),reflectionSelect=el('reflection');
const audioSelect=el('audio-mode'),saveButton=el('save-file');
let completedDownloadURL=null,completedDownloadName=null;
function saveCompletedMP4(){
 if(!completedDownloadURL)return;
 const a=document.createElement('a');a.href=completedDownloadURL;a.download=completedDownloadName;
 document.body.append(a);a.click();a.remove();
}
function clearCompletedMP4(){
 if(completedDownloadURL)URL.revokeObjectURL(completedDownloadURL);
 completedDownloadURL=completedDownloadName=null;
 saveButton.disabled=true;
}
saveButton.addEventListener('click',saveCompletedMP4);
const ROOT=new URL('../../',location.href);
const PRESET='shaders/upstream/bezel/Mega_Bezel/Presets/MBZ__3__STD.slangp';
let inputURL=null,fx=null,encodeCanvas=null,sourceCanvas=null,sourceContext=null,preparedSize=0,preparedStyle='';
let toolchainPromise=null,busy=false,cancelRequested=false,activeWriter=null,deviceLost=null;
let renderBackend='gpu-canvas';
// Request a screen wake lock on iPhone so a long shader export is not
// interrupted by ordinary display sleep. Denial is nonfatal.
let screenWakeLock=null;
async function holdScreenAwake(){
 if(!navigator.wakeLock||document.visibilityState!=='visible'||screenWakeLock)return;
 try{
   const lock=await navigator.wakeLock.request('screen');
   screenWakeLock=lock;
   lock.addEventListener('release',()=>{if(screenWakeLock===lock)screenWakeLock=null;});
 }catch(error){console.warn('MEGA_BEZEL_WAKE_LOCK_UNAVAILABLE',String(error));}
}
async function releaseScreenAwake(){
 const lock=screenWakeLock;
 screenWakeLock=null;
 if(lock)try{await lock.release();}catch{}
}
document.addEventListener('visibilitychange',()=>{
 if(document.visibilityState==='visible'&&busy&&!screenWakeLock)
   void holdScreenAwake();
});
const setStatus=message=>{status.textContent=message;console.info('[Mega Bezel export]',message);};
const delay=()=>new Promise(resolve=>setTimeout(resolve,0));
function updateButtons() {
 const hasVideo=Number.isFinite(video.duration)&&video.duration>0&&video.videoWidth>0;
 prepareButton.disabled=busy||!hasVideo;
 startButton.disabled=busy||!hasVideo||!fx||preparedSize!==Number(sizeSelect.value)||preparedStyle!==reflectionSelect.value;
 cancelButton.disabled=!busy;
 saveButton.disabled=!completedDownloadURL;
}
function drawCurrentFrame() {
 const size=sourceCanvas.width,rect=containRect(video.videoWidth,video.videoHeight,size);
 sourceContext.fillStyle='#000';
 sourceContext.fillRect(0,0,size,size);
 sourceContext.drawImage(video,rect.x,rect.y,rect.width,rect.height);
}
function seekTo(t) {
 if(Math.abs(video.currentTime-t)<0.000001&&video.readyState>=2&&!video.seeking)
   return Promise.resolve();
 return new Promise((resolve,reject)=>{
   let timeout;
   const clean=()=>{
     clearTimeout(timeout);
     video.removeEventListener('seeked',onReady);
     video.removeEventListener('error',onError);
   };
   const onReady=()=>{clean();resolve();};
   const onError=()=>{clean();reject(new Error('Source video could not seek to the requested frame'));};
   timeout=setTimeout(()=>{clean();reject(new Error('Timed out seeking source video'))},15000);
   video.addEventListener('seeked',onReady,{once:true});
   video.addEventListener('error',onError,{once:true});
   try{video.currentTime=t;}catch(error){clean();reject(error);}
 });
}
function checkAborted() {
 if(cancelRequested)throw new Error('Export cancelled');
 if(deviceLost)throw new Error('WebGPU device lost: '+deviceLost);
}
async function clearEngine() {
 const old=fx;
 fx=null;preparedSize=0;preparedStyle='';
 if(old)old.destroy();
 encodeCanvas?.remove();encodeCanvas=null;
 updateButtons();
}
async function configureOriginalReflection() {
 const params=[['HSM_INTRO_WHEN_TO_SHOW',0]];
 if(reflectionSelect.value==='visible'){
   params.push(['HSM_NON_INTEGER_SCALE',65],['HSM_BZL_WIDTH',180],['HSM_BZL_HEIGHT',180],['HSM_REFLECT_GLOBAL_AMOUNT',100]);
 }
 for(const [key,value] of params)if(fx.setParam(0,key,value)!==1)
   throw new Error('Missing original upstream Mega Bezel parameter '+key);
}
async function prepare() {
 if(busy)return;
 busy=true;cancelRequested=false;deviceLost=null;updateButtons();
 await holdScreenAwake();
 const oldTime=video.currentTime;
 try {
   if(!navigator.gpu)throw new Error('This browser does not expose WebGPU. Try an iOS/browser version that supports it.');
   const size=Number(sizeSelect.value);
   if(![512,1024,2048].includes(size))throw new Error('Unsupported output size');
   setStatus('Loading precompiled original Mega Bezel shaders…');
   const bundle=await (toolchainPromise??=fetch(new URL('web/generated/mega-bezel-std.json',ROOT)).then(r=>{if(!r.ok)throw Error('Precompiled shader bundle HTTP '+r.status);return r.json()}));
   if(bundle.version!==1||bundle.preset!==PRESET||!bundle.modules)throw Error('Invalid precompiled shader bundle');
   checkAborted();
   await clearEngine();
   sourceCanvas=document.createElement('canvas');
   sourceCanvas.width=sourceCanvas.height=size;
   sourceContext=sourceCanvas.getContext('2d',{alpha:false});
   preview.width=preview.height=size;
   const get=async path=>{
     const r=await fetch(new URL(path.replace(/^\/+/,''),ROOT));
     if(!r.ok)throw new Error('Cannot load shader file '+path+' (HTTP '+r.status+')');
     return r;
   };
   // Preserve the zero-readback GPU -> canvas -> VideoFrame path whenever
   // presentation is supported. SwiftShader CI may destroy the canvas device;
   // use original headless STD rendering only for such unsupported backends.
   const createAndRender=async backend=>{
     await clearEngine();
     deviceLost=null;
     encodeCanvas=document.createElement('canvas');
     encodeCanvas.width=encodeCanvas.height=size;
     if(backend==='gpu-canvas'){
       encodeCanvas.style.cssText='position:fixed;left:-10000px;top:0;pointer-events:none';
       document.body.appendChild(encodeCanvas);
     }
     globalThis.__slangfxMegaDebug=true;
     console.info('MEGA_BEZEL_PREP_STAGE','create-device',backend);
     fx=await SlangFx.create({
       canvas:backend==='gpu-canvas'?encodeCanvas:null,
       precompiledModules:bundle.modules,
       readFile:async path=>(await get(path)).text(),
       readImage:async path=>createImageBitmap(await (await get(path)).blob()),
     });
     const engine=fx;
     engine.device.lost.then(info=>{
       if(fx!==engine)return;
       deviceLost=info.message||info.reason||'unknown reason';
       console.error('[Mega Bezel lost GPU device]',deviceLost);
     }).catch(error=>console.error('[Mega Bezel lost GPU promise]',error));
     const max=fx.device.limits.maxTextureDimension2D;
     if(max<size)throw new Error('This GPU supports at most '+max+'px textures; '+size+'px requested');
     if(backend==='gpu-canvas'){
       console.info('MEGA_BEZEL_PREP_STAGE','canvas-preflight');
       const encoder=fx.device.createCommandEncoder();
       const pass=encoder.beginRenderPass({colorAttachments:[{
         view:fx.ctx.getCurrentTexture().createView(),
         loadOp:'clear',storeOp:'store',clearValue:{r:0,g:0,b:0,a:1}
       }]});
       pass.end();
       fx.device.queue.submit([encoder.finish()]);
       await fx.device.queue.onSubmittedWorkDone();
       checkAborted();
       console.info('MEGA_BEZEL_CANVAS_PREFLIGHT_OK');
     }
     setStatus('Preparing 30 precompiled official STD shader passes at '+size+' × '+size+'…');
     console.info('MEGA_BEZEL_PREP_STAGE','source-size');
     await fx.setSourceSize(size,size);
     console.info('MEGA_BEZEL_PREP_STAGE','add-layer');
     await fx.addLayer(PRESET);
     if(fx.layers[0]?.error||!fx.activeLayers.length)
       throw new Error('Shader failed: '+(fx.layers[0]?.error||'No active layer'));
     console.info('MEGA_BEZEL_PREP_STAGE','configure-reflection');
     await configureOriginalReflection();
     checkAborted();
     video.pause();
     await seekTo(Math.min(0.5/30,Math.max(0,video.duration-0.000001)));
     drawCurrentFrame();
     console.info('MEGA_BEZEL_PREP_STAGE','first-render');
     fx.render(sourceCanvas,0,true);
     console.info('MEGA_BEZEL_PREP_STAGE','queue-wait');
     await fx.device.queue.onSubmittedWorkDone();
     checkAborted();
     console.info('MEGA_BEZEL_PREP_STAGE','readback');
     return fx.readPixels();
   };
   // On Chromium SwiftShader, an attempted canvas swapchain can destroy the
   // native instance and poison subsequent external source uploads. Select
   // headless before attempting presentation on known software adapters.
   const adapterInfo=await navigator.gpu.requestAdapter({powerPreference:'high-performance'})
     .then(a=>a?.info).catch(()=>null);
   const softwareGpu=/swiftshader|llvmpipe|software/i.test([
     adapterInfo?.vendor,adapterInfo?.architecture,adapterInfo?.device,adapterInfo?.description
   ].join(' '));
   let result;
   if(softwareGpu){
     console.info('MEGA_BEZEL_SOFTWARE_GPU_HEADLESS',JSON.stringify(adapterInfo));
     result=await createAndRender('headless-readback');
     renderBackend='headless-readback';
   }else{
     try{
       result=await createAndRender('gpu-canvas');
       renderBackend='gpu-canvas';
     }catch(error){
       const lost=Boolean(deviceLost)||
         /valid external Instance reference|Device was destroyed|GPU device lost|GPUDevice.*lost|device is lost/i.test(String(error?.message||error));
       if(!lost||cancelRequested)throw error;
       console.warn('MEGA_BEZEL_GPU_CANVAS_UNAVAILABLE',String(error),'recovering on new headless GPU device');
       result=await createAndRender('headless-readback');
       renderBackend='headless-readback';
     }
   }
   const {pixels,width,height}=result;
   if(new URLSearchParams(location.search).has('probe')){
     const positions=[[0.25,0.25],[0.5,0.5],[0.75,0.75]];
     const stages=[0,4,5,18,23,25,28,29];
     const sampled=[];
     const encoder=fx.device.createCommandEncoder();
     const outBuffer=fx.device.createBuffer({
       size:stages.length*positions.length*256,
       usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ,
     });
     const runtime=fx.layers[0].runtime;
     for(const [si,stage] of stages.entries()){
       const pass=runtime.passes[stage];
       for(const [pi,[u,v]] of positions.entries()){
         encoder.copyTextureToBuffer(
           {texture:pass.outTex,origin:{x:Math.floor((pass.outW-1)*u),y:Math.floor((pass.outH-1)*v),z:0}},
           {buffer:outBuffer,offset:(si*positions.length+pi)*256,bytesPerRow:256},
           [1,1,1]);
       }
     }
     fx.device.queue.submit([encoder.finish()]);
     await outBuffer.mapAsync(GPUMapMode.READ);
     const view=new DataView(outBuffer.getMappedRange());
     const decodeHalf=x=>{
       const s=(x&0x8000)?-1:1,e=(x>>10)&31,f=x&1023;
       return s*(e===0?2**-14*(f/1024):e===31?(f?NaN:Infinity):2**(e-15)*(1+f/1024));
     };
     for(const [si,stage] of stages.entries()){
       const pass=runtime.passes[stage],values=[];
       for(let pi=0;pi<positions.length;pi++){
         const off=(si*positions.length+pi)*256;
         values.push(pass.format==='rgba16float'
           ? [0,2,4].map(n=>Number(decodeHalf(view.getUint16(off+n,true)).toFixed(3)))
           : [0,1,2].map(n=>view.getUint8(off+n)));
       }
       sampled.push({stage,format:pass.format,size:pass.outW+'x'+pass.outH,values});
     }
     outBuffer.unmap();outBuffer.destroy();
     const source=positions.map(([u,v])=>{
       const rgba=sourceContext.getImageData(Math.floor((size-1)*u),Math.floor((size-1)*v),1,1).data;
       return Array.from(rgba.slice(0,3));
     });
     const final=positions.map(([u,v])=>{
       const i=(Math.floor((height-1)*v)*width+Math.floor((width-1)*u))*4;
       return Array.from(pixels.slice(i,i+3));
     });
     console.info('MEGA_BEZEL_PASS_TRACE',JSON.stringify({size,source,stages:sampled,final}));
   }
   preview.getContext('2d').putImageData(new ImageData(pixels,width,height),0,0);
   if(!pixels.some((v,i)=>i%4!==3&&v!==0))throw new Error('Shader returned a black/empty image');
   preparedSize=size;preparedStyle=reflectionSelect.value;
   setStatus('Ready: '+size+' × '+size+', 30 FPS. '+(renderBackend==='gpu-canvas'?'Direct GPU encoding.':'Compatibility readback is slower on this browser.')+'\nOriginal AAC preservation available.');
 }catch(error){
   console.error('[Mega Bezel shader preparation error]',error?.stack||error);
   setStatus('Preparation failed: '+(error.message||String(error)));
   await clearEngine();
 }finally {
   try{await seekTo(Math.min(oldTime,video.duration-0.000001));}catch{}
   busy=false;await releaseScreenAwake();updateButtons();
 }
}
async function chooseEncoding(size) {
 const bitrate=getExportBitrate(size);
 const candidates=['avc1.640033','avc1.4D4033','avc1.420033'];
 for(const codec of candidates){
   const config={codec,width:size,height:size,bitrate,framerate:30,latencyMode:'quality',avc:{format:'avc'}};
   try{if((await VideoEncoder.isConfigSupported(config)).supported)return config;}catch{}
 }
 throw new Error('H.264 encoding at '+size+' × '+size+' is not supported on this device');
}
async function exportMP4() {
 if(busy||!fx||!Number.isFinite(video.duration))return;
 busy=true;cancelRequested=false;clearCompletedMP4();updateButtons();
 await holdScreenAwake();
 progress.value=0;
 let encoder=null,writer=null,opfs=null,handle=null,filename=null,writeQueue=Promise.resolve();
 let failure=null,encodedCount=0,completed=0;
 const previousTime=video.currentTime;
 try {
   if(!globalThis.VideoEncoder||!globalThis.VideoFrame)
     throw new Error('Browser does not support the WebCodecs video encoder');
   if(!navigator.storage?.getDirectory)
     throw new Error('Browser does not support disk-backed OPFS exports');
   if(preparedSize!==Number(sizeSelect.value)||preparedStyle!==reflectionSelect.value)
     throw new Error('Shader settings changed; prepare the shader again');
   const plan=makeFramePlan(video.duration,Number(secondsInput.value),30);
   const size=preparedSize;
   const preserveAudio=audioSelect.value==='preserve';
   if(preserveAudio&&!fileInput.files?.[0])throw new Error('Missing original media file needed for audio passthrough');
   if(preserveAudio){setStatus('Validating original audio before rendering…');await validateOriginalAudio(fileInput.files[0]);}
   const timings={rebuild:0,seek:0,draw:0,gpuReadback:0,encode:0,write:0,flush:0,audio:0};
   const started=performance.now();
   let tick=performance.now();
   progress.max=plan.count;
   setStatus('Checking H.264 encoder and disk-backed output…');
   const config=await chooseEncoding(size);
   filename='mega-bezel-'+Date.now()+'.mp4';
   const output=await openMp4Output(size,filename);
   ({root:opfs,handle,writer}=output);
   activeWriter=writer;
   const {muxer}=output;
   encoder=new VideoEncoder({
     output(chunk,meta){try{muxer.addVideoChunk(chunk,meta);encodedCount++;}catch(e){failure=e;}},
     error(error){failure=error;},
   });
   encoder.configure(config);
   video.pause();
   setStatus('Resetting Mega Bezel frame history…');
   // Reset frame counters and feedback clear flags without rebuilding pipelines.
   tick=performance.now();await fx.device.queue.onSubmittedWorkDone();
   for(const layer of fx.activeLayers){layer.runtime.frameCount=0;layer.runtime.feedbackCleared=false;}
   timings.rebuild+=performance.now()-tick;
   if(fx.layers[0]?.error)throw new Error('Shader rebuild failed: '+fx.layers[0].error);
   await configureOriginalReflection();
   for(let i=0;i<plan.count;i++){
     checkAborted();
     if(failure)throw failure;
     const time=plan.sampleSec(i);
     if(i===0||i%10===0)setStatus('Seeking and rendering frame '+(i+1)+' / '+plan.count);
     tick=performance.now();await seekTo(time);timings.seek+=performance.now()-tick;
     checkAborted();
     tick=performance.now();drawCurrentFrame();timings.draw+=performance.now()-tick;
     tick=performance.now();fx.render(sourceCanvas,i/30,true);
     await fx.device.queue.onSubmittedWorkDone();timings.gpuReadback+=performance.now()-tick;
     checkAborted();tick=performance.now();
     if(renderBackend==='headless-readback'){
       const {pixels,width,height}=await fx.readPixels();
       encodeCanvas.getContext('2d',{alpha:false}).putImageData(new ImageData(pixels,width,height),0,0);
     }
     const frame=new VideoFrame(encodeCanvas,{
       timestamp:plan.timestampUs(i),duration:plan.durationUs(i),
     });
     try{encoder.encode(frame,{keyFrame:i%60===0});}finally{frame.close();}
     if(encoder.encodeQueueSize>3)await encoder.flush();
     timings.encode+=performance.now()-tick;tick=performance.now();await output.drain();timings.write+=performance.now()-tick;
     if(failure)throw failure;
     completed=i+1;
     progress.value=completed;
     if(completed%10===0||completed===plan.count){const report=Object.entries(timings).map(([k,v])=>k+' '+(v/1000).toFixed(2)+'s').join(', ');setStatus('Rendered '+completed+'/'+plan.count+' frames in '+((performance.now()-started)/1000).toFixed(1)+'s\n'+report);console.info('MEGA_BEZEL_PROFILE',JSON.stringify({completed,...timings}));}
     if(i%3===0)await delay();
   }
   setStatus('Finishing MP4: '+completed+' / '+plan.count+' frames…');
   tick=performance.now();await encoder.flush();timings.flush+=performance.now()-tick;
   if(failure)throw failure;
   if(encodedCount!==plan.count)throw new Error('Encoded frame count mismatch '+encodedCount+' / '+plan.count);
   setStatus('Finalizing disk-backed MP4…');
   let file=await output.finish();
   writer=null;activeWriter=null;
   if(file.size<1024)throw new Error('The rendered MP4 is unexpectedly small');
   let soundLabel='VIDEO_ONLY';
   if(preserveAudio){
     checkAborted();
     setStatus('Preserving original AAC audio packets without re-encoding…');
     const audioName='mega-bezel-aac-'+Date.now()+'.mp4';
     const audioHandle=await opfs.getFileHandle(audioName,{create:true});
     const audioWriter=await audioHandle.createWritable();
     try{
       tick=performance.now();const audioResult=await copyOriginalAacIntoRenderedMp4({
         original:fileInput.files[0],rendered:file,writer:audioWriter,
         duration:plan.count/30,
         shouldCancel:()=>cancelRequested,
         onProgress:p=>{if(p.done)setStatus('Original AAC audio preserved: '+p.audioPackets+' packets');},
       });
       file=await audioHandle.getFile();
       if(file.size<1024)throw new Error('Audio-preserving MP4 is unexpectedly small');
       timings.audio+=performance.now()-tick;soundLabel='ORIGINAL_AAC';
       console.info('ORIGINAL_AAC_PRESERVED',JSON.stringify(audioResult));
     }catch(error){
       await audioWriter.abort().catch(()=>{});
       await opfs.removeEntry(audioName).catch(()=>{});
       throw error;
     }
     await opfs.removeEntry(filename).catch(()=>{});
   }
   completedDownloadURL=URL.createObjectURL(file);
   completedDownloadName='Mega_Bezel_STD_'+size+'x'+size+'_30fps_'+soundLabel+'.mp4';
   saveButton.disabled=false;
   // Desktop browser auto-download remains for CI. iPhone users may tap the
   // Save finished MP4 button after asynchronous export to regain user gesture.
   saveCompletedMP4();
   setStatus('MP4 finished: '+encodedCount+' frames, '+size+' × '+size+', 30 FPS ('+(file.size/1048576).toFixed(1)+' MiB).\n'+(preserveAudio?'Original AAC soundtrack copied without recompression.':'VIDEO ONLY — no soundtrack.')+' Tap Save finished MP4 if the download does not begin.\n'+Object.entries(timings).map(([k,v])=>k+' '+(v/1000).toFixed(2)+'s').join(', '));
 }catch(error){
   console.error('MEGA_BEZEL_EXPORT_EXCEPTION',error?.stack||error);
   setStatus('Export stopped after '+completed+' frames: '+(error.message||String(error)));
 }finally{
   if(encoder&&encoder.state!=='closed')encoder.close();
   if(writer) {
     await writeQueue.catch(()=>{});
     await writer.abort().catch(()=>{});
     if(opfs&&filename)await opfs.removeEntry(filename).catch(()=>{});
   }
   activeWriter=null;
   try{if(!cancelRequested)await seekTo(Math.min(previousTime,video.duration-0.000001));}catch{}
   busy=false;cancelRequested=false;await releaseScreenAwake();updateButtons();
 }
}
fileInput.addEventListener('change',async()=>{
 if(busy)return;
 clearCompletedMP4();
 const file=fileInput.files?.[0];
 if(!file)return;
 await clearEngine();
 if(inputURL)URL.revokeObjectURL(inputURL);
 inputURL=URL.createObjectURL(file);
 video.pause();
 video.src=inputURL;
 setStatus('Reading source video information…');
 try {
   await new Promise((resolve,reject)=>{
     video.onloadedmetadata=resolve;
     video.onerror=()=>reject(new Error('Could not decode/open the supplied video'));
   });
   if(!Number.isFinite(video.duration)||video.duration<=0)throw new Error('This video has no finite timeline');
   setStatus(file.name+': '+video.videoWidth+' × '+video.videoHeight+', '+video.duration.toFixed(2)+' seconds. Ready to prepare CRT.');
 }catch(error){setStatus(error.message||String(error));}
 updateButtons();
});
sizeSelect.addEventListener('change',updateButtons);
reflectionSelect.addEventListener('change',updateButtons);
audioSelect.addEventListener('change',updateButtons);
prepareButton.addEventListener('click',prepare);
startButton.addEventListener('click',exportMP4);
cancelButton.addEventListener('click',()=>{cancelRequested=true;setStatus('Cancelling after current GPU/encoding operation…');});
updateButtons();
