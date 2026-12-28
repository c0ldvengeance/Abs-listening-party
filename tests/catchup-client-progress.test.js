'use strict';
// Exercise the actual browser client with controlled media/DOM and fake ABS responses.
// This models lifecycle events deterministically; it is not iPhone playback validation.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../public/catchup-client.js'),'utf8');
class El{
  constructor(tag='div'){this.tag=tag;this.children=[];this.handlers={};this.style={setProperty(){}};this.attrs={};this.className='';this.value='';this.textContent='';this.currentTime=0;this.paused=true;this.seeking=false;this.isConnected=true;this.ended=false;this.classList={toggle(){},contains(){return false;}};}
  addEventListener(name,fn,opts){(this.handlers[name]??=[]).push({fn,once:opts?.once});}
  async fire(name,e={}){const events=[...(this.handlers[name]||[])];for(const v of events){if(v.once)this.handlers[name]=this.handlers[name].filter(x=>x!==v);await v.fn(e);}}
  setAttribute(k,v){this.attrs[k]=v;}getAttribute(k){return k==='src'?this.src:this.attrs[k];}removeAttribute(k){if(k==='src')this.src=undefined;else delete this.attrs[k];}
  replaceChildren(){this.children=[];}append(...c){this.children.push(...c);}load(){queueMicrotask(()=>this.fire('loadedmetadata'));}pause(){this.paused=true;}async play(){this.paused=false;await this.fire('playing');}
}
const els=new Map(),get=k=>{if(!els.has(k))els.set(k,new El(k));return els.get(k)};const audio=get('audio'),document=new El('document'),window=new El('window');document.getElementById=get;document.createElement=t=>new El(t);document.visibilityState='visible';
const storage=new Map(),book={itemId:'id',title:'Test title',author:'Test author',duration:100,tracks:[{ino:'1',startOffset:0,duration:100}],chapters:[{start:0,end:40,title:'Chapter one'},{start:40,end:80,title:'Chapter two'},{start:80,end:100,title:'Chapter three'}]};let absPos=0,patches=[],requests=[],beacons=0,holdBook=null,failBook=false,confirmLeave=false;
const ok=x=>({ok:true,json:async()=>x}),members=[];const fetch=async(url,opt)=>{const body=opt.body?JSON.parse(opt.body):null;requests.push({url,method:opt.method,body});if(url==='/api/config')return ok({locked:false});if(url.endsWith('/book')){if(holdBook)await holdBook;if(failBook)return {ok:false,status:503,json:async()=>({error:'ABS unavailable'})};return ok({book,position:absPos,members});}if(url.includes('/position?'))return ok({position:absPos,members});if(url.endsWith('/progress')){if(Math.abs(body.expectedPosition-absPos)>0.05)return ok({conflict:true,absSaved:false,position:absPos,members});patches.push(body.position);absPos=body.position;return ok({absSaved:true,position:absPos,members});}if(url.includes('/members'))return ok({members});if(url.endsWith('/leave'))return ok({ok:true,deleted:true,memberCount:0});if(url==='/api/libraries')return ok({libraries:[]});if(url.includes('/api/libraries/'))return ok({items:[{id:'one',title:'Cover book',author:'Author',duration:100}],total:1});if(url==='/api/catchup/rooms')return ok({rooms:[]});throw new Error('unexpected '+url);};
const ctx=vm.createContext({confirm:()=>confirmLeave,document,window,fetch,navigator:{sendBeacon(){beacons++}},localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},location:{search:'',origin:'http://test'},history:{replaceState(){}},URLSearchParams,Blob,setInterval:()=>0,clearInterval(){},setTimeout,clearTimeout,console});vm.runInContext(source,ctx);const run=code=>vm.runInContext(code,ctx);const settle=()=>new Promise(r=>setImmediate(r));
(async()=>{
 await settle();run("room={code:'ROOM',memberId:'member'}");await run("openBook('id')");await settle();assert.equal(run('now()'),0);assert.equal(patches.length,0);
 // External app advanced the book while this idle webpage was still at zero.
 absPos=40;document.visibilityState='hidden';await document.fire('visibilitychange');await window.fire('pagehide');await run('saveQueue');assert.equal(absPos,40);assert.equal(patches.length,0);assert.equal(beacons,0);
 document.visibilityState='visible';await document.fire('visibilitychange');await settle();assert.equal(run('now()'),40);
 await run("openBook('id')");await settle();assert.equal(absPos,40);assert.equal(patches.length,0);
 await run('exit()');assert.equal(absPos,40);assert.equal(patches.length,0);
 run("room={code:'ROOM',memberId:'member'}");await run("openBook('id')");await settle();
 // Actual playback saves advance; a subsequent external progress change blocks a stale write.
 await get('playBtn').onclick();audio.currentTime=45;await run('saveProgress()');assert.equal(absPos,45);
 absPos=70;audio.currentTime=46;await run('saveProgress()');await settle();assert.equal(absPos,70);assert.equal(run('now()'),70);assert.equal(audio.paused,true);
 // User-initiated rewind is allowed, and a passive zero seek failure won't reset it.
 run('seekTo(30)');await run('saveQueue');await settle();assert.equal(absPos,30);assert.equal(run('now()'),30);
 await get('playBtn').onclick();audio.currentTime=0;await run('saveProgress()');assert.equal(absPos,30);
 // Verify actual picker DOM contains an authenticated, lazy, square artwork element.
 get('librarySel').value='lib';await run('loadItems()');const tile=get('items').children[0],image=tile.children[0].children[1];assert.equal(image.tag,'img');assert.equal(image.src,'/api/items/one/cover?w=300');assert.equal(image.loading,'lazy');assert.equal(image.hidden,undefined);image.onload();assert.equal(image.style.opacity,'1');assert.equal(tile.children[1].textContent,'Cover book');
 console.log('PASS client: idle hide/pagehide/reopen/exit no stale save; foreground refresh; active save; external conflict; explicit rewind; auto-zero guard; lazy picker cover.');
 // Chapter-relative display and seek mapping leave the real timeline absolute.
 absPos=40;await run("openBook('id')");await settle();const pre=patches.length;
 run("members=[{id:'me',name:'Me',you:true,color:'hsl(215, 78%, 60%)',position:40},{id:'bob',name:'Bob',you:false,color:'hsl(353, 78%, 54%)',position:60},{id:'charlie',name:'Charlie',you:false,color:'hsl(130, 78%, 60%)',position:60},{id:'dana',name:'Dana',you:false,color:'hsl(268, 78%, 54%)',position:85}];renderListeners()");
 assert.equal(get('listenerMarks').children.length,3);assert.equal(get('listenerMarks').children[0].style.left,'60%');assert.notEqual(get('listenerMarks').children[0].style.top,get('listenerMarks').children[1].style.top);
 get('chapterTimeline').onclick();assert.equal(get('timelineLabel').textContent,'Chapter two');assert.equal(get('tDur').textContent,'0:40');assert.equal(get('listenerMarks').children.length,2);assert.equal(get('listenerMarks').children[0].style.left,'50%');assert.equal(get('chapterTimeline').attrs['aria-pressed'],'true');assert.equal(patches.length,pre);assert.equal(run('now()'),40);
 run("target={memberId:'bob',name:'Bob',position:72};render()");assert.equal(get('stopmark').style.left,'80%');run("members[1].position=76;renderListeners();render()");assert.equal(get('stopmark').style.left,'80%');assert.equal(run('target.position'),72);assert(get('listenerMarks').children.some(m=>m.title.startsWith('Bob')&&m.style.left==='90%'));
 get('wholeTimeline').onclick();assert.equal(get('stopmark').style.left,'72%');get('chapterTimeline').onclick();assert.equal(get('stopmark').style.left,'80%');assert.equal(patches.length,pre);
 run('target=null;render()');audio.currentTime=75;run('beginScrub()');audio.currentTime=81;get('seek').onchange({target:{value:'500'}});await run('saveQueue');await settle();assert.equal(absPos,60);assert.equal(run('now()'),60);assert.equal(get('timelineLabel').textContent,'Chapter two');
 audio.currentTime=80;run('render()');assert.equal(get('timelineLabel').textContent,'Chapter three');assert.equal(get('tNow').textContent,'0:00');assert.equal(get('tDur').textContent,'0:20');assert.equal(storage.get('catchup-timeline-mode'),'chapter');
 run('book.chapters=[];render()');assert.match(get('timelineLabel').textContent,/Whole book/);assert.equal(get('chapterTimeline').disabled,true);
 console.log('PASS timeline modes, marker filtering/overlap, persistent preference, fixed target, frozen scrub range, absolute seek, chapter boundary and missing chapters.');

 // Re-enter with last known points: the cache is display-only while the API is deliberately held.
 await run('exit()');
 storage.set('catchup-book:ROOM:member','id');
 storage.set('catchup-positions:ROOM:member:id',JSON.stringify({itemId:'id',title:'Cached title',duration:100,savedAt:Date.now(),members:[{id:'x',name:'Cached Alice',you:true,position:55,updatedAt:1234},{id:'y',name:'Cached Bob',you:false,position:72,updatedAt:1234}]}));
 absPos=65;members.splice(0,members.length,{id:'x',name:'Alice',you:true,position:65,updatedAt:Date.now()},{id:'y',name:'Bob',you:false,position:80,updatedAt:Date.now()});
 const before=patches.length;let release;holdBook=new Promise(r=>release=r);const entering=run("enter({code:'ROOM',memberId:'member',name:'Room'})");await settle();
 assert.equal(run('book'),null);assert.equal(run('progressState'),null);assert.equal(run('members.length'),0);assert.match(get('refreshStatus').textContent,/Refreshing/);
 const rows=get('listeners').children;assert.equal(rows.length,2);assert.match(rows[0].children[1].children[1].textContent,/0:55/);assert.equal(rows[1].children.length,2);
 assert.equal(patches.length,before);assert.equal(run("cached({code:'ROOM',memberId:'other'},'id')"),null);
 release();holdBook=null;await entering;await settle();assert.equal(run('now()'),65);assert.equal(run('preview'),null);assert.equal(get('refreshStatus').textContent,'');assert.equal(patches.length,before);
 // Reference mode doesn't stream, seek, or save; current ABS progress updates independently.
 await get('referenceViewBtn').onclick();assert.equal(run('referenceOnly'),true);assert.equal(audio.src,undefined);assert.equal(get('referenceViewBtn').attrs['aria-pressed'],'true');
 absPos=85;members[0].position=85;await get('refreshBtn').onclick();assert.equal(run('now()'),85);assert.equal(patches.length,before);assert.match(get('listeners').children[0].children[1].children[1].textContent,/1:25/);
 run('seekTo(0)');await get('playBtn').onclick();assert.equal(patches.length,before);
 await get('playerViewBtn').onclick();await settle();assert.equal(run('referenceOnly'),false);assert.equal(run('now()'),85);assert.equal(patches.length,before);
 // Back to rooms keeps membership. Explicit exit cancellation is safe.
 confirmLeave=false;await get('leaveBtn').onclick();assert.equal(run('room.code'),'ROOM');assert(!requests.some(r=>r.url.endsWith('/leave')));
 await get('backRoomsBtn').onclick();await settle();assert.equal(run('room'),null);assert(!requests.some(r=>r.url.endsWith('/leave')));
 failBook=true;await run("enter({code:'ROOM',memberId:'member',name:'Room'})");assert.equal(run('book'),null);assert.match(get('refreshStatus').textContent,/last saved positions/i);assert.equal(patches.length,before);
 failBook=false;await get('refreshBtn').onclick();await settle();assert.equal(run('now()'),85);assert.equal(get('refreshStatus').textContent,'');
 confirmLeave=true;await get('leaveBtn').onclick();assert.equal(run('room'),null);assert.equal(requests.filter(r=>r.url.endsWith('/leave')).length,1);assert.equal(requests.find(r=>r.url.endsWith('/leave')).body.memberId,'member');assert.equal(patches.length,before);
 console.log('PASS cached display during delayed request, scope, no stale writes, fresh replacement, progress-only mode, failed refresh/retry, safe exit confirmation and non-destructive back.');

})().catch(e=>{console.error(e);process.exitCode=1;});
