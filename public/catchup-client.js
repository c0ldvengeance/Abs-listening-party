'use strict';
const $=id=>document.getElementById(id), audio=$('audio');
let me=null,room=null,book=null,members=[],target=null,track=-1,position=0,loading=false,generation=0,playWanted=false,speed=1,poll=null,searchTimer=null,page=0,total=0,saveQueue=Promise.resolve(),saveVersion=0,bookVersion=0,scrubbing=false,progressState=null;
let timelineMode='book',scrubRange=null,markerKey='';try{if(localStorage.getItem('catchup-timeline-mode')==='chapter')timelineMode='chapter';}catch{}
const show=(id,on=true)=>$(id).classList.toggle('hidden',!on);
const set=(id,txt)=>$(id).textContent=txt;
const fmt=n=>{n=Math.max(0,Math.floor(n||0));return (n>=3600?Math.floor(n/3600)+':':'')+String(Math.floor(n/60)%60).padStart(n>=3600?2:1,'0')+':'+String(n%60).padStart(2,'0');};
const finite=n=>typeof n==='number'&&Number.isFinite(n);
const clamp=(v,d)=>Math.min(d,Math.max(0,Number(v)||0));
const base=()=>'/api/catchup/rooms/'+encodeURIComponent(room.code);
async function api(method,url,body){const r=await fetch(url,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,cache:'no-store'});let d;try{d=await r.json()}catch{throw new Error('Server did not respond correctly')};if(!r.ok)throw new Error(d.error||'Request failed');return d;}
function storageKey(){return room&&book?'catchup-target:'+room.code+':'+room.memberId+':'+book.itemId:null;}
function saveTarget(){try{const key=storageKey();if(key){if(target)localStorage.setItem(key,JSON.stringify(target));else localStorage.removeItem(key);}}catch{}}
function restoreTarget(){try{const d=JSON.parse(localStorage.getItem(storageKey())||'null');return d&&finite(d.position)&&d.position>=0&&d.position<=book.duration?d:null;}catch{return null;}}
function now(){return book?(loading||track<0||audio.seeking?position:clamp(book.tracks[track].startOffset+(audio.currentTime||0),book.duration)):0;}
function limit(){return target?target.position:book?.duration||0;}
function locate(pos){let i=book.tracks.findIndex(t=>pos<t.startOffset+t.duration);if(i<0)i=book.tracks.length-1;return {i,t:book.tracks[i]};}
// All audio, ABS progress, seeks and checkpoints remain absolute seconds.
// The timeline window only changes the display and slider coordinate system.
function chapterAt(pos){
  if(!book)return null;
  const list=(book.chapters||[]).filter(x=>finite(x.start)&&x.start>=0&&x.start<book.duration).slice().sort((a,b)=>a.start-b.start);
  for(let i=list.length-1;i>=0;i--){
    const ch=list[i],next=list.slice(i+1).find(x=>x.start>ch.start)?.start??book.duration;
    const end=Math.min(book.duration,next,finite(ch.end)&&ch.end>ch.start?ch.end:next);
    if(end>ch.start&&pos>=ch.start&&(pos<end||(end===book.duration&&pos===end)))return {start:ch.start,end,label:ch.title||'Current chapter',chapter:true};
  }
  return null;
}
function timelineRange(pos){
  const ch=chapterAt(pos);
  if(timelineMode==='chapter'&&ch)return ch;
  return {start:0,end:book.duration,label:timelineMode==='chapter'?'Whole book (no chapter here)':'Whole book',chapter:false};
}
function timelinePercent(pos,range){return clamp((pos-range.start)/(range.end-range.start)*100,100);}
function timelineAbsolute(slider,range){return range.start+clamp(Number(slider)/1000,1)*(range.end-range.start);}
function memberColor(m){return typeof m.color==='string'&&/^hsl\(\d{1,3}, 78%, (54|60)%\)$/.test(m.color)?m.color:'var(--accent2)';}
function renderMarkers(range){
  const marks=$('listenerMarks');
  const visible=members.filter(m=>!m.you&&finite(m.position)&&m.position>=range.start&&(m.position<range.end||(range.end===book.duration&&m.position===range.end))).map(m=>({id:m.id,name:m.name,color:memberColor(m),position:m.position,pct:timelinePercent(m.position,range)})).sort((a,b)=>a.pct-b.pct||String(a.id).localeCompare(String(b.id)));
  const key=JSON.stringify([book.itemId,range.start,range.end,visible]);if(markerKey===key)return;markerKey=key;
  marks.replaceChildren();let lanes=[];
  for(const m of visible){let lane=lanes.findIndex(last=>m.pct-last>=3);if(lane<0)lane=lanes.length;lanes[lane]=m.pct;
    const el=document.createElement('span');el.className='member-marker';el.style.left=m.pct+'%';el.style.top=(lane*9)+'px';el.style.setProperty('--listener-colour',m.color);
    const label=m.name+' · '+fmt(m.position)+' into book';el.title=label;el.setAttribute('role','img');el.setAttribute('aria-label',label);marks.append(el);
  }
  marks.style.height=(lanes.length*9)+'px';show('listenerMarks',visible.length>0);
}
function setTimelineMode(mode){
  timelineMode=mode==='chapter'?'chapter':'book';scrubbing=false;scrubRange=null;
  try{localStorage.setItem('catchup-timeline-mode',timelineMode);}catch{}render();
}
function render(){
  if(!book)return;const pos=clamp(now(),limit()),ch=chapterAt(pos),range=scrubRange||timelineRange(pos);
  const local=clamp(pos-range.start,range.end-range.start),duration=range.end-range.start;
  const hasChapters=(book.chapters||[]).some(x=>finite(x.start)&&x.start>=0&&x.start<book.duration);
  $('wholeTimeline').setAttribute('aria-pressed',String(timelineMode==='book'||!hasChapters));$('chapterTimeline').setAttribute('aria-pressed',String(timelineMode==='chapter'&&hasChapters));
  $('chapterTimeline').disabled=!hasChapters;
  set('timelineLabel',range.label);$('seek').setAttribute('aria-label',range.chapter?'Chapter progress':'Book progress');
  if(!scrubbing){$('seek').value=Math.round(timelinePercent(pos,range)*10);$('seek').style.setProperty('--fill',timelinePercent(pos,range)+'%');$('seek').setAttribute('aria-valuetext',fmt(local)+' of '+fmt(duration));set('tNow',fmt(local));}
  set('tLeft','−'+fmt(duration-local));set('tDur',fmt(duration));set('playBtn',playWanted?'⏸':'▶');$('playBtn').setAttribute('aria-label',playWanted?'Pause':'Play');set('chapterNow',ch?.label||'');
  show('target',!!target);show('stopmark',!!target&&target.position>=range.start&&target.position<=range.end);
  if(target){set('targetName','Finish line · '+target.name);set('targetTime',fmt(target.position)+' · '+fmt(Math.max(0,target.position-pos))+' to go');$('stopmark').style.left=timelinePercent(target.position,range)+'%';}
  renderMarkers(range);
}
$('wholeTimeline').onclick=()=>setTimelineMode('book');$('chapterTimeline').onclick=()=>setTimelineMode('chapter');
function showMessage(message){set('playerStatus',message);}
// Freeze at the chosen point. The fragment adds a browser-native stop on the
// target track; timeupdate, seeking, ended and a short timer provide fallback.
function trackUrl(b,t){let url='/api/stream/'+encodeURIComponent(b.itemId)+'/'+encodeURIComponent(t.ino);if(target&&target.position>t.startOffset&&target.position<t.startOffset+t.duration)url+='#t=0,'+(target.position-t.startOffset);return url;}
function setAudioTime(offset){try{audio.currentTime=offset;}catch{}}
function playAudio(){audio.playbackRate=speed;audio.play().catch(()=>{playWanted=false;render();showMessage('Tap Play to start audio.');});}
function loadAt(raw,autoplay=false,force=false){if(!book)return;const pos=clamp(raw,limit());position=pos;playWanted=autoplay&&pos<limit()-0.001;const {i,t}=locate(pos);const url=trackUrl(book,t);const offset=clamp(pos-t.startOffset,t.duration);
  if(force||track!==i||audio.getAttribute('src')!==url||loading){const g=++generation;loading=true;track=i;audio.pause();audio.src=url;audio.load();audio.addEventListener('loadedmetadata',function onMeta(){if(g!==generation)return;setAudioTime(offset);loading=false;audio.playbackRate=speed;if(playWanted)playAudio();render();},{once:true});}
  else{setAudioTime(offset);if(playWanted)playAudio();else audio.pause();}
  render();
}
function stopAtTarget(){if(!book||!target)return;const was=playWanted;playWanted=false;const p=target.position;audio.pause();loadAt(p,false);showMessage('Caught up with '+target.name+'! Clear the limit to keep listening.');if(was)saveProgress(p);render();}
function enforce(){if(!book||loading||!target)return;const at=now();if(at>=target.position-0.025&&(playWanted||at>target.position+0.001))stopAtTarget();}
function seekTo(v){if(!book)return;const p=clamp(v,limit());const should=playWanted;loadAt(p,should);if(target&&p>=target.position-0.001){playWanted=false;audio.pause();showMessage('Finish line reached. Clear the limit to continue.');}saveProgress(p,true);render();renderListeners();}
function adoptPosition(state,d,message){
  if(progressState!==state||!book||!finite(d.position))return;
  state.baseline=clamp(d.position,book.duration);state.epoch++;state.played=false;
  playWanted=false;audio.pause();members=d.members||members;
  if(target&&state.baseline>target.position+0.025){target=null;saveTarget();}
  loadAt(state.baseline,false,true);showMessage(message);renderListeners();
}
function saveProgress(explicit,manualSeek=false){
  const state=progressState;if(!room||!book||!state||(!finite(explicit)&&loading)||(!manualSeek&&!state.played))return saveQueue;
  const id=book.itemId,code=room.code,p=finite(explicit)?clamp(explicit,limit()):clamp(now(),limit()),epoch=state.epoch;
  saveQueue=saveQueue.catch(()=>{}).then(async()=>{
    if(progressState!==state||state.epoch!==epoch)return;
    // Automatic playback saves never go backwards or write an idle position.
    // A real user seek may intentionally go backwards.
    if(manualSeek?Math.abs(p-state.baseline)<=0.05:p<=state.baseline+0.05)return;
    try{
      const d=await api('POST','/api/catchup/rooms/'+encodeURIComponent(code)+'/progress',{itemId:id,position:p,expectedPosition:state.baseline});
      if(progressState!==state||state.epoch!==epoch)return;
      if(d.conflict){adoptPosition(state,d,'Progress changed in another app. Resumed from its saved position.');return;}
      if(!d.absSaved||!finite(d.position))throw new Error('ABS did not confirm the save');
      state.baseline=d.position;members=d.members;renderListeners();
    }catch(e){if(progressState===state){state.epoch++;state.played=false;playWanted=false;audio.pause();showMessage('Progress not saved: '+e.message+' Refresh before continuing.');render();}}
  });return saveQueue;
}
async function syncPosition(){
  const state=progressState,b=book,r=room;if(!state||!b||!r)return false;
  if(state.sync)return state.sync;
  state.sync=(async()=>{
    await saveQueue.catch(()=>{});if(progressState!==state)return false;
    const baseline=state.baseline,epoch=state.epoch;
    try{
      const d=await api('GET','/api/catchup/rooms/'+encodeURIComponent(r.code)+'/position?itemId='+encodeURIComponent(b.itemId));
      if(progressState!==state||state.epoch!==epoch||state.baseline!==baseline)return false;
      if(!finite(d.position))throw new Error('Invalid ABS position');
      if(Math.abs(d.position-baseline)>0.05)adoptPosition(state,d,'Refreshed from your ABS progress.');
      else{members=d.members||members;renderListeners();}
      return true;
    }catch(e){if(progressState===state)showMessage('Could not refresh ABS progress: '+e.message);return false;}
  })();
  try{return await state.sync;}finally{state.sync=null;}
}
audio.addEventListener('timeupdate',()=>{enforce();render();});audio.addEventListener('seeking',enforce);audio.addEventListener('playing',()=>{if(!playWanted)audio.pause();else{if(progressState)progressState.played=true;enforce();}});
audio.addEventListener('pause',()=>{if(!loading&&book){if(target&&now()>=target.position-0.025){if(playWanted)stopAtTarget();}else if(playWanted&&!audio.ended){playWanted=false;saveProgress();render();}}});
audio.addEventListener('ended',()=>{if(!book||loading)return;const end=book.tracks[track].startOffset+book.tracks[track].duration;if(target&&end>=target.position-0.025){stopAtTarget();return;}if(track+1<book.tracks.length){loadAt(book.tracks[track+1].startOffset,playWanted);saveProgress(book.tracks[track].startOffset);}else{playWanted=false;position=book.duration;saveProgress(book.duration);render();}});
audio.addEventListener('error',()=>{if(!book)return;playWanted=false;loading=false;showMessage('Could not load audio. Check that your ABS account can play this book.');render();});
setInterval(enforce,80);setInterval(()=>{if(book&&playWanted&&!loading)saveProgress();},10000);
$('playBtn').onclick=async()=>{if(!book)return;if(playWanted){playWanted=false;audio.pause();saveProgress();render();return;}if(!await syncPosition())return;if(now()>=limit()-0.025){showMessage(target?'Finish line reached. Clear the limit to continue.':'End of book. Seek to replay.');return;}showMessage('');loadAt(now(),true);};
let volume=100;try{const stored=localStorage.getItem('catchup-volume');if(stored!==null)volume=clamp(stored,100);}catch{}
function changeVolume(v){v=clamp(v,100);audio.volume=v/100;audio.muted=v===0;$('volume').value=v;set('volumePct',v+'%');$('volume').style.setProperty('--fill',v+'%');set('muteBtn',v===0?'🔇':'🔊');try{localStorage.setItem('catchup-volume',String(v));}catch{}}
changeVolume(volume);$('volume').oninput=e=>changeVolume(+e.target.value);$('muteBtn').onclick=()=>changeVolume(audio.muted?100:0);
$('backBtn').onclick=()=>seekTo(now()-30);$('fwdBtn').onclick=()=>seekTo(now()+30);$('speedSel').onchange=e=>{speed=Number(e.target.value)||1;audio.playbackRate=speed;};
function beginScrub(){if(book&&!scrubRange){scrubRange=timelineRange(clamp(now(),limit()));scrubbing=true;}}
$('seek').onpointerdown=beginScrub;
$('seek').oninput=e=>{if(!book)return;beginScrub();const p=clamp(timelineAbsolute(e.target.value,scrubRange),limit());set('tNow',fmt(clamp(p-scrubRange.start,scrubRange.end-scrubRange.start)));};
$('seek').onchange=e=>{if(!book)return;const range=scrubRange||timelineRange(clamp(now(),limit())),p=timelineAbsolute(e.target.value,range);scrubbing=false;scrubRange=null;seekTo(p);};
$('seek').onpointerup=()=>{const range=scrubRange;setTimeout(()=>{if(scrubRange===range){scrubbing=false;scrubRange=null;render();}},300);};
$('seek').onpointercancel=()=>{scrubbing=false;scrubRange=null;render();};
$('clearTarget').onclick=()=>{if(!book)return;const p=now(),playing=playWanted;target=null;saveTarget();loadAt(p,playing,true);showMessage('Finish line cleared.');renderListeners();};
function renderListeners(){if(book)renderMarkers(scrubRange||timelineRange(clamp(now(),limit())));const box=$('listeners');box.replaceChildren();if(!members.length){box.textContent='Nobody in this room yet.';return;}for(const m of members){const row=document.createElement('div');row.className='listener'+(target?.memberId===m.id?' chosen':'');const avatar=document.createElement('span');avatar.className='avatar listener-avatar';avatar.style.setProperty('--listener-colour',memberColor(m));avatar.textContent=m.name.charAt(0).toUpperCase()||'?';const info=document.createElement('div');info.className='info';const name=document.createElement('strong');name.textContent=m.name+(m.you?' · you':'');info.append(name);const stat=document.createElement('div');stat.className='pstat';const pos=m.you&&book?now():m.position;stat.textContent=pos==null?'No saved position for this book':fmt(pos)+(book?' · '+Math.round(pos/book.duration*100)+'%':'')+(m.updatedAt&&!m.you?' · saved '+new Date(m.updatedAt).toLocaleString(): '');info.append(stat);if(book&&pos!=null){const bar=document.createElement('div');bar.className='mini-bar';const i=document.createElement('i');i.style.width=clamp(pos/book.duration*100,100)+'%';i.style.background=memberColor(m);bar.append(i);info.append(bar);}row.append(avatar,info);if(book&&!m.you){const btn=document.createElement('button');btn.className='secondary';btn.textContent=target?.memberId===m.id?'Locked':m.position==null?'No point':m.position<=now()+0.025?'Ahead of them':'Catch up';btn.disabled=m.position==null||m.position<=now()+0.025;btn.onclick=()=>lockTarget(m,btn);row.append(btn);}box.append(row);}}
async function lockTarget(m,btn){const b=book,code=room.code;btn.disabled=true;try{if(!await syncPosition()){btn.disabled=false;return;}if(book!==b||room?.code!==code)return;const d=await api('POST',base()+'/checkpoint',{itemId:b.itemId,memberId:m.id,position:now()});if(book!==b||room?.code!==code)return;const p=now();if(p>=d.checkpoint.position){showMessage('You have already reached that point.');return;}target=d.checkpoint;saveTarget();loadAt(p,true,true);showMessage('Finish line locked. The other listener can carry on independently.');renderListeners();}catch(e){showMessage(e.message);btn.disabled=false;}}
async function refresh(){if(!room)return;const r=room,b=book;try{const d=await api('GET',base()+'/members'+(b?'?itemId='+encodeURIComponent(b.itemId):''));if(room===r&&book===b){members=d.members;renderListeners();}}catch(e){if(room===r)showMessage('Room refresh failed: '+e.message);}}
$('refreshBtn').onclick=async()=>{if(book)await syncPosition();await refresh();};
async function openBook(id){if(!room)return;const r=room,v=++bookVersion;set('pickerErr','');try{if(book){playWanted=false;audio.pause();await saveProgress();}const d=await api('POST',base()+'/book',{itemId:id});if(room!==r||v!==bookVersion)return;generation++;book=d.book;scrubbing=false;scrubRange=null;markerKey='';progressState={baseline:d.position,epoch:0,played:false,sync:null};track=-1;loading=false;members=d.members;target=restoreTarget();if(target&&d.position>target.position+0.025){target=null;saveTarget();}set('bookTitle',book.title);set('bookAuthor',[book.author,book.narrator&&'Narrated by '+book.narrator].filter(Boolean).join(' · '));$('cover').onload=()=>show('cover');$('cover').onerror=()=>show('cover',false);show('cover',false);$('cover').src='/api/items/'+encodeURIComponent(id)+'/cover?w=400';$('chapters').replaceChildren();book.chapters.forEach(c=>{const el=document.createElement('li');el.className='chapter';el.textContent=c.title+' · '+fmt(c.start);el.onclick=()=>seekTo(c.start);$('chapters').append(el);});show('player');show('picker',false);show('togglePicker');try{localStorage.setItem('catchup-book:'+r.code+':'+r.memberId,id);}catch{}loadAt(d.position,false,true);showMessage('Resumed from your own saved ABS position.');renderListeners();}catch(e){set('pickerErr',e.message);}}
$('togglePicker').onclick=()=>show('picker',$('picker').classList.contains('hidden'));
async function loadLibraries(){const d=await api('GET','/api/libraries');$('librarySel').replaceChildren();d.libraries.filter(l=>!l.mediaType||l.mediaType==='book').forEach(l=>{const o=document.createElement('option');o.value=l.id;o.textContent=l.name;$('librarySel').append(o);});page=0;await loadItems();}
async function loadItems(){const lib=$('librarySel').value,q=$('searchBox').value.trim(),pg=page;if(!lib)return;try{const d=await api('GET','/api/libraries/'+encodeURIComponent(lib)+'/items?limit=30&page='+pg+(q?'&search='+encodeURIComponent(q):''));if(lib!==$('librarySel').value||q!==$('searchBox').value.trim()||pg!==page)return;total=d.total;$('items').replaceChildren();for(const it of d.items){const el=document.createElement('button');el.className='item';const coverBox=document.createElement('span');coverBox.className='picker-cover';const fallback=document.createElement('span');fallback.textContent='🎧';fallback.setAttribute('aria-hidden','true');coverBox.append(fallback);const img=document.createElement('img');img.alt='';img.loading='lazy';const coverUrl='/api/items/'+encodeURIComponent(it.id)+'/cover?w=300';let retried=false;img.onload=()=>{fallback.hidden=true;img.style.opacity='1';};img.onerror=()=>{if(!retried){retried=true;setTimeout(()=>{if(img.isConnected)img.src=coverUrl+'&r=1';},800);}else img.remove();};img.style.opacity='0';coverBox.append(img);img.src=coverUrl;const title=document.createElement('span');title.className='picker-title';title.textContent=it.title;const sub=document.createElement('small');sub.textContent=it.author+' · '+fmt(it.duration);el.append(coverBox,title,sub);el.onclick=()=>openBook(it.id);$('items').append(el);}set('pageInfo',q?d.items.length+' matches':'Page '+(page+1));$('prevPage').disabled=!!q||page===0;$('nextPage').disabled=!!q||(page+1)*30>=total;set('pickerErr',d.items.length?'':'No books found.');}catch(e){set('pickerErr',e.message);}}
$('librarySel').onchange=()=>{page=0;loadItems();};$('searchBox').oninput=()=>{page=0;clearTimeout(searchTimer);searchTimer=setTimeout(loadItems,300);};$('prevPage').onclick=()=>{if(page>0){page--;loadItems();}};$('nextPage').onclick=()=>{page++;loadItems();};
async function roomList(){try{const d=await api('GET','/api/catchup/rooms');$('myRooms').replaceChildren();if(!d.rooms.length)$('myRooms').textContent='No rooms yet.';for(const r of d.rooms){const row=document.createElement('div');row.className='room-row';const label=document.createElement('div');label.textContent=r.name+' · '+r.memberCount+' listener'+(r.memberCount===1?'':'s');const btn=document.createElement('button');btn.className='secondary';btn.textContent='Open';btn.onclick=()=>enter(r);row.append(label,btn);$('myRooms').append(row);}}catch(e){set('roomErr',e.message);}}
async function enter(r){room=r;book=null;scrubbing=false;scrubRange=null;markerKey='';progressState=null;target=null;track=-1;members=[];bookVersion++;show('roomCard',false);show('activeRoom');show('player',false);show('picker');show('togglePicker',false);set('roomTitle',r.name);set('roomCode',r.code);history.replaceState(null,'','/catch-up?room='+r.code);clearInterval(poll);poll=setInterval(refresh,7000);await refresh();await loadLibraries().catch(e=>set('pickerErr',e.message));try{const id=localStorage.getItem('catchup-book:'+r.code+':'+r.memberId);if(id)await openBook(id);}catch{}}
async function exit(){if(book){playWanted=false;audio.pause();await saveProgress();}clearInterval(poll);poll=null;generation++;bookVersion++;room=null;book=null;scrubbing=false;scrubRange=null;markerKey='';progressState=null;target=null;track=-1;audio.removeAttribute('src');audio.load();show('activeRoom',false);show('roomCard');history.replaceState(null,'','/catch-up');await roomList();}
$('leaveBtn').onclick=exit;$('copyBtn').onclick=async()=>{let origin=location.origin;try{const d=await api('GET','/api/share-url');origin=d.shareOrigin||origin;}catch{}const link=origin+'/catch-up?room='+encodeURIComponent(room.code);try{if(navigator.share){await navigator.share({title:'Catch Up',url:link});return;}}catch(e){if(e.name==='AbortError')return;}try{await navigator.clipboard.writeText(link);set('shareStatus','Invite copied.');}catch{prompt('Invite link',link);}};
$('createBtn').onclick=async()=>{try{set('roomErr','');const d=await api('POST','/api/catchup/rooms',{name:$('displayName').value,roomName:$('roomName').value});await enter(d.room);}catch(e){set('roomErr',e.message);}};$('joinBtn').onclick=async()=>{try{set('roomErr','');const id=$('joinCode').value.trim();const d=await api('POST','/api/catchup/rooms/'+encodeURIComponent(id)+'/join',{name:$('displayName').value});await enter(d.room);}catch(e){set('roomErr',e.message);}};
async function signedIn(){show('loginCard',false);show('roomCard');set('whoami','Signed in as '+me.username);$('displayName').value=me.username;const id=new URLSearchParams(location.search).get('room');if(id)$('joinCode').value=id;await roomList();}
$('loginForm').onsubmit=async e=>{e.preventDefault();try{me=await api('POST','/api/login',{username:$('username').value,password:$('password').value});$('password').value='';await signedIn();}catch(e){set('loginErr',e.message);}};
$('logoutBtn').onclick=async()=>{await api('POST','/api/logout').catch(()=>{});location.reload();};
// Only save real playback; never beacon an idle/stale absolute position as a page closes.
document.addEventListener('visibilitychange',async()=>{if(document.visibilityState==='hidden'){if(book&&playWanted&&!loading)saveProgress();}else if(document.visibilityState==='visible'){if(book)await syncPosition();enforce();refresh();}});
window.addEventListener('pageshow',e=>{if(e.persisted&&book)syncPosition();});
(async()=>{try{const cfg=await api('GET','/api/config');if(!cfg.locked){show('setup');return;}try{me=await api('GET','/api/me');await signedIn();}catch{show('loginCard');}}catch(e){show('setup');set('setup',e.message);}})();
