// Independent of the host page's training panels and video observers.
const asset = path => new URL(path+(path.startsWith('panel.')?'?v=fast1':'?v=native32-v4'), import.meta.url);
const read = async path => {
  const response = await fetch(asset(path));
  if (!response.ok) throw Error(path + ' ' + response.status);
  return response.text();
};
// Start downloading the first mesh and motion alongside the WebGL library.
// Only versioned immutable payloads use force-cache. Failed requests can retry.
const pending=new Map();
function unpack(name,priority='high'){
  if(!pending.has(name)){
    const url=new URL('packed-v1/'+name+'.bin',import.meta.url);
    const job=fetch(url,{priority,cache:'force-cache'}).then(response=>{
      if(!response.ok)throw Error(name+' '+response.status);
      return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    }).catch(error=>{pending.delete(name);throw error});
    pending.set(name,job);
  }
  return pending.get(name);
}
function take(name,priority){
  const job=unpack(name,priority);
  job.finally(()=>{if(pending.get(name)===job)pending.delete(name)}).catch(()=>{});
  return job;
}
const isEnglish = () => document.documentElement.lang.startsWith('en');
// Use the same first-view behavior on the standalone page and when embedded.
function playOnView(element,start,pause){
  let pending=true, visible=false;
  const sync=()=>{
    if(document.hidden||!visible){pause();return}
    if(pending){pending=false;start()}
  };
  new IntersectionObserver(([entry])=>{
    if(!entry.isIntersecting)visible=false;
    else if(entry.intersectionRatio>=.35)visible=true;
    sync();
  },{threshold:[0,.35]}).observe(element);
  document.addEventListener('visibilitychange',sync);
}
class OneGReplay extends HTMLElement {
  connectedCallback() {
    if (this.observer) return;
    if(this.hasAttribute('data-eager')||location.hash==='#world-model'){
      this.observer=true;
      this.load();
      return;
    }
    this.observer = new IntersectionObserver(entries => {
      if (!entries.some(e => e.isIntersecting)) return;
      this.observer.disconnect();
      this.load();
    }, {rootMargin:'700px 0px'});
    this.observer.observe(this);
  }
  async load() {
    try {
      if (!window.DecompressionStream || !window.WebGL2RenderingContext) throw Error('3D unavailable');
      const requested=new URLSearchParams(location.search).get('motion');
      const initial=['move0','dance1','cheer0','hiphop4','gym2'].includes(requested)?requested:'move0';
      unpack('g1').catch(()=>{});
      unpack('g1-'+initial).catch(()=>{});
      const [html, css, index, player] = await Promise.all([
        read('panel.html'), read('panel.css'), read('complete/meta.json'), import('./player.js?v=fast1'), import('./three.min.js')
      ]);
      const root = this.attachShadow({mode:'open'});
      root.innerHTML = '<style>'+css+'</style>'+html;
      await player.mount(root, JSON.parse(index), asset, isEnglish, playOnView, take, initial);
    } catch(error) {
      console.warn('ONE-G replay',error);
      this.removeAttribute('expanded');
      this.removeAttribute('aria-busy');
      this.dataset.ready = 'error';
      const root = this.shadowRoot || this.attachShadow({mode:'open'});
      root.innerHTML = '<p role="alert"></p>';
      const translate = () => {
        root.querySelector('p').textContent = isEnglish()
          ? '3D view unavailable. Check WebGL 2 and reload the page.'
          : '3D 视图加载失败，请检查浏览器是否支持 WebGL 2 后刷新页面。';
      };
      translate();
      new MutationObserver(translate).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
    }
  }
}
customElements.define('one-g-replay', OneGReplay);
