(() => {
  const cycles = document.querySelectorAll('.scene-cycle');
  if (!cycles.length) return;
  // x/y are percentages of the entire repeating collage. The first screen
  // stays mostly intact, with small accents around the main selfie.
  const pieces = [
    // name, x, y, width, cap, rotation, opacity, aspect ratio
    ['pink-stars', 15, 4.4, 23, 300, -10, .47, '500/375'],
    ['emo-heart', 77, 8.4, 13, 190, 12, .71, '259/264'],
    ['rainbow-pony', 16, 13.6, 19, 250, -7, .79, '423/480'],
    ['pink-sparkle', 75, 15.1, 42, 450, 8, .34, '1'],
    ['glitter-skull', 36, 19.5, 22, 320, -13, .75, '500/422'],
    ['party-hard', 77, 23.0, 30, 420, 9, .87, '320/240'],
    ['winged-heart', 21, 27.2, 21, 290, -4, .78, '379/480'],
    ['blue-hearts', 72, 31.2, 43, 510, -8, .48, '1'],
    ['screaming-gumball', 28, 35.2, 32, 430, 8, .86, '374/367'],
    ['internet-anime', 77, 39.4, 35, 480, -6, .90, '320/240'],
    ['wild-heart', 29, 42.5, 19, 270, -12, .82, '227/230'],
    ['pink-paisley', 18, 46.9, 44, 490, 15, .37, '210/227'],
    ['robin-raps', 74, 49.0, 42, 540, 7, .83, '500/280'],
    ['all-about-me', 37, 54.6, 27, 370, -11, .85, '400/331'],
    ['rainbow-cats', 19, 59.2, 39, 500, 6, .81, '500/306'],
    ['pink-pattern', 78, 62.9, 51, 550, -13, .33, '489/486'],
    ['crying-gumball', 73, 66.9, 31, 410, 8, .83, '1'],
    ['staircase-cat', 22, 70.9, 35, 470, -8, .86, '400/279'],
    ['glitter-galaxy', 78, 74.9, 52, 590, 10, .48, '550/314'],
    ['algebraic', 22, 79.3, 43, 550, -8, .79, '500/250'],
    ['regular-show', 76, 83.9, 43, 550, 5, .84, '490/326'],
    ['blue-sky', 35, 88.6, 55, 600, -10, .42, '500/282'],
    ['dancing-pony', 76, 93.2, 21, 290, 7, .73, '305/303'],
  ];
  const base = 'assets/animated/';
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const visible = new Set();
  const active = new Set();
  const nodes = [];
  for (const cycle of cycles) {
    const layer = document.createElement('div');
    layer.className = 'animated-collage';
    for (const [name,x,y,w,cap,rotation,opacity,ratio] of pieces) {
      const item = document.createElement('div');
      item.className = 'animated-collage-piece';
      item.style.cssText = `--x:${x}%;--y:${y}%;--w:${w}%;--cap:${cap}px;--r:${rotation}deg;--o:${opacity};--ratio:${ratio}`;
      const img = document.createElement('img');
      img.alt = '';
      img.decoding = 'async';
      item.append(img);
      item.dataset.name = name;
      layer.append(item);
      nodes.push(item);
    }
    cycle.append(layer);
  }
  const setImage = (item, animated) => {
    const img = item.firstElementChild;
    const path = `${base}${item.dataset.name}${animated ? '' : '-still'}.webp`;
    if (img.getAttribute('src') !== path) img.src = path;
  };
  // Observe composited positions, not scroll events. Nothing is added to
  // the existing scroll RAF. A hard decoder cap protects weaker devices.
  const limit = matchMedia('(max-width:650px)').matches ? 3 : 4;
  const reconcile = () => {
    const next = new Set(!document.hidden && !motion.matches ? [...visible].slice(0, limit) : []);
    for (const item of active) if (!next.has(item)) { setImage(item, false); active.delete(item); }
    for (const item of next) if (!active.has(item)) { setImage(item, true); active.add(item); }
  };
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting) { visible.add(entry.target); if (!entry.target.firstElementChild.hasAttribute('src')) setImage(entry.target, false); }
      else { visible.delete(entry.target); }
    }
    reconcile();
  }, {rootMargin:'100px 0px', threshold:0});
  for (const node of nodes) observer.observe(node);
  document.addEventListener('visibilitychange', reconcile);
  motion.addEventListener('change', reconcile);
})();
