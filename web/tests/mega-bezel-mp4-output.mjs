import {chromium} from 'playwright';
import {writeFileSync} from 'node:fs';
const browser=await chromium.launch();
try {
 const page=await browser.newPage();
 await page.goto('http://localhost:8765/web/demo/offline-mega-bezel.html');
 const bytes=await page.evaluate(async()=>{
   const {openMp4Output}=await import('/web/demo/mega-bezel-mp4-output.js');
   const size=2048,output=await openMp4Output(size,'isolated-test.mp4');
   const canvas=document.createElement('canvas');canvas.width=canvas.height=size;
   const ctx=canvas.getContext('2d');
   let failure,count=0;
   const encoder=new VideoEncoder({output(chunk,meta){try{output.muxer.addVideoChunk(chunk,meta);count++;}catch(e){failure=e;}},error(e){failure=e;}});
   try{
     const config={codec:'avc1.640033',width:size,height:size,bitrate:20000000,framerate:30,latencyMode:'quality',avc:{format:'avc'}};
     encoder.configure(config);
     for(let i=0;i<6;i++){
       ctx.fillStyle=i%2?'red':'blue';ctx.fillRect(0,0,size,size);
       const frame=new VideoFrame(canvas,{timestamp:Math.round(i*1e6/30),duration:Math.round((i+1)*1e6/30)-Math.round(i*1e6/30)});
       try{encoder.encode(frame,{keyFrame:i===0});}finally{frame.close();}
     }
     await encoder.flush();if(failure)throw failure;if(count!==6)throw Error('Wrong encoded count '+count);
     const file=await output.finish();return Array.from(new Uint8Array(await file.arrayBuffer()));
   }finally{if(encoder.state!=='closed')encoder.close();}
 });
 writeFileSync('isolated-2048.mp4',Buffer.from(bytes));
 console.log('ISOLATED_MP4_FINALIZED',bytes.length);
}finally{await browser.close();}
