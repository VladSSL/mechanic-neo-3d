import * as T from 'three'

// Small sections of the same layer share transforms, shadow flags and
// materials. Keep the original vertex attributes, index only opaque faces.
// One material draw now covers a whole layer of disconnected small parts.
export function batchLayer(group,limit=9000){
 const parts=group.children.filter(m=>Array.isArray(m.material)&&m.geometry.index.count<limit)
 if(parts.length<2)return
 const vertices=parts.reduce((n,m)=>n+m.geometry.attributes.position.count,0)
 const geo=new T.BufferGeometry(),byMaterial=new Map()
 for(const [name,attr] of Object.entries(parts[0].geometry.attributes)){
   const data=new attr.array.constructor(vertices*attr.itemSize)
   let offset=0
   for(const m of parts){
     const a=m.geometry.attributes[name].array
     data.set(a,offset);offset+=a.length
   }
   geo.setAttribute(name,new T.BufferAttribute(data,attr.itemSize,attr.normalized))
 }
 let base=0
 for(const mesh of parts){
   const g=mesh.geometry
   for(const {materialIndex,start,count} of g.groups){
     const material=mesh.material[materialIndex]
     if(!byMaterial.has(material))byMaterial.set(material,[])
     const list=byMaterial.get(material)
     for(let i=start;i<start+count;i++)list.push(base+g.index.array[i])
   }
   base+=g.attributes.position.count
   group.remove(mesh)
 }
 const indices=[],materials=[]
 for(const [mat,list] of byMaterial){
   geo.addGroup(indices.length,list.length,materials.length)
   materials.push(mat)
   for(const i of list)indices.push(i)
 }
 geo.setIndex(indices)
 geo.computeBoundingSphere()
 const mesh=new T.Mesh(geo,materials)
 mesh.castShadow=mesh.receiveShadow=true
 group.add(mesh)
 return mesh
}
