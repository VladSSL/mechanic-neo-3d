import {batchLayer} from './batches.js'
import * as T from 'three'
import {collectSurface,finishSurfaces,indexRanges} from './visibility.js'
import {mirrorGLSL,prepareMirrors} from './mirrors.js'

// Positions are in Blender metres (Z up). Retain the original corner UVs and
// the diffuse irradiance calculated on the static surfaces of the courtyard.
export async function loadCourtyard(){
 const chunks=await Promise.all([0,1,2].map(async n=>{
   const res=await fetch('./assets/courtyard-'+n+'.bin?v=joint3')
   if(!res.ok)throw Error('Courtyard: HTTP '+res.status)
   return res.arrayBuffer()
 }))
 const buf=await new Response(new Blob(chunks).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
 const size=new DataView(buf).getUint32(0,true)
 const {b,m,base}=JSON.parse(new TextDecoder().decode(new Uint8Array(buf,4,size)))
 let offset=4+size
 return (layers,surfaces)=>{
   function group(id){
     if(!layers[id])layers[id]=new T.Group()
     return layers[id]
   }
   for(const [id,count,length,draws] of b){
     const geo=new T.BufferGeometry(),mats=[]
     const pos=new Float32Array(3*count),uv=new Float32Array(2*count)
     const color=new Uint8Array(count*3),light=new Uint8Array(count*3),finish=new Uint8Array(count*3)
     const attr=new Uint8Array(buf,offset,4*count)
     offset+=4*count
     const values=new Int32Array(buf,offset,5*count+length)
     offset+=values.byteLength
     let x=0,y=0,z=0,u=0,v=0
     for(let i=0;i<count;i++){
       const j=3*i,r=m[attr[i]]
       pos[j]=(x+=values[i])/10000
       pos[j+1]=(y+=values[count+i])/10000
       pos[j+2]=(z+=values[count*2+i])/10000
       const scale=4096*(periods[r[0]]||1)
       // Six tiles per repeat. Align the colour, relief and AO sheets with
       // the analytic joints instead of projecting a second grid over them.
       const ceramic=r[0]===0
       uv[i*2]=(u+=values[count*3+i])/(ceramic?4096*6*.603:scale)
       uv[i*2+1]=(v+=values[count*4+i])/(ceramic?4096*6*.7575:scale)
       for(let c=0;c<3;c++){
         color[j+c]=Math.round(255*Math.sqrt(r[c+1]))
         light[j+c]=attr[(c+1)*count+i]
       }
       finish[j]=Math.round(255*r[4])
       finish[j+1]=Math.round(255*(r[0]===8?r[7]:r[5]))
       finish[j+2]=Math.round(127*(r[0]===8?r[8]:r[6]))
     }
     let k=0
     const indices=count>65535?new Uint32Array(length):new Uint16Array(length)
     for(let i=0;i<length;i++)indices[i]=k+=values[5*count+i]
     geo.setIndex(new T.BufferAttribute(indices,1))
     geo.setAttribute('position',new T.BufferAttribute(pos,3))
     geo.setAttribute('uv',new T.BufferAttribute(uv,2))
     geo.setAttribute('color',new T.BufferAttribute(color,3,true))
     geo.setAttribute('bounce',new T.BufferAttribute(light,3,true))
     geo.setAttribute('finish',new T.BufferAttribute(finish,3,true))
     geo.computeBoundingSphere()
     for(const [start,n,kind] of draws){
       if(kind===8){
         // Glass vertices are contiguous in the packed mesh. Keep the ray
         // masks and the vertex inputs on the much smaller pane buffers.
         const panes=new T.BufferGeometry()
         let lo=count,hi=0
         for(let k=start;k<start+n;k++){
           lo=Math.min(lo,indices[k]);hi=Math.max(hi,indices[k])
         }
         for(const name of ['position','finish','color']){
           const a=geo.attributes[name]
           panes.setAttribute(name,new T.BufferAttribute(a.array.subarray(3*lo,3*hi+3),3,a.normalized))
         }
         const remap=hi-lo>65535?new Uint32Array(n):new Uint16Array(n)
         for(let k=0;k<n;k++)remap[k]=indices[start+k]-lo
         panes.setIndex(new T.BufferAttribute(remap,1))
         panes.boundingSphere=geo.boundingSphere
         prepareMirrors(panes,[[0,n,kind]])
         const glass=new T.Mesh(panes,surfaces[8])
         glass.castShadow=glass.receiveShadow=true
         group(id).add(glass)
         continue
       }
       geo.addGroup(start,n,mats.length)
       mats.push(surfaces[kind])
     }
     collectSurface(group(id),geo,id)
     const mesh=new T.Mesh(geo,mats)
     mesh.castShadow=mesh.receiveShadow=true
     group(id).add(mesh)
   }
   for(const [key,layer] of Object.entries(layers)){
     const id=Number(key)
     batchLayer(layer,[3,4,6].includes(id)?Infinity:9000)
     for(const mesh of layer.children){
       if(Array.isArray(mesh.material))indexRanges(mesh,id)
     }
   }
   finishSurfaces()
   // The full buildings extend past the 100 m garden plot. Keep their bases
   // supported in the overview without cutting away the outside walls.
   const stone=new T.MeshStandardMaterial({color:0xafa8a0,roughness:.94})
   for(const contour of base){
     const outline=new T.Shape(contour.map(([x,y])=>new T.Vector2(x,y)))
     const plinth=new T.Mesh(new T.ExtrudeGeometry(outline,{depth:2.27,bevelSize:.36,bevelThickness:.02,bevelSegments:1}),stone)
     plinth.position.z=-2.31
     plinth.receiveShadow=true
     group(2).add(plinth)
   }
   const slab=new T.Mesh(new T.BoxGeometry(100,100,2.16),stone)
   slab.position.z=-1.235
   group(2).add(slab)
 }
}

export const periods=[1,1.73,2.87,2.52,2.61,1.60,1.02,2.34]
export const bump=[.023,.61,.60,.75,.76,.49,.87,.61]
export const detail=[.105,.77,.90,.93,.88,.91,.97,.89]

const skyGLSL=`
uniform sampler2D daylight;
vec3 skyRadiance(vec3 d) {
  // Kloofendal 48d partly cloudy. Match Blender's mapping and sun clamp.
  vec2 point=vec2(.5-(atan(d.y,d.x)+.7234)*.159154943,.5+asin(clamp(d.z,-1.,1.))*.318309886);
  vec3 e=texture2D(daylight,point).rgb;
  return e*e*10.44;
}
`

export function makeSky(daylight){
 const dome=new T.Mesh(new T.SphereGeometry(1450,32,16),new T.ShaderMaterial({
   side:T.BackSide,depthWrite:false,
   uniforms:{daylight:{value:daylight}},
   vertexShader:`varying vec3 dir;
   void main(){
     dir=vec3(position.x,-position.z,position.y);
     gl_Position=projectionMatrix*viewMatrix*vec4(position+cameraPosition,1.);
   }`,
   fragmentShader:skyGLSL+`
   varying vec3 dir;
   void main(){
     vec3 d=normalize(dir);
     vec3 sky=skyRadiance(d);
     sky=mix(vec3(.28,.32,.35),sky,smoothstep(-.1,.025,d.z));
     gl_FragColor=vec4(sky,1.);
   }`
 }))
 dome.frustumCulled=false
 dome.renderOrder=10
 return dome
}

export function makeGlass(walls,daylight,yard){
 const glass=new T.ShaderMaterial({
   side:T.DoubleSide,transparent:true,depthWrite:true,forceSinglePass:true,
   uniforms:{yard:{value:yard},walls:{value:walls},daylight:{value:daylight},reflectOn:{value:1},colored:{value:1},power:{value:1}},
   vertexShader:`
     attribute vec3 color,finish;
     in highp uvec4 wallMask;
     flat out highp uvec4 candidateWalls;
     varying vec3 p,transmission,params;
     void main(){
       candidateWalls=wallMask;
       p=position;
       transmission=color*color;
       params=finish;
       gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
     }`,
   fragmentShader:skyGLSL+mirrorGLSL+`
     uniform sampler2D yard;
     uniform float reflectOn,colored,power;
     varying vec3 p,transmission,params;
     void main(){
       if(reflectOn<.5){
         gl_FragColor=vec4(mix(vec3(.52),vec3(.065,.086,.11),colored),1.);
         return;
       }
       vec3 eye=vec3(cameraPosition.x,-cameraPosition.z,cameraPosition.y);
       vec3 I=normalize(p-eye);
       vec3 n=normalize(cross(dFdx(p),dFdy(p)));
       n=faceforward(n,I,n);
       vec3 wave=sin(p.yzx*4.1+p.zxy*1.25)+.43*sin(p.zxy*6.43-p.xyz*3.7);
       n=normalize(n+wave*.0009);
       vec3 d=reflect(I,n);
       vec4 facade=reflectWalls(p,d);
       // The lower panes look into the 100 m garden instead of the sky.
       vec2 xy=p.xy+d.xy*max(p.z-.115,0.)/max(-d.z,.0001);
       vec3 ground=texture2D(yard,xy*.01+.5).rgb*1.5;
       float edge=smoothstep(47.,50.,max(abs(xy.x),abs(xy.y)));
       vec3 environment=mix(skyRadiance(d),mix(ground,vec3(.17,.18,.135),edge),smoothstep(0.,.003,-d.z));
       float sideLight=1.-smoothstep(.61,.81,abs(n.x));
       vec3 reflected=mix(environment,facade.rgb*mix(.95,2.74,sideLight),facade.a);
       float ior=params.b*2.008;
       float f0=pow((ior-1.)/(ior+1.),2.);
       float fresnel=clamp(f0+(1.-f0)*pow(1.-clamp(dot(-I,n),0.,1.),5.)+params.g,0.,1.);
       float alpha=1.-(1.-fresnel)*transmission.g;
       vec3 radiance=reflected*vec3(.96,1.,1.09)*power*fresnel;
       gl_FragColor=vec4(radiance/alpha,alpha);
     }`
 })
 glass.shadowSide=T.DoubleSide
 return glass
}

export function makeSurface(i,imgs,means,indirect){
 const mapped=i>=0&&i<8
 const opt={side:T.DoubleSide,vertexColors:true,flatShading:true}
 if(mapped)Object.assign(opt,{map:imgs[i][0],normalMap:imgs[i][1],roughnessMap:imgs[i][2],aoMap:imgs[i][2]})
 const mt=new T.MeshStandardMaterial(opt)
 mt.shadowSide=T.DoubleSide
 const un={
   paint:{value:1},detail:{value:1},roughDetail:{value:1},baked:{value:1},bounceGain:{value:1},
   origin:{value:new T.Vector3(...(mapped?means[i]:[1,1,1]))},
   blendTint:{value:0},baseTint:{value:new T.Color()},tintRef:{value:1},indirect:{value:indirect}
 }
 mt.userData.u=un
 mt.customProgramCacheKey=()=>i===0?'ceramic':i===5?'timber':mapped?'textured':'plain'
 mt.onBeforeCompile=s=>{
   Object.assign(s.uniforms,un)
   const vary='varying vec3 vPoint,vBounce,vFinish;\n'
   s.vertexShader=vary+'attribute vec3 bounce,finish;\n'+s.vertexShader.replace('#include <begin_vertex>',`
     #include <begin_vertex>
     vPoint=position; vBounce=bounce*1.9921875; vFinish=finish;
   `)
   // All packed surfaces use flat face normals. Normal offset on the
   // directional shadow map is zero. No vertex normal stream is needed.
   s.vertexShader=s.vertexShader.replace('#include <shadowmap_vertex>',T.ShaderChunk.shadowmap_vertex.replace(
      'inverseTransformDirection( transformedNormal, viewMatrix )','vec3(0.)'))
   s.fragmentShader=vary+`
    uniform float paint,detail,roughDetail,blendTint,tintRef,baked,bounceGain;
    uniform vec3 origin,baseTint;
    uniform sampler2D indirect;
    float variation(vec2 cell){
      vec3 p=fract(vec3(cell.xyx)*vec3(.1031,.11369,.13787));
      p+=dot(p,p.yzx+19.19);
      return fract((p.x+p.y)*p.z);
    }
    float tiling(vec2 m){
      vec2 size=vec2(.603,.7575);
      vec2 cell=m/size;
      vec2 edge=(.5-abs(fract(cell)-.5))*size;
      vec2 px=max(fwidth(m),vec2(.0001));
      // Solid end bays have UVs aligned to the 6 x 5 physical joint grid.
      // Preserve visible joint coverage as a tile shrinks below ten pixels.
      vec2 halfJoint=.005+min(vec2(.007),px*.089);
      vec2 line=clamp((px*.5+halfJoint-edge)/px,vec2(0.),min(vec2(1.),2.*halfJoint/px));
      float grout=max(line.x,line.y);
      float panel=mix(.97,1.028,variation(floor(cell)));
      float relief=mix(panel,.14,grout);
      return mix(relief,.983,smoothstep(.08,.29,max(px.x,px.y)));
    }
   `+s.fragmentShader
   // All four maps use the same UV set and the same identity transform.
   // Only interpolate that pair once for normal, colour and finish shading.
   if(mapped){
     for(const chunk of ['normal_fragment_begin','normal_fragment_maps']){
       s.fragmentShader=s.fragmentShader.replace('#include <'+chunk+'>',
         T.ShaderChunk[chunk].replaceAll('vNormalMapUv','vMapUv'))
     }
   }
   s.fragmentShader=s.fragmentShader.replace('#include <map_fragment>','')
   .replace('#include <color_fragment>',`
     vec3 albedo=vColor.rgb*vColor.rgb;
     float baseL=dot(albedo,vec3(.3,.56,.14));
     albedo=mix(albedo,baseTint*clamp(baseL/tintRef,.35,1.75),blendTint);
     diffuseColor.rgb=mix(vec3(.674,.664,.63),albedo,paint);
     #ifdef USE_MAP
       vec3 tex=texture2D(map,vMapUv).rgb;
       diffuseColor.rgb*=mix(vec3(1.),tex/origin,detail);
       ${i===5?'diffuseColor.rgb*=mix(vec3(1.),vec3(.784,.803,.862),baked*paint);':''}
       ${i===0?'diffuseColor.rgb*=mix(1.,tiling(vMapUv*6.*vec2(.603,.7575)),min(1.,detail*10.));':''}
       float stain=sin(vPoint.x*.37+sin(vPoint.z*.68))*sin(vPoint.y*.58-vPoint.z*.73);
       diffuseColor.rgb*=1.+.025*stain*min(1.,detail*10.);
     #endif
     totalEmissiveRadiance+=albedo*vFinish.b*2.008*baked;
   `)
   // Compensate for the depth covered by one shadow texel when the
   // sunlight grazes a wall. A single large bias would detach ground shadows.
   // Opaque standard materials have no transmission. Both direct terms
   // vanish for dotNL <= 0, so skip the filtered sun lookup in that case.
   .replace('#include <lights_fragment_begin>',T.ShaderChunk.lights_fragment_begin.replace(
     'directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap',
     'directLight.visible && receiveShadow && dot(geometryNormal,directLight.direction)>0. ) ? getShadow( directionalShadowMap'
   ).replace(
     'directionalLightShadow.shadowBias,',
     'directionalLightShadow.shadowBias - clamp(1. / max(.12, abs(dot(nonPerturbedNormal, directLight.direction))) - 1.4, 0., 6.) * .000132,'
   ))
   // Do not sample the prefiltered environment when reflections are off.
   .replace('#include <lights_fragment_maps>',`
     #ifdef USE_ENVMAP
     if(envMapIntensity>0.){
       #include <lights_fragment_maps>
     }
     #endif
   `)
   .replace('#include <roughnessmap_fragment>',`
     float roughnessFactor=vFinish.r;
     #ifdef USE_ROUGHNESSMAP
       vec2 finishSample=texture2D(roughnessMap,vMapUv).rg;
       roughnessFactor=mix(.8,finishSample.g,roughDetail);
     #endif`)
   .replace('#include <metalnessmap_fragment>','float metalnessFactor=vFinish.g*paint;')
   .replace('#include <aomap_fragment>',`
     vec3 indirectLight=vBounce;
     // Narrow wall sections share vertices with the occluded backs of panels.
     // Bound their sky irradiance outside the recesses.
     ${i===0?'indirectLight=max(indirectLight,vec3(.304,.30,.355));':''}
     if(vPoint.z<.161&&vPoint.z>.045){
        indirectLight=texture2D(indirect,vPoint.xy*.01+.5).rgb;
        reflectedLight.directDiffuse*=mix(1.,.78,baked);
        reflectedLight.directSpecular*=mix(1.,.76,baked);
     }
     reflectedLight.indirectDiffuse=mix(reflectedLight.indirectDiffuse,material.diffuseColor*(indirectLight*bounceGain+.016),baked);
     #ifdef USE_AOMAP
       float occlusion=mix(1.,finishSample.r,aoMapIntensity);
       reflectedLight.indirectDiffuse*=occlusion;
       ${i===0?'':'reflectedLight.directDiffuse*=occlusion;'}
     #endif
   `)
   .replace('#include <opaque_fragment>',`
     outgoingLight=mix(outgoingLight,vec3(.29,.37,.46),baked*.043*clamp((length(vViewPosition)-8.)/144.,0.,1.));
     #include <opaque_fragment>
   `)
 }
 return mt
}
