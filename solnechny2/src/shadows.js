import * as T from 'three'

// Three r174 uses a separable, interpolated 3x3 box filter for PCFSoft.
// A line across that footprint has weights [1-f, 1, 1, f]. Pair adjacent
// taps in hardware. Each filtered depth lookup then supplies a 2x2 block
// of the same 16 comparisons, retaining the original penumbra.
const pcf=`
  if(shadowIntensity<=0.)return 1.;
  vec2 cell=shadowCoord.xy*shadowMapSize-.5;
  vec2 f=fract(cell);
  vec2 lower=2.-f,upper=1.+f;
  vec2 a=(floor(cell)-.5+1./lower)/shadowMapSize;
  vec2 b=(floor(cell)+1.5+f/upper)/shadowMapSize;
  float z=shadowCoord.z;
  shadow=(
    lower.x*lower.y*texture(sunDepth,vec3(a,z))+
    upper.x*lower.y*texture(sunDepth,vec3(b.x,a.y,z))+
    lower.x*upper.y*texture(sunDepth,vec3(a.x,b.y,z))+
    upper.x*upper.y*texture(sunDepth,vec3(b,z))
  )*(1./9.);
`
const chunk=T.ShaderChunk.shadowmap_pars_fragment
const start='#elif defined( SHADOWMAP_TYPE_PCF_SOFT )'
const soft=chunk.indexOf(start)
const end=chunk.indexOf('#elif defined( SHADOWMAP_TYPE_VSM )',soft)
export function prepareShadows(sun,scene){
 if(soft<0||end<0)return
 const {x:w,y:h}=sun.shadow.mapSize
 const depth=new T.DepthTexture(w,h,T.FloatType)
 depth.minFilter=depth.magFilter=T.LinearFilter
 depth.compareFunction=T.LessEqualCompare
 sun.shadow.camera.updateProjectionMatrix()
 sun.shadow.map=new T.WebGLRenderTarget(w,h,{
   depthTexture:depth, minFilter:T.NearestFilter,magFilter:T.NearestFilter
 })
 const shaderBlock='uniform highp sampler2DShadow sunDepth;\n'+chunk.slice(0,soft+start.length)+'\n'+pcf+chunk.slice(end)
 const materials=new Set()
 scene.traverse(obj=>{
    if(!obj.receiveShadow)return
    if(Array.isArray(obj.material))for(const m of obj.material)materials.add(m)
    else materials.add(obj.material)
 })
 for(const m of materials){
   if(!m.isMeshStandardMaterial&&!m.isMeshLambertMaterial&&!m.isShadowMaterial)continue
   const compile=m.onBeforeCompile
   m.onBeforeCompile=function(shader,renderer){
     compile.call(this,shader,renderer)
     shader.uniforms.sunDepth={value:depth}
     shader.fragmentShader=shader.fragmentShader.replace('#include <shadowmap_pars_fragment>',shaderBlock)
   }
 }
}
