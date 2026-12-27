(() => {
  const frame=document.getElementById('dropzFrame'), feed=document.getElementById('dropzFeed'), track=document.getElementById('dropzTrack');
  const player=document.getElementById('dropzPlayer'), back=document.getElementById('dropzBack'), tools=document.getElementById('dropzTools'), pause=document.getElementById('dropzPause');
  if(!window.SC?.Widget)return;
  const widget=SC.Widget(frame);
  let loopHeight=0,last=0,paused=false,hovering=false,touching=false,manualUntil=0,expected=0,fraction=0;
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  paused=reduced.matches;
  function setPaused(value){paused=value;pause.textContent=value?'resume scroll':'pause scroll';pause.setAttribute('aria-pressed',String(value));}
  setPaused(paused);
  pause.addEventListener('click',()=>setPaused(!paused));
  const panel=document.getElementById('dropz');
  panel.addEventListener('pointerenter',e=>{if(e.pointerType==='mouse')hovering=true;});
  panel.addEventListener('pointerleave',e=>{if(e.pointerType==='mouse')hovering=false;});
  const manual=()=>{manualUntil=performance.now()+1000;fraction=0;};
  feed.addEventListener('wheel',manual,{passive:true});
  feed.addEventListener('keydown',manual);
  feed.addEventListener('touchstart',()=>{touching=true;manual();},{passive:true});
  for(const event of ['touchend','touchcancel'])feed.addEventListener(event,()=>{touching=false;manual();},{passive:true});
  feed.addEventListener('scroll',()=>{if(Math.abs(feed.scrollTop-expected)>1)manual();},{passive:true});
  function showPlayer(index){feed.hidden=true;tools.hidden=true;player.hidden=false;back.hidden=false;widget.skip(index);}
  back.addEventListener('click',()=>{widget.pause();player.hidden=true;feed.hidden=false;tools.hidden=false;});
  function makeRow(sound,index,duplicate){
    const row=document.createElement('button');row.className='dropz-row';row.type='button';row.setAttribute('aria-label','Open '+(sound.title||'drop')+' in player');
    if(duplicate){row.tabIndex=-1;row.setAttribute('aria-hidden','true');}
    const cover=document.createElement('img');cover.className='dropz-cover';cover.alt='';cover.width=78;cover.height=78;
    const art=sound.artwork_url||sound.user?.avatar_url;if(typeof art==='string'&&/^https:\/\//.test(art))cover.src=art;
    const info=document.createElement('span');info.className='dropz-info';const artist=document.createElement('small');artist.textContent=sound.user?.username||'mayb3line';const title=document.createElement('span');title.textContent=sound.title||'untitled';info.append(artist,title);
    const play=document.createElement('span');play.className='dropz-play';play.textContent='▶';play.setAttribute('aria-hidden','true');row.append(cover,info,play);
    row.addEventListener('click',()=>showPlayer(index));return row;
  }
  function initialize(sounds){
    if(!Array.isArray(sounds)||!sounds.length||track.children.length)return;
    const items=sounds.slice(0,12);
    const first=document.createElement('div'),second=document.createElement('div'),third=document.createElement('div');
    items.forEach((s,i)=>{first.append(makeRow(s,i,false));second.append(makeRow(s,i,true));third.append(makeRow(s,i,true));});track.append(first,second,third);
    player.hidden=true;tools.hidden=false;feed.hidden=false;
    const setScroll=value=>{feed.scrollTop=value;expected=feed.scrollTop;};
    const measure=()=>{const height=first.getBoundingClientRect().height;if(height>0){if(!loopHeight)setScroll(height);loopHeight=height;}};measure();new ResizeObserver(measure).observe(first);
    function tick(now){
      const dt=Math.min(now-last,50);last=now;
      if(!feed.hidden&&feed.clientHeight&&loopHeight){
        let y=feed.scrollTop;
        // Recenter equivalent copies before approaching either end of the list.
        if(y<loopHeight*.5||y>=loopHeight*1.5){y=loopHeight+((y%loopHeight+loopHeight)%loopHeight);if(y>=loopHeight*1.5)y-=loopHeight;setScroll(y);}
        if(!paused&&!hovering&&!touching&&now>=manualUntil){
          fraction+=Math.max(0,dt)*.025;
          if(fraction>=1){const pixels=Math.floor(fraction);fraction-=pixels;setScroll(feed.scrollTop+pixels);}
        }
      }
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }
  widget.bind(SC.Widget.Events.READY,()=>widget.getSounds(initialize));
  widget.getSounds(initialize);
})();
