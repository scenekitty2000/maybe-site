(() => {
  const icons=[...document.querySelectorAll('.launcher')];
  const panel=document.getElementById('dropz'), toggle=panel.querySelector('[data-toggle-dropz]'), body=document.getElementById('dropzBody');
  const key='mayb3line-layout-v2';
  let saved={};
  try {
    const current=localStorage.getItem(key);
    saved=JSON.parse(current||'{}')||{};
    if(current===null){
      // New icon arrangement starts clean.
      localStorage.setItem(key,JSON.stringify(saved));
    }
  }catch{}
  delete saved.dropz;
  delete saved.header;
  const clamp=(n,min,max)=>Math.min(Math.max(n,min),Math.max(min,max));
  const persist=()=>{try{localStorage.setItem(key,JSON.stringify(saved));}catch{}};
  const reset=document.getElementById('resetLayout');
  const page=document.querySelector('.page');
  const updateReset=()=>{reset.hidden=!Object.keys(saved).length;};
  function position(el,x,y){
    const w=el.offsetWidth,h=el.offsetHeight;
    const container=el.parentElement.getBoundingClientRect();
    const origin=page.getBoundingClientRect();
    el.style.left=clamp(x,0,innerWidth-w)-container.left+'px';
    const offset=container.top-origin.top;
    el.style.top=clamp(y,offset,offset+container.height-h)-offset+'px';
    el.style.transform='rotate(var(--tilt,0deg))';
  }
  function remember(el,id){const r=el.getBoundingClientRect(),origin=el.parentElement.getBoundingClientRect();saved[id]={x:r.left/innerWidth,y:(r.top-origin.top)/innerHeight,anchor:'home'};persist();updateReset();}
  function restore(){
    for(const [el,id] of icons.map((el,i)=>[el,'icon'+i])){
      const entry=saved[id];if(entry&&Number.isFinite(entry.x)&&Number.isFinite(entry.y)){
        const offset=el.parentElement.getBoundingClientRect().top-page.getBoundingClientRect().top;
        const oldTop=parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--home-original-top'))||0;
        position(el,entry.x*innerWidth,entry.y*innerHeight+offset-(entry.anchor==='home'?0:oldTop));
      }
    }
    updateReset();
  }
  function draggable(el,id){
    let active=null,blockClick=false;
    el.addEventListener('dragstart',e=>e.preventDefault());
    el.addEventListener('pointerdown',e=>{
      if(e.button!==0)return;
      active={id:e.pointerId,x:e.clientX,y:e.clientY,rect:el.getBoundingClientRect(),moved:false};blockClick=false;
    });
    el.addEventListener('pointermove',e=>{
      if(!active||active.id!==e.pointerId)return;
      const dx=e.clientX-active.x,dy=e.clientY-active.y;
      if(!active.moved&&Math.hypot(dx,dy)<7)return;
      if(!active.moved){active.moved=true;el.setPointerCapture(e.pointerId);el.classList.add('layout-dragging');}
      position(el,active.rect.left+dx,active.rect.top+dy-page.getBoundingClientRect().top);e.preventDefault();
    });
    const finish=e=>{if(!active||active.id!==e.pointerId)return;if(active.moved){blockClick=true;remember(el,id);el.classList.remove('layout-dragging');setTimeout(()=>blockClick=false,250);}active=null;};
    el.addEventListener('pointerup',finish);el.addEventListener('pointercancel',finish);el.addEventListener('lostpointercapture',finish);
    el.addEventListener('click',e=>{if(blockClick){e.preventDefault();e.stopImmediatePropagation();blockClick=false;}},true);
  }
  icons.forEach((el,i)=>draggable(el,'icon'+i));
  toggle.addEventListener('click',()=>{
    body.hidden=!body.hidden;toggle.textContent=body.hidden?'+':'−';toggle.setAttribute('aria-expanded',String(!body.hidden));toggle.setAttribute('aria-label',body.hidden?'Expand dropz':'Collapse dropz');
  });
  reset.addEventListener('click',()=>{saved={};persist();for(const el of icons){el.style.left='';el.style.top='';el.style.transform='';}for(const style of ['left','top','bottom','transform','maxHeight'])panel.style[style]='';updateReset();});
  window.addEventListener('resize',restore);restore();
})();
