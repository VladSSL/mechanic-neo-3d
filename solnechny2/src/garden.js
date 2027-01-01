import * as T from 'three'

// Poly Haven (CC0), from the planted courtyard in the Blender scene.
// Each entry keeps the original diffuse multiplier in linear RGB.
const colors = {
  tree_small_02: [.70, .73, .79],
  tree_small_02_branch: [.70, .73, .79],
  tree_small_02_leaves: [.96, 1.21, 1.11],
  shrub_02: [.61, .85, .69],
  shrub_04: [.96, 1.21, 1.11],
  grass_medium_02: [.83, .975, .73],
  dandelion_01: [.96, 1.21, 1.11]
}
const path = './assets/garden/'
const gardenState = new WeakMap()

async function geometryData() {
  const res = await fetch(path + 'plants.bin')
  if (!res.ok) throw new Error('Garden geometry: HTTP ' + res.status)
  const buf = await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
  const size = new DataView(buf).getUint32(0, true)
  const models = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, size)))
  const start = 4 + size
  function geometry(b) {
    const g = new T.BufferGeometry()
    const coords = new Uint16Array(buf, start + b.p, b.v * 3)
    const p = new Float32Array(coords.length)
    for (let i = 0; i < coords.length; i++) p[i] = b.a[i % 3] + coords[i] * b.s[i % 3]
    g.setAttribute('position', new T.BufferAttribute(p, 3))
    g.setAttribute('normal', new T.BufferAttribute(new Int8Array(buf, start + b.n, b.v * 3), 3, true))
    g.setAttribute('color', new T.BufferAttribute(new Uint8Array(buf, start + b.c, b.v * 3), 3, true))
    g.setAttribute('uv', new T.BufferAttribute(new Uint16Array(buf, start + b.uv, b.v * 2), 2, true))
    const Index = b.v < 65536 ? Uint16Array : Uint32Array
    g.setIndex(new T.BufferAttribute(new Index(buf, start + b.i, b.f), 1))
    g.computeBoundingSphere()
    return g
  }
  return models.map(model => ({
    name: model.name,
    matrices: new Float32Array(buf, start + model.tx, 16 * model.count),
    parts: model.b.map(b => ({ material: b.m, range: b.d || Infinity, geometry: geometry(b) }))
  }))
}

async function gardenMaterials(paint) {
  const loader = new T.TextureLoader()
  const result = {}
  await Promise.all([...Object.keys(colors), 'tufts', 'stakes', 'metal'].map(async name => {
    const map = colors[name] ? await loader.loadAsync(path + name + '.webp') : null
    const leaf = !!map && !['tree_small_02', 'tree_small_02_branch'].includes(name)
    if (map) {
      map.colorSpace = T.SRGBColorSpace
      map.anisotropy = 2
    }
    const mat = new T.MeshLambertMaterial({
      map, color: new T.Color(...(colors[name] || [1, 1, 1])), side: T.DoubleSide,
      vertexColors: true, alphaTest: leaf ? .39 : 0
    })
    if (leaf) mat.color.multiply(new T.Color(.35, .415, .22))
    else mat.color.multiplyScalar(.69)
    mat.shadowSide = T.DoubleSide
    // Match the Blender leaf mix of diffuse and transmitted light. Apply the
    // same sun shadow to both terms to retain fine cutouts in the canopy.
    mat.customProgramCacheKey = () => leaf ? 'garden-foliage' : 'garden-solid'
    mat.onBeforeCompile = shader => {
      shader.uniforms.gardenPaint = paint
      shader.fragmentShader = 'uniform float gardenPaint;\n' + shader.fragmentShader.replace(
        '#include <color_fragment>',
        '#include <color_fragment>\ndiffuseColor.rgb = mix(vec3(.674,.664,.63), diffuseColor.rgb, gardenPaint);'
      )
      if (leaf) {
        const lighting = T.ShaderChunk.lights_lambert_pars_fragment.replace(
          'float dotNL = saturate( dot( geometryNormal, directLight.direction ) );',
          'float incidence = dot(geometryNormal, directLight.direction);\nfloat dotNL = .68 * max(incidence, 0.) + .32 * max(-incidence, 0.);'
        )
        shader.fragmentShader = shader.fragmentShader.replace('#include <lights_lambert_pars_fragment>', lighting)
      }
    }
    result[name] = mat
  }))
  return result
}

export async function loadGarden() {
  const paint = { value: 1 }
  const [models, materials] = await Promise.all([geometryData(), gardenMaterials(paint)])
  const group = new T.Group()
  group.name = 'Сад'
  group.userData.shadowVersion = 0
  for (const model of models) {
    const count = model.matrices.length / 16
    // Bounding radius for the complete plant, including its transformed crown.
    // Retain the simplified shadow caster when a tree is outside the view.
    const first = model.parts[0].material
    model.radius = first === 'tree_small_02' ? 9 :
      first.startsWith('shrub') ? 2.5 : first === 'stakes' ? Infinity : .85
    model.levels = []
    model.lod = new Int8Array(count).fill(-128)
    model.brightness = new Float32Array(count)
    for (let i = 0; i < count; i++) {
      model.brightness[i] = .71 + .58 * ((i * .61803398875 + .5) % 1)
    }
    for (const part of model.parts) {
      const mesh = new T.InstancedMesh(part.geometry, materials[part.material], count)
      mesh.name = model.name + ' / ' + part.material
      mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
      mesh.count = 0
      mesh.frustumCulled = false // the active subset changes as the camera moves
      mesh.receiveShadow = true
      mesh.castShadow = !['tufts','dandelion_01','grass_medium_02'].includes(part.material)
      if (mesh.castShadow) {
        mesh.onBeforeShadow = showCasters
        mesh.onAfterShadow = restoreView
      }
      mesh.visible = false
      group.add(mesh)
      let level = model.levels.find(l => l.range === part.range)
      if (!level) model.levels.push(level = {range: part.range, meshes: []})
      level.meshes.push(mesh)
    }
    // Conservative world-space boxes for each instance and detail level.
    // Include every part (trunk, branches and leaves) under the same transform.
    const toWorld = new T.Matrix4().makeRotationX(-Math.PI / 2)
    const matrix = new T.Matrix4()
    for (const level of model.levels) {
      // Parts of a plant share one transform and tint at each LOD.
      level.ids = new Int32Array(count).fill(-1)
      level.transform = level.meshes[0].instanceMatrix
      level.tint = new T.InstancedBufferAttribute(new Float32Array(3*count), 3).setUsage(T.DynamicDrawUsage)
      const local = new T.Box3()
      for (const mesh of level.meshes) {
        mesh.instanceMatrix = level.transform
        mesh.instanceColor = level.tint
        mesh.geometry.computeBoundingBox()
        local.union(mesh.geometry.boundingBox)
      }
      level.boxes = []
      for (let i = 0; i < count; i++) {
        matrix.fromArray(model.matrices, 16*i).premultiply(toWorld)
        level.boxes.push(local.clone().applyMatrix4(matrix).expandByScalar(.002))
      }
      level.range2 = level.range * level.range
    }
  }
  gardenState.set(group, {models, paint, last: new T.Matrix4()})
  return group
}

// Each draw buffer begins with the visible instances. The remaining ones
// cast shadows outside the camera frustum, including into the visible area.
// Keep the entire sun map valid when the renderer reuses it during an orbit.
function showCasters() { this.count = this.userData.shadowCount }
function restoreView() { this.count = this.userData.viewCount }

// The original object-to-world transforms are stored once in Blender Z-up
// coordinates. Only the membership of each instance buffer varies with range.
const eye = new T.Vector3(), view = new T.Matrix4(), bounds = new T.Sphere()
const frustum = new T.Frustum()
export function setGarden(group, {colored, camera}) {
  const state = gardenState.get(group)
  if (!state) return
  state.paint.value = colored ? 1 : 0
  eye.set(camera.position.x, -camera.position.z, camera.position.y)
  camera.updateMatrixWorld()
  view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
  if (view.equals(state.last)) return
  state.last.copy(view)
  frustum.setFromProjectionMatrix(view)
  for (const {matrices, lod, levels, radius, brightness} of state.models) {
    bounds.radius = radius
    let changed = false
    for (let i = 0; i < lod.length; i++) {
      const k = 16 * i
      const x = matrices[k+12] - eye.x, y = matrices[k+13] - eye.y, z = matrices[k+14] - eye.z
      const distance2 = x*x + y*y + z*z
      let j = 0
      while (j < levels.length && distance2 > levels[j].range2) j++
      if (j < levels.length) {
        const caster = levels[j].meshes[0].castShadow
        if (caster) {
          // Preserve the previous distance and frustum rules for shadows.
          bounds.center.set(matrices[k+12], matrices[k+14], -matrices[k+13])
          if (!frustum.intersectsSphere(bounds)) j = levels.length - 1
        }
        if (!frustum.intersectsBox(levels[j].boxes[i])) {
          // A negative index denotes a shadow-only draw.
          j = caster ? ~j : levels.length
        }
      }
      if (lod[i] !== j) {
        // Moving an existing caster to the shadow-only suffix keeps its depth.
        if (levels[0].meshes[0].castShadow && lod[i] !== ~j) group.userData.shadowVersion++
        lod[i] = j
        changed = true
      }
    }
    if (!changed) continue
    for (const level of levels) {
      level.count = level.end = 0
      level.start = Infinity
    }
    // Pack only when membership changes. Reuse the matrix and color storage.
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < lod.length; i++) {
        const index = pass === 0 ? lod[i] : ~lod[i]
        if (index < 0 || index >= levels.length) continue
        const level = levels[index], slot = level.count++
        if (level.ids[slot] === i) continue
        level.ids[slot] = i
        level.start = Math.min(level.start,slot)
        level.end = slot + 1
        const dst = level.transform.array
        for (let j = 0; j < 16; j++) dst[16*slot + j] = matrices[16*i + j]
        level.tint.array.fill(brightness[i], 3*slot, 3*slot+3)
      }
      if (pass === 0) for (const level of levels) level.viewCount = level.count
    }
    for (const level of levels) {
      const {start,end,transform,tint} = level
      if (end > start) {
        transform.addUpdateRange(start*16,(end-start)*16)
        tint.addUpdateRange(start*3,(end-start)*3)
        transform.needsUpdate = tint.needsUpdate = true
      }
      for (const mesh of level.meshes) {
        mesh.visible = level.count > 0
        const changed = mesh.count !== level.viewCount || start < level.viewCount
        mesh.count = mesh.userData.viewCount = level.viewCount
        mesh.userData.shadowCount = level.count
        if (changed && mesh.visible) mesh.computeBoundingSphere()
      }
    }
  }
}
