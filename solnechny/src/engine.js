import * as T from 'three'
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js'
import {KTX2Loader} from 'three/examples/jsm/loaders/KTX2Loader.js'
const V=T.Vector3, min=Math.min, max=Math.max, clamp=T.MathUtils.clamp, deg=Math.PI/180, one=new T.Color(1,1,1)
export const names=['Фасадная плитка','Бетон','Асфальт','Мощение','Газон','Дерево','Резиновая крошка','Песок']
const means=[[0.0375677,0.0397803,0.0454108],[0.146441,0.126467,0.0988022],[0.0579385,0.0625162,0.0610056],[0.21384,0.151507,0.0931411],[0.156603,0.119234,0.0487678],[0.0549935,0.0303197,0.0151675],[0.174197,0.0469673,0.0355383],[0.26511,0.151217,0.0882734],], periods=[2.9,2.4,3.1,3.12,2.65,1.55,1.7,1.88]
const bump=[.39,.36,.42,.66,.68,.55,.63,.63], detail=[.84,.51,.96,.98,.97,1,1,.95]
const frame=document.getElementById('stage'), compass=document.querySelector('#north svg')
export const small=()=>matchMedia('(max-width:950px),(max-height:640px)').matches
const pause=()=>matchMedia('(prefers-reduced-motion:reduce)').matches
const scene=new T.Scene, root=new T.Group, camera=new T.PerspectiveCamera(21,1,.32,1800)
root.rotation.x=-Math.PI/2;scene.add(root)
const layers={},surfaces={},flat=new T.Color(.64,.635,.60)
let beforeTarget,onlySplit=false;let gl,quad,controls,renderTarget,sun,hemi,shadowFloor,contact,sky,data,options,ui
let playing=false,needsPaint=true,tw=null,ready=false,active=false,shadowDirty=true,prevFrame=0,W,H,dpr,sw,sh,cx,cy,viewW,viewH,full=false,farBg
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
   // Interaction already draws the new maps. Refresh an idle view just once.
   dirty()
   results.forEach((r,i)=>{if(r.status==='rejected')console.warn('4K:',names[i],r.reason)})
   return results.every(r=>r.status==='fulfilled')
 }finally{
   loader.dispose()
 }
}
async function getMesh(){
 const a=await Promise.all(['a','b'].map(async c=>{const r=await fetch('./assets/district-'+c+'.bin');if(!r.ok)throw Error('HTTP '+r.status);return r.arrayBuffer()}))
 const buf=await new Response(new Blob(a).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
 const headLen=new DataView(buf).getUint32(0,true), desc=JSON.parse(new TextDecoder().decode(new Uint8Array(buf,4,headLen)))
 return {buf,start:4+headLen,...desc}
}
function geo(m){
 let p=data.start+m.a
 const xyz=new Uint16Array(data.buf,p,m.v*3);p+=m.v*6
 const I=m.v>65535?Uint32Array:Uint16Array
 let ix
 if(p%I.BYTES_PER_ELEMENT)ix=new I(data.buf.slice(p,p+m.n*3*I.BYTES_PER_ELEMENT))
 else ix=new I(data.buf,p,m.n*3)
 p+=m.n*3*I.BYTES_PER_ELEMENT
 const mat=new Uint8Array(data.buf,p,m.n)
 const coords=new Float32Array(m.v*3)
 for(let i=0;i<3;i++){
   let v=0;for(let j=0;j<m.v;j++){
     v=(v+xyz[i*m.v+j])&65535;coords[3*j+i]=m.p[i]+m.d[i]*v/65535
   }
 }
 let val=0;const index=new Uint32Array(m.n*3)
 for(let k=0;k<ix.length;k++)index[k]=val=(val+ix[k])&(m.v>65535?-1:65535)
 const pos=new Float32Array(m.n*9), colors=new Uint8Array(m.n*9),uv=new Float32Array(m.n*6)
 const geometr=new T.BufferGeometry(),mats=[]
 let last=-999,first=0
 for(let j=0;j<m.n;j++){
   const ab=data.m[mat[j]], type=ab[0]
   if(type!==last){
     if(j)geometr.addGroup(first*3,(j-first)*3,mats.length-1)
     first=j;mats.push(surfaces[type]);last=type
   }
   let o=j*9
   for(let k=0;k<3;k++){
     const v=index[3*j+k]*3,q=o+k*3
     for(let l=0;l<3;l++){pos[q+l]=coords[v+l]; colors[q+l]=min(255,Math.round(ab[l+1]*255))}
   }
   if(type<0||type>=8)continue
   const ax=pos[o+3]-pos[o],ay=pos[o+4]-pos[o+1],az=pos[o+5]-pos[o+2],bx=pos[o+6]-pos[o],by=pos[o+7]-pos[o+1],bz=pos[o+8]-pos[o+2]
   let nx=ay*bz-az*by,ny=az*bx-ax*bz,nz=ax*by-ay*bx
   const hor=nz*nz>.47*(nx*nx+ny*ny),ll=Math.sqrt(nx*nx+ny*ny)||1,scale=periods[type]
   for(let k=0;k<3;k++){
     const q=o+3*k,x=pos[q],y=pos[q+1],z=pos[q+2]
     uv[6*j+2*k]=(hor?(x*.826+y*.564):((ny*x-nx*y)/ll))/scale
     uv[6*j+2*k+1]=(hor?(-x*.564+y*.826):z)/scale
   }
 }
 geometr.addGroup(first*3,(m.n-first)*3,mats.length-1)
 geometr.setAttribute('position',new T.BufferAttribute(pos,3));geometr.setAttribute('color',new T.BufferAttribute(colors,3,true));geometr.setAttribute('uv',new T.BufferAttribute(uv,2))
 geometr.computeVertexNormals();geometr.computeBoundingSphere()
 const mesh=m.i?.length>1?new T.InstancedMesh(geometr,mats,m.i.length):new T.Mesh(geometr,mats)
 if(m.i)m.i.forEach((arr,i)=>{
   const matrix=new T.Matrix4().set(...arr,0,0,0,1)
   if(mesh.isInstancedMesh)mesh.setMatrixAt(i,matrix);else mesh.applyMatrix4(matrix)
 })
 mesh.castShadow=mesh.receiveShadow=true
 if(!layers[m.g]){layers[m.g]=new T.Group;root.add(layers[m.g])}
 layers[m.g].add(mesh)
}
function makeMaterials(images){
 for(let i=-1;i<=10;i++){
   const surface=i>=0&&i<=7,glass=i===8, metal=i===9,tree=i===10
   let opt={side:T.DoubleSide,vertexColors:true,roughness:glass?.19:metal?.34:.83,metalness:glass?.56:metal?.52:0}
   if(surface)Object.assign(opt,{map:images[i][0],normalMap:images[i][1],roughnessMap:images[i][2],aoMap:images[i][2]})
   const mt=new T.MeshStandardMaterial(opt)
   const un={roughDetail:{value:1},paint:{value:1},detail:{value:1},origin:{value:new T.Vector3(...(surface?means[i]:[1,1,1]))},blendTint:{value:0},baseTint:{value:new T.Color('#ffffff')},tintRef:{value:1}}
   mt.userData.u=un
   mt.customProgramCacheKey=()=>surface?'finish':(tree?'leaf':'wall')
   mt.onBeforeCompile=s=>{
     Object.assign(s.uniforms,un)
     s.fragmentShader='uniform float roughDetail, paint, detail, blendTint, tintRef;uniform vec3 origin,baseTint;\n'+s.fragmentShader
     s.fragmentShader=s.fragmentShader.replace('#include <map_fragment>','')
       .replace('#include <color_fragment>',`
          #include <color_fragment>
          float baseL=dot(diffuseColor.rgb,vec3(0.3,0.56,0.14));
          diffuseColor.rgb=mix(diffuseColor.rgb,baseTint*clamp(baseL/tintRef,.35,1.75),blendTint);
          diffuseColor.rgb=mix(vec3(.674,.664,.63),diffuseColor.rgb,paint);
          #ifdef USE_MAP
            vec3 tex=texture2D(map,vMapUv).rgb;
            vec3 value=clamp(tex/origin,vec3(.17),vec3(2.45));
            value=mix(value,vec3(dot(value,vec3(.26,.56,.18))),.45);
            diffuseColor.rgb*=mix(vec3(1.),value,detail);
          #endif
       `)
       .replace('#include <roughnessmap_fragment>',`
          float roughnessFactor=roughness;
          #ifdef USE_ROUGHNESSMAP
            roughnessFactor=mix(roughness,clamp(texture2D(roughnessMap,vRoughnessMapUv).g*.8+.155,.34,1.),roughDetail);
          #endif`)
     if(tree)s.fragmentShader=s.fragmentShader.replace('#include <opaque_fragment>','outgoingLight+=.24*diffuseColor.rgb;\n#include <opaque_fragment>')
   }
   if(tree)mt.shadowSide=T.DoubleSide
   surfaces[i]=mt
 }
}
function lighting(){
 sun=new T.DirectionalLight(0xfff1dc,3.2);sun.castShadow=true
 hemi=new T.HemisphereLight(0xe5f2ff,0xffecd8,1.6)
 sun.target.position.set(0,14,0)
 Object.assign(sun.shadow.camera,{near:1,far:430,left:-86,right:86,top:86,bottom:-86})
 const res=min(gl.capabilities.maxTextureSize,small()?2048:3072)
 sun.shadow.mapSize.set(res,res)
 sun.shadow.bias=-.00011;sun.shadow.normalBias=.019;sun.shadow.radius=2.2
 scene.add(sun,hemi,sun.target)
 sky.mapping=T.EquirectangularReflectionMapping;sky.wrapT=T.ClampToEdgeWrapping
 scene.environment=sky; scene.environmentRotation.y=1.72
 shadowFloor=new T.Mesh(new T.PlaneGeometry(1800,1800),new T.ShadowMaterial({color:0x69707c,opacity:.31,depthWrite:false}))
 shadowFloor.rotation.x=-Math.PI/2;shadowFloor.receiveShadow=true;scene.add(shadowFloor)
 const contactMat=new T.ShaderMaterial({transparent:true,depthWrite:false,vertexShader:`varying vec2 v;void main(){v=(uv-.5)*135.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
 fragmentShader:`varying vec2 v;void main(){vec2 p=abs(v)-vec2(49.7);float d=length(max(p,0.));gl_FragColor=vec4(.1,.08,.04,.24*exp(-.27*d)+.32*exp(-d*1.3));}`})
 contact=new T.Mesh(new T.PlaneGeometry(135,135),contactMat);contact.rotation.x=-Math.PI/2;contact.position.y=-2.31;scene.add(contact)
}
function fbo(){
 renderTarget=new T.WebGLRenderTarget(1,1,{type:gl.extensions.has('EXT_color_buffer_float')?T.HalfFloatType:T.UnsignedByteType,depthBuffer:true,minFilter:T.LinearFilter,magFilter:T.LinearFilter})
 renderTarget.samples=gl.capabilities.maxSamples>=4?(small()&&window.devicePixelRatio>1?0:4):0
 const un={first:{value:renderTarget.texture},hasBefore:{value:0},t:{value:renderTarget.texture},sz:{value:new T.Vector2(1,1)},ratio:{value:.5},fadeOut:{value:0},exposure:{value:1},contrast:{value:1},sat:{value:1},glow:{value:.1},vig:{value:.1}}
 const shader=new T.ShaderMaterial({uniforms:un,depthWrite:false,depthTest:false,
 vertexShader:`varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}`,
 fragmentShader:`varying vec2 v;uniform sampler2D t,first;uniform float hasBefore;uniform float exposure,contrast,sat,glow,vig,ratio,fadeOut; uniform vec2 sz;
 vec3 toning(vec3 x){return min(x,vec3(.76))+max(x-.76,0.)/(1.+4.1667*max(x-.76,0.));}
 void main(){
 vec4 a=hasBefore>.5 && v.x<ratio ? texture2D(first,v) : texture2D(t,v);
 vec2 q=v-vec2(.54,.61);float d=dot(q,q);
 vec3 back=mix(vec3(.946,.944,.911),vec3(.772,.789,.774),min(1.,d*1.9));
 vec3 x=a.rgb+back*(1.-a.a);
 vec3 bloom=vec3(0.);
 float blend=(1.-step(v.x,ratio)*fadeOut);
 if(glow*blend>0.0001){
   for(int i=0;i<12;i++){
     float f=float(i)+.5;
     vec2 off=vec2(cos(f*2.4),sin(f*2.4))*(1.+f*1.35)/sz;
     vec4 tap=texture2D(t,v+off);
     bloom+=max(tap.rgb-vec3(.62),vec3(0.))*tap.a;
   }
 }
 vec3 outc=toning((x+glow*bloom*.17)*mix(vec3(1.),vec3(1.02,1.,.975),blend)*mix(1.,exposure,blend));
 outc=mix(vec3(dot(outc,vec3(.2126,.7152,.0722))),outc,mix(1.,sat,blend));
 outc=(outc-.24)*mix(1.,contrast,blend)+.24;
 outc*=1.-blend*vig*smoothstep(.06,.59,d);
 gl_FragColor=vec4(max(outc,vec3(0.)),1.);
 #include <colorspace_fragment>
 }`})
 quad=new T.Mesh(new T.PlaneGeometry(2,2),shader);post.add(quad)
}
const tintRef=[.407,.285,.083,.449,.222,.26,.42,.61]
function assign(p,level){
 const selective=level===-1, colored=selective?p.colorOn:level>=3, textures=selective?p.texturesOn:level>=4
 const lit=selective?p.lighting:level>=8, windows=selective?p.reflections:level>=7
 const sunshade=lit&&(selective?p.shadows:true)
 for(const [k,grp]of Object.entries(layers)){
   const n=+k
   grp.visible=full?n===7:n!==7
   if(!selective&&!full){
     if(n===1||n===11||n===12)grp.visible=level>=1
     if(n===11||n===12)grp.visible=level>=2
     if(n===4)grp.visible=level>=5
     if(n===5||n===6)grp.visible=level>=6
   }
 }
 for(let i=-1;i<=10;i++){
   const m=surfaces[i],u=m.userData.u
   u.paint.value=colored?1:0
   u.blendTint.value=colored&&p.custom[i]?1:0
   if(u.blendTint.value){u.baseTint.value.set(p.custom[i]);u.tintRef.value=tintRef[i]||1}
   const enabled=textures&&(!selective||p.tex[i])
   if(i>=0&&i<8){
     u.detail.value=enabled&&(!selective||p.mapBase)?detail[i]:0
     u.roughDetail.value=enabled&&(!selective||p.mapRough)?1:0
     m.normalScale.setScalar(enabled&&(!selective||p.mapNormal)?bump[i]:0)
     m.aoMapIntensity=enabled&&(!selective||p.mapAO)?.95:0
   }
   if(i===8){m.metalness=windows?.61:0;m.roughness=windows?.145:.68}
   m.envMapIntensity=windows?(i===8?1.0:i===9?.8:.21):0
 }
 const a=(lit?p.az:26)*deg,e=(lit?p.elev:55)*deg
 const temp=lit?p.warm/100:0
 sun.position.set(192*Math.cos(e)*Math.cos(a),14+192*Math.sin(e),192*Math.cos(e)*Math.sin(a))
 sun.color.copy(one).lerp(new T.Color(temp>0?'#ffac62':'#aecfff'),Math.abs(temp))
 sun.intensity=lit?p.intensity/100*2.95:1.35
 hemi.color.set(lit?0xc6dbf8:0xffffff);hemi.groundColor.set(lit?0xffebd7:0xf3f0ed)
 hemi.intensity=lit?1.45-.36*Math.abs(temp):2.16
 sun.shadow.intensity=sunshade?.94:0
 contact.visible=!full;shadowFloor.position.y=full?0:-2.318;shadowFloor.visible=sunshade
 gl.shadowMap.autoUpdate=false
 gl.shadowMap.needsUpdate=sunshade&&(shadowDirty||!sun.shadow.map)
 prevShade=sunshade
}
let prevShade=false
function paint(){
 const isSteps=ui.mode==='steps',split=ui.split
 const r=renderTarget,stage=isSteps?ui.step+1:-1
 const u=quad.material.uniforms
 if(!onlySplit){
   gl.setClearColor(0,0)
   gl.setScissorTest(false)
   // Move the near plane to retain centimetre precision when viewed from above.
   camera.near=clamp((camera.position.distanceTo(controls.target)-96)*.56,.12,1300)
   camera.updateProjectionMatrix()
   if(split){
     if(!beforeTarget)beforeTarget=new T.WebGLRenderTarget(sw,sh,{type:r.texture.type,depthBuffer:true})
     beforeTarget.setSize(sw,sh)
     gl.setRenderTarget(beforeTarget);gl.clear()
     assign(options,isSteps?stage-1:2)
     gl.render(scene,camera)
   }
   assign(options,stage)
   gl.setRenderTarget(r);gl.clear()
   gl.render(scene,camera)
   shadowDirty=false
 }
 onlySplit=false
 u.first.value=split&&beforeTarget?beforeTarget.texture:renderTarget.texture
 u.hasBefore.value=split?1:0
 gl.setRenderTarget(null);gl.setViewport(0,0,sw,sh)
 const postOn=isSteps?stage>=8:options.fx
 u.ratio.value=ui.pos;u.fadeOut.value=split?1:0
 u.exposure.value=postOn&&options.evOn?2**(options.ev/100):1;u.contrast.value=postOn&&options.contrastOn?1+options.contrast/100:1;u.sat.value=postOn&&options.satOn?1+options.sat/100:1
 u.glow.value=postOn&&options.bloomOn?options.bloom/100:0;u.vig.value=postOn&&options.vignetteOn?options.vignette/100:0
 gl.render(post,proj)
 compass.style.transform='rotate('+(-controls.getAzimuthalAngle())+'rad)'
}

export function redrawSplit(){if(!needsPaint&&beforeTarget&&ui.split)onlySplit=true;needsPaint=true}
export function dirty(shadows=false){onlySplit=false;needsPaint=true;if(shadows)shadowDirty=true}
function project(){
 camera.aspect=W/H
 camera.setViewOffset(W,H,W/2-cx,H/2-cy,W,H);camera.updateProjectionMatrix()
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
 camera.zoom=1
 if(panelH>0){
   cy=(H-panelH+top)*.5
   if([0,3,4].includes(ui.cam))camera.zoom=clamp((H-panelH-top-6)/(W*.79),.43,1)
   else cy-=H*.085
 }
 document.getElementById('app').style.setProperty('--cx',cx+'px')
 dpr=min(window.devicePixelRatio||1,isSmall?2:1.65,Math.sqrt(3100000/W/H))
 sw=Math.round(W*dpr);sh=Math.round(H*dpr)
 gl.setSize(sw,sh,false);renderTarget.setSize(sw,sh)
 quad.material.uniforms.sz.value.set(sw,sh)
 project()
 if(ui.split&&Math.abs(ui.pos-.5)<.001)ui.pos=cx/W
 dirty()
}
const calc=(h,w,angle)=>max(H/viewH*h,H/viewW*w)*.5/Math.tan(angle*deg/2)
function config(i){
 const near=i===1||i===2
 const focus=new V(0,18,0),pos=new V()
 let fov=20
 if(near){
   const phone=W/H<.9
   if(i===1){
      pos.set(6.0,11.4,15.48);focus.set(5.04,3.05,-7.2)
      fov=phone?79:54
   }else{
      pos.set(7.43,1.87,8.5);focus.set(5.6,5.5,-10.6);fov=phone?88:59
   }
 }else if(i===3){
   fov=9;focus.set(0,0,0);pos.set(0,calc(111,112,fov),.3)
 }else if(i===4){
   fov=18;focus.set(0,20,0)
   pos.set(240,147,118).normalize().multiplyScalar(calc(133,165,fov)).add(focus)
 }else{
   pos.set(190,206,-37).normalize().multiplyScalar(calc(132,155,fov)).add(focus)
 }
 return {pos,focus,fov}
}
function cameraTo(params,immediate){
 const {pos,focus,fov}=params
 if(immediate||pause()){
   tw=null;camera.fov=fov;controls.target.copy(focus);camera.position.copy(pos);project()
   controls.update();dirty(true);return
 }
 let from=new T.Spherical().setFromVector3(camera.position.clone().sub(controls.target))
 let to=new T.Spherical().setFromVector3(pos.clone().sub(focus))
 to.theta=from.theta+Math.atan2(Math.sin(to.theta-from.theta),Math.cos(to.theta-from.theta))
 tw={start:performance.now(),time:860,from,to,old:controls.target.clone(),focus,f1:camera.fov,fov}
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
export function stop(){playing=false;let btn=document.getElementById('spin');btn.setAttribute('aria-pressed','false')}
export function spin(){playing=!playing;document.querySelector('#spin').setAttribute('aria-pressed',String(playing));dirty()}
function point(clientX,clientY){
 const ray=new T.Raycaster()
 ray.setFromCamera(new T.Vector2(clientX/W*2-1,1-clientY/H*2),camera)
 const hits=ray.intersectObjects(Object.values(layers).filter(l=>l.visible),true)
 if(hits.length){
   const focus=hits[0].point
   const pos=camera.position.clone().sub(focus).multiplyScalar(.55).add(focus)
   cameraTo({pos,focus,fov:camera.fov})
 }
}
function tick(now){
 requestAnimationFrame(tick)
 if(!ready||ui.mode==='gallery'||document.hidden)return
 const dt=min(.04,(now-prevFrame)/1000);prevFrame=now
 if(tw){
   const p=clamp((now-tw.start)/tw.time,0,1),a=p*p*(3-2*p)
   const f=tw.from,t=tw.to
   const radius=Math.exp((1-a)*Math.log(f.radius)+a*Math.log(t.radius))
   controls.target.lerpVectors(tw.old,tw.focus,a);camera.position.setFromSphericalCoords(radius,f.phi+a*(t.phi-f.phi),f.theta+a*(t.theta-f.theta)).add(controls.target)
   camera.fov=(1-a)*tw.f1+a*tw.fov;project()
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
 controls.update()
 if(needsPaint){needsPaint=false;paint()}
}
export async function boot(config,view){
 options=config;ui=view
 gl=new T.WebGLRenderer({antialias:false,alpha:true,powerPreference:'high-performance',preserveDrawingBuffer:true})
 gl.setPixelRatio(1);gl.autoClear=false;gl.shadowMap.enabled=true;gl.shadowMap.type=T.PCFSoftShadowMap
 frame.appendChild(gl.domElement)
 controls=new OrbitControls(camera,gl.domElement);controls.enableDamping=true;controls.dampingFactor=.145;controls.rotateSpeed=.64;controls.zoomSpeed=.94;controls.panSpeed=.9
 controls.minPolarAngle=.0001
 controls.addEventListener('start',()=>{stop();tw=null})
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
 const [mesh,sk,imgs]=await Promise.all([getMesh(),loadTex('./assets/sky.webp',true),Promise.all(names.map((n,i)=>Promise.all(['c','n','r'].map(t=>loadTex('./assets/'+t+i+'.webp',t==='c')))))])
 sky=sk;data=mesh
 makeMaterials(imgs)
 for(const b of data.b)geo(b)
 data=null
 lighting();fbo()
 setupSize()
 ready=true;setView(view.cam,true)
 paint();requestAnimationFrame(tick)
}

