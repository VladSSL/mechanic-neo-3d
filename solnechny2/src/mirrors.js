import { BufferAttribute, IntType, SRGBColorSpace, TextureLoader } from 'three'

// Each row is one exposed edge of a Blender roof footprint, counterclockwise.
// Origin xy, edge xy, lower & upper elevation in metres, then the atlas rect in pixels.
// Shared edges include only the wall above the roof of the adjacent section.
const faces = [
  [28.37246,-49.965,-28.3747,18.86271,0.0,50.63,12,12,818,1215],
  [-66.67285,-2.3602,27.39871,-18.99649,0.0,50.63,854,12,800,1215],
  [-5.33396,40.96766,-25.89572,-18.29193,0.0,50.63,1678,12,761,1215],
  [-23.63817,11.52935,26.20047,17.84447,0.0,50.63,2463,12,761,1215],
  [-7.9577,-43.06948,22.92265,-15.89309,0.0,50.63,3248,12,669,1215],
  [-50.99866,8.71155,-15.67419,-11.07175,0.0,50.63,12,1251,461,1215],
  [14.96495,-58.96257,13.40751,8.99757,0.0,50.63,497,1251,388,1215],
  [-31.73107,-10.00984,-11.90872,7.91659,0.0,50.63,909,1251,343,1215],
  [20.14139,58.96265,-25.47535,-17.99499,0.0,44.57,1276,1251,749,1070],
  [2.5623,29.37382,25.05072,17.06141,0.0,44.57,2049,1251,727,1070],
  [27.61303,46.43523,-7.47164,12.52742,0.0,44.57,2800,1251,350,1070],
  [-39.27414,-21.35669,31.31644,-21.71279,0.0,41.54,1276,2345,915,997],
  [-0.00224,-31.10229,-31.72883,21.09245,0.0,41.54,2215,2345,914,997],
  [-31.22969,22.67573,-19.76898,-13.96418,0.0,41.54,3174,1251,581,997],
  [-43.63979,-2.09325,20.00162,13.6226,0.0,41.54,3174,2272,581,997],
  [17.24101,26.65848,13.37528,-19.44381,0.0,29.42,12,2490,566,706],
  [42.30253,15.25356,-13.35543,19.42256,0.0,29.42,602,2490,566,706],
  [28.9471,34.67612,-11.70609,-8.01764,0.0,29.42,12,3220,341,706],
  [58.17762,-7.8333,-15.87509,23.08686,0.0,26.39,377,3220,672,633],
  [30.61629,7.21467,15.86301,-23.06026,0.0,26.39,3153,3293,672,633],
  [46.4793,-15.84559,11.69831,8.01229,5.18,26.39,1073,3366,340,509],
  [-0.00224,-31.10229,-7.95546,-11.9672,41.54,50.63,1437,3366,345,218],
  [-39.27414,-21.35669,7.54307,11.34685,41.54,50.63,1806,3366,327,218],
  [-31.22969,22.67573,7.59152,-11.14639,41.54,50.63,2157,3366,324,218],
  [-43.63979,-2.09325,-7.35888,10.8048,41.54,50.63,2505,3366,314,218],
  [2.5623,29.37382,-7.89627,11.59384,44.57,50.63,1437,3608,337,145],
  [45.97772,-34.36397,20.69541,14.1758,0.0,5.18,1798,3608,602,124],
  [37.48396,-22.00363,8.49376,-12.36034,0.0,5.18,2424,3608,360,124],
  [66.67313,-20.18817,-8.49551,12.35487,0.0,5.18,1798,3756,360,124],
  [46.4793,-15.84559,-8.99534,-6.15804,0.0,5.18,2843,3366,262,124],
  [30.61629,7.21467,11.68624,8.03889,26.39,29.42,2182,3756,340,73]
]

export async function loadWalls() {
  const texture = await new TextureLoader().loadAsync('./assets/walls.webp')
  texture.colorSpace = SRGBColorSpace
  texture.flipY = false
  return texture
}

// A reflected ray may originate anywhere on either side of a pane. Only
// remove wall segments that the entire triangle is behind, or that no ray
// in an XY quadrant can reach. Keep one 31-bit set per quadrant. A 1 cm
// margin exceeds both the shader's endpoint tolerance and position rounding.
const count = faces.length
export function prepareMirrors(geo, draws) {
  if (!draws.some(([, , kind]) => kind === 8)) return
  const position = geo.getAttribute('position')
  const xy = position.array
  const indices = geo.index.array
  const mask = new Uint32Array(position.count * 4)
  for (const [start, length, kind] of draws) {
    if (kind !== 8) continue
    for (let j = start; j < start + length; j += 3) {
      const a = indices[j] * 3, b = indices[j+1] * 3, c = indices[j+2] * 3
      const minX = Math.min(xy[a], xy[b], xy[c]) - .01
      const maxX = Math.max(xy[a], xy[b], xy[c]) + .01
      const minY = Math.min(xy[a+1], xy[b+1], xy[c+1]) - .01
      const maxY = Math.max(xy[a+1], xy[b+1], xy[c+1]) + .01
      let ne = 0, nw = 0, se = 0, sw = 0
      for (let i = 0; i < count; i++) {
        const edge = faces[i]
        const x = edge[0], y = edge[1], ex = edge[2], ey = edge[3]
        // Maximise the intersection numerator over the pane's bounding box.
        const farX = ey > 0 ? maxX : minX, farY = ex > 0 ? minY : maxY
        if ((farX - x) * ey + (y - farY) * ex <= 0) continue
        const east = Math.max(x, x+ex) >= minX, west = Math.min(x, x+ex) <= maxX
        const north = Math.max(y, y+ey) >= minY, south = Math.min(y, y+ey) <= maxY
        const bit = 1 << i
        // The crossing determinant is positive only on front-facing walls.
        if (east && north && (ey < 0 || ex > 0)) ne |= bit
        if (west && north && (ey > 0 || ex > 0)) nw |= bit
        if (east && south && (ey < 0 || ex < 0)) se |= bit
        if (west && south && (ey > 0 || ex < 0)) sw |= bit
      }
      // Union at shared vertices, independent of the provoking vertex.
      for (let k = j; k < j+3; k++) {
        const base = 4 * indices[k]
        mask[base] |= ne
        mask[base+1] |= nw
        mask[base+2] |= se
        mask[base+3] |= sw
      }
    }
  }
  const attr = new BufferAttribute(mask, 4)
  attr.gpuType = IntType
  geo.setAttribute('wallMask', attr)
}

function vectors(start, size) {
  const type = 'vec' + size
  return type + '[' + count + '](' + faces.map(face =>
    type + '(' + face.slice(start, start + size).map(x => x.toFixed(5)).join(',') + ')'
  ).join(',\n') + ')'
}

// Trace the reflected direction against real finite wall planes. The projected color
// comes from the Blender facades, with a 12-texel gutter for filtering between tiles.
export const mirrorGLSL = `
uniform sampler2D walls;
flat in highp uvec4 candidateWalls;
const vec4 wallEdges[${count}] = ${vectors(0, 4)};
const vec2 wallHeights[${count}] = ${vectors(4, 2)};
const vec4 wallRects[${count}] = ${vectors(6, 4)};

vec4 reflectWalls(vec3 p, vec3 d) {
  float nearest = 320.0;
  int panel = 0;
  vec2 local = vec2(0.0);
  int quadrant = (d.x < 0.0 ? 1 : 0) + (d.y < 0.0 ? 2 : 0);
  highp uint remaining = candidateWalls[quadrant];
  while (remaining != 0u) {
    // Extract the lowest set bit in original wall order. Powers of two are
    // exact in float32. The IEEE exponent gives the index in GLSL ES 3.00.
    highp uint bit = remaining & (0u - remaining);
    remaining ^= bit;
    int i = int(floatBitsToUint(float(bit)) >> 23u) - 127;
    vec4 edge = wallEdges[i];
    vec2 q = edge.xy - p.xy;
    vec2 inward = vec2(-edge.w, edge.z);
    float det = dot(d.xy, inward);
    // Reject a parallel ray or the far side of a building before dividing.
    if (det <= 0.00001) continue;
    float t = dot(q, inward) / det;
    if (t <= 0.25 || t >= nearest) continue;
    float u = dot(q, vec2(-d.y, d.x)) / det;
    if (u < -0.00001 || u > 1.00001) continue;
    vec2 height = wallHeights[i];
    float z = p.z + t * d.z;
    if (z < height.x || z > height.y) continue;
    nearest = t;
    panel = i;
    local = vec2(u, (height.y - z) / (height.y - height.x));
  }
  vec4 rect = wallRects[panel];
  vec2 uv = (rect.xy + local * rect.zw) / 4096.0;
  // Bound gradients at silhouettes so a mip footprint cannot sample unrelated walls.
  vec2 dx = clamp(dFdx(uv), vec2(-4.0/4096.0), vec2(4.0/4096.0));
  vec2 dy = clamp(dFdy(uv), vec2(-4.0/4096.0), vec2(4.0/4096.0));
  if (nearest >= 320.0) return vec4(0.0);
  // The sRGB atlas stores radiance divided by 1.4 to retain sunlit highlights.
  return vec4(1.4 * textureGrad(walls, uv, dx, dy).rgb, 1.0);
}
`
