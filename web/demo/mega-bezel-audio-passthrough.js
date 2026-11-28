/**
 * Lossless compressed-AAC passthrough from the ORIGINAL input into a newly
 * rendered MP4. Only its video stream changes; audio packets are copied,
 * avoiding an unnecessary second lossy audio encode.
 *
 * Uses the modern Mediabunny demux/mux API. No audio decoding is needed, so
 * large input files are read via BlobSource ranges rather than fully decoded.
 */
export async function validateOriginalAudio(original, mediabunny=null) {
  const api=mediabunny??await import('https://cdn.jsdelivr.net/npm/mediabunny@1.64.0/+esm');
  const input=new api.Input({source:new api.BlobSource(original),formats:api.ALL_FORMATS});
  try {
    const track=await input.getPrimaryAudioTrack();
    if(!track)throw new Error('Original video has no audio track to preserve');
    const codec=await track.getCodec();
    if(codec!=='aac')throw new Error('Unsupported lossless passthrough codec: '+(codec||'unknown')+'. No frames rendered.');
    if(!await track.getDecoderConfig())throw new Error('Missing original audio codec configuration');
    return codec;
  } finally {input.dispose?.();}
}

export async function copyOriginalAacIntoRenderedMp4({
  original, rendered, writer, duration, onProgress=()=>{}, shouldCancel=()=>false,
  mediabunny=null,
}) {
  if(!(original instanceof Blob) || !(rendered instanceof Blob))
    throw new TypeError('Original and rendered media must be File/Blob objects');
  if(!writer || typeof writer.write!=='function')throw new TypeError('A writable output stream is required');
  if(!Number.isFinite(duration)||duration<=0)throw new Error('Invalid output duration');
  const api=mediabunny??await import('https://cdn.jsdelivr.net/npm/mediabunny@1.64.0/+esm');
  const {Input,BlobSource,MP4,ALL_FORMATS,Output,Mp4OutputFormat,
         StreamTarget,EncodedPacketSink,EncodedVideoPacketSource,
         EncodedAudioPacketSource}=api;
  const originalInput=new Input({source:new BlobSource(original),formats:ALL_FORMATS});
  const renderedInput=new Input({source:new BlobSource(rendered),formats:[MP4]});
  let output=null;
  try {
    const audioTrack=await originalInput.getPrimaryAudioTrack();
    if(!audioTrack)throw new Error('Original video has no audio track to preserve');
    const audioCodec=await audioTrack.getCodec();
    if(audioCodec!=='aac')throw new Error('Lossless audio passthrough supports AAC-in-MP4 only (found '+(audioCodec||'unknown')+'). Export aborted rather than degrading/dropping the soundtrack.');
    const videoTrack=await renderedInput.getPrimaryVideoTrack();
    if(!videoTrack)throw new Error('Rendered MP4 has no video track');
    const videoCodec=await videoTrack.getCodec();
    if(videoCodec!=='avc')throw new Error('Rendered video codec is not H.264/AVC: '+videoCodec);
    const videoConfig=await videoTrack.getDecoderConfig();
    const audioConfig=await audioTrack.getDecoderConfig();
    if(!videoConfig||!audioConfig)
      throw new Error('Required original codec configuration is missing');
    const videoPackets=new EncodedPacketSink(videoTrack);
    const audioPackets=new EncodedPacketSink(audioTrack);
    const vs=new EncodedVideoPacketSource('avc');
    const as=new EncodedAudioPacketSource('aac');
    output=new Output({
      format:new Mp4OutputFormat(),
      target:new StreamTarget(writer),
    });
    output.addVideoTrack(vs,{frameRate:30});
    output.addAudioTrack(as);
    await output.start();
    const vi=videoPackets.packets()[Symbol.asyncIterator]();
    const ai=audioPackets.packets()[Symbol.asyncIterator]();
    let vNext=await vi.next(),aNext=await ai.next();
    let vCount=0,aCount=0,lastAudio=-Infinity;
    try {
      // Interleave on the timeline without changing per-track decode order.
      while(!vNext.done || (!aNext.done && aNext.value.timestamp<duration)){
        if(shouldCancel())throw new Error('Cancelled while preserving original soundtrack');
        const vTime=vNext.done?Infinity:vNext.value.timestamp;
        const aTime=aNext.done||aNext.value.timestamp>=duration?Infinity:aNext.value.timestamp;
        if(vTime<=aTime) {
          await vs.add(vNext.value,vCount===0?{decoderConfig:videoConfig}:undefined);
          vCount++;
          vNext=await vi.next();
        } else {
          const packet=aNext.value;
          // AAC packet bytes stay bit-for-bit unchanged. Timestamp and packet
          // duration retain original decoder priming and timing when possible.
          await as.add(packet,aCount===0?{decoderConfig:audioConfig}:undefined);
          lastAudio=packet.timestamp;
          aCount++;
          aNext=await ai.next();
        }
        if((vCount+aCount)%60===0)onProgress({videoPackets:vCount,audioPackets:aCount});
      }
    } finally {
      await vi.return?.();
      await ai.return?.();
    }
    if(vCount<1||aCount<1)throw new Error('Output lacks video or preserved AAC samples');
    await output.finalize();
    onProgress({videoPackets:vCount,audioPackets:aCount,done:true});
    return {videoPackets:vCount,audioPackets:aCount,codec:'aac',lastAudioTimestamp:lastAudio};
  } catch(error) {
    if(output && output.state!=='finalized' && output.state!=='canceled')
      await output.cancel().catch(()=>{});
    throw error;
  } finally {
    originalInput.dispose?.();
    renderedInput.dispose?.();
  }
}
