'use strict';
// Persistent, invite-only asynchronous rooms. No ABS credentials or tokens on disk.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
module.exports = function createCatchup({getSession,readBody,sendJson,absRequest,normalizeBook,defaultAbsUrl}) {
  const dir = path.resolve(process.env.CATCHUP_DATA_DIR || path.join(__dirname,'data'));
  const file = path.join(dir,'catchup-rooms.json');
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  let rooms = {};
  if (fs.existsSync(file)) rooms = JSON.parse(fs.readFileSync(file,'utf8')).rooms;
  if (!rooms || typeof rooms !== 'object' || Array.isArray(rooms)) throw new Error('Invalid Catch Up room store');
  const hash = value => crypto.createHash('sha256').update(value).digest('hex');
  const identity = s => hash(s.absUrl+'\n'+(s.userId || s.username));
  const scope = s => hash(s.absUrl);
  const safeName = (n,s) => String(n || s.username).trim().slice(0,40) || 'Listener';
  const bounded = (n,d) => Math.min(d,Math.max(0,n));
  const newCode = () => {let id;do{id=crypto.randomBytes(8).toString('hex').toUpperCase()}while(Object.hasOwn(rooms,id));return id;};
  function save() {
    const tmp=file+'.tmp'; fs.writeFileSync(tmp,JSON.stringify({version:1,rooms},null,2),{mode:0o600}); fs.renameSync(tmp,file);
  }
  // Stable per-room colours, including rooms from earlier builds. The golden
  // angle spreads consecutive colours apart; alternating lightness helps contrast.
  const colours=Array.from({length:50},(_,i)=>`hsl(${Math.round((215+i*137.508)%360)}, 78%, ${i%2?54:60}%)`);
  function ensureColours(r){
    const used=new Set(),missing=[];
    for(const member of Object.values(r.members)){
      if(colours.includes(member.color)&&!used.has(member.color))used.add(member.color);
      else missing.push(member);
    }
    for(const member of missing){const color=colours.find(c=>!used.has(c));if(color){member.color=color;used.add(color);}}
    return missing.length>0;
  }
  let migrated=false;for(const r of Object.values(rooms))if(ensureColours(r))migrated=true;
  if(migrated)save();
  function join(r,s,name) {
    const key=identity(s); let member=r.members[key];
    if (!member) {if(Object.keys(r.members).length>=50)throw new Error('Room is full');member=r.members[key]={id:crypto.randomBytes(12).toString('hex'),name:safeName(name,s),books:{},joinedAt:Date.now()};ensureColours(r);save();}
    else if(name && member.name!==safeName(name,s)){member.name=safeName(name,s);save();}
    return member;
  }
  const roomSummary=(r,m)=>({code:r.code,name:r.name,memberId:m.id,memberCount:Object.keys(r.members).length});
  const memberList=(r,m,bookKey)=>Object.values(r.members).map(x=>{
    const b=bookKey?x.books[bookKey]:null;
    return {id:x.id,name:x.name,you:x.id===m.id,color:x.color||null,position:b?b.position:null,updatedAt:b?b.updatedAt:null};
  });
  async function loadBook(s,id) {
    const a=await absRequest(s,'GET',`/api/items/${encodeURIComponent(id)}?expanded=1`);
    if(a.status!==200||!a.json||String(a.json.id)!==id)throw new Error('Book unavailable in your ABS account');
    const b=normalizeBook(a.json); if(!b.tracks.length||!Number.isFinite(b.duration)||b.duration<=0)throw new Error('No playable tracks');
    return b;
  }
  async function progress(s,id,d) {
    const a=await absRequest(s,'GET',`/api/me/progress/${encodeURIComponent(id)}`);
    if(a.status===404)return 0;
    if(a.status!==200)throw new Error('Could not read your ABS progress');
    const pos=Number(a.json?.currentTime);
    if(a.json?.currentTime==null||!Number.isFinite(pos))throw new Error('Invalid ABS progress');
    return bounded(pos,d);
  }
  // Serialise same-account/book reads and guarded writes across Catch Up rooms.
  const progressLocks=new Map();
  function withProgressLock(key,fn){
    const next=(progressLocks.get(key)||Promise.resolve()).catch(()=>{}).then(fn);
    progressLocks.set(key,next);
    return next.finally(()=>{if(progressLocks.get(key)===next)progressLocks.delete(key);});
  }
  const differs=(a,b)=>Math.abs(a-b)>0.05;
  function remember(b,pos){b.position=pos;b.updatedAt=Date.now();save();}
  // The upstream server authenticates every audio request. Use only a host-configured
  // ABS instance for persistent rooms, not visitor-supplied proxy destinations.
  return async function handle(req,res,url) {
    const p=url.pathname;
    if(!p.startsWith('/api/catchup/')) return false;
    const reply=(status,data)=>{sendJson(res,status,data,{'Cache-Control':'no-store'});return true;};
    if(!defaultAbsUrl)return reply(503,{error:'Catch Up requires the host to set ABS_URL. See SETUP-CATCH-UP.md.'});
    const s=getSession(req); if(!s)return reply(401,{error:'Sign in first'});
    if(s.absUrl!==defaultAbsUrl)return reply(403,{error:'Wrong ABS server'});
    const key=identity(s);
    try {
      if(p==='/api/catchup/rooms' && req.method==='GET') return reply(200,{rooms:Object.values(rooms).filter(r=>r.scope===scope(s)&&r.members[key]).map(r=>roomSummary(r,r.members[key]))});
      if(p==='/api/catchup/rooms' && req.method==='POST'){
        if(Object.keys(rooms).length>=1000)return reply(503,{error:'Room capacity reached'});
        const body=await readBody(req);const code=newCode();const r=rooms[code]={code,name:String(body.roomName||'Listening room').trim().slice(0,60)||'Listening room',scope:scope(s),members:{},createdAt:Date.now()};
        const m=join(r,s,body.name);return reply(200,{room:roomSummary(r,m)});
      }
      const match=p.match(/^\/api\/catchup\/rooms\/([0-9a-f]{16})(?:\/(join|leave|members|book|position|progress|checkpoint))?$/i);
      if(!match)return reply(404,{error:'Not found'});
      const r=rooms[match[1].toUpperCase()];if(!r||r.scope!==scope(s))return reply(404,{error:'Room not found'});
      const action=match[2];
      if(action==='join'&&req.method==='POST'){const body=await readBody(req);if(rooms[r.code]!==r)return reply(404,{error:'Room not found'});const m=join(r,s,body.name);return reply(200,{room:roomSummary(r,m)});}
      const m=r.members[key];if(!m)return reply(403,{error:'Join this room first'});
      const stillMember=()=>rooms[r.code]===r&&r.members[key]===m;
      if(action==='leave'&&req.method==='POST'){
        const body=await readBody(req);
        if(!stillMember()||body.memberId!==m.id)return reply(409,{error:'Room membership changed. Open the room again.'});
        // Membership mutation and file replacement are synchronous, with rollback on storage failure.
        delete r.members[key];const deleted=Object.keys(r.members).length===0;
        if(deleted)delete rooms[r.code];
        try{save();}catch(e){rooms[r.code]=r;r.members[key]=m;throw e;}
        return reply(200,{ok:true,deleted,memberCount:Object.keys(r.members).length});
      }
      if(!action&&req.method==='GET')return reply(200,{room:roomSummary(r,m),members:memberList(r,m,null)});
      const bookId=String(url.searchParams.get('itemId')||'');
      if(action==='members'&&req.method==='GET'){
        const bk=bookId?hash(bookId):null;
        if(bk&&!m.books[bk])return reply(403,{error:'Open this book first'});
        return reply(200,{members:memberList(r,m,bk)});
      }
      if(action==='book'&&req.method==='POST'){
        const body=await readBody(req);const id=String(body.itemId||'');if(!id||id.length>200)return reply(400,{error:'Book required'});
        const b=await loadBook(s,id);const bk=hash(id);
        return await withProgressLock(key+'\n'+bk,async()=>{
          const pos=await progress(s,id,b.duration);
          if(!stillMember())return reply(403,{error:'Room membership ended'});
          if(!m.books[bk]&&Object.keys(m.books).length>=500)return reply(409,{error:'Book limit reached'});
          m.books[bk]={itemId:id,duration:b.duration,position:pos,updatedAt:Date.now()};save();
          return reply(200,{book:b,position:pos,members:memberList(r,m,bk)});
        });
      }
      if(action==='position'&&req.method==='GET'){
        const bk=hash(bookId),b=m.books[bk];if(!b)return reply(403,{error:'Open this book first'});
        return await withProgressLock(key+'\n'+bk,async()=>{
          const pos=await progress(s,bookId,b.duration);if(!stillMember())return reply(403,{error:'Room membership ended'});remember(b,pos);
          return reply(200,{position:pos,members:memberList(r,m,bk)});
        });
      }
      if(action==='progress'&&req.method==='POST'){
        const body=await readBody(req);const id=String(body.itemId||'');const bk=hash(id);const b=m.books[bk];
        if(!b||typeof body.position!=='number'||!Number.isFinite(body.position)||typeof body.expectedPosition!=='number'||!Number.isFinite(body.expectedPosition))return reply(400,{error:'Refresh Catch Up; a valid position and baseline are required.'});
        const pos=bounded(body.position,b.duration);
        return await withProgressLock(key+'\n'+bk,async()=>{
          // Do not write a position if ABS has moved since this client last read/saved.
          // ABS does not expose an atomic compare-and-set; check as close to PATCH as possible.
          const current=await progress(s,id,b.duration);
          if(!stillMember())return reply(403,{error:'Room membership ended'});
          if(differs(current,body.expectedPosition)){
            if(differs(b.position,current))remember(b,current);
            return reply(200,{ok:false,conflict:true,absSaved:false,position:current,members:memberList(r,m,bk)});
          }
          if(!differs(pos,current)){
            if(differs(b.position,current))remember(b,current);
            return reply(200,{ok:true,absSaved:true,position:current,members:memberList(r,m,bk)});
          }
          const a=await absRequest(s,'PATCH',`/api/me/progress/${encodeURIComponent(id)}`,{currentTime:pos,duration:b.duration,progress:pos/b.duration}).catch(()=>({status:503}));
          if(a.status<200||a.status>=300)return reply(503,{error:'ABS did not confirm the save; refresh before retrying.'});
          if(!stillMember())return reply(403,{error:'Room membership ended'});
          remember(b,pos);
          return reply(200,{ok:true,absSaved:true,position:pos,members:memberList(r,m,bk)});
        });
      }
      if(action==='checkpoint'&&req.method==='POST'){
        const body=await readBody(req);if(!stillMember())return reply(403,{error:'Room membership ended'});const bk=hash(String(body.itemId||''));const own=m.books[bk];
        if(!own||typeof body.position!=='number'||!Number.isFinite(body.position))return reply(400,{error:'Open this book first'});
        const target=Object.values(r.members).find(x=>x.id===body.memberId&&x.id!==m.id);const b=target?.books[bk];
        if(!b||Math.abs(b.duration-own.duration)>1)return reply(409,{error:'No comparable checkpoint for this book'});
        if(b.position<=body.position)return reply(409,{error:'You are already at or ahead of that listener'});
        return reply(200,{checkpoint:{memberId:target.id,name:target.name,position:b.position,recordedAt:b.updatedAt}});
      }
      return reply(404,{error:'Not found'});
    } catch (e) {return reply(400,{error:e.message==='Room is full'?e.message:'Could not complete the request. Check ABS access and server storage.'});}
  };
};
