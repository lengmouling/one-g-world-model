// Lossless transport for the original geometry. Each part is encoded separately.
// Restore the original IEEE 754 words and triangle order before computing normals.
export function restoreMesh(buffer,parts){
 const input=new Uint8Array(buffer);
 const output=buffer.slice(0);
 function restore(dst,start,channels){
  const n=dst.length, stride=n/channels, wide=dst.BYTES_PER_ELEMENT===4;
  for(let c=0;c<channels;c++){
   let bits=0,j=start+c*stride;
   for(let i=c;i<n;i+=channels,j++){
    let z=input[j]|input[j+n]<<8;
    if(wide)z|=input[j+2*n]<<16|input[j+3*n]<<24;
    bits=(bits+((z>>>1)^-(z&1)))|0;
    dst[i]=bits;
   }
  }
 }
 for(const {off,n,idx,indexBytes} of parts){
  restore(new Uint32Array(output,off,n*3),off,3);
  const start=off+n*12, Index=indexBytes===2?Uint16Array:Uint32Array;
  restore(new Index(output,start,idx),start,1);
 }
 return output;
}

// Both views use the same four predicted poses and the +32 error channels.
export function readClip(buffer,meta){
 const {total,n}=meta;
 if(buffer.byteLength!==4*(total*36+n*(4*36+5)))throw Error('Unexpected motion data size');
 const gt=new Float32Array(buffer,0,total*36);
 const pred=new Float32Array(buffer,gt.byteLength,n*4*36);
 const scores=new Float32Array(buffer,gt.byteLength+pred.byteLength,n*5);
 return {gt,pred,scores,
  truth(t){return gt.subarray(t*36,(t+1)*36)},
  future(t,h){
   if(h<8||h>32||h%8)throw RangeError('Missing prediction horizon');
   const i=(4*t+h/8-1)*36;
   return pred.subarray(i,i+36);
  }
 };
}
