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
const storage=new Map(),book={itemId:'id',title:'Test title',author:'Test author',duration:100,tracks:[{ino:'1',startOffset:0,duration:100}],chapters:[]};let absPos=0,patches=[],requests=[],beacons=0;
const ok=x=>({ok:true,json:async()=>x}),members=[];const fetch=async(url,opt)=>{const body=opt.body?JSON.parse(opt.body):null;requests.push({url,method:opt.method,body});if(url==='/api/config')return ok({locked:false});if(url.endsWith('/book'))return ok({book,position:absPos,members});if(url.includes('/position?'))return ok({position:absPos,members});if(url.endsWith('/progress')){if(Math.abs(body.expectedPosition-absPos)>0.05)return ok({conflict:true,absSaved:false,position:absPos,members});patches.push(body.position);absPos=body.position;return ok({absSaved:true,position:absPos,members});}if(url.includes('/members'))return ok({members});if(url.includes('/api/libraries/'))return ok({items:[{id:'one',title:'Cover book',author:'Author',duration:100}],total:1});if(url==='/api/catchup/rooms')return ok({rooms:[]});throw new Error('unexpected '+url);};
const ctx=vm.createContext({document,window,fetch,navigator:{sendBeacon(){beacons++}},localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},location:{search:'',origin:'http://test'},history:{replaceState(){}},URLSearchParams,Blob,setInterval:()=>0,clearInterval(){},setTimeout,clearTimeout,console});vm.runInContext(source,ctx);const run=code=>vm.runInContext(code,ctx);const settle=()=>new Promise(r=>setImmediate(r));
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
})().catch(e=>{console.error(e);process.exitCode=1;});
