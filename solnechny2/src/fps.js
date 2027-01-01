// Time completed scene frames, not RAF callbacks, shadow passes or UI draws.
// Use the existing WebGL fences. No extra synchronization or readback.
export function createMeter(node) {
  let epoch=1, pending=0, count=0, start=null, last=null, clearAt=0
  const label=node.querySelector('b')
  function draw(value,active) {
    if(label.textContent!==value)label.textContent=value
    node.classList.toggle('live',active)
  }
  function show(rate,active) {
    const digits=rate<1?2:rate<10?1:0
    draw(rate<.01?'<0,01':rate.toFixed(digits).replace('.',','),active)
  }
  function reset() {
    epoch++
    pending=count=clearAt=0
    start=last=null
    draw('—',false)
  }
  return {
    reset,
    begin(now) {
      if(start===null){
        start=now
        clearAt=0
        draw('…',true)
      }
      pending++
      return epoch
    },
    complete(tag,now) {
      if(tag!==epoch)return
      pending--
      count++
      last=now
    },
    tick(now) {
      if(start===null){
        if(clearAt&&now>=clearAt)reset()
        return
      }
      if(last===null)return
      const elapsed=last-start
      const idle=!pending&&now-last>=180
      if(elapsed>=500||(idle&&count>=2&&elapsed>0&&label.textContent==='…')){
        show(1000*count/elapsed,!idle)
        count=0
        start=last
      }
      if(idle){
        if(label.textContent==='…')draw('—',false)
        node.classList.remove('live')
        start=last=null
        count=0
        clearAt=now+3000
      }
    }
  }
}
