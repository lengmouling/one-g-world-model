// Fractional samples are display-only. Never mix world coordinates between
// robots, between clips or between prediction horizons.
export function blendPose(a,b,f,out) {
 if(!f||a===b)return a;
 for(let i=0;i<36;i++)out[i]=a[i]+(b[i]-a[i])*f;
 let d=0;
 for(let i=3;i<7;i++)d+=a[i]*b[i];
 const sign=d<0?-1:1;
 const angle=Math.acos(Math.min(Math.abs(d),1));
 const denom=Math.sin(angle);
 const x=angle<.001?1-f:Math.sin((1-f)*angle)/denom;
 const y=angle<.001?f:Math.sin(f*angle)/denom;
 for(let i=3;i<7;i++)out[i]=x*a[i]+sign*y*b[i];
 return out;
}

// Low-pass only the camera path. No filtering of the robot, predictions or errors.
export function followPath(data,h,mode) {
 const trail=mode==='trail', n=data.n+(trail?h:0);
 const raw=new Float32Array(n*2), path=new Float32Array(n*2);
 for(let t=0;t<n;t++){
  const a=data.truth(trail?t:t+h), b=trail?data.future(Math.min(t,data.n-1),h):a;
  raw[2*t]=(a[0]+b[0])/2;raw[2*t+1]=(a[1]+b[1])/2;
 }
 for(let t=0;t<n;t++){
  let norm=0;
  for(let j=-6;j<=6;j++){
   const k=Math.max(0,Math.min(t+j,n-1)), w=Math.exp(-j*j/8);
   path[2*t]+=w*raw[2*k];path[2*t+1]+=w*raw[2*k+1];norm+=w;
  }
  path[2*t]/=norm;path[2*t+1]/=norm;
 }
 return path;
}
