(() => {
  let topZ = 5;
  const windows = [...document.querySelectorAll('.floating-window:not(.dropz-window)')];
  const raise = win => { win.style.zIndex = String(++topZ); };
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  function openWindow(name) {
    const win = document.getElementById(name);
    if (!win || !windows.includes(win)) return;
    win.hidden = false;
    raise(win);
    win.querySelector('[data-close-window]').focus({preventScroll:true});
  }
  function closeWindow(win) {
    win.hidden = true;
    document.querySelector('[data-open-window="'+win.id+'"]')?.focus({preventScroll:true});
  }
  window.openMayb3lineWindow = openWindow;
  document.querySelectorAll('[data-open-window]').forEach(button => button.addEventListener('click',()=>openWindow(button.dataset.openWindow)));
  for (const win of windows) {
    win.addEventListener('pointerdown',()=>raise(win));
    win.querySelector('[data-close-window]')?.addEventListener('click',()=>closeWindow(win));
    const bar = win.querySelector('.window-bar');
    let drag = null;
    bar.addEventListener('pointerdown', e => {
      if(e.button!==0 || e.target.closest('button')) return;
      e.preventDefault();
      const rect=win.getBoundingClientRect();
      drag={x:e.clientX-rect.left,y:e.clientY-rect.top};
      win.style.transform='none'; win.style.left=rect.left+'px'; win.style.top=rect.top+'px'; win.style.bottom='auto';
      bar.setPointerCapture(e.pointerId);
    });
    bar.addEventListener('pointermove',e=>{
      if(!drag)return;
      win.style.left=clamp(e.clientX-drag.x,0,Math.max(0,innerWidth-win.offsetWidth))+'px';
      const top=clamp(e.clientY-drag.y,0,Math.max(0,innerHeight-60));
      win.style.top=top+'px';win.style.maxHeight=Math.max(60,innerHeight-top-8)+'px';
    });
    for(const type of ['pointerup','pointercancel','lostpointercapture'])bar.addEventListener(type,()=>{drag=null;});
  }
  window.addEventListener('resize',()=>{for(const win of windows){win.style.left='';win.style.top='';win.style.bottom='';win.style.transform='';win.style.maxHeight='';}});
  document.addEventListener('keydown',e=>{
    if(e.key!=='Escape'||document.querySelector('dialog[open]'))return;
    const current=windows.filter(win=>!win.hidden&&win.id!=='dropz').sort((a,b)=>Number(b.style.zIndex)-Number(a.style.zIndex))[0];
    if(current)closeWindow(current);
  });
})();
