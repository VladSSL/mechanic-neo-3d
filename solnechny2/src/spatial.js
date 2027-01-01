// Interleave ten bits per coordinate. Nearby triangles then form small
// spatial clusters even when the source is ordered by type of object.
function spread(n){
 n=(n|(n<<16))&0x030000ff
 n=(n|(n<<8))&0x0300f00f
 n=(n|(n<<4))&0x030c30c3
 return (n|(n<<2))&0x09249249
}
const coordinate=x=>spread(Math.max(0,Math.min(1023,Math.floor(x*2+512))))

// Stable three-pass radix sort within one opaque material. Keep the original
// winding, attributes, submesh boundaries and the order of coplanar twins.
export function cluster(p,t,start,count){
 const n=count/3
 if(n<128)return
 const codes=new Uint32Array(n),source=t.slice(start,start+count)
 let order=new Uint32Array(n),next=new Uint32Array(n)
 for(let i=0;i<n;i++){
   const a=3*source[3*i],b=3*source[3*i+1],c=3*source[3*i+2]
   const x=coordinate(p[a]+p[b]+p[c])
   const y=coordinate(p[a+1]+p[b+1]+p[c+1])
   const z=coordinate(p[a+2]+p[b+2]+p[c+2])
   codes[i]=x|(y<<1)|(z<<2)
   order[i]=i
 }
 const offsets=new Uint32Array(1024)
 for(let shift=0;shift<30;shift+=10){
   offsets.fill(0)
   for(let i=0;i<n;i++)offsets[(codes[i]>>>shift)&1023]++
   let sum=0
   for(let i=0;i<1024;i++){
     const size=offsets[i]
     offsets[i]=sum
     sum+=size
   }
   for(let i=0;i<n;i++){
     const j=order[i]
     next[offsets[(codes[j]>>>shift)&1023]++]=j
   }
   const swap=next;next=order;order=swap
 }
 for(let i=0;i<n;i++){
   const j=3*order[i],k=start+3*i
   t[k]=source[j];t[k+1]=source[j+1];t[k+2]=source[j+2]
 }
}
