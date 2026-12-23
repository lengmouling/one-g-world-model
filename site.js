const toggle = document.getElementById('language');
const labels = [...document.querySelectorAll('[data-en]')].map(node => [node,node.textContent]);
toggle.addEventListener('click', () => {
  const en = document.documentElement.lang !== 'en';
  document.documentElement.lang = en ? 'en' : 'zh-CN';
  toggle.querySelector('span').textContent = en ? '中文' : 'English';
  toggle.setAttribute('aria-label', en ? '切换至中文' : 'Switch to English');
  for (const [node,zh] of labels) node.textContent = en ? node.dataset.en : zh;
  document.title = en ? 'ONE-G · World model prediction' : 'ONE-G · 世界模型预测';
});
