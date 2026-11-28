/* Validated, immutable, build-time compiled official Mega Bezel WGSL.
 * Safari never runs glslang.wasm or Tint/twgsl.wasm on this path.
 */
export async function loadPrecompiledMegaBezel({
  baseUrl=new URL('./precompiled/',import.meta.url),
  fetchAsset=fetch,
}={}) {
  const base=new URL(baseUrl,import.meta.url);
  const response=await fetchAsset(new URL('manifest.json',base));
  if(!response.ok)throw Error('Precompiled shader manifest unavailable (HTTP '+response.status+')');
  const manifest=await response.json();
  if(manifest.format!=='slangfx-precompiled-WGSL-v1' ||
     manifest.upstream!=='02bf134555c4595bd6b69be89feaff923da83754' ||
     manifest.preset!=='shaders/upstream/bezel/Mega_Bezel/Presets/MBZ__3__STD.slangp' ||
     manifest.passes!==30 ||
     manifest.moduleCount<1)
    throw Error('Incompatible original Mega Bezel precompiled shader manifest');
  const results=new Map();
  async function resolveModule(path,{textureLodWorkaround=false}={}){
    const variant=textureLodWorkaround?'lod':'std';
    const key=path+'|'+variant;
    const info=manifest.modules?.[path]?.[variant];
    if(!info || !/^pass-\d\d-(?:std|lod)\.json$/.test(info.file))
      throw Error('Missing precompiled original Mega Bezel shader '+key);
    if(!results.has(key))results.set(key,(async()=>{
      const response=await fetchAsset(new URL(info.file,base));
      if(!response.ok)throw Error('Cannot fetch precompiled '+key+': HTTP '+response.status);
      const content=await response.text();
      if(new TextEncoder().encode(content).length!==info.bytes)
        throw Error('Precompiled shader size mismatch '+key);
      const data=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(content));
      const sha=[...new Uint8Array(data)].map(v=>v.toString(16).padStart(2,'0')).join('');
      if(sha!==info.sha256)throw Error('Precompiled shader SHA256 mismatch '+key);
      const mod=JSON.parse(content);
      if(mod.path!==path || !mod.vertWgsl?.includes('@vertex') ||
         !mod.fragWgsl?.includes('@fragment') || !Array.isArray(mod.samplers) ||
         !Array.isArray(mod.params))
        throw Error('Invalid original shader reflection metadata '+key);
      return mod;
    })());
    return results.get(key);
  }
  return {manifest,resolveModule};
}
