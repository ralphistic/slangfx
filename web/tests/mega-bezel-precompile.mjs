import {chromium} from 'playwright';
import {writeFileSync,mkdirSync} from 'node:fs';
const browser=await chromium.launch({args:['--enable-unsafe-webgpu','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-vulkan-surface']});
try {
 const page=await browser.newPage();
 page.on('console',m=>console.log(m.type(),m.text()));
 await page.goto('http://localhost:8765/web/demo/mega-bezel-precompile.html');
 const bundle=await page.evaluate(async()=>{
   const {loadToolchain,compileSlang}=await import('../src/index.js');
   const {loadPreset}=await import('../src/slangp.js');
   const root=new URL('../../',location.href);
   const readFile=async p=>{const r=await fetch(new URL(p,root));if(!r.ok)throw Error(p+': '+r.status);return r.text()};
   const tc=await loadToolchain();
   const modules={};
   const preset='shaders/upstream/bezel/Mega_Bezel/Presets/MBZ__3__STD.slangp';
   const parsed=await loadPreset(preset,readFile);
   for(const path of new Set(parsed.passes.map(p=>p.path))){
     const src=await readFile(path);
     for(const lod of [false,true]){
       const key=path+'|'+(lod?'lod':'std');
       try{modules[key]=await compileSlang(src,{path,readFile,...tc,textureLodWorkaround:lod});}
       catch(e){if(!lod)throw e;console.warn('Optional LOD variant unavailable',key,String(e));}
       console.log('PRECOMPILE',key);
     }
   }
   return {version:1,preset,modules};
 });
 mkdirSync('web/generated',{recursive:true});
 writeFileSync('web/generated/mega-bezel-std.json',JSON.stringify(bundle));
 console.log('PRECOMPILED_BUNDLE',Object.keys(bundle.modules).length);
}finally{await browser.close()}
