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
  // Exact critically damped response to each new target. Retain angular
  // velocity between input samples, even when touch events arrive at
  // half the refresh rate. Clamp on reversals to avoid overshoot.
  speed={theta:0,phi:0}
  remaining(axis,dt,decay){
    const delta=this._sphericalDelta[axis]
    const v=this.speed[axis]
    const speed=delta*v>0?v:0
    const change=(delta*54-speed)*dt
    const rest=(delta+change)*decay
    if(rest*delta<=0||Math.abs(rest)<1e-6){
      this.speed[axis]=0
      return 0
    }
    this.speed[axis]=(speed+54*change)*decay
    return rest
  }
  step(seconds) {
    this.pending=false
    const dt=Math.max(seconds,.001),decay=dt>.18?0:Math.exp(-54*dt)
    const angles=this._sphericalDelta
    const theta=this.remaining('theta',dt,decay),phi=this.remaining('phi',dt,decay)
    // OrbitControls applies a common factor to orbit and pan. Keep the
    // original pan inertia and integrate the two angles separately.
    this.rotated=Math.abs(angles.theta-theta)+Math.abs(angles.phi-phi)>1e-6
    const alpha=this.dampingFactor=decay?-Math.expm1(-dt/.032):1
    angles.theta=(angles.theta-theta)/alpha
    angles.phi=(angles.phi-phi)/alpha
    const changed=super.update()
    angles.theta=theta
    angles.phi=phi
    return changed
  }
  cancelMomentum() {
    this.rotated=false
    this.speed.theta=this.speed.phi=0
    this._sphericalDelta.set(0,0,0)
    this._panOffset.set(0,0,0)
    this._scale=1
    this.pending=false
  }
}

// Limit queued work to two frames. Poll with a zero timeout, never block
// the main thread on a GPU readback or discard unconsumed input events.
export function frameQueue(ctx,meter) {
  const queue=[]
  return {
    available(now){
      while(queue.length) {
        const {fence,tag}=queue[0]
        const status=ctx.clientWaitSync(fence,0,0)
        if(status===ctx.TIMEOUT_EXPIRED)break
        queue.shift()
        ctx.deleteSync(fence)
        if(tag&&status!==ctx.WAIT_FAILED)meter.complete(tag,now)
        if(status===ctx.WAIT_FAILED)meter.reset()
      }
      meter.tick(now)
      return queue.length<2
    },
    submitted(tag=0){
      const fence=ctx.fenceSync(ctx.SYNC_GPU_COMMANDS_COMPLETE,0)
      if(fence)queue.push({fence,tag})
      else if(tag)meter.reset()
    }
  }
}
