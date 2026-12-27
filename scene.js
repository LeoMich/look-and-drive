/* The 3D picture of the game. game.js owns the rules and passes what is where; this file only draws it.
   Everything is made in code: no image or model files.
   One frame: soft shadows -> planar reflection -> HDR picture -> one finishing pass
   (ambient occlusion, haze, light shafts, motion blur, glow, colour grading). */
import * as T from './vendor/three.module.min.js';
import {mergeGeometries} from './vendor/BufferGeometryUtils.js';

const K=.068;                       // metres per game unit
const FOV=74, HIGH=7.4, BACK=11, AIM=13;  // camera: field of view, height, distance behind, point looked at ahead
const PITCH=Math.atan(HIGH/(BACK+AIM));
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v)), mix=(a,b,t)=>a+(b-a)*t;
const smooth=(a,b,v)=>{const t=clamp((v-a)/(b-a),0,1);return t*t*(3-2*t)};
const rnd=n=>{const s=Math.sin(n*127.1+11.7)*43758.5453;return s-Math.floor(s)};

/* ---------- procedural noise, and the maps made from it ---------- */
// Tiling fractal noise: a size x size grid of values around 0..1.
function noise(size,cells,octaves,seed){
  const out=new Float32Array(size*size);let amp=.5;
  for(let o=0;o<octaves;o++,cells*=2,amp*=.5){
    const g=Float32Array.from({length:cells*cells},(_,i)=>rnd(i*1.37+seed*91+o*17));
    for(let y=0;y<size;y++)for(let x=0;x<size;x++){
      const u=x/size*cells,v=y/size*cells,i=Math.floor(u),j=Math.floor(v),a=smooth(0,1,u-i),b=smooth(0,1,v-j),i1=(i+1)%cells,j1=(j+1)%cells;
      out[y*size+x]+=amp*mix(mix(g[j*cells+i],g[j*cells+i1],a),mix(g[j1*cells+i],g[j1*cells+i1],a),b);
    }
  }
  return out;
}
function texture(size,fill,colour){
  const d=new Uint8Array(size*size*4);
  for(let i=0;i<size*size;i++){const p=fill(i%size,Math.floor(i/size),i);for(let k=0;k<4;k++)d[i*4+k]=clamp((p[k]??1)*255,0,255)}
  const t=new T.DataTexture(d,size,size);t.wrapS=t.wrapT=T.RepeatWrapping;t.magFilter=T.LinearFilter;t.minFilter=T.LinearMipmapLinearFilter;
  t.generateMipmaps=true;t.anisotropy=8;if(colour)t.colorSpace=T.SRGBColorSpace;t.needsUpdate=true;return t;
}
// Relief map (normals) and a combined map: red = ambient occlusion in the hollows, green = roughness.
function relief(h,size,strength,rough){
  const at=(x,y)=>h[((y+size)%size)*size+(x+size)%size];
  return{
    normalMap:texture(size,(x,y)=>{const a=(at(x-1,y)-at(x+1,y))*strength,b=(at(x,y-1)-at(x,y+1))*strength,l=Math.hypot(a,b,1);return[a/l*.5+.5,b/l*.5+.5,1/l*.5+.5]}),
    orm:texture(size,(x,y,i)=>[smooth(.12,.5,h[i])*.6+.4,rough(h[i]),0]),
  };
}

/* Erosion noise: a tiling height map where every octave cuts furrows straight down the slope left by the octaves
   before it, the way running water does. Output: height, its slope in x and y (per tile), and how deep in a gully. */
const EROSION_GLSL=`
varying vec2 v;uniform vec2 uLean;uniform float uFlat;
vec2 h2(vec2 p,float m){p=mod(p,m);vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)+m*.013);q+=dot(q,q.yzx+33.33);return fract((q.xx+q.yz)*q.zy);}
vec3 base(vec2 p,float m){vec2 i=floor(p),f=fract(p),u=f*f*f*(f*(f*6.-15.)+10.),w=30.*f*f*(f*(f-2.)+1.);
  float a=h2(i,m).x,b=h2(i+vec2(1,0),m).x,c=h2(i+vec2(0,1),m).x,d=h2(i+1.,m).x;
  return vec3(a+(b-a)*u.x+(c-a)*u.y+(a-b-c+d)*u.x*u.y,w*(vec2(b-a,c-a)+(a-b-c+d)*u.yx));}
vec3 furrow(vec2 p,vec2 dir,float m){vec2 i=floor(p),f=fract(p);vec3 s=vec3(0.);float t=0.;
  for(int x=-2;x<=1;x++)for(int y=-2;y<=1;y++){vec2 o=vec2(x,y),q=f+o-h2(i-o,m)*.5;float w=exp(-dot(q,q)*2.),g=dot(q,dir)*6.2832;s+=vec3(cos(g),-sin(g)*dir)*w;t+=w;}
  return s/t;}
void main(){
  vec3 n=vec3(0.);float a=.5,f=3.;for(int i=0;i<3;i++){vec3 b=base(v*f,f);n+=vec3(b.x,b.yz*f)*a;a*=.45;f*=2.;}
  vec2 slope=n.yz*.35+uLean;vec3 h=vec3(0.);a=.5;f=6.;
  for(int i=0;i<5;i++){vec2 s=slope+h.yz*.05;vec2 dir=vec2(s.y,-s.x);dir*=min(1.,1.3/max(length(dir),1e-3));h+=furrow(v*f,dir,f)*a*vec3(1.,f*6.2832,f*6.2832);a*=.45;f*=2.;}
  float height=n.x+h.x*.16;vec2 g=n.yz+h.yz*.16;
  gl_FragColor=uFlat>.5?vec4(vec3(clamp(height*.6+.1,0.,1.)),1.):vec4(height,g,smoothstep(.25,-.5,h.x));
}`;
const SKY_GLSL=`
uniform sampler2D uCliff;
uniform vec3 uSun;uniform float uSnow,uTime,uDusk;
float h1(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float n1(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h1(i),h1(i+vec2(1,0)),f.x),mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*n1(p);p=p*2.03+17.;a*=.5;}return s;}
vec3 sky(vec3 d){
  float s=max(dot(d,uSun),0.),y=max(d.y,0.);
  vec3 low=mix(vec3(1.25,.5,.26),vec3(.5,.72,1.05),uSnow),high=mix(vec3(.13,.17,.44),vec3(.05,.19,.62),uSnow);
  low=mix(low,mix(vec3(.82,.24,.34),vec3(.62,.34,.5),uSnow),uDusk);high=mix(high,vec3(.035,.04,.17),uDusk);
  vec3 c=mix(low,high,pow(clamp(y*2.3,0.,1.),.62));
  vec3 glow=mix(vec3(2.4,1.,.34),vec3(1.6,1.35,1.05),uSnow);
  glow*=1.-.5*uDusk;
  {vec2 g=vec2(atan(d.x,-d.z),d.y)*130.;vec2 i=floor(g);float k=h1(i);c+=vec3(.9,.95,1.1)*step(.985,k)*smoothstep(.22,.0,length(fract(g)-.5))*smoothstep(.12,.4,d.y)*smoothstep(.45,1.,uDusk)*(.6+.4*sin(uTime*3.+k*900.));}
  c+=glow*(pow(s,12.)*.32+pow(s,90.)*1.1);
  vec2 q=d.xz/(d.y+.13)*1.1+vec2(uTime*.004,0.);
  float cl=smoothstep(.47,.78,fbm(q*vec2(.7,1.5)))*smoothstep(.02,.2,d.y);
  c=mix(c,mix(high*1.6,low*1.15,.55)+glow*pow(s,5.)*.9,cl*.75);
  c+=vec3(42.,31.,20.)*(1.-.65*uDusk)*smoothstep(.99925,.9996,s);
  float az=atan(d.x,-d.z);
  for(int i=0;i<2;i++){                       // far mesas, or peaks in the snow
    float f=float(i),n=fbm(vec2(az*(5.+f*4.)+f*9.,f));
    float mesa=smoothstep(.4,.5,n)*.085+n*.04+.004,peak=.03+pow(n,1.6)*.34*(1.-f*.35)+abs(n1(vec2(az*34.,f))-.5)*.025;
    vec4 e=texture2D(uCliff,vec2(az*(1.5+f*.6)+f*.37,d.y*mix(3.4,1.9,uSnow)));      // erosion: furrows down the faces
    float r=mix(mesa+(e.x-.55)*.008,peak+(e.x-.55)*.03,uSnow)*(1.-f*.3);
    float in_=smoothstep(r+.0025,r-.0025,d.y);
    float side=clamp(.5+e.y*.055*sign(uSun.x-d.x+.0001)-e.z*.02,0.,1.),strata=.82+.36*n1(vec2(az*3.,d.y*230.+e.x*2.));
    vec3 desert=mix(vec3(.24,.09,.13),vec3(.62,.27,.21),side)*strata*(1.-.7*e.w);
    float white=smoothstep(.62,.36,e.w+(.5-side)*.35-d.y*.7);
    vec3 alp=mix(vec3(.2,.27,.42)*(.7+.6*side),mix(vec3(.5,.64,.92),vec3(1.02,1.03,1.08),side),white);
    vec3 m=mix(desert*(1.-.2*f),alp,uSnow)*mix(vec3(1.),vec3(.5,.4,.62),uDusk);
    c=mix(c,mix(m,low*.8,mix(.2-.1*f,.36-.16*f,uSnow))+glow*pow(s,9.)*mix(.14,.28,uSnow),in_);
  }
  return c;
}`;

export function create(canvas){
  const R=new T.WebGLRenderer({canvas,antialias:false,powerPreference:'high-performance',stencil:false,depth:false});
  R.shadowMap.enabled=true;R.shadowMap.type=T.PCFShadowMap;R.info.autoReset=true;R.setClearColor(0,1);
  const scene=new T.Scene(), cam=new T.PerspectiveCamera(FOV,1,.3,900), under=new T.PerspectiveCamera(FOV,1,.3,900);
  const U={uSun:{value:new T.Vector3()},uSunV:{value:new T.Vector3()},uSnow:{value:0},uTime:{value:0},uHalf:{value:6.4},uRefl:{value:null},uRes:{value:new T.Vector2()},uNoise:{value:null},uEro:{value:null},uCliff:{value:null},uDusk:{value:0},uOrigin:{value:new T.Vector2()},uGlow:{value:new T.Color()}};

  /* ---------- erosion maps, drawn once by the graphics chip ---------- */
  const carve=(lean,size,flat)=>{
    const t=new T.WebGLRenderTarget(size,size,flat?{depthBuffer:false}:{type:T.HalfFloatType,depthBuffer:false,generateMipmaps:true,minFilter:T.LinearMipmapLinearFilter,wrapS:T.RepeatWrapping,wrapT:T.RepeatWrapping,anisotropy:8});
    const m=new T.ShaderMaterial({uniforms:{uLean:{value:new T.Vector2(...lean)},uFlat:{value:flat?1:0}},depthTest:false,vertexShader:'varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}',fragmentShader:EROSION_GLSL});
    const q=new T.Mesh(new T.PlaneGeometry(2,2),m),w=new T.Scene();q.frustumCulled=false;w.add(q);R.setRenderTarget(t);R.render(w,new T.Camera());R.setRenderTarget(null);m.dispose();return t};
  U.uEro.value=carve([0,0],512,false).texture;U.uCliff.value=carve([0,1.2],512,false).texture;
  // A small copy for the shape of the hills, so that the land and its shading agree.
  const EN=128, TILE=80, ero=new Uint8Array(EN*EN*4);{const t=carve([0,0],EN,true);R.readRenderTargetPixels(t,0,0,EN,EN,ero);t.dispose()}
  const eroded=(x,y)=>{x=((x/TILE%1)+1)%1*EN-.5;y=((y/TILE%1)+1)%1*EN-.5;const i=Math.floor(x),j=Math.floor(y),a=x-i,b=y-j,g=(p,q)=>ero[(((q+EN)%EN)*EN+(p+EN)%EN)*4]/255;
    return mix(mix(g(i,j),g(i+1,j),a),mix(g(i,j+1),g(i+1,j+1),a),b)};

  /* ---------- light: the sky is an HDR picture that lights every surface, plus the sun ---------- */
  const skyMat=new T.ShaderMaterial({uniforms:U,side:T.BackSide,depthWrite:false,depthTest:false,
    vertexShader:'varying vec3 vD;void main(){vD=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:'varying vec3 vD;'+SKY_GLSL+'void main(){gl_FragColor=vec4(sky(normalize(vD)),1.);}'});
  const sky=new T.Mesh(new T.SphereGeometry(400,32,20),skyMat);sky.renderOrder=-9;sky.frustumCulled=false;scene.add(sky);
  const sun=new T.DirectionalLight(0xffffff,4);sun.castShadow=true;sun.shadow.mapSize.set(1024,1024);sun.shadow.radius=3.5;sun.shadow.bias=-.0006;sun.shadow.normalBias=.05;
  Object.assign(sun.shadow.camera,{left:-26,right:26,top:46,bottom:-20,near:1,far:150});scene.add(sun,sun.target);
  const fill=new T.HemisphereLight(0xffffff,0xffffff,.5);scene.add(fill);
  const pm=new T.PMREMGenerator(R), envs={};
  function environment(snow){
    const k=snow+':'+Math.round(U.uDusk.value*6);if(envs.now===k)return;envs.now=k; // re-lit in a few steps, not each frame
    const s=new T.Scene();s.add(new T.Mesh(sky.geometry,skyMat));const t=pm.fromScene(s,.02,1,900);envs.target?.dispose();envs.target=t;scene.environment=t.texture;
  }

  /* ---------- surfaces ---------- */
  const N=256, coarse=noise(N,4,5,1), grain=noise(N,64,2,2), dunes=noise(N,8,4,3), ripple=new Float32Array(N*N);
  for(let i=0;i<N*N;i++)ripple[i]=dunes[i]*.75+(Math.sin((Math.floor(i/N)/N*14+coarse[i]*2.6)*6.283)*.5+.5)*.22;
  const asphalt=relief(grain,N,5,h=>.62+h*.4), sand=relief(ripple,N,7,h=>.8+h*.2), rockMap=relief(noise(N,6,6,5),N,9,h=>.7+h*.3), snowMap=relief(noise(N,16,4,6),N,2.2,h=>.45+h*.4);
  U.uNoise.value=texture(N,(x,y,i)=>[coarse[i],dunes[i],grain[i]]);
  const std=(o,maps,scale=1)=>new T.MeshStandardMaterial({...o,...(maps?{normalMap:maps.normalMap,roughnessMap:maps.orm,aoMap:maps.orm,normalScale:new T.Vector2(scale,scale)}:{})});
  const patch=(m,vertex,fragment)=>{m.onBeforeCompile=s=>{Object.assign(s.uniforms,U);
    for(const[a,b]of vertex)s.vertexShader=s.vertexShader.replace(a,b);for(const[a,b]of fragment)s.fragmentShader=s.fragmentShader.replace(a,b)};
    m.customProgramCacheKey=()=>JSON.stringify([vertex,fragment]);return m};
  const HEAD='#include <common>', DECL=HEAD+'\nuniform vec3 uSunV,uGlow;uniform float uHalf,uSnow,uTime;uniform sampler2D uNoise,uRefl,uEro;uniform vec2 uRes;';
  // Translucency: leaves, spines and snow let the low sun through when seen against it.
  // Wind: tops sway more than roots, each plant in its own time.
  const sway=w=>w?[[HEAD,HEAD+'\nuniform float uTime;uniform vec2 uOrigin;'],['#include <begin_vertex>',`#include <begin_vertex>
    {vec2 q=instanceMatrix[3].xz+uOrigin;float t=uTime*1.7+q.x*.35+q.y*.22,k=transformed.y*transformed.y*${w.toFixed(4)};transformed.x+=(sin(t)+.45*sin(t*2.7+q.x))*k;transformed.z+=cos(t*.8)*k*.5;}`]]:[];
  // Rim light: a thin bright edge that lifts a vehicle off the background.
  const rim=m=>patch(m,[],[[HEAD,DECL],['#include <emissivemap_fragment>',`#include <emissivemap_fragment>
    {float e=pow(1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.),3.);totalEmissiveRadiance+=(uGlow*.16+vec3(.05,.07,.12))*e*(.45+.55*clamp(normal.y+.2,0.,1.));}`],calmLight(1),SHARP]);
  const calmLight=max=>['#include <opaque_fragment>',`outgoingLight*=min(1.,${max.toFixed(2)}/max(max(outgoingLight.r,max(outgoingLight.g,outgoingLight.b)),.001));\n#include <opaque_fragment>`];
  const SHARP=['#include <dithering_fragment>','#include <dithering_fragment>\n#ifdef OPAQUE\ngl_FragColor.a=0.;\n#endif'];
  const CLOUD='diffuseColor.rgb*=mix(1.,.66,smoothstep(.5,.72,texture2D(uNoise,vec2(vRoad.y/120.,uTime/160.)).r));';
  const through=(m,amount,wind)=>patch(m,sway(wind),[[HEAD,DECL],['#include <emissivemap_fragment>',`#include <emissivemap_fragment>
    {vec3 v=normalize(-vViewPosition);float t=pow(clamp(dot(v,uSunV)*.5+.5,0.,1.),6.);
    totalEmissiveRadiance+=diffuseColor.rgb*uGlow*t*${amount.toFixed(2)}*(.35+.65*clamp(1.-abs(dot(normal,v)),0.,1.));}`],calmLight(1.1)]);

  // The road carries its own coordinates: aRoad = metres from the middle, metres along, dash count.
  const lane=snow=>patch(std({color:snow?0xf3f7ff:0x4a4148},snow?snowMap:asphalt,snow?.55:.8),
    [[HEAD,HEAD+'\nattribute vec3 aRoad;varying vec3 vRoad;'],['#include <begin_vertex>','#include <begin_vertex>\nvRoad=aRoad;']],
    [[HEAD,DECL+'\nvarying vec3 vRoad;float wet,lineMask;'],
     ['#include <map_fragment>',`
      float big=texture2D(uNoise,vRoad.xy/30.).r,mid=texture2D(uNoise,vRoad.xy/7.5).g,edge=uHalf-abs(vRoad.x);
      wet=${snow?'smoothstep(.56,.63,big*.75+mid*.25)*.85':'smoothstep(.5,.6,big*.8+mid*.22)'};
      diffuseColor.rgb*=${snow?'.94+.1*mid':'.65+.7*mid'};lineMask=0.;
      ${snow?`float comb=sin(vRoad.x*30.);diffuseColor.rgb*=.965+.035*comb*(1.-wet);diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.55,.74,.9),wet*.6);`
      :`float w=fwidth(vRoad.x)+.01,wear=smoothstep(.2,.42,texture2D(uNoise,vRoad.xy/2.5).g);
      lineMask=smoothstep(.09+w,.09,abs(edge-.5));float yellow=smoothstep(.1+w,.1,abs(vRoad.x))*step(fract(vRoad.z),.47);
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.92,.86,.76),lineMask*wear);diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.98,.6,.1),yellow*wear);
      diffuseColor.rgb*=1.-wet*.55;`}
      ${CLOUD}`],
     ['#include <roughnessmap_fragment>','#include <roughnessmap_fragment>\nroughnessFactor=mix(roughnessFactor,.07,wet);'],
     ['#include <normal_fragment_maps>',`vec3 flat_=normal;\n#include <normal_fragment_maps>\nnormal=normalize(mix(normal,flat_,wet*.93));${snow?'normal=normalize(normal+vec3(cos(vRoad.x*30.)*.1*(1.-wet),0.,0.));':''}`],
     // Planar reflection: the scene seen from below the road, blurred where the surface is rough.
     ['#include <opaque_fragment>',`
      {vec2 q=gl_FragCoord.xy/uRes;q.y=1.-q.y;vec2 bend=(normal.xy-flat_.xy)*.22;
      float look=clamp(dot(normalize(vViewPosition),flat_),0.,1.),fres=.05+.95*pow(1.-look,3.6),rough=mix(.75,.05,wet);
      vec3 mirror=textureLod(uRefl,clamp(q+bend,.002,.998),rough*5.).rgb;
      // Sun glare on the surface is held back, keeping its colour, so that the road stays easy to read.
      mirror*=min(1.,${snow?'.7':'.36'}/max(max(mirror.r,mirror.g),.001));outgoingLight*=min(1.,${snow?'.9':'.42'}/max(max(outgoingLight.r,outgoingLight.g),.001));
      outgoingLight=mix(outgoingLight,mirror,clamp(fres*mix(${snow?'.06':'.1'},.8,wet),0.,.6));}
      #include <opaque_fragment>`]]);
  const roadMat=[lane(false),lane(true)];
  // The land: aRoad = position in the erosion map (metres) and signed distance beyond the road edge.
  const hills=(snow,m)=>patch(m,[[HEAD,HEAD+'\nattribute vec3 aRoad;varying vec3 vRoad;varying float vUp;'],['#include <begin_vertex>','#include <begin_vertex>\nvRoad=aRoad;vUp=position.y;']],
    [[HEAD,DECL+'\nvarying vec3 vRoad;varying float vUp;vec4 cut;float deep;'],
     ['#include <map_fragment>',`cut=texture2D(uEro,vRoad.xy/${TILE}.);deep=smoothstep(3.,26.,abs(vRoad.z));
      ${snow?`float bare=smoothstep(.5,.85,cut.w+.2*texture2D(uNoise,vRoad.xy/12.).g)*smoothstep(14.,34.,abs(vRoad.z));
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.23,.26,.34),bare*.8);diffuseColor.rgb*=1.-.16*cut.w*deep;`
      :`float band=texture2D(uNoise,vec2(.3,vUp*.11+cut.x*.05)).g;
      diffuseColor.rgb=mix(diffuseColor.rgb,mix(vec3(.4,.12,.07),vec3(.85,.42,.2),smoothstep(.3,.62,band)),deep*.65);diffuseColor.rgb*=1.-.68*cut.w*deep;`}
      ${CLOUD}`],
     ['#include <normal_fragment_maps>',`#include <normal_fragment_maps>
      normal=normalize(normal+(viewMatrix*vec4(-cut.y*sign(vRoad.z),0.,cut.z,0.)).xyz*deep*${snow?'.1':'.22'});`],
     ['#include <emissivemap_fragment>',snow?'#include <emissivemap_fragment>\n{float t=pow(clamp(dot(normalize(-vViewPosition),uSunV)*.5+.5,0.,1.),6.);totalEmissiveRadiance+=diffuseColor.rgb*uGlow*t*.05;}':'#include <emissivemap_fragment>'],calmLight(snow?.95:.8)]);
  const groundMat=[hills(false,std({color:0xd98450},sand,1.1)),hills(true,std({color:0xf4f8ff},snowMap,1.2))];

  /* ---------- the ground: a road ribbon and rolling land on both sides, re-laid each frame ---------- */
  const grid=(rows,cols)=>{const g=new T.BufferGeometry(),n=rows*cols,ix=[];
    for(const[k,s]of[['position',3],['normal',3],['uv',2],['aRoad',3]])g.setAttribute(k,new T.BufferAttribute(new Float32Array(n*s),s).setUsage(T.DynamicDrawUsage));
    for(let r=0;r<rows-1;r++)for(let c=0;c<cols-1;c++){const a=r*cols+c;ix.push(a,a+1,a+cols,a+1,a+cols+1,a+cols)}
    g.setIndex(ix);return g};
  const ROWS=112, STEP=70, land=[-150,-115,-90,-72,-58,-47,-38,-31,-25,-20,-15,-11,-7.5,-5,-3,-1.4,0,1.4,3,5,7.5,11,15,20,25,31,38,47,58,72,90,115,150], LC=land.length;
  const road=new T.Mesh(grid(ROWS,5),roadMat[0]), ground=new T.Mesh(grid(ROWS,LC),groundMat[0]);
  for(const m of[road,ground]){m.receiveShadow=true;m.frustumCulled=false;scene.add(m)}
  // Height of the land, from the distance beyond the road edge and the distance along, in metres.
  const height=(beyond,along,side)=>beyond<=0?-.12:-.12+smooth(1,34,beyond)*(2.6+2.2*Math.sin(along*.021+side)+1.5*Math.sin(along*.053+beyond*.09+side*2)+smooth(30,150,beyond)*9)+smooth(5,46,beyond)*(eroded(beyond+side*20,along)-.34)*30+smooth(.4,3,beyond)*.16*Math.sin(along*.31+side+beyond*.5);

  /* ---------- things ---------- */
  const paint=(g,hex)=>{const c=new T.Color(hex),n=g.attributes.position.count,a=new Float32Array(n*3);for(let i=0;i<n;i++)c.toArray(a,i*3);g.setAttribute('color',new T.BufferAttribute(a,3));return g};
  const put=(g,x,y,z,rx=0,ry=0,rz=0)=>g.applyMatrix4(new T.Matrix4().makeRotationFromEuler(new T.Euler(rx,ry,rz)).setPosition(x,y,z));
  const join=l=>mergeGeometries(l.map(g=>g.index?g.toNonIndexed():g));
  const box=(w,h,d,x,y,z,hex,ry=0)=>paint(put(new T.BoxGeometry(w,h,d),x,y,z,0,ry),hex);
  const many=(g,m,n,shadow=true)=>{const i=new T.InstancedMesh(g,m,n);i.count=0;i.castShadow=shadow;i.receiveShadow=true;i.frustumCulled=false;scene.add(i);return i};
  const lumpy=(g,amount,f)=>{const p=g.attributes.position;for(let i=0;i<p.count;i++){const x=p.getX(i),y=p.getY(i),z=p.getZ(i),k=1+amount*(Math.sin(x*f+1.3)*Math.sin(y*f*1.1+.7)+Math.sin(z*f*1.3+y*2.1)*.7);p.setXYZ(i,x*k,y*k,z*k)}g.computeVertexNormals();return g};

  const ribbed=(r,l)=>{const g=new T.CapsuleGeometry(r,l,5,20),p=g.attributes.position;for(let i=0;i<p.count;i++){const a=Math.atan2(p.getZ(i),p.getX(i)),k=1+.09*Math.cos(a*10);p.setX(i,p.getX(i)*k);p.setZ(i,p.getZ(i)*k)}g.computeVertexNormals();return g};
  const cactus=many(join([put(ribbed(.36,2.6),0,1.5,0),put(ribbed(.22,.6),-.62,1.35,0,0,0,Math.PI/2),put(ribbed(.22,.75),-1.02,1.85,0),put(ribbed(.2,.5),.58,1.75,0,0,0,Math.PI/2),put(ribbed(.2,.6),.92,2.2,0)]),through(std({color:0x4d8a4c,roughness:.75}),.85),120);
  const rock=many(lumpy(new T.IcosahedronGeometry(1,3),.13,2.6),std({color:0xb0603f},rockMap,1.4),90);
  const cone=(r,h,y,seed)=>{const g=new T.ConeGeometry(r,h,14,3),p=g.attributes.position,a=new Float32Array(p.count*3),green=new T.Color(0x1f5a48),white=new T.Color(0xf4f9ff),c=new T.Color();
    for(let i=0;i<p.count;i++){const t=.5-p.getY(i)/h,j=1+(rnd(Math.round(p.getX(i)*50)+seed*7+Math.round(p.getZ(i)*50)*3)-.5)*.3*t;p.setX(i,p.getX(i)*j);p.setZ(i,p.getZ(i)*j);c.lerpColors(white,green,smooth(.1,.95,t+(rnd(i+seed)-.5)*.5)).toArray(a,i*3)}
    g.computeVertexNormals();g.setAttribute('color',new T.BufferAttribute(a,3));g.translate(0,y,0);return g};
  const pine=many(join([paint(put(new T.CylinderGeometry(.13,.2,1.2,8),0,.5,0),0x4a3226),cone(1.35,1.9,1.7,1),cone(1.08,1.7,2.65,2),cone(.8,1.5,3.55,3),cone(.5,1.3,4.4,4)]),through(std({vertexColors:true,roughness:.85}),.5,.0035),120);
  const blade=[];for(let i=0;i<9;i++){const g=new T.PlaneGeometry(.05,.75,1,2),p=g.attributes.position;for(let k=0;k<p.count;k++){const t=p.getY(k)/.75+.5;p.setX(k,p.getX(k)*(1-t));p.setZ(k,t*t*.3)}g.translate(0,.34,0);blade.push(put(g,Math.cos(i*2.4)*.12,0,Math.sin(i*2.4)*.12,0,i*2.4))}
  for(const g of blade){const p=g.attributes.position,a=new Float32Array(p.count*3),c=new T.Color(),lo=new T.Color(0x5c3216),hi=new T.Color(0xf0bb62);for(let i=0;i<p.count;i++)c.lerpColors(lo,hi,smooth(0,.5,p.getY(i))).toArray(a,i*3);g.setAttribute('color',new T.BufferAttribute(a,3))}
  const grass=many(join(blade),through(std({vertexColors:true,roughness:.9,side:T.DoubleSide}),1.7,.28),260,false);
  // Things that rush past make speed visible: reflector posts, and telegraph poles with sagging wires.
  const mark=many(join([box(.13,1,.1,0,.4,0,0xf6efe4),box(.135,.16,.105,0,.74,0,0xff3a20)]),std({vertexColors:true,roughness:.5}),60);
  const pole=many(join([paint(put(new T.CylinderGeometry(.1,.15,14,8),0,1.6,0),0x4b3226),box(2.3,.14,.14,0,7.9,0,0x4b3226),box(1.6,.12,.12,0,7.2,0,0x4b3226)]),std({vertexColors:true,roughness:.9}),10);
  const sag=[];for(let i=0;i<8;i++){const a=i/8,b=(i+1)/8,f=t=>8-5.2*t*(1-t)*.8,g=new T.BoxGeometry(.0009,.03,1/8);const p=g.attributes.position;for(let k=0;k<p.count;k++){const t=p.getZ(k)>0?a:b;p.setY(k,p.getY(k)+f(t));p.setZ(k,-t)}sag.push(g)}
  const wire=many(join(sag),new T.MeshBasicMaterial({color:0x2a1a20}),20,false);
  // A few birds, far off.
  const birds=new T.Mesh(new T.BufferGeometry(),new T.ShaderMaterial({uniforms:U,side:T.DoubleSide,vertexShader:'attribute vec2 wing;uniform float uTime;void main(){vec3 p=position;p.y+=abs(wing.x)*sin(uTime*7.+wing.y*2.3)*.9;p.x+=sin(uTime*.05+wing.y)*5.;gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);}',fragmentShader:'uniform float uSnow;void main(){gl_FragColor=vec4(mix(vec3(.16,.07,.08),vec3(.16,.2,.3),uSnow),1.);}'}));
  {const p=[],w=[];for(let i=0;i<9;i++){const x=(i-4)*4+rnd(i)*3,y=-Math.abs(i-4)*.9+rnd(i+9)*2,z=Math.abs(i-4)*3;for(const e of[-1,1]){p.push(x,y,z-.5,x,y,z+.5,x+e*1.5,y,z+.3);w.push(0,i,0,i,e,i)}}
   birds.geometry.setAttribute('position',new T.BufferAttribute(new Float32Array(p),3));birds.geometry.setAttribute('wing',new T.BufferAttribute(new Float32Array(w),2))}
  birds.frustumCulled=false;scene.add(birds);
  const post=many(join([paint(put(new T.CylinderGeometry(.07,.07,2,8),0,1,0),0x1c5cc0)]),std({vertexColors:true,roughness:.4}),60);
  const cap=many(put(new T.CylinderGeometry(.085,.085,.45,8),0,1.8,0),std({color:0xff6a1f,roughness:.4}),40);

  // Car: smooth painted shell, tinted glass, wheels, lamps. Forward is -z.
  function shell(points,width,bevel){
    const s=new T.Shape();s.moveTo(...points[0]);for(const p of points.slice(1))p.length===2?s.lineTo(...p):s.quadraticCurveTo(...p);
    const g=new T.ExtrudeGeometry(s,{depth:width-bevel*2,bevelEnabled:true,bevelThickness:bevel,bevelSize:bevel,bevelSegments:4,curveSegments:8,steps:1});
    g.translate(0,0,-(width-bevel*2)/2);g.rotateY(Math.PI/2);return g; // shape x (rear to front) becomes -z
  }
  const body=join([shell([[-1.95,.42],[-2,.8],[-1.95,1.02,-1.6,1.04],[1,.98],[1.9,.9,2,.62],[1.95,.4]],1.86,.14)]);
  const cabin=join([shell([[-1.5,1.05],[-1.05,1.5],[-.8,1.62,-.4,1.62],[.1,1.6],[.4,1.56,.98,1.05]],1.56,.1)]);
  const roof=join([put(new T.BoxGeometry(1.16,.07,1),0,1.71,.42)]);
  const tyre=[],lamp=[],tail=[];
  for(const x of[-.88,.88])for(const z of[-1.25,1.22])tyre.push(paint(put(new T.CylinderGeometry(.37,.37,.26,20),x,.37,z,0,0,Math.PI/2),0x15131a),paint(put(new T.CylinderGeometry(.2,.2,.28,10),x,.37,z,0,0,Math.PI/2),0xb9bcc6));
  tyre.push(box(1.7,.16,.2,0,.4,2,0x1a171f),box(1.7,.16,.2,0,.4,-2,0x1a171f));
  for(const x of[-.66,.66]){lamp.push(put(new T.BoxGeometry(.4,.14,.1),x,.76,-2.06));tail.push(put(new T.BoxGeometry(.46,.13,.1),x,.84,2.08))}
  tail.push(put(new T.BoxGeometry(.9,.04,.08),0,.84,2.09));
  const G={body,cabin,roof,tyre:join(tyre),lamp:join(lamp),tail:join(tail)};
  const dark=rim(std({vertexColors:true,roughness:.55,metalness:.25})), glass=patch(std({color:0x0d1420,roughness:.06,metalness:.4,transparent:true,opacity:.86}),[],[calmLight(.35),SHARP]);
  const lampMat=patch(std({color:0x9c9078,emissive:0xfff0c8,emissiveIntensity:3}),[],[SHARP]), tailMat=patch(std({color:0xff2a1c,emissive:0xff1c0c,emissiveIntensity:4.5}),[],[SHARP]);
  // Skier, seen from behind, knees bent.
  const limb=(a,b,r)=>{const A=new T.Vector3(...a),B=new T.Vector3(...b),d=B.clone().sub(A),g=new T.CapsuleGeometry(r,d.length(),4,10);g.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0,1,0),d.normalize()));const m=A.add(B).multiplyScalar(.5);g.translate(m.x,m.y,m.z);return g};
  const S={jacket:join([limb([0,1.02,.12],[0,1.45,-.12],.24),limb([-.27,1.46,-.1],[-.5,1.1,-.22],.09),limb([.27,1.46,-.1],[.5,1.1,-.22],.09)]),
    gear:join([...[-1,1].flatMap(s=>[paint(limb([s*.14,.98,.12],[s*.2,.56,-.16],.12),0x20293c),paint(limb([s*.2,.56,-.16],[s*.2,.16,.06],.1),0x20293c),box(.17,.18,.36,s*.2,.13,0,0x11141c),box(.13,.035,1.9,s*.2,.03,-.1,0xffc23a),box(.13,.09,.16,s*.2,.07,-1.08,0xffc23a),paint(limb([s*.52,1.08,-.24],[s*.62,.12,.55],.016),0x9aa3b5)]),paint(put(new T.SphereGeometry(.19,18,14),0,1.8,-.2),0x15191f),box(.3,.1,.1,0,1.8,-.36,0xffc23a)])};
  const lit=m=>patch(m,[[HEAD,HEAD+'\nvarying vec3 vCar;'],['#include <begin_vertex>','#include <begin_vertex>\nvCar=position;']],[[HEAD,DECL+'\nvarying vec3 vCar;'],['#include <emissivemap_fragment>',`#include <emissivemap_fragment>
    float bar=0.;{float e=pow(1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.),3.);totalEmissiveRadiance+=(uGlow*.16+vec3(.05,.07,.12))*e*(.45+.55*clamp(normal.y+.2,0.,1.));
    float w=fwidth(vCar.y)*.8+.002,y=abs(vCar.y-.665-.02*vCar.x*vCar.x);bar=step(1.45,vCar.z)*smoothstep(.84,.8,abs(vCar.x));float core=bar*smoothstep(.02+w,.02,y);bar*=smoothstep(.045+w,.045,y);
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.01),bar);totalEmissiveRadiance=mix(totalEmissiveRadiance,vec3(3.2,.16,.07)*core,bar);}`],
    ['#include <opaque_fragment>',`if(bar<.01)outgoingLight*=min(1.,1.05/max(max(outgoingLight.r,max(outgoingLight.g,outgoingLight.b)),.001));\n#include <opaque_fragment>`],SHARP]);
  const paints=new Map(), paintFor=(hex,ghost,cloth)=>{const k=hex+ghost+cloth;if(!paints.has(k))paints.set(k,(cloth?rim:lit)(cloth?std({color:hex,roughness:.8,transparent:ghost,opacity:ghost?.5:1}):new T.MeshPhysicalMaterial({color:hex,roughness:.34,metalness:.55,clearcoat:1,clearcoatRoughness:.04,envMapIntensity:1.25,transparent:ghost,opacity:ghost?.5:1})));return paints.get(k)};
  // The real car: "Car Concept" (see vendor/licences), packed by part in two levels of detail. The simple one above stands in until it is here.
  const pools=[[],[],[]], used=[0,0,0];let model=null;
  const tint=std({color:0x080b12,roughness:.05,metalness:.6});patch(tint,[],[calmLight(.45),SHARP]);
  const trim=patch(std({vertexColors:true,roughness:.32,metalness:.1}),[],[calmLight(.3),SHARP]);
  const shade=new T.Mesh(new T.PlaneGeometry(3.1,5.4),new T.ShaderMaterial({transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-3,vertexShader:'varying vec2 v;void main(){v=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',fragmentShader:'varying vec2 v;void main(){vec2 q=max(abs(v)-vec2(.42,.55),0.)/vec2(.58,.45);gl_FragColor=vec4(.02,.01,.04,.78*pow(max(0.,1.-length(q)),1.8));}'}));
  shade.rotation.x=-Math.PI/2;shade.position.y=.025;
  fetch(new URL('models/car.bin',import.meta.url)).then(a=>{if(!a.ok)throw Error('car model '+a.status);return a.arrayBuffer()}).then(b=>{
    const n=new DataView(b).getUint32(0,true),list=JSON.parse(new TextDecoder().decode(new Uint8Array(b,4,n))),lods=[{},{}];let at=4+n;
    const take=(A,count)=>{const a=new A(b,at,count);at+=a.byteLength+(4-a.byteLength%4)%4;return a}; // blocks start on multiples of 4
    for(const p of list){const g=new T.BufferGeometry(),q=take(Int16Array,p.v*3),ix=take(Uint16Array,p.i),nn=take(Int8Array,p.v*3),c=take(Uint8Array,p.v);
      const P=new Float32Array(q.length),C=new Float32Array(p.v*3);for(let i=0;i<q.length;i++){P[i]=q[i]/8000;C[i]=(c[i/3|0]/255)**2.2}
      g.setAttribute('position',new T.BufferAttribute(P,3));g.setAttribute('normal',new T.BufferAttribute(new Float32Array(nn).map(x=>x/127),3));g.setAttribute('color',new T.BufferAttribute(C,3));g.setAttribute('uv',new T.BufferAttribute(new Float32Array(p.v*2),2));g.setIndex(new T.BufferAttribute(new Uint16Array(ix),1));lods[p.lod][p.k]=g}
    model=lods;for(const i of[0,2]){for(const v of pools[i])scene.remove(v);pools[i].length=used[i]=0}
  }).catch(e=>console.warn('simple car kept',e));
  function vehicle(snow,own){
    const i=snow?1:own?2:0;let v=pools[i][used[i]++];if(v)return v;
    v=new T.Group();const add=(g,m)=>{const x=new T.Mesh(g,m);x.castShadow=x.receiveShadow=true;v.add(x);return x};
    v.userData.wheels=[];
    if(snow){v.userData.paint=[add(S.jacket)];add(S.gear,dark)}
    else if(model){const g=model[own?0:1];v.userData.paint=[add(g.paint)];add(g.trim,trim);add(g.glass,tint);add(g.lamp,lampMat);add(g.tail,tailMat);
      for(const[x,z]of[[-.862,-1.097],[.862,-1.097],[-.862,1.367],[.862,1.367]]){const w=add(g.wheel,trim);w.position.set(x,.339,z);w.rotation.order='YXZ';v.userData.wheels.push(w)}}
    else{v.userData.paint=[add(G.body),add(G.roof)];add(G.cabin,glass);add(G.tyre,dark);add(G.lamp,lampMat);add(G.tail,tailMat)}
    v.userData.cast=[...v.children];if(!snow)v.add(shade.clone());
    v.rotation.order='YXZ';scene.add(v);pools[i].push(v);return v;
  }

  // Obstacles and boost pads.
  const stripes=texture(64,(x,y)=>((x+y)%32)<16?[.88,.12,.16]:[.98,.95,.9],true), wood=texture(64,(x,y)=>{const n=coarse[((y*4)%N)*N+(x*4)%N],e=Math.min(x,63-x,y,63-y)<6||Math.abs(x-y)<4,g=.75+.35*Math.sin(y*1.1+n*9)*.3+n*.3;return e?[.45*g,.25*g,.12*g]:[.75*g,.47*g,.25*g]},true);
  const board=new T.BoxGeometry(4,.62,.12);board.translate(0,.95,0);for(let i=0,u=board.attributes.uv;i<u.count;i++)u.setX(i,u.getX(i)*4);
  const cones=[];for(const x of[-1.4,0,1.4])cones.push(box(.72,.08,.72,x,.04,0,0xd84a12),...[[0,.3,.28,0xff6a1f],[.3,.52,.21,0xfff3e6],[.52,.95,.15,0xff6a1f]].map(([a,b,r,h])=>paint(put(new T.CylinderGeometry(Math.max(.04,r-(b-a)*.3),r,b-a,14),x,.06+(a+b)/2,0),h)));
  const block=[
    [[board,std({map:stripes,roughness:.35})],[join([box(.12,1.2,.5,-1.5,.6,0,0x55505c),box(.12,1.2,.5,1.5,.6,0,0x55505c)]),std({vertexColors:true,roughness:.55,metalness:.25})],[join([put(new T.SphereGeometry(.15,12,10),-1.7,1.4,0),put(new T.SphereGeometry(.15,12,10),1.7,1.4,0)]),std({color:0xffa21a,emissive:0xff8a00,emissiveIntensity:5})]],
    [[join(cones),std({vertexColors:true,roughness:.5})]],
    [[join([put(new T.BoxGeometry(1.7,1.5,1.5),-.85,.75,0,0,.2),put(new T.BoxGeometry(1.35,1.2,1.3),1,.6,.1,0,-.35),put(new T.BoxGeometry(1,.9,1),-.6,1.95,0,0,.6)]),std({map:wood,roughness:.8})]]];
  const blockPool=[[],[],[]], blockUsed=[0,0,0];
  function obstacle(k){let g=blockPool[k][blockUsed[k]++];if(!g){g=new T.Group();for(const[a,m]of block[k]){const x=new T.Mesh(a,m);x.castShadow=x.receiveShadow=true;g.add(x)}scene.add(g);blockPool[k].push(g)}return g}
  const padMat=new T.ShaderMaterial({uniforms:U,transparent:true,depthWrite:false,vertexShader:'varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:'varying vec2 v;uniform float uTime;void main(){vec2 p=v*2.-1.;float e=smoothstep(1.,.86,max(abs(p.x),abs(p.y))),c=fract(v.y*3.+abs(p.x)*.55-uTime*1.6);float a=smoothstep(.0,.08,c)*smoothstep(.5,.42,c)*smoothstep(.82,.74,abs(p.x));gl_FragColor=vec4(mix(vec3(.0,.35,.34),vec3(3.4,2.5,.7),a),e*(.72+.28*a));}'});
  const pads=[];for(let i=0;i<4;i++){const m=new T.Mesh(new T.PlaneGeometry(4,5.4),padMat);m.rotation.order='YXZ';m.rotation.x=-Math.PI/2;m.visible=false;scene.add(m);pads.push(m)}
  // Boost: flames and a translucent bubble.
  const flameMat=new T.ShaderMaterial({uniforms:U,transparent:true,depthWrite:false,blending:T.AdditiveBlending,premultipliedAlpha:true,side:T.DoubleSide,vertexShader:'varying vec2 v;uniform float uTime;void main(){v=uv;vec3 p=position;p.xz*=1.+.18*sin(uTime*50.+p.y*7.);gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);}',fragmentShader:'varying vec2 v;void main(){float t=v.y;gl_FragColor=vec4(mix(vec3(6.,3.4,1.),vec3(3.,.5,.1),t)*(1.-t),0.);}'});
  const flame=new T.Group();for(const x of[-.5,.5]){const g=new T.ConeGeometry(.24,2.4,14,6,true);g.rotateX(Math.PI/2);g.translate(x,.52,3.2);flame.add(new T.Mesh(g,flameMat))}
  const bubble=new T.Mesh(new T.SphereGeometry(2.9,32,20),new T.ShaderMaterial({transparent:true,depthWrite:false,blending:T.AdditiveBlending,premultipliedAlpha:true,vertexShader:'varying float f;void main(){vec4 p=modelViewMatrix*vec4(position,1.);f=1.-abs(dot(normalize(p.xyz),normalize(normalMatrix*normal)));gl_Position=projectionMatrix*p;}',fragmentShader:'varying float f;void main(){gl_FragColor=vec4(vec3(.25,1.1,1.)*pow(f,3.)*.8,0.);}'}));
  flame.add(bubble);scene.add(flame);
  // Ski tracks.
  const TR=90, track=new T.Mesh(new T.BufferGeometry(),new T.MeshStandardMaterial({color:0x9fb9dc,roughness:.7,transparent:true,opacity:.75,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2}));
  {const ix=[];for(let s=0;s<2;s++)for(let i=0;i<TR-1;i++){const a=(s*TR+i)*2;ix.push(a,a+1,a+2,a+1,a+3,a+2)}track.geometry.setIndex(ix);
   const n=new Float32Array(TR*12);for(let i=1;i<n.length;i+=3)n[i]=1;track.geometry.setAttribute('normal',new T.BufferAttribute(n,3));track.geometry.setAttribute('position',new T.BufferAttribute(new Float32Array(TR*12),3))}
  track.frustumCulled=false;track.receiveShadow=true;scene.add(track);

  /* ---------- particles: dust, snow, spray, sparks ---------- */
  const PN=340, P=[], pg=new T.BufferGeometry();
  pg.setAttribute('position',new T.BufferAttribute(new Float32Array(PN*3),3));pg.setAttribute('tint',new T.BufferAttribute(new Float32Array(PN*4),4));pg.setAttribute('size',new T.BufferAttribute(new Float32Array(PN),1));
  const points=new T.Points(pg,new T.ShaderMaterial({uniforms:{uH:{value:800}},transparent:true,blending:T.CustomBlending,blendSrcAlpha:T.ZeroFactor,blendDstAlpha:T.OneFactor,depthWrite:false,
    vertexShader:'attribute vec4 tint;attribute float size;varying vec4 c;uniform float uH;void main(){c=tint;vec4 p=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*p;gl_PointSize=clamp(size*uH/-p.z,1.,180.);}',
    fragmentShader:'varying vec4 c;void main(){float d=length(gl_PointCoord-.5)*2.;gl_FragColor=vec4(c.rgb,c.a*smoothstep(1.,.1,d));}'}));
  points.frustumCulled=false;points.renderOrder=5;scene.add(points);
  const emit=(x,y,h,vx,vy,vh,life,size,rgb,a)=>{if(P.length<PN-60)P.push({x,y,h,vx,vy,vh,life,t:life,size,rgb,a})};
  const motes=Array.from({length:56},(_,i)=>({x:rnd(i)*36-18,y:rnd(i+99)*46-6,h:rnd(i+200)*9+.3}));

  /* ---------- finishing pass ---------- */
  const opts={type:T.HalfFloatType,generateMipmaps:true,minFilter:T.LinearMipmapLinearFilter};
  const main=new T.WebGLRenderTarget(4,4,{...opts,samples:4,depthTexture:new T.DepthTexture(4,4,T.UnsignedIntType)});
  const mirror=new T.WebGLRenderTarget(4,4,opts);U.uRefl.value=mirror.texture;
  const F={tC:{value:main.texture},tD:{value:main.depthTexture},uRes:U.uRes,uP:{value:new T.Matrix4()},uPi:{value:new T.Matrix4()},uSunS:{value:new T.Vector3()},uSunV:U.uSunV,uMove:{value:new T.Vector3()},uCar:{value:new T.Vector4()},uSnow:U.uSnow,uTime:U.uTime,uDusk:U.uDusk,uRush:{value:0},uLite:{value:0},uBoost:{value:0}};
  const finish=new T.Mesh(new T.PlaneGeometry(2,2),new T.ShaderMaterial({uniforms:F,depthTest:false,depthWrite:false,vertexShader:'varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}',fragmentShader:`
  varying vec2 v;uniform sampler2D tC,tD;uniform vec2 uRes;uniform mat4 uP,uPi;uniform vec3 uSunS,uSunV,uMove;uniform vec4 uCar;uniform float uSnow,uTime,uBoost,uDusk,uRush,uLite;
  vec3 at(vec2 u,float d){vec4 p=uPi*vec4(vec3(u,d)*2.-1.,1.);return p.xyz/p.w;}
  void main(){
    float d=texture2D(tD,v).r,far=step(.99999,d);vec3 p=at(v,d);
    float j=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
    // Motion blur, along the path each point took; the player's own vehicle stays sharp.
    vec4 q=uP*vec4(p-uMove,1.);vec2 mv=(v-(q.xy/q.w*.5+.5))*(1.-far);mv*=.6*min(1.,.045/max(length(mv),1e-4));
    vec2 e=(v-uCar.xy)/uCar.zw;mv*=smoothstep(.35,1.1,length(e));
    float keep=clamp(texture2D(tC,v).a,0.,1.);
    // At high speed the blur also splits colours a little and pulls outwards at the edges, like a lens under strain.
    vec2 out_=(v-.5);mv+=out_*dot(out_,out_)*.035*uRush*smoothstep(.75,1.5,length(e));mv*=keep;
    vec3 c=vec3(0.),sum=vec3(0.);for(int i=0;i<7;i++){float t=(float(i)+.5)/7.;vec4 k=texture2D(tC,v+mv*((float(i)+j)/7.-.5));vec3 g=mix(vec3(1.),vec3(2.*t,1.,2.-2.*t),uRush*.25)*(keep>.5?clamp(k.a,.001,1.):1.);c+=min(k.rgb,vec3(30.))*g;sum+=g;}c/=sum; // vehicles do not smear into the ground
    // Sharpening, where the picture is not blurred by movement.
    {vec2 q1=1./uRes;vec3 e1=texture2D(tC,v+vec2(q1.x,0.)).rgb,e2=texture2D(tC,v-vec2(q1.x,0.)).rgb,e3=texture2D(tC,v+vec2(0.,q1.y)).rgb,e4=texture2D(tC,v-vec2(0.,q1.y)).rgb;
    vec3 lo=min(c,min(min(e1,e2),min(e3,e4))),hi=max(c,max(max(e1,e2),max(e3,e4)));c=clamp(c+(c-(e1+e2+e3+e4)*.25)*.35*smoothstep(.012,.0,length(mv)),lo,hi);}
    // Ambient occlusion: how much nearby surfaces close in on this point.
    if(uLite<.5&&far<.5&&-p.z<70.){
      vec2 t=1./uRes;vec3 a1=at(v+vec2(t.x,0.),texture2D(tD,v+vec2(t.x,0.)).r)-p,a2=p-at(v-vec2(t.x,0.),texture2D(tD,v-vec2(t.x,0.)).r),b1=at(v+vec2(0.,t.y),texture2D(tD,v+vec2(0.,t.y)).r)-p,b2=p-at(v-vec2(0.,t.y),texture2D(tD,v-vec2(0.,t.y)).r);
      vec3 n=normalize(cross(abs(a1.z)<abs(a2.z)?a1:a2,abs(b1.z)<abs(b2.z)?b1:b2));float o=0.,r=1.1*uP[1][1]*.5/-p.z;
      for(int i=0;i<9;i++){float f=(float(i)+j)/9.,a=(float(i)+j)*2.4;vec2 u=v+vec2(cos(a)*uRes.y/uRes.x,sin(a))*r*f;vec3 w=at(u,texture2D(tD,u).r)-p;float l=dot(w,w);o+=max(0.,dot(w,n)-.03-.0025*-p.z)/(l+.12)*step(l,3.2);}
      c*=1.-.62*clamp(o/9.*1.7,0.,1.)*smoothstep(70.,40.,-p.z);
    }
    // Haze that glows towards the sun, then light shafts cut out by whatever stands in front of the sky.
    vec3 dir=normalize(p);float s=max(dot(dir,uSunV),0.);
    vec3 warm=mix(vec3(2.1,.95,.42),vec3(1.25,1.2,1.15),uSnow),air=mix(vec3(.8,.38,.28),vec3(.5,.68,.98),uSnow)+warm*pow(s,8.)*.28;air*=mix(vec3(1.),vec3(.62,.42,.72),uDusk);warm*=1.-.5*uDusk;
    c=mix(c,air,(1.-far)*(1.-exp(-max(0.,-p.z-14.)*mix(.0036,.0034,uSnow))));
    if(uSunS.z>0.){vec2 st=(uSunS.xy-v)/14.;float g=0.;for(int i=0;i<14;i++){vec2 u=v+st*(float(i)+j);g+=step(.99999,texture2D(tD,u).r)*(1.-float(i)/20.);}
      c+=warm*g/14.*pow(max(0.,1.-length((uSunS.xy-v)*vec2(uRes.x/uRes.y,1.))*1.05),2.)*mix(.17,.12,uSnow)*uSunS.z;}
    vec3 b=textureLod(tC,v,3.).rgb*.4+textureLod(tC,v,4.4).rgb*.35+textureLod(tC,v,5.6).rgb*.25;c+=max(b-1.1,0.)*.16;
    // Colour grading: exposure, film curve, cool shadows and warm lights, richer colour, darker corners, fine grain.
    c*=mix(.82,.74,uSnow)*(1.+.12*uBoost);c=clamp(c*(2.51*c+.03)/(c*(2.43*c+.59)+.14),0.,1.);
    float l=dot(c,vec3(.2126,.7152,.0722));c+=mix(mix(vec3(.0,.004,.03),vec3(-.004,.004,.022),uSnow),mix(vec3(.035,.008,-.03),vec3(.014,.006,-.008),uSnow),smoothstep(.05,.8,l));
    c=mix(vec3(l),c,1.14);c*=1.-.3*pow(length((v-.5)*vec2(1.05,.95))*1.35,3.);
    c=pow(clamp(c,0.,1.),vec3(1./2.2));c+=(j-.5)*.018;gl_FragColor=vec4(c,1.);
  }`}));
  finish.frustumCulled=false;const last=new T.Scene();last.add(finish);const flat=new T.OrthographicCamera(-1,1,1,-1,0,1);

  /* ---------- size and quality ---------- */
  let W=1,H=1,quality=1,slow=0,fast=0,mean=16,kind=-1,frames=0,warm=0;
  function size(w,h){
    W=w;H=h;const k=Math.min(devicePixelRatio||1,2)*quality,x=Math.max(2,Math.round(w*k)),y=Math.max(2,Math.round(h*k));
    R.setPixelRatio(1);R.setSize(x,y,false);main.setSize(x,y);mirror.setSize(Math.ceil(x*.4),Math.ceil(y*.4));U.uRes.value.set(x,y);points.material.uniforms.uH.value=y*.5/Math.tan(FOV*Math.PI/360);
  }
  const api={auto:true,tooSlow:false,size,render,kick,groundX,project,dispose(){R.dispose()},get quality(){return quality}};
  // First lighter effects, then fewer pixels, never below 60%.
  const LEVELS=[[1,0],[1,1],[.85,1],[.72,1],[.6,1]];let step=0,base=0,before=0,since=0,hold=0,fails=0;
  const level=()=>{const q=quality;[quality,F.uLite.value]=LEVELS[step];if(q!==quality)size(W,H)};
  // Fewer pixels when the phone cannot keep up; if even that fails, game.js goes back to the flat picture.
  function pace(ms){
    if(!api.auto||ms>2000||warm++<12)return;mean+=(ms-mean)*clamp(ms/500,.03,.3);  // over 2 s: the page was asleep
    since+=ms;hold-=ms;
    if(before){if(since<1800)return;
      // Did that help? If not, drawing is not what is slow (following the eyes may be): give the sharpness back.
      if(mean>before*.93){if(step===1){step=2;since=0;level();return}step=base;level();hold=15000;fails++}else fails=0;before=0;slow=0;return}
    if(mean>27){fast=0;if((slow+=ms)>1200&&(hold<=0||mean>70)){slow=0;if(step<LEVELS.length-1&&fails<3){before=mean;base=step;since=0;step++;level()}else if(mean>70)api.tooSlow=true}}
    else{slow=0;if(mean<17.6&&step&&++fast>900){fast=0;step--;level()}}
  }
  function season(snow){
    kind=snow;U.uSnow.value=snow;
    const az=snow?-.2:.13,el=snow?.26:.17;U.uSun.value.set(Math.sin(az)*Math.cos(el),Math.sin(el),-Math.cos(az)*Math.cos(el));
    sun.color.set(snow?0xfff0d8:0xffb877);sun.intensity=snow?3.1:4.4;U.uGlow.value.set(snow?0xfff0d8:0xffc27a).multiplyScalar(snow?1.6:2.4);
    fill.color.set(snow?0xbdd8ff:0xffc9a8);fill.groundColor.set(snow?0xdfeaff:0xb5694a);fill.intensity=snow?.55:.9;
    road.material=roadMat[snow];ground.material=groundMat[snow];rock.material.color.set(snow?0x8a94a6:0xb0603f);
  }

  // The camera never turns sideways, so a screen column and a distance ahead give one place on the road.
  const tanV=Math.tan(FOV*Math.PI/360), deep=ahead=>HIGH*Math.sin(PITCH)+(back+ahead*K)*Math.cos(PITCH);
  let fov=FOV,back=BACK,tan=tanV,shake=0;
  function kick(v){shake=Math.max(shake,v)}
  function groundX(px,ahead){return(px/W*2-1)*(W/H)*tan*deep(ahead)/K}
  const DUSK=new T.Color(0xff6f7d);
  const V=new T.Vector3(), M=new T.Matrix4(), Q=new T.Quaternion(), UP=new T.Vector3(0,1,0), SC=new T.Vector3();
  function project(x,y,h){V.set((x-api.cx)*K,h,-(y-api.cy)*K).project(cam);return V.z>1?null:{x:(V.x+1)/2*W,y:(1-V.y)/2*H}}

  function render(s,dt,ms){
    pace(ms);frames++;
    const snow=s.snow?1:0;if(kind!==snow)season(snow);
    const cx=api.cx=s.camX,cy=api.cy=s.car.y,X=x=>(x-cx)*K,Z=y=>-(y-cy)*K;
    U.uTime.value=(U.uTime.value+dt)%600;U.uHalf.value=s.half*K;
    // camera, shifted so that the vehicle stays clear of an open panel
    // The view widens with speed and lags behind a push. Shakes are short, and never sideways, so aiming by eye stays true.
    const rush=s.moving?smooth(230,900,s.car.v):0,ease=1-Math.exp(-dt*3);
    fov+=(FOV+(s.calm?0:rush*13+Math.min(1,s.boost)*5)-fov)*ease;back+=(BACK+(s.calm?0:clamp(s.push,-1,1)*.9)-back)*ease;tan=Math.tan(fov*Math.PI/360);
    shake=Math.max(0,shake-dt*2.4);const T0=U.uTime.value,buzz=s.calm?0:shake*shake*.5+(s.moving?(s.off>0?.05:0)+rush*.012+(s.boost>.5?.02:0):0);
    F.uRush.value+=((s.calm?0:Math.min(1,rush*.6+(s.boost>.5?.6:0)))-F.uRush.value)*ease;
    cam.fov=fov;cam.aspect=W/H;cam.position.set(0,HIGH+Math.sin(T0*61)*buzz,back+Math.sin(T0*47)*buzz*.6);cam.rotation.set(-PITCH+Math.sin(T0*53)*buzz*.03,0,s.calm?0:Math.sin(T0*39)*shake*shake*.03);
    // Time of day: from golden light to dusk and back, every 2400 m.
    const dusk=U.uDusk.value=smooth(.1,.95,.5-.5*Math.cos(s.car.y/24000*6.2832));environment(snow);U.uOrigin.value.set(s.camX*K,-s.car.y*K);
    sun.intensity=(snow?2.4:3.3)*(1-.62*dusk);sun.color.set(snow?0xfff0d8:0xffb877).lerp(DUSK,dusk*.7);U.uGlow.value.set(snow?0xfff0d8:0xffc27a).lerp(DUSK,dusk*.6).multiplyScalar((snow?1.6:2.4)*(1-.45*dusk));
    fill.intensity=(snow?.55:.9)*(1-.2*dusk);scene.environmentIntensity=(snow?.62:.8)*(1+.35*dusk);lampMat.emissiveIntensity=.12+.5*dusk;
    if(s.shiftX||s.shiftY)cam.setViewOffset(W,H,s.shiftX,s.shiftY,W,H);else cam.clearViewOffset();
    cam.updateProjectionMatrix();cam.updateMatrixWorld();
    sky.position.copy(cam.position);
    const L=U.uSun.value;U.uSunV.value.copy(L).transformDirection(cam.matrixWorldInverse);
    sun.target.position.set(0,0,-14);sun.position.set(L.x*60,Math.max(L.y,.4)*62,-14+L.z*60);sun.target.updateMatrixWorld();

    // road and land, on fixed rows so that nothing swims
    const base=Math.floor((cy-260)/STEP)*STEP, wrap=Math.floor(base*K/240)*240, dash=Math.floor(base/64), half=s.half*K;
    const a=road.geometry.attributes,b=ground.geometry.attributes;
    for(let r=0;r<ROWS;r++){
      const y=base+(r<84?r*STEP:(84+(r-84)*(1+(r-84)*.12))*STEP), mid=X(s.roadX(y)), z=Z(y), along=y*K;
      for(let c=0;c<5;c++){const i=r*5+c,u=(c/2-1)*(half+.55);a.position.setXYZ(i,mid+u,0,z);a.normal.setXYZ(i,0,1,0);a.uv.setXY(i,u/2.5,(along-wrap)/2.5);a.aRoad.setXYZ(i,u,along-wrap,y/64-dash)}
      for(let c=0;c<LC;c++){const i=r*LC+c,o=land[c],side=o<0?0:3,far=Math.abs(o),x=o+(o?Math.sign(o)*half:0),h=height(far,along,side);
        const hx=(height(far+1,along,side)-h)*Math.sign(o||1),hz=height(far,along+1,side)-h,l=Math.hypot(hx,1,hz);
        b.position.setXYZ(i,mid+x,h,z);b.normal.setXYZ(i,-hx/l,1/l,hz/l);b.uv.setXY(i,(s.roadX(y)*K+x)/6,(along-wrap)/6);b.aRoad.setXYZ(i,far+side*20,along-wrap,o||.001)}
    }
    for(const g of[a,b])for(const k in g)g[k].needsUpdate=true;

    // scenery
    const n={cactus:0,rock:0,pine:0,grass:0,post:0,cap:0,mark:0,pole:0,wire:0}, set=(m,k,x,y,z,sx,sy,turn)=>{if(n[k]>=m.instanceMatrix.count)return;M.compose(V.set(x,y,z),Q.setFromAxisAngle(UP,turn),SC.set(sx,sy,sx));m.setMatrixAt(n[k]++,M)};
    for(const o of s.scenery(cy-230,cy+3600)){
      const off=(o.x-s.roadX(o.y))*K,h=height(Math.abs(off)-half,o.y*K,off<0?0:3),k=o.r*K,t=rnd(Math.round(o.y))*6.28;
      if(o.rock)set(rock,'rock',X(o.x),h+k*.25,Z(o.y),k*1.15,k*.85,t);
      else if(snow)set(pine,'pine',X(o.x),h-.1,Z(o.y),k*1.05,k*1.15,t);else set(cactus,'cactus',X(o.x),h-.1,Z(o.y),k*.85,k*.95,(t-3.14)*.25);
    }
    if(!snow){
      for(let i=Math.floor((cy-200)/300);i<(cy+3600)/300;i++)for(const side of[-1,1])set(mark,'mark',X(s.roadX(i*300))+side*(half+.75),-.05,Z(i*300),1,1,0);
      const px=i=>X(s.roadX(i*640))-half-8.5;
      for(let i=Math.floor((cy-640)/640);i<(cy+3600)/640;i++){const x=px(i),z=Z(i*640),x2=px(i+1),z2=Z((i+1)*640),l=Math.hypot(x2-x,z2-z),turn=Math.atan2(x-x2,z-z2);set(pole,'pole',x,0,z,1,1,turn);for(const e of[-1.05,1.05])set(wire,'wire',x+e*Math.cos(turn),0,z-e*Math.sin(turn),l,1,turn)}
    }
    birds.position.set(((-cx*K*.2+9)%60+60)%60-30,snow?46:40,-170);
    if(!snow)for(let i=Math.floor((cy-180)/18);i<(cy+1900)/18;i++)for(const side of[-1,1]){const q=i*2+(side>0?1:0);if(rnd(q+.17)<.42)continue;
      const o=half+.9+rnd(q+.7)**2*13,y=i*18+rnd(q)*16;set(grass,'grass',X(s.roadX(y))+side*o,height(o-half,y*K,side<0?0:3)-.03,Z(y),.7+rnd(q+.4)*.9,.6+rnd(q+.5)*.9,rnd(q+.9)*6)}
    else for(let i=Math.floor((cy-200)/170);i<(cy+3600)/170;i++)for(const side of[-1,1]){const x=X(s.roadX(i*170))+side*(half+.35);set(post,'post',x,-.1,Z(i*170),1,1,0);if(side>0)set(cap,'cap',x,-.1,Z(i*170),1,1,0)}
    for(const[m,k]of[[mark,'mark'],[pole,'pole'],[wire,'wire'],[cactus,'cactus'],[rock,'rock'],[pine,'pine'],[grass,'grass'],[post,'post'],[cap,'cap']]){m.count=n[k];m.visible=n[k]>0;m.instanceMatrix.needsUpdate=true}

    // vehicles
    used.fill(0);
    const place=(o,colour,ghost,own)=>{const g=vehicle(snow,own),m=paintFor(colour,ghost,!!snow);for(const p of g.userData.paint)p.material=m;
      const f=o.fly||0;g.visible=true;g.position.set(X(o.x),f*7*(1-f*.6)+(own&&!snow?Math.sin(U.uTime.value*37)*.008*Math.min(1,s.car.v/300):0),Z(o.y));
      g.rotation.set(f*5+(own&&!snow?-s.push*.045:0),-o.a,own?(snow?-s.steer*.42:s.steer*.085):f*3);for(const x of g.userData.cast)x.castShadow=!ghost;
      g.userData.wheels.forEach((w,i)=>{const right=i%2,spin=(o.y*K/.339)%6.2832;w.rotation.set(right?spin:-spin,(right?Math.PI:0)-(i<2&&own?s.steer*.38:0),0)});return g};
    place(s.car,s.colour,false,true);for(const o of s.traffic)if(o.x!==undefined)place(o,o.colour,false,false);for(const o of s.ghosts)place(o,o.colour,true,false);
    for(const i of[0,1,2])for(let k=used[i];k<pools[i].length;k++)pools[i][k].visible=false;
    blockUsed.fill(0);for(const o of s.blocks){const g=obstacle(o.kind),f=o.fly||0;g.position.set(X(o.x),f*7*(1-f*.6),Z(o.y));g.rotation.set(f*6,-o.a,f*4);g.visible=true}
    for(let k=0;k<3;k++)for(let i=blockUsed[k];i<blockPool[k].length;i++)blockPool[k][i].visible=false;
    pads.forEach((m,i)=>{const p=s.pads[i];m.visible=!!p&&!p.used;if(p){m.position.set(X(p.x),.03,Z(p.y));m.rotation.y=-p.a}});
    flame.visible=s.boost>0;if(s.boost>0){flame.position.set(X(s.car.x),0,0);flame.rotation.y=-s.car.a;flame.scale.setScalar(Math.min(1,s.boost*2));}
    track.visible=!!snow&&s.trail.length>2;
    if(track.visible){const p=track.geometry.attributes.position,l=s.trail;for(let d=0;d<2;d++)for(let i=0;i<TR;i++){const t=l[Math.min(i,l.length-1)],c=Math.cos(t.a),q=Math.sin(t.a);for(let e=0;e<2;e++){const o=(d?.2:-.2)+(e?.07:-.07);p.setXYZ((d*TR+i)*2+e,X(t.x)+c*o,.012,Z(t.y)+q*o)}}p.needsUpdate=true}

    // particles
    const v=s.car.v,go=s.moving;
    if(go&&v>40){const c=Math.cos(s.car.a),q=Math.sin(s.car.a),many_=(s.off>0?4:snow?1+Math.abs(s.steer)*4:.7)*dt*60;
      for(let i=0;i<many_+rnd(frames)-.5;i++){const e=rnd(frames*3+i)<.5?-1:1,r=rnd(frames+i*7),w=snow?3:13;
        emit(s.car.x+c*e*w-q*(snow?20:28),s.car.y-q*e*w-c*(snow?20:28),.05,(r-.5)*50-(snow?s.steer*90:0),v*.35,(.6+r*1.6)*(snow?1+Math.abs(s.steer)*1.4:1),.5+r*.6,snow?.2+r*.3:s.off>0?.7+r*.9:.4+r*.5,snow?[1.25,1.35,1.55]:[1.35,.78,.48],s.off>0?.4:snow?.12+Math.abs(s.steer)*.4:.06)}}
    const pa=pg.attributes;let c=0;
    const dot=(x,y,z,size,r,g,b,al)=>{if(c>=PN)return;pa.position.setXYZ(c,x,y,z);pa.tint.setXYZW(c,r,g,b,al);pa.size.setX(c,size);c++};
    for(let i=P.length-1;i>=0;i--){const p=P[i];p.t-=dt;if(p.t<=0){P.splice(i,1);continue}p.x+=p.vx*dt;p.y+=p.vy*dt;p.h=Math.max(.03,p.h+p.vh*dt);p.vh-=1.6*dt;const k=p.t/p.life;dot(X(p.x),p.h,Z(p.y),p.size*(1.6-k*.6),...p.rgb,p.a*k)}
    for(const p of s.bits)dot(X(p.x),.4+(1-(p.t-.3)**2)*1.4,Z(p.y),p.r*K*.9,...(snow?[2,2.2,2.5]:[7,3.2,.9]),Math.min(1,p.t*3));
    // snowflakes, or dust hanging in the light, in a box that travels with the camera
    if(snow)for(const m of motes){m.h-=(snow?1.1:.05)*dt;if(m.h<.1)m.h+=9;const x=((m.x-cx*K+Math.sin(U.uTime.value*.7+m.y)*.4+18)%36+36)%36-18,y=((m.y-cy*K+6)%46+46)%46-6;dot(x,m.h,-y,.09,1,1.04,1.12,.4)}
    pg.setDrawRange(0,c);for(const k in pa)pa[k].needsUpdate=true;

    /* draw */
    under.position.copy(cam.position);under.position.y*=-1;under.rotation.set(-cam.rotation.x,0,-cam.rotation.z);under.updateMatrixWorld();
    under.projectionMatrix.copy(cam.projectionMatrix);under.projectionMatrix.elements[9]*=-1;under.projectionMatrixInverse.copy(under.projectionMatrix).invert();
    road.visible=ground.visible=points.visible=grass.visible=track.visible=birds.visible=wire.visible=false;const shown=pads.map(m=>m.visible);pads.forEach(m=>m.visible=false);
    sky.position.copy(under.position);sky.updateMatrixWorld();
    R.shadowMap.autoUpdate=true;R.setRenderTarget(mirror);R.render(scene,under);
    sky.position.copy(cam.position);road.visible=ground.visible=points.visible=birds.visible=true;wire.visible=n.wire>0;grass.visible=n.grass>0;track.visible=!!snow&&s.trail.length>2;pads.forEach((m,i)=>m.visible=shown[i]);
    R.shadowMap.autoUpdate=false;R.setRenderTarget(main);R.render(scene,cam);
    F.uP.value.copy(cam.projectionMatrix);F.uPi.value.copy(cam.projectionMatrixInverse);
    V.copy(cam.position).addScaledVector(L,300).project(cam);const edge=Math.max(Math.abs(V.x),Math.abs(V.y));F.uSunS.value.set(V.x*.5+.5,V.y*.5+.5,V.z<1?smooth(1.9,1,edge):0);
    // how far the world slides past during one exposure (1/45 s)
    F.uMove.value.set(-s.drift*K,0,s.calm||!go?0:v*K).multiplyScalar(1/45).transformDirectionless(cam.matrixWorldInverse);
    const o=project(s.car.x,cy,.9);F.uCar.value.set(o.x/W,1-o.y/H,.17*Math.min(1,H/W*.62),.1);F.uBoost.value=Math.min(1,s.boost);
    R.setRenderTarget(null);R.render(last,flat);
  }
  // Turn a movement into camera space without making it unit length.
  T.Vector3.prototype.transformDirectionless=function(m){const l=this.length();return l?this.transformDirection(m).multiplyScalar(l):this};
  return api;
}
