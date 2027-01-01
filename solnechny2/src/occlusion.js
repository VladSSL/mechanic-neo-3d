import {Plane,Vector3} from 'three'

// Only the closed interior prism is opaque from every direction. The floor
// slab and parapet extend farther and must not be used as its footprint.
const cores=[],active=[],candidates=[],eye=new Vector3()
export function addCore(layer,geo){
 const pos=geo.attributes.position,t=geo.index.array
 const vertices=Array.from({length:pos.count},(_,i)=>new Vector3().fromBufferAttribute(pos,i))
 const floor=Math.min(...vertices.map(v=>v.z))
 if(Math.abs(floor-.02)>.001)return
 const points=[]
 for(let i=0;i<t.length;i+=3){
   const tri=[vertices[t[i]],vertices[t[i+1]],vertices[t[i+2]]]
   if(!tri.some(v=>v.z===floor))continue
   for(const p of tri)if(!points.some(v=>v.equals(p)))points.push(p)
 }
 // Reject an open shell. Orient every supporting plane toward the interior
 // and inset it to keep both the silhouettes and depth comparisons conservative.
 const center=points.reduce((s,p)=>s.add(p),new Vector3()).divideScalar(points.length)
 const ids=vertices.map(v=>points.findIndex(p=>p.equals(v))),edges=new Map(),faces=[]
 for(let i=0;i<t.length;i+=3){
   const a=ids[t[i]],b=ids[t[i+1]],c=ids[t[i+2]]
   if(Math.min(a,b,c)<0)continue
   for(const [u,v] of [[a,b],[b,c],[c,a]]){
     const key=Math.min(u,v)*points.length+Math.max(u,v)
     edges.set(key,1+(edges.get(key)||0))
   }
   const f=new Plane().setFromCoplanarPoints(points[a],points[b],points[c])
   if(f.distanceToPoint(center)<0)f.negate()
   if(points.some(v=>f.distanceToPoint(v)<-.01))return
   if(!faces.some(p=>p.normal.distanceToSquared(f.normal)<1e-12&&Math.abs(p.constant-f.constant)<1e-6))faces.push(f)
 }
 if(faces.length<5||[...edges.values()].some(n=>n!==2))return
 for(const f of faces)f.constant-=.05
 cores.push({layer,points,faces,planes:[],n:0})
}

// Form the convex volume behind each prism. A point lies in it if the
// segment from the eye enters every front plane before leaving any back
// plane. The pairwise inequalities are linear in the endpoint.
export function prepareCores(camera,root,frustum){
 active.length=0
 root.worldToLocal(eye.setFromMatrixPosition(camera.matrixWorld))
 for(const core of cores){
   const {points,faces,planes}=core
   if(!core.layer.visible)continue
   if(points.some(p=>frustum.planes[5].distanceToPoint(p)<.05))continue
   if(frustum.planes.some(f=>points.every(p=>f.distanceToPoint(p)<0)))continue
   for(const f of faces)f.eyeDistance=f.distanceToPoint(eye)
   let n=0
   for(const f of faces)if(f.eyeDistance<0){
     const entry=planes[n++]??=new Plane()
     entry.copy(f)
     for(const b of faces)if(b.eyeDistance>=0){
       const edge=planes[n++]??=new Plane()
       edge.normal.copy(f.normal).multiplyScalar(b.eyeDistance).addScaledVector(b.normal,-f.eyeDistance)
       edge.constant=f.constant*b.eyeDistance-b.constant*f.eyeDistance
       edge.normalize()
     }
   }
   core.n=n
   if(n)active.push(core)
 }
}

// Reject cores that cannot cover any point of the current mesh.
export function selectCores(sphere){
 candidates.length=0
 outer:for(let i=0;i<active.length;i++){
   const core=active[i]
   for(let j=0;j<core.n;j++)if(core.planes[j].distanceToPoint(sphere.center)<-sphere.radius)continue outer
   candidates.push(core)
 }
 return candidates.length>0
}

export function hidden(box,oriented){
 const lo=box.min,hi=box.max
 outer:for(let i=0;i<candidates.length;i++){
   const {n,planes}=candidates[i]
   for(let j=0;j<n;j++){
     const p=planes[j],a=p.normal
     const z=a.z*(a.z<0?hi.z:lo.z)+p.constant
     if(a.x*(a.x<0?hi.x:lo.x)+a.y*(a.y<0?hi.y:lo.y)+z>.0001)continue
     if(!oriented)continue outer
     const {dx,dy,u,v,U,V}=oriented
     const x=a.x*dx+a.y*dy,y=a.y*dx-a.x*dy
     if(x*(x<0?U:u)+y*(y<0?V:v)+z<=.0001)continue outer
   }
   return true
 }
 return false
}

// Long, diagonal facade strips can span both sides of a wall in a world-
// aligned box. Also bound each strip along its longest horizontal edge.
export function facadeBounds(p,t,start,end){
 let dx=0,dy=0,longest=0
 for(let i=start;i<end;i++){
   const a=3*t[i],b=3*t[(i-start)%3===2?i-2:i+1]
   const x=p[b]-p[a],y=p[b+1]-p[a+1],d=x*x+y*y
   if(d>longest){longest=d;dx=x;dy=y}
 }
 if(longest<.01)return null
 const length=Math.sqrt(longest)
 dx/=length;dy/=length
 let u=Infinity,v=Infinity,U=-Infinity,V=-Infinity
 for(let i=start;i<end;i++){
   const j=3*t[i],x=p[j],y=p[j+1],a=x*dx+y*dy,b=y*dx-x*dy
   u=Math.min(u,a);U=Math.max(U,a)
   v=Math.min(v,b);V=Math.max(V,b)
 }
 return {dx,dy,u:u-.003,v:v-.003,U:U+.003,V:V+.003}
}
