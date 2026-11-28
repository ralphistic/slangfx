import {readFile,access} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {loadPreset} from '../src/slangp.js';
const root='shaders/upstream/bezel/Mega_Bezel/Presets/';
for(const name of ['MBZ__5__POTATO','MBZ__3__STD']){
 const p=await loadPreset(root+name+'.slangp',f=>readFile(f,'utf8'));
 assert.ok(p.passes.length>0);
 for(const pass of p.passes){assert.ok(pass.path);await access(pass.path);}
 for(const tex of p.textures)await access(tex.path);
 console.log(name,p.passes.length,'passes',p.textures.length,'textures',p.params.length,'parameters');
}

import {flattenIncludes, preprocessSlang, isolateConflictingSamplerParameters, protectGlslComments} from '../src/preprocess.js';
import {dirnameOf} from '../src/slangp.js';
// Keep this pinned-upstream regression: synthetic GLSL alone missed some
// of Mega Bezel's large macro/conditional function definitions.
const shaderPath = 'shaders/upstream/bezel/Mega_Bezel/shaders/base/linearize-crt.slang';
const shader = await flattenIncludes(await readFile(shaderPath, 'utf8'), dirnameOf(shaderPath), p=>readFile(p,'utf8'));
const masked = protectGlslComments(shader).text;
const renamed = isolateConflictingSamplerParameters(masked);
const left = [...renamed.matchAll(/sampler2D\s+tex\b/g)];
assert.equal(left.length, 0, 'All live sampler2D tex arguments must be scope-isolated');
console.log('STD sampler-name isolation:', [...shader.matchAll(/sampler2D\s+tex\b/g)].length, 'original tex arguments,', left.length, 'remaining after scope isolation');
if (left.length) console.log('remaining examples:', left.slice(0,5).map(m=>renamed.slice(Math.max(0,m.index-130),m.index+160)));
const compiled = preprocessSlang(shader);
const bad = compiled.vertexGlsl.includes('vec2 tex_tex, tex_smp') || compiled.fragmentGlsl.includes('vec2 tex_tex, tex_smp');
assert.equal(bad, false, 'Real Mega Bezel helper UV coordinates must never be treated as texture/sampler pairs');
console.log('Actual upstream sampler-scope preprocessing passed');
