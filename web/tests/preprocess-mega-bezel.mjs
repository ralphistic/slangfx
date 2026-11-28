import assert from 'node:assert/strict';
import { preprocessSlang, stripUnusedFragmentInputs } from '../src/preprocess.js';
import { filterActiveSamplers, flattenDeepWgslSums } from '../src/compiler.js';
import { uniformityFailureModulePath } from '../src/engine.js';

// Real GDV Mini failure: a fragment input at location 1 was declared but
// never read, and the vertex shader emitted only location 0.
const unused = '#version 450\nlayout(location = 0) in vec2 uv;\nlayout(location = 1) in float maskFade;\nlayout(location = 0) out vec4 color;\nvoid main(){color=vec4(uv,0.,1.);}';
const pruned = stripUnusedFragmentInputs(unused);
assert.doesNotMatch(pruned, /\bmaskFade\b/);
assert.match(pruned, /layout\(location = 0\) in vec2 uv;/);
const used = unused.replace('vec4(uv,0.,1.)','vec4(uv,maskFade,1.)');
assert.match(stripUnusedFragmentInputs(used), /in float maskFade;/);

// Actual STD layout: conditional aliases intentionally point to different
// resources at the same texture binding. The GLSL preprocessor, not the
// JS rewrite, must determine which one is selected.
const src = `#version 450
#pragma stage vertex
layout(location = 0) in vec4 Position;
layout(location = 0) out vec2 vTexCoord;
void main() { gl_Position=Position;vTexCoord=Position.xy; }
#pragma stage fragment
layout(location = 0) in vec2 vTexCoord;
layout(location = 0) out vec4 FragColor;
#ifdef LAYERS_OVER_CRT
layout(set = 0, binding = 15) uniform sampler2D BR_LayersOverCRTPassFeedback;
#define PassFeedback BR_LayersOverCRTPassFeedback
#else
layout(set = 0, binding = 15) uniform sampler2D BR_LayersUnderCRTPassFeedback;
#define PassFeedback BR_LayersUnderCRTPassFeedback
#endif
void main() { FragColor=texture(PassFeedback,vTexCoord); }
`;
const p = preprocessSlang(src);
assert.match(p.fragmentGlsl, /#define PassFeedback_tex BR_LayersOverCRTPassFeedback_tex/);
assert.match(p.fragmentGlsl, /#define PassFeedback_tex BR_LayersUnderCRTPassFeedback_tex/);
assert.match(p.fragmentGlsl, /#define PassFeedback_smp BR_LayersOverCRTPassFeedback_smp/);
assert.match(p.fragmentGlsl, /#define PassFeedback_smp BR_LayersUnderCRTPassFeedback_smp/);
assert.match(p.fragmentGlsl, /texture\(sampler2D\(PassFeedback_tex, PassFeedback_smp\),vTexCoord\)/);
assert.equal(p.samplers.length, 2);

const onlyOver = '@group(0) @binding(15) var BR_LayersOverCRTPassFeedback_tex : texture_2d<f32>;\n@group(2) @binding(0) var BR_LayersOverCRTPassFeedback_smp : sampler;';
const active = filterActiveSamplers(p.samplers, '', onlyOver);
assert.equal(active.length, 1);
assert.equal(active[0].name,'BR_LayersOverCRTPassFeedback');
assert.equal(active[0].texBinding,15);
assert.equal(active[0].smpBinding,0);
// A resource actually used by the vertex stage must also survive filtering.
assert.equal(filterActiveSamplers(p.samplers,onlyOver,'').length,1);
assert.equal(filterActiveSamplers(p.samplers,'','').length,0);
// Tint can suffix WGSL names when a private variable uses the original name.
assert.equal(filterActiveSamplers([{name:'Source',texBinding:1,smpBinding:0}], '', '@group(0) @binding(1) var Source_tex_1 : texture_2d<f32>;').length,1);
const qualified = preprocessSlang(`#version 450
#pragma stage vertex
void main(){ gl_Position=vec4(0.); }
#pragma stage fragment
layout(set=0,binding=1) uniform sampler2D Source;
layout(location=0) out vec4 FragColor;
vec4 getColor(const sampler2D tex, vec2 uv) { return texture(tex,uv); }
void main(){ FragColor=getColor(Source, vec2(.5)); }
`);
assert.match(qualified.fragmentGlsl, /vec4 getColor\(texture2D tex_tex, sampler tex_smp, vec2 uv\)/);
assert.match(qualified.fragmentGlsl, /getColor\(Source_tex, Source_smp, vec2\(\.5\)\)/);


// Mega Bezel upstream has sampler2D tex in blur helper functions, but a
// completely independent helper computes UVs in a local vec2 called tex.
// A file-wide sampler-name rewrite must never expand that vec2 into a pair.
const colliding = preprocessSlang(`#version 450
#pragma stage vertex
void main() { gl_Position = vec4(0.); }
#pragma stage fragment
layout(set = 0, binding = 1) uniform sampler2D Source;
layout(location = 0) out vec4 FragColor;
vec4 blurHelper(const sampler2D tex, vec2 uv) {
  return texture(tex, uv);
}
vec4 HHLP_GetBilinearTextureSample(sampler2D in_sampler, vec2 in_coord, vec4 in_size) {
  vec2 uv = in_coord * in_size.xy - 0.5;
  vec2 tex = (floor(uv) + 0.5) * in_size.zw;
  return textureLodOffset(in_sampler, tex, 0.0, ivec2(1, 0));
}
void main() { FragColor = blurHelper(Source, vec2(.5)); }
`);
assert.match(colliding.fragmentGlsl, /vec2 tex = \(floor\(uv\) \+ 0\.5\) \* in_size\.zw;/);
assert.match(colliding.fragmentGlsl, /textureLodOffset\(sampler2D\(in_sampler_tex, in_sampler_smp\), tex, 0\.0, ivec2\(1, 0\)\)/);
assert.doesNotMatch(colliding.fragmentGlsl, /vec2 tex_tex|tex_tex, tex_smp =/);
assert.match(colliding.fragmentGlsl, /blurHelper\(Source_tex, Source_smp, vec2\(\.5\)\)/);
assert.match(colliding.fragmentGlsl, /texture\(sampler2D\(slangfxSamplerArg\d+_tex, slangfxSamplerArg\d+_smp\), uv\)/);
// No collision: keep existing naming/rewriting stable.
assert.match(qualified.fragmentGlsl, /vec4 getColor\(texture2D tex_tex, sampler tex_smp, vec2 uv\)/);


// Real CRT Royale sources contain commented-out overloads of functions
// taking sampler2D tex. These must NOT create a live global sampler alias.
const commented = preprocessSlang(`#version 450
#pragma stage vertex
void main(){ gl_Position=vec4(0.); }
#pragma stage fragment
layout(location=0) out vec4 FragColor;
// inline vec4 unused(const sampler2D tex, vec2 uv) { return texture(tex,uv); }
/* vec4 alsoUnused(sampler2D tex, vec2 uv) { return texture(tex,uv); } */
vec4 actual(sampler2D in_sampler, vec2 uv){
  vec2 tex = uv;
  return textureLodOffset(in_sampler, tex, 0.0, ivec2(0,0));
}
layout(set=0,binding=1) uniform sampler2D Source;
void main(){ FragColor=actual(Source,vec2(.5)); }
`);
assert.match(commented.fragmentGlsl, /vec2 tex = uv;/);
assert.match(commented.fragmentGlsl, /textureLodOffset\(sampler2D\(in_sampler_tex, in_sampler_smp\), tex, 0\.0, ivec2\(0,0\)\)/);
assert.match(commented.fragmentGlsl, /\/\/ inline vec4 unused\(const sampler2D tex/);


// Tint can emit hundreds of left-nested additions when translating
// Mega Bezel's cache-info-all-params.slang. Flatten ONLY exact chains.
let chain = '0.0f';
for (let i = 0; i < 380; i++) chain = '(' + chain + ' + x_' + i + ')';
const longWGSL = 'var out_sum : f32;\n  out_sum = ' + chain + ';\n';
const flattened = flattenDeepWgslSums(longWGSL);
assert.equal((flattened.match(/out_sum = out_sum \+/g) || []).length, 380);
assert.match(flattened, /out_sum = 0\.0f;\n  out_sum = out_sum \+ x_0;/);
assert.match(flattened, /out_sum = out_sum \+ x_379;/);
assert.doesNotMatch(flattened, /\({80,}/);
assert.equal(flattenDeepWgslSums('out_sum = (a * (b + c));'), 'out_sum = (a * (b + c));');
// Preserve the exact outer-term order and the parentheses of compound terms.
let compound = '0.0f';
for (let i = 0; i < 100; i++) compound = '(' + compound + ' + (x_' + i + ' * 10.0f))';
assert.match(flattenDeepWgslSums('out_sum = '+compound+';'), /out_sum = out_sum \+ \(x_99 \* 10\.0f\);/);


// Only the offending shader may receive explicit-LOD substitution. The
// cache-info/FXAA error format includes the original pass path.
const cause = new Error("shaders/upstream/bezel/Mega_Bezel/shaders/base/cache-info-all-params.slang: WGSL rejected: 'textureSample' must only be called from uniform control flow");
assert.equal(uniformityFailureModulePath(cause), 'shaders/upstream/bezel/Mega_Bezel/shaders/base/cache-info-all-params.slang');
assert.equal(uniformityFailureModulePath(new Error("shaders/upstream/blurs/shaders/royale/blur9x9.slang pass 26: uniform control flow")), 'shaders/upstream/blurs/shaders/royale/blur9x9.slang');
assert.equal(uniformityFailureModulePath(new Error("shaders/upstream/foo.slang: sampler binding missing")), null);
assert.equal(uniformityFailureModulePath(new Error("uniform control flow (no owning shader identified)")), null);

console.log('Mega Bezel compiler compatibility tests passed');
