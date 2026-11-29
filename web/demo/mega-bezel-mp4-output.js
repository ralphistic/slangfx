export async function openMp4Output(size, filename) {
 const {Muxer,StreamTarget}=await import('https://cdn.jsdelivr.net/npm/mp4-muxer@5.2.2/+esm');
 const root=await navigator.storage.getDirectory();
 const handle=await root.getFileHandle(filename,{create:true});
 const writer=await handle.createWritable();
 let queue=Promise.resolve(),failure=null;
 const target=new StreamTarget({chunked:true,chunkSize:1024*1024,onData(data,position){
   const bytes=data.slice();
   queue=queue.then(()=>writer.write({type:'write',position,data:bytes})).catch(e=>{failure=e;});
 }});
 const muxer=new Muxer({target,video:{codec:'avc',width:size,height:size,frameRate:30},fastStart:false});
 return {root,handle,writer,muxer,async drain(){await queue;if(failure)throw failure;},
 async finish(){muxer.finalize();await this.drain();await writer.close();return await handle.getFile();}};
}
