// Independent of the host page's training panels and video observers.
const asset = path => new URL(path+(/^(panel\.|cache\/)/.test(path)?'?v=position1':'?v=native32-v4'), import.meta.url);
const read = async path => {
  const response = await fetch(asset(path));
  if (!response.ok) throw Error(path + ' ' + response.status);
  return response.text();
};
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
    this.observer = new IntersectionObserver(entries => {
      if (!entries.some(e => e.isIntersecting)) return;
      this.observer.disconnect();
      this.load();
    }, {rootMargin:'420px 0px'});
    this.observer.observe(this);
  }
  async load() {
    try {
      if (!window.DecompressionStream || !window.WebGL2RenderingContext) throw Error('3D unavailable');
      const [html, css, index, player] = await Promise.all([
        read('panel.html'), read('panel.css'), read('complete/meta.json'), import('./player.js?v=position1'), import('./three.min.js')
      ]);
      const root = this.attachShadow({mode:'open'});
      root.innerHTML = '<style>'+css+'</style>'+html;
      await player.mount(root, JSON.parse(index), asset, isEnglish, playOnView);
    } catch(error) {
      console.warn('ONE-G replay',error);
      this.removeAttribute('expanded');
      this.removeAttribute('aria-busy');
      this.dataset.ready = 'video';
      const root = this.shadowRoot || this.attachShadow({mode:'open'});
      root.innerHTML = '<style>video{width:100%;display:block;border-radius:20px}p{font:14px/1.5 var(--font);color:var(--muted);margin:14px 0}</style><video controls muted playsinline preload="none"></video><p></p>';
      const video = root.querySelector('video');
      video.poster = asset('cover.jpg');
      video.src = asset('replay.mp4');
      const translate = () => {
        root.querySelector('p').textContent = isEnglish()
          ? '3D unavailable. Watch the recorded 32-step predictions for G1, H2 and X2 Ultra.'
          : '当前无法加载 3D 视图，可播放 G1、H2 和 X2 Ultra 的 32 步预测录像。';
      };
      translate();
      new MutationObserver(translate).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
      playOnView(video,()=>video.play().catch(()=>{}),()=>video.pause());
    }
  }
}
customElements.define('one-g-replay', OneGReplay);
