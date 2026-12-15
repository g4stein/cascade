import * as T from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'

// Last Ticket only. The host owns the clock and the ordered trace prefix.
export function mountTheater(host, {onLost = () => {}, onReady = () => {}} = {}) {
  const renderer = new T.WebGLRenderer({antialias:true,alpha:true,powerPreference:'low-power'})
  const canvas=renderer.domElement
  canvas.setAttribute('aria-hidden','true')
  canvas.style.cssText='display:block;width:100%;height:100%;touch-action:pan-y;cursor:grab;opacity:0'
  renderer.shadowMap.enabled=true
  renderer.shadowMap.type=T.PCFShadowMap
  renderer.shadowMap.autoUpdate=false
  const world=new T.Scene(), camera=new T.OrthographicCamera(-8,8,5,-5,.1,70)
  const sky=new T.HemisphereLight(0xf7f9ff,0xd9b39b,1.9)
  const sun=new T.DirectionalLight(0xfff3e8,2.25)
  sun.position.set(-4.9,14.5,8.2)
  sun.castShadow=true
  sun.shadow.mapSize.set(1024,1024)
  Object.assign(sun.shadow.camera,{left:-9,right:9,top:9,bottom:-9,near:.5,far:36})
  sun.shadow.radius=3.7
  sun.shadow.normalBias=.012
  sun.shadow.bias=-.00018
  const fill=new T.DirectionalLight(0xffefde,.7)
  fill.position.set(7,3,-3)
  world.add(sun,sky,fill)
  // Keep luminous edges readable at laptop resolutions.
  const ground=new T.Mesh(new T.PlaneGeometry(65,65),new T.ShadowMaterial({color:0x231c29,opacity:.145}))
  ground.rotation.x=-Math.PI/2
  ground.position.y=-.19
  ground.receiveShadow=true
  world.add(ground)
  // Broad penumbra beneath the base
  const pad=document.createElement('canvas')
  pad.width=768;pad.height=600
  const pc=pad.getContext('2d')
  pc.filter='blur(26px)'
  pc.fillRect(89,80,590,440)
  const shade=new T.Mesh(new T.PlaneGeometry(17,12.6),new T.MeshBasicMaterial({map:new T.CanvasTexture(pad),color:0x443421,transparent:true,opacity:.26,depthWrite:false}))
  shade.rotation.x=-Math.PI/2
  shade.position.set(.044,-.179,-.9)
  world.add(shade)
  const ivory=0xe6d5c9, cream=0xffefdf, stone=0xb49c89, brass=0xb57432, gold=0xffca76, dark=0x472426, velvet=0x7a081b, red=0xad0d25, black=0x30232a, glass=0x543738
  const bulb='lit', glow=new T.MeshBasicMaterial({color:0xffefb8}), matte=new T.MeshStandardMaterial({roughness:.84}), metal=new T.MeshStandardMaterial({roughness:.23,metalness:.56})
  // A small procedural studio environment for bronze, glass and silk highlights.
  const envCanvas=document.createElement('canvas')
  envCanvas.width=512;envCanvas.height=256
  const ec=envCanvas.getContext('2d')
  ec.fillStyle='#4d3330';ec.fillRect(0,0,512,256)
  ec.fillStyle='#af9d91';ec.fillRect(0,132,512,124)
  ec.fillStyle='#ffe3bb'
  for(let i=0;i<24;i++)ec.fillRect((i*113)%512,38+i%3*18,4+i%5,66)
  ec.fillStyle='#fff5e9';ec.fillRect(0,0,512,28);ec.fillRect(161,68,60,60);ec.fillRect(401,32,56,78)
  const env=new T.CanvasTexture(envCanvas)
  env.colorSpace=T.SRGBColorSpace
  env.mapping=T.EquirectangularReflectionMapping
  metal.envMap=env;metal.envMapIntensity=1.35
  // Fine, world-space limestone and velvet grain. Use a fixed pattern so scrubbing is stable.
  matte.onBeforeCompile=shader=>{
    shader.vertexShader='varying vec3 stonePos;\n'+shader.vertexShader.replace('#include <project_vertex>',`#include <project_vertex>
    vec4 at=vec4(transformed,1.);
    #ifdef USE_INSTANCING
    at=instanceMatrix*at;
    #endif
    stonePos=at.xyz;`)
    shader.fragmentShader='varying vec3 stonePos;\n'+shader.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
    vec3 k=fract(floor(stonePos*115.)*vec3(.1031,.103,.0973));
    k+=dot(k,k.yxz+33.33);
    float grit=fract((k.x+k.y)*k.z);
    diffuseColor.rgb*=.916+.13*grit;`)
  }
  let longHall=false
  const stretch=1.44, back=z=>2.54+(z-2.54)*stretch
  const primitive={box:new T.BoxGeometry(),round:new RoundedBoxGeometry(1,1,1,1,.14),post:new T.CylinderGeometry(1,1,1,16),orb:new T.SphereGeometry(1,10,7)}
  const batches=new Map(), temp=new T.Object3D()
  function part(kind,col,x,y,z,w,h,d,ry=0,rx=0,rz=0){
    const mat=col===bulb?glow:col===gold||col===brass?metal:matte
    const key=kind+mat.id
    if(!batches.has(key))batches.set(key,{kind,mat,parts:[]})
    if(longHall){z=back(z);if(kind==='box'||kind==='round')d*=stretch}
    temp.position.set(x,y,z)
    temp.scale.set(w,h,d)
    temp.rotation.set(rx,ry,rz,'YXZ')
    temp.updateMatrix()
    batches.get(key).parts.push([temp.matrix.clone(),new T.Color(col===bulb?0xffffff:col)])
  }
  const box=(...args)=>part('box',...args), round=(...args)=>part('round',...args)
  const post=(col,x,y,z,r,h)=>part('post',col,x,y,z,r,h,r)
  const orb=(col,x,y,z,r,h=r,d=r)=>part('orb',col,x,y,z,r,h,d)
  function rod(col,a,b,r=.03){
    const start=new T.Vector3(...a),end=new T.Vector3(...b)
    const v=end.clone().sub(start),mid=start.lerp(end,.5)
    const e=new T.Euler().setFromQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0,1,0),v.clone().normalize()),'YXZ')
    part('post',col,...mid.toArray(),r,v.length,r,e.y,e.x,e.z)
  }
  // Additive warm lamp halos are depth-tested, so hidden lamps stay hidden.
  const halo=document.createElement('canvas')
  halo.width=halo.height=96
  const hc=halo.getContext('2d'),grad=hc.createRadialGradient(48,48,0,48,48,48)
  for(const [r,a] of [[0,1],[.135,.68],[.22,.31],[.45,.081],[1,0]])grad.addColorStop(r,'rgba(255,168,70,'+a+')')
  hc.fillStyle=grad;hc.fillRect(0,0,96,96)
  const glowMap=new T.CanvasTexture(halo)
  const sparkle=new T.SpriteMaterial({map:glowMap,transparent:true,blending:T.AdditiveBlending,depthWrite:false,opacity:.69})
  function flare(x,y,z,scale){
    const f=new T.Sprite(sparkle);f.scale.setScalar(scale);f.position.set(x,y,z);world.add(f)
  }
  for(let j=0;j<16;j++)for(const a of [-1,1])flare(-4.34+.246*j,1.947+.279*a,3.419,.466)
  for(let j=0;j<9;j++)flare(-.572+.178*j,1.62,3+Math.sqrt(Math.max(0,.611-(j-4)**2*.0317)),.32)
  flare(-5.698,1.782,3.94,1.02)
  for(let j=0;j<4;j++)flare(-4.80,2.79-j*.39,back(-3.69+j*1.656),1.15)
  const lights=[]
  function label(text,x,y,z,width,height,ink,paper){
    const s=document.createElement('canvas')
    s.width=1024;s.height=Math.round(1024*height/width)
    const ctx=s.getContext('2d')
    ctx.fillStyle=paper;ctx.fillRect(0,0,s.width,s.height)
    ctx.fillStyle=ink
    ctx.font='bold '+Math.floor(s.height*.76)+'px '+(text==='B A N K'?'Georgia':'Arial')
    ctx.textAlign='center';ctx.textBaseline='middle'
    ctx.fillText(text,512,s.height*.54,954)
    const map=new T.CanvasTexture(s)
    map.colorSpace=T.SRGBColorSpace
    map.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy())
    const panel=new T.Mesh(new T.PlaneGeometry(width,height),new T.MeshBasicMaterial({map}))
    panel.position.set(x,y,z);world.add(panel)
    return panel
  }
  // Travertine plinth, jointed pavement and cutaway walls
  function base(y,h,col,offset=0){
    const p=new T.Shape()
    p.moveTo(-5.73,-4.54)
    p.lineTo(.91,-4.54)
    p.bezierCurveTo(1.82,-4.54,1.72,-3.51,2.48,-3.51)
    p.lineTo(5.97,-3.51)
    p.quadraticCurveTo(6.6,-3.5,6.6,-2.86)
    p.lineTo(6.6,.047)
    p.quadraticCurveTo(6.6,.73,6,.73)
    p.lineTo(1.87,.73)
    p.quadraticCurveTo(1.45,.73,1.45,1.22)
    p.lineTo(1.45,7.83)
    p.quadraticCurveTo(1.45,8.24,.98,8.24)
    p.lineTo(-5.73,8.24)
    p.quadraticCurveTo(-6.37,8.24,-6.37,7.61)
    p.lineTo(-6.37,-3.93)
    p.quadraticCurveTo(-6.37,-4.54,-5.73,-4.54)
    const m=new T.Mesh(new T.ExtrudeGeometry(p,{depth:h,bevelEnabled:true,bevelThickness:.019,bevelSize:.021+offset,bevelSegments:3}),new T.MeshStandardMaterial({color:col}))
    m.rotation.x=-Math.PI/2;m.position.y=y;m.receiveShadow=m.castShadow=true
    world.add(m)
  }
  base(-.173,.069,stone)
  base(-.085,.065,cream,.004)
  for(let i=0;i<12;i++)for(let j=0;j<3;j++){
    box((i+j)%3?ivory:0xf5e9da,-5.955+i*.651,.002,2.875+j*.654,.64,.012,.645)
  }
  longHall=true
  const cx=-2.06
  box(dark,cx,.1,-.96,6.12,.2,6.95)
  box(ivory,cx,1.75,-4.24,6.52,3.5,.34)
  box(cream,cx,3.54,-4.24,6.68,.16,.5)
  box(dark,cx,1.73,-4.02,5.89,3.34,.18)
  for(const side of [-1,1]){
    const x=cx+side*3.05
    for(let i=0;i<8;i++){
      const z=-3.69+i*.828
      const height=t=>side===1?1.79+1.64*Math.pow(1-t/8,3)+.15*Math.cos(t*.96):3.48-.19*t
      const h=height(i+.5)
      for(let j=0;j<5;j++){
        const t=i+(j+.5)/5,zz=z+(j-2)*.1656,hh=height(t)
        box(ivory,x,hh/2,zz,.29,hh,.166)
        const slope=Math.atan((height(t+.05)-height(t-.05))/(.1*.828*stretch))
        box(cream,x,hh+.024,zz,.355,.107,.169/Math.cos(slope),0,-slope)
        box(brass,x,hh-.11,zz,.299,.031,.167)
        box(dark,x-side*.15,hh/2,zz,.04,hh-.3,.166)
      }
      for(let j=1;j<Math.floor(h/.336);j++)box(stone,x+side*.146,j*.336,z,.003,.009,.827)
      box(stone,x+side*.148,h/2,z-.405,.009,h,.012)
      if(i%2===0){
        const tx=x+side*.15
        box(stone,tx,.812,z,.042,1.079,.426)
        box(glass,tx+side*.023,.81,z,.022,.981,.352)
        for(const k of [-1,0,1]) box(brass,tx+side*.041,.81,z+k*.163,.04,.987,.024)
        for(const k of [-2,-1,0,1,2]) box(gold,tx+side*.03,.81+k*.236,z,.04,.025,.351)
      }
      box(cream,x-side*.174,h/2,z-.39,.141,h,.071)
      box(brass,x-side*.182,h-.296,z-.39,.158,.063,.091)
      if(i%2===0){
        post(gold,x-side*.24,h-.694,z,.093,.546)
        post(bulb,x-side*.24,h-.694,z,.099,.397)
      }
      if(i>=4){
        box(velvet,x+side*.155,1.535,z,.026,.218,.83)
        box(brass,x+side*.177,1.539,z,.021,.027,.83)
      }
      post(brass,x-side*.361,1.04,z,.027,.854)
      box(gold,x-side*.361,1.439,z,.049,.06,.832)
    }
  }
  // Proscenium, pleated velvet and scalloped gilded valance
  box(0x814233,cx,.38,-3.49,5.76,.66,1.28)
  box(brass,cx,.68,-2.83,5.76,.065,.052)
  for(let j=0;j<30;j++){
    const x=cx-2.61+j*.18
    post(j%2?velvet:red,x,1.99,-3.72+.026*Math.sin(j),.125,2.56)
    post(brass,x,.78,-3.72,.135,.105)
    orb(bulb,x,.725,-2.89,.028)
  }
  for(let j=-1;j<=1;j++){
    for(let i=0;i<19;i++){
      const a=(i-9)/9, x=cx+j*1.77+a*.89,y=2.77+.54*a*a
      box(velvet,x,(y+3.42)/2,-3.515,.11,3.42-y,.185)
      orb(gold,x,y,-3.41,.068,.05,.055)
    }
  }
  longHall=false
  for(let j=-1;j<=1;j++){
    for(let k=0;k<4;k++){
      const points=[]
      for(let i=-24;i<=24;i++){
        const f=i/24
        points.push(new T.Vector3(cx+j*1.77+f*.897,3.37-(.65-.13*k)*Math.sqrt(1-f*f),back(-3.316)+.008*k))
      }
      const trim=new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(points),44,k===0?.038:.061,8,false),new T.MeshStandardMaterial({color:k===0?gold:k%2?0x650316:0x8c0b1e}))
      world.add(trim)
    }
  }
  longHall=true
  for(const s of [-1,1]){
    const x=cx+s*2.78
    post(brass,x,1.86,-3.42,.13,3.14)
    post(gold,x,3.26,-3.42,.21,.17)
    post(cream,x,.68,-3.42,.21,.29)
  }
  box(brass,cx,3.39,-3.53,5.75,.12,.4)
  // Each stylized chair is assembled from a back, cushion and armrests.
  let target
  for(let r=0;r<6;r++){
    const z=-2.34+r*.705,y=.44+r*.087
    box(0x571f2b,cx,y/2,z+.17,5.8,y,.707)
    for(let j=0;j<12;j++){
      const f=j-5.5,x=cx+f*.422+Math.sign(f)*.145,zz=z+.24-.012*f*f,turn=.036*f
      const focus=r===1&&j===9
      const c=focus?0xffae12:(r+j)%3?red:0xa90f23
      round(c,x,y+.22,zz,.38,.46,.125,turn)
      round(c,x,y+.102,zz-.163,.36,.115,.27,turn)
      round(focus?gold:0x751324,x,y+.2,zz+.064,.315,.312,.033,turn)
      for(const a of [-1,1])round(dark,x+a*.181,y+.19,zz-.12,.04,.09,.24,turn)
      if(focus)target=[x,y+.77,back(zz)]
    }
    for(const s of [-1,1])orb(bulb,cx+s*2.76,y+.05,z,.032)
  }
  longHall=false
  const seat=label('B12',...target,.522,.253,'#331c11','#fff9e9')
  // Street elevation
  const front=2.57,marquee=-2.5
  box(ivory,cx,1.016,front,6.4,2.04,.31)
  box(stone,cx,.095,front+.12,6.43,.18,.23)
  for(const side of [-1,1]){
    for(let i=0;i<30;i++){
      const t=i/30,x=marquee+side*(.11+t*1.91)
      const h=2.00+Math.sqrt(1-t*t)*1.05+.306*(t<.48?Math.sqrt(1-t*t*4):0)
      box(ivory,x,(h+1.79)/2,front,.068,h-1.79,.351)
      box(gold,x,h,front,.069,.074,.382)
      box(stone,x,(h+1.79)/2,front+.189,.012,h-1.79,.024)
    }
    for(const x of [marquee+side*1.21,marquee+side*1.86]){
      const h=Math.abs(x-marquee)<1.4?3.02:2.642
      for(let j=-1;j<=1;j++)post(j?brass:gold,x+j*.072,h/2,front+.218,.049,h)
    }
  }
  for(const side of [-1,1]) for(let j=0;j<5;j++){
    const x=marquee+side*(.18+j*.225),h=3.54-j*.235
    box(j%2?ivory:cream,x,(h+1.52)/2,front,.23,h-1.52,.355)
    box(brass,x+side*.094,(h+1.52)/2,front+.185,.039,h-1.52,.075)
    box(gold,x,h,front,.24,.05,.37)
  }
  for(let j=-1;j<=1;j++)post(j?brass:gold,marquee+j*.11,2.87,front+.245,.07,j?1.698:1.94)
  for(let i=0;i<3;i++){
    const x=marquee+(i-1)*1.03
    box(dark,x,.8,2.752,.99,1.59,.12)
    for(const s of [-1,1]){
      const xx=x+s*.215
      box(brass,xx,.77,2.823,.405,1.45,.04)
      box(glass,xx,.895,2.85,.356,1.105,.029)
      for(let i=0;i<5;i++)box([0x8e4b26,0x9b572c,0x7c4020,0x783f26,0x844831][i],xx-.129+i*.066,.891,2.869,.066,1.044,.005)
      box(0xa9632c,xx,.18,2.85,.318,.177,.029)
      box(gold,xx-s*.136,.795,2.884,.029,.25,.041)
      box(brass,xx,1.211,2.87,.36,.035,.026)
      box(cream,x+s*.505,.775,2.867,.101,1.55,.21)
    }
  }
  for(let i=0;i<4;i++){
    const x=marquee+(i-1.5)*1.027
    for(let j=-1;j<=1;j++)post(brass,x+j*.047,.79,2.967,.019,1.547)
    box(gold,x,.177,2.975,.157,.049,.058)
  }
  for(let i=0;i<18;i++){
    const x=marquee+(i-8.5)*.167
    box(0xb07c42,x,1.416,2.878,.133,.149,.035)
    box(0xffbb54,x,1.416,2.899,.102,.098,.01)
  }
  for(const x of [-5.12,-4.79,-4.38,-.68,.85]){
    box(cream,x,1.09,front+.18,.23,2.2,.31)
    box(stone,x,.147,front+.18,.3,.295,.38)
    box(brass,x,2.176,front+.18,.25,.068,.365)
    for(let i=-1;i<=1;i++)box(stone,x+i*.061,1.2,front+.34,.017,1.7,.025)
  }
  box(brass,marquee,1.947,2.989,3.94,.724,.656)
  box(dark,marquee,1.947,3.33,3.864,.644,.04)
  label('O R P H E U M',marquee,1.95,3.357,3.64,.445,'#6a221c','#ffedbc')
  for(const s of [-1,1]){
    for(let j=0;j<30;j++)orb(bulb,marquee-1.847+j*.127,1.947+s*.279,3.368,.039)
    for(let j=-1;j<=1;j++)orb(bulb,marquee+s*1.891,1.947+j*.148,3.368,.042)
  }
  // Brass ticket kiosk, teller and customer
  post(brass,.13,.36,2.93,.71,.675)
  for(let j=0;j<38;j++){
    const a=j*Math.PI*2/38
    post(gold,.13+.698*Math.cos(a),.375,2.93+.698*Math.sin(a),.022,.51)
    if(j%6===0)post(brass,.13+.649*Math.cos(a),1.095,2.93+.649*Math.sin(a),.035,.815)
    orb(bulb,.13+.751*Math.cos(a),1.612,2.93+.751*Math.sin(a),.032)
  }
  for(const [y,r,h,c] of [[.055,.747,.08,brass],[.733,.765,.09,gold],[1.58,.761,.16,brass],[1.682,.706,.07,gold],[1.73,.629,.05,brass]])post(c,.13,y,2.93,r,h)
  orb(gold,.13,1.76,2.93,.137)
  function person(x,z,c,sign,up=0){
    for(const s of [-1,1]){
      post(black,x+s*.075,up+.215,z,.064,.412)
      round(black,x+s*.075,up+.054,z+sign*.04,.143,.09,.216)
      rod(c,[x+s*.13,up+.71,z],[x+s*.17,up+.55,z+sign*.068],.065)
      rod(c,[x+s*.17,up+.55,z+sign*.068],[x+s*.102,up+.714,z+sign*.254],.053)
      orb(0xcb8761,x+s*.102,up+.72,z+sign*.257,.057)
    }
    round(c,x,up+.575,z,.315,.402,.216)
    post(0xe4a57c,x,up+.786,z,.068,.157)
    orb(0xca8561,x,up+.912,z,.122,.142,.118)
    orb(black,x,up+.969,z-sign*.035,.134,.113,.132)
  }
  person(.12,3.199,black,1,.285)
  person(-.135,3.979,red,-1)
  post(0x3f3734,-.135,1.046,3.979,.143,.082)
  round(black,-.135,1.025,3.864,.175,.023,.11)
  orb(black,.172,1.258,3.133,.126,.146,.11)
  round(cream,.132,.955,3.315,.124,.225,.062)
  round(cream,.017,.818,3.588,.19,.02,.108,.14)
  for(let i=0;i<18;i++){
    const a=i*Math.PI*2/18
    post(brass,-5.715,.48+.058*i,3.75,.064-(i/525),.037)
  }
  // Fan ornament above the upper side windows
  for(let j=-4;j<=4;j++){
    const a=j*.223
    rod(gold,[1.195,1.396,1.41],[1.195,1.39+.378*Math.cos(a),1.41+.483*Math.sin(a)],.021)
  }
  for(let j=0;j<7;j++){
    post(brass,.13,1.732+j*.022,2.93,.158*Math.sqrt(1-(j/7)**2),.023)
  }
  // Bank with stepped portico
  const bx=5.063
  box(ivory,bx,1.14,.979,2.47,2.28,2.51)
  for(let j=0;j<4;j++)box(j%2?cream:ivory,bx,.05+j*.1,2.567-j*.148,2.41,.104,1.535-j*.257)
  box(dark,bx,1,2.264,1.38,1.645,.116)
  for(let j=-1;j<=1;j++)box(brass,bx+j*.529,1,2.341,.046,1.51,.059)
  for(let j=0;j<3;j++){
    box(brass,bx,.572+j*.519,2.34,1.1,.052,.066)
    box(glass,bx+1.24,1.2,.161+j*.813,.028,1.28,.435)
    box(brass,bx+1.265,1.2,.161+j*.813,.03,1.28,.05)
    box(brass,bx+1.265,1.4,.161+j*.813,.03,.047,.44)
  }
  for(let j=0;j<2;j++){
    const x=bx+(j?1:-1)*.242
    box(brass,x,.903,2.357,.463,1.116,.048)
    box(glass,x,.943,2.389,.371,.909,.036)
    box(gold,x+(j?-1:1)*.12,.835,2.413,.032,.273,.037)
    box(brass,x,.728,2.409,.411,.041,.021)
  }
  for(let j=0;j<9;j++)box(brass,bx+(j-4)*.119,1.618,2.361,.027,.211,.051)
  for(const x of [bx-.986,bx-.618,bx+.618,bx+.986]){
    post(cream,x,1.05,2.534,.137,1.68)
    for(let i=0;i<12;i++)post(ivory,x+.127*Math.cos(i*Math.PI/6),1.05,2.534+.127*Math.sin(i*Math.PI/6),.021,1.3)
    for(const y of [.308,.404,1.729,1.822]){
      post(stone,x,y,2.534,.18,.075)
      post(cream,x,y+.035,2.534,.207,.057)
    }
  }
  for(const [y,w,h,c] of [[1.91,2.67,.118,cream],[2.154,2.57,.379,ivory],[2.37,2.77,.134,cream],[2.455,2.51,.05,stone]])box(c,bx,y,1.215,w,h,2.94)
  label('B A N K',bx,2.143,2.696,1.565,.336,'#63432b','#f6e1c4')
  for(const s of [-1,1]){
    box(cream,bx+s*1.297,2.512,1.215,.117,.217,2.888)
    box(cream,bx,2.512,1.215+s*1.395,2.67,.217,.117)
  }
  // Telegraph conduit
  const path=new T.CatmullRomCurve3([[.811,.209,3.035],[1.36,.209,3.035],[3.079,.209,3.035],[3.297,.209,2.947],[3.353,.209,2.419],[3.966,.209,2.358]].map(v=>new T.Vector3(...v)))
  world.add(new T.Mesh(new T.TubeGeometry(path,40,.053,10,false),metal.clone()))
  world.children.at(-1).material.color.set(brass)
  for(let j=0;j<8;j++)orb(gold,...path.getPointAt(j/7).toArray(),.07)
  for(const c of [0xfba20e,0xfba20e,0x35bd96]){
    const m=new T.Mesh(new T.SphereGeometry(.118,20,14),new T.MeshBasicMaterial({color:c}))
    world.add(m);lights.push(m)
  }
  const commits=[0,1].map(()=>{
    const m=new T.Mesh(new T.SphereGeometry(.11,16,12),new T.MeshBasicMaterial({color:0xf43116}))
    const rim=new T.Mesh(new T.SphereGeometry(.129,16,12),new T.MeshBasicMaterial({color:0xfff4de,side:T.BackSide}))
    m.add(rim);world.add(m);return m
  })
  // Street lamp and seeded topiary
  for(const [r,y,h] of [[.154,.076,.152],[.102,.218,.25],[.044,.896,1.291],[.107,1.57,.092],[.174,1.912,.07],[.052,2.008,.139]])post(black,-5.715,y,3.75,r,h)
  orb(bulb,-5.715,1.754,3.75,.145,.203)
  let seed=428
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
  for(const [x,z,h] of [[-4.836,3.636,1.46],]){
    box(brass,x,.03,z,.625,.047,.625)
    box(0x73513b,x,.062,z,.51,.04,.51)
    post(0x785239,x,h*.505,z,.061,h)
    for(let j=0;j<14;j++){
      const a=rand()*Math.PI*2,r=rand()*.52,xx=x+Math.sin(a)*r,zz=z+Math.cos(a)*r,yy=h+rand()*.67-r*.53
      rod(0x795238,[x,h*.56,z],[xx,yy,zz],.023)
      for(let i=0;i<28;i++)orb([0x718042,0x526538,0x506128,0x8a8b3d][Math.floor(rand()*4)],xx+rand()*.42-.21,yy+rand()*.43-.21,zz+rand()*.37-.185,.055,.074,.056)
    }
  }
  for(const {mat,kind,parts} of batches.values()){
    const mesh=new T.InstancedMesh(primitive[kind],mat,parts.length)
    parts.forEach(([m,c],i)=>{mesh.setMatrixAt(i,m);mesh.setColorAt(i,c)})
    mesh.castShadow=mesh.receiveShadow=mat!==glow
    world.add(mesh)
  }
  batches.clear()
  const windowLight=new T.PointLight(0xffb450,1,3.7)
  windowLight.position.set(4.77,1.31,3.12)
  const boothLight=new T.PointLight(0xffbb5b,1,2.5)
  boothLight.position.set(.01,1.31,3.88)
  const lampLight=new T.PointLight(0xffdc91,1,3)
  lampLight.position.set(-5.63,1.68,3.56)
  world.add(boothLight,lampLight,windowLight)
  const overhead=new T.PointLight(0xffb751,1.55,4)
  overhead.position.set(-2.48,2.67,3.32)
  world.add(overhead)
  const amber=new T.PointLight(0xff9e38,1.9,4)
  amber.position.set(-2.4,1.46,3.67)
  const stageLight=new T.PointLight(0xffcc75,3.2,6)
  stageLight.position.set(-2.09,2.18,back(-2.29))
  world.add(amber,stageLight)
  let angle=.453,night,disposed=false,ready=false,origin,prev='',w,h,pixelRatio,lastFit=''
  const bounds=new T.Box3(), corner=new T.Vector3(), size=new T.Vector3(), mid=new T.Vector3()
  const receiptAnchor=new T.Vector3()
  const signal=(i,t)=>{lights[i].visible=true;lights[i].position.copy(path.getPointAt(Math.min(1,Math.max(0,t))))}
  function fit(){
    const key=`${w}/${h}/${angle}`
    if(lastFit===key)return
    lastFit=key
    // Fit the asymmetric street and auditorium at every permitted orbit angle.
    camera.position.set(20*Math.sin(angle),6.89,20*Math.cos(angle))
    camera.lookAt(0,0,0)
    camera.updateMatrixWorld()
    const scaleX=w/h>1.8?1.36:1.25
    if(world.scale.x!==scaleX)renderer.shadowMap.needsUpdate=true
    world.scale.set(scaleX,.944,1)
    bounds.makeEmpty()
    for(const [x0,x1,z0,z1,top] of [[-6.37,1.41,-8.25,4.56,0],[-5.42,1.33,-7.94,-7.36,3.65],[-5.27,1.16,-4.22,2.86,3.25],[3.6,6.61,-.72,3.56,2.69]]){
      for(const x of [x0,x1])for(const z of [z0,z1])for(const y of [-.18,top]){
        bounds.expandByPoint(corner.set(x*scaleX,y*.944,z).applyMatrix4(camera.matrixWorldInverse))
      }
    }
    bounds.getSize(size);bounds.getCenter(mid)
    const span=Math.max(size.y+.2,(size.x+.31)*h/w)
    camera.left=mid.x-span*w/h/2;camera.right=mid.x+span*w/h/2
    camera.bottom=mid.y-span/2;camera.top=mid.y+span/2
    camera.updateProjectionMatrix()
    seat.quaternion.copy(camera.quaternion)
    // The HTML props remain readable and focusable but follow the foreground
    // counter/conduit area as the model is re-framed or rotated.
    receiptAnchor.set(2.13*scaleX,-.12,4.65).project(camera)
    host.closest('.incident-stage-grid')?.style.setProperty('--receipt-anchor',
      `${Math.min(75, Math.max(49, (receiptAnchor.x+1)*50)).toFixed(2)}%`)
  }
  function paint(){
    if(disposed||!w||!h)return
    fit()
    const started=performance.now()
    renderer.render(world,camera)
    host.dataset.drawCalls=String(renderer.info.render.calls)
    host.dataset.triangles=String(renderer.info.render.triangles)
    host.dataset.renderMs=(performance.now()-started).toFixed(2)
    if(!ready){ready=true;canvas.style.opacity='1';onReady()}
  }
  function update({events,time,dark=false,scenario}){
    sparkle.opacity=dark?.96:.69
    const req=events.filter(e=>e.type==='PaymentRequested')
    const responses=events.filter(e=>e.type==='ResponseReceived'||e.type==='ResponseLost')
    const ack=events.find(e=>e.type==='ResponseDispatched'&&e.attemptId===1)
    const firstResponse=responses.find(e=>e.attemptId===1)
    const received=firstResponse?.type==='ResponseReceived'
    const reused=events.some(e=>e.type==='PaymentReused')
    const declined=events.some(e=>e.type==='OrderDeclined')
    const charges=events.filter(e=>e.type==='PaymentCommitted').length
    const issued=events.some(e=>e.type==='TicketIssued')
    const reserved=events.findLast(e=>e.type==='SeatReserved'||e.type==='ReservationReleased')?.type==='SeatReserved'
    const processMs=Math.max(1,scenario.provider.processMs)
    const key=[dark,charges,reused,declined,issued,reserved,req.length,ack?.eventId,firstResponse?.eventId,
      req.map(e=>Math.min(processMs,time-e.virtualMs))].join('/')
    if(prev===key)return
    prev=key
    seat.visible=reserved
    if(night!==dark){
      night=dark
      sky.color.set(dark?0x9cbaff:0xf7f9ff)
      sky.intensity=dark?.68:1.27
      sun.color.set(dark?0x9cb3ff:0xfff3e8)
      sun.intensity=dark?.78:2.41
      fill.intensity=dark?.34:.79
      windowLight.intensity=dark?2.7:.59
      boothLight.intensity=dark?1.22:.23
      lampLight.intensity=dark?2.2:0
      amber.intensity=dark?5:3.4
      stageLight.intensity=dark?8:4.1
      ground.material.opacity=dark?.24:.055
      shade.material.opacity=dark?.35:.22
    }
    lights.forEach(l=>l.visible=false)
    req.slice(0,2).forEach((e,i)=>{
      const result=events.find(x=>['PaymentCommitted','PaymentReused','PaymentRejected'].includes(x.type)&&x.attemptId===e.attemptId)
      if(!result&&time-e.virtualMs<processMs) signal(i,(time-e.virtualMs)/processMs)
      else if(result) signal(i,1)
    })
    // Acknowledgment waits at the provider until the actual response event is reached.
    if(ack) {
      lights[2].visible=true
      lights[2].material.color.set(firstResponse?.type==='ResponseLost' ? 0xf17462 : received ? 0x35bd96 : 0xfba20e)
      lights[2].position.copy(path.getPointAt(firstResponse?.type==='ResponseLost' ? .94 : firstResponse ? 0 : .965))
    }
    for(let i=0;i<Math.min(2,charges);i++){
      const led=commits[i]
      led.visible=true
      led.position.copy(path.getPointAt(.216+.377*i))
    }
    commits.slice(charges).forEach(m=>m.visible=false)
    seat.material.color.set(issued?0xffd654:0xffefb7)
    paint()
  }
  function resize(){
    const width=host.clientWidth,height=host.clientHeight
    if(!width||!height)return
    const ratio=Math.min(window.devicePixelRatio,1.5,Math.sqrt(1350000/(width*height)))
    if(w===width&&h===height&&pixelRatio===ratio)return
    w=width;h=height
    if(pixelRatio!==ratio){pixelRatio=ratio;renderer.setPixelRatio(ratio)}
    renderer.setSize(w,h,false)
    paint()
  }
  const abort=new AbortController()
  const listen=(name,f)=>canvas.addEventListener(name,f,{signal:abort.signal})
  function setAngle(next){
    next=Math.max(-.29,Math.min(.82,next))
    if(angle!==next){angle=next;paint()}
  }
  listen('pointerdown',e=>{if(e.isPrimary&&e.button===0){origin=[e.clientX,angle];canvas.setPointerCapture(e.pointerId)}})
  listen('pointermove',e=>{if(e.isPrimary&&origin)setAngle(origin[1]+(origin[0]-e.clientX)*.005)})
  listen('lostpointercapture',()=>origin=null)
  listen('webglcontextlost',event=>{event.preventDefault?.();onLost(new Error('WebGL context lost'))})
  host.append(canvas)
  ;[...lights,...commits].forEach(m=>m.visible=false)
  return {update,resize,reset(){setAngle(.453)},
    rotate(delta){setAngle(angle+delta)},
    dispose(){
    disposed=true;abort.abort()
    const resources=new Set()
    world.traverse(o=>{
      if(o.isInstancedMesh)o.dispose()
      if(o.geometry)resources.add(o.geometry)
      if(o.material){resources.add(o.material);if(o.material.map)resources.add(o.material.map)}
    })
    resources.forEach(r=>r.dispose())
    glowMap.dispose();env.dispose();sun.shadow.dispose()
    try { renderer.forceContextLoss() } catch {}
    renderer.dispose();canvas.remove()
  }}
}
