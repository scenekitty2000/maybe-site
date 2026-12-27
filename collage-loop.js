(() => {
  const extension = document.querySelector('.scene-extension');
  const artwork = document.querySelector('.scene-art');
  const page = document.querySelector('.page');
  if (!extension || !artwork || !page) return;

  const opening = artwork.querySelector(':scope > .scene-original');
  const seam = artwork.querySelector(':scope > .collage-seam');
  if (!opening || !seam) return;
  const original = document.createElement('div');
  original.className = 'scene-cycle';
  // The static effects are baked into ten adjacent full-width image tiles.
  // Keep the same cycle geometry and all foreground/scroll behavior.
  for (let i = 0; i < 10; i++) {
    const tile = document.createElement('picture');
    tile.className = 'baked-art-tile';
    tile.style.top = `${i * 10}%`;
    for (const [media, name] of [['(max-width: 650px)', 'mobile'], ['(min-aspect-ratio: 8/5)', 'wide']]) {
      const source = document.createElement('source');
      source.media = media;
      source.srcset = `assets/baked/${name}-${i}.webp`;
      tile.append(source);
    }
    const img = document.createElement('img');
    img.src = `assets/baked/standard-${i}.webp`;
    img.alt = '';
    tile.append(img);
    original.append(tile);
  }
  opening.remove();
  extension.remove();
  seam.remove();
  const repeat = original.cloneNode(true);
  repeat.classList.add('scene-cycle-repeat');
  artwork.append(original, repeat);
  document.documentElement.classList.add('collage-loop-ready');
  document.documentElement.classList.add('baked-art-ready');
  // Keep fixed, draggable app windows in viewport coordinates, outside the
  // transformed foreground. The dropz panel intentionally stays on the page.
  const windows = document.createElement('div');
  windows.className = 'viewport-windows';
  for (const win of page.querySelectorAll('.floating-window:not(.dropz-window)')) windows.append(win);
  document.body.append(windows);
  document.documentElement.classList.add('independent-scroll-ready');

  let cycle = 0, foregroundLimit = 0, overlapSafe = 0;
  let foreground = 0, art = 0, laps = 0;
  let lastY = 0, viewport = 0;
  let paintedForeground = null, paintedArt = null, animationFrame = 0;
  let pendingDistance = 0, frameTime = 0;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const easingTime = 45; // milliseconds; independent of display refresh rate
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

  function paint() {
    // Both layers are viewport-fixed. Updating transforms does not change
    // layout or compete with the browser's own movement of sticky elements.
    if (paintedForeground !== foreground) {
      paintedForeground = foreground;
      page.style.transform = `translate3d(0, ${-foreground}px, 0)`;
    }
    if (paintedArt !== art) {
      paintedArt = art;
      artwork.style.transform = `translate3d(0, ${-art}px, 0)`;
    }
  }

  function rebase() {
    lastY = foreground + art + pendingDistance;
    window.scrollTo({top: lastY, behavior: 'instant'});
    lastY = window.scrollY;
  }

  // The two copies are visually identical beyond their crossfade. Shift the
  // native scrollbar by one period without changing either visible layer.
  function normalize() {
    if (!(cycle > 0)) return false;
    let changed = false;
    while (art >= cycle + overlapSafe) {
      art -= cycle;
      laps++;
      changed = true;
    }
    while (art < overlapSafe && laps > 0) {
      art += cycle;
      laps--;
      changed = true;
    }
    return changed;
  }

  function move(distance) {
    const next = clamp(foreground + distance, 0, foregroundLimit);
    const remainder = distance - (next - foreground);
    foreground = next;
    art = Math.max(0, art + remainder);
  }

  function frame(now) {
    animationFrame = 0;
    // Ease the shared scroll distance, not each layer separately. This keeps
    // the foreground-first rule exact even while crossing its boundaries.
    const dt = frameTime ? Math.min(50, now - frameTime) : 16.7;
    frameTime = now;
    const factor = reducedMotion.matches ? 1 : 1 - Math.exp(-dt / easingTime);
    const step = Math.abs(pendingDistance) < .25 ? pendingDistance : pendingDistance * factor;
    pendingDistance -= step;
    move(step);
    if (normalize()) rebase();
    paint();
    if (pendingDistance) animationFrame = requestAnimationFrame(frame);
    else frameTime = 0;
  }

  function measure() {
    // Settle any outstanding movement before recalculating viewport geometry.
    if (animationFrame) cancelAnimationFrame(animationFrame);
    animationFrame = 0;
    frameTime = 0;
    move(pendingDistance);
    pendingDistance = 0;
    const previousLimit = foregroundLimit;
    const previousCycle = cycle;
    viewport = document.documentElement.clientHeight;
    foregroundLimit = Math.max(0, page.offsetHeight - viewport);
    cycle = repeat.offsetTop - original.offsetTop;
    overlapSafe = Math.min(2 * viewport, cycle / 2);
    if (previousLimit > 0) foreground = foreground / previousLimit * foregroundLimit;
    if (previousCycle > 0) art = art / previousCycle * cycle;
    foreground = clamp(foreground, 0, foregroundLimit);
    normalize();
    paint();
  }

  function scroll() {
    const y = Math.max(0, window.scrollY);
    const delta = y - lastY;
    lastY = y;
    if (!delta) return;

    // Input can arrive in coarse wheel increments or finer trackpad steps.
    // Accumulate the real distance and consume it at display refresh rate.
    pendingDistance += delta;
    if (!animationFrame) animationFrame = requestAnimationFrame(frame);
  }

  measure();
  foreground = Math.min(window.scrollY, foregroundLimit);
  art = Math.max(0, window.scrollY - foreground);
  normalize();
  paint();
  rebase();
  window.addEventListener('resize', () => { measure(); rebase(); }, {passive: true});
  window.addEventListener('scroll', scroll, {passive: true});
  window.addEventListener('pageshow', () => { measure(); rebase(); });
})();
