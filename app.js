(() => {
  const items = window.MAYB3LINE_MEDIA || [];
  const grid = document.querySelector('#mediaGrid');
  const empty = document.querySelector('#mediaEmpty');
  const viewer = document.querySelector('#mediaViewer');
  const body = document.querySelector('#mediaBody');
  function openMedia(item) {
    const element = document.createElement(item.type === 'video' ? 'video' : 'img');
    element.src = item.src;
    if (item.type === 'video') { element.controls = true; element.playsInline = true; if(item.poster) element.poster = item.poster; }
    else element.alt = item.title || 'Photo';
    body.replaceChildren(element);
    document.querySelector('#mediaCaption').textContent = item.title || '';
    viewer.showModal();
  }
  function render(filter) {
    const visible = items.filter(item => filter === 'all' || item.type === filter);
    grid.replaceChildren();
    for (const item of visible) {
      const button = document.createElement('button'); button.className = 'media-item'; button.type = 'button';
      const thumb = document.createElement('div'); thumb.className = 'media-thumb';
      if (item.type === 'photo' || item.poster) { const img = document.createElement('img'); img.src = item.poster || item.src; img.alt = ''; img.loading = 'lazy'; thumb.append(img); }
      if (item.type === 'video') { const play = document.createElement('span'); play.className = 'play'; play.textContent = '▶'; thumb.append(play); }
      const caption = document.createElement('span'); caption.textContent = item.title || item.type;
      button.append(thumb, caption); button.addEventListener('click', () => openMedia(item)); grid.append(button);
    }
    empty.hidden = visible.length !== 0;
  }
  document.querySelectorAll('[data-filter]').forEach(button => button.addEventListener('click', () => {
    document.querySelectorAll('[data-filter]').forEach(other => other.setAttribute('aria-pressed', String(button === other))); render(button.dataset.filter);
  }));
  document.querySelector('#mediaClose').addEventListener('click', () => viewer.close());
  viewer.addEventListener('close', () => body.replaceChildren());
  viewer.addEventListener('click', event => { if(event.target === viewer) viewer.close(); });
  render('all');
})();
