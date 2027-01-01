import * as T from 'three'
import {addCore,prepareCores,selectCores,hidden} from './occlusion.js'

// The opaque surfaces that cover large areas seed the *same* depth buffer
// before the physical shaders. They never affect glass, shadows or picking.
const zOnly=new T.MeshBasicMaterial({side:T.DoubleSide,colorWrite:false})
const depthData=new Map()
export function collectSurface(layer,geo,id) {
 if(id===1)addCore(layer,geo)
 if(id!==1&&id!==2&&id!==11&&id!==4)return
 const p=geo.attributes.position.array,t=geo.index.array
 let data=depthData.get(layer)
 if(!data)depthData.set(layer,data=[])
 for(const {start,count} of geo.groups){
   for(let i=start;i<start+count;i+=3){
     const a=t[i]*3,b=t[i+1]*3,c=t[i+2]*3
     const x=p[b]-p[a],y=p[b+1]-p[a+1],z=p[b+2]-p[a+2]
     const u=p[c]-p[a],v=p[c+1]-p[a+1],w=p[c+2]-p[a+2]
     const nx=y*w-z*v, ny=z*u-x*w,nz=x*v-y*u
     if(nx*nx+ny*ny+nz*nz<.16)continue
     data.push(p[a],p[a+1],p[a+2],p[b],p[b+1],p[b+2],p[c],p[c+1],p[c+2])
   }
 }
}
export function finishSurfaces(){
 for(const [group,data] of depthData){
   if(!data.length)continue
   const geom=new T.BufferGeometry()
   geom.setAttribute('position',new T.Float32BufferAttribute(data,3))
   const mesh=new T.Mesh(geom,zOnly)
   mesh.name='Opaque surface depth'
   mesh.renderOrder=-5
   mesh.raycast=()=>{}
   group.add(mesh)
 }
 depthData.clear()
}

// Bound consecutive runs without reordering faces. Repack only materials
// whose visibility changed, preserving a single draw per visible material.
const groups=[]
export function indexRanges(mesh,id){
 const geo=mesh.geometry
 const p=geo.attributes.position.array,t=geo.index.array
 if(t.length<9000)return
 const runs=[]
 for(const g of geo.groups){
   const end=g.start+g.count, chunks=[]
   for(let i=g.start;i<end;i+=288){
     const stop=Math.min(end,i+288)
     let x=Infinity,y=Infinity,z=Infinity,X=-Infinity,Y=-Infinity,Z=-Infinity
     for(let j=i;j<stop;j++){
       const k=3*t[j],a=p[k],b=p[k+1],c=p[k+2]
       if(a<x)x=a;if(b<y)y=b;if(c<z)z=c
       if(a>X)X=a;if(b>Y)Y=b;if(c>Z)Z=c
     }
     chunks.push({indices:t.subarray(i,stop),offset:i,box:new T.Box3(
       new T.Vector3(x,y,z),new T.Vector3(X,Y,Z)).expandByScalar(.003)})
   }
   runs.push({g,chunks})
 }
 geo.setIndex(new T.BufferAttribute(t.slice(),1).setUsage(T.DynamicDrawUsage))
 groups.push({mesh,runs,occlude:id===11||id===6})
}
const projection=new T.Matrix4(),frustum=new T.Frustum()
export function updateRanges(camera,root,cast){
 if(!cast){
   camera.updateMatrixWorld()
   root.updateMatrixWorld()
   projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).multiply(root.matrixWorld)
   frustum.setFromProjectionMatrix(projection)
   prepareCores(camera,root,frustum)
 }
 for(const {mesh,runs,occlude} of groups){
   if(!mesh.parent.visible)continue
   const {index,boundingSphere}=mesh.geometry
   if(!cast&&!frustum.intersectsSphere(boundingSphere))continue
   const test=!cast&&occlude&&selectCores(boundingSphere)
   for(const {g,chunks} of runs){
     // Compact in original order. A chunk at the same destination still
     // has the right indices. A hidden chunk forfeits its slot, since a
     // later one may have overwritten it before it reappears.
     let dst=g.start,first=Infinity,last=0
     for(const c of chunks){
       if(!cast&&(!frustum.intersectsBox(c.box)||(test&&hidden(c.box)))){
         c.offset=-1
         continue
       }
       if(c.offset!==dst){
         index.array.set(c.indices,dst)
         c.offset=dst
         if(dst<first)first=dst
         last=dst+c.indices.length
       }
       dst+=c.indices.length
     }
     g.count=dst-g.start
     if(last>first){
       index.addUpdateRange(first,last-first)
       index.needsUpdate=true
     }
   }
 }
}
