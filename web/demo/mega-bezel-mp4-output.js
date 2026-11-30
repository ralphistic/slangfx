export async function openMp4Output(size, filename) {
 const {Muxer,StreamTarget}=await import('https://cdn.jsdelivr.net/npm/mp4-muxer@5.2.2/+esm');
 const root=await navigator.storage.getDirectory();
 const handle=await root.getFileHandle(filename,{create:true});
 // Do not open a writable stream during a potentially hour-long GPU render.
 // In particular a short 2048px clip can produce no muxer chunks until
 // finalize, leaving an eager stream idle for 15+ minutes on software GPUs.
 let actualWriter=null,queue=Promise.resolve(),failure=null;
 const started=performance.now();
 const ensureWriter=async()=>{
   if(!actualWriter){
     actualWriter=await handle.createWritable({keepExistingData:true});
     console.info('MEGA_BEZEL_OPFS_STREAM_OPENED_AFTER_MS',Math.round(performance.now()-started));
   }
   return actualWriter;
 };
 // Preserve the external abort contract used by the offline exporter.
 const writer={abort:async()=>{if(actualWriter)await actualWriter.abort();}};
 const target=new StreamTarget({chunked:true,chunkSize:1024*1024,onData(data,position){
   const bytes=data.slice();
   queue=queue.then(async()=>(await ensureWriter()).write({type:'write',position,data:bytes})).catch(e=>{failure=e;});
 }});
 const muxer=new Muxer({target,video:{codec:'avc',width:size,height:size,frameRate:30},fastStart:false});
 return {root,handle,writer,muxer,async drain(){await queue;if(failure)throw failure;},
 async finish(){muxer.finalize();await this.drain();await (await ensureWriter()).close();return await (await root.getFileHandle(filename)).getFile();}};
}
