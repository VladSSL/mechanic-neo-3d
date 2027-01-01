import {FXAAShader} from 'three/examples/jsm/shaders/FXAAShader.js'
import { LinearFilter, NoColorSpace, TextureLoader } from 'three'

// film.png is a 64³ RGB test chart processed through Blender 4.3.2's OCIO
// config. For each channel index n, take (2 ** (n / 5) - 1) / 127 in linear
// Rec.709, apply +0.078 EV, then AgX - Medium High Contrast and AgX on sRGB.
// AgX by Troy Sobotka, further developed by Zijun Eary Zhou, Mark Faderbauer
// and Sakari Kapanen. https://github.com/EaryChow/AgX
export async function loadFilm() {
  const lut = await new TextureLoader().loadAsync('./assets/film.png')
  lut.colorSpace = NoColorSpace // Store display values verbatim.
  lut.flipY = false
  lut.generateMipmaps = false
  lut.minFilter = lut.magFilter = LinearFilter
  return lut
}

// The 8 × 8 tiles are consecutive blue slices. Bilinear filtering within a
// tile and one blend between adjacent slices give trilinear interpolation.
export const filmGLSL = `
uniform sampler2D filmLut;

vec3 filmSlice(vec2 rg, float b) {
  vec2 tile = vec2(mod(b, 8.0), floor(b / 8.0));
  return texture2D(filmLut, (tile * 64.0 + rg + 0.5) / 512.0).rgb;
}

// Returns display sRGB. Do not apply an additional transfer function.
vec3 filmColor(vec3 linear) {
  vec3 p = min(5.0 * log2(1.0 + 127.0 * max(linear, 0.0)), 63.0);
  float lo = min(floor(p.b), 62.0);
  return mix(filmSlice(p.rg, lo), filmSlice(p.rg, lo + 1.0), p.b - lo);
}
`

// Use Three's edge filter at 1:1 when hardware multisampling would
// exceed the memory budget, or the current HDR format cannot use MSAA.
// Its lookup must stay inside the active part of the framebuffer.
const fxaa=FXAAShader.fragmentShader
const edgeFilter=fxaa.slice(fxaa.indexOf('#define EDGE_STEP_COUNT'),fxaa.lastIndexOf('void main'))
 .replace('return texture( tex2D, uv );',`
    vec2 border=.5/vec2(textureSize(tex2D,0));
    return texture(tex2D,clamp(uv,border,region-border));`)

// Scene-linear compositing. The two sides of a comparison share an output
// transform, but only the finished side receives the creative grading.
export const compositeGLSL=filmGLSL+`
varying vec2 v;
uniform sampler2D t,first;
uniform float hasBefore,ratio,grade,exposure,contrast,sat,glow,vig;
uniform vec2 sz,region;
uniform bool edgeAA;
${edgeFilter}
float high(vec3 c){return max(c.r,max(c.g,c.b));}
vec3 highlights(vec3 c){
 if(any(isnan(c))||any(isinf(c)))return vec3(0.);
 return c*max(0.,1.-1.26/max(1e-6,high(c)));
}
vec3 encodeRGB(vec3 x){
 return mix(12.92*x,1.055*pow(max(vec3(0.),x),vec3(1./2.4))-.055,step(vec3(.0031308),x));
}
vec3 decodeRGB(vec3 x){
 return mix(x/12.92,pow((x+.055)/1.055,vec3(2.4)),step(vec3(.04045),x));
}
// Resolve only the pixels covered by the current viewport. At 1:1
// sample exact pixel centres, at 2:1 average a footprint of four texels.
vec4 resolveFilm(sampler2D source,vec2 uv,bool filterEdges){
 vec2 texel=1./vec2(textureSize(source,0));
 vec2 halfTexel=texel*.5;
 vec2 o=max(vec2(0.),.5*(region/sz-texel));
 uv=clamp(uv*region,halfTexel+o,region-halfTexel-o);
 if(max(o.x,o.y)<1.e-7){
   if(filterEdges)return ApplyFXAA(source,texel,uv);
   return texture2D(source,uv);
 }
 return .25*(texture2D(source,uv-o)+texture2D(source,uv+o)
       +texture2D(source,uv+vec2(o.x,-o.y))+texture2D(source,uv+vec2(-o.x,o.y)));
}
// A degenerate triangle can produce a non-finite fragment at the
// viewport boundary on software WebGL. Do not spread it across the LUT.
vec4 finitePixel(sampler2D source,vec2 uv,vec4 color){
 if(!any(isnan(color))&&!any(isinf(color)))return color;
 vec2 stepUV=1./vec2(textureSize(source,0));
 vec4 nearby=texture2D(source,clamp(uv*region,stepUV*2.5,region-stepUV*2.5));
 if(!any(isnan(nearby))&&!any(isinf(nearby)))return nearby;
 return texture2D(source,clamp(uv*region+(vec2(.5)-uv)*stepUV*6.,stepUV,region-stepUV));
}
void main(){
 bool left=hasBefore>.5 && v.x<ratio;
 vec4 sampleColor=left?resolveFilm(first,v,true):resolveFilm(t,v,edgeAA);
 sampleColor=left?finitePixel(first,v,sampleColor):finitePixel(t,v,sampleColor);
 vec3 c=sampleColor.rgb;
 vec2 q=v*2.-1.;
 vec3 bg=mix(vec3(.976,.974,.956),vec3(.89,.902,.895),min(1.,dot(q,q)*.41));
 if(sampleColor.a==0.){
   gl_FragColor=vec4(bg,1.);
   return;
 }
 float x=q.x*q.x, y=q.y*q.y;
 if(!left && grade>.5){
   vec3 halo=vec3(0.);
   vec2 margin=.5/vec2(textureSize(t,0));
   if(glow>0.){
     // Three expands all twelve taps so the driver can fold sin and cos.
     #pragma unroll_loop_start
     for ( int i = 0; i < 12; i ++ ) {
       {
         float f=float(UNROLLED_LOOP_INDEX)+.5;
         vec2 off=vec2(cos(f*2.4),sin(f*2.4))*(1.+f*f*.16)/sz;
         halo+=highlights(texture2D(t,clamp((v+off)*region,margin,region-margin)).rgb);
       }
     }
     #pragma unroll_loop_end
   }
   c+=glow*(.774*highlights(c)+(.226/12.)*halo);
   c=max(vec3(0.),mix(vec3(high(c)),c,1.002));
   vec3 lift=vec3(1.004,1.,.997);
   vec3 balance=max(vec3(0.),((encodeRGB(c)-1.)*lift+1.)*vec3(1.03,1.014,.99));
   c=pow(decodeRGB(balance),1./vec3(1.003,1.,1.002));
   float mask=.957+y*(-.253+.080*y)+x*(-.886-.500*y+x*(.168+.565*y));
   c*=1.+vig*(mask-.619048);
   c=mix(vec3(dot(c,vec3(.2126,.7152,.0722))),c,sat);
   c=(c*exposure-.18)*contrast+.18;
 }
 gl_FragColor=vec4(mix(bg,filmColor(c/max(.001,sampleColor.a)),sampleColor.a),1.);
}
`
