import {blendPose,followPath} from './motion.js';
import {createStream} from './playback.js?v=preload1';
import {lastTick, playbackFrame} from './timing.js';

export async function mount(root,INDEX,asset,isEnglish){
const host=root.host;
const tr=(zh,en)=>isEnglish()?en:zh;
const strings={
 '机器人平台':'Robot platform','仿真真值':'Simulation','模型预测':'Prediction','显示模式':'View',
 '同帧叠合':'Overlay','多步残影':'Forecast trail','动作场景':'Motion','步':'steps',
 '三维运动对照':'3D comparison','拖动旋转，滚轮或双指缩放':'Drag to orbit. Click, then scroll to zoom.',
 '重置视角':'Reset view','放大视口':'Expand','还原视口':'Restore','正视':'Front','侧视':'Side','跟随':'Follow',
 '相机方向':'Camera','载入机器人与轨迹…':'Loading motion…','预测误差':'Prediction error','误差指标':'Metric',
 '全身平均位置误差':'Mean body position','骨盆位置误差':'Pelvis position','关节平均角度误差':'Mean joint angle',
 '双踝位置误差':'Ankle position','双腕位置误差':'Wrist position','预测误差随时间的变化':'Prediction error over time',
 '平均值':'Mean','95 分位':'95th percentile','上一帧（←）':'Previous frame (←)','上一帧':'Previous frame',
 '播放（空格）':'Play (Space)','播放':'Play','下一帧（→）':'Next frame (→)','下一帧':'Next frame',
 '回放时间轴':'Timeline','播放速度':'Speed','转身迈步':'Turn & walk','迪斯科侧步':'Disco step',
 '侧身舒展':'Side stretch','机械舞':'Robot dance','举臂欢呼':'Cheer'
};
const localize = zh => tr(zh,strings[zh] || zh);
const labels=[];
for(const el of root.querySelectorAll('section *')){
 for(const node of el.childNodes){
  if(node.nodeType!==3)continue;
  const source=node.textContent, zh=source.trim();
  if(Object.hasOwn(strings,zh)) labels.push(()=>node.textContent=source.replace(zh,localize(zh)));
 }
 for(const name of ['title','aria-label']){
  const zh=el.getAttribute(name);
  if(zh&&strings[zh])labels.push(()=>el.setAttribute(name,localize(zh)));
 }
}
function updateLocale(){
 labels.forEach(fn=>fn());
 if(!state.data)return;
 setScenes(state.b,state.clip);
 const full=$('lab').classList.contains('max');
 $('expandView').title=localize(full?'还原视口':'放大视口');
 $('expandView').setAttribute('aria-label',$('expandView').title);
 updatePlay(state.running);draw()
}
function updatePlay(run){
 const btn=$('toggle');
 btn.innerHTML=icon(run?'pause':'play');
 const label=run?tr('暂停','Pause'):tr('播放','Play');
 btn.title=label+tr('（空格）',' (Space)');btn.setAttribute('aria-label',label);
}
const $=id=>root.getElementById(id), T=window.THREE, clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const V=T.Vector3,Q=T.Quaternion;
function mark(selector,attr,value){
 root.querySelectorAll(selector).forEach(b=>b.setAttribute("aria-pressed",String(b.dataset[attr]===String(value))));
}
const modelCache=new Map(), motionCache=new Map();
const requests=new Map();
async function unpack(name,priority='high'){
 if(!requests.has(name)){
  const promise=fetch(asset((/-(dance1|gym2)$/.test(name)?'complete/':'data/')+name+'.bin'),{priority}).then(response=>{
   if(!response.ok) throw Error(name+' '+response.status);
   return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  }).finally(()=>requests.delete(name));
  requests.set(name,promise);
 }
 return requests.get(name);
}
// Pose layout: pelvis xyz (m), wxyz, 29 canonical joint angles (rad).
async function track(id,b,priority='high'){
 if(motionCache.has(id))return motionCache.get(id);
 const m=INDEX[b].traces[id],n=m.n,buf=await unpack(id,priority);
 if(buf.byteLength!==4*(m.total*36+n*32*41))throw Error("轨迹长度与索引不一致");
 const gt=new Float32Array(buf,0,m.total*36),pred=new Float32Array(buf,m.total*36*4,n*32*36);
 const scores=new Float32Array(buf,(m.total+n*32)*36*4,n*32*5);
 const data={...m,id,gt,pred,scores,truth(t){return gt.subarray(t*36,(t+1)*36)},future(t,h){const i=(32*t+h-1)*36;return pred.subarray(i,i+36)}};
 // Match the fixed camera in the cached clip, centered over the whole path.
 data.center=[0,1].map(axis=>{
  let lo=Infinity,hi=-Infinity;
  for(let i=axis;i<gt.length;i+=36){lo=Math.min(lo,gt[i]);hi=Math.max(hi,gt[i])}
  return (lo+hi)/2;
 });
 motionCache.set(id,data);return data;
}
const scene=new T.Scene(), rigScene=new T.Scene(), camera=new T.PerspectiveCamera(31,1,.015,75);
camera.up.set(0,0,1);
// Orbit theta is clockwise. Project the displayed pelvis's local +X onto the floor.
const offsets={front:0,side:Math.PI/2,angle:Math.PI/4};
function heading(p){
 const [, , ,w,x,y,z]=p;
 return Math.atan2(2*(w*z+x*y),1-2*(y*y+z*z));
}
const view={preset:null,theta:Math.PI/4,el:.145,zoom:1,follow:false,x:0,y:0};
let renderer, target, screenScene, screenCamera, screenMat, floor, W=0,H=0,dpr=1;
// Composite lit geometry once per pose, with an independent depth buffer per time.
const shade=new T.MeshPhongMaterial({color:0x0997ff,specular:0x286996,shininess:14,emissive:0x001647,side:T.DoubleSide});
const ortho=new T.OrthographicCamera(-1,1,1,-1,.01,100);
ortho.up.set(0,0,1);
const DEFAULT_ZOOM = .85;
function init3D(){
 const canvas=$('viewport');
 renderer=new T.WebGLRenderer({canvas,antialias:true,powerPreference:'high-performance',alpha:false});
 renderer.autoClear=false;renderer.setClearColor(0xf9fbff,1);
 rigScene.add(new T.AmbientLight(0xd2e8ff,.71));
 const sun=new T.DirectionalLight(0xe9faff,2.75);sun.position.set(2,-4,9);rigScene.add(sun);
 const backLight=new T.DirectionalLight(0xb9eaff,2.3);backLight.position.set(1,4,5);rigScene.add(backLight);
 floor=new T.Mesh(new T.PlaneGeometry(110,110),new T.ShaderMaterial({
  uniforms:{center:{value:new V()},foot1:{value:new V()},foot2:{value:new V()},scale:{value:1},trail:{value:0},num:{value:0},feet:{value:Array.from({length:20},()=>new V())}},
  vertexShader:'varying vec3 p;void main(){p=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}',
  fragmentShader:`varying vec3 p;
    uniform vec3 center,foot1,foot2;uniform float scale,trail;uniform int num;uniform vec3 feet[20];
    float grid(float spacing){
     vec2 uv=p.xy/spacing;
     vec2 pixels=fwidth(uv);
     vec2 lines=abs(fract(uv+.5)-.5)/max(pixels,vec2(.00001));
     return 1.-smoothstep(.08,1.,min(lines.x,lines.y));
    }
    float shadow(vec2 v,vec2 s){vec2 d=v/s;return exp(-dot(d,d));}
    float foot(vec3 f){
     vec2 a=p.xy-f.xy-vec2(.046*scale,0.);
     float h=clamp((f.z-.04*scale)*6.,0.,1.);
     return (.16*shadow(a,vec2(.162,.081)*scale)+.16*shadow(a,vec2(.105,.043)*scale))*(1.-h);
    }
    void main(){
     vec2 d=p.xy-center.xy;
     float fade=1.-smoothstep(.42,5.,length(d));
     vec3 white=vec3(.977,.985,1.);
     vec3 c=mix(white,vec3(.915,.935,.96),fade*.88);
     c-=vec3(.09,.077,.06)*(.18*grid(1.)+.72*grid(.25))*fade;
     float s=.115*shadow(d+vec2(.125,-.045),vec2(.48,.29)*scale);
     s+=foot(foot1)+foot(foot2);
     if(trail>.5){
      c=mix(vec3(1.),c,.65);
      for(int i=0;i<20;i++){
       if(i>=num)break;
       vec2 gap=p.xy-feet[i].xy;
       s+=feet[i].z*(.045*shadow(gap,vec2(.27,.16)*scale)+.10*shadow(gap,vec2(.113,.06)*scale));
      }
      s=min(s,.40);
     }
     gl_FragColor=vec4(c-vec3(1.04,.96,.83)*s,1.);
    }`}));
 scene.add(floor);
 target=new T.WebGLRenderTarget(1,1,{depthBuffer:true,magFilter:T.LinearFilter,minFilter:T.LinearFilter});
 target.samples=renderer.capabilities.isWebGL2?Math.min(renderer.capabilities.maxSamples,2):0;
 screenScene=new T.Scene();screenCamera=new T.OrthographicCamera(-1,1,1,-1,0,2);
 screenMat=new T.ShaderMaterial({
  transparent:true,depthWrite:false,depthTest:false,
  uniforms:{image:{value:target.texture},strength:{value:1}},
  vertexShader:'varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}',
  fragmentShader:`varying vec2 v;uniform sampler2D image;uniform float strength;
    void main(){
      vec4 c=texture2D(image,v);
      if(c.a<.001)discard;
      vec3 rgb=clamp(c.rgb/c.a,0.,1.);
      gl_FragColor=vec4(mix(12.92*rgb,1.055*pow(rgb,vec3(1./2.4))-.055,step(vec3(.0031308),rgb)),strength*c.a);
    }`});
 screenScene.add(new T.Mesh(new T.PlaneGeometry(2,2),screenMat));
 canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();play(false);message(tr('3D 上下文中断，等待恢复…','Restoring 3D view…'))});
 canvas.addEventListener('webglcontextrestored',()=>{message('');draw()});
}
// Reuse the exported MuJoCo color and the same lighting equation as the video.
function surface(rgba){
 return new T.ShaderMaterial({
  side:T.DoubleSide,
  uniforms:{baseRGBA:{value:new T.Vector4(...rgba)}},
  vertexShader:`
   varying vec3 N;
   void main(){
    N=mat3(modelMatrix)*normal;
    gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
   }`,
  fragmentShader:`
   varying vec3 N;
   uniform vec4 baseRGBA;
   void main(){
    vec3 eye=normalize(vec3(viewMatrix[0][2],viewMatrix[1][2],viewMatrix[2][2]));
    vec3 n=normalize(N);
    if(dot(n,eye)<0.)n=-n;
    vec3 light=normalize(vec3(-.6,-.25,.86)+eye*.45);
    float d=clamp(.48+.49*max(0.,dot(n,light))+.14*n.z+.1*dot(n,eye),.31,1.07);
    float shine=.26*pow(max(0.,dot(n,normalize(eye+light))),25.)+.09*pow(1.-max(dot(n,eye),0.),3.);
    gl_FragColor=vec4(baseRGBA.rgb*d+vec3(shine),baseRGBA.a);
   }`
 });
}
function getModel(b,priority='high'){
 if(!modelCache.has(b)){
  modelCache.set(b,buildModel(b,priority).catch(error=>{modelCache.delete(b);throw error}));
 }
 return modelCache.get(b);
}
async function buildModel(b,priority){
 let buf=await unpack(b,priority),meta=INDEX[b],root=new T.Group(),ghost=new T.Group();
 const nodes=meta.nodes.map(n=>({...n,pos:new V(...n.p),base:new Q(...n.q),ax:new V(...n.axis),rot:new Q(),local:new T.Matrix4(),mat:new T.Matrix4()}));
 const parts=[];
 let slice=performance.now();
 for(const part of meta.parts){
  if(priority==='low' && performance.now()-slice>6){
   await new Promise(resolve=>setTimeout(resolve,12));
   slice=performance.now();
  }
  const geom=new T.BufferGeometry();
  geom.setAttribute('position',new T.BufferAttribute(new Float32Array(buf,part.off,part.n*3),3));
  geom.setIndex(new T.BufferAttribute(new (part.indexBytes===4?Uint32Array:Uint16Array)(buf,part.off+part.n*12,part.idx),1));
  geom.computeVertexNormals();geom.computeBoundingSphere();
  const mat=surface(part.rgba);
  const mesh=new T.Mesh(geom,mat),holo=new T.Mesh(geom,shade);
  for(const x of [mesh,holo]){x.matrixAutoUpdate=false;x.frustumCulled=false}
  root.add(mesh);ghost.add(holo);parts.push({...part,mesh,holo});
 }
 return {root,ghost,nodes,parts,meta};
}
const pos=new V(),quat=new Q(),one=new V(1,1,1);
function pose(robot,p,holo=false){
 const nodes=robot.nodes;
 nodes[0].mat.compose(pos.fromArray(p),quat.set(p[4],p[5],p[6],p[3]).normalize(),one);
 for(let i=1;i<nodes.length;i++){
  const n=nodes[i];
  n.rot.copy(n.base);
  if(n.k>=0||n.offset)n.rot.multiply(quat.setFromAxisAngle(n.ax,n.offset+(n.k>=0?n.s*p[n.k+7]:0)));
  n.local.compose(n.pos,n.rot,one);
  n.mat.multiplyMatrices(nodes[n.parent].mat,n.local);
 }
 for(const part of robot.parts){const ob=holo?part.holo:part.mesh;ob.matrix.copy(nodes[part.node].mat);ob.matrixWorldNeedsUpdate=true}
}
function verify(model,data){
 let max=0;
 for(const c of data.checkpoints){
  pose(model,data.truth(c.t));
  model.meta.track.forEach((id,i)=>{let a=pos.setFromMatrixPosition(model.nodes[id].mat);max=Math.max(max,a.distanceTo(new V(...c.fk[i])))});
 }
 if(max>.00005)throw new Error("模型关节坐标核对失败 "+max);
 return max;
}
function axes(cam){
 let ctx=$('axes').getContext('2d');ctx.clearRect(0,0,144,144);ctx.lineCap='round';
 const m=cam.matrixWorldInverse.elements;
 const dirs=['X','Y','Z'].map((s,i)=>({s,x:m[i*4],y:-m[i*4+1],z:m[i*4+2],c:['#dd6663','#1a9e87','#397de0'][i]})).sort((a,b)=>a.z-b.z);
 for(const d of dirs){
  if(Math.abs(d.z)>.969)continue;
  ctx.strokeStyle=ctx.fillStyle=d.c;ctx.lineWidth=4;ctx.beginPath();ctx.moveTo(72,81);ctx.lineTo(72+36*d.x,81+36*d.y);ctx.stroke();
  ctx.font='bold 20px Arial';ctx.textBaseline='middle';ctx.textAlign='center';ctx.fillText(d.s,72+55*d.x,81+54*d.y);
 }
}
function resize(){
 if(!renderer)return;
 if(stream.playing)leaveStream();
 const s=$('stage');W=s.clientWidth;H=s.clientHeight;if(!W||!H)return;
 dpr=Math.min(window.devicePixelRatio||1,1.5);
 renderer.setPixelRatio(dpr);renderer.setSize(W,H,false);target.setSize(Math.round(W*dpr),Math.round(H*dpr));
 camera.aspect=W/H; camera.updateProjectionMatrix();
 redrawGraph();draw()
}
// Camera framing only. Both layers use the logged world coordinates.
const poseBuffer=Array.from({length:5},()=>new Float32Array(36));
const ghostPoses=[];
function render3D(f=0){
 if(!state.data||!W||!renderer)return;
 const {data,model,h}=state;
 const {trail,source,actual,layers}=playbackFrame(state);
 const idle=state.idle;
 if(idle)layers.length=0;
 const p=idle?model.meta.standby.pose:blendPose(data.truth(actual),data.truth(Math.min(actual+1,data.total-1)),f,poseBuffer[0]);
 const next=Math.min(source+1,data.n-1);
 for(let i=0;i<layers.length;i++){
  const j=layers[i].step;
  ghostPoses[i]=blendPose(data.future(source,j),data.future(next,j),f,poseBuffer[i+1]);
 }
 const z=data.z,S=z/.76,cam=trail||idle?ortho:camera;
 const u=floor.material.uniforms;
 u.trail.value=trail?1:0;
 u.center.value.set(p[0],p[1],0);u.scale.value=S;
 const v=view, rootX=v.follow?p[0]:v.x,rootY=v.follow?p[1]:v.y;
 const num=layers.length;
 const ht=data.height;
 // Reserve vertical room for the view controls below the feet.
 const margin=Math.min(.16,76/H);
 const size=ht*(idle?1.38:data.scale)*(1+margin*(trail||idle?.58:.87))*Math.max(1,1.01/camera.aspect)/v.zoom;
 const distance=size/(2*Math.tan(camera.fov*Math.PI/360));
 let cx=rootX,cy=rootY,cz=ht*((idle?.50:data.cy)-.26*margin);
 if(!idle&&v.follow){
  const path=state.path,i=state.t*2,j=Math.min(i+2,path.length-2);
  cx=path[i]+(path[j]-path[i])*f;
  cy=path[i+1]+(path[j+1]-path[i+1])*f;
 }
 if(trail||idle){
  ortho.left=-size*camera.aspect/2;ortho.right=-ortho.left;ortho.top=size/2;ortho.bottom=-size/2;ortho.updateProjectionMatrix();
 }
 let dist=trail||idle?12:distance;
 let r=dist*Math.cos(v.el);
 if(v.follow&&v.preset)v.theta=offsets[v.preset]-heading(p);
 cam.position.set(cx+r*Math.cos(v.theta),cy-r*Math.sin(v.theta),cz+dist*Math.sin(v.el));
 cam.lookAt(cx,cy,cz);cam.updateMatrixWorld();axes(cam);
 u.num.value=trail?num*2:0;
 if(trail)for(let i=0;i<num;i++){
  const j=layers[i].step,fr=j/h,point=ghostPoses[i];
  pose(model,point,true);
  for(let l=0;l<2;l++){
   const a=u.feet.value[i*2+l].setFromMatrixPosition(model.nodes[model.meta.track[3+l*3]].mat);
   a.z=(1.-.83*fr)*clamp(1.-(a.z-.04*S)*8,0,1);
  }
 }
 pose(model,p);
 u.foot1.value.setFromMatrixPosition(model.nodes[model.meta.track[3]].mat);
 u.foot2.value.setFromMatrixPosition(model.nodes[model.meta.track[6]].mat);
 renderer.setRenderTarget(null);renderer.setClearColor(trail?0xffffff:0xf9fbff,1);
 renderer.clear();model.root.visible=!trail;floor.visible=true;renderer.render(scene,cam);
 for(let i=num-1;i>=0;i--){
  const point=ghostPoses[i];
  pose(model,point,true);
  renderer.setRenderTarget(target);renderer.setClearColor(0,0);renderer.clear();renderer.render(rigScene,cam);
  renderer.setRenderTarget(null);
  screenMat.uniforms.strength.value=layers[i].alpha;
  renderer.render(screenScene,screenCamera);
 }
 if(trail){
  model.root.visible=true;floor.visible=false;renderer.clearDepth();renderer.render(scene,cam);
 }
}
const state={b:'g1',clip:'move0',mode:'trail',h:32,t:155,speed:1,metric:0,data:null,model:null,running:false};
let loadingRequest=false,chart=null,loading=0,anim=0,stamp=0;
const stream=createStream($('scene'),asset,syncMedia,endRun,startWebGL);
$('scene').style.transition='opacity .20s ease-in-out';
const icon=name=>'<svg><use href="#'+name+'"/></svg>';
const title={g1:'G1',x2:'X2 Ultra',h2:'H2'};
const buttons=(selector,name,action)=>root.querySelectorAll(selector).forEach(b=>b.onclick=()=>action(b.dataset[name]));
function message(s){$('message').textContent=s;$('message').hidden=!s}
function setAngle(angle){
 cancelReturn();leaveStream();
 view.preset=angle;
 const p=state.idle?state.model.meta.standby.pose:state.data.truth(playbackFrame(state).actual);
 view.theta=offsets[angle]-heading(p);
 if(!view.follow)[view.x,view.y]=state.idle?p:state.data.center;
 view.el=angle==='angle'?.145:.065;
 mark('[data-angle]','angle',angle);draw()
}
function reset(render=true){
 if(!state.data)return;
 view.preset=null;view.zoom=DEFAULT_ZOOM;
 const q=state.model.meta.standby.pose;
 const yaw=heading(q);
 [view.x,view.y]=state.idle?q:state.data.center;
 view.theta=state.idle?-yaw:-state.data.yaw*Math.PI/180;view.el=state.idle?.10:Math.PI/18;mark('[data-angle]','angle','');if(render)draw()
}
function setScenes(b,clip){
 mark('[data-robot]','robot',b);
 const rows=Object.entries(INDEX[b].traces);
 $('sceneList').innerHTML=rows.map(([id,d])=>'<button class="action" data-clip="'+id.split('-')[1]+'" aria-pressed="'+(id===trace(b,clip))+'"><img alt="" src="'+asset('data/'+id+'.png').href+'"><span>' +localize(d.label)+'</span><span class="check">'+icon('ok')+'</span></button>').join('');
 buttons('[data-clip]','clip',w=>{if(w!==state.clip||loadingRequest)change(b,w)});
}
function trace(b,w){return b+'-'+w}
// The initial pose gets first use of the network. Prepare all other replays
// in the background, prioritizing the selected robot on each pass.
async function warmReplays(){
 if(navigator.connection?.saveData)return;
 const queue=[];
 for(const b of Object.keys(INDEX)){
  if(b!==state.b)queue.push({b,run:()=>getModel(b,'low')});
  for(const id of Object.keys(INDEX[b].traces)){
   if(id===state.data.id)continue;
   queue.push({b,run:()=>track(id,b,'low')},{b,run:()=>stream.prepare(id,'low')});
  }
 }
 async function worker(){
  while(queue.length){
   const at=queue.findIndex(task=>task.b===state.b);
   const [task]=queue.splice(Math.max(0,at),1);
   try{await task.run()}catch{ /* demand loading retries failed requests */ }
  }
 }
 await Promise.all([worker(),worker(),worker()]);
}
let requestedPlay=false;
async function change(b,clip){
 if(!loadingRequest)requestedPlay=state.running;
 loadingRequest=true;const ticket=++loading,again=requestedPlay;play(false);
 setScenes(b,clip);message('');
 const pending=setTimeout(()=>{if(ticket===loading)message(tr('载入 ','Loading ')+title[b]+'…')},180);
 stream.prepare(trace(b,clip)).catch(()=>{});
 try{
  const [model,data]=await Promise.all([getModel(b),track(trace(b,clip),b)]);
  if(ticket!==loading)return;
  const max=verify(model,data);
  stream.preload(data.id);setIdle(false);
  if(state.model){scene.remove(state.model.root);rigScene.remove(state.model.ghost)}
  scene.add(model.root);rigScene.add(model.ghost);
  const sameClip=state.data&&state.clip===clip;
  const t=Math.min(sameClip?state.t:0,lastTick(data,state.mode,state.h));
  chart=null;
  Object.assign(state,{b,clip,t,model,data,max});
  loadingRequest=false;if(!view.preset)reset(false);else [view.x,view.y]=data.center;refresh();message('');
  host.dataset.ready=data.id;
  if(again)play(true);
 }catch(e){if(ticket!==loading)return;loadingRequest=false;if(!state.data)throw e;setScenes(state.b,state.clip);message(tr('动作加载失败，请重新选择。','Motion unavailable. Select another.'));console.error(e)}
 finally{clearTimeout(pending)}
}
function setSpeed(speed){state.speed=Number(speed);stream.speed(state.speed);mark('[data-speed]','speed',state.speed)}
function limit(){return lastTick(state.data,state.mode,state.h)}
function setMode(mode){
 const switched=mode!==state.mode;
 if(state.data){cancelReturn();leaveStream()}
 const wasEnd=state.data&&state.t===limit();
 state.mode=mode;
 mark('[data-mode]','mode',mode);
 if(!state.data)return;
 if(wasEnd)state.t=limit();
 if(switched&&!view.preset)reset(false);
 refresh();
}
let resetTimer=0, fadeTimer=0, position=0;
function cancelReturn(){
 clearTimeout(resetTimer);clearTimeout(fadeTimer);
 $('scene').style.opacity='1';
}
function setIdle(idle){
 state.idle=idle;host.toggleAttribute('standby',idle);
 $('cursor')?.setAttribute('visibility',idle?'hidden':'visible');
}
function endRun(){
 cancelAnimationFrame(anim);
 position=state.t=limit();
 state.running=false;updatePlay(false);
 draw();
 // Keep the final real prediction inspectable, then switch presentation
 // state. A scrubbed final frame is never reset automatically.
 resetTimer=setTimeout(()=>{
  $('scene').style.opacity='0';
  fadeTimer=setTimeout(()=>{
   stream.stop();state.t=position=0;
   setIdle(true);reset(false);draw();
   $('scene').style.opacity='1';
  },220);
 },1000);
}
function syncMedia(time){
 const t=Math.min(limit(),Math.floor(time*50+.0001));
 if(t===state.t)return;
 position=state.t=t;draw(false);
}
function startWebGL(){
 host.dataset.playback='webgl';
 position=state.t;stamp=performance.now();cancelAnimationFrame(anim);
 if(state.running)anim=requestAnimationFrame(tick);
}
function leaveStream(){
 if(stream.playing){
  stream.stop();startWebGL()
 }else stream.stop();
}
function fixedCamera(){
 return !view.preset&&state.mode==='trail'&&state.h===32&&!view.follow&&view.x===state.data.center[0]&&view.y===state.data.center[1]&&view.zoom===DEFAULT_ZOOM&&
        view.theta===-state.data.yaw*Math.PI/180&&view.el===Math.PI/18&&W/H>=.91&&W/H<=2;
}
function maybeStartMedia(){
 if(!fixedCamera()||!stream.start(state.t,state.speed))return false;
 host.dataset.playback='video';return true;
}
function play(run){
 if((!state.data||loadingRequest)&&run)return;
 cancelReturn();cancelAnimationFrame(anim);
 state.running=run;updatePlay(run);
 if(!run){
  stream.pause();return
 }
 if(state.idle||state.t>=limit()){
  const idle=state.idle;setIdle(false);state.t=position=0;
  if(idle){if(view.preset)[view.x,view.y]=state.data.center;else reset(false)}
  draw(false);
 }
 if(!maybeStartMedia()){stream.stop();startWebGL()}
}
function tick(now){
 if(!state.running)return;
 const dt=Math.max(0,Math.min(120,now-stamp));stamp=now;
 position=Math.min(limit(),position+dt*.05*state.speed);
 const t=Math.floor(position);
 const changed=t!==state.t;
 state.t=t;
 if(t===limit()){endRun();return}
 if(maybeStartMedia())return;
 if(changed)draw(false);
 render3D(position-t);
 anim=requestAnimationFrame(tick)
}
function seek(t){
 if(!state.data||loadingRequest)return;
 play(false);stream.stop();
 if(state.idle){setIdle(false);if(view.preset)[view.x,view.y]=state.data.center;else reset(false)}
 state.t=position=clamp(Math.round(t),0,limit());draw()
}
function fill(el){
 const n=(el.value-el.min)/(el.max-el.min);
 el.style.setProperty('--at','calc('+(100*n)+'% + '+(8-16*n)+'px)')
}
function refresh(){
 const {data,h,metric}=state;
 if(!data)return;
 state.path=followPath(data,h,state.mode);
 const offset=state.mode==='trail'?0:h;
 const last=limit(),max=last+offset;
 state.t=Math.min(state.t,last);
 $('timeline').max=last;
 $('last').textContent=max;$('endTime').textContent=' / '+(max*.02).toFixed(2)+' s';
 const labels=[];
 for(let i=(data.n<150?.5:2);i<max*.02-.15;i+=data.n<150?.5:2){
  if(i*50-offset>0)labels.push(i);
 }
 $('timeTicks').innerHTML=labels.map(t=>'<button data-time="'+t+'" style="left:'+((t*50-offset)/last*100)+'%">'+t+'s</button>').join('');
 buttons('[data-time]','time',x=>seek(Number(x)*50-offset));
 const values=Array.from({length:data.n},(_,i)=>data.scores[(i*32+h-1)*5+metric]),sorted=[...values].sort((a,b)=>a-b);
 const unit=metric===2?'°':'cm';root.querySelectorAll('.unit').forEach(e=>e.textContent=unit);
 const q=.95*(sorted.length-1),l=Math.floor(q);
 $('mean').textContent=(values.reduce((a,v)=>a+v,0)/values.length).toFixed(2);
 $('p95').textContent=(sorted[l]+(q-l)*(sorted[l+1]-sorted[l])).toFixed(2);
 chart={values,peak:sorted.at(-1),unit};redrawGraph();draw()
}
function redrawGraph(){
 if(!state.data||!chart)return;
 const w=$('plot').clientWidth,h=$('plot').clientHeight;if(!w||!h)return;
 const {values,peak}=chart,n=values.length;
 const a=peak/4,base=10**Math.floor(Math.log10(a)),step=[1,1.25,1.5,2,2.5,3,4,5,6,7.5,8,10].find(i=>i*base>=a)*base;
 const top=16,bottom=h-28,left=31,right=w-12;
 let x=i=>left+(right-left)*i/(n-1),y=v=>bottom-(bottom-top)*v/(4*step);
 Object.assign(chart,{x,y,left,right,bottom,top});
 const pts=values.map((v,i)=>x(i).toFixed(2)+','+y(v).toFixed(2)).join(' ');
 let svg='<defs><linearGradient id="wash" x1="0" x2="0" y1="0" y2="1"><stop stop-color="#3b82f6" stop-opacity=".19"/><stop offset="1" stop-color="#3b82f6" stop-opacity=".012"/></linearGradient></defs>';
 for(let j=0;j<=4;j++){
  const yy=y(j*step),label=Number((j*step).toFixed(3));
  svg+='<line x1="'+left+'" y1="'+yy+'" x2="'+right+'" y2="'+yy+'" stroke="#dfe6ef" stroke-dasharray="'+(j?'3 4':'0')+'"/><text x="'+(left-8)+'" y="'+(yy+4)+'" text-anchor="end" fill="#7c8a9f" font-size="11">'+label+'</text>';
 }
 const seconds=n<150?[1,1.5,2,2.5]:[2,4,6,8,10];
 for(const s of seconds){
  const i=50*s-state.h;if(i<0||i>n-1)continue;
  svg+='<text x="'+x(i)+'" y="'+(bottom+19)+'" text-anchor="middle" fill="#7c8a9f" font-size="11">'+s+'s</text>';
 }
 svg+='<polygon points="'+left+','+bottom+' '+pts+' '+right+','+bottom+'" fill="url(#wash)"/><polyline points="'+pts+'" fill="none" stroke="#2563eb" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"/>';
 svg+='<g id="cursor"><line y1="'+top+'" y2="'+bottom+'" stroke="#2563eb" stroke-opacity=".72" stroke-dasharray="4 3"/><g id="point"><circle r="8" fill="#2563eb" opacity=".14"/><circle r="4.5" fill="#2563eb" stroke="white" stroke-width="1.7"/></g></g>';
 $('curve').setAttribute('viewBox','0 0 '+w+' '+h);$('curve').innerHTML=svg;
}
function draw(paint=true){
 if(!state.data||!chart)return;
 const {b,t}=state;
 if(state.idle){
  $('phase').textContent=title[b]+tr('  ·  待机','  ·  Standby');
  $('current').textContent='—';
  $('timeline').value=0;fill($('timeline'));
  $('frame').textContent='0';$('seconds').textContent='0.00 s';
  $('timeline').setAttribute('aria-valuetext',tr('待机','Standby'));
  $('back').disabled=true;$('forward').disabled=false;
  $('cursor')?.setAttribute('visibility','hidden');
  if(paint)render3D();return;
 }
 const {actual,source}=playbackFrame(state);
 $('phase').textContent=title[b]+'  ·  '+localize(state.data.label);
 $('back').disabled=t===0;$('forward').disabled=t===limit();
 $('timeline').value=t;fill($('timeline'));
 $('frame').textContent=actual;
 const seconds=(actual*.02).toFixed(2);
 $('seconds').textContent=seconds+' s';
 $('timeline').setAttribute('aria-valuetext',tr('第 '+actual+' 帧，'+seconds+' 秒','Frame '+actual+', '+seconds+' s'));
 // Scores and the chart refer to the final prediction, not the elapsed tail.
 const val=chart.values[source];
 $('current').textContent=val.toFixed(2);
 if($('cursor')){
  $('cursor').setAttribute('transform','translate('+chart.x(source)+' 0)');$('point').setAttribute('transform','translate(0 '+chart.y(val)+')')
 }
 if(paint&&!stream.playing)render3D()
}
function handleInput(){
 buttons('[data-robot]','robot',b=>{if(state.b!==b||loadingRequest)change(b,state.clip)});
 buttons('[data-angle]','angle',setAngle);buttons('[data-speed]','speed',setSpeed);buttons('[data-mode]','mode',setMode);
 $('timeline').oninput=e=>seek(+e.target.value);
 $('toggle').onclick=()=>play(!state.running);$('back').onclick=()=>seek(state.t-1);$('forward').onclick=()=>seek(state.t+1);
 $('metric').onchange=e=>{state.metric=+e.target.value;refresh()};
 $('home').onclick=()=>{cancelReturn();leaveStream();reset()};
 $('follow').onclick=()=>{
  if(!state.data)return;
  cancelReturn();leaveStream();
  if(view.follow){
   const p=state.idle?state.model.meta.standby.pose:state.path.subarray(2*state.t);
   view.x=p[0];view.y=p[1];
  }
  if(view.follow&&view.preset){
   view.preset=null;mark('[data-angle]','angle','');
  }
  view.follow=!view.follow;$('follow').setAttribute('aria-pressed',view.follow);draw()
 };
 function expand(){cancelReturn();leaveStream();const yes=$('lab').classList.toggle('max'),b=$('expandView');b.innerHTML=icon(yes?'shrink':'expand');host.toggleAttribute('expanded',yes);b.title=localize(yes?'还原视口':'放大视口');b.setAttribute('aria-label',b.title);resize()}
 $('expandView').onclick=expand;
 root.addEventListener('keydown',e=>{
  if(e.target.closest('input,select')&&e.key!=='Escape')return;
  if(e.key==='Escape'&&$('lab').classList.contains('max'))expand();
  if(e.target.matches('select,input')||e.metaKey||e.ctrlKey||e.altKey)return;
  if(e.code==='Space'&&(!e.target.closest('button')||e.target.closest('#toggle'))){e.preventDefault();play(!state.running)}
  if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();seek(state.t+(e.key==='ArrowRight'?1:-1))}
 });
 let dragging=false;
 const plot=$('plot');
 function scrub(e){
  if(chart&&chart.x)seek((e.clientX-plot.getBoundingClientRect().left-chart.left)/(chart.right-chart.left)*(state.data.n-1))
 }
 plot.onpointerdown=e=>{dragging=true;plot.setPointerCapture(e.pointerId);scrub(e)};
 plot.onpointermove=e=>{if(dragging)scrub(e)};
 plot.onlostpointercapture=()=>{dragging=false};
 const canvas=$('viewport'),points=new Map();
 function pinch(){const v=[...points.values()];return Math.hypot(v[0].x-v[1].x,v[0].y-v[1].y)}
 canvas.onpointerdown=e=>{if(e.button!==0)return;canvas.focus({preventScroll:true});points.set(e.pointerId,{x:e.clientX,y:e.clientY});canvas.setPointerCapture(e.pointerId)};
 canvas.onlostpointercapture=e=>points.delete(e.pointerId);
 canvas.onpointermove=e=>{
  if(!points.has(e.pointerId))return;
  cancelReturn();leaveStream();
  const prev=points.get(e.pointerId),p={x:e.clientX,y:e.clientY};
  if(points.size===1){
   view.preset=null;view.theta-=(p.x-prev.x)*.008;view.el=clamp(view.el+(p.y-prev.y)*.006,.024,1.4);
   mark('[data-angle]','angle','');points.set(e.pointerId,p)
  }else{
   const old=pinch();points.set(e.pointerId,p);view.zoom=clamp(view.zoom*pinch()/Math.max(1,old),.46,3.4)
  }
  render3D()
 };
 canvas.addEventListener('wheel',e=>{
  if(!host.hasAttribute('expanded')&&root.activeElement!==canvas)return;
  cancelReturn();leaveStream();e.preventDefault();view.zoom=clamp(view.zoom*Math.exp(-clamp(e.deltaY,-180,180)*.0016),.46,3.4);render3D()},{passive:false});
 canvas.ondblclick=$('home').onclick;
 new ResizeObserver(resize).observe($('stage'));
 new ResizeObserver(()=>{redrawGraph();draw()}).observe($('plot'));
}

host.setAttribute('aria-busy','true');$('lab').inert=true;
init3D();handleInput();resize();setMode('trail');setSpeed(state.speed);
updateLocale();
const requested=new URLSearchParams(location.search).get('motion');
const initial=Object.hasOwn(INDEX.g1.traces,'g1-'+requested)?requested:'move0';
await change('g1',initial);
requestAnimationFrame(()=>requestAnimationFrame(warmReplays));
$('lab').inert=false;host.removeAttribute('aria-busy');
new MutationObserver(updateLocale).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
new IntersectionObserver(([entry])=>{if(!entry.isIntersecting&&state.running)play(false)}).observe(host);
document.addEventListener('visibilitychange',()=>{if(document.hidden&&state.running)play(false)});
}
