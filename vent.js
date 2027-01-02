(() => {
  let started = false;
  let db;
  let session = null;
  let profile = null;
  let categories = [];
  let currentView = { type: 'home' };
  let unread = (() => { try { return { forum: 0, profile: 0, friends: 0, messages: 0, moderation: 0, ...JSON.parse(localStorage.getItem('vent-unread-sections') || '{}') }; } catch (_) { return { forum: 0, profile: 0, friends: 0, messages: 0, moderation: 0 }; } })();
  const seenEvents = new Set();
  let notificationPoll = null;
  let pollingNotifications = false;
  const content = () => document.getElementById('ventForum');
  const status = message => { document.getElementById('ventStatus').textContent = message; };
  const esc = value => String(value ?? '').replace(/[&<>'"]/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[char]));
  const when = value => new Date(value).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  let banned = false, blocked = new Set(), catalogue = false;
  const staff = () => !banned && ['moderator', 'admin', 'owner'].includes(profile?.role);
  const owner = () => staff() && profile?.role==='owner';
  // One shared LiveKit room, authenticated by the Supabase Edge Function.
  const hangout = {
    room:null, sdk:null, loading:null, joining:false, busy:false, epoch:0, userId:null,
    deaf:false, ptt:false, pttHeld:false, volumes:new Map(), media:new Map(), chat:[], notice:'', timer:null,
    audioBin:null, dock:null, lastMessage:0, incoming:new Map(),
  };
  function hangoutSdk(){
    if(window.LivekitClient)return Promise.resolve(window.LivekitClient);
    if(!hangout.loading)hangout.loading=new Promise((resolve,reject)=>{
      const script=document.createElement('script');script.src='https://cdn.jsdelivr.net/npm/livekit-client@2.26.3/dist/livekit-client.umd.min.js';
      script.onload=()=>window.LivekitClient?resolve(window.LivekitClient):reject(new Error('Voice service did not load.'));
      script.onerror=()=>{script.remove();reject(new Error('Could not load the voice service.'));};document.head.append(script);
    }).catch(e=>{hangout.loading=null;throw e;});
    return hangout.loading;
  }
  async function hangoutRequest(action,target){
    const result=await db.functions.invoke('hangout',{body:{action,...(target?{target}:{})}});
    if(result.error){let message;try{message=(await result.error.context?.json())?.error;}catch(_){}throw new Error(message||'da hangout could not connect. Check that the voice service is set up.');}
    if(result.data?.error)throw new Error(result.data.error);return result.data;
  }
  const hoPanel=()=>content().querySelector('[data-hangout]');
  const hoParticipants=()=>hangout.room?[hangout.room.localParticipant,...hangout.room.remoteParticipants.values()]:[];
  const hoName=p=>p?.name||'member';
  function hoMeta(p){try{return JSON.parse(p.metadata||'{}');}catch(_){return {};}}
  function hoNotice(message){hangout.notice=message;const n=hoPanel()?.querySelector('[data-ho-notice]');if(n)n.textContent=message;}
  function hoCanModerate(p){const ranks={member:0,moderator:1,admin:2,owner:3};return staff()&&!p.isLocal&&(ranks[profile?.role]??-1)>(ranks[hoMeta(p).role]??99);}
  function hoMicAllowed(){const p=hangout.room?.localParticipant?.permissions;return !p||p.canPublish!==false&&(!p.canPublishSources?.length||p.canPublishSources.includes(2));}
  function hoSyncSpeaking(){
    const speaking=new Set(hoParticipants().filter(p=>p.isSpeaking&&p.isMicrophoneEnabled).map(p=>p.identity));
    for(const row of hoPanel()?.querySelectorAll('.ho-person')||[])row.classList.toggle('ho-speaking',speaking.has(row.dataset.identity));
    for(const item of hangout.media.values())if(item.card)item.card.classList.toggle('ho-speaking',speaking.has(item.identity));
  }
  function hoRenderControls(){
    const r=hangout.room,p=r?.localParticipant,connected=Boolean(r&&!hangout.joining),panel=hoPanel();
    const labels={join:hangout.joining?'Connecting…':'Join da hangout',mic:p?.isMicrophoneEnabled?'Mute mic':'Unmute mic',deaf:hangout.deaf?'Undeafen':'Deafen',cam:p?.isCameraEnabled?'Stop camera':'Camera',screen:p?.isScreenShareEnabled?'Stop sharing':'Share screen',ptt:hangout.ptt?'Push to talk: on':'Push to talk: off'};
    if(panel){
      panel.querySelector('[data-ho-connection]').textContent=hangout.joining?'Connecting…':connected?`${hoParticipants().length} connected · worldwide`:'Not connected · worldwide';
      for(const b of panel.querySelectorAll('[data-ho-action]')){const action=b.dataset.hoAction;if(labels[action])b.textContent=labels[action];b.hidden=action==='join'?connected:!connected;b.disabled=hangout.busy||hangout.joining||(action==='mic'&&(hangout.deaf||hangout.ptt||!hoMicAllowed()))||(action==='ptt'&&!hoMicAllowed());}
      panel.querySelector('[data-ho-chat-form]').hidden=!connected;
      panel.querySelector('[data-ho-ptt-key]').hidden=!connected||!hangout.ptt;
    }
    if(hangout.dock){hangout.dock.hidden=!connected;hangout.dock.querySelector('[data-ho-dock]').textContent=connected?`da hangout · ${hoParticipants().length}`:'da hangout';hangout.dock.querySelector('[data-ho-dock-mic]').textContent=labels.mic;hangout.dock.querySelector('[data-ho-dock-mic]').disabled=hangout.busy||hangout.ptt||hangout.deaf||!hoMicAllowed();}
  }
  function hoRenderPeople(){
    hoRenderControls();const list=hoPanel()?.querySelector('[data-ho-people]');if(!list)return;
    const people=hoParticipants().filter(p=>!blocked.has(p.identity));
    list.replaceChildren();
    if(!people.length){list.textContent='Join to see who is here.';return;}
    for(const p of people){
      const row=document.createElement('article');row.className='ho-person';row.dataset.identity=p.identity;row.classList.toggle('ho-speaking',Boolean(p.isSpeaking&&p.isMicrophoneEnabled));
      row.innerHTML=`${imageMarkup(hoMeta(p).avatar_path,true)}<div class="ho-person-info"><b>${esc(hoName(p))}${p.isLocal?' (you)':''}</b><div class="vent-meta">${p.isMicrophoneEnabled?'Mic on':'Muted'}${p.isScreenShareEnabled?' · Streaming':''}${p.isCameraEnabled?' · Camera':''}</div></div>`;
      if(!p.isLocal){const label=document.createElement('label');label.className='ho-volume';label.textContent='Volume';const slider=document.createElement('input');slider.type='range';slider.min='0';slider.max='100';slider.value=String(hangout.volumes.get(p.identity)??100);slider.setAttribute('aria-label',`Volume for ${hoName(p)}`);slider.oninput=()=>{hangout.volumes.set(p.identity,Number(slider.value));hoAudioState();};label.append(slider);row.append(label);}
      if(hoCanModerate(p)){for(const [action,label] of [['mute','Server mute'],['unmute','Allow mic'],['kick','Kick']]){const b=document.createElement('button');b.type='button';b.className='vent-action';b.textContent=label;b.onclick=async()=>{if(!await ventDialog({title:label,message:`${label} ${hoName(p)}?`,confirmText:label,danger:action==='kick'}))return;try{await hangoutRequest(action,p.identity);hoNotice(`${label} applied.`);}catch(e){hoNotice(e.message);}};row.append(b);}}
      list.append(row);
    }
    hoSyncSpeaking();
  }
  function hoAudioState(){for(const item of hangout.media.values())if(item.kind==='audio'){item.element.muted=hangout.deaf||blocked.has(item.identity);item.element.volume=(hangout.volumes.get(item.identity)??100)/100;}}
  function hoRemoveMedia(id){const item=hangout.media.get(id);if(!item)return;try{item.track.detach(item.element);}catch(_){}item.element.remove();item.card?.remove();hangout.media.delete(id);}
  function hoAttachMedia(track,pub,p){
    if(!track||!pub||!p||blocked.has(p.identity)||p.isLocal&&track.kind==='audio')return;
    const id=pub.trackSid;if(hangout.media.has(id))return;
    const element=track.attach();element.autoplay=true;const item={track,element,identity:p.identity,kind:track.kind,card:null};hangout.media.set(id,item);
    if(track.kind==='audio'){hangout.audioBin.append(element);hoAudioState();return;}
    element.playsInline=true;element.muted=true;
    const card=document.createElement('article');card.className='ho-stream';const name=document.createElement('div');name.className='ho-stream-title';name.textContent=`${hoName(p)} · ${pub.source===hangout.sdk.Track.Source.ScreenShare?'screen':'camera'}`;const watch=document.createElement('button');watch.type='button';watch.className='vent-action';watch.textContent=p.isLocal?'Hide preview':'Watch';element.hidden=!p.isLocal;watch.onclick=()=>{element.hidden=!element.hidden;watch.textContent=element.hidden?'Watch':'Hide preview';full.hidden=element.hidden;};const full=document.createElement('button');full.type='button';full.className='vent-action';full.textContent='Fullscreen';full.hidden=element.hidden;full.onclick=()=>{if(element.requestFullscreen)element.requestFullscreen().catch(()=>hoNotice('Fullscreen is unavailable.'));else if(element.webkitEnterFullscreen)element.webkitEnterFullscreen();};card.append(name,watch,element,full);item.card=card;hoRenderStreams();
  }
  function hoRenderStreams(){const box=hoPanel()?.querySelector('[data-ho-streams]');if(!box)return;const cards=[...hangout.media.values()].filter(m=>m.card&&!blocked.has(m.identity)).map(m=>m.card);for(const old of [...box.children])if(!cards.includes(old))old.remove();for(const card of cards)if(card.parentNode!==box)box.append(card);box.hidden=!cards.length;hoSyncSpeaking();}
  function hoSyncMedia(){for(const p of hoParticipants())for(const pub of p.trackPublications.values())if(pub.track)hoAttachMedia(pub.track,pub,p);for(const [id,m] of hangout.media)if(blocked.has(m.identity))hoRemoveMedia(id);hoAudioState();hoRenderStreams();}
  function hoRenderChat(){const log=hoPanel()?.querySelector('[data-ho-chat]');if(!log)return;log.replaceChildren();for(const m of hangout.chat.filter(m=>!blocked.has(m.id))){const line=document.createElement('div');line.className='ho-chat-line';const b=document.createElement('b');b.textContent=m.name;const t=document.createElement('span');t.textContent=m.text;line.append(b,t);log.append(line);}log.scrollTop=log.scrollHeight;}
  function hoAddChat(p,text){if(!p||blocked.has(p.identity)||typeof text!=='string'||!text.trim()||text.length>500)return;hangout.chat.push({id:p.identity,name:hoName(p),text:text.trim()});if(hangout.chat.length>100)hangout.chat.shift();hoRenderChat();}
  async function leaveHangout(message='Disconnected.'){hangout.epoch++;const r=hangout.room;hangout.room=null;hangout.joining=false;hangout.busy=false;hangout.userId=null;hangout.deaf=false;hangout.ptt=false;hangout.pttHeld=false;clearInterval(hangout.timer);hangout.timer=null;for(const id of [...hangout.media.keys()])hoRemoveMedia(id);hangout.chat=[];hangout.incoming.clear();if(r)try{await r.disconnect(true);}catch(_){}hoNotice(message);hoRenderPeople();hoRenderStreams();hoRenderChat();}
  async function joinHangout(){
    if(!session||!profile)return focusLogin();if(banned)return hoNotice('Your room access is suspended.');if(hangout.room||hangout.joining)return;
    const userId=session.user.id,epoch=++hangout.epoch;hangout.joining=true;hangout.userId=userId;hoNotice('Connecting to the global room…');hoRenderControls();
    try{
      const [sdk,credentials]=await Promise.all([hangoutSdk(),hangoutRequest('join')]);if(epoch!==hangout.epoch||session?.user.id!==userId)return;
      hangout.sdk=sdk;const r=new sdk.Room({adaptiveStream:true,dynacast:true});hangout.room=r;const E=sdk.RoomEvent;const valid=()=>hangout.room===r&&hangout.epoch===epoch;
      r.on(E.TrackSubscribed,(track,pub,p)=>{if(valid()){hoAttachMedia(track,pub,p);hoRenderPeople();}}).on(E.TrackUnsubscribed,(track,pub)=>{if(valid()){hoRemoveMedia(pub.trackSid);hoRenderStreams();}})
        .on(E.LocalTrackPublished,(pub,p)=>{if(valid()){hoAttachMedia(pub.track,pub,p||r.localParticipant);hoRenderPeople();}}).on(E.LocalTrackUnpublished,pub=>{if(valid()){hoRemoveMedia(pub.trackSid);hoRenderStreams();hoRenderPeople();}})
        .on(E.ParticipantConnected,()=>{if(valid())hoRenderPeople();}).on(E.ParticipantDisconnected,p=>{if(valid()){for(const [id,m] of hangout.media)if(m.identity===p.identity)hoRemoveMedia(id);hoRenderPeople();hoRenderStreams();}})
        .on(E.TrackMuted,()=>{if(valid())hoRenderPeople();}).on(E.TrackUnmuted,()=>{if(valid())hoRenderPeople();})
        .on(E.ActiveSpeakersChanged,()=>{if(valid())hoSyncSpeaking();})
        .on(E.ParticipantPermissionsChanged,()=>{if(valid()){if(!hoMicAllowed()){hangout.ptt=false;hangout.pttHeld=false;}hoRenderPeople();}})
        .on(E.DataReceived,(bytes,p,_kind,topic)=>{if(!valid()||topic!=='hangout-chat'||!p||bytes.length>2200)return;const now=Date.now();if(now-(hangout.incoming.get(p.identity)||0)<400)return;hangout.incoming.set(p.identity,now);try{hoAddChat(p,new TextDecoder().decode(bytes));}catch(_){}})
        .on(E.Reconnecting,()=>{if(valid())hoNotice('Reconnecting…');}).on(E.Reconnected,()=>{if(valid()){hoNotice('Connected.');hoSyncMedia();hoRenderPeople();}})
        .on(E.Disconnected,()=>{if(valid())leaveHangout('Disconnected from da hangout.');});
      await r.connect(credentials.url,credentials.token);if(!valid()){await r.disconnect(true);return;}
      hangout.joining=false;hoSyncMedia();hoRenderPeople();hoNotice('Connected. Your microphone and camera are off.');try{await r.startAudio();}catch(_){hoNotice('Connected. Press Enable audio if you cannot hear anyone.');}
      hangout.timer=setInterval(async()=>{if(!valid())return;try{await hangoutRequest('check');}catch(e){if(valid())leaveHangout(e.message);}},60000);
    }catch(e){if(epoch===hangout.epoch)await leaveHangout(e.message||'Could not join the room.');}
  }
  async function hoAction(action){
    if(action==='join')return joinHangout();if(action==='leave')return leaveHangout();const r=hangout.room;if(!r||hangout.joining||hangout.busy)return;const p=r.localParticipant;hangout.busy=true;hoRenderControls();
    try{
      if(action==='mic'&&!hangout.deaf&&!hangout.ptt&&hoMicAllowed())await p.setMicrophoneEnabled(!p.isMicrophoneEnabled);
      if(action==='cam')await p.setCameraEnabled(!p.isCameraEnabled);
      if(action==='screen'){if(!p.isScreenShareEnabled&&!navigator.mediaDevices?.getDisplayMedia)throw new Error('Screen sharing is unavailable in this browser. Try desktop Chrome or Edge.');await p.setScreenShareEnabled(!p.isScreenShareEnabled,{audio:true});}
      if(action==='deaf'){hangout.deaf=!hangout.deaf;hoAudioState();if(hangout.deaf){hangout.pttHeld=false;await p.setMicrophoneEnabled(false);}}
      if(action==='ptt'){hangout.ptt=!hangout.ptt;hangout.pttHeld=false;await p.setMicrophoneEnabled(false);}
      if(action==='audio')await r.startAudio();
      hoNotice('Connected.');
    }catch(e){hoNotice(e.message||'Could not change that setting.');}finally{if(hangout.room===r){hangout.busy=false;hoSyncMedia();hoRenderPeople();}}
  }
  async function hoPush(pressed){const r=hangout.room;if(!r||!hangout.ptt||hangout.deaf||!hoMicAllowed()||hangout.pttHeld===pressed)return;hangout.pttHeld=pressed;try{await r.localParticipant.setMicrophoneEnabled(pressed);if(hangout.room===r&&!hangout.pttHeld&&r.localParticipant.isMicrophoneEnabled)await r.localParticipant.setMicrophoneEnabled(false);}catch(e){hoNotice(e.message);}}
  document.addEventListener('keydown',e=>{if(e.code==='Space'&&hangout.ptt&&hoPanel()&&!e.repeat&&!e.target.closest?.('input,textarea,button,select,[contenteditable]')){e.preventDefault();hoPush(true);}});
  document.addEventListener('keyup',e=>{if(e.code==='Space'&&hangout.pttHeld){e.preventDefault();hoPush(false);}});window.addEventListener('blur',()=>hoPush(false));document.addEventListener('visibilitychange',()=>{if(document.hidden)hoPush(false);});
  function renderHangout(){
    if(!session)return focusLogin();if(banned)return ventMessage('Your room access is suspended.');currentView={type:'hangout'};
    content().innerHTML=`<section data-hangout><div class="vent-board-head"><h2>da hangout</h2><span data-ho-connection></span></div><p class="vent-meta">One global room. Everyone on punkch4t can join. Your mic, camera and screen stay off until you turn them on.</p><div class="ho-controls">${[['join','Join da hangout'],['mic','Unmute mic'],['deaf','Deafen'],['cam','Camera'],['screen','Share screen'],['ptt','Push to talk'],['audio','Enable audio'],['leave','Disconnect']].map(([key,label])=>`<button class="vent-action" type="button" data-ho-action="${key}">${label}</button>`).join('')}</div><p class="vent-meta" data-ho-notice role="status"></p><button type="button" class="vent-action" data-ho-ptt-key hidden>Hold to talk (or Space)</button><div class="ho-layout"><section><h3>Who's here</h3><div data-ho-people class="ho-people"></div><div data-ho-streams class="ho-streams" hidden></div></section><section class="ho-chat"><h3>Room chat</h3><p class="vent-meta">Live only. No chat history.</p><div class="ho-chat-log" data-ho-chat role="log" aria-live="polite"></div><form data-ho-chat-form><input name="message" placeholder="Say something…" aria-label="Chat message" maxlength="500" required><button type="submit">Send</button></form></section></div><p class="vent-meta">Don't share private information on mic, camera or screen. Use headphones to avoid echo.</p></section>`;
    const panel=hoPanel();for(const b of panel.querySelectorAll('[data-ho-action]'))b.onclick=()=>hoAction(b.dataset.hoAction);
    const talk=panel.querySelector('[data-ho-ptt-key]');talk.onpointerdown=e=>{e.preventDefault();talk.setPointerCapture(e.pointerId);hoPush(true);};for(const event of ['pointerup','pointercancel','lostpointercapture'])talk.addEventListener(event,()=>hoPush(false));
    panel.querySelector('[data-ho-chat-form]').onsubmit=async e=>{e.preventDefault();const r=hangout.room;if(!r||hangout.joining)return;const input=e.currentTarget.elements.message,text=input.value.trim();if(!text||Date.now()-hangout.lastMessage<700)return;hangout.lastMessage=Date.now();try{await r.localParticipant.publishData(new TextEncoder().encode(text),{reliable:true,topic:'hangout-chat'});if(hangout.room===r){hoAddChat(r.localParticipant,text);if(input.value.trim()===text)input.value='';}}catch(err){hoNotice(err.message||'Could not send message.');}};
    hoNotice(hangout.notice);hoRenderPeople();hoRenderStreams();hoRenderChat();status('Ready');
  }
  const imageTypes = {'image/jpeg':'jpg','image/png':'png','image/gif':'gif','image/webp':'webp'};
  const imageInput = (name='image', label='Image or GIF (optional, max 5 MB)') => `<label class="vent-image-field">${label}<input type="file" name="${name}" accept="image/jpeg,image/png,image/gif,image/webp"><small>Images are public. Don't upload private photos.</small></label>`;
  const imageUrl = path => path && /^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|gif|webp)$/.test(path) ? db.storage.from('punkch4t-images').getPublicUrl(path).data.publicUrl : '';
  const imageMarkup = (path, avatar=false) => {
    const url = imageUrl(path);
    if (avatar) return `<span class="vent-avatar" aria-hidden="true"><svg viewBox="0 0 32 32" fill="currentColor"><circle cx="16" cy="11" r="5.3"/><path d="M2 32v-2a14 12 0 0 1 28 0v2z"/></svg>${url ? `<img src="${esc(url)}" alt="" loading="lazy" decoding="async">` : ''}</span>`;
    if (!url) return '';
    return `<a class="vent-image-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer"><img src="${esc(url)}" alt="Post attachment" loading="lazy" decoding="async"></a>`;
  };
  document.addEventListener('error', event => {
    if (event.target instanceof HTMLImageElement && event.target.parentElement?.classList.contains('vent-avatar')) event.target.remove();
  }, true);
  async function uploadImage(file) {
    if (!file?.size) return null;
    if (!session || banned) throw new Error('You cannot upload images.');
    if (!imageTypes[file.type] || file.size>5242880) throw new Error('Choose a JPG, PNG, GIF or WebP under 5 MB.');
    const path = session.user.id+'/'+crypto.randomUUID()+'.'+imageTypes[file.type];
    const result=await db.storage.from('punkch4t-images').upload(path,file,{contentType:file.type,upsert:false});
    if(result.error)throw result.error;
    return path;
  }
  async function removeImage(path) { if(path) {try{await db.storage.from('punkch4t-images').remove([path]);}catch(_){}} }
  async function loadCommunityState() {
    banned=false; blocked=new Set();
    if(!session)return;
    const [b,bl]=await Promise.all([db.from('vent_bans').select('user_id').eq('user_id',session.user.id).maybeSingle(),db.from('vent_blocks').select('blocked_id').eq('user_id',session.user.id)]);
    if(b.error||bl.error)throw b.error||bl.error;
    banned=Boolean(b.data); blocked=new Set(bl.data.map(x=>x.blocked_id));
    if(hangout.room){hoSyncMedia();hoRenderPeople();hoRenderChat();}
  }
  const fakeEmail = username => `${username.trim().toLowerCase()}@vent.maybelinesdiary.com`;
  const legacyEmail = email => /@vent\.maybelinesdiary\.com$/i.test(email);
  const authRedirect = 'https://mayb3line.com/';
  let recovering = false;
  const authStatus = (message, state = '') => { const box = document.getElementById('ventAuthStatus'); box.textContent = message; box.dataset.state = state; };
  const authError = error => {
    const message = String(error?.message || error || 'Something went wrong.');
    if (/invalid login credentials/i.test(message)) return 'That email, username or password is incorrect.';
    if (/email not confirmed/i.test(message)) return 'Please confirm your email before logging in.';
    if (/already registered|already exists/i.test(message)) return 'An account with that email or username already exists.';
    if (/saving new user/i.test(message)) return 'Could not create the account. Check that your username is available and try again.';
    if (/security purposes|rate limit|too many requests/i.test(message)) return 'Too many attempts. Wait one minute, then try once more.';
    return message;
  };
  async function withAuthButton(form, task) {
    const button = form.querySelector('[type="submit"]');
    if (button.disabled) return;
    const label = button.textContent;
    button.disabled = true;
    button.textContent = 'Please wait…';
    try { await task(); } catch (error) { authStatus(authError(error), 'error'); }
    finally { button.disabled = false; button.textContent = label; }
  }

  function ventDialog({ title = 'punkch4t', message = '', label = 'Message', value = null, confirmText = 'OK', cancelText = 'Cancel', danger = false } = {}) {
    const dialog = document.getElementById('ventSiteDialog');
    const field = document.getElementById('ventSiteDialogField');
    const input = document.getElementById('ventSiteDialogInput');
    const cancel = document.getElementById('ventSiteDialogCancel');
    const confirmButton = document.getElementById('ventSiteDialogConfirm');
    document.getElementById('ventSiteDialogTitle').textContent = title;
    document.getElementById('ventSiteDialogMessage').textContent = message;
    document.getElementById('ventSiteDialogLabel').textContent = label;
    field.hidden = value === null;
    input.value = value ?? '';
    cancel.hidden = cancelText === null;
    cancel.textContent = cancelText || 'Cancel';
    confirmButton.textContent = confirmText;
    confirmButton.classList.toggle('danger', danger);
    dialog.returnValue = 'cancel';
    return new Promise(resolve => {
      dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm' ? (value === null ? true : input.value) : null), { once: true });
      dialog.showModal();
      setTimeout(() => (value === null ? confirmButton : input).focus(), 20);
    });
  }
  const ventMessage = (message, title = 'punkch4t') => ventDialog({ title, message, cancelText: null });
  const ventConfirm = (message, title = 'Please confirm') => ventDialog({ title, message, confirmText: 'Delete', danger: true });
  const ventPrompt = (message, value = '', title = 'punkch4t') => ventDialog({ title, label: message, value });

  function updateUnread(section = null, change = 0) {
    if (section) unread[section] = Math.max(0, (unread[section] || 0) + change);
    localStorage.setItem('vent-unread-sections', JSON.stringify(unread));
    const total = unread.forum + unread.profile + unread.friends + unread.messages + unread.moderation;
    ['ventDesktopBadge', 'ventTaskBadge'].forEach(id => {
      const badge = document.getElementById(id);
      badge.textContent = total > 99 ? '99+' : String(total);
      badge.hidden = total === 0;
    });
    [['ventForumBadge','forum'],['ventProfileBadge','profile'],['ventFriendsBadge','friends'],['ventMessagesBadge','messages'],['ventModerationBadge','moderation']].forEach(([id,key]) => { const badge=document.getElementById(id); badge.textContent=unread[key]>99?'99+':String(unread[key]); badge.hidden=unread[key]===0; });
    syncNavAccount();
  }

  function clearUnread(section) { if (!section) return; unread[section] = 0; updateUnread(); }

  function openNotification(section, action) {
    window.openMayb3lineWindow?.('ivent');
    clearUnread(section);
    setTimeout(() => action?.(), 80);
  }

  function showVentNotification(section, title, message, action) {
    if (section) updateUnread(section, 1);
    const toast = document.createElement('article');
    toast.className = 'vent-toast';
    const heading = document.createElement('div');
    heading.className = 'vent-toast-title';
    const titleText = document.createElement('span');
    const dot = document.createElement('span');
    dot.setAttribute('aria-hidden', 'true');
    dot.style.cssText = 'display:inline-block;width:8px;height:8px;border-radius:50%;background:#ff4baa;margin-right:7px;vertical-align:1px';
    titleText.append(dot, document.createTextNode(title));
    const close = document.createElement('button');
    close.type = 'button'; close.textContent = '×'; close.setAttribute('aria-label', 'Dismiss notification');
    const body = document.createElement('button');
    body.type = 'button'; body.className = 'vent-toast-body'; body.textContent = message;
    toast.setAttribute('role', 'status');
    heading.append(titleText, close); toast.append(heading, body);
    const stack = document.getElementById('ventNotificationStack');
    if (!stack) return;
    stack.prepend(toast);
    while (stack.children.length > 5) stack.lastElementChild.remove();
    close.addEventListener('click', () => toast.remove());
    body.addEventListener('click', () => { toast.remove(); if (action) openNotification(section, action); });
    setTimeout(() => toast.remove(), 12000);
    if ('Notification' in window && Notification.permission === 'granted') {
      try { const notification = new Notification(`punkch4t · ${title}`, {body: section === 'messages' ? 'You have a new private message.' : message}); notification.onclick = () => { window.focus(); if (action) openNotification(section, action); notification.close(); }; setTimeout(() => notification.close(), 12000); } catch (_) { /* In-page notifications remain available. */ }
    }
  }

  // Successful actions get a confirmation, without creating unread badges for your own activity.
  const activity = (title, message, action) => showVentNotification(null, title, message, action);

  const welcomedUsers = new Set();
  function notifyWelcome(user, username) {
    if (!user?.id || !user.email_confirmed_at || welcomedUsers.has(user.id)) return;
    const recentlyCreated = Date.now() - Date.parse(user.created_at) < 86400000;
    if (!recentlyCreated) return;
    welcomedUsers.add(user.id);
    try {
      const key = `punkch4t-welcomed:${user.id}`;
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, '1');
    } catch (_) { /* Still deduplicate within this page. */ }
    activity('Welcome to punkch4t!', `Your email is confirmed and your account is ready, ${username}.`, () => renderProfile());
  }

  async function notifyPublishedPost(postId, userId) {
    const result = await db.from('posts').select('id', { count: 'exact', head: true }).eq('author_id', userId);
    if (session?.user.id !== userId) return;
    let first = !result.error && result.count === 1;
    try {
      const key = `punkch4t-first-post:${userId}`;
      if (localStorage.getItem(key)) first = false;
      localStorage.setItem(key, '1');
    } catch (_) { /* Count still works when storage is unavailable. */ }
    activity(first ? 'First post!' : 'Post published', first ? 'You just made your first punkch4t post. Welcome to the Diary!' : 'Your new discussion is live.', () => renderThread(postId));
  }

  async function notificationUsername(userId) {
    if (!userId) return 'Someone';
    const result = await db.from('profiles').select('username').eq('id', userId).maybeSingle();
    return result.data?.username || 'Someone';
  }

  function eventKey(table, row) {
    if (table === 'friendships') return `${table}:${row.id}:${row.status}:${row.updated_at}`;
    if (table === 'likes') return `${table}:${row.user_id}:${row.post_id}`;
    return `${table}:${row.id}`;
  }

  function rememberEvent(table, row) {
    const key = eventKey(table, row);
    if (seenEvents.has(key)) return false;
    seenEvents.add(key);
    if (seenEvents.size > 1200) seenEvents.delete(seenEvents.values().next().value);
    return true;
  }

  async function handleLiveEvent(table, payload) {
    const row = payload.new || {};
    if (blocked.has(row.author_id || row.sender_id || row.requester_id || row.user_id)) return;
    if (!rememberEvent(table, row)) return;
    if (table === 'posts' && payload.eventType === 'INSERT' && row.author_id !== session?.user.id) {
      const username = await notificationUsername(row.author_id);
      showVentNotification('forum', 'New post', `${username} posted “${row.title || 'a new discussion'}”.`, () => renderThread(row.id));
    }
    if (table === 'replies' && payload.eventType === 'INSERT' && row.author_id !== session?.user.id) {
      const username = await notificationUsername(row.author_id);
      let personal = false;
      if (session) {
        const post = await db.from('posts').select('author_id').eq('id', row.post_id).maybeSingle();
        personal = post.data?.author_id === session?.user.id;
        if (!personal && row.parent_reply_id && session) {
          const parent = await db.from('replies').select('author_id').eq('id', row.parent_reply_id).maybeSingle();
          personal = parent.data?.author_id === session?.user.id;
        }
      }
      showVentNotification(personal ? 'profile' : 'forum', personal ? 'New reply to you' : 'New reply', `${username} added a reply.`, () => renderThread(row.post_id));
    }
    if (table === 'friendships' && session && payload.eventType === 'INSERT' && row.addressee_id === session.user.id) {
      const username = await notificationUsername(row.requester_id);
      showVentNotification('friends', 'New friend request', `${username} wants to add you as a friend.`, renderFriends);
    }
    if (table === 'friendships' && session && payload.eventType === 'UPDATE' && row.status === 'accepted' && row.requester_id === session.user.id) {
      const username = await notificationUsername(row.addressee_id);
      showVentNotification('friends', 'Friend request accepted', `${username} accepted your friend request.`, renderFriends);
    }
    if (table === 'messages' && session && payload.eventType === 'INSERT' && row.recipient_id === session.user.id && row.sender_id !== session.user.id) {
      const username = await notificationUsername(row.sender_id);
      const preview = String(row.body || '').slice(0, 90);
      showVentNotification('messages', 'New message', `${username}: ${preview}`, () => renderConversation(row.sender_id));
      if (currentView.type === 'conversation' && currentView.userId === row.sender_id) renderConversation(row.sender_id);
    }
    if (table === 'likes' && session && payload.eventType === 'INSERT' && row.user_id !== session.user.id) {
      const postResult = await db.from('posts').select('author_id,title').eq('id', row.post_id).maybeSingle();
      if (postResult.data?.author_id === session.user.id) {
        const username = await notificationUsername(row.user_id);
        showVentNotification('profile', 'New like', `${username} liked “${postResult.data.title}”.`, () => renderThread(row.post_id));
      }
    }
    if (table === 'reports' && staff() && payload.eventType === 'INSERT' && row.reporter_id !== session?.user.id) {
      showVentNotification('moderation', 'New report', 'A new report needs moderator review.', renderModeration);
    }
  }

  async function fetchNotificationRows() {
    const publicRequests = [
      db.from('posts').select('id,author_id,title,created_at').order('created_at',{ascending:false}).limit(50),
      db.from('replies').select('id,post_id,author_id,parent_reply_id,created_at').order('created_at',{ascending:false}).limit(50),
      db.from('likes').select('user_id,post_id,created_at').order('created_at',{ascending:false}).limit(50)
    ];
    const privateRequests = session ? [
      db.from('friendships').select('id,requester_id,addressee_id,status,updated_at').order('updated_at',{ascending:false}).limit(50),
      db.from('messages').select('id,sender_id,recipient_id,body,created_at').order('created_at',{ascending:false}).limit(50)
    ] : [];
    if (staff()) privateRequests.push(db.from('reports').select('id,reporter_id,created_at').order('created_at',{ascending:false}).limit(50));
    const results = await Promise.all([...publicRequests,...privateRequests]);
    const tables = ['posts','replies','likes',...(session?['friendships','messages']:[]),...(staff()?['reports']:[])];
    return results.map((result,index)=>({table:tables[index],rows:result.data||[]}));
  }

  async function primeNotifications() {
    const groups = await fetchNotificationRows();
    groups.forEach(group => group.rows.forEach(row => rememberEvent(group.table,row)));
    if (session) {
      const friendships = groups.find(group => group.table === 'friendships')?.rows || [];
      const pendingForMe = friendships.filter(row => row.status === 'pending' && row.addressee_id === session.user.id).length;
      if (pendingForMe > unread.friends) { unread.friends = pendingForMe; updateUnread(); }
    }
  }

  async function pollNotifications() {
    if (pollingNotifications) return;
    pollingNotifications = true;
    try {
      const groups = await fetchNotificationRows();
      for (const group of groups) {
        for (const row of [...group.rows].reverse()) {
          if (seenEvents.has(eventKey(group.table,row))) continue;
          const eventType = group.table === 'friendships' && row.status === 'accepted' ? 'UPDATE' : 'INSERT';
          await handleLiveEvent(group.table,{eventType,new:row});
        }
      }
    } catch (error) { console.warn('Vent notification check failed',error); }
    finally { pollingNotifications = false; }
  }

  function showError(error) {
    console.error(error);
    status('Error');
    content().innerHTML = `<div class="vent-error"><b>punkch4t could not complete that.</b><br>${esc(error?.message || error)}</div>`;
  }

  async function loadIdentity() {
    const result = await db.auth.getSession();
    session = result.data.session;
    profile = null;
    if (session) {
      const found = await db.from('profiles').select('*').eq('id', session.user.id).single();
      if (found.error) throw found.error;
      profile = found.data;
      notifyWelcome(session.user, profile.username);
    }
    await loadCommunityState();
    if(hangout.userId&&(!session||session.user.id!==hangout.userId||banned))await leaveHangout('Your room access ended.');
    else if(hangout.room)hoSyncMedia();
    document.getElementById('ventAuth').hidden = Boolean(session) && !recovering;
    document.getElementById('ventLogoutBtn').hidden = !session;
    document.getElementById('ventModerateBtn').hidden = !staff();
    document.getElementById('ventModerateBtn').firstChild.textContent=owner()?'Owner ': 'Admin ';
    syncNavAccount();
    document.getElementById('ventUserStatus').textContent = profile ? `Signed in: ${profile.username}${banned?' · Posting suspended':''}` : 'Guest';
  }

  async function loadCategories() {
    const result = await db.from('categories').select('*').order('sort_order').order('id');
    if (result.error) throw result.error;
    categories = result.data;
    syncCategoryOptions();
  }
  function syncCategoryOptions() {
    const select = document.querySelector('#ventPostForm select[name="category"]');
    const selected = select.value;
    select.replaceChildren(...categories.map(category => { const option = document.createElement('option'); option.value = category.id; option.textContent = category.name; return option; }));
    if(categories.some(category=>String(category.id)===selected))select.value=selected;
  }

  async function renderHome() {
    const view = { type: 'home' };currentView=view;
    status('Loading boards…');
    try{await loadCategories();}catch(error){return showError(error);}
    const [postsResult, repliesResult] = await Promise.all([
      db.from('posts').select('id,category_id,author_id,title,created_at,profiles!posts_author_id_fkey(username,avatar_path)').order('created_at', { ascending: false }),
      db.from('replies').select('id,post_id')
    ]);
    if(currentView!==view)return;
    if (postsResult.error) return showError(postsResult.error);
    if (repliesResult.error) return showError(repliesResult.error);
    const posts = postsResult.data.filter(p=>!blocked.has(p.author_id));
    const replies = repliesResult.data;
    content().innerHTML = `<div class="vent-board-head"><h2>Forum Index</h2><div class="vent-thread-tools"><span>${posts.length} discussion${posts.length === 1 ? '' : 's'}</span>${owner()?'<button class="vent-action" type="button" data-index-edit-boards>Edit boards</button><button class="vent-action" type="button" data-index-add-board>+ Add board</button>':''}</div></div><table class="vent-table"><thead><tr><th colspan="2">Board</th><th>Topics</th><th>Posts</th><th>Last post</th></tr></thead><tbody>${categories.map(category => {
      const boardPosts = posts.filter(post => post.category_id === category.id);
      const replyCount = replies.filter(reply => boardPosts.some(post => post.id === reply.post_id)).length;
      const latest = boardPosts[0];
      return `<tr><td class="vent-board-icon">▣</td><td><button data-category="${category.id}">${esc(category.name)}</button>${category.description?`<div class="vent-meta">${esc(category.description)}</div>`:''}</td><td>${boardPosts.length}</td><td>${boardPosts.length + replyCount}</td><td>${latest ? `${when(latest.created_at)}<div class="vent-meta">by <button data-profile="${latest.author_id}">${imageMarkup(latest.profiles?.avatar_path,true)}${esc(latest.profiles?.username || 'unknown')}</button></div>` : '—'}</td></tr>`;
    }).join('')}</tbody></table>`;
    content().querySelector('[data-index-edit-boards]')?.addEventListener('click',()=>renderOwnerBoards());
    content().querySelector('[data-index-add-board]')?.addEventListener('click',()=>renderOwnerBoards('new'));
    content().querySelectorAll('[data-category]').forEach(button => button.addEventListener('click', () => renderCategory(Number(button.dataset.category))));
    content().querySelectorAll('[data-profile]').forEach(button => button.addEventListener('click', event => { event.stopPropagation(); renderProfile(button.dataset.profile); }));
    status('Ready');
  }

  async function renderCategory(categoryId, query = '') {
    const category = categories.find(item => item.id === categoryId);
    currentView = { type: 'category', categoryId, query };
    status('Loading discussions…');
    let request = db.from('posts').select('id,author_id,title,body,image_path,is_pinned,created_at,updated_at,is_locked,profiles!posts_author_id_fkey(username,avatar_path),replies(count),likes(count)').order('is_pinned',{ascending:false}).order('updated_at', { ascending: false });
    if(categoryId!=null)request=request.eq('category_id',categoryId);
    if (query) request = request.or(`title.ilike.%${query.replace(/[%_,()]/g, '')}%,body.ilike.%${query.replace(/[%_,()]/g, '')}%`);
    const result = await request;
    if (result.error) return showError(result.error);
    const visiblePosts=result.data.filter(p=>!blocked.has(p.author_id));
    content().innerHTML = `<div class="vent-board-head"><div class="vent-breadcrumbs"><button data-home>Forum Index</button> » ${esc(category?.name || 'Search')}</div><div class="vent-thread-tools"><button class="vent-action" data-catalogue>${catalogue?'List view':'Catalogue'}</button><button class="vent-action" data-compose>New Post</button></div></div><div class="vent-post-list vent-chan-list ${catalogue?'vent-catalogue':''}">${visiblePosts.length ? visiblePosts.map(post => `<article class="vent-post-row vent-chan-preview"><div class="vent-preview-info">${post.image_path?imageMarkup(post.image_path):''}<button class="vent-preview-title" data-post="${post.id}">${post.is_pinned?'[Pinned] ':''}${post.is_locked ? '[Locked] ' : ''}${esc(post.title)}</button><div class="vent-meta"><button data-profile="${post.author_id}">${imageMarkup(post.profiles?.avatar_path,true)}${esc(post.profiles?.username || 'unknown')}</button> · No.P${post.id} · ${when(post.created_at)}</div><div class="vent-preview-body">${esc(post.body.slice(0,240))}${post.body.length > 240 ? '…' : ''}</div><div class="vent-preview-footer"><span class="vent-meta">${post.replies?.[0]?.count || 0} replies · ${post.likes?.[0]?.count || 0} likes</span><button data-post="${post.id}">[View thread]</button><span class="vent-meta">Updated ${when(post.updated_at)}</span></div></div></article>`).join('') : '<div class="vent-empty">No discussions here yet.</div>'}</div>`;
    content().querySelector('[data-catalogue]').addEventListener('click',()=>{catalogue=!catalogue;renderCategory(categoryId,query);});
    content().querySelector('[data-home]').addEventListener('click', renderHome);
    content().querySelector('[data-compose]').addEventListener('click',()=>{if(categoryId!=null)document.querySelector('#ventPostForm select[name="category"]').value=categoryId;openComposer();});
    content().querySelectorAll('[data-post]').forEach(button => button.addEventListener('click', () => renderThread(Number(button.dataset.post))));
    content().querySelectorAll('[data-profile]').forEach(button => button.addEventListener('click', () => renderProfile(button.dataset.profile)));
    status(`${visiblePosts.length} discussion(s)`);
  }

  const postRef = (kind, id) => (kind === 'post' ? 'P' : 'R') + String(id);
  const refLink = ref => `<button type="button" class="vent-quote-ref" data-jump-ref="${esc(ref)}">&gt;&gt;${esc(ref)}</button>`;
  function formatPostBody(body, validRefs) {
    return String(body ?? '').split('\n').map(line => {
      const formatted = line.split(/(>>[PR]\d+\b)/gi).map(part => {
        const ref = part.slice(2).toUpperCase();
        return /^>>[PR]\d+$/i.test(part) && validRefs.has(ref) ? refLink(ref) : esc(part);
      }).join('');
      return /^>\s?[^>]/.test(line) ? `<span class="vent-greentext">${formatted}</span>` : formatted;
    }).join('\n');
  }

  function messageBlock(item, kind, original = false, canReply = false, context) {
    const mine = session?.user.id === item.author_id;
    const ref = postRef(kind, item.id);
    const parent = original ? null : context.byRef.get(postRef('reply', item.parent_reply_id)) || context.op;
    const parentRef = parent ? postRef(parent === context.op ? 'post' : 'reply', parent.id) : '';
    const children = context.children.get(ref) || [];
    const author = esc(item.profiles?.username || 'unknown');
    return `<article class="vent-message vent-chan-post ${original ? 'vent-chan-op' : 'vent-chan-reply'}" id="vent-ref-${ref}" tabindex="-1"><header class="vent-chan-header"><button class="vent-user-link" data-profile="${item.author_id}">${author}</button>${original || item.author_id === context.op.author_id ? '<span class="vent-op-tag">OP</span>' : ''}${['owner','admin','moderator'].includes(item.profiles?.role) ? `<span class="vent-role-tag">${esc(item.profiles.role)}</span>` : ''}<span class="vent-meta">${when(item.created_at)}</span><button type="button" class="vent-quote-ref vent-post-number" data-jump-ref="${ref}">No.${ref}</button>${item.is_edited ? '<span class="vent-meta">(edited)</span>' : ''}</header>${parent ? `<div class="vent-parent-ref">Replying to <span>${esc(parent.profiles?.username || 'unknown')}</span> ${refLink(parentRef)}</div>` : ''}<div class="vent-message-body"><div class="vent-post-text">${formatPostBody(item.body, context.validRefs)}</div>${children.length ? `<div class="vent-backrefs">Replies: ${children.map(refLink).join(' ')}</div>` : ''}<footer>${original ? `<button class="vent-action" data-like="${item.id}">♥ Like (${item.likes?.[0]?.count || 0})</button>` : ''}${canReply ? `<button class="vent-action" data-reply-to="${original ? '' : item.id}" data-reply-ref="${ref}" data-reply-name="${author}">Reply</button>` : ''}${mine || staff() ? `<button class="vent-action" data-edit-${kind}="${item.id}">Edit</button><button class="vent-action" data-delete-${kind}="${item.id}">Delete</button>` : ''}<button class="vent-action" data-report-${kind}="${item.id}">Report</button>${original && staff() ? `<button class="vent-action" data-lock="${item.id}">${item.is_locked ? 'Unlock' : 'Lock'} thread</button>` : ''}</footer></div></article>`;
  }

  async function renderThread(postId) {
    const previous = currentView.type === 'thread' && String(currentView.postId) === String(postId) ? content().querySelector('#ventReplyForm') : null;
    const draft = previous?.elements.body.value || '';
    const draftTarget = previous?.dataset.replyRef || '';
    const draftImage = previous?.elements.image?.files[0];
    currentView = { type: 'thread', postId };
    status('Opening discussion…');
    const [postResult, repliesResult] = await Promise.all([
      db.from('posts').select('*,profiles!posts_author_id_fkey(username,role,avatar_path),categories(name),likes(count)').eq('id', postId).single(),
      db.from('replies').select('*,profiles!replies_author_id_fkey(username,role,avatar_path)').eq('post_id', postId).order('created_at')
    ]);
    if (postResult.error) return showError(postResult.error);
    if (repliesResult.error) return showError(repliesResult.error);
    const post = postResult.data;
    if (currentView.type !== 'thread' || String(currentView.postId) !== String(postId)) return;
    const replies = repliesResult.data.filter(r=>!blocked.has(r.author_id));
    const opRef = postRef('post', post.id);
    const byRef = new Map([[opRef, post], ...replies.map(reply => [postRef('reply', reply.id), reply])]);
    const children = new Map();
    for (const reply of replies) {
      const candidate = postRef('reply', reply.parent_reply_id);
      const parent = byRef.has(candidate) ? candidate : opRef;
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent).push(postRef('reply', reply.id));
    }
    const context = {op:post, byRef, children, validRefs:new Set(byRef.keys())};
    const canReply = Boolean(session && !banned && !post.is_locked && !blocked.has(post.author_id));
    content().innerHTML = `<div class="vent-board-head"><div class="vent-breadcrumbs"><button data-home>Forum Index</button> » <button data-category="${post.category_id}">${esc(post.categories?.name||categories.find(c=>c.id===post.category_id)?.name||'Board')}</button></div><div class="vent-thread-tools"><span class="vent-meta">${post.is_locked ? 'Locked' : 'Open'} · ${replies.length} ${replies.length === 1 ? 'reply' : 'replies'}</span><button class="vent-action" data-refresh-thread>Refresh</button>${canReply ? '<button class="vent-action" data-bottom-reply>Reply</button>' : ''}</div></div><div class="vent-thread-title">${esc(post.title)}</div><div class="vent-chan-thread">${messageBlock(post, 'post', true, canReply, context)}<div class="vent-replies-tree">${replies.map(reply => messageBlock(reply, 'reply', false, canReply, context)).join('')}</div></div>${post.is_locked ? '<div class="vent-empty">This discussion is locked.</div>' : session ? '<form class="vent-reply-form" id="ventReplyForm"><div class="vent-reply-heading"><b id="ventReplyHeading">Reply to the post</b><button class="vent-action" id="ventCancelReply" type="button" hidden>Cancel</button></div><textarea name="body" maxlength="5000" placeholder="Write a reply..." aria-label="Reply" required></textarea><div class="vent-meta">Use &gt; to quote a line.</div><button class="vent-action" type="submit">Post reply</button></form>' : '<div class="vent-empty">Log in above to reply.</div>'}`;
    content().querySelector('[data-home]').addEventListener('click', renderHome);
    content().querySelector('[data-category]').addEventListener('click', () => renderCategory(post.category_id));
    let replyForm = content().querySelector('#ventReplyForm');
    if(blocked.has(post.author_id)) {
      content().querySelector('.vent-chan-op').replaceChildren(document.createTextNode('Post hidden because you blocked this user.'));
    }
    if(!canReply && replyForm){replyForm.replaceWith(Object.assign(document.createElement('p'),{textContent:'You cannot reply to this thread.'}));replyForm=null;}
    if(canReply && replyForm) {
      replyForm.querySelector('textarea').insertAdjacentHTML('afterend',imageInput());
      replyForm.elements.body.required=false;
      if(draftImage && typeof DataTransfer!=='undefined'){const transfer=new DataTransfer();transfer.items.add(draftImage);replyForm.elements.image.files=transfer.files;}
    }
    content().querySelectorAll('.vent-chan-post').forEach(card=>{
      const item=byRef.get(card.id.replace('vent-ref-',''));
      if(!item||blocked.has(item.author_id))return;
      card.querySelector('.vent-chan-header')?.insertAdjacentHTML('afterbegin',imageMarkup(item.profiles?.avatar_path,true));
      card.querySelector('.vent-post-text')?.insertAdjacentHTML('beforebegin',imageMarkup(item.image_path));
    });
    const threadTools=content().querySelector('.vent-thread-tools');
    if(post.is_pinned)threadTools.insertAdjacentHTML('afterbegin','<span class="vent-op-tag">Pinned</span>');
    if(session){
      const saved=await db.from('vent_bookmarks').select('post_id').eq('user_id',session.user.id).eq('post_id',postId).maybeSingle();
      if(!saved.error && currentView.type==='thread' && String(currentView.postId)===String(postId)){
        const button=document.createElement('button');button.className='vent-action';button.textContent=saved.data?'Remove bookmark':'Bookmark';
        threadTools.append(button);
        button.onclick=async()=>{button.disabled=true;const r=saved.data?await db.from('vent_bookmarks').delete().eq('user_id',session.user.id).eq('post_id',postId):await db.from('vent_bookmarks').insert({user_id:session.user.id,post_id:postId});if(r.error){button.disabled=false;return ventMessage(r.error.message);}renderThread(postId);};
      }
    }
    if(currentView.type!=='thread'||String(currentView.postId)!==String(postId))return;
    if(staff()){
      const pin=document.createElement('button');pin.className='vent-action';pin.textContent=post.is_pinned?'Unpin':'Pin thread';threadTools.append(pin);
      pin.onclick=async()=>{const r=await db.from('posts').update({is_pinned:!post.is_pinned}).eq('id',postId);if(r.error)return ventMessage(r.error.message);renderThread(postId);};
    }
    if(owner()&&categories.some(c=>c.id!==post.category_id)){
      const select=document.createElement('select');select.setAttribute('aria-label','Move thread to board');
      for(const board of categories){const option=document.createElement('option');option.value=board.id;option.textContent=board.name;select.append(option);}select.value=post.category_id;
      const move=document.createElement('button');move.className='vent-action';move.textContent='Move thread';threadTools.append(select,move);
      move.onclick=async()=>{const board=categories.find(c=>String(c.id)===select.value);if(!owner()||!board||board.id===post.category_id)return;if(!await ventDialog({title:'Move thread',message:`Move this thread to ${board.name}?`,confirmText:'Move'}))return;const r=await db.rpc('vent_move_thread',{thread_id:post.id,board_id:board.id});if(r.error)return ventMessage(r.error.message);renderThread(postId);};
    }
    let replyParentId = null;
    const resetReplyTarget = () => { replyParentId = null; if (!replyForm) return; replyForm.dataset.replyRef = ''; replyForm.querySelector('#ventReplyHeading').textContent = 'Reply to the post'; replyForm.querySelector('#ventCancelReply').hidden = true; };
    function targetReply(ref, focus = true) {
      if (!replyForm || !byRef.has(ref)) return;
      const target = byRef.get(ref);
      replyParentId = ref === opRef ? null : target.id;
      replyForm.dataset.replyRef = ref;
      replyForm.querySelector('#ventReplyHeading').textContent = `Replying to ${target.profiles?.username || 'unknown'} (No.${ref})`;
      replyForm.querySelector('#ventCancelReply').hidden = false;
      if (focus) { replyForm.scrollIntoView({behavior:'smooth',block:'center'}); replyForm.elements.body.focus({preventScroll:true}); }
    }
    if (replyForm) { replyForm.elements.body.value = draft; if (draftTarget) targetReply(draftTarget, false); }
    content().querySelectorAll('[data-reply-to]').forEach(button => button.addEventListener('click', () => targetReply(button.dataset.replyRef)));
    content().querySelectorAll('[data-jump-ref]').forEach(button => button.addEventListener('click', () => {
      const target = document.getElementById('vent-ref-' + button.dataset.jumpRef);
      if (!target) return;
      target.scrollIntoView({behavior:'smooth',block:'center'});
      target.focus({preventScroll:true});
      target.classList.add('vent-ref-highlight');
      setTimeout(() => target.classList.remove('vent-ref-highlight'), 1800);
    }));
    content().querySelector('[data-refresh-thread]').addEventListener('click', () => renderThread(postId));
    content().querySelector('[data-bottom-reply]')?.addEventListener('click', () => targetReply(opRef));
    replyForm?.querySelector('#ventCancelReply').addEventListener('click', resetReplyTarget);
    replyForm?.addEventListener('submit', async event => {
      event.preventDefault();
      const submit = replyForm.querySelector('[type="submit"]');
      if (submit.disabled || !session || !canReply) return;
      const body = replyForm.elements.body.value.trim();
      const file=replyForm.elements.image?.files[0];
      if (!body && !file) return ventMessage('Write something or attach an image.', 'Empty reply');
      submit.disabled = true;
      let path=null, published=false;
      try {
        path=await uploadImage(file);
        const result = await db.from('replies').insert({post_id:postId,author_id:session.user.id,body:body||'[Image]',parent_reply_id:replyParentId,image_path:path});
        if (result.error) throw result.error;
        published=true;
        replyForm.reset(); resetReplyTarget();
        activity('Reply published', 'Your reply is now visible.', () => renderThread(postId));
        if (currentView.type === 'thread' && String(currentView.postId) === String(postId)) await renderThread(postId);
      } catch (error) { if(!published)await removeImage(path);await ventMessage(error.message, 'Could not post reply'); }
      finally { submit.disabled = false; }
    });
    bindThreadActions(post, replies);
    content().querySelectorAll('[data-profile]').forEach(button=>button.addEventListener('click',()=>renderProfile(button.dataset.profile)));
    status('Ready');
  }

  function bindThreadActions(post, replies) {
    content().querySelector('[data-like]')?.addEventListener('click', async () => {
      if (!session) return focusLogin();
      const existing = await db.from('likes').select('post_id').eq('post_id',post.id).eq('user_id',session.user.id).maybeSingle();
      const result = existing.data ? await db.from('likes').delete().eq('post_id',post.id).eq('user_id',session.user.id) : await db.from('likes').insert({post_id:post.id,user_id:session.user.id});
      if (result.error) return ventMessage(result.error.message, 'Could not update like'); activity(existing.data ? 'Like removed' : 'Post liked', existing.data ? 'Your like was removed.' : 'You liked this discussion.', () => renderThread(post.id)); renderThread(post.id);
    });
    content().querySelectorAll('[data-report-post],[data-report-reply]').forEach(button => button.addEventListener('click', async () => { if (!session) return focusLogin(); const reason = await ventPrompt('Why are you reporting this?', '', 'Report message'); if (!reason?.trim()) return; const payload={reporter_id:session.user.id,reason:reason.trim()}; if (button.hasAttribute('data-report-post')) payload.post_id=Number(button.dataset.reportPost); else payload.reply_id=Number(button.dataset.reportReply); const result=await db.from('reports').insert(payload); await ventMessage(result.error ? result.error.message : 'Report sent privately to moderators.', result.error ? 'Could not send report' : 'Report sent'); }));
    content().querySelectorAll('[data-edit-post],[data-edit-reply]').forEach(button => button.addEventListener('click', async () => { const isPost=button.hasAttribute('data-edit-post'); const id=Number(isPost?button.dataset.editPost:button.dataset.editReply); const current=isPost?post.body:replies.find(reply=>String(reply.id)===String(id))?.body; if(current==null)return; const body=await ventPrompt('Edit message',current,'Edit message'); if(!body?.trim())return; const result=await db.from(isPost?'posts':'replies').update({body:body.trim(),is_edited:true,updated_at:new Date().toISOString()}).eq('id',id); if(result.error)await ventMessage(result.error.message,'Could not edit message'); else { activity('Changes saved', 'Your message was updated.', () => renderThread(post.id)); renderThread(post.id); } }));
    content().querySelectorAll('[data-delete-post],[data-delete-reply]').forEach(button => button.addEventListener('click', async () => { if(!await ventConfirm('Delete this permanently?'))return; const isPost=button.hasAttribute('data-delete-post'); const id=Number(isPost?button.dataset.deletePost:button.dataset.deleteReply); const item=isPost?post:replies.find(r=>String(r.id)===String(id));const result=await db.from(isPost?'posts':'replies').delete().eq('id',id); if(result.error)await ventMessage(result.error.message,'Could not delete message'); else { await removeImage(item?.image_path); if(isPost&&staff())await Promise.all(replies.map(r=>removeImage(r.image_path)));activity(isPost ? 'Post deleted' : 'Reply deleted', 'Your content has been removed.'); isPost?renderHome():renderThread(post.id); } }));
    content().querySelector('[data-lock]')?.addEventListener('click',async()=>{const result=await db.from('posts').update({is_locked:!post.is_locked}).eq('id',post.id);if(result.error)await ventMessage(result.error.message,'Could not update thread');else { activity(post.is_locked ? 'Discussion unlocked' : 'Discussion locked', 'Thread settings updated.', () => renderThread(post.id)); renderThread(post.id); }});
  }

  function focusLogin() { const tab=document.querySelector('[data-auth-tab="login"]');tab.click();document.getElementById('ventAuth').hidden=false;document.getElementById('ventAuth').scrollIntoView({behavior:'smooth'});authStatus('Log in to do that.');setTimeout(()=>document.querySelector('#ventLoginForm input[name="username"]').focus(),250); }
  function openComposer() { if(!session)return focusLogin();if(banned)return ventMessage('Your posting access is suspended.');document.getElementById('ventComposer').showModal(); }

  async function friendshipWith(userId) {
    if(!session||userId===session.user.id)return null;
    const result=await db.from('friendships').select('*').or(`and(requester_id.eq.${session.user.id},addressee_id.eq.${userId}),and(requester_id.eq.${userId},addressee_id.eq.${session.user.id})`).maybeSingle();
    if(result.error)throw result.error;return result.data;
  }

  async function renderProfile(userId=session?.user.id) {
    if(!session)return focusLogin();const view={type:'profile',userId};currentView=view;status('Loading profile…');
    const [personResult,postsResult]=await Promise.all([db.from('profiles').select('*').eq('id',userId).single(),db.from('posts').select('id',{count:'exact',head:true}).eq('author_id',userId)]);
    if(currentView!==view||!session)return;
    if(personResult.error)return showError(personResult.error);const person=personResult.data;const mine=userId===session.user.id;let friendship=null;if(!mine)friendship=await friendshipWith(userId);
    if(currentView!==view||!session)return;
    let action='';
    if(!mine&&!friendship)action=`<button class="vent-action" data-add-friend>Add friend</button>`;
    else if(!mine&&friendship.status==='pending'&&friendship.addressee_id===session.user.id)action=`<button class="vent-action" data-accept-friend>Accept friend request</button><button class="vent-action" data-remove-friend>Decline</button>`;
    else if(!mine&&friendship.status==='pending')action=`<button class="vent-action" disabled>Friend request sent</button><button class="vent-action" data-remove-friend>Cancel request</button>`;
    else if(!mine&&friendship.status==='accepted')action=`<button class="vent-action" data-message-user>Message</button><button class="vent-action" data-remove-friend>Remove friend</button>`;
    if(blocked.has(userId))action='';
    content().innerHTML=`<div class="vent-profile">${imageMarkup(person.avatar_path,true)}<h2>${esc(person.username)} ${['owner','admin','moderator'].includes(person.role)?`<span class="vent-role-tag">${esc(person.role)}</span>`:''}</h2><p>Joined ${when(person.joined_at)} · ${postsResult.count||0} discussions</p><p>${esc(person.bio)||'<span class="vent-meta">No bio yet.</span>'}</p><div class="vent-profile-actions">${action}${mine?'<button class="vent-action" type="button" data-edit-profile>Edit profile</button>':`<button class="vent-action" data-block-user>${blocked.has(userId)?'Unblock':'Block user'}</button>`}</div></div>`;
    content().querySelector('[data-edit-profile]')?.addEventListener('click',()=>renderProfileEditor(person));
    content().querySelector('[data-block-user]')?.addEventListener('click',async()=>{
      const wasBlocked=blocked.has(userId);
      if(!wasBlocked&&!await ventDialog({title:'Block user',message:'Hide their posts and stop messages and friend requests? This also removes your friendship.',confirmText:'Block'}))return;
      const r=wasBlocked?await db.from('vent_blocks').delete().eq('user_id',session.user.id).eq('blocked_id',userId):await db.from('vent_blocks').insert({user_id:session.user.id,blocked_id:userId});
      if(r.error)return ventMessage(r.error.message);await loadCommunityState();renderProfile(userId);
    });
    content().querySelector('[data-add-friend]')?.addEventListener('click',async()=>{const result=await db.from('friendships').insert({requester_id:session.user.id,addressee_id:userId});if(result.error)await ventMessage(result.error.message,'Could not add friend');else { activity('Friend request sent', `Your friend request to ${person.username} was sent.`, renderFriends); renderProfile(userId); }});
    content().querySelector('[data-accept-friend]')?.addEventListener('click',async()=>{const result=await db.from('friendships').update({status:'accepted',updated_at:new Date().toISOString()}).eq('id',friendship.id);if(result.error)await ventMessage(result.error.message,'Could not accept request');else { activity('Friend added', `You and ${person.username} are now friends.`, renderFriends); renderProfile(userId); }});
    content().querySelector('[data-remove-friend]')?.addEventListener('click',async()=>{if(!await ventDialog({title:'Remove friend',message:'Remove this connection?',confirmText:'Remove',danger:true}))return;const result=await db.from('friendships').delete().eq('id',friendship.id);if(result.error)await ventMessage(result.error.message,'Could not remove friend');else { activity('Connection removed', 'Your friend list has been updated.', renderFriends); renderProfile(userId); }});
    content().querySelector('[data-message-user]')?.addEventListener('click',()=>renderConversation(userId));status('Ready');
  }

  function renderProfileEditor(person) {
    if(!session||person.id!==session.user.id)return;
    const view={type:'profileEdit',userId:person.id};currentView=view;
    const legacy=legacyEmail(session.user.email||'');
    content().innerHTML=`<div class="vent-profile vent-profile-editor"><div class="vent-board-head"><h2>Edit profile</h2></div><form id="ventProfileForm"><div class="vent-avatar-preview">${imageMarkup(person.avatar_path,true)}<div class="vent-avatar-controls"><strong>Profile picture</strong><button class="vent-action" type="button" data-change-avatar>Change profile picture</button><input type="file" name="avatar" accept="image/jpeg,image/png,image/gif,image/webp" hidden aria-label="Choose profile picture"><small class="vent-meta">JPG, PNG, GIF or WebP. Max 5 MB.</small><span class="vent-meta" data-avatar-filename></span></div></div><label class="vent-avatar-option"><input type="checkbox" name="removeAvatar"> <span>Use default profile picture</span></label><label>Username<input name="username" type="text" value="${esc(person.username)}" required minlength="3" maxlength="20" pattern="[A-Za-z0-9_]{3,20}" autocomplete="off" ${legacy?'readonly':''}><small class="vent-meta">${legacy?'Username changes are unavailable for username-only accounts.':'Use 3–20 letters, numbers or underscores.'}</small></label><label>Bio<textarea name="bio" maxlength="300">${esc(person.bio)}</textarea></label><div class="vent-profile-actions"><button class="vent-action" type="submit">Save profile</button><button class="vent-action" type="button" data-cancel-profile>Cancel</button></div></form></div>`;
    const form=content().querySelector('#ventProfileForm'),preview=content().querySelector('.vent-avatar-preview');
    const checkbox=form.elements.removeAvatar,fileInput=form.elements.avatar,cancel=form.querySelector('[data-cancel-profile]');
    const filename=form.querySelector('[data-avatar-filename]');
    form.querySelector('[data-change-avatar]').addEventListener('click',()=>fileInput.click());
    checkbox.addEventListener('change',()=>{
      if(checkbox.checked){fileInput.value='';filename.textContent='';}
      preview.querySelector('.vent-avatar').outerHTML=imageMarkup(checkbox.checked?null:person.avatar_path,true);
    });
    fileInput.addEventListener('change',()=>{
      if(fileInput.files.length)checkbox.checked=false;
      preview.querySelector('.vent-avatar').outerHTML=imageMarkup(person.avatar_path,true);
      const file=fileInput.files[0];
      filename.textContent=file?.name||'';
      if(!file||!imageTypes[file.type]||file.size>5242880)return;
      const reader=new FileReader();
      reader.onload=()=>{
        if(currentView!==view||checkbox.checked||fileInput.files[0]!==file)return;
        const avatar=preview.querySelector('.vent-avatar');avatar.querySelector('img')?.remove();
        const img=document.createElement('img');img.alt='';img.src=reader.result;avatar.append(img);
      };
      reader.readAsDataURL(file);
    });
    cancel.addEventListener('click',()=>renderProfile(person.id));
    form.addEventListener('submit',async e=>{
      e.preventDefault();const button=form.querySelector('[type=submit]');if(button.disabled)return;
      if(!session||session.user.id!==person.id)return focusLogin();
      const username=form.elements.username.value.trim(),bio=form.elements.bio.value.trim(),file=fileInput.files[0],useDefault=checkbox.checked,oldAvatar=person.avatar_path;
      if(!/^[A-Za-z0-9_]{3,20}$/.test(username))return ventMessage('Use 3–20 letters, numbers or underscores.','Invalid username');
      if(legacy&&username!==person.username)return ventMessage('Username changes are unavailable for username-only accounts.');
      const fields=[...form.elements];fields.forEach(field=>field.disabled=true);let path=null,saved=false;
      try{
        const patch={bio};if(username!==person.username)patch.username=username;if(useDefault)patch.avatar_path=null;else if(file){path=await uploadImage(file);patch.avatar_path=path;}
        if(session?.user.id!==person.id)throw new Error('Please log in again.');
        const r=await db.from('profiles').update(patch).eq('id',person.id).select('id,username').single();if(r.error)throw r.error;
        saved=true;if(profile?.id===person.id){Object.assign(profile,patch);document.getElementById('ventUserStatus').textContent=`Signed in: ${profile.username}${banned?' · Posting suspended':''}`;syncNavAccount();}if('avatar_path'in patch&&oldAvatar!==patch.avatar_path)await removeImage(oldAvatar);
        activity('Profile updated','Your changes have been saved.',()=>renderProfile());if(currentView===view)await renderProfile(person.id);
      }catch(error){if(!saved)await removeImage(path);await ventMessage(error.code==='23505'?'That username is already taken.':error.message,'Could not save profile');}finally{fields.forEach(field=>field.disabled=false);}
    });status('Ready');
  }

  async function renderFriends(){if(!session)return focusLogin();currentView={type:'friends'};status('Loading friends…');const result=await db.from('friendships').select('*,requester:profiles!friendships_requester_id_fkey(id,username,avatar_path),addressee:profiles!friendships_addressee_id_fkey(id,username,avatar_path)').or(`requester_id.eq.${session.user.id},addressee_id.eq.${session.user.id}`).order('created_at',{ascending:false});if(result.error)return showError(result.error);const rows=result.data.map(friend=>{const person=friend.requester_id===session.user.id?friend.addressee:friend.requester;const incoming=friend.status==='pending'&&friend.addressee_id===session.user.id;return `<article class="vent-friend-row"><button data-profile="${person.id}">${imageMarkup(person.avatar_path,true)}${esc(person.username)}</button><span>${friend.status==='accepted'?'Friend':incoming?'Sent you a request':'Request sent'}</span><span>${incoming?`<button class="vent-action" data-accept="${friend.id}">Accept</button>`:''}${friend.status==='accepted'?`<button class="vent-action" data-chat="${person.id}">Message</button>`:''}</span></article>`}).join('');content().innerHTML=`<div class="vent-board-head"><h2>Friendz</h2></div><div class="vent-social-list">${rows||'<div class="vent-empty">No friends or requests yet.</div>'}</div>`;content().querySelectorAll('[data-profile]').forEach(b=>b.addEventListener('click',()=>renderProfile(b.dataset.profile)));content().querySelectorAll('[data-chat]').forEach(b=>b.addEventListener('click',()=>renderConversation(b.dataset.chat)));content().querySelectorAll('[data-accept]').forEach(b=>b.addEventListener('click',async()=>{const r=await db.from('friendships').update({status:'accepted',updated_at:new Date().toISOString()}).eq('id',Number(b.dataset.accept));if(r.error)await ventMessage(r.error.message,'Could not accept request');else { activity('Friend added', 'You accepted the friend request.', renderFriends); renderFriends(); }}));status('Ready');}

  async function renderMessages(){if(!session)return focusLogin();currentView={type:'messages'};const result=await db.from('friendships').select('requester_id,addressee_id,requester:profiles!friendships_requester_id_fkey(id,username,avatar_path),addressee:profiles!friendships_addressee_id_fkey(id,username,avatar_path)').eq('status','accepted').or(`requester_id.eq.${session.user.id},addressee_id.eq.${session.user.id}`);if(result.error)return showError(result.error);const people=result.data.map(row=>row.requester_id===session.user.id?row.addressee:row.requester);content().innerHTML=`<div class="vent-board-head"><h2>Messages</h2></div><div class="vent-social-list">${people.map(person=>`<article class="vent-friend-row"><button data-chat="${person.id}">${imageMarkup(person.avatar_path,true)}${esc(person.username)}</button><span>Friend</span><button class="vent-action" data-chat="${person.id}">Open messages</button></article>`).join('')||'<div class="vent-empty">Add a friend to start messaging.</div>'}</div>`;content().querySelectorAll('[data-chat]').forEach(b=>b.addEventListener('click',()=>renderConversation(b.dataset.chat)));status('Ready');}

  async function renderConversation(userId){if(!session)return focusLogin();currentView={type:'conversation',userId};const [personResult,messagesResult]=await Promise.all([db.from('profiles').select('username,avatar_path').eq('id',userId).single(),db.from('messages').select('*').or(`and(sender_id.eq.${session.user.id},recipient_id.eq.${userId}),and(sender_id.eq.${userId},recipient_id.eq.${session.user.id})`).order('created_at')]);if(personResult.error)return showError(personResult.error);if(messagesResult.error)return showError(messagesResult.error);content().innerHTML=`<div class="vent-board-head"><button class="vent-action" data-inbox>‹ Messages</button><h2>${imageMarkup(personResult.data.avatar_path,true)} ${esc(personResult.data.username)}</h2></div><div class="vent-conversation">${messagesResult.data.map(message=>`<div class="vent-bubble ${message.sender_id===session.user.id?'mine':''}"><div>${imageMarkup(message.sender_id===session.user.id?profile?.avatar_path:personResult.data.avatar_path,true)} ${esc(message.body)}</div><span>${when(message.created_at)}</span></div>`).join('')||'<div class="vent-empty">No messages yet.</div>'}</div><form class="vent-message-form" id="ventMessageForm"><textarea name="body" maxlength="2000" required placeholder="Write a message…"></textarea><button class="vent-action" type="submit">Send</button></form>`;content().querySelector('[data-inbox]').addEventListener('click',renderMessages);content().querySelector('#ventMessageForm').addEventListener('submit',async e=>{e.preventDefault();const body=new FormData(e.currentTarget).get('body').trim();if(!body)return;const result=await db.from('messages').insert({sender_id:session.user.id,recipient_id:userId,body});if(result.error)await ventMessage(result.error.message,'Could not send message');else { activity('Message sent', `Your message to ${personResult.data.username} was sent.`, () => renderConversation(userId)); renderConversation(userId); }});content().querySelector('.vent-conversation').scrollTop=content().querySelector('.vent-conversation').scrollHeight;status('Ready');}

  async function renderModeration() {
    if(!staff())return; currentView={type:'moderation'};
    const result=await db.from('reports').select('*,profiles!reports_reporter_id_fkey(username)').order('created_at',{ascending:false});
    if(result.error)return showError(result.error);
    content().innerHTML=`<div class="vent-board-head"><h2>Moderation Queue</h2><span>${result.data.filter(r=>r.status==='open').length} open</span></div><div class="vent-moderation">${result.data.length?result.data.map(report=>`<article class="vent-report"><b>Report #${report.id}</b> · ${esc(report.status)}<p>${esc(report.reason)}</p><span class="vent-meta">by ${esc(report.profiles?.username)} · ${when(report.created_at)}</span><br><button class="vent-action" data-review="${report.id}">Mark reviewed</button>${report.post_id?`<button class="vent-action" data-post="${report.post_id}">Open post</button>`:''}</article>`).join(''):'<div class="vent-empty">No reports.</div>'}</div>`;
    content().insertAdjacentHTML('afterbegin',`<div class="vent-board-head"><h2>${owner()?'Owner panel':'Admin panel'}</h2><div class="vent-thread-tools"><button class="vent-action" data-manage-users>Manage users</button>${owner()?'<button class="vent-action" data-owner-boards>Manage boards</button><button class="vent-action" data-owner-log>Activity log</button>':''}</div></div>`);
    content().querySelector('[data-manage-users]').onclick=renderAdminUsers;
    const boardsButton=content().querySelector('[data-owner-boards]'),logButton=content().querySelector('[data-owner-log]');
    if(boardsButton)boardsButton.onclick=renderOwnerBoards;if(logButton)logButton.onclick=renderOwnerLog;
    content().querySelectorAll('[data-review]').forEach(b=>b.addEventListener('click',async()=>{const r=await db.from('reports').update({status:'reviewed'}).eq('id',Number(b.dataset.review));if(r.error)return ventMessage(r.error.message);renderModeration();}));
    content().querySelectorAll('[data-post]').forEach(b=>b.addEventListener('click',()=>renderThread(Number(b.dataset.post))));
    for(const report of result.data.filter(r=>r.reply_id)){
      const card=content().querySelector('[data-review="'+report.id+'"]')?.closest('.vent-report');
      if(!card)continue;
      const button=document.createElement('button');button.className='vent-action';button.textContent='Open reported reply';card.append(button);
      button.onclick=async()=>{const r=await db.from('replies').select('post_id').eq('id',report.reply_id).maybeSingle();if(r.error||!r.data)return ventMessage('Reply no longer available.');await renderThread(r.data.post_id);document.getElementById('vent-ref-R'+report.reply_id)?.scrollIntoView({block:'center'});};
    }
  }

  async function renderAdminUsers(query=''){
    if(typeof query!=='string')query='';
    if(!staff())return;currentView={type:'adminUsers',query};
    let request=db.from('profiles').select('id,username,role,avatar_path').order('username').limit(100);
    if(query)request=request.ilike('username','%'+query.replace(/[^A-Za-z0-9_]/g,'')+'%');
    const [people,bans]=await Promise.all([request,db.from('vent_bans').select('*')]);
    if(people.error||bans.error)return showError(people.error||bans.error);
    const known=new Map(bans.data.map(b=>[b.user_id,b]));
    content().innerHTML=`<div class="vent-board-head"><button class="vent-action" data-admin-back>‹ Reports</button><h2>Manage users</h2></div><form id="ventUserSearch"><input name="username" placeholder="Search username" value="${esc(query)}"><button type="submit">Search</button></form><div class="vent-social-list">${people.data.map(p=>{const ban=known.get(p.id),allowed=p.id!==session.user.id&&p.role!=='owner'&&(owner()|| (p.role!=='admin'&&(p.role!=='moderator'||profile.role==='admin')));return `<article class="vent-report"><button data-profile="${p.id}">${imageMarkup(p.avatar_path,true)}${esc(p.username)}</button> · ${esc(p.role)} ${ban?'<span class="vent-op-tag">Banned</span>':''}${ban?`<p>${esc(ban.reason)}</p>`:''}${owner()&&p.role!=='owner'&&p.id!==session.user.id?`<form class="vent-role-form" data-set-role="${p.id}"><label>Role<select name="role">${['member','moderator','admin'].map(role=>`<option value="${role}" ${role===p.role?'selected':''}>${role}</option>`).join('')}</select></label><button class="vent-action" type="submit">Save role</button></form>`:''}${allowed?`<button class="vent-action" data-ban-user="${p.id}">${ban?'Unban':'Ban user'}</button>`:''}</article>`;}).join('')||'<p>No users found.</p>'}</div>`;
    content().querySelector('[data-admin-back]').onclick=renderModeration;
    content().querySelector('#ventUserSearch').onsubmit=e=>{e.preventDefault();renderAdminUsers(e.currentTarget.elements.username.value);};
    content().querySelectorAll('[data-profile]').forEach(b=>b.onclick=()=>renderProfile(b.dataset.profile));
    content().querySelectorAll('[data-set-role]').forEach(form=>form.onsubmit=async e=>{
      e.preventDefault();const id=form.dataset.setRole,role=form.elements.role.value,person=people.data.find(p=>p.id===id);
      if(!owner()||!person||role===person.role)return;
      if(!await ventDialog({title:'Change role',message:`Change ${person.username} from ${person.role} to ${role}?`,confirmText:'Change role'}))return;
      const r=await db.rpc('vent_set_role',{target_user:id,new_role:role});if(r.error)return ventMessage(r.error.message);renderAdminUsers(query);
    });
    content().querySelectorAll('[data-ban-user]').forEach(b=>b.onclick=async()=>{
      const id=b.dataset.banUser,isBanned=known.has(id);
      const reason=isBanned?'':await ventPrompt('Reason for ban','','Ban user');
      if(!isBanned&&!reason?.trim())return;
      if(!await ventDialog({title:isBanned?'Unban user':'Ban user',message:isBanned?'Restore their posting access?':'Suspend their posting, messaging and upload access?',confirmText:isBanned?'Unban':'Ban',danger:!isBanned}))return;
      const r=await db.rpc('vent_set_ban',{target_user:id,ban_user:!isBanned,ban_reason:reason.slice(0,500)});
      if(r.error)return ventMessage(r.error.message);renderAdminUsers(query);
    });
  }

  async function renderOwnerBoards(focusBoard=null, {preserve=false, skipId=null}={}){
    if(!owner())return;const view={type:'ownerBoards'};currentView=view;
    if(!preserve){try{await loadCategories();}catch(error){if(currentView===view)return showError(error);return;}}
    if(currentView!==view||!owner())return;
    const scrollBox=content().closest('.window-body');
    const scrollTop=scrollBox?.scrollTop??0;
    const drafts=new Map();
    const active=document.activeElement;
    const activeForm=active?.closest('[data-board-id]');
    const activeId=activeForm?.dataset.boardId;
    const activeName=active?.name;
    const activeSelection=active?.selectionStart;
    const activeSelectionEnd=active?.selectionEnd;
    if(preserve)for(const form of content().querySelectorAll('[data-board-id]')){
      if(form.dataset.boardId===skipId)continue;
      const fields=[...form.querySelectorAll('input,textarea')].filter(field=>field.value!==field.defaultValue);
      if(fields.length)drafts.set(form.dataset.boardId,fields.map(field=>[field.name,field.value]));
    }
    const fields=board=>`<label>Board name<input name="name" required maxlength="60" value="${esc(board?.name||'')}"></label><label>Description<textarea name="description" maxlength="300">${esc(board?.description||'')}</textarea></label><label>Order<input type="number" name="sort" required step="1" min="-100000" max="100000" value="${board?.sort_order??categories.length*10}"></label>`;
    content().innerHTML=`<div class="vent-board-head"><button class="vent-action" type="button" data-board-index>‹ Forum Index</button><h2>Edit boards</h2><button class="vent-action" type="button" data-owner-back>Owner panel</button></div><p class="vent-meta">Lower order numbers appear first. Only empty boards can be removed. Save each board when you're ready.</p><p class="vent-meta" data-board-feedback role="status" aria-live="polite" hidden></p><div class="vent-social-list"><form class="vent-report vent-owner-form" data-board-id=""><h3>Add a board</h3>${fields(null)}<button class="vent-action" type="submit">Create board</button></form>${categories.map(b=>`<form class="vent-report vent-owner-form" data-board-id="${b.id}"><h3>${esc(b.name)}</h3>${fields(b)}<div class="vent-thread-tools"><button class="vent-action" type="submit">Save board</button><button class="vent-action" type="button" data-remove-board="${b.id}">Delete empty board</button><span class="vent-meta" data-board-saved role="status"></span></div></form>`).join('')}</div><div class="vent-board-head"><button class="vent-action" type="button" data-board-done>Done · Forum Index</button></div>`;
    const forms=[...content().querySelectorAll('[data-board-id]')];
    for(const form of forms)for(const [name,value] of drafts.get(form.dataset.boardId)||[])form.elements.namedItem(name).value=value;
    content().querySelector('[data-owner-back]').onclick=renderModeration;
    content().querySelector('[data-board-index]').onclick=renderHome;
    content().querySelector('[data-board-done]').onclick=renderHome;
    if(focusBoard==='new')content().querySelector('[data-board-id=""] input[name="name"]')?.focus();
    if(preserve){
      const field=activeName&&forms.find(form=>form.dataset.boardId===activeId)?.elements.namedItem(activeName);
      if(field){field.focus({preventScroll:true});if(activeSelection!==null&&activeSelection!==undefined)field.setSelectionRange(activeSelection,activeSelectionEnd);}
      if(scrollBox)scrollBox.scrollTop=scrollTop;
    }
    let busy=false;
    const lock=(locked,form)=>{busy=locked;for(const row of forms)for(const button of row.querySelectorAll('button'))button.disabled=locked;for(const field of form.querySelectorAll('input,textarea'))field.readOnly=locked;};
    const feedback=(message,id)=>{
      const box=content().querySelector('[data-board-feedback]');if(box){box.textContent=message;box.hidden=false;}
      const row=[...content().querySelectorAll('[data-board-id]')].find(form=>form.dataset.boardId===String(id));
      const saved=row?.querySelector('[data-board-saved]');if(saved)saved.textContent='Saved';
      status(message);
    };
    const sortBoards=()=>categories.sort((a,b)=>a.sort_order-b.sort_order||Number(a.id)-Number(b.id));
    forms.forEach(form=>form.addEventListener('input',()=>{const saved=form.querySelector('[data-board-saved]');if(saved)saved.textContent='';}));
    forms.forEach(form=>form.onsubmit=async e=>{
      e.preventDefault();if(!owner()||busy||currentView!==view)return;
      const id=form.dataset.boardId;const name=form.elements.namedItem('name').value.trim();const description=form.elements.namedItem('description').value;const order=Number(form.elements.namedItem('sort').value);
      lock(true,form);
      try{
        const r=await db.rpc('vent_save_board',{board_id:id?Number(id):null,board_name:name,board_description:description,board_order:order});if(r.error)throw r.error;
        const savedId=r.data, existing=categories.find(board=>String(board.id)===String(savedId));
        if(existing)Object.assign(existing,{name,description,sort_order:order});else categories.push({id:savedId,name,description,sort_order:order});
        sortBoards();syncCategoryOptions();activity(id?'Board updated':'Board created','Your Forum Index has been updated.');
        if(currentView===view&&owner()){await renderOwnerBoards(null,{preserve:true,skipId:id});if(currentView.type==='ownerBoards'&&owner())feedback(`${name} ${id?'saved':'created'}.`,savedId);}
      }catch(error){await ventMessage(error.message,'Could not save board');}finally{lock(false,form);}
    });
    content().querySelectorAll('[data-remove-board]').forEach(button=>button.onclick=async()=>{
      if(!owner()||busy||currentView!==view)return;const form=button.closest('form');const id=button.dataset.removeBoard;lock(true,form);
      try{if(!await ventConfirm('Delete this empty board?')||currentView!==view||!owner())return;const r=await db.rpc('vent_remove_board',{board_id:Number(id)});if(r.error)throw r.error;categories=categories.filter(board=>String(board.id)!==id);syncCategoryOptions();if(currentView===view&&owner()){await renderOwnerBoards(null,{preserve:true,skipId:id});if(currentView.type==='ownerBoards'&&owner())feedback('Board deleted.');}}catch(error){await ventMessage(error.message,'Could not delete board');}finally{lock(false,form);}
    });
  }

  async function renderOwnerLog(){
    if(!owner())return;currentView={type:'ownerLog'};
    const r=await db.from('vent_owner_log').select('action,detail,actor_id,created_at').order('id',{ascending:false}).limit(100);
    if(r.error)return showError(r.error);
    content().innerHTML=`<div class="vent-board-head"><button class="vent-action" data-owner-back>‹ Owner panel</button><h2>Activity log</h2></div><p class="vent-meta">Latest role, ban and board changes.</p>${r.data.map(row=>`<article class="vent-report"><b>${esc(row.action)}</b><p>${esc(row.detail)}</p><span class="vent-meta">${when(row.created_at)} · <button data-profile="${row.actor_id}">View actor</button></span></article>`).join('')||'<div class="vent-empty">No activity yet.</div>'}`;
    content().querySelector('[data-owner-back]').onclick=renderModeration;content().querySelectorAll('[data-profile]').forEach(b=>b.onclick=()=>renderProfile(b.dataset.profile));
  }

  async function renderBookmarks(){
    if(!session)return focusLogin();currentView={type:'bookmarks'};
    const r=await db.from('vent_bookmarks').select('post_id,posts(id,title,author_id,is_pinned,updated_at)').eq('user_id',session.user.id).order('created_at',{ascending:false});
    if(r.error)return showError(r.error);
    content().innerHTML=`<div class="vent-board-head"><h2>Bookmarks</h2></div><div class="vent-social-list">${r.data.filter(x=>x.posts&&!blocked.has(x.posts.author_id)).map(x=>`<article class="vent-report"><button data-post="${x.post_id}">${esc(x.posts.title)}</button> <span class="vent-meta">${when(x.posts.updated_at)}</span> <button class="vent-action" data-remove-bookmark="${x.post_id}">Remove</button></article>`).join('')||'<div class="vent-empty">No saved threads yet.</div>'}</div>`;
    content().querySelectorAll('[data-post]').forEach(b=>b.onclick=()=>renderThread(Number(b.dataset.post)));
    content().querySelectorAll('[data-remove-bookmark]').forEach(b=>b.onclick=async()=>{const r=await db.from('vent_bookmarks').delete().eq('user_id',session.user.id).eq('post_id',Number(b.dataset.removeBookmark));if(r.error)return ventMessage(r.error.message);renderBookmarks();});
  }
  async function renderBlockedUsers(){
    if(!session)return focusLogin();currentView={type:'blocked'};
    const r=await db.from('vent_blocks').select('blocked_id,person:profiles!vent_blocks_blocked_id_fkey(username,avatar_path)').eq('user_id',session.user.id);
    if(r.error)return showError(r.error);
    content().innerHTML=`<div class="vent-board-head"><h2>Blocked users</h2></div><div class="vent-social-list">${r.data.map(x=>`<article class="vent-report">${imageMarkup(x.person?.avatar_path,true)} ${esc(x.person?.username)} <button class="vent-action" data-unblock="${x.blocked_id}">Unblock</button></article>`).join('')||'<div class="vent-empty">No blocked users.</div>'}</div>`;
    content().querySelectorAll('[data-unblock]').forEach(b=>b.onclick=async()=>{const r=await db.from('vent_blocks').delete().eq('user_id',session.user.id).eq('blocked_id',b.dataset.unblock);if(r.error)return ventMessage(r.error.message);await loadCommunityState();renderBlockedUsers();});
  }

  async function refreshCurrent() { if(currentView.type==='hangout'){if(!session||banned)return renderHome();hoSyncMedia();hoRenderPeople();return;}if(currentView.type==='ownerBoards')return owner()?undefined:renderHome();if(currentView.type==='ownerLog')return owner()?renderOwnerLog():renderHome(); if(currentView.type==='profileEdit'){if(session?.user.id===currentView.userId)return;return renderHome();} if(currentView.type==='blocked')return renderBlockedUsers();if(currentView.type==='bookmarks')return renderBookmarks();if(currentView.type==='adminUsers')return renderAdminUsers(currentView.query);if(currentView.type==='thread')return renderThread(currentView.postId);if(currentView.type==='category')return renderCategory(currentView.categoryId,currentView.query);if(currentView.type==='profile')return renderProfile(currentView.userId);if(currentView.type==='friends')return renderFriends();if(currentView.type==='messages')return renderMessages();if(currentView.type==='conversation')return renderConversation(currentView.userId);if(currentView.type==='moderation')return renderModeration();return renderHome(); }

  async function start() {
    if(started)return; started=true; content().hidden=false;
    // Keep site-wide alerts above all draggable windows, including when the forum is closed.
    const alertStack = document.getElementById('ventNotificationStack');
    if (alertStack) alertStack.style.zIndex = '2147483647';
    document.getElementById('ventEnableNotifications')?.remove();
    let notificationPermissionRequested = false;
    document.addEventListener('click', event => {
      if (!event.target.closest?.('[data-open-window="ivent"]')) return;
      if (notificationPermissionRequested || !window.isSecureContext || !('Notification' in window) || Notification.permission !== 'default') return;
      notificationPermissionRequested = true;
      try { Promise.resolve(Notification.requestPermission()).catch(() => {}); } catch (_) { /* In-site alerts remain available. */ }
    }, { capture: true });
    if(!window.VENT_CONFIG?.url || !window.VENT_CONFIG?.publishableKey || !window.supabase) {
      status('Not connected');
      authStatus('punkch4t will be available once the existing forum connection is linked.');
      document.querySelectorAll('.vent-menu button, #ventSearchForm button, #ventSearchForm input, #ventLoginForm button, #ventSignupForm button').forEach(button => button.disabled = true);
      content().innerHTML = '<div class="vent-empty">The community is not connected in this preview.</div>';
      return;
    }
    const recoveryLink = new URLSearchParams(location.hash.slice(1)).get('type') === 'recovery';
    db=window.supabase.createClient(window.VENT_CONFIG.url,window.VENT_CONFIG.publishableKey);
    db.auth.onAuthStateChange((event, nextSession)=>{
      if (event === 'PASSWORD_RECOVERY' && nextSession) recovering = true;
      if (event === 'SIGNED_OUT') { recovering = false; setAuthMode('login'); }
      setTimeout(async()=>{try{await loadIdentity();if(recovering && session) showRecovery();await primeNotifications();await refreshCurrent();}catch(error){showError(error);}},0);
    });
    if (recoveryLink) {
      const result = await db.auth.getSession();
      if (result.data.session && recovering) showRecovery();
    }
    try{await loadIdentity();await loadCategories();document.getElementById('ventForum').hidden=false;await renderHome();await primeNotifications();}catch(error){showError(error);}
    db.channel('vent-live')
      .on('postgres_changes',{event:'INSERT',schema:'public',table:'posts'},payload=>handleLiveEvent('posts',payload))
      .on('postgres_changes',{event:'INSERT',schema:'public',table:'replies'},payload=>handleLiveEvent('replies',payload))
      .on('postgres_changes',{event:'*',schema:'public',table:'friendships'},payload=>handleLiveEvent('friendships',payload))
      .on('postgres_changes',{event:'INSERT',schema:'public',table:'messages'},payload=>handleLiveEvent('messages',payload))
      .on('postgres_changes',{event:'INSERT',schema:'public',table:'likes'},payload=>handleLiveEvent('likes',payload))
      .on('postgres_changes',{event:'INSERT',schema:'public',table:'reports'},payload=>handleLiveEvent('reports',payload))
      .subscribe();
    clearInterval(notificationPoll);
    notificationPoll = setInterval(pollNotifications, 3000);
  }

  // Extend the existing forms without replacing the site's HTML or styling.
  const loginForm = document.getElementById('ventLoginForm');
  const signupForm = document.getElementById('ventSignupForm');
  const loginName = loginForm.elements.username;
  loginName.closest('label').firstChild.textContent = 'Email address';
  loginName.removeAttribute('pattern'); loginName.removeAttribute('minlength'); loginName.maxLength = 254;
  const emailLabel = document.createElement('label');
  emailLabel.innerHTML = 'Email address<input type="email" name="email" autocomplete="email" maxlength="254" required>';
  signupForm.elements.username.closest('label').after(emailLabel);
  signupForm.querySelector('p').textContent = 'Use 3–20 letters, numbers or underscores for your username. Your username is public. Your email is private.';
  const forgotButton = document.createElement('button');
  forgotButton.type = 'button'; forgotButton.textContent = 'Forgot password?';
  forgotButton.className = 'vent-action vent-forgot-button';
  const authStyle = document.createElement('style');
  authStyle.textContent = '#ventLoginForm .vent-forgot-button { background: transparent; border-color: #8e4a77; color: #ff9ed5; white-space: nowrap; } #ventLoginForm .vent-forgot-button:hover, #ventLoginForm .vent-forgot-button:focus-visible { background: #47223c; }';
  document.head.append(authStyle);
  const threadStyle = document.createElement('style');
  threadStyle.textContent = `
    /* Feather each photo into the next, as on the main site. The decorative
       layer stays behind the scrollable UI and never captures clicks. */
    #ivent { isolation:isolate; }
    #ivent .window-body { background:transparent; }
    #ivent .vent-photo-collage { position:absolute; inset:var(--vent-header-height,36px) 0 0; z-index:-1; overflow:hidden; pointer-events:none; background:#211323; }
    #ivent .vent-photo-collage img {
      position:absolute; left:var(--x); top:var(--y); width:var(--w); height:var(--h);
      max-width:none; object-fit:cover; object-position:var(--position,center); opacity:var(--opacity,.88);
      transform:translate(-50%,-50%) rotate(var(--angle,0deg));
      filter:blur(.65px) saturate(.88);
      -webkit-mask-image:radial-gradient(ellipse at center,#000 15%,#000e 36%,#0009 55%,#0003 73%,transparent 88%);
      mask-image:radial-gradient(ellipse at center,#000 15%,#000e 36%,#0009 55%,#0003 73%,transparent 88%);
      -webkit-mask-repeat:no-repeat; mask-repeat:no-repeat;
    }
    #ivent .vent-photo-collage::after { content:''; position:absolute; inset:0; background:linear-gradient(115deg,#190d1ba6,#29132980 48%,#1a0d1ba8); }
    #ivent .vent-content { background:#20152291; }
    #ivent .vent-status { background:#201522b8; }
    @media(max-width:650px){
      #ivent .vent-photo-collage img { width:calc(var(--w) * 1.35); height:calc(var(--h) * 1.12); }
    }
    #ivent .vent-menu { gap:4px; padding:7px 0; align-items:center; background:transparent; border-bottom:1px solid #75425e; }
    #ivent .vent-menu button { color:#d9bfD2; background:transparent; border:1px solid transparent; border-radius:0; padding:9px 12px; font-size:13px; font-weight:600; }
    #ivent .vent-menu button:hover,#ivent .vent-menu button:focus-visible { color:#ffaad8; background:#45243b; outline:0; }
    #ivent .vent-menu button:focus-visible { outline:1px solid #ff4baa; outline-offset:-2px; }
    #ivent .vent-menu>button.vent-nav-current { color:#ff9ed5; border-bottom:2px solid #ff4baa; padding-bottom:8px; }
    #ivent .vent-menu #ventNewBtn { color:#ffb2dc; background:#402137; border:1px solid #935078; margin-left:auto; }
    #ivent .vent-menu #ventNewBtn:hover,#ivent .vent-menu #ventNewBtn:focus-visible { background:#693053; color:#fff0fa; }
    #ivent .vent-account { position:relative; min-width:0; max-width:100%; }
    #ivent .vent-menu .vent-account-toggle { display:flex; align-items:center; gap:7px; min-width:0; max-width:100%; padding:5px 8px; color:#f5eaf2; }
    #ivent .vent-account-toggle .vent-avatar { width:27px;height:27px;display:inline-flex;position:relative;overflow:hidden;border-radius:50%;border:1px solid #a54879;background:#492338;color:#ff4baa;flex:none; }
    #ivent .vent-account-toggle .vent-avatar svg { width:100%;height:100%; }
    #ivent .vent-account-toggle .vent-avatar img { position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:50%; }
    #ivent .vent-account-name { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:135px; }
    #ivent .vent-account-arrow { color:#ca8eb3; }
    #ivent .vent-account-dot { width:7px;height:7px;border-radius:50%;background:#ff4baa;flex:none; }
    #ivent .vent-account-toggle[aria-expanded=true],#ivent .vent-account-toggle.vent-nav-current { background:#45243b;color:#ff9ed5; }
    #ivent #ventAccountLinks { position:absolute;right:0;top:calc(100% + 5px);z-index:100;min-width:170px;display:grid;gap:0;padding:4px;background:#211622;border:1px solid #935078;box-shadow:0 12px 22px #0d0714aa; }
    #ivent #ventAccountLinks button { text-align:left;width:100%;padding:10px 9px; }
    #ivent #ventAccountLinks #ventLogoutBtn { border-top:1px solid #75425e;color:#bc97b5; }
    @media(max-width:650px){#ivent .vent-menu{gap:2px}#ivent .vent-menu button{padding:7px 6px;font-size:12px}#ivent .vent-menu>button.vent-nav-current{padding-bottom:6px}#ivent .vent-account-name{max-width:86px}#ivent .vent-menu #ventNewBtn{margin-left:0}#ivent .vent-account{margin-left:auto}}
    [data-hangout] .ho-controls { display:flex; flex-wrap:wrap; gap:7px; margin:14px 0; }
    [data-hangout] .ho-layout { display:grid; grid-template-columns:minmax(0,1.45fr) minmax(0,1fr); gap:16px; margin-top:14px; }
    [data-hangout] h3 { font-size:15px; margin:0 0 10px; }
    [data-hangout] .ho-person { display:flex; flex-wrap:wrap; align-items:center; gap:8px; border:1px solid #68405a; padding:10px; margin-bottom:6px; background:#281a29; }
    #ventForum [data-hangout] .ho-person .vent-avatar { outline:3px solid transparent; outline-offset:2px; transition:outline-color .1s ease,box-shadow .1s ease; }
    #ventForum [data-hangout] .ho-person.ho-speaking .vent-avatar { outline-color:#ff4baa; box-shadow:0 0 9px 3px #ff4baa77; }
    [data-hangout] .ho-person-info { flex:1; min-width:80px; overflow-wrap:anywhere; }
    [data-hangout] .ho-volume { max-width:88px; font-size:10px; }
    [data-hangout] .ho-volume input { width:85px; accent-color:#ff4baa; padding:0; }
    [data-hangout] .ho-stream { border:1px solid #75425e; background:#170e19; padding:8px; margin-top:10px; }
    [data-hangout] .ho-stream-title { font-size:12px; margin-bottom:6px; }
    [data-hangout] .ho-stream video { width:100%; max-height:340px; object-fit:contain; background:#100910; margin:6px 0; outline:3px solid transparent; outline-offset:-3px; transition:outline-color .1s ease,box-shadow .1s ease; }
    [data-hangout] .ho-stream.ho-speaking { border-color:#ff4baa; }
    [data-hangout] .ho-stream.ho-speaking video { outline-color:#ff4baa; box-shadow:0 0 10px #ff4baa88; }
    [data-hangout] .ho-stream video:fullscreen { max-height:none; width:100%; height:100%; }
    [data-hangout] .ho-stream.ho-speaking video:fullscreen { border:4px solid #ff4baa; box-sizing:border-box; }
    [data-hangout] .ho-chat { border:1px solid #75425e; padding:12px; min-width:0; }
    [data-hangout] .ho-chat-log { height:230px; overflow:auto; overflow-wrap:anywhere; }
    [data-hangout] .ho-chat-line { display:grid; gap:3px; margin:8px 0; font-size:13px; }
    [data-hangout] .ho-chat-line b { color:#ff9ed5; font-size:12px; }
    [data-hangout] [data-ho-chat-form] { display:flex; gap:5px; }
    [data-hangout] [data-ho-chat-form] input { flex:1; min-width:0; }
    [data-hangout] [data-ho-ptt-key] { touch-action:none; }
    #hoDock { position:fixed; bottom:12px; right:12px; z-index:2147483645; display:flex; flex-wrap:wrap; align-items:center; gap:6px; max-width:calc(100vw - 24px); border:1px solid #ff4baa; background:#211622; padding:8px; color:#f5eaf2; }
    #hoDock button { border:1px solid #8e4a77; background:#47223c; color:#f5eaf2; padding:7px 9px; border-radius:0; font-size:12px; }
    #hoDock [data-ho-dock] { color:#ff9ed5; }
    @media(max-width:650px){[data-hangout] .ho-layout{grid-template-columns:minmax(0,1fr)}}
    #ventSearchInput::-webkit-search-cancel-button { -webkit-appearance:none; appearance:none; width:12px; height:12px; cursor:pointer; background:center/contain no-repeat url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'%3E%3Cpath d='M2 2l8 8M10 2L2 10' stroke='%23ff4baa' stroke-width='2.5' fill='none'/%3E%3C/svg%3E"); }
    #ventComposer, #ventComposer input, #ventComposer textarea, #ventComposer select, #ventComposer button, #ventComposer input::file-selector-button { border-radius:0; }
    #ventForum .vent-chan-thread { display:block; }
    #ventForum .vent-chan-post { display:block; padding:10px 13px; border:1px solid #68405a; border-radius:2px; margin:7px 0; max-width:100%; background:#301f31; overflow-wrap:anywhere; }
    #ventForum .vent-chan-op { background:#211622; border-color:#a54879; border-left:3px solid #ec55a7; }
    #ventForum .vent-replies-tree { display:grid; justify-items:start; gap:3px; padding-left:16px; }
    #ventForum .vent-chan-reply { width:fit-content; min-width:min(340px,100%); box-sizing:border-box; }
    #ventForum .vent-chan-header,.vent-thread-tools,.vent-preview-footer { display:flex; align-items:center; flex-wrap:wrap; gap:7px 12px; }
    #ventForum .vent-chan-header .vent-user-link { color:#f7b0d9; font-weight:bold; }
    #ventForum .vent-op-tag,#ventForum .vent-role-tag { font-size:10px; font-weight:bold; border:1px solid #8e4a77; padding:1px 4px; color:#f8a8d6; }
    #ventForum .vent-post-number { margin-left:auto; font-variant-numeric:tabular-nums; }
    #ventForum .vent-parent-ref,#ventForum .vent-backrefs { color:#bc97b5; font-size:12px; margin-top:8px; }
    #ventForum .vent-quote-ref { font-size:12px; color:#ffa4d6; text-decoration:underline; }
    #ventForum .vent-post-text { white-space:pre-wrap; overflow-wrap:anywhere; }
    #ventForum .vent-greentext { color:#b1cb83; }
    #ventForum .vent-chan-post .vent-message-body { padding:9px 0 0; white-space:normal; line-height:1.5; }
    #ventForum .vent-chan-post footer { margin-top:10px; gap:6px; }
    #ventForum .vent-chan-post footer .vent-action { font-size:11px; padding:4px 8px; }
    #ventForum .vent-ref-highlight { outline:2px solid #ff85c9; background:#513049; }
    #ventForum .vent-chan-preview { display:block; padding:12px; border:1px solid #68405a; background:#271a29; margin:8px 0; }
    #ventForum .vent-chan-preview>.vent-preview-info { display:block; text-align:left; min-width:0; overflow-wrap:anywhere; }
    #ventForum .vent-preview-title { font-size:16px; font-weight:700; }
    #ventForum .vent-preview-body { margin:9px 0; white-space:pre-wrap; overflow-wrap:anywhere; line-height:1.45; }
    #ventForum .vent-preview-footer { font-size:12px; }
    #ventForum .vent-reply-form textarea { min-height:110px; resize:vertical; }
    #ventForum .vent-avatar { position:relative;display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;flex:0 0 auto;box-sizing:border-box;overflow:hidden;border-radius:50%;border:1px solid #a54879;background:#492338;color:#ff4baa;vertical-align:middle; }
    #ventForum .vent-avatar svg { display:block;width:100%;height:100%; }
    #ventForum .vent-avatar img { position:absolute;inset:0;display:block;width:100%;height:100%;object-fit:cover;border-radius:50%;background:#492338; }
    #ventForum button .vent-avatar { margin-right:6px; }
    #ventForum .vent-bubble .vent-avatar { margin:0 5px 0 0;color:#ff4baa;width:26px;height:26px; }
    #ventForum .vent-preview-info .vent-meta .vent-avatar,#ventForum .vent-table .vent-avatar { width:25px;height:25px; }
    #ventForum .vent-profile>.vent-avatar,#ventForum .vent-avatar-preview>.vent-avatar { width:96px;height:96px; }
    #ventForum .vent-avatar-preview { display:flex;align-items:center;gap:14px;margin:12px 0; }
    #ventForum .vent-avatar-controls { display:flex;flex-direction:column;align-items:flex-start;gap:6px;min-width:0; }
    #ventForum .vent-avatar-controls [data-avatar-filename] { overflow-wrap:anywhere; }
    #ventForum .vent-avatar-controls input[hidden] { display:none; }
    #ventForum .vent-owner-form { display:grid;gap:9px; }
    #ventForum .vent-role-form { display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin:9px 0; }
    #ventForum .vent-profile-editor form .vent-avatar-option { display:flex;flex-direction:row;align-items:center;justify-content:flex-start;gap:9px;align-self:start;width:fit-content;cursor:pointer; }
    #ventForum .vent-profile-editor input[type=checkbox] { appearance:none;display:inline-grid;place-content:center;width:17px;height:17px;min-width:17px;flex:0 0 17px;margin:0;padding:0;border:1px solid #a54879;border-radius:2px;background:#140d18;cursor:pointer; }
    #ventForum .vent-profile-editor input[type=checkbox]:checked { background:#ff4baa;border-color:#ff4baa; }
    #ventForum .vent-profile-editor input[type=checkbox]:checked::after { content:'';width:5px;height:9px;border:solid #211622;border-width:0 2px 2px 0;transform:translateY(-1px) rotate(45deg); }
    #ventForum .vent-profile-editor input[type=checkbox]:focus-visible { outline:2px solid #ff9ed5;outline-offset:3px; }
    #ventForum .vent-profile-editor .vent-profile-actions { margin-top:2px; }
    #ventForum .vent-profile-editor [data-cancel-profile] { background:transparent;color:#ff9ed5; }
    #ventForum .vent-image-link { display:block;width:fit-content;max-width:100%;margin:6px 0 10px; }
    #ventForum .vent-image-link img { display:block;max-width:min(340px,100%);max-height:280px;object-fit:contain;border:1px solid #75425e; }
    #ventForum .vent-catalogue { display:grid;grid-template-columns:repeat(auto-fill,minmax(min(180px,100%),1fr));gap:10px;align-items:stretch; }
    #ventForum .vent-catalogue .vent-chan-preview { min-width:0;margin:0; }
    #ventForum .vent-catalogue .vent-image-link { width:100%; }
    #ventForum .vent-catalogue .vent-image-link img { width:100%;max-height:150px; }
    #ventForum .vent-catalogue .vent-preview-body { max-height:6em;overflow:hidden; }
    .vent-image-field { display:grid;gap:5px;min-width:0; }
    .vent-image-field input { max-width:100%;min-width:0; }
    .vent-image-field small { color:#bc97b5;font-size:11px; }
    @media(max-width:650px){#ventForum .vent-replies-tree{padding-left:6px}#ventForum .vent-chan-post{padding:9px}#ventForum .vent-chan-reply{width:100%;min-width:0}#ventForum .vent-post-number{margin-left:0}}
  `;
  document.head.append(threadStyle);
  const photoWindow=document.getElementById('ivent');
  const photoHeader=photoWindow.querySelector('.window-bar');
  const photoCollage=document.createElement('div');
  photoCollage.className='vent-photo-collage';photoCollage.setAttribute('aria-hidden','true');
  const collagePhotos=[
    ['IMG_2847.webp',48,19,66,74,-11,.68,'center 28%'],
    ['IMG_0819.webp',15,80,64,96,-7,.80,'center 35%'],
    ['IMG_3024.webp',25,44,66,76,9,.88,'center'],
    ['IMG_1216.webp',85,53,58,78,-8,.80,'center'],
    ['IMG_4090.webp',56,87,80,78,4,.90,'center'],
    ['IMG_4097.webp',11,9,57,61,-8,.90,'center 24%'],
    ['IMG_2596.webp',86,7,56,60,9,.88,'center'],
    ['marcy.webp',96,91,36,48,12,.76,'center']
  ];
  for(const [file,x,y,w,h,angle,opacity,position] of collagePhotos){
    const img=document.createElement('img');img.alt='';img.decoding='async';img.src='assets/collage/'+file;
    for(const [key,value] of Object.entries({x:x+'%',y:y+'%',w:w+'%',h:h+'%',angle:angle+'deg',opacity,position}))img.style.setProperty('--'+key,String(value));
    photoCollage.append(img);
  }
  photoWindow.prepend(photoCollage);
  function sizePhotoCollage(){if(photoHeader.offsetHeight)photoWindow.style.setProperty('--vent-header-height',photoHeader.offsetHeight+'px');}
  sizePhotoCollage();
  if(typeof ResizeObserver!=='undefined')new ResizeObserver(sizePhotoCollage).observe(photoHeader);
  loginForm.append(forgotButton);
  const recoveryForms = document.createElement('div');
  recoveryForms.innerHTML = '<form id="ventForgotForm" hidden><label>Email address<input name="email" type="email" autocomplete="email" required maxlength="254"></label><button type="submit">Send reset link</button><button type="button" data-back-login>Back to log in</button></form><form id="ventResetForm" hidden><label>New password<input name="password" type="password" autocomplete="new-password" minlength="8" required></label><label>Confirm new password<input name="confirm" type="password" autocomplete="new-password" minlength="8" required></label><button type="submit">Reset password</button></form>';
  signupForm.after(recoveryForms);
  const forgotForm = document.getElementById('ventForgotForm');
  const resetForm = document.getElementById('ventResetForm');
  function setAuthMode(mode) {
    if (recovering) mode = 'reset';
    document.querySelectorAll('[data-auth-tab]').forEach(b=>b.classList.toggle('active',b.dataset.authTab===mode));
    loginForm.hidden = mode !== 'login'; signupForm.hidden = mode !== 'signup';
    forgotForm.hidden = mode !== 'forgot'; resetForm.hidden = mode !== 'reset';
    document.querySelector('.vent-auth-tabs').hidden = mode === 'reset';
  }
  function showRecovery() {
    if (!resetForm.hidden) return;
    setAuthMode('reset');
    document.getElementById('ventAuth').hidden = false;
    window.openMayb3lineWindow?.('ivent');
    authStatus('Choose a new password for your account.');
    resetForm.elements.password.focus();
  }
  document.querySelectorAll('[data-auth-tab]').forEach(button=>button.addEventListener('click',()=>{setAuthMode(button.dataset.authTab);if(!recovering)authStatus(button.dataset.authTab==='login'?'Enter your email and password.':'Choose a unique username and enter your email.');}));
  forgotButton.addEventListener('click',()=>{setAuthMode('forgot');forgotForm.elements.email.value=loginName.value.includes('@')?loginName.value:'';authStatus('Enter your email to receive a password reset link.');});
  forgotForm.querySelector('[data-back-login]').addEventListener('click',()=>{setAuthMode('login');authStatus('Enter your email and password.');});
  loginForm.addEventListener('submit',event=>{event.preventDefault();const form=event.currentTarget;withAuthButton(form,async()=>{if(!db)throw new Error('punkch4t is still connecting. Try again in a moment.');const data=new FormData(form);const identifier=data.get('username').trim();authStatus('Logging in…');const result=await db.auth.signInWithPassword({email:identifier.includes('@')?identifier:fakeEmail(identifier),password:data.get('password')});if(result.error)throw result.error;authStatus('Logged in.','success');activity('Welcome back!', 'You are signed in to punkch4t.');form.reset();});});
  signupForm.addEventListener('submit',event=>{event.preventDefault();const form=event.currentTarget;withAuthButton(form,async()=>{if(!db)throw new Error('punkch4t is still connecting. Try again in a moment.');const data=new FormData(form);const username=data.get('username').trim();const email=data.get('email').trim();if(!/^[A-Za-z0-9_]{3,20}$/.test(username))throw new Error('Use 3–20 letters, numbers or underscores.');if(legacyEmail(email))throw new Error('Please enter a real email address.');if(data.get('password')!==data.get('confirm'))throw new Error('Passwords do not match.');authStatus('Checking username…');const existing=await db.from('profiles').select('id').ilike('username',username.replace(/_/g,'\\_')).limit(1);if(existing.error)throw existing.error;if(existing.data.length)throw new Error('That username is already taken.');authStatus('Creating account…');const result=await db.auth.signUp({email,password:data.get('password'),options:{data:{username},emailRedirectTo:authRedirect}});if(result.error)throw result.error;form.reset();if(!result.data.session){setAuthMode('login');loginName.value=email;authStatus('Check your email for a confirmation link, then log in.','success');activity('Check your email', 'Follow the confirmation link to finish joining punkch4t.');return;}authStatus(`Welcome, ${username}. Your account is ready.`,'success');notifyWelcome(result.data.user, username);});});
  forgotForm.addEventListener('submit',event=>{event.preventDefault();const form=event.currentTarget;withAuthButton(form,async()=>{if(!db)throw new Error('punkch4t is still connecting.');const email=new FormData(form).get('email').trim();if(legacyEmail(email))throw new Error('Older username-only accounts need a real email before password recovery.');authStatus('Sending reset link…');const result=await db.auth.resetPasswordForEmail(email,{redirectTo:authRedirect});if(result.error)throw result.error;authStatus('If an account exists, check your email for a reset link.','success');activity('Password reset requested', 'Check your email for a reset link.');});});
  resetForm.addEventListener('submit',event=>{event.preventDefault();const form=event.currentTarget;withAuthButton(form,async()=>{if(!recovering||!session)throw new Error('This reset link is no longer valid. Request a new one.');const data=new FormData(form);if(data.get('password')!==data.get('confirm'))throw new Error('Passwords do not match.');const result=await db.auth.updateUser({password:data.get('password')});if(result.error)throw result.error;recovering=false;form.reset();setAuthMode('login');await loadIdentity();activity('Password updated', 'Your new password has been saved.');await ventMessage('Your password has been updated. You are now logged in.','Password updated');});});
  const postForm=document.getElementById('ventPostForm');
  postForm.querySelector('textarea').closest('label').insertAdjacentHTML('afterend',imageInput('image','Include an image or GIF in your post (optional, max 5 MB)'));
  postForm.elements.body.required=false;
  postForm.addEventListener('submit',async event=>{
    event.preventDefault();if(event.submitter?.value==='cancel')return;if(!session)return focusLogin();if(banned)return ventMessage('Your posting access is suspended.');
    const form=event.currentTarget,submit=form.querySelector('[type="submit"]');if(submit.disabled)return;
    const userId=session.user.id,data=new FormData(form),body=data.get('body').trim(),file=form.elements.image.files[0];
    if(!body&&!file)return ventMessage('Write something or attach an image.');
    submit.disabled=true;let path=null,published=false;
    try{path=await uploadImage(file);const result=await db.from('posts').insert({author_id:userId,category_id:Number(data.get('category')),title:data.get('title').trim(),body:body||'[Image]',image_path:path}).select('id').single();
      if(result.error)throw result.error;published=true;document.getElementById('ventComposer').close();form.reset();renderThread(result.data.id);
      notifyPublishedPost(result.data.id,userId).catch(()=>{if(session?.user.id===userId)activity('Post published','Your new discussion is live.',()=>renderThread(result.data.id));});
    }catch(error){if(!published)await removeImage(path);await ventMessage(error.message,'Could not create post');}finally{submit.disabled=false;}
  });
  const bookmarksButton=document.createElement('button');bookmarksButton.type='button';bookmarksButton.textContent='Bookmarks';bookmarksButton.onclick=renderBookmarks;
  document.getElementById('ventProfileBtn').after(bookmarksButton);
  const blockedButton=document.createElement('button');blockedButton.type='button';blockedButton.textContent='Blocked users';blockedButton.onclick=renderBlockedUsers;bookmarksButton.after(blockedButton);
  const hangoutButton=document.createElement('button');hangoutButton.type='button';hangoutButton.textContent='da hangout';hangoutButton.onclick=renderHangout;document.getElementById('ventMessagesBtn').after(hangoutButton);
  const nav=document.querySelector('.vent-menu');
  const navHome=document.getElementById('ventHomeBtn'),navNew=document.getElementById('ventNewBtn'),navFriends=document.getElementById('ventFriendsBtn'),navMessages=document.getElementById('ventMessagesBtn');
  const navProfile=document.getElementById('ventProfileBtn'),navOwner=document.getElementById('ventModerateBtn'),navLogout=document.getElementById('ventLogoutBtn');
  navHome.firstChild.textContent='Forum ';navNew.textContent='+ New post';
  const navAccount=document.createElement('div');navAccount.className='vent-account';
  const navAccountButton=document.createElement('button');navAccountButton.type='button';navAccountButton.className='vent-account-toggle';navAccountButton.setAttribute('aria-expanded','false');navAccountButton.setAttribute('aria-controls','ventAccountLinks');
  const navAccountLinks=document.createElement('div');navAccountLinks.id='ventAccountLinks';navAccountLinks.hidden=true;
  navAccountLinks.append(navProfile,bookmarksButton,blockedButton,navOwner,navLogout);navAccount.append(navAccountButton,navAccountLinks);
  nav.append(navHome,navFriends,navMessages,hangoutButton,navNew,navAccount);
  function closeNavAccount(restore=false){navAccountLinks.hidden=true;navAccountButton.setAttribute('aria-expanded','false');if(restore)navAccountButton.focus();}
  navAccountButton.onclick=()=>{if(!session)return focusLogin();const open=navAccountLinks.hidden;navAccountLinks.hidden=!open;navAccountButton.setAttribute('aria-expanded',String(open));};
  navAccountLinks.addEventListener('click',e=>{if(e.target.closest('button'))closeNavAccount(true);});
  document.addEventListener('pointerdown',e=>{if(!navAccount.contains(e.target))closeNavAccount();});
  document.addEventListener('focusin',e=>{if(!navAccount.contains(e.target))closeNavAccount();});
  navAccount.addEventListener('keydown',e=>{if(e.key==='Escape'&&!navAccountLinks.hidden){e.preventDefault();e.stopPropagation();closeNavAccount(true);}});
  function syncNavAccount(){
    const name=profile?.username||'My account',markup=session?`${imageMarkup(profile?.avatar_path,true)}<span class="vent-account-name">${esc(name)}</span><span aria-hidden="true" class="vent-account-arrow">⌄</span><span class="vent-account-dot" ${unread.profile+(staff()?unread.moderation:0)>0?'':'hidden'}></span>`:'Log in';
    if(navAccountButton.dataset.markup!==markup){navAccountButton.innerHTML=markup;navAccountButton.dataset.markup=markup;}
    navAccountButton.setAttribute('aria-label',session?'Account menu for '+name:'Log in');
    if(!session)closeNavAccount();
  }
  function syncNavView(){
    const type=currentView.type;
    const active=['home','category','thread'].includes(type)?navHome:type==='friends'?navFriends:['messages','conversation'].includes(type)?navMessages:type==='hangout'?hangoutButton:['profile','profileEdit','bookmarks','blocked','moderation','adminUsers','ownerBoards','ownerLog'].includes(type)?navAccountButton:null;
    for(const b of [navHome,navFriends,navMessages,hangoutButton,navAccountButton]){b.classList.toggle('vent-nav-current',b===active);if(b===active)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');}
  }
  new MutationObserver(syncNavView).observe(content(),{childList:true});syncNavView();
  hangout.audioBin=document.createElement('div');hangout.audioBin.hidden=true;document.body.append(hangout.audioBin);
  hangout.dock=document.createElement('div');hangout.dock.id='hoDock';hangout.dock.hidden=true;hangout.dock.innerHTML='<button type="button" data-ho-dock>da hangout</button><button type="button" data-ho-dock-mic>Unmute mic</button><button type="button" data-ho-dock-leave>Disconnect</button>';document.body.append(hangout.dock);
  hangout.dock.querySelector('[data-ho-dock]').onclick=()=>{const launcher=document.querySelector('[data-open-window="ivent"]');if(launcher)launcher.click();renderHangout();};
  hangout.dock.querySelector('[data-ho-dock-mic]').onclick=()=>hoAction('mic');hangout.dock.querySelector('[data-ho-dock-leave]').onclick=()=>leaveHangout();
  window.addEventListener('pagehide',()=>{if(hangout.room)hangout.room.disconnect(true);});
  document.getElementById('ventModerateBtn').firstChild.textContent='Admin ';
  document.getElementById('ventComposerCancel').addEventListener('click',()=>document.getElementById('ventComposer').close());
  document.getElementById('ventHomeBtn').addEventListener('click',()=>{clearUnread('forum');renderHome();});
  document.getElementById('ventNewBtn').addEventListener('click',openComposer);
  document.getElementById('ventProfileBtn').addEventListener('click',()=>{clearUnread('profile');renderProfile();});
  document.getElementById('ventFriendsBtn').firstChild.textContent='Friendz ';
  document.getElementById('ventFriendsBtn').addEventListener('click',()=>{clearUnread('friends');renderFriends();});
  document.getElementById('ventMessagesBtn').addEventListener('click',()=>{clearUnread('messages');renderMessages();});
  document.getElementById('ventModerateBtn').addEventListener('click',()=>{clearUnread('moderation');renderModeration();});
  document.getElementById('ventLogoutBtn').addEventListener('click',async()=>{if(hangout.room||hangout.joining)await leaveHangout();const result=await db.auth.signOut();if(!result.error)activity('Logged out','You have signed out of punkch4t.');});
  document.getElementById('ventSearchForm').addEventListener('submit',async event=>{event.preventDefault();const query=document.getElementById('ventSearchInput').value.trim();if(!query||!categories[0])return renderHome();renderCategory(null,query);});
  window.initVent=start;
  updateUnread();
  start();
})();
