import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js'

// OrbitControls accumulates the angle, pan and scale of each pointer/touch
// event before it calls update(). Integrate those deltas once per presented
// frame, including input that arrived while a previous frame was rendering.
export class FrameControls extends OrbitControls {
  update(...args) {
    if(!this.collecting)return super.update(...args)
    this.pending=true
    return false
  }
  step(seconds) {
    this.pending=false
    // Keep inertia constant in real time across 30, 60 and 120 Hz displays.
    this.dampingFactor=seconds>.18?1:-Math.expm1(-Math.max(seconds,.001)/.032)
    return super.update()
  }
  cancelMomentum() {
    this._sphericalDelta.set(0,0,0)
    this._panOffset.set(0,0,0)
    this._scale=1
    this.pending=false
  }
}

// Limit queued work to two frames. Poll with a zero timeout, never block
// the main thread on a GPU readback or discard unconsumed input events.
export function frameQueue(ctx) {
  const queue=[]
  return {
    available(){
      while(queue.length) {
        const status=ctx.clientWaitSync(queue[0],0,0)
        if(status===ctx.TIMEOUT_EXPIRED)break
        ctx.deleteSync(queue.shift())
      }
      return queue.length<2
    },
    submitted(){
      const fence=ctx.fenceSync(ctx.SYNC_GPU_COMMANDS_COMPLETE,0)
      if(fence)queue.push(fence)
    }
  }
}
