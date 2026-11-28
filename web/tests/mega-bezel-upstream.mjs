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
