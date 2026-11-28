import assert from 'node:assert/strict';
import { loadPreset, parsePreset } from '../src/slangp.js';
const files = {
 'root/main.slangp': '#reference "base/base.slangp"\n#reference "params/override.params"\nGAIN = 3',
 'root/base/base.slangp': 'shaders = 1\nshader0 = shaders/a.slang\ntextures = LUT\nLUT = images/lut.png\nparameters = GAIN\nGAIN = 1',
 'root/params/override.params': 'GAIN = 2\nEXTRA = 4',
 'cycle.slangp': '#reference "cycle.slangp"',
 'plain.slangp': 'shaders = 1\nshader0 = a.slang\nparameters = GAIN\nGAIN = 1'
};
const read = async p => { if (!(p in files)) throw new Error('Missing '+p); return files[p]; };
const p = await loadPreset('root/main.slangp',read);
assert.equal(p.passes[0].path,'root/base/shaders/a.slang');
assert.equal(p.textures[0].path,'root/base/images/lut.png');
assert.equal(p.params.find(x=>x.name==='GAIN').value,3);
assert.equal(p.params.find(x=>x.name==='EXTRA').value,4);
await assert.rejects(loadPreset('cycle.slangp',read),/cycle/);
const plain = await loadPreset('plain.slangp',read);
assert.deepEqual(plain.passes,parsePreset(files['plain.slangp']).passes);
console.log('Preset reference tests passed');
