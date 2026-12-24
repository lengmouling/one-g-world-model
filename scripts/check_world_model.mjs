// Compare every GPU geometry input and every sample used by the fixed +32 UI.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {restoreMesh,readClip} from '../assets/world-model/packed.js';
import {lastTick,playbackFrame} from '../assets/world-model/timing.js';
const dir=new URL('../assets/world-model/',import.meta.url);
const files=path=>readFileSync(new URL(path,dir));
const raw=path=>gunzipSync(files(path));
const bits=view=>Buffer.from(view.buffer,view.byteOffset,view.byteLength);
const packed=name=>Uint8Array.from(raw('packed-v1/'+name+'.bin')).buffer;
const meta=JSON.parse(files('complete/meta.json'));
let count=0,frames=0,bytes=0,after=0;
for(const [b,model] of Object.entries(meta)){
 const original=raw('data/'+b+'.bin');
 const restored=Buffer.from(restoreMesh(packed(b),model.parts));
 assert.ok(restored.equals(original),b+' mesh differs');
 let old=files('data/'+b+'.bin').length,cur=files('packed-v1/'+b+'.bin').length;
 for(const [name,m] of Object.entries(model.traces)){
  const path=(/-(dance1|gym2)$/.test(name)?'complete/':'data/')+name+'.bin';
  const full=raw(path),clip=readClip(packed(name),m);
  old+=files(path).length;cur+=files('packed-v1/'+name+'.bin').length;
  assert.ok(bits(clip.gt).equals(full.subarray(0,m.total*144)));
  for(let i=0;i<m.n;i++){
   const j=m.total*144+m.n*32*144+(i*32+31)*20;
   assert.ok(bits(clip.scores.subarray(i*5,i*5+5)).equals(full.subarray(j,j+20)));
  }
  for(const mode of ['trail','overlay']){
   for(let t=0;t<=lastTick(m,mode,32);t++){
    const p=playbackFrame({data:m,h:32,t,mode});
    for(const {step} of p.layers){
     for(const i of [p.source,Math.min(p.source+1,m.n-1)]){
      const offset=(m.total+i*32+step-1)*144;
      assert.ok(bits(clip.future(i,step)).equals(full.subarray(offset,offset+144)),name+' prediction differs');
     }
    }
    frames++;
   }
  }
  count++;
 }
 console.log(b,model.parts.length,'parts, original / packed bytes:',old,cur);
 bytes+=old;after+=cur;
}
console.log('PASS',count,'clips,',frames,'display frames. Total bytes',bytes,'=>',after);
