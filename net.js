/* Private rooms for the race, phone to phone (WebRTC, through PeerJS).
   The player who creates the game is the host: every guest connects to the host, who passes the cards round.
   A "card" is the few public facts about a player. Everything received is untrusted: only known fields of the
   right type and size are kept, and the game shows them as plain text. */
{
const SIGNAL={};                 // PeerJS options; empty = the public PeerJS introduction server
const PREFIX='look-and-drive-1-', MAX=8, BEAT=80, KEEP=1000, SILENT=30000, OPEN=20000;
const LETTERS='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // 32 signs, none that look alike
const FIELDS={game:'number',name:'string',st:'string',r:'number',lr:'number',ld:'number',sport:'string',turn:'number',y:'number',o:'number',a:'number',v:'number'};
const fail=code=>Object.assign(Error(code),{code});

function clean(card){
  const out={};if(!card||typeof card!=='object')return out;
  for(const k in FIELDS){const v=card[k];
    if(FIELDS[k]==='number'?Number.isFinite(v):typeof v==='string')out[k]=typeof v==='string'?v.slice(0,12):v}
  return out;
}
self.roomCode=()=>Array.from(crypto.getRandomValues(new Uint8Array(6)),n=>LETTERS[n%32]).join('');
self.cleanCode=s=>String(s).toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,6);

// Resolves to {code, presence(patch), peers(), onPeers(fn, ended), close()}. Rejects with .code: missing, full, taken or network.
self.openRoom=(code,host)=>new Promise((ok,no)=>{
  const cards=new Map(), guests=new Map();   // id -> {card, at, text};  id -> {conn, seen, tokens}
  let me=host?'00':null, my={}, up=null, dirty=true, over=false, opened=false, count=0, last=performance.now(), sent=0, seen=last;
  let listener=null, ended=null;
  const peer=host?new Peer(PREFIX+code,SIGNAL):new Peer(SIGNAL);

  const store=(id,card)=>{const text=JSON.stringify(card),old=cards.get(id);if(old?.text!==text)cards.set(id,{card,at:Date.now(),text})};
  const peers=()=>[...cards].map(([id,c])=>({peer:id,sameTab:id===me,isMe:id===me,kind:'viewer',presence:c.card,updatedAt:c.at}));
  let queued=false;
  const tell=()=>{if(queued||!listener)return;queued=true;setTimeout(()=>{queued=false;if(!over)listener?.({peers:peers()})},0)};
  const drop=id=>{const g=guests.get(id);if(!g)return;guests.delete(id);cards.delete(id);g.conn.close();dirty=true;tell()};
  const send=(conn,m)=>{try{if(conn.open)conn.send(m)}catch{}};
  function finish(why){
    if(over)return;over=true;clearInterval(timer);clearTimeout(limit);removeEventListener('pagehide',close);
    // Let a last message leave before the line is cut.
    setTimeout(()=>peer.destroy(),200);
    if(!opened)no(fail(why));else if(why!=='left')ended?.(why);
  }
  function close(){
    if(host)for(const g of guests.values())send(g.conn,{t:'end'});else if(up)send(up,{t:'bye'});
    finish('left');
  }
  const room={code,peers,close,
    presence(patch){my={...my};for(const k in patch)patch[k]===null?delete my[k]:my[k]=patch[k];my=clean(my);if(me)store(me,my);dirty=true;tell();return Promise.resolve()},
    onPeers(fn,end){listener=fn;ended=end;tell()}};
  const ready=()=>{if(opened||over)return;opened=true;clearTimeout(limit);store(me,my);ok(room);tell()};
  const limit=setTimeout(()=>finish('network'),OPEN);
  addEventListener('pagehide',close);

  peer.on('open',()=>{
    if(host)return ready();
    if(up)return;                            // only the introduction line came back
    up=peer.connect(PREFIX+code,{reliable:true,serialization:'json'});
    up.on('data',m=>{
      seen=performance.now();
      if(m?.t==='full')return finish('full');
      if(m?.t==='end')return finish('ended');
      if(m?.t==='hi'&&!me&&typeof m.you==='string'){me=m.you.slice(0,4);ready();return}
      if(m?.t!=='all'||!me||!Array.isArray(m.cards))return;
      const here=new Set([me]);
      for(const row of m.cards.slice(0,MAX)){if(!Array.isArray(row))continue;const id=String(row[0]).slice(0,4);here.add(id);if(id!==me)store(id,clean(row[1]))}
      for(const id of cards.keys())if(!here.has(id))cards.delete(id);
      tell();
    });
    up.on('close',()=>finish('lost'));up.on('error',()=>finish('lost'));
  });
  if(host)peer.on('connection',conn=>{
    const id=String(++count).padStart(2,'0');
    conn.on('open',()=>{
      if(over||conn.serialization!=='json'||guests.size>=MAX-1){send(conn,{t:'full'});setTimeout(()=>conn.close(),500);return}
      guests.set(id,{conn,seen:performance.now(),tokens:60});cards.set(id,{card:{},at:Date.now(),text:'{}'});
      send(conn,{t:'hi',you:id});dirty=true;tell();
    });
    conn.on('data',m=>{
      const g=guests.get(id);if(!g)return;g.seen=performance.now();
      if(m?.t==='bye')return drop(id);
      if(m?.t!=='me'||g.tokens<1)return;     // too many messages: ignored
      g.tokens--;store(id,clean(m.card));dirty=true;tell();
    });
    conn.on('close',()=>drop(id));conn.on('error',()=>drop(id));
  });
  peer.on('disconnected',()=>{if(!over)setTimeout(()=>{if(!over&&peer.disconnected&&!peer.destroyed)peer.reconnect()},1500)});
  peer.on('error',e=>{
    if(e.type==='peer-unavailable')finish('missing');
    else if(e.type==='unavailable-id'){if(!opened)finish('taken')}
    else if(!opened)finish('network');       // once open, a lost introduction server does not stop the race
  });
  const timer=setInterval(()=>{
    const now=performance.now(),gap=now-last;last=now;
    if(gap>3000){seen=now;for(const g of guests.values())g.seen=now} // this phone was asleep: do not blame the others
    for(const[id,g]of guests){g.tokens=Math.min(60,g.tokens+gap*.03);if(now-g.seen>SILENT)drop(id)}
    if(!host&&opened&&now-seen>SILENT)return finish('lost');
    if(!opened||(!dirty&&now-sent<KEEP))return;
    dirty=false;sent=now;
    if(host){const m={t:'all',cards:[...cards].map(([id,c])=>[id,c.card])};for(const g of guests.values())send(g.conn,m)}
    else send(up,{t:'me',card:my});
  },BEAT);
});
}
