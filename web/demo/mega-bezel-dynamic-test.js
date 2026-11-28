// Real upstream Mega Bezel multi-frame reflection regression.
// No production exporter or shader source is modified by this test.
function decodeHalf(v) {
  const sign=(v&32768)?-1:1, e=(v>>10)&31, f=v&1023;
  if(!e)return sign*Math.pow(2,-14)*(f/1024);
  if(e===31)return f?NaN:sign*Infinity;
  return sign*Math.pow(2,e-15)*(1+f/1024);
}
function paintDynamicTest(ctx, variant) {
  const size=ctx.canvas.width;
  ctx.fillStyle='#202020';ctx.fillRect(0,0,size,size);
  ctx.fillStyle=variant?'#1637ff':'#f84509';
  ctx.fillRect(size/8,size/8,size*3/4,size*3/4);
  ctx.fillStyle=variant?'#02e7ff':'#ffdc16';
  ctx.fillRect(size/4,size/4,size/2,size/2);
}
async function sampleDynamicPasses(fx, passIds) {
  const rt=fx.layers[0].runtime,device=fx.device,encoder=device.createCommandEncoder(),copies=[];
  for(const id of passIds) {
    const ps=rt.passes[id];
    const bpp=ps.format==='rgba16float'?8:4,bytesPerRow=Math.ceil(ps.outW*bpp/256)*256;
    const buffer=device.createBuffer({size:bytesPerRow*ps.outH,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
    encoder.copyTextureToBuffer({texture:ps.outTex,mipLevel:0},{buffer,bytesPerRow,rowsPerImage:ps.outH},[ps.outW,ps.outH,1]);
    copies.push({id,ps,bpp,bytesPerRow,buffer});
  }
  device.queue.submit([encoder.finish()]);
  const out={};
  for(const {id,ps,bpp,bytesPerRow,buffer} of copies) {
    try {
      await buffer.mapAsync(GPUMapMode.READ);
      const dv=new DataView(buffer.getMappedRange());
      const samples=[],side=[];
      for(let gy=0;gy<64;gy++)for(let gx=0;gx<64;gx++) {
        const x=Math.min(ps.outW-1,Math.floor((gx+0.5)*ps.outW/64));
        const y=Math.min(ps.outH-1,Math.floor((gy+0.5)*ps.outH/64));
        const n=y*bytesPerRow+x*bpp;
        const rgb=bpp===8?
          [decodeHalf(dv.getUint16(n,true)),decodeHalf(dv.getUint16(n+2,true)),decodeHalf(dv.getUint16(n+4,true))]:
          [dv.getUint8(n)/255,dv.getUint8(n+1)/255,dv.getUint8(n+2)/255];
        samples.push(...rgb.map(v=>Number.isFinite(v)?Math.min(8,Math.max(-8,v)):0));
        if(gx<12||gx>=52||gy<12||gy>=52)side.push(samples.length/3-1);
      }
      out[id]={samples,side};
    } finally {try{buffer.unmap()}catch{}buffer.destroy();}
  }
  return out;
}
function reflectionDifference(a,b) {
  if(!a||!b||a.samples.length!==b.samples.length)throw Error('Incomparable pass snapshots');
  let total=0,sideTotal=0,significant=0,sideSignificant=0,max=0;
  for(let i=0;i<a.samples.length;i+=3) {
    let d=0;for(let c=0;c<3;c++)d+=Math.abs(a.samples[i+c]-b.samples[i+c]);
    d/=3;total+=d;
    if(d>0.015)significant++;
    if(d>max)max=d;
  }
  for(const p of a.side) {
    let d=0;for(let c=0;c<3;c++)d+=Math.abs(a.samples[p*3+c]-b.samples[p*3+c]);
    d/=3;sideTotal+=d;
    if(d>0.015)sideSignificant++;
  }
  return {mean:Number((total/(a.samples.length/3)).toFixed(5)),
    edgeMean:Number((sideTotal/a.side.length).toFixed(5)),
    changed:significant,edgeChanged:sideSignificant,max:Number(max.toFixed(5))};
}
export async function verifyDynamicReflection(fx,source,ctx) {
  // 25: official blurred mirror input; 28: official reflection shader;
  // 29: final composition. 4 and 5 establish whether the changed source
  // survives dedithering and the (disabled) startup-intro stage.
  const stages=[4,5,19,23,25,26,28,29];
  const render=async variant=>{
    paintDynamicTest(ctx,variant);
    fx.layers[0].runtime.frameCount=120;
    fx.render(source,4,true);
    await fx.device.queue.onSubmittedWorkDone();
    return sampleDynamicPasses(fx,stages);
  };
  const baseline=await render(0);
  const same=await render(0);
  const changed=await render(1);
  const report={};
  for(const id of stages){
    report[id]={same:reflectionDifference(baseline[id],same[id]),
      different:reflectionDifference(same[id],changed[id])};
    console.info('DYNAMIC_REFLECTION_PASS',id,JSON.stringify(report[id]));
  }
  const sourceChange=report[4].different.mean;
  if(sourceChange<0.05)throw Error('Dynamic test input did not change in first video stages');
  // The official mirror reflection and reflection-composite passes must
  // respond to screen content, not just to time or animation.
  const mirror=report[25],reflect=report[28];
  if(mirror.different.mean<=Math.max(0.001,mirror.same.mean*2))
    throw Error('Mirrored screen colour did not respond to input; '+JSON.stringify(mirror));
  if(reflect.different.edgeMean<=Math.max(0.001,reflect.same.edgeMean*2) ||
     reflect.different.edgeChanged<8)
    throw Error('Bezel edge reflection did not respond to input; '+JSON.stringify(reflect));
  console.info('DYNAMIC_REFLECTION_VERIFIED',JSON.stringify({
    mirrorChange:mirror.different.mean,
    reflectionEdgeChange:reflect.different.edgeMean,
    reflectionEdgeChangedSamples:reflect.different.edgeChanged,
    sameInputControl:reflect.same.edgeMean,
  }));
  return report;
}

export async function verifyVisibleBezel(fx,source,ctx) {
  // A deliberately smaller aperture leaves room for the original generated bezel.
  for(const [key,value] of Object.entries({HSM_NON_INTEGER_SCALE:65,HSM_REFLECT_GLOBAL_AMOUNT:100,HSM_BZL_WIDTH:180,HSM_BZL_HEIGHT:180})) {
    if(!fx.setParam(0,key,value))throw Error('Missing upstream control '+key);
  }
  const capture=async (variant,amount)=>{
    if(!fx.setParam(0,'HSM_REFLECT_GLOBAL_AMOUNT',amount))throw Error('Missing reflection amount');
    ctx.fillStyle=variant?'#0088ff':'#ff5500';ctx.fillRect(0,0,ctx.canvas.width,ctx.canvas.height);
    fx.render(source,120,true);
    const {pixels,width,height}=await fx.readPixels();
    const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
    canvas.getContext('2d').putImageData(new ImageData(pixels,width,height),0,0);
    document.body.append(canvas);
    return {pixels,width,height};
  };
  const off=await capture(0,0),warm=await capture(0,100),cool=await capture(1,100);
  let count=0,delta=0,change=0;
  // Compare outside the nominal 65% aperture, excluding its corners.
  for(let y=0;y<warm.height;y++)for(let x=0;x<warm.width;x++){
    const u=Math.abs((x+.5)/warm.width-.5),v=Math.abs((y+.5)/warm.height-.5);
    if(!(Math.max(u,v)>.35&&Math.max(u,v)<.46&&Math.min(u,v)<.22))continue;
    const k=(y*warm.width+x)*4;
    const d=[0,1,2].reduce((a,c)=>a+Math.abs(warm.pixels[k+c]-off.pixels[k+c]),0)/3;
    const e=[0,1,2].reduce((a,c)=>a+Math.abs(warm.pixels[k+c]-cool.pixels[k+c]),0)/3;
    count++;delta+=d;change+=e;
  }
  const report={count,reflectionOnOff:delta/count,warmCool:change/count};
  console.info('VISIBLE_BEZEL_PROBE',JSON.stringify(report));
  if(report.reflectionOnOff<1||report.warmCool<1)throw Error('Visible bezel reflection not established '+JSON.stringify(report));
  return report;
}
