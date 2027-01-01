import {createMeter} from './fps.js'
import {prepareShadows} from './shadows.js'
import {updateRanges} from './visibility.js'
import {loadGarden,setGarden} from './garden.js'
import {loadFilm,compositeGLSL} from './film.js'
import {loadWalls} from './mirrors.js'
import {loadCourtyard,makeSky,makeGlass,makeSurface,detail,bump} from './courtyard.js'
import * as T from 'three'
import {FrameControls,frameQueue} from './orbit.js'
import {KTX2Loader} from 'three/examples/jsm/loaders/KTX2Loader.js'
const V=T.Vector3, min=Math.min, max=Math.max, clamp=T.MathUtils.clamp, deg=Math.PI/180, one=new T.Color(1,1,1)
export const names=['Фасадная плитка','Бетон','Асфальт','Мощение','Газон','Дерево','Резиновая крошка','Песок']
const means=[[0.0375677,0.0397803,0.0454108],[0.146441,0.126467,0.0988022],[0.0579385,0.0625162,0.0610056],[0.21384,0.151507,0.0931411],[0.156603,0.119234,0.0487678],[0.0549935,0.0303197,0.0151675],[0.174197,0.0469673,0.0355383],[0.26511,0.151217,0.0882734 ],]
let garden,dome,filmLut,shift=0
const fps=createMeter(document.getElementById('fps'))
document.addEventListener('visibilitychange',fps.reset)
const frame=document.getElementById('stage'), compass=document.querySelector('#north svg')
export const small=()=>matchMedia('(max-width:950px),(max-height:640px)').matches
const pause=()=>matchMedia('(prefers-reduced-motion:reduce)').matches
const scene=new T.Scene, root=new T.Group, camera=new T.PerspectiveCamera(21,1,.32,1800)
root.rotation.x=-Math.PI/2;scene.add(root)
const layers={},surfaces={}
let beforeTarget,compositeOnly=false,samples=[],maxSide,lowMemory
let gl,quad,controls,renderTarget,sun,hemi,shadowFloor,contact,sky,options,ui
let loadingMaps=true,moving=false,lastInput=0,frames,playing=false,needsPaint=true,tw=null,ready=false,shadowDirty=true,prevFrame=0,W,H,dpr,sw,sh,cx,cy,viewW,viewH,full=false
const proj=new T.OrthographicCamera(-1,1,1,-1,0,1)
const post=new T.Scene

const texL=new T.TextureLoader()
function loadTex(url,srgb=false){
 return texL.loadAsync(url).then(t=>{t.wrapS=t.wrapT=T.RepeatWrapping;t.anisotropy=min(4,gl.capabilities.getMaxAnisotropy());if(srgb)t.colorSpace=T.SRGBColorSpace;return t})
}
// The shader divides by the linear RGB mean to preserve the model's original tint.
const means4K=[
 [.0392622,.0396074,.0484211],[.1495219,.1276908,.1001254],
 [.0622168,.0623028,.0633705],[.2152883,.1518678,.0906875],
 [.1603671,.1204754,.0507863],[.05491,.0310071,.0133538],
 [.1770185,.048238,.0371021],[.2658707,.1526599,.08261]
]
export async function load4K(){
 // The first frame is already native resolution. Wait for the 4K
 // transfers to finish before drawing extra subpixel samples at rest.
 try{return await upgradeMaps()}
 finally{
   loadingMaps=false
   dirty()
 }
}
async function upgradeMaps(){
 // Keep the preview maps on devices that would have to expand all 8 maps to RGBA.
 const supports=name=>gl.extensions.has(name)
 const compressed=supports('EXT_texture_compression_bptc')||supports('WEBGL_compressed_texture_etc')||
   (supports('WEBGL_compressed_texture_s3tc')&&supports('WEBGL_compressed_texture_s3tc_srgb'))
 if(!compressed||gl.capabilities.maxTextureSize<4096||typeof WebAssembly==='undefined')return false
 const loader=new KTX2Loader().setTranscoderPath('./assets/basis/').setWorkerLimit(1).detectSupport(gl)
 try{
   await loader.init()
   const results=await Promise.allSettled(names.map(async (_,i)=>{
     const map=await loader.loadAsync('./assets/c'+i+'-4k.ktx2')
     if(map.image.width!==4096||map.image.height!==4096||gl.getContext().isContextLost()){
       map.dispose()
       throw Error('Invalid 4K texture or lost WebGL context')
     }
     const surface=surfaces[i],preview=surface.map
     map.wrapS=map.wrapT=T.RepeatWrapping
     map.anisotropy=preview.anisotropy
     gl.initTexture(map)
     surface.map=map
     surface.userData.u.origin.value.set(...means4K[i])
     preview.dispose()
   }))
   results.forEach((r,i)=>{if(r.status==='rejected')console.warn('4K:',names[i],r.reason)})
   return results.every(r=>r.status==='fulfilled')
 }finally{
   loader.dispose()
 }
}
function lighting(){
 sun=new T.DirectionalLight(0xfff1dc,3.2);sun.castShadow=true
 hemi=new T.HemisphereLight(0xe5f2ff,0xffecd8,1.6)
 sun.target.position.set(0,14,0)
 Object.assign(sun.shadow.camera,{near:1,far:430,left:-69,right:69,top:69,bottom:-69})
 const res=min(gl.capabilities.maxTextureSize,small()?3072:4096)
 sun.shadow.mapSize.set(res,res)
 sun.shadow.bias=-.00012;sun.shadow.normalBias=0;sun.shadow.radius=2.2
 scene.add(sun,hemi,sun.target)
 sky.mapping=T.EquirectangularReflectionMapping;sky.wrapT=T.ClampToEdgeWrapping
 scene.environment=sky; scene.environmentRotation.y=-.7234
 shadowFloor=new T.Mesh(new T.PlaneGeometry(1800,1800),new T.ShadowMaterial({color:0x69707c,opacity:.31,depthWrite:false}))
 shadowFloor.rotation.x=-Math.PI/2;shadowFloor.receiveShadow=true;scene.add(shadowFloor)
 const contactMat=new T.ShaderMaterial({transparent:true,depthWrite:false,vertexShader:`varying vec2 v;void main(){v=(uv-.5)*135.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
 fragmentShader:`varying vec2 v;void main(){vec2 p=abs(v)-vec2(49.7);float d=length(max(p,0.));gl_FragColor=vec4(.1,.08,.04,.24*exp(-.27*d)+.32*exp(-d*1.3));}`})
 contact=new T.Mesh(new T.PlaneGeometry(135,135),contactMat);contact.rotation.x=-Math.PI/2;contact.position.y=-2.31;scene.add(contact)
}
function fbo(){
 renderTarget=new T.WebGLRenderTarget(1,1,{type:gl.extensions.has('EXT_color_buffer_float')?T.HalfFloatType:T.UnsignedByteType,depthBuffer:true,resolveDepthBuffer:false,minFilter:T.LinearFilter,magFilter:T.LinearFilter})
 // Check the actual colour and depth formats. A multisampled canvas
 // would have no effect on the offscreen render passed to the film shader.
 const ctx=gl.getContext()
 const counts=fmt=>Array.from(ctx.getInternalformatParameter(ctx.RENDERBUFFER,fmt,ctx.SAMPLES)||[])
 const depths=counts(ctx.DEPTH_COMPONENT24)
 samples=counts(renderTarget.texture.type===T.HalfFloatType?ctx.RGBA16F:ctx.RGBA8)
   .filter(n=>depths.includes(n)&&n<=4).sort((a,b)=>b-a)
 maxSide=min(ctx.getParameter(ctx.MAX_RENDERBUFFER_SIZE),gl.capabilities.maxTextureSize)
 lowMemory=navigator.deviceMemory<=2||maxSide<8192
 const un={edgeAA:{value:false},first:{value:renderTarget.texture},hasBefore:{value:0},t:{value:renderTarget.texture},region:{value:new T.Vector2(1,1)},sz:{value:new T.Vector2(1,1)},ratio:{value:.5},grade:{value:1},filmLut:{value:filmLut},exposure:{value:1},contrast:{value:1},sat:{value:1},glow:{value:.1},vig:{value:.1}}
 const shader=new T.ShaderMaterial({uniforms:un,depthWrite:false,depthTest:false,
 vertexShader:`varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}`,
 fragmentShader:compositeGLSL})
 quad=new T.Mesh(new T.PlaneGeometry(2,2),shader);post.add(quad)
}
let shadowKey=''
const tintRef=[.407,.285,.083,.449,.222,.26,.42,.61]
function assign(p,level){
 const selective=level===-1, colored=selective?p.colorOn:level>=3, textures=selective?p.texturesOn:level>=4
 const lit=selective?p.lighting:level>=8, windows=selective?p.reflections:level>=7
 const sunshade=lit&&(selective?p.shadows:true)
 for(const [k,grp]of Object.entries(layers)){
   const n=+k
   grp.visible=!full||n===1||n===11||n===12
   if(!selective&&!full){
     if(n===1||n===11||n===12)grp.visible=level>=1
     if(n===11||n===12)grp.visible=level>=2
     if(n===4)grp.visible=level>=5
     if(n===5||n===6)grp.visible=level>=6
   }
 }
 const low=(ui.cam===1||ui.cam===2)&&!full
 dome.visible=low
 contact.visible=!low&&!full
 shadowFloor.visible=sunshade&&!low
 if(garden.visible)setGarden(garden,{colored,camera})
 for(let i=-1;i<=9;i++){
   if(i===8){
     const glass=surfaces[i].uniforms
     glass.reflectOn.value=windows?1:0
     glass.colored.value=colored?1:0
     glass.power.value=lit?.45+.55*p.intensity/100:1
     continue
   }
   const m=surfaces[i],u=m.userData.u
   u.paint.value=colored?1:0
   u.baked.value=lit?1:0
   u.bounceGain.value=lit?.82+.18*p.intensity/100:1
   u.blendTint.value=colored&&p.custom[i]?1:0
   if(u.blendTint.value){u.baseTint.value.set(p.custom[i]);u.tintRef.value=tintRef[i]||1}
   const enabled=textures&&(!selective||p.tex[i])
   if(i>=0&&i<8){
     u.detail.value=enabled&&(!selective||p.mapBase)?detail[i]:0
     u.roughDetail.value=enabled&&(!selective||p.mapRough)?1:0
     m.normalScale.setScalar(enabled&&(!selective||p.mapNormal)?bump[i]:0)
     m.aoMapIntensity=enabled&&(!selective||p.mapAO)?(i===0?.18:.6):0
   }
   m.envMapIntensity=windows?(i===9?.7:.16):0
 }
 const a=(lit?p.az:26)*deg,e=(lit?p.elev:55)*deg
 const temp=lit?p.warm/100:0
 sun.position.set(192*Math.cos(e)*Math.cos(a),14+192*Math.sin(e),192*Math.cos(e)*Math.sin(a))
 sun.color.copy(one).lerp(temp>0?new T.Color(1,.73,.45):new T.Color(.58,.73,1.),Math.abs(temp))
 sun.intensity=lit?p.intensity/100*4.21:1.35
 hemi.color.set(lit?0xc6dbf8:0xffffff);hemi.groundColor.set(lit?0xffebd7:0xf3f0ed)
 hemi.intensity=lit?1.28-.14*Math.abs(temp):2.16
 sun.shadow.intensity=sunshade?1:0
 shadowFloor.position.y=full?0:-2.318
 gl.shadowMap.autoUpdate=false
 // Only the sun direction, visible casters and plant meshes affect depth.
 // A camera orbit reuses the map. On the next explicit invalidation,
 // compare the casters before redrawing it.
 gl.shadowMap.needsUpdate=false
 if(sunshade&&(shadowDirty||!sun.shadow.map)){
   let mask=0
   for(const id in layers)if(layers[id].visible)mask|=1<<id
   const key=[a,e,mask,garden.visible?garden.userData.shadowVersion:0].join('/')
   gl.shadowMap.needsUpdate=!sun.shadow.map||shadowKey!==key
   shadowKey=key
 }
 updateRanges(camera,root,gl.shadowMap.needsUpdate)
}

function paint(){
 const isSteps=ui.mode==='steps',split=ui.split
 const r=renderTarget,stage=isSteps?ui.step+1:-1
 const u=quad.material.uniforms
 if(!compositeOnly){
   // Reuse the same buffers while orbiting. Restore supersampling on
   // release, even if the pointer stops without any further events.
   const interacting=loadingMaps||moving||tw||playing
   const rw=interacting?sw:r.width,rh=interacting?sh:r.height
   r.viewport.set(0,0,rw,rh)
   r.scissor.copy(r.viewport)
   r.scissorTest=rw!==r.width||rh!==r.height
   u.region.value.set(rw/r.width,rh/r.height)
   u.edgeAA.value=r.samples===0
   gl.setClearColor(0,0)
   gl.setScissorTest(false)
   // Move the near plane to retain centimetre precision when viewed from above.
   camera.near=clamp((camera.position.distanceTo(controls.target)-96)*.56,.12,1300)
   camera.updateProjectionMatrix()
   if(!split&&beforeTarget){beforeTarget.dispose();beforeTarget=null}
   if(split){
     if(!beforeTarget)beforeTarget=new T.WebGLRenderTarget(r.width,r.height,{type:r.texture.type,depthBuffer:true})
     beforeTarget.setSize(r.width,r.height)
     beforeTarget.viewport.copy(r.viewport)
     beforeTarget.scissor.copy(r.viewport)
     beforeTarget.scissorTest=r.scissorTest
     gl.setRenderTarget(beforeTarget);gl.clear()
     assign(options,isSteps?stage-1:2)
     gl.render(scene,camera)
   }
   assign(options,stage)
   gl.setRenderTarget(r);gl.clear()
   gl.render(scene,camera)
   shadowDirty=false
 }
 compositeOnly=false
 u.first.value=split&&beforeTarget?beforeTarget.texture:renderTarget.texture
 u.hasBefore.value=split?1:0
 gl.setRenderTarget(null);gl.setViewport(0,0,sw,sh)
 const postOn=isSteps?stage>=8:options.fx
 u.ratio.value=ui.pos;u.grade.value=postOn?1:0
 u.exposure.value=postOn&&options.evOn?2**(options.ev/100):1;u.contrast.value=postOn&&options.contrastOn?1+options.contrast/100:1;u.sat.value=postOn&&options.satOn?1+options.sat/100:1
 u.glow.value=postOn&&options.bloomOn?options.bloom*.0132:0;u.vig.value=postOn&&options.vignetteOn?options.vignette*(.168/13):0
 gl.render(post,proj)
 compass.style.transform='rotate('+(-controls.getAzimuthalAngle())+'rad)'
}

// Exposure, bloom and split position only change the final composite.
// Never replace an outstanding scene redraw with a composite-only pass.
export function redrawFilm(){
 if(!ready)return
 if(!needsPaint&&(!ui.split||beforeTarget))compositeOnly=true
 needsPaint=true
}
export function redrawSplit(){if(ready&&ui.split)redrawFilm()}
export function dirty(shadows=false){compositeOnly=false;needsPaint=true;if(shadows)shadowDirty=true}
function project(){
 camera.aspect=W/H
 camera.setViewOffset(W,H,W/2-cx,H/2-cy-shift*W,W,H);camera.updateProjectionMatrix()
}
function setupSize(){
 W=frame.clientWidth;H=frame.clientHeight
 const isSmall=small(),a=ui.panel&&!isSmall?document.querySelector('#panel').getBoundingClientRect().right+12:0
 const landscape=H<640&&W>580
 const bottom=landscape?64:isSmall?126:122,top=landscape?51:isSmall?116:83
 const panelH=isSmall&&ui.panel&&W<=580?document.querySelector('#panel').getBoundingClientRect().height:0
 const offset=(ui.mode==='steps'&&isSmall?64:0)
 viewW=W-a-(isSmall?18:65);viewH=H-top-bottom-offset
 cx=(W+a)/2-(isSmall?5:16)
 cy=(H+top-bottom-offset)/2
 if(ui.cam===1||ui.cam===2){cx=(W+a)/2;cy=H/2}
 camera.zoom=1
 if(panelH>0){
   cy=(H-panelH+top)*.5
   if([0,3,4].includes(ui.cam))camera.zoom=clamp((H-panelH-top-6)/(W*.79),.43,1)
   else cy-=H*.085
 }
 document.getElementById('app').style.setProperty('--cx',cx+'px')
 // Always use the same output pixels when moving and at rest. The
 // larger viewport at rest only adds samples, it never upscales a crop.
 const touch=matchMedia('(pointer:coarse)').matches
 const pixels=lowMemory?3100000:touch?4608000:8294400
 dpr=min(window.devicePixelRatio||1,Math.sqrt(pixels/W/H),maxSide/W,maxSide/H)
 sw=max(1,Math.round(W*dpr));sh=max(1,Math.round(H*dpr))
 const budget=lowMemory?1950000:touch?2800000:3686400
 const aa=max(1,min(2/dpr,2,Math.sqrt(budget/sw/sh),maxSide/sw,maxSide/sh))
 const w=Math.round(sw*aa),h=Math.round(sh*aa)
 const sampleBudget=lowMemory?5900000:touch?11520000:16800000
 const count=samples.find(n=>n*w*h<=sampleBudget)||0
 if(gl.domElement.width!==sw||gl.domElement.height!==sh)gl.setSize(sw,sh,false)
 if(renderTarget.samples!==count){
   renderTarget.dispose()
   renderTarget.samples=count
 }
 renderTarget.setSize(w,h)
 quad.material.uniforms.sz.value.set(sw,sh)
 project()
 if(ui.split&&Math.abs(ui.pos-.5)<.001)ui.pos=cx/W
 dirty()
}
const calc=(h,w,angle)=>max(H/viewH*h,H/viewW*w)*.5/Math.tan(angle*deg/2)
function config(i){
 const near=i===1||i===2
 const focus=new V(0,18,0),pos=new V()
 let fov=20,offset=0
 if(near){
   // Frames 1 and 151 in the Blender project. Keep both poses stationary.
   const court=i===2
   const lens=court?14.15:19.510822
   if(court){
      pos.set(.6133004,1.95,11.021329)
      focus.set(.5034424,.1198046,-.8556825).multiplyScalar(18).add(pos)
   }else{
      pos.set(15.569862,7.795,5.308408)
      focus.set(-.4841875,-.400542,-.77790004).multiplyScalar(14).add(pos)
   }
   const aspect=Math.max(court?1.22:1.02,W/H)
   fov=2*Math.atan(18/lens/aspect)/deg
   offset=(court?.055:-.015)*aspect/(W/H)
 }else if(i===3){
   fov=9;focus.set(0,0,0);pos.set(0,calc(111,112,fov),.3)
 }else if(i===4){
   fov=18;focus.set(0,20,0)
   pos.set(240,147,118).normalize().multiplyScalar(calc(133,165,fov)).add(focus)
 }else{
   pos.set(190,206,-37).normalize().multiplyScalar(calc(146,164,fov)).add(focus)
 }
 return {pos,focus,fov,offset}
}
function cameraTo(params,immediate){
 controls.cancelMomentum();moving=false
 const {pos,focus,fov,offset}=params
 if(immediate||pause()){
   tw=null;shift=offset;camera.fov=fov;controls.target.copy(focus);camera.position.copy(pos);project()
   controls.update();dirty(true);return
 }
 let from=new T.Spherical().setFromVector3(camera.position.clone().sub(controls.target))
 let to=new T.Spherical().setFromVector3(pos.clone().sub(focus))
 to.theta=from.theta+Math.atan2(Math.sin(to.theta-from.theta),Math.cos(to.theta-from.theta))
 tw={start:performance.now(),time:860,from,to,old:controls.target.clone(),focus,f1:camera.fov,fov,startShift:shift,offset}
 dirty(true)
}
export function setView(i,immediate=false){
 if(!ready)return
 full=i===4
 controls.minDistance=i===1||i===2?1.2:6
 controls.maxDistance=2500
 controls.maxPolarAngle=(i===1||i===2)?Math.PI*.644:Math.PI*.49
 camera.far=3900
 cameraTo(config(i),immediate)
}
export function layout(refit=false){
 if(!ready||ui.mode==='gallery')return
 setupSize()
 if(refit)setView(ui.cam,true)
}
export function zoom(scale){
 if(!ready)return
 tw=null;camera.position.sub(controls.target).multiplyScalar(scale).add(controls.target);controls.update();dirty()
}
export function stop(){if(playing)dirty();playing=false;let btn=document.getElementById('spin');btn.setAttribute('aria-pressed','false')}
export function spin(){playing=!playing;document.querySelector('#spin').setAttribute('aria-pressed',String(playing));dirty()}
function point(clientX,clientY){
 const ray=new T.Raycaster()
 ray.setFromCamera(new T.Vector2(clientX/W*2-1,1-clientY/H*2),camera)
 const hits=ray.intersectObjects(Object.values(layers).filter(l=>l.visible),true)
 if(hits.length){
   const focus=hits[0].point
   const pos=camera.position.clone().sub(focus).multiplyScalar(.55).add(focus)
   cameraTo({pos,focus,fov:camera.fov,offset:shift})
 }
}
function tick(now){
 requestAnimationFrame(tick)
 if(!ready||document.hidden)return
 if(ui.mode==='gallery')return
 if(!frames.available(now))return
 const elapsed=max(0,(now-prevFrame)/1000),dt=min(.04,elapsed)
 prevFrame=now
 if(!moving&&!tw&&!playing&&!needsPaint&&!controls.pending)return
 if(tw){
   const p=clamp((now-tw.start)/tw.time,0,1),a=p*p*(3-2*p)
   const f=tw.from,t=tw.to
   const radius=Math.exp((1-a)*Math.log(f.radius)+a*Math.log(t.radius))
   controls.target.lerpVectors(tw.old,tw.focus,a);camera.position.setFromSphericalCoords(radius,f.phi+a*(t.phi-f.phi),f.theta+a*(t.theta-f.theta)).add(controls.target)
   camera.fov=(1-a)*tw.f1+a*tw.fov;shift=(1-a)*tw.startShift+a*tw.offset;project()
   if(p===1)tw=null
   dirty()
 }else if(playing){
   if(dt<.001)return
   camera.position.sub(controls.target).applyAxisAngle(new V(0,1,0),dt*.165).add(controls.target);dirty()
 }
 if(camera.position.y<.79&&!tw){
    const diff=.79-camera.position.y
    camera.position.y+=diff;controls.target.y+=diff
 }
 const changed=controls.step(elapsed)
 // Even at close range Three's fixed change threshold must not turn
 // a very slow drag into a series of jumps.
 if(moving&&controls.rotated)dirty()
 if(moving&&!controls.collecting&&!changed&&now-lastInput>140){
   moving=false;dirty()
 }
 if(needsPaint){
   const motion=!compositeOnly&&(playing||tw||(moving&&(changed||controls.rotated)))
   const tag=motion?fps.begin(now):0
   needsPaint=false
   paint()
   frames.submitted(tag)
 }
}
export async function boot(config,view){
 options=config;ui=view
 gl=new T.WebGLRenderer({antialias:false,alpha:true,powerPreference:'high-performance',preserveDrawingBuffer:true})
 gl.setPixelRatio(1);gl.autoClear=false;gl.shadowMap.enabled=true;gl.shadowMap.type=T.PCFSoftShadowMap
 frame.appendChild(gl.domElement)
 frames=frameQueue(gl.getContext(),fps)
 document.querySelector('[data-mode="gallery"]').addEventListener('click',fps.reset)
 controls=new FrameControls(camera,gl.domElement);controls.enableDamping=true;controls.rotateSpeed=.64;controls.zoomSpeed=.94;controls.panSpeed=.9
 controls.minPolarAngle=.0001
 controls.addEventListener('start',()=>{
   stop();tw=null;moving=true;controls.collecting=true;lastInput=performance.now()
 })
 controls.addEventListener('end',()=>{
   controls.collecting=false;lastInput=performance.now()
 })
 controls.addEventListener('change',()=>dirty())
 let touched=null
 gl.domElement.addEventListener('dblclick',e=>point(e.clientX,e.clientY))
 gl.domElement.addEventListener('pointerdown',e=>{
   if(e.pointerType!=='touch')return
   let now=performance.now()
   if(touched&&now-touched.t<330&&Math.hypot(e.clientX-touched.x,e.clientY-touched.y)<28){
     point(e.clientX,e.clientY);touched=null
   }else touched={t:now,x:e.clientX,y:e.clientY}
 })
 gl.domElement.addEventListener('webglcontextlost',e=>{e.preventDefault();document.dispatchEvent(new Event('gpuLost'))})
 const compact=gl.capabilities.maxTextureSize<8192||navigator.deviceMemory<=2
 const [build,sk,daylight,walls,yard,indirect,lut,plants,imgs]=await Promise.all([
   loadCourtyard(),loadTex('./assets/sky.webp',true),loadTex('./assets/courtyard-sky.webp'),
   loadWalls(),loadTex('./assets/yard.webp',true),loadTex('./assets/indirect.webp'),loadFilm(),loadGarden(),
   Promise.all(names.map((n,i)=>Promise.all([
     loadTex('./assets/c'+i+'.webp',true),
     loadTex('./assets/'+(compact?'n':'relief-')+i+'.webp'),
     loadTex('./assets/'+(compact?'r':'finish-')+i+'.webp')
   ])))
 ])
 sky=sk;filmLut=lut;garden=plants
 indirect.wrapS=indirect.wrapT=daylight.wrapT=T.ClampToEdgeWrapping
 dome=makeSky(daylight);scene.add(dome)
 for(let i=-1;i<=9;i++)surfaces[i]=i===8?makeGlass(walls,daylight,yard):makeSurface(i,imgs,means,indirect)
 build(layers,surfaces)
 layers[5]=garden
 for(const layer of Object.values(layers))root.add(layer)
 // All model transforms are fixed, including garden parents. Instance
 // buffers and the camera continue to update independently.
 root.updateMatrixWorld(true)
 root.traverse(obj=>{obj.matrixAutoUpdate=false;obj.matrixWorldAutoUpdate=false})
 lighting()
 if(gl.extensions.has('OES_texture_float_linear'))prepareShadows(sun,scene)
 fbo()
 setupSize()
 ready=true;setView(view.cam,true)
 needsPaint=false;paint();frames.submitted();requestAnimationFrame(tick)
}
