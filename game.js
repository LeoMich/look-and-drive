{
const $=i=>document.getElementById(i), cv=$('road'), c=cv.getContext('2d'), cam=$('cam'), cc=cam.getContext('2d'), video=$('video');
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
const calm=matchMedia('(prefers-reduced-motion: reduce)').matches;
const LIB=new URL('vendor/',location.href.split('#')[0]).href; // everything the game runs is hosted with it
let HALF=95, LANE=46;
const FAR=2300; // how far ahead traffic and obstacles appear: out of sight
const CARW=34, CARL=62, MAXLEAN=0.87;   // car size, largest car angle (50 degrees)
const FULL=42, DEAD=5;                            // finger tilt for full lock, and the tilt that still counts as upright

$('how').innerHTML=[[-1,'Look left'],[0,'Look ahead'],[1,'Look right']].map(([a,t])=>
 `<div><svg viewBox="0 0 84 48" aria-hidden="true" style="height:48px">${[21,63].map(x=>`<ellipse cx="${x}" cy="24" rx="18" ry="15" fill="#fff" stroke="#3a1f3d" stroke-width="3"/><circle cx="${x+a*8}" cy="24" r="8" fill="#0b7f79"/><circle cx="${x+a*8}" cy="24" r="4" fill="#3a1f3d"/>`).join('')}</svg>${t}</div>`).join('');

/* ---------- state ---------- */
let mode='menu';            // menu, lobby, load, vcal, calib, check, ready, count, play, pause, over
let input='touch', wanted='eyes', steer=0, target=0, seen=0, seenFor=0, tilt=0, tip=null;
let car, traffic, bits, count=0, nextSpawn, best=0, camX=0, t0=0, before='play';
let sport='car';try{if(localStorage.getItem('finger-drive-sport')==='ski')sport='ski'}catch{}
const ski=()=>sport==='ski', byCamera=()=>input==='eyes'||input==='finger';
const bestKey=()=>'finger-drive-best'+(input==='eyes'||input==='voice'?'-'+input:'')+(ski()?'-ski':'');
function readBest(){best=0;try{best=+localStorage.getItem(bestKey())||0}catch{}}

const roadX=y=>{const k=clamp((y-300)/1600,0,1);return k*k*(3-2*k)*(100*Math.sin(y/470)+58*Math.sin(y/247+1))};
const slope=y=>Math.atan((roadX(y+4)-roadX(y-4))/8);
const rnd=n=>{const s=Math.sin(n*127.1+11.7)*43758.5453;return s-Math.floor(s)};

let trail=[], blocks=[], pads=[], nextBlock=1500, nextPad=2200, boost=0;
function reset(){trail=[];blocks=[];pads=[];nextBlock=1500;nextPad=2200;boost=0;car={x:0,y:0,a:0,v:0,off:0};traffic=[];bits=[];nextSpawn=900;steer=target=0;camX=0}
reset();

/* ---------- interface ---------- */
function say(s){$('msg').hidden=!s;if($('msg').firstChild.textContent!==(s||''))$('msg').firstChild.textContent=s||''}
// buttons: [label, action], the first one is the main one
function panel(title,text,buttons,note){
  $('panel').hidden=false;$('title').textContent=title;$('text').textContent=text;$('how').hidden=mode!=='menu'||!!note?.error;$('sport').hidden=(mode!=='menu'&&(mode!=='lobby'||!room))||!!note?.error;$('friends').hidden=!race||!room||(mode!=='lobby'&&mode!=='over');$('rank').hidden=true;$('entry').hidden=!asking;
  $('btns').replaceChildren(...buttons.map(([label,run],i)=>{const b=document.createElement('button');b.textContent=label;b.id='b'+i;b.onclick=run;
    b.className=(i?'alt':'')+(!i||(i===buttons.length-1&&i%2)?' wide':'');return b}));
  const n=typeof note==='string'?note:'';$('note').textContent=n;$('note').hidden=!n;$('bar').hidden=mode!=='load';
}
const EYES=['Steer with my eyes',()=>startCamera('eyes')], FINGER=['Use a finger',()=>startCamera('finger')], VOICE=['Use my voice',()=>startVoice()], TOUCH=['Play by touch',()=>{stopCamera();input='touch';begin()}], FRIENDS=['Play with friends',()=>friends()];
function menu(){leaveRace();mode='menu';dress();panel('Look and drive',ski()?'Look at where you want to go on the piste, and the skier goes there. Or steer with your voice: high goes left, low goes right.':'Look at where you want to go on the road, and the car goes there. Or steer with your voice: high goes left, low goes right.',[EYES,VOICE,FINGER,TOUCH,FRIENDS],'Picture and sound stay on your device. The first start with the camera downloads about 13 MB.')}
function dress(){document.body.classList.toggle('ski',ski());for(const k of['car','ski'])$('s-'+k).setAttribute('aria-pressed',sport===k);cv.setAttribute('aria-label',ski()?'Ski piste seen from above':'Road seen from above')}
for(const k of['car','ski'])$('s-'+k).onclick=()=>{sport=k;try{localStorage.setItem('finger-drive-sport',k)}catch{}if(race){sportTurn++;dress();put(card());lobby()}else menu()};
let mile=0;
function hud(){const m=Math.floor(car.y/5000);if(m>mile)$('dist').animate?.([{transform:'scale(1)'},{transform:'scale(1.28)'},{transform:'scale(1)'}],{duration:calm?0:420,easing:'ease-out'});mile=m;$('dist').textContent=Math.floor(car.y/10)+' m';$('best').textContent=(ski()?'':Math.round(car.v*.36)+' km/h')+(best?(ski()?'':', ')+'best '+best+' m':'')}
function begin(){wake(race?readyUp:run)}
const recal=()=>wake(calibrate), retune=()=>wake(tune);
function run(){
  $('rank').hidden=!race;
  // Eyes are less exact than a finger: a wider road, wider lanes and a gentler pace.
  HALF=input==='eyes'?128:input==='voice'?110:95;LANE=input==='eyes'?64:input==='voice'?54:46;
  reset();readBest();hud();$('panel').hidden=true;$('hud').hidden=false;
  voiceOn();$('cam').hidden=input==='touch';$('cam').classList.toggle('small',input==='eyes');
  seenFor=0;mode=byCamera()?'ready':'count';count=3;drift=[];
}
function over(){
  const d=Math.floor(car.y/10),record=d>best;
  if(record){best=d;try{localStorage.setItem(bestKey(),d)}catch{}}
  mode='over';say('');$('hud').hidden=$('cam').hidden=true;stopCamera(); // nothing is filmed or heard between runs
  if(race){state='over';last={r:round,d};put(card())}
  setTimeout(()=>{if(mode!=='over')return;if(race)return lobby();
    panel(d+' m',record?'That is your longest run yet.':'Your best is '+best+' m.',[['Go again',begin],
      ...(input==='eyes'?[['Calibrate',recal]]:input==='voice'?[['Calibrate',retune]]:[]),HOME])},700);
}
function pause(){
  if(['calib','vcal','play','count','ready'].includes(mode)){stopCamera();$('cam').hidden=true}
  if(mode==='calib'||mode==='vcal')return mode='check',$('hud').hidden=true,say(''),panel('Calibration stopped','Start it again when you are ready.',[['Calibrate',input==='voice'?retune:recal],HOME]);
  if(!['play','count','ready'].includes(mode))return;
  before=mode;mode='pause';say('');
  if(race)return panel('Paused','The others keep going. You are at '+Math.floor(car.y/10)+' m.',[['Keep going',resume],['Leave the race',HOME[1]]]);
  panel('Paused','You are at '+Math.floor(car.y/10)+' m.',[['Keep going',resume],['Start over',begin],...(input==='eyes'?[['Calibrate',recal]]:input==='voice'?[['Calibrate',retune]]:[]),HOME]);
}
const HOME=['Menu',()=>{stopCamera();$('hud').hidden=$('cam').hidden=true;input='touch';HALF=95;LANE=46;reset();menu()}];
function resume(){wake(goOn)}
function goOn(){voiceOn();$('rank').hidden=!race;$('cam').hidden=input==='touch';lastFrame=-1;$('panel').hidden=true;mode=byCamera()?'ready':'count';count=3;seenFor=0;drift=[]}
$('pause').onclick=pause;
document.addEventListener('visibilitychange',()=>{if(document.hidden)pause()});
/* ---------- camera and tracking ---------- */
let stream=null, tracker=null, wasm=null; const loading={};
let lastFrame=-1, lastRun=0;
function stopCamera(){stopVoice();stream?.getTracks().forEach(t=>t.stop());stream=null;video.srcObject=null}
async function bytes(url,step){
  const r=await fetch(url);if(!r.ok)throw Error(url+' '+r.status);
  const rd=r.body.getReader(),parts=[];let n=0;
  for(;;){const{done,value}=await rd.read();if(done)break;parts.push(value);n+=value.length;step(value.length)}
  const out=new Uint8Array(n);let o=0;for(const p of parts){out.set(p,o);o+=p.length}return out;
}
function script(src){return new Promise((ok,no)=>{const s=document.createElement('script');s.src=src;s.onload=ok;s.onerror=()=>no(Error('Could not load '+src));document.head.append(s)})}
const ENGINE=9423986, MODEL={eyes:['face.task',3758596],finger:['hand.task',7819105]};
async function loadTracker(kind){
  const [file,size]=MODEL[kind],total=size+(wasm?0:ENGINE);let got=0;
  const step=n=>{got+=n;const p=clamp(got/total,0,1);$('bar').firstChild.style.width=p*100+'%';
    if(mode==='load')$('text').textContent=p<.995?'Loading tracking: '+(got/1e6).toFixed(1)+' of '+(total/1e6).toFixed(0)+' MB':'Starting tracking…'};
  const [lib,,engine,model]=await Promise.all([import(LIB+'vision_bundle.mjs'),script(LIB+'vision_wasm_internal.js'),wasm||bytes(LIB+'vision.wasm',step),bytes(LIB+file,step)]);
  wasm=engine;
  // Hand the downloaded engine over directly, so that it is not fetched twice.
  const make=self.ModuleFactory;self.ModuleFactory=m=>make(Object.assign(m||{},{wasmBinary:engine}));
  const base={baseOptions:{modelAssetBuffer:model,delegate:'CPU'},runningMode:'VIDEO'},set={wasmBinaryPath:LIB+'vision.wasm'};
  return kind==='eyes'?lib.FaceLandmarker.createFromOptions(set,{...base,numFaces:1,outputFacialTransformationMatrixes:true})
    :lib.HandLandmarker.createFromOptions(set,{...base,numHands:1});
}
// True once the camera runs; false if the player went elsewhere meanwhile.
async function openCamera(kind){
  if(!navigator.mediaDevices?.getUserMedia)throw Object.assign(Error(),{name:'NotAllowedError'});
  if(!stream?.active){
    // Eyes need more pixels than a hand does.
    const [w,h]=kind==='eyes'?[1280,720]:[480,360];
    const s=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:'user',width:{ideal:w},height:{ideal:h},frameRate:{ideal:30}}});
    if(mode!=='load'||wanted!==kind){s.getTracks().forEach(t=>t.stop());return false}
    stream=s;
  }
  video.srcObject=stream;await video.play();lastFrame=-1;
  return mode==='load'&&wanted===kind;
}
// The camera or microphone is off between runs: switch it back on, then go on.
async function wake(then){
  if(input==='touch'||(byCamera()?stream?.active:mic))return then();
  const kind=input;wanted=kind;mode='load';
  panel('One moment',kind==='voice'?'Starting the microphone…':'Starting the camera…',[HOME]);$('bar').hidden=true;
  try{if(await(kind==='voice'?openMic():openCamera(kind)))then()}
  catch(e){console.error(e);if(mode!=='load'||wanted!==kind)return;stopCamera();mode='menu';(kind==='voice'?micTrouble:cameraTrouble)(e,kind)}
}
function cameraTrouble(e,kind){
  const n=e?.name,x={error:1},again=['Try again',()=>startCamera(kind)];
  if(n==='NotAllowedError')panel('Camera is off','Allow the camera for this site in your browser, then try again. If you opened the link inside another app, such as Instagram or Messenger, open it in Safari or Chrome instead.',[again,TOUCH],x);
  else if(n==='NotFoundError'||n==='NotReadableError')panel('No camera found','Another app may be using it, or this device has none.',[again,TOUCH],x);
  else{delete loading[kind];panel('Tracking did not load','Check your connection and try again.',[again,kind==='eyes'?FINGER:EYES,TOUCH],x)}
}
async function startCamera(kind){
  if(mode==='load')return;
  wanted=kind;$('hud').hidden=true;mode='load';
  panel('Getting ready','Allow the camera when your browser asks.',[TOUCH]);
  try{
    if(input!==kind)stopCamera();
    if(!await openCamera(kind))return;
    const t=await (loading[kind]??=loadTracker(kind));
    if(mode!=='load'||wanted!==kind)return;
    tracker=t;input=kind;lastFrame=-1;
    if(kind==='eyes')calibrate();else begin();
  }catch(e){
    console.error(e);if(mode!=='load')return;
    stopCamera();mode='menu';cameraTrouble(e,kind);
  }
}

/* ---------- where the eyes look ----------
   Two numbers per frame, both in centimetres to the player's right:
   head = where the nose points on the screen, eye = how far the irises add to that.
   Calibration turns them into a screen position: x = ph*head + pe*eye + c. */
let fit=null, gaze=null, recent=[], drift=[], dots=null, dot=0, dotT=0, picked=[], medians=[], quality='', calW=0;
const median=a=>[...a].sort((x,y)=>x-y)[a.length>>1];
function readEyes(f,m,w,h){
  const p=i=>({x:f[i].x*w,y:f[i].y*h}),gap=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  let off=0,open=0;
  for(const[iris,l,r,top,bot]of[[468,33,133,159,145],[473,362,263,386,374]]){
    const i=p(iris),a=p(l),b=p(r),len=gap(a,b);
    off+=((i.x-(a.x+b.x)/2)*(b.x-a.x)+(i.y-(a.y+b.y)/2)*(b.y-a.y))/(len*len)/2;
    open+=gap(p(top),p(bot))/len/2;
  }
  if(open<.12)return null; // a blink
  const away=-m[14];       // distance to the camera
  // 2.5 = eye opening width over eyeball radius. Signs flip because the raw picture is not mirrored.
  return{head:-(m[12]+away*m[8]/m[10]),eye:-away*2.5*off};
}
// Least squares on the dots, held near the physical guess where the dots say little (such as a head kept still).
function solve(pts,prior){
  const mean=k=>pts.reduce((s,q)=>s+q[k],0)/pts.length,mh=mean('head'),me=mean('eye'),mx=mean('x'),z=.02*pts.length;
  let hh=z,ee=z,he=0,bh=0,be=0;
  for(const q of pts){const a=q.head-mh,b=q.eye-me,d=q.x-mx-prior*(a+b);hh+=a*a;ee+=b*b;he+=a*b;bh+=a*d;be+=b*d}
  const det=hh*ee-he*he,ph=prior+(bh*ee-be*he)/det,pe=prior+(be*hh-bh*he)/det;
  return{ph,pe,c:mx-ph*mh-pe*me};
}
const place=(k,q)=>k.ph*q.head+k.pe*q.eye+k.c;
function calibrate(){
  mode='calib';fit=null;gaze=null;recent=[];medians=[];picked=[];dot=0;dotT=0;calW=W;
  const e=Math.max(28,W/2-420);dots=[W/2,e,W-e,W*.5+(e-W/2)*.5,W*.5-(e-W/2)*.5,W/2];
  $('panel').hidden=true;$('hud').hidden=true;$('cam').hidden=false;$('cam').classList.remove('small');
}
function finishCalibration(){
  const prior=matchMedia('(pointer:coarse)').matches?63:38; // screen pixels per centimetre
  fit=solve(medians,prior);
  // Honest error: predict each dot from the other dots.
  const err=Math.sqrt(medians.reduce((s,q,i)=>s+(place(solve(medians.filter((_,j)=>j!==i),prior),q)-q.x)**2,0)/medians.length)/(64*S);
  quality=fit.pe<prior*.2||err>1.2?'poor':err>.6?'fair':'good';
  mode='check';recent=[];gaze=null;
  const again=['Calibrate again',recal],go=['Start',begin];
  if(quality==='poor')panel('Not precise enough','Bring the phone a little closer, face a light, keep your head still, and look right at each dot.',[again,['Start anyway',begin],FINGER]);
  else panel(quality==='good'?'Ready to go':'Good enough to go','Look left and right: the teal band should follow your eyes. If it is off, calibrate again.',[go,again]);
}
function eyesFrame(res,now){
  const f=res.faceLandmarks?.[0],m=res.facialTransformationMatrixes?.[0]?.data;
  if(!f||!m)return;
  const q=readEyes(f,m,video.videoWidth,video.videoHeight);
  tip=f;if(!q)return;
  seen=now;onEyes(q);
}
function onEyes(q){
  if(mode==='calib'){if(dotT>.7)picked.push(q);return}
  if(!fit)return;
  recent.push(place(fit,q));if(recent.length>5)recent.shift();
  const x=median(recent);
  // Steady while the eyes rest, quick when they jump.
  gaze=gaze===null?x:gaze+(x-gaze)*clamp(.12+Math.abs(x-gaze)/(W*.45),0,.7);
  if(mode==='count')drift.push(x);
}
function track(now){
  if(!stream||!tracker||!byCamera()||!['calib','check','ready','count','play'].includes(mode))return;
  if(video.readyState<2||video.currentTime===lastFrame||now-lastRun<(input==='eyes'?30:40))return;
  lastFrame=video.currentTime;lastRun=now;tip=null;
  const w=video.videoWidth,h=video.videoHeight,res=tracker.detectForVideo(video,now);
  if(input==='eyes')eyesFrame(res,now);
  const hand=res.landmarks?.[0];
  if(hand){
    const p=i=>({x:hand[i].x*w,y:hand[i].y*h}),a=p(5),b=p(8),wr=p(0);
    const len=Math.hypot(b.x-a.x,b.y-a.y),palm=Math.hypot(a.x-wr.x,a.y-wr.y);
    // The raw picture is not mirrored: your right is its left, hence a.x-b.x.
    const deg=Math.atan2(a.x-b.x,a.y-b.y)*180/Math.PI;
    if(len>palm*.45&&Math.abs(deg)<100){
      tilt=deg;tip={a,b};seen=now;
      target=Math.sign(deg)*clamp((Math.abs(deg)-DEAD)/(FULL-DEAD),0,1);
    }
  }
  const s=Math.min(w,h),k=208/s,ox=(w-s)/2,oy=(h-s)/2;
  cc.save();cc.translate(208,0);cc.scale(-1,1);
  cc.beginPath();cc.roundRect(0,0,208,208,34);cc.clip();
  cc.drawImage(video,ox,oy,s,s,0,0,208,208);
  if(tip&&input==='eyes'){for(const i of[468,473])for(const[rad,col]of[[9,'#fff3e6'],[6,'#0b7f79']]){cc.fillStyle=col;cc.beginPath();cc.arc((tip[i].x*w-ox)*k,(tip[i].y*h-oy)*k,rad,0,7);cc.fill()}}
  else if(tip){cc.lineCap='round';for(const[col,lw]of[['#fff3e6',20],['#0b7f79',11]]){cc.strokeStyle=col;cc.lineWidth=lw;cc.beginPath();cc.moveTo((tip.a.x-ox)*k,(tip.a.y-oy)*k);cc.lineTo((tip.b.x-ox)*k,(tip.b.y-oy)*k);cc.stroke()}}
  cc.restore();
}

/* ---------- voice: a high note goes left, a low note goes right ---------- */
let mic=null, audio=null, ear=null, wave=null, note=null, notes=[], heard=0, range=null, vstep=0, held=[], waited=0;
function stopVoice(){mic?.getTracks().forEach(t=>t.stop());mic=null;audio?.close().catch(()=>{});audio=ear=null;note=null}
function voiceOn(){if(input==='voice')audio?.resume().catch(()=>{})}
async function startVoice(){
  if(mode==='load')return;
  stopCamera();wanted='voice';$('hud').hidden=$('cam').hidden=true;mode='load';
  panel('Getting ready','Allow the microphone when your browser asks.',[TOUCH]);$('bar').hidden=true;
  try{if(await openMic()){input='voice';tune()}}
  catch(e){console.error(e);if(mode!=='load'||wanted!=='voice')return;stopCamera();mode='menu';micTrouble(e)}
}
async function openMic(){
  const ctx=new(self.AudioContext||self.webkitAudioContext)();ctx.resume().catch(()=>{}); // must start inside the tap
  try{
    if(!navigator.mediaDevices?.getUserMedia)throw Object.assign(Error(),{name:'NotAllowedError'});
    // Phone-call clean-up would bend or mute held notes, so it is off.
    const m=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false}});
    if(mode!=='load'||wanted!=='voice'){m.getTracks().forEach(t=>t.stop());ctx.close();return false}
    mic=m;audio=ctx;ear=ctx.createAnalyser();ear.fftSize=2048;wave=new Float32Array(2048);ctx.createMediaStreamSource(m).connect(ear);
    return true;
  }catch(e){ctx.close().catch(()=>{});throw e}
}
function micTrouble(e){
  const off=e?.name==='NotAllowedError';
  panel(off?'Microphone is off':'No microphone found',off?'Allow the microphone for this site in your browser, then try again. If you opened the link inside another app, open it in Safari or Chrome instead.':'Another app may be using it, or this device has none.',[['Try again',startVoice],EYES,TOUCH],{error:1});
}
// Pitch by normalised autocorrelation, in semitones above A4 (440 Hz); null when nobody is singing.
function pitch(buf,rate){
  const n=buf.length>>1,a=new Float32Array(n);let e=0;
  for(let i=0;i<n;i++){a[i]=(buf[2*i]+buf[2*i+1])/2;e+=a[i]*a[i]}
  if(Math.sqrt(e/n)<.008)return null;
  rate/=2;const lo=Math.floor(rate/1100),hi=Math.min(Math.ceil(rate/70),n>>1),v=new Float32Array(hi+2);
  for(let l=1;l<hi+2;l++){let ac=0,p=0;for(let i=0;i<n-l;i++){ac+=a[i]*a[i+l];p+=a[i]*a[i]+a[i+l]*a[i+l]}v[l]=p?2*ac/p:0}
  let l=1;while(l<hi&&v[l]>0)l++;           // leave the peak at zero lag
  let top=0;for(let i=Math.max(l,lo);i<=hi;i++)top=Math.max(top,v[i]);
  if(top<.8)return null;
  for(let i=Math.max(l,lo,2);i<=hi;i++)if(v[i]>top*.92&&v[i]>=v[i-1]&&v[i]>=v[i+1]){
    const d=(v[i-1]-v[i+1])/(2*(v[i-1]-2*v[i]+v[i+1])||1);
    return 12*Math.log2(rate/(i+d)/440);
  }
  return null;
}
function tune(){
  mode='vcal';range=null;vstep=0;held=[];waited=0;notes=[];note=null;reset();voiceOn();
  $('panel').hidden=true;$('hud').hidden=$('cam').hidden=true;
}
function listen(now){
  if(!ear||input!=='voice'||!['vcal','check','count','play'].includes(mode)||now-lastRun<25)return;
  lastRun=now;ear.getFloatTimeDomainData(wave);
  const p=pitch(wave,audio.sampleRate);
  if(p!==null){notes.push(p);if(notes.length>3)notes.shift();if(notes.length===3)note=median(notes);heard=now}
  else if(now-heard>130){notes=[];note=null}
  // Silence, or a note in the middle, follows the road.
  if(range&&note!==null){const v=(range.mid-note)/range.half;target=Math.sign(v)*clamp((Math.abs(v)-.2)/.6,0,1)}
  else target=0;
  if(mode==='count'||mode==='play'){cc.clearRect(0,0,208,208);cc.fillStyle='#3a1f3d';cc.fillRect(0,0,208,208);meter(cc,104,112,150,26,40)}
}
function tuning(dt){
  say(vstep?(waited>5?'Lower':'Now hold a low note'):waited<0?'Try a higher note':'Hold a high note');
  waited+=dt;
  if(note===null){held=[];return}
  if(vstep&&note>range.hi-5){held=[];if(waited>9){vstep=0;waited=-3;range=null}return}
  if(held.length&&Math.abs(median(held)-note)>3)held=[];
  held.push(note);
  if(held.length<45)return;
  const m=median(held);held=[];waited=0;
  if(!vstep){range={hi:m};vstep=1;return}
  range={hi:range.hi,lo:m,mid:(range.hi+m)/2,half:(range.hi-m)/2};
  mode='check';say('');panel('High left, low right','Try both notes and watch the dot. Silence or a middle note follows the '+(ski()?'piste':'road')+', so you can breathe.',[['Start',begin],['Calibrate again',retune]]);
}
function meter(g,x,y,w,r,fs){
  g.fillStyle=g===cc?'#fff3e6':'#e9cfc0';g.beginPath();g.roundRect(x-w/2-r*.35,y-r*.35,w+r*.7,r*.7,r*.35);g.fill();
  g.fillStyle=g===cc?'#fff3e6':'#3a1f3d';g.font=`700 ${fs}px Lexend,system-ui,sans-serif`;g.textBaseline='middle';
  g.textAlign='left';g.fillText(g===cc?'\u2191':'High',x-w/2-r*.35,y-r-fs*.6);g.textAlign='right';g.fillText(g===cc?'\u2193':'Low',x+w/2+r*.35,y-r-fs*.6);
  const v=range?.mid===undefined||note===null?0:clamp((range.mid-note)/range.half,-1.15,1.15)/1.15;
  g.fillStyle=note===null?'#b99aa8':'#14b8ac';g.beginPath();g.arc(x+v*w/2,y,r,0,7);g.fill();
}

/* ---------- touch and keys ---------- */
let grab=null;const keys={};
cv.onpointerdown=e=>{if(input==='touch'){grab=e.clientX;cv.setPointerCapture(e.pointerId)}};
cv.onpointermove=e=>{if(grab!==null)target=clamp((e.clientX-grab)/80,-1,1)};
cv.onpointerup=cv.onpointercancel=()=>{grab=null;if(input==='touch')target=0};
addEventListener('keydown',e=>{keys[e.key]=1;if(e.target.tagName==='INPUT')return;if(e.key==='Escape'||e.key==='p')pause();if(input==='touch')arrows()});
addEventListener('keyup',e=>{keys[e.key]=0;if(input==='touch'&&e.key.startsWith('Arrow'))arrows()});
function arrows(){if(grab===null)target=(keys.ArrowRight?.7:0)-(keys.ArrowLeft?.7:0)}

/* ---------- simulation ---------- */
function update(dt,now){
  const lost=byCamera()&&now-seen>(input==='eyes'?900:600);
  if(mode==='vcal')return tuning(dt);
  if(mode==='calib'){
    if(Math.abs(W-calW)>1)return calibrate();
    say(lost?'Hold the phone in front of your face':dot===0&&dotT<.7?'Look at the dot':'');
    if(lost)return void(dotT=0,picked=[]);
    dotT+=dt;
    if(dotT>1.5&&picked.length>=8){
      medians.push({head:median(picked.map(q=>q.head)),eye:median(picked.map(q=>q.eye)),x:dots[dot]});
      picked=[];dotT=0;if(++dot===dots.length){say('');finishCalibration()}
    }
    return;
  }
  if(mode==='check')return;
  if(mode==='ready'){
    seenFor=lost?0:seenFor+dt;say(input==='eyes'?'Look at the screen':'Raise one finger');
    if(seenFor>.6){mode='count';count=3;drift=[]}
    return;
  }
  if(mode==='count'){
    count-=dt;say(count>0?String(Math.ceil(count)):'');
    if(count<=0){
      // The player has been looking at the number in the middle: use it to cancel any drift since calibration.
      if(input==='eyes'&&drift.length>8){const d=clamp(W/2-median(drift),-W*.3,W*.3);fit.c+=d;gaze+=d;recent=recent.map(x=>x+d)}
      mode='play';say('');
    }
  }
  if(mode==='menu'||mode==='load'||mode==='lobby'){ // the car drives itself behind the menu
    if(calm)return;
    car.y+=150*dt;car.x=roadX(car.y)+LANE;car.a=slope(car.y);
  }else if(mode==='play'||mode==='count'){
    if(lost)target=0;
    else if(input==='eyes'&&mode==='play'&&gaze!==null){
      // Drive to the spot being looked at, a little ahead of the car, with a gentle pull to the middle of that lane.
      const ahead=Math.max(190,car.v*.55),mid=roadX(car.y+ahead);let rel=camX+(view?view.groundX(gaze,ahead):(gaze-W/2)/S)-mid;
      if(Math.abs(rel)<HALF+15)rel+=(Math.sign(rel)*LANE-rel)*.45;
      target=clamp(Math.atan((mid+rel-car.x)/ahead)/MAXLEAN,-1,1);
    }
    steer+=(target-steer)*(1-Math.exp(-dt*11));
    car.a=input==='voice'?slope(car.y)+steer*.55:steer*MAXLEAN;
    if(mode==='count')return;
    car.off=Math.abs(car.x-roadX(car.y))-HALF;
    let want=input==='eyes'?Math.min(400,200+car.y/100):input==='voice'?Math.min(420,220+car.y/90):Math.min(500,250+car.y/75);
    if(!ski())want=input==='eyes'?Math.min(600,200+car.y/60):input==='voice'?Math.min(650,220+car.y/50):Math.min(800,250+car.y/40);
    const pace=want;boost=Math.max(0,boost-dt);if(boost>.5)want*=1.5; // the last half second is protection while slowing down
    if(car.off>0)want*=.45;
    if(lost)want=60;
    say(lost?(input==='eyes'?'Look at the screen':'Show your finger'):'');
    car.v+=(want-car.v)*(1-Math.exp(-dt*(want<car.v||boost>.5?4:1.6)));
    car.x+=Math.sin(car.a)*car.v*dt;car.y+=Math.cos(car.a)*car.v*dt;
    if(!lost)while(nextSpawn<car.y+FAR){traffic.push({y:nextSpawn,side:laneFor(nextSpawn),hue:Math.floor(rnd(nextSpawn+5)*3)});nextSpawn+=(input==='eyes'?200:input==='voice'?140:0)+Math.max(300,520-car.y/90,ski()?0:pace*.75)+rnd(nextSpawn+9)*220}
    if(!ski()&&!lost)furnish(pace);
    for(const o of traffic){
      if(!lost)o.y+=85*dt;
      o.x=roadX(o.y)+o.side*LANE;o.a=slope(o.y);
      if(o.fly){o.fly+=dt;o.x+=o.dir*o.fly*520;o.a+=o.dir*o.fly*9;continue}
      if(Math.abs(o.x-car.x)<(ski()?26:CARW-3)&&Math.abs(o.y-car.y)<(ski()?42:CARL-5)){if(!boost)return crash();smash(o)}
    }
    nextSpawn+=lost?0:85*dt;
    for(const o of blocks){
      if(o.fly){o.fly+=dt;o.x+=o.dir*520*dt;o.a+=o.dir*9*dt;continue}
      if(Math.abs(o.x-car.x)<38&&Math.abs(o.y-car.y)<CARL/2+9){if(!boost)return crash();smash(o)}
    }
    for(const p of pads)if(!p.used&&Math.abs(p.x-car.x)<44&&Math.abs(p.y-car.y)<50){p.used=1;boost=3;view?.kick(.4)}
    blocks=blocks.filter(o=>o.y>car.y-400);pads=pads.filter(o=>o.y>car.y-400);
    traffic=traffic.filter(o=>o.y>car.y-400);
    for(const s of scenery(car.y-60,car.y+60))if(Math.hypot(s.x-car.x,s.y-car.y)<s.r*.7+(ski()?11:CARW*.45))return crash();
    hud();
  }
  if(ski()&&car.y-(trail.at(-1)?.y??-99)>7){trail.push({x:car.x,y:car.y,a:car.a});if(trail.length>90)trail.shift()}
  follow(dt);
  for(const b of bits){b.x+=b.vx*dt;b.y+=b.vy*dt;b.t-=dt}
  bits=bits.filter(b=>b.t>0);
}
// Where the player will catch a car that is now at y, since traffic moves too.
const meet=y=>{const v=Math.max(200,car.v);return car.y+(y-car.y)*v/(v-85)};
// Road needed to clear one thing, react, and change lane before the next; eyes and voice turn less sharply.
const gapFor=()=>(input==='eyes'?360:input==='voice'?310:250)+Math.max(200,car.v)*.45;
// Never let a car and an obstacle close both lanes at once.
function laneFor(y){const b=blocks.find(b=>Math.abs(meet(y)-b.y)<gapFor());return b?b.side:rnd(y)<.5?-1:1}
// In the obstacle's own lane, a car must be caught before the obstacle, or it would drive through it.
const fair=(y,side)=>traffic.every(o=>{const m=meet(o.y);return o.fly||(o.side===side?m<y-20||o.y>y:Math.abs(m-y)>gapFor())});
function furnish(pace){
  // Speed may have changed since an obstacle was placed: while it is still out of sight, drop it if it became unfair.
  const sight=car.y+(view?1400:H*.74/S+60);blocks=blocks.filter(b=>b.y<sight||fair(b.y,b.side));
  const y=car.y+FAR-20;
  if(y>nextBlock){
    const pick=rnd(y)<.5?-1:1,side=fair(y,pick)?pick:fair(y,-pick)?-pick:0;
    if(side&&pads.every(p=>Math.abs(p.y-y)>240)){
      blocks.push({x:roadX(y)+side*LANE,y,a:slope(y),side,kind:Math.floor(rnd(y+3)*3)});
      nextBlock=y+Math.max(900,1700-car.y/40)*(.7+rnd(y+7)*.7)+pace*.5;
    }
  }
  if(y>nextPad&&blocks.every(b=>Math.abs(b.y-y)>240)){
    const side=rnd(y+1)<.5?-1:1;pads.push({x:roadX(y)+side*LANE,y,a:slope(y)});nextPad=y+3000+rnd(y+2)*2500;
  }
}
function burst(x,y,n){for(let i=0;i<n;i++){const a=i/n*6.28;bits.push({x,y,vx:Math.cos(a)*(60+rnd(i)*160),vy:Math.sin(a)*(60+rnd(i+40)*160)+car.v*.6,t:.3+rnd(i+80)*.3,r:3+rnd(i+20)*6})}}
function smash(o){view?.kick(.45);o.fly=.001;o.dir=o.x<car.x?-1:1;burst(o.x,o.y,10)}
function follow(dt){const aim=car.x*.65+roadX(car.y+140)*.35;camX+=(aim-camX)*(1-Math.exp(-dt*7.5))}
function crash(){
  view?.kick(1);
  for(let i=0;i<18;i++){const a=i/18*6.28;bits.push({x:car.x,y:car.y+20,vx:Math.cos(a)*(60+rnd(i)*160),vy:Math.sin(a)*(60+rnd(i+40)*160),t:.4+rnd(i+80)*.4,r:4+rnd(i+20)*9})}
  over();
}
// Cacti and rocks have fixed places, so the same stretch always looks the same.
function scenery(y0,y1){
  const out=[];
  for(let i=Math.floor(y0/70);i<=Math.ceil(y1/70);i++)for(const side of[-1,1]){
    const n=i*2+(side+1)/2,y=i*70+rnd(n)*40;
    if(rnd(n+.3)<.3)continue;
    out.push({x:roadX(y)+side*(HALF+62+rnd(n+.6)*260),y,r:15+rnd(n+.9)*13,rock:rnd(n+.45)<.4});
  }
  return out;
}

/* ---------- friends: a live race ----------
   Each page shares only its own card (name, state, distance) with the players in the same private room (see net.js);
   it is display data from other people, so it is checked and shown as text.
   state: lobby, ready, race, over. A race starts when all are ready, or when one of the ready players says so. */
let room=null, race=false, state='lobby', round=0, last={r:0,d:0}, sportTurn=0, players=[], shown='', lastPut=0, lastRank=0, asking=false, trip=0;
const ghosts=new Map(), PAINT=['#14b8ac','#ff5fa2','#3f7bff','#7cc242','#ff8a2a','#b06bff'];
let nick='';try{nick=localStorage.getItem('finger-drive-name')||''}catch{}
$('nick').value=nick;
$('nick').oninput=()=>{nick=$('nick').value.trim().slice(0,12);try{localStorage.setItem('finger-drive-name',nick)}catch{}put({name:nick})};
const put=o=>{if(race)room?.presence(o).catch(()=>{})};
const card=()=>({game:1,name:nick,st:state,r:round,lr:last.r,ld:last.d,sport,turn:sportTurn,y:Math.round(car.y),o:0,a:0,v:0});
const num=(v,a,b)=>Number.isFinite(v)?clamp(v,a,b):0;
function read(peers){
  return peers.filter(p=>p.kind==='viewer'&&p.presence?.game===1).sort((a,b)=>a.peer<b.peer?-1:1).map((p,i)=>{const q=p.presence;return{
    peer:p.peer,me:p.sameTab,name:(typeof q.name==='string'&&q.name.trim().slice(0,12))||'Player '+(i+1),color:PAINT[i%PAINT.length],at:p.updatedAt,
    st:['ready','race','over'].includes(q.st)?q.st:'lobby',r:num(q.r,0,1e6),lr:num(q.lr,0,1e6),ld:num(q.ld,0,1e7),
    sport:q.sport==='ski'?'ski':'car',turn:num(q.turn,0,1e6),y:num(q.y,0,1e8),o:num(q.o,-8,8),a:num(q.a,-2,2),v:num(q.v,0,1500)}});
}
function friends(){
  reset();race=true;asking=true;state='lobby';round=0;last={r:0,d:0};mode='lobby';shown='';$('hud').hidden=$('cam').hidden=true;
  panel('Play with friends','Create a game and invite up to 7 friends, or type the code you were given.',[['Create a game',()=>connect(roomCode(),true)],['Join',()=>{const c=cleanCode($('code').value);if(c.length===6)connect(c,false);else $('code').focus()}],HOME]);
}
$('code').onkeydown=e=>{if(e.key==='Enter')$('b1')?.click()};
const WHY={missing:['No game with this code','Check the code, and ask your friend to keep the game open on their screen.'],full:['This game is full','A game holds 8 players.'],
  network:['Could not connect','Check your connection. Some work, school or mobile networks block direct links between phones.'],
  ended:['The game has ended','The friend who created it has left.'],lost:['Connection lost','Your friend may have closed the page or lost their network.']};
async function connect(code,host,tries=0){
  const t=++trip;asking=false;race=true;mode='lobby';
  panel(host?'Creating the game':'Joining the game','Connecting…',[HOME]);
  try{
    if(!self.Peer)await script(LIB+'peerjs.min.js');
    const got=await openRoom(code,host);
    if(t!==trip||!race)return got.close();
    room=got;$('mycode').textContent=code;shown='';
    put(card());room.onPeers(ch=>sync(ch.peers),why=>{if(room===got){room=null;offline(why,code)}});sync(room.peers());
  }catch(e){
    if(t!==trip)return;
    if(e.code==='taken'&&tries<3)return connect(roomCode(),true,tries+1);
    console.error(e);offline(e.code,host?null:code);
  }
}
$('invite').onclick=async()=>{
  const url=location.href.split('#')[0]+'#'+room?.code,b=$('invite');
  if(navigator.share&&matchMedia('(pointer:coarse)').matches){try{await navigator.share({title:'Look and drive',text:'Race me! Game code '+room.code,url});return}catch(e){if(e.name==='AbortError')return}}
  try{await navigator.clipboard.writeText(url);b.textContent='Copied'}catch{b.textContent=room?.code||'Invite'}
  setTimeout(()=>b.textContent='Invite',1800);
};
function offline(why,code){
  const busy=['play','count','ready','pause'].includes(mode);leaveRace();
  if(busy)return; // finish the run alone
  stopCamera();mode='menu';const[title,text]=WHY[why]||WHY.network;
  panel(title,text,[['Try again',()=>code?connect(code,false):friends()],HOME],{error:1});
}
function leaveRace(){
  if(!race)return;
  trip++;room?.close();room=null;asking=false;race=false;
  if(location.hash)history.replaceState(null,'',location.href.split('#')[0]);state='lobby';players=[];ghosts.clear();$('rank').hidden=true;
}
function readyUp(){
  round=1+Math.max(round,...players.filter(p=>p.st==='race'||p.st==='over').map(p=>p.r));
  if(last.r===0&&!players.some(p=>p.st!=='lobby'&&!p.me))round=1;
  state='ready';mode='lobby';reset();$('hud').hidden=$('cam').hidden=true;say('');shown='';
  put(card());if(room)sync(room.peers());
}
function go(){state='race';shown='';ghosts.clear();run();mode='count';count=3.4;put(card());ranking()}
function sync(peers){
  if(!race)return;
  players=read(peers);
  if(['lobby','over'].includes(mode)){ // the latest choice of car or ski counts for all
    const top=players.reduce((a,p)=>!a||p.turn>a.turn?p:a,null);
    if(top&&!top.me&&top.turn>=sportTurn&&(top.sport!==sport||top.turn!==sportTurn)){sport=top.sport;sportTurn=top.turn;dress();put({sport,turn:sportTurn})}
  }
  if(state==='ready'&&mode==='lobby'){
    const ready=players.filter(p=>p.st==='ready'),most=Math.max(round,...ready.map(p=>p.r));
    if(most>round){round=most;put({r:round})}
    if(players.some(p=>!p.me&&(p.st==='race'||p.st==='over')&&p.r===round))return go();
    if(players.length>1&&ready.length===players.length&&ready.every(p=>p.r===round))return go();
  }
  if(mode==='lobby'||(mode==='over'&&!$('panel').hidden))lobby();
}
const rows=(el,list)=>el.replaceChildren(...list.map(([color,name,right])=>{const li=document.createElement('li'),i=document.createElement('i'),b=document.createElement('b'),t=document.createElement('span');
  i.style.background=color;b.textContent=name;t.textContent=right;li.append(i,b,t);return li}));
const label=p=>p.name+(p.me?' (you)':'');
const metres=p=>p.me&&state==='race'?Math.floor(car.y/10):p.st==='race'&&p.r===round?Math.floor(p.y/10):p.lr===round?p.ld:null;
function lobby(){
  if(!room)return;
  const change=['Change controls',()=>{state='lobby';mode='lobby';shown='';stopCamera();put(card());lobby()}];
  const ready=players.filter(p=>p.st==='ready').length,alone=players.length<2,racing=players.some(p=>p.st==='race');
  let title,text,buttons;
  if(state==='over'){
    const done=players.filter(p=>metres(p)!==null).sort((a,b)=>metres(b)-metres(a)),going=done.some(p=>p.st==='race'&&p.r===round),w=done[0];
    title=going||!w||done.length<2?last.d+' m':w.me?'You win!':w.name+' wins';
    text=going?'Others are still going…':'The farthest one wins.';buttons=[['Ready for the next race',begin],change,HOME];
  }else if(state==='ready'){
    title='You are ready';
    text=alone?'Waiting for a friend to join. Tap Invite to send them the link.':racing?'A race is on. You join the next one.':'The race starts when everyone is ready.';
    buttons=[...(ready>1?[['Start now',go]]:[]),change,HOME];
  }else{
    title='Play with friends';text='Everyone starts together, and the farthest one wins. Choose how you steer to get ready.';buttons=[EYES,VOICE,FINGER,TOUCH,HOME];
  }
  // Rebuild the buttons only when they change, so that a tap is never lost.
  const key=[title,text,sport,...buttons.map(b=>b[0])].join('|');
  if(key!==shown||$('panel').hidden){shown=key;panel(title,text,buttons)}
  const list=state==='over'?[...players].sort((a,b)=>(metres(b)??-1)-(metres(a)??-1)):players;
  rows($('who'),list.slice(0,6).map(p=>[p.color,label(p),state==='over'&&metres(p)!==null?metres(p)+' m'+(p.st==='race'&&p.r===round?'…':''):{ready:'ready',race:'racing',over:'finished',lobby:'choosing'}[p.st]]));
}
function ranking(){
  const list=players.filter(p=>metres(p)!==null).sort((a,b)=>metres(b)-metres(a));
  rows($('rank'),list.slice(0,5).map(p=>[p.color,p.me?'You':p.name,metres(p)+' m'+(!p.me&&p.st!=='race'?' out':'')]));
}
function raceTick(now,dt){
  if(!race||state!=='race')return;
  if(now-lastPut>80){lastPut=now;put({y:Math.round(car.y),o:+((car.x-roadX(car.y))/LANE).toFixed(2),a:+(car.a-slope(car.y)).toFixed(2),v:mode==='play'?Math.round(car.v):0})}
  if(now-lastRank>250){lastRank=now;if(!$('rank').hidden)ranking()}
  for(const p of players){
    if(p.me||p.st!=='race'||p.r!==round){ghosts.delete(p.peer);continue}
    const y=p.y+p.v*clamp((Date.now()-p.at)/1000,0,.5); // where they should be by now
    let g=ghosts.get(p.peer);if(!g||Math.abs(g.y-y)>900)ghosts.set(p.peer,g={y,o:p.o,a:p.a});
    const k=1-Math.exp(-dt*10);g.y+=p.v*dt;g.y+=(y-g.y)*k;g.o+=(p.o-g.o)*k;g.a+=(p.a-g.a)*k;g.color=p.color;g.name=p.name;
  }
  for(const id of ghosts.keys())if(!players.some(p=>p.peer===id))ghosts.delete(id);
}

/* ---------- drawing ---------- */
let W=0,H=0,S=1,D=1;
/* The 3D picture (scene.js). The flat one below shows until it is ready, and takes over again if it cannot run. */
let view=null, lastCam=0, push=0, lastV=0;
const canvas3=$('view');
import(new URL('scene.js?v=6',LIB.replace(/vendor\/$/,'')).href).then(m=>{
  view=m.create(canvas3);view.size(W,H);canvas3.addEventListener('webglcontextlost',flatten);
}).catch(e=>{console.warn('3D picture not available',e);flatten()});
function flatten(){view=null;canvas3.hidden=true}
function draw3(dt,ms){
  c.setTransform(D,0,0,D,0,0);c.clearRect(0,0,W,H);
  const menu=!$('panel').hidden,box_=menu?$('panel').getBoundingClientRect():null,side=menu&&H<=520;
  push+=((clamp((car.v-lastV)/Math.max(dt,.001)/400,-1,1))-push)*.1;lastV=car.v;
  const snow=ski(),run=mode==='play',paint=race&&players.find(p=>p.me)?.color,ghost=state==='race'?[...ghosts.values()].filter(g=>g.y>car.y-150&&g.y<car.y+2400).map(g=>({x:roadX(g.y)+g.o*LANE,y:g.y,a:g.a+slope(g.y),color:0,colour:g.color,name:g.name})):[];
  view.render({snow,car,camX,half:HALF,roadX,scenery,steer,push,boost,trail,blocks,pads,bits,calm,ghosts:ghost,off:car.off,
    colour:paint||(snow?'#e0364f':'#0fa79c'),traffic:traffic.map(o=>Object.assign(o,{colour:(snow?JACKETS:CARS)[o.hue]})),
    moving:run,drift:(camX-lastCam)/Math.max(dt,.001),shiftX:side?box_.width/2:0,shiftY:menu&&!side?Math.max(0,H*.74-box_.top*.74):0},dt,ms);
  lastCam=camX;
  for(const g of ghost){const p=view.project(g.x,g.y,2.5);if(!p||p.y<0)continue;
    c.font='700 14px Lexend,system-ui,sans-serif';c.textAlign='center';c.textBaseline='middle';const w=c.measureText(g.name).width+16;box(p.x-w/2,p.y-24,w,22,8,'#fff3e6');c.fillStyle='#3a1f3d';c.fillText(g.name,p.x,p.y-12)}
  if(view.tooSlow)flatten();
}
function size(){view?.size(innerWidth,innerHeight);D=Math.min(devicePixelRatio||1,2);W=innerWidth;H=innerHeight;cv.width=W*D;cv.height=H*D;S=clamp(Math.min(W/400,H/620),.55,1.7)}
addEventListener('resize',()=>{const w=W;size();
  if(input==='eyes'&&Math.abs(W-w)>1&&['play','count','ready','pause','check','over','lobby'].includes(mode)&&fit)turned()});size();
// The calibration belongs to one screen width, so turning the phone needs a new one.
function turned(){stopCamera();$('cam').hidden=true;if(race){state='lobby';put(card())}mode='check';fit=gaze=null;say('');$('hud').hidden=true;$('rank').hidden=true;panel('The screen turned','Calibrate again for this position.',[['Calibrate',recal],TOUCH])}
const CARS=['#fff3e6','#ffcf5c','#d9435f'];
function box(x,y,w,h,r,f){c.fillStyle=f;c.beginPath();c.roundRect(x,y,w,h,r);c.fill()}
function drawCar(x,y,a,col){
  c.save();c.translate(x,y);
  c.save();c.translate(7,8);c.rotate(a);box(-CARW/2,-CARL/2,CARW,CARL,10,'#2b152e66');c.restore();
  c.rotate(a);
  for(const[i,j]of[[-1,-1],[1,-1],[-1,1],[1,1]])box(i*16-4,j*18-7,8,14,3,'#241226');
  box(-CARW/2,-CARL/2,CARW,CARL,10,col);
  c.save();c.beginPath();c.roundRect(-CARW/2,-CARL/2,CARW,CARL,10);c.clip();c.fillStyle='#2b152e26';c.fillRect(CARW/2-7,-CARL/2,7,CARL);c.restore();
  box(-12,-14,24,34,7,'#3a1f3d');box(-10,-3,20,14,4,col);
  box(-14,-CARL/2+1,8,5,2,'#fffbe0');box(6,-CARL/2+1,8,5,2,'#fffbe0');
  box(-14,CARL/2-5,8,4,2,'#ff5a4e');box(6,CARL/2-5,8,4,2,'#ff5a4e');
  c.restore();
}
// A skier from above: skis, poles, jacket, helmet. The body leans into the turn.
function drawSkier(x,y,a,col,lean){
  c.save();c.translate(x,y);
  c.save();c.translate(8,10);c.rotate(a);c.fillStyle='#4a6f9c44';c.beginPath();c.ellipse(0,0,14,17,0,0,7);c.fill();box(-9,-29,5,58,3,'#4a6f9c44');box(4,-29,5,58,3,'#4a6f9c44');c.restore();
  c.rotate(a);
  for(const i of[-1,1]){box(i*6.5-2.5,-31,5,60,2.5,'#23324a');box(i*6.5-2.5,-31,5,9,2.5,'#ffcf5c')}
  c.translate(lean*4,0);c.lineCap='round';
  c.strokeStyle='#23324a';c.lineWidth=2;c.beginPath();for(const i of[-1,1]){c.moveTo(i*17,-7);c.lineTo(i*22,20)}c.stroke();
  c.strokeStyle=col;c.lineWidth=7;c.beginPath();for(const i of[-1,1]){c.moveTo(i*8,3);c.lineTo(i*16,-6)}c.stroke();
  box(-7,6,14,12,5,'#23324a');box(-12,-6,24,18,8,col);
  c.fillStyle='#23324a';c.beginPath();c.arc(0,-2,8,0,7);c.fill();c.fillStyle='#ffcf5c';c.beginPath();c.arc(0,-1,5,0,7);c.fill();
  c.restore();
}
const JACKETS=['#1a5fae','#e79a1b','#7a3f9c'];
function pine(x,y,r){
  c.fillStyle='#4a6f9c44';c.beginPath();c.ellipse(x+9,y+r*.9,r*.95,r*.45,0,0,7);c.fill();
  box(x-3,y+r*.6,6,r*.6,2,'#6b4a3a');
  for(const[t,w,f]of[[.75,1,'#1d5a4c'],[.15,.8,'#24695a'],[-.4,.58,'#2d7a69']]){
    c.fillStyle=f;c.beginPath();c.moveTo(x,y+(t-1.25)*r);c.quadraticCurveTo(x+w*r*.35,y+(t-.4)*r,x+w*r,y+t*r);c.quadraticCurveTo(x,y+(t+.25)*r,x-w*r,y+t*r);c.quadraticCurveTo(x-w*r*.35,y+(t-.4)*r,x,y+(t-1.25)*r);c.fill();
    c.strokeStyle='#fff';c.lineWidth=3;c.lineCap='round';c.beginPath();c.moveTo(x-w*r*.8,y+(t-.06)*r);c.quadraticCurveTo(x-w*r*.35,y+(t-.3)*r,x-w*r*.12,y+(t-.8)*r);c.stroke();
  }
}
function boulder(x,y,r){
  c.fillStyle='#4a6f9c44';c.beginPath();c.ellipse(x+7,y+8,r,r*.8,0,0,7);c.fill();
  c.fillStyle='#75839a';c.beginPath();c.ellipse(x,y,r,r*.8,0,0,7);c.fill();
  c.fillStyle='#fff';c.beginPath();c.ellipse(x-r*.12,y-r*.28,r*.72,r*.44,-.1,0,7);c.fill();
}
function barrier(x,y,a,kind){
  c.save();c.translate(x,y);c.rotate(a);
  if(kind===0){ // striped barrier
    box(-26,-1,62,14,4,'#2b152e66');box(-31,-8,62,14,4,'#fff3e6');
    c.save();c.beginPath();c.roundRect(-31,-8,62,14,4);c.clip();c.fillStyle='#e0364f';for(let i=-3;i<4;i++){c.beginPath();c.moveTo(i*18,-8);c.lineTo(i*18+9,-8);c.lineTo(i*18+1,6);c.lineTo(i*18-8,6);c.fill()}c.restore();
    for(const i of[-24,24]){c.fillStyle='#ffcf5c';c.beginPath();c.arc(i,-9,5,0,7);c.fill()}
  }else if(kind===1){ // cones
    for(const i of[-21,0,21]){box(i-5,-3,20,20,4,'#2b152e66');box(i-10,-10,20,20,4,'#d9541e');for(const[q,f]of[[8,'#ff7a2f'],[5.5,'#fff3e6'],[3,'#ff7a2f']]){c.fillStyle=f;c.beginPath();c.arc(i,0,q,0,7);c.fill()}}
  }else{ // crates that fell off a lorry
    for(const[i,j,q,t]of[[-13,2,26,.15],[15,-3,22,-.3]]){c.save();c.translate(i,j);c.rotate(t);box(-q/2+6,-q/2+7,q,q,3,'#2b152e66');box(-q/2,-q/2,q,q,3,'#a8663a');box(-q/2+3,-q/2+3,q-6,q-6,2,'#cf8a52');c.strokeStyle='#a8663a';c.lineWidth=3;c.beginPath();c.moveTo(-q/2+3,-q/2+3);c.lineTo(q/2-3,q/2-3);c.stroke();c.restore()}
  }
  c.restore();
}
function drawPad(x,y,a,used){
  c.save();c.translate(x,y);c.rotate(a);c.globalAlpha=used?.35:1;
  box(-30,-40,60,80,10,'#0b7f79');c.strokeStyle='#ffe58a';c.lineWidth=8;c.lineCap=c.lineJoin='round';
  for(const j of[-20,2,24]){c.beginPath();c.moveTo(-16,j+7);c.lineTo(0,j-8);c.lineTo(16,j+7);c.stroke()}
  c.restore();
}
function flames(x,y,a){
  c.save();c.translate(x,y);c.rotate(a);const f=calm?0:Math.sin(t0/35)*6,k=Math.min(1,boost*1.5);
  c.strokeStyle='#fff3e6aa';c.lineWidth=3;c.beginPath();c.arc(0,0,46,0,7);c.stroke(); // protected
  for(const[w,h,col]of[[11,40+f,'#ff7a2f'],[6,24+f,'#ffe58a']])for(const i of[-9,9]){c.fillStyle=col;c.beginPath();c.moveTo(i-w/2,28);c.quadraticCurveTo(i-w/2,28+h*k*.6,i,28+h*k);c.quadraticCurveTo(i+w/2,28+h*k*.6,i+w/2,28);c.fill()}
  c.restore();
}
function cactus(x,y,r){
  const w=r*.55;
  for(const[dx,dy,f]of[[7,8,'#b8604e66'],[0,0,'#1f7a5c']]){
    c.strokeStyle=f;c.lineWidth=w;c.lineCap=c.lineJoin='round';c.beginPath();
    c.moveTo(x+dx,y+dy+r);c.lineTo(x+dx,y+dy-r);
    c.moveTo(x+dx,y+dy+r*.35);c.lineTo(x+dx-r*.85,y+dy+r*.35);c.lineTo(x+dx-r*.85,y+dy-r*.3);
    c.moveTo(x+dx,y+dy);c.lineTo(x+dx+r*.85,y+dy);c.lineTo(x+dx+r*.85,y+dy-r*.6);c.stroke();
  }
  c.strokeStyle='#5fb98a';c.lineWidth=2;c.beginPath();c.moveTo(x-w*.2,y+r*.8);c.lineTo(x-w*.2,y-r);c.stroke();
}
function rock(x,y,r){
  c.fillStyle='#b8604e66';c.beginPath();c.ellipse(x+7,y+8,r,r*.8,0,0,7);c.fill();
  c.fillStyle='#c96f55';c.beginPath();c.ellipse(x,y,r,r*.8,0,0,7);c.fill();
  c.fillStyle='#e58f6d';c.beginPath();c.ellipse(x-r*.2,y-r*.2,r*.62,r*.46,0,0,7);c.fill();
}
function drawCalibration(){
  c.setTransform(D,0,0,D,0,0);c.fillStyle='#fff3e6';c.fillRect(0,0,W,H);
  if(input==='voice'){
    meter(c,W/2,mode==='check'?H*.24:H*.55,Math.min(W-90,420),22,18);
    if(mode==='vcal'){const w=Math.min(W-90,420);c.fillStyle='#e9cfc0';c.beginPath();c.roundRect(W/2-w/2,H*.55+50,w,10,5);c.fill();
      if(held.length){c.fillStyle='#0b7f79';c.beginPath();c.roundRect(W/2-w/2,H*.55+50,Math.max(10,w*held.length/45),10,5);c.fill()}}
    return;
  }
  if(mode==='check'){
    if(gaze!==null){const x=clamp(gaze,20,W-20);c.fillStyle='#14b8ac55';c.fillRect(x-32*S,0,64*S,H);c.fillStyle='#0b7f79';c.fillRect(x-2,0,4,H)}
    return;
  }
  const x=dots[dot],y=H*.5,p=clamp(dotT/1.5,0,1);
  c.fillStyle='#14b8ac44';c.beginPath();c.arc(x,y,8+(1-p)*(calm?0:18),0,7);c.fill();
  c.fillStyle='#0b7f79';c.beginPath();c.arc(x,y,9,0,7);c.fill();c.fillStyle='#fff3e6';c.beginPath();c.arc(x,y,3,0,7);c.fill();
}
function draw(dt,ms){
  if(mode==='calib'||mode==='vcal'||mode==='check')return drawCalibration();
  if(view)return draw3(dt,ms);
  const menu=!$('panel').hidden,wide=menu&&H<=520;
  const cx=wide?W*.24:W/2,cy=menu&&!wide?Math.max(50,$('panel').offsetTop*.62):H*.74;
  c.setTransform(D*S,0,0,D*S,cx*D,cy*D);
  const up=cy/S,down=(H-cy)/S,l=-cx/S,r=(W-cx)/S;
  const X=x=>x-camX,Y=y=>car.y-y;
  const snow=ski();
  c.fillStyle=snow?'#e3eefa':'#f6a679';c.fillRect(l,-up,r-l,up+down);
  // dunes
  c.fillStyle=snow?'#d3e3f5':'#f09a6e';
  for(let i=Math.floor((car.y-down-200)/260);i<=(car.y+up+200)/260;i++){c.beginPath();c.ellipse(X(roadX(i*260)*.5+(rnd(i)-.5)*700),Y(i*260),190+rnd(i+3)*120,60+rnd(i+7)*40,-.15,0,7);c.fill()}
  const y0=car.y-down-40,y1=car.y+up+40;
  const line=(off,w,col,dash)=>{c.strokeStyle=col;c.lineWidth=w;c.lineCap='butt';c.setLineDash(dash||[]);const s=Math.floor(y0/120)*120;c.beginPath();for(let y=s;y<=y1;y+=12)c.lineTo(X(roadX(y)+off),Y(y));c.stroke();c.setLineDash([])};
  if(snow){
    line(0,HALF*2+26,'#b9d0ea');line(0,HALF*2,'#fbfdff');
    for(let o=-HALF+14;o<HALF-6;o+=16)line(o,2,'#e4eefa'); // groomed snow
    c.lineWidth=4;c.lineCap=c.lineJoin='round';c.strokeStyle='#a9c6e6';
    for(const side of[-6.5,6.5]){c.beginPath();for(const t of trail)c.lineTo(X(t.x+Math.cos(t.a)*side),Y(t.y-Math.sin(t.a)*side));c.stroke()}
    // piste markers, with the orange band on the right-hand ones
    for(let y=Math.floor(y0/170)*170;y<y1;y+=170)for(const side of[-1,1]){const x=X(roadX(y)+side*(HALF+5)),v=Y(y);
      c.strokeStyle='#4a6f9c44';c.lineWidth=5;c.beginPath();c.moveTo(x,v);c.lineTo(x+16,v+7);c.stroke();
      box(x-3,v-26,6,28,3,'#1a5fae');if(side>0)box(x-3,v-26,6,10,3,'#ff7a2f')}
  }else{
  line(0,HALF*2+34,'#e08a63');line(0,HALF*2,'#5f3f63');
  line(-HALF+8,4,'#fff3e6');line(HALF-8,4,'#fff3e6');
  // centre dashes, fixed to the ground
  c.strokeStyle='#ffcf5c';c.lineWidth=5;c.beginPath();
  for(let y=Math.floor(y0/64)*64;y<y1;y+=64){c.moveTo(X(roadX(y)),Y(y));c.lineTo(X(roadX(y+30)),Y(y+30))}c.stroke();
  }
  for(const s of scenery(y0,y1).reverse())(snow?s.rock?boulder:pine:s.rock?rock:cactus)(X(s.x),Y(s.y),s.r);
  for(const p of pads)drawPad(X(p.x),Y(p.y),p.a,p.used);
  for(const o of blocks)barrier(X(o.x),Y(o.y),o.a,o.kind);
  if(boost>0)flames(X(car.x),0,car.a);
  for(const o of traffic)if(o.x!==undefined)snow?drawSkier(X(o.x),Y(o.y),o.a,JACKETS[o.hue],0):drawCar(X(o.x),Y(o.y),o.a,CARS[o.hue]);
  if(state==='race')for(const g of ghosts.values()){
    if(g.y<y0-60||g.y>y1+60)continue;
    const x=X(roadX(g.y)+g.o*LANE),y=Y(g.y),a=g.a+slope(g.y);
    c.globalAlpha=.6;snow?drawSkier(x,y,a,g.color,0):drawCar(x,y,a,g.color);c.globalAlpha=1;
    c.font='700 14px Lexend,system-ui,sans-serif';c.textAlign='center';c.textBaseline='middle';
    const w=c.measureText(g.name).width+16;box(x-w/2,y+38,w,22,8,'#fff3e6');c.fillStyle='#3a1f3d';c.fillText(g.name,x,y+50);
  }
  const mine=race&&players.find(p=>p.me)?.color;
  snow?drawSkier(X(car.x),0,car.a,mine||'#e0364f',steer):drawCar(X(car.x),0,car.a,mine||'#14b8ac');
  for(const b of bits){c.fillStyle=snow?'#a9c6e6':'#fff3e6';c.beginPath();c.arc(X(b.x),Y(b.y),b.r,0,7);c.fill()}
}

function loop(now){
  const ms=now-t0,dt=Math.min(.05,ms/1000);t0=now;
  try{track(now);listen(now)}catch(e){console.error(e)}
  if(mode!=='pause')update(dt,now);
  raceTick(now,dt);
  draw(dt,ms);requestAnimationFrame(loop);
}
menu();requestAnimationFrame(loop);
// An invitation link ends in #CODE.
const fromLink=()=>{const c=cleanCode(location.hash.slice(1));if(c.length===6&&!room){if(race)leaveRace();connect(c,false)}};
addEventListener('hashchange',fromLink);fromLink();
}
