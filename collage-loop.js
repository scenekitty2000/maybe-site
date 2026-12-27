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
  original.append(opening, extension, seam);
  const repeat = original.cloneNode(true);
  repeat.classList.add('scene-cycle-repeat');
  artwork.append(original, repeat);
  document.documentElement.classList.add('collage-loop-ready');

  let cycle = 0, foregroundLimit = 0, overlapSafe = 0;
  let foreground = 0, art = 0, laps = 0;
  let lastY = 0, viewport = 0;
  let paintedForeground = null, paintedTop = null;
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

  function paint() {
    // While the artwork is at its start, native sticky positioning already
    // follows the foreground scroll. Keep a constant sticky inset so the
    // browser does not have to recalculate page layout on each scroll event.
    const top = -(art === 0 ? foregroundLimit : foreground);
    if (paintedTop !== top) {
      paintedTop = top;
      page.style.top = `${top}px`;
    }
    // Retain the original artwork compensation and reverse-scroll behavior.
    if (paintedForeground !== foreground) {
      paintedForeground = foreground;
      artwork.style.transform = `translate3d(0, ${foreground}px, 0)`;
    }
  }

  function rebase() {
    lastY = foreground + art;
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

  function measure() {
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

    // Spend the scroll distance on the main page first in BOTH directions.
    // Only the remainder moves the artwork, leaving it parked on reversal.
    const next = clamp(foreground + delta, 0, foregroundLimit);
    const remainder = delta - (next - foreground);
    foreground = next;
    art = Math.max(0, art + remainder);
    const wrapped = remainder !== 0 && normalize();
    paint();
    if (wrapped) rebase();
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
