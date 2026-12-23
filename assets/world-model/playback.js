// A single active stream for the default camera. The same 50 Hz samples are
// used by the WebGL path, with a 3D pose midpoint between adjacent samples.
export function createStream(stage, asset, sync, finish, fallback) {
 const video=document.createElement('video');
 video.muted=true;video.playsInline=true;video.preload='auto';
 video.setAttribute('aria-hidden','true');
 video.style.cssText='position:absolute;inset:50% auto auto 50%;height:100%;width:auto;max-width:100%;object-fit:cover;transform:translate(-50%,-50%);pointer-events:none;opacity:0';
 stage.appendChild(video);
 let task,url,ready=false,running=false,token=0,raf=0,callback=0,stall=0;
 const stop=()=>{
  ++token;running=false;
  clearTimeout(stall);cancelAnimationFrame(raf);
  if(callback)video.cancelVideoFrameCallback(callback);
  video.pause();video.style.opacity='0';
 };
 const fail=()=>{
  ready=false;
  if(running){stop();fallback()}
 };
 function preload(name){
  stop();
  task?.abort();task=new AbortController();ready=false;
  const {signal}=task;
  video.removeAttribute('src');video.load();
  if(url)URL.revokeObjectURL(url);
  if(!video.canPlayType('video/mp4'))return;
  fetch(asset('cache/'+name+'.mp4'),{signal}).then(r=>{
   if(!r.ok)throw Error('Motion video unavailable');
   return r.blob();
  }).then(blob=>{
   if(signal.aborted)return;
   url=URL.createObjectURL(blob);
   video.onloadeddata=()=>{if(!signal.aborted)ready=true};
   video.src=url;
  }).catch(()=>{if(!signal.aborted)fail()});
 }
 video.onerror=fail;
 video.onended=()=>{if(running){running=false;finish()}};
 function start(t,speed){
  if(!ready)return false;
  stop();running=true;
  const serial=token;
  video.playbackRate=speed;
  const from=t/50;
  video.currentTime=from;
  const useFrames=typeof video.requestVideoFrameCallback==='function';
  let last=-1;
  const frame=(now,info)=>{
   if(serial!==token||!running)return;
   if(useFrames)callback=video.requestVideoFrameCallback(frame);
   else raf=requestAnimationFrame(frame);
   const time=info?.mediaTime??video.currentTime;
   if(video.seeking||time<from-.011||time<last||time>video.currentTime+.15)return;
   if(time===last)return;
   last=time;clearTimeout(stall);stall=setTimeout(fail,1600);
   video.style.opacity='1';sync(time);
  };
  stall=setTimeout(fail,1800);
  if(useFrames)callback=video.requestVideoFrameCallback(frame);
  else raf=requestAnimationFrame(frame);
  video.play().catch(()=>{if(serial===token)fail()});
  return true;
 }
 return {preload,start,stop,get playing(){return running},get ready(){return ready},
         speed(s){video.playbackRate=s},pause(){if(running){running=false;clearTimeout(stall);video.pause()}}};
}
