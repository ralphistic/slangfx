import assert from 'node:assert/strict';
import { preprocessSlang, stripUnusedFragmentInputs } from '../src/preprocess.js';
import { filterActiveSamplers } from '../src/compiler.js';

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
const src = \`#version 450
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
\`;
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
console.log('Mega Bezel compiler compatibility tests passed');
