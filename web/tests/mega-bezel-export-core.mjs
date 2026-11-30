import assert from 'node:assert/strict';
import {makeFramePlan,containRect,getExportBitrate} from '../demo/mega-bezel-export-core.js';

const plan=makeFramePlan(3.5,3,30);
assert.equal(plan.count,90);
assert.equal(plan.sampleSec(0),0.5/30);
assert.equal(plan.sampleSec(89),89.5/30);
assert.equal(plan.timestampUs(0),0);
assert.equal(plan.timestampUs(90),3_000_000);
assert.equal(plan.durationUs(0),33333);
assert.equal(plan.durationUs(1),33334);
assert.equal(Array.from({length:plan.count},(_,i)=>plan.durationUs(i))
  .reduce((a,b)=>a+b,0),3_000_000);
assert.equal(makeFramePlan(1.4,0,30).count,42);
assert.equal(makeFramePlan(1.2,3,30).count,36);
assert.throws(()=>makeFramePlan(0,3,30));
assert.throws(()=>makeFramePlan(5,-1,30));
assert.throws(()=>makeFramePlan(5,0.01,30));
assert.throws(()=>makeFramePlan(5,5,24));
assert.throws(()=>plan.timestampUs(91),RangeError);
assert.throws(()=>plan.sampleSec(-1),RangeError);

assert.deepEqual(containRect(2000,2000,2048),{x:0,y:0,width:2048,height:2048});
assert.deepEqual(containRect(1920,1080,2048),{x:0,y:448,width:2048,height:1152});
assert.deepEqual(containRect(1080,1920,2048),{x:448,y:0,width:1152,height:2048});
assert.throws(()=>containRect(0,2,512));
assert.throws(()=>getExportBitrate(123));
assert.equal(getExportBitrate(2048),50_000_000);

const {readFileSync}=await import('node:fs');
const html=readFileSync(new URL('../demo/offline-mega-bezel.html',import.meta.url),'utf8');
const js=readFileSync(new URL('../demo/offline-mega-bezel.js',import.meta.url),'utf8');
assert.match(html,/VIDEO ONLY|video only|video only/i);
assert.doesNotMatch(html,/id="prepare"/);
assert.match(js,/await prepare\(\)/);
assert.match(js,/Preparing original Mega Bezel STD shader automatically/);
assert.match(js,/if\(busy\|\|!Number\.isFinite\(video\.duration\)\|\|video\.duration<=0\)return/);
assert.doesNotMatch(js,/startButton\.disabled=.*!fx/);
assert.match(js,/layer\.runtime\.frameCount=0/);
assert.match(js,/layer\.runtime\.feedbackCleared=false/);
assert.doesNotMatch(js,/await fx\.rebuild\(\)/);
assert.match(js,/HSM_INTRO_WHEN_TO_SHOW/);
assert.match(js,/HSM_REFLECT_GLOBAL_AMOUNT/);
assert.match(js,/new VideoFrame\(encodeCanvas/);
assert.match(js,/encoder\.flush\(\)/);
assert.match(js,/navigator\.wakeLock\.request\('screen'\)/);
assert.match(js,/await releaseScreenAwake\(\)/);
assert.match(js,/if\(i===0\|\|i%10===0\)setStatus/);
assert.match(js,/writer\.abort\(\)/);
assert.doesNotMatch(js,/\bimport\s*(?:\(|.*from)\s*['\"][^'\"]*(?:app-v5\.js|offline-v5\.html)/);

console.log('Mega Bezel offline exporter frame-planning and isolation tests passed');
