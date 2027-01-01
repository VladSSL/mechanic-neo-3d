import {cluster} from './spatial.js'
import * as T from 'three'
import {addCore,prepareCores,selectCores,hidden,facadeBounds} from './occlusion.js'

// The opaque surfaces that cover large areas seed the *same* depth buffer
// before the physical shaders. They never affect glass, shadows or picking.
const zOnly=new T.MeshBasicMaterial({side:T.DoubleSide,colorWrite:false})
const depthData=new Map()
export function collectSurface(layer,geo,id) {
 if(id===1)addCore(layer,geo)
 if(id!==1&&id!==2&&id!==11&&id!==4)return
 const p=geo.attributes.position.array,t=geo.index.array
 let data=depthData.get(layer)
 if(!data)depthData.set(layer,data={positions:[],indices:[],id})
 const remap=new Uint32Array(p.length/3)
 const add=k=>{
   const i=k/3
   if(!remap[i]){
     data.positions.push(p[k],p[k+1],p[k+2])
     remap[i]=data.positions.length/3
   }
   data.indices.push(remap[i]-1)
 }
 for(const {start,count} of geo.groups){
   for(let i=start;i<start+count;i+=3){
     const a=t[i]*3,b=t[i+1]*3,c=t[i+2]*3
     const x=p[b]-p[a],y=p[b+1]-p[a+1],z=p[b+2]-p[a+2]
     const u=p[c]-p[a],v=p[c+1]-p[a+1],w=p[c+2]-p[a+2]
     const nx=y*w-z*v, ny=z*u-x*w,nz=x*v-y*u
     if(nx*nx+ny*ny+nz*nz<.16)continue
     add(a);add(b);add(c)
   }
 }
}
export function finishSurfaces(){
 for(const [group,data] of depthData){
   if(!data.indices.length)continue
   const geom=new T.BufferGeometry()
   geom.setAttribute('position',new T.Float32BufferAttribute(data.positions,3))
   geom.setIndex(data.indices)
   geom.computeBoundingSphere()
   geom.addGroup(0,data.indices.length,0)
   const mesh=new T.Mesh(geom,[zOnly])
   indexRanges(mesh,data.id)
   mesh.name='Opaque surface depth'
   mesh.renderOrder=-5
   mesh.raycast=()=>{}
   group.add(mesh)
 }
 depthData.clear()
}

// Retain the original draw order on the facades. Repack only materials
// whose visibility changed, preserving a single draw per visible material.
const groups=[]
export function indexRanges(mesh,id){
 const geo=mesh.geometry
 const p=geo.attributes.position.array,t=geo.index.array
 if(t.length<9000)return
 const runs=[]
 for(const g of geo.groups){
   const end=g.start+g.count, chunks=[]
   if(id!==11||!mesh.castShadow)cluster(p,t,g.start,g.count)
   const step=3*(id===11?64:48)
   for(let i=g.start;i<end;i+=step){
     const stop=Math.min(end,i+step)
     let x=Infinity,y=Infinity,z=Infinity,X=-Infinity,Y=-Infinity,Z=-Infinity
     for(let j=i;j<stop;j++){
       const k=3*t[j],a=p[k],b=p[k+1],c=p[k+2]
       if(a<x)x=a;if(b<y)y=b;if(c<z)z=c
       if(a>X)X=a;if(b>Y)Y=b;if(c>Z)Z=c
     }
     const oriented=id===11?facadeBounds(p,t,i,stop):null
     chunks.push({oriented,indices:t.subarray(i,stop),offset:i,box:new T.Box3(
       new T.Vector3(x,y,z),new T.Vector3(X,Y,Z)).expandByScalar(.003)})
   }
   const blocks=[]
   for(let k=0;k<chunks.length;k+=16){
     const parts=chunks.slice(k,k+16),box=new T.Box3()
     let size=0
     for(const part of parts){
       box.union(part.box)
       size+=part.indices.length
     }
     const start=parts[0].offset
     blocks.push({box,parts,indices:t.subarray(start,start+size),offset:start})
   }
   runs.push({g,blocks})
 }
 geo.setIndex(new T.BufferAttribute(t.slice(),1).setUsage(T.DynamicDrawUsage))
 groups.push({mesh,runs,occlude:id===11||id===6})
}
const projection=new T.Matrix4(),frustum=new T.Frustum()
// Classify a block against the six clip planes. Only boundary blocks
// need the individual frustum tests.
function classify(box){
 const lo=box.min,hi=box.max
 let result=1
 for(const p of frustum.planes){
   const {x,y,z}=p.normal
   if(x*(x<0?lo.x:hi.x)+y*(y<0?lo.y:hi.y)+z*(z<0?lo.z:hi.z)+p.constant<0)return -1
   if(x*(x<0?hi.x:lo.x)+y*(y<0?hi.y:lo.y)+z*(z<0?hi.z:lo.z)+p.constant<0)result=0
 }
 return result
}
export function updateRanges(camera,root,cast){
 if(!cast){
   camera.updateMatrixWorld()
   root.updateMatrixWorld()
   projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).multiply(root.matrixWorld)
   frustum.setFromProjectionMatrix(projection)
   prepareCores(camera,root,frustum)
 }
 for(const {mesh,runs,occlude} of groups){
   if(!mesh.parent.visible||cast&&!mesh.castShadow)continue
   const {index,boundingSphere}=mesh.geometry
   if(!cast&&!frustum.intersectsSphere(boundingSphere))continue
   const test=!cast&&occlude&&selectCores(boundingSphere)
   for(const {g,blocks} of runs){
     // Compact in original order. A chunk at the same destination still
     // has the right indices. A hidden chunk forfeits its slot, since a
     // later one may have overwritten it before it reappears.
     let dst=g.start,first=Infinity,last=0
     for(const block of blocks){
       const side=cast?1:classify(block.box)
       if(side<0||test&&hidden(block.box)){
         block.offset=-2
         continue
       }
       if(side>0&&!test){
         if(block.offset!==dst){
           index.array.set(block.indices,dst)
           block.offset=dst
           if(dst<first)first=dst
           last=dst+block.indices.length
         }
         dst+=block.indices.length
         continue
       }
       // After a whole-block move or rejection its individual offsets
       // are stale. Re-establish them on the first partial draw.
       const refresh=block.offset!==-1
       block.offset=-1
       for(const c of block.parts){
         if((side===0&&!frustum.intersectsBox(c.box))||(test&&hidden(c.box,c.oriented))){
           c.offset=-1
           continue
         }
         if(refresh||c.offset!==dst){
           index.array.set(c.indices,dst)
           c.offset=dst
           if(dst<first)first=dst
           last=dst+c.indices.length
         }
         dst+=c.indices.length
       }
     }
     g.count=dst-g.start
     if(last>first){
       index.addUpdateRange(first,last-first)
       index.needsUpdate=true
     }
   }
 }
}
