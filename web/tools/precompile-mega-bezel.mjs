/* Deterministic build-time translation of original official Mega Bezel
 * SPIR-V → WGSL. Assets retain FULL WGSL and exact original reflection,
 * sampler and parameter metadata. Nothing is simplified/replaced.
 *
 * Usage from repository root after import-mega-bezel.sh:
 *   (cd web && npm ci)
 *   node web/tools/precompile-mega-bezel.mjs [output-directory]
 */
import {createRequire} from 'node:module';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {compileSlang} from '../src/compiler.js';
import {loadPreset} from '../src/slangp.js';

const repo=resolve(fileURLToPath(new URL('../../',import.meta.url)));
const output=resolve(process.argv[2]||join(repo,'web/demo/precompiled'));
const upstream='02bf134555c4595bd6b69be89feaff923da83754';
const revision=readFileSync(join(repo,'shaders/upstream/UPSTREAM_REVISION'),'utf8').trim();
if(revision!==upstream)throw Error('Pinned upstream revision mismatch: '+revision);
mkdirSync(output,{recursive:true});
const require=createRequire(import.meta.url);
const glslang=require('@webgpu/glslang/dist/node-devel/glslang.js')();
const twgsl=await require(join(repo,'web/vendor/twgsl.js'))(join(repo,'web/vendor/twgsl.wasm'));
const readFile=async path=>readFileSync(join(repo,path),'utf8');
const presetPath='shaders/upstream/bezel/Mega_Bezel/Presets/MBZ__3__STD.slangp';
const preset=await loadPreset(presetPath,readFile);
if(preset.passes.length!==30)throw Error('Expected 30 unmodified upstream STD passes, found '+preset.passes.length);
const modules={};let total=0;
for(let i=0;i<preset.passes.length;i++){
  const path=preset.passes[i].path;
  if(!path?.startsWith('shaders/upstream/'))throw Error('Unexpected pass path '+path);
  if(modules[path])continue;
  modules[path]={};
  for(const [variant,lod] of [['std',false],['lod',true]]){
    const mod=await compileSlang(await readFile(path),{
      path,readFile,glslang,twgsl,textureLodWorkaround:lod
    });
    if(mod.path!==path||!mod.vertWgsl.includes('@vertex')||!mod.fragWgsl.includes('@fragment'))
      throw Error('Compiled shader missing entry point '+path+' '+variant);
    const filename='pass-'+String(i).padStart(2,'0')+'-'+variant+'.json';
    const content=JSON.stringify(mod);
    writeFileSync(join(output,filename),content);
    const digest=createHash('sha256').update(content).digest('hex');
    modules[path][variant]={file:filename,sha256:digest,bytes:Buffer.byteLength(content)};
    total+=Buffer.byteLength(content);
    console.info('PRECOMPILED_STAGE',i,variant,filename,Math.round(Buffer.byteLength(content)/1024)+'KiB');
  }
}
const manifest={
  format:'slangfx-precompiled-WGSL-v1',upstream,preset:presetPath,
  passes:preset.passes.length,
  moduleCount:Object.keys(modules).length,modules
};
writeFileSync(join(output,'manifest.json'),JSON.stringify(manifest));
console.info('PRECOMPILED_MEGA_BEZEL_COMPLETE',manifest.passes,manifest.moduleCount,total,output);
