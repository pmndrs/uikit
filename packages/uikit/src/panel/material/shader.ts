/**
 * TSL port of the uikit panel shader (rounded rect with per-corner radii, borders with color and bend, background
 * color/opacity, instanced clipping). The math mirrors the GLSL chunks uikit formerly injected via onBeforeCompile.
 */
import { Matrix4 } from 'three'
import type { Node, NodeBuilder } from 'three/webgpu'
import {
  Discard,
  Fn,
  If,
  abs,
  attribute,
  bitangentView,
  distance,
  dot,
  float,
  fwidth,
  int,
  mat3,
  mat4,
  max,
  min,
  mix,
  normalLocal,
  normalize,
  positionGeometry,
  positionLocal,
  reference,
  select,
  smoothstep,
  step,
  tangentView,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import { instanceMat4 } from '../../instance-attributes.js'
import type { PanelMaterialInfo } from './create.js'

/**
 * TSL inputs of a panel material (shared by all panel materials of a type)
 */
export type PanelInputs = {
  /**
   * the per-panel data uniform of `type: 'normal'` panels (reads `object.uikitPanelData`)
   */
  dataNode: Node<'mat4'> | undefined
  /**
   * the 4 columns of the per-panel data (border sizes, background rgba, packed radii + border rgb, border opacity +
   * bend + size)
   */
  data: [Node<'vec4'>, Node<'vec4'>, Node<'vec4'>, Node<'vec4'>]
  /**
   * corner radii relative to the panel height (x = top left, y = top right, z = bottom right, w = bottom left)
   */
  borderRadius: Node<'vec4'>
  instanceMatrix: Node<'mat4'> | undefined
  /**
   * signed distances to the 4 instanced clipping planes
   */
  clipDistances: Node<'vec4'> | undefined
}

/**
 * Values the panel nodes hand to `setupPanelColor` (all in the fragment stage).
 */
export type PanelNodes = {
  /**
   * mesh uv (0..1, origin bottom left)
   */
  uv: Node<'vec2'>
  /**
   * the material's own diffuse color before the panel is applied (color, map, colorNode, ...)
   */
  baseColor: Node<'vec4'>
  backgroundColor: Node<'vec3'>
  backgroundOpacity: Node<'float'>
  borderColor: Node<'vec3'>
  borderOpacity: Node<'float'>
  borderBend: Node<'float'>
  /**
   * panel size in px
   */
  size: Node<'vec2'>
  /**
   * distance to the outer edge (x) and to the inner border edge (y), relative to the panel height
   */
  distance: Node<'vec2'>
  borderWeight: Node<'vec4'>
  /**
   * 1 inside the background, 0 inside the border (anti-aliased)
   */
  transition: Node<'float'>
  /**
   * the default panel rgb
   */
  color: Node<'vec3'>
  /**
   * the final panel alpha (shape coverage, border, background opacity and instanced clipping)
   */
  opacity: Node<'float'>
}

export type PanelShape = {
  distance: Node<'vec2'>
  borderWeight: Node<'vec4'>
  backgroundColor: Node<'vec3'>
  backgroundOpacity: Node<'float'>
  borderColor: Node<'vec3'>
  borderOpacity: Node<'float'>
  borderBend: Node<'float'>
  size: Node<'vec2'>
}

export type PanelOpacity = {
  transition: Node<'float'>
  fullBackgroundOpacity: Node<'float'>
  fullBorderOpacity: Node<'float'>
  opacity: Node<'float'>
}

/**
 * Returns the (shared) TSL inputs of a panel material.
 * Per-panel data (16 floats, column-major like the GLSL mat4): column 0 = border sizes (top, right, bottom, left)
 * in px, column 1 = background rgb + opacity, column 2 = packed border radii + border rgb, column 3 = border
 * opacity, border bend, width, height (px). Instanced panels read it from the `uikitData0-3` instance attributes,
 * normal panels from the rendered object's `uikitPanelData` (see `createPanelDataValue`), so all panel materials of a
 * class share one shader build.
 */
export function createPanelInputs(info: PanelMaterialInfo): PanelInputs {
  return info.type === 'instanced' ? getInstancedPanelInputs() : getNormalPanelInputs()
}

/**
 * Value for `object.uikitPanelData` of an object rendered with a `type: 'normal'` panel material: a Matrix4 view of
 * `info.data`, so the uniform picks up uikit's writes into the array without extra bookkeeping.
 */
export function createPanelDataValue(data: Float32Array): Matrix4 {
  const matrix = new Matrix4()
  matrix.elements = data as unknown as Matrix4['elements']
  return matrix
}

/**
 * column `index` of a mat4 node (`element()` is missing from the mat4 node typings)
 */
function column(matrix: Node<'mat4'>, index: number): Node<'vec4'> {
  return (matrix as unknown as { element(index: number): Node<'vec4'> }).element(index)
}

let normalPanelInputs: PanelInputs | undefined

function getNormalPanelInputs(): PanelInputs {
  if (normalPanelInputs == null) {
    // mat4(): column access on the value (ReferenceNode.element() would index the reference like an array);
    // object null: the reference reads from the rendered object
    const dataNode = mat4(reference('uikitPanelData', 'mat4', null)) as unknown as Node<'mat4'>
    const data = [0, 1, 2, 3].map((i) => column(dataNode, i)) as PanelInputs['data']
    normalPanelInputs = {
      dataNode,
      data,
      borderRadius: decodeBorderRadius(data[2].x),
      instanceMatrix: undefined,
      clipDistances: undefined,
    }
  }
  return normalPanelInputs
}

let instancedPanelInputs: PanelInputs | undefined

function getInstancedPanelInputs(): PanelInputs {
  if (instancedPanelInputs == null) {
    const instanceMatrix = instanceMat4('uikitMatrix')
    const data = [0, 1, 2, 3].map((i) => attribute(`uikitData${i}`, 'vec4') as Node<'vec4'>) as PanelInputs['data']
    instancedPanelInputs = {
      dataNode: undefined,
      data,
      borderRadius: decodeBorderRadius(data[2].x),
      instanceMatrix,
      clipDistances: createClipDistances(instanceMatrix, instanceMat4('uikitClipping')),
    }
  }
  return instancedPanelInputs
}

/**
 * The 4 radii (relative to the height, 0 - 0.49) are packed into one float (base 50, see setBorderRadius in
 * data.ts) and decoded per vertex like in the GLSL: x = top left, y = top right, z = bottom right, w = bottom left.
 */
function decodeBorderRadius(packed: Node<'float'>): Node<'vec4'> {
  const packedBorderRadius = int(packed)
  const digit = (divisor: number) => float(packedBorderRadius.div(int(divisor)).mod(int(50)))
  return varying(
    vec4(digit(125000), digit(2500), digit(50), float(packedBorderRadius.mod(int(50)))).mul(0.01),
    'v_uikitBorderRadius',
  )
}

/**
 * Signed distances to the 4 clipping planes of an instance (planes in the root's global space, see ClippingRect).
 * The GLSL computed them per fragment from an interpolated local position and interpolated planes. The distances
 * are affine in the position, so interpolating per-vertex distances yields the same values with 1 varying instead
 * of 5.
 */
export function createClipDistances(instanceMatrix: Node<'mat4'>, clipping: Node<'mat4'>): Node<'vec4'> {
  const localPosition = instanceMatrix.mul(vec4(positionGeometry, 1)).xyz
  const planeDistance = (i: number) => {
    const plane = column(clipping, i)
    return dot(localPosition, plane.xyz).add(plane.w)
  }
  return varying(vec4(planeDistance(0), planeDistance(1), planeDistance(2), planeDistance(3)), 'v_uikitClipDistances')
}

/**
 * anti-aliased coverage of the instanced clipping planes (must be built inside a TSL stack)
 */
export function computeClipOpacity(clipDistances: Node<'vec4'>): Node<'float'> {
  let clipOpacity: Node<'float'> | undefined
  for (const component of ['x', 'y', 'z', 'w'] as const) {
    const distanceToPlane = clipDistances[component]
    const planeDistanceGradient = max(fwidth(distanceToPlane).mul(0.5), 0.00001)
    const factor = smoothstep(planeDistanceGradient.negate(), planeDistanceGradient, distanceToPlane)
    clipOpacity = clipOpacity == null ? factor : clipOpacity.mul(factor)
  }
  return clipOpacity!.toVar('uikitClipOpacity')
}

const min4 = (v: Node<'vec4'>) => {
  const tmp = min(v.xy, v.zw)
  return min(tmp.x, tmp.y)
}

const max4 = (v: Node<'vec4'>) => {
  const tmp = max(v.xy, v.zw)
  return max(tmp.x, tmp.y)
}

function radiusDistance(
  radius: Node<'float'>,
  outside: Node<'vec2'>,
  border: Node<'vec2'>,
  borderSize: Node<'vec2'>,
): Node<'vec2'> {
  const outerRadius = vec2(radius)
  const innerRadius = outerRadius.sub(borderSize)
  const radiusWeightUnnorm = abs(innerRadius.sub(border))
  const sum = radiusWeightUnnorm.x.add(radiusWeightUnnorm.y)
  const radiusWeight = select(sum.greaterThan(0), radiusWeightUnnorm.div(sum), vec2(0.5))
  return vec2(
    radius.sub(distance(outside, outerRadius)),
    dot(radiusWeight, innerRadius).sub(distance(border, innerRadius)),
  )
}

function calculateCornerIntersection(
  cornerRadius: Node<'float'>,
  borderSizes: Node<'vec2'>,
  aspectRatio: Node<'float'>,
): Node<'vec2'> {
  const tmp1 = cornerRadius.sub(borderSizes.y)
  const xIntersection = vec2(tmp1, tmp1.div(aspectRatio))
  const tmp2 = cornerRadius.sub(borderSizes.x)
  const yIntersection = vec2(tmp2.mul(aspectRatio), tmp2)
  return min(xIntersection, yIntersection)
}

type Component = 'x' | 'y' | 'z' | 'w'

// [first distance component, second distance component, radius component], same order as the GLSL if/else chain
const corners: Array<[Component, Component, Component]> = [
  ['w', 'x', 'x'],
  ['y', 'x', 'y'],
  ['y', 'z', 'z'],
  ['z', 'w', 'w'],
]

/**
 * Shape of the panel: distances to the outer edge and to the inner border edge plus the border weights
 * (must be built inside a TSL stack).
 */
export function computePanelShape(inputs: PanelInputs): PanelShape {
  const [data0, data1, data2, data3] = inputs.data
  const borderRadius = inputs.borderRadius
  const dimensions = data3.zw
  const aspectRatio = dimensions.x.div(dimensions.y).toVar('uikitAspectRatio')
  const borderSize = data0.div(dimensions.y).toVar('uikitBorderSize')
  const uvNode = uv()
  const uvFlipped = vec2(uvNode.x, float(1).sub(uvNode.y))
  const outsideDistance = vec4(
    uvFlipped.y,
    float(1).sub(uvFlipped.x).mul(aspectRatio),
    float(1).sub(uvFlipped.y),
    uvFlipped.x.mul(aspectRatio),
  ).toVar('uikitOutsideDistance')
  const borderDistance = outsideDistance.sub(borderSize).toVar('uikitBorderDistance')
  const panelDistance = vec2(min4(outsideDistance), min4(borderDistance)).toVar('uikitDistance')
  const negateBorderDistance = vec4(1).sub(borderDistance)
  const maxWeight = max4(negateBorderDistance)
  const borderWeight = step(maxWeight, negateBorderDistance).toVar('uikitBorderWeight')
  const insideBorder = vec4(0).toVar('uikitInsideBorder')
  let chain: ReturnType<typeof If> | undefined
  for (const [a, b, r] of corners) {
    const cornerRadius = borderRadius[r]
    const condition = outsideDistance[a].lessThan(cornerRadius).and(outsideDistance[b].lessThan(cornerRadius))
    const body = () => {
      const cornerPos = vec2(outsideDistance[a], outsideDistance[b])
      const cornerBorderSizes = vec2(borderSize[a], borderSize[b])
      const cornerBorderDistance = vec2(borderDistance[a], borderDistance[b])
      panelDistance.assign(radiusDistance(cornerRadius, cornerPos, cornerBorderDistance, cornerBorderSizes))
      const lineIntersection = calculateCornerIntersection(cornerRadius, cornerBorderSizes, aspectRatio)
      const inside = max(vec2(0), lineIntersection.sub(cornerBorderDistance)).toVar()
      insideBorder[a].assign(inside.x)
      insideBorder[b].assign(inside.y)
    }
    chain = chain == null ? If(condition, body) : chain.ElseIf(condition, body)
  }
  const insideBorderSum = dot(insideBorder, vec4(1)).toVar('uikitInsideBorderSum')
  If(insideBorderSum.greaterThan(0), () => {
    borderWeight.assign(insideBorder.div(insideBorderSum))
  })
  return {
    distance: panelDistance,
    borderWeight,
    backgroundColor: data1.xyz,
    backgroundOpacity: data1.w,
    borderColor: data2.yzw,
    borderOpacity: data3.x,
    borderBend: data3.y,
    size: dimensions,
  }
}

/**
 * Opacity terms of the panel (the former GLSL getFragmentOpacityCode). `existingOpacity` is the material's own alpha,
 * which only scales the background, like in the original.
 * One intentional deviation: the GLSL passed fwidth(distance) straight into smoothstep. Where that gradient is exactly
 * 0 (a 2x2 pixel quad straddling the vertical center line of a pixel-aligned panel, where the top and bottom distances
 * are mirrored) smoothstep(0, 0, x) is undefined in GLSL and WGSL and blanked a 2px line through some panels and images
 * (also in the original rendering). The gradient is clamped like the clipping code already does.
 */
export function computePanelOpacity(
  shape: PanelShape,
  existingOpacity: Node<'float'> | undefined,
  clipOpacity: Node<'float'> | undefined,
): PanelOpacity {
  const distanceGradient = max(fwidth(shape.distance), vec2(0.00001)).toVar('uikitDistanceGradient')
  const outer = smoothstep(distanceGradient.x.negate(), distanceGradient.x, shape.distance.x)
  const inner = smoothstep(distanceGradient.y.negate(), distanceGradient.y, shape.distance.y)
  const transition = float(1)
    .sub(step(0.1, outer.sub(inner)).mul(float(1).sub(inner)))
    .toVar('uikitTransition')
  const fullBackgroundOpacity = (
    existingOpacity == null ? shape.backgroundOpacity : existingOpacity.mul(shape.backgroundOpacity)
  ).toVar('uikitBackgroundOpacity')
  const fullBorderOpacity = min(1, shape.borderOpacity.add(fullBackgroundOpacity)).toVar('uikitBorderOpacity')
  const coverage = clipOpacity == null ? outer : clipOpacity.mul(outer)
  const opacity = coverage.mul(mix(fullBorderOpacity, fullBackgroundOpacity, transition)).toVar('uikitOpacity')
  return { transition, fullBackgroundOpacity, fullBorderOpacity, opacity }
}

/**
 * Builds the panel nodes in a material's fragment stage and discards fragments outside of the panel.
 * `baseColor` is the material's own diffuse color (vec4) before the panel is applied.
 * Returns the `PanelNodes` handed to `setupPanelColor`.
 */
export function buildPanelNodes(inputs: PanelInputs, baseColor: Node<'vec4'>): PanelNodes {
  let clipOpacity: Node<'float'> | undefined
  if (inputs.clipDistances != null) {
    clipOpacity = computeClipOpacity(inputs.clipDistances)
    If(clipOpacity.lessThan(0.01), () => {
      Discard()
    })
  }
  const shape = computePanelShape(inputs)
  const base = baseColor.toVar('uikitBaseColor')
  const { transition, fullBorderOpacity, opacity } = computePanelOpacity(shape, base.a, clipOpacity)
  If(opacity.lessThan(0.01), () => {
    Discard()
  })
  const mainColor = base.rgb.mul(shape.backgroundColor)
  const borderMix = shape.borderOpacity.div(max(fullBorderOpacity, 0.001))
  const color = mix(mix(mainColor, shape.borderColor, borderMix), mainColor, transition).toVar('uikitColor')
  return {
    uv: uv(),
    baseColor: base,
    backgroundColor: shape.backgroundColor,
    backgroundOpacity: shape.backgroundOpacity,
    borderColor: shape.borderColor,
    borderOpacity: shape.borderOpacity,
    borderBend: shape.borderBend,
    size: shape.size,
    distance: shape.distance,
    borderWeight: shape.borderWeight,
    transition,
    color,
    opacity,
  }
}

/**
 * normal tilted towards the panel edge inside the border (borderBend), the former GLSL normal_fragment_maps addition
 */
export function bendPanelNormal(normal: Node<'vec3'>, panel: PanelNodes): Node<'vec3'> {
  const w = panel.borderWeight
  const b = bitangentView as unknown as Node<'vec3'>
  const t = tangentView as unknown as Node<'vec3'>
  // (borderWeight * transpose(mat4(vec4(b, 1), vec4(t, 1), vec4(-b, 1), vec4(-t, 1)))).xyz
  const outsideNormal = vec3(
    dot(w, vec4(b.x, t.x, b.x.negate(), t.x.negate())),
    dot(w, vec4(b.y, t.y, b.y.negate(), t.y.negate())),
    dot(w, vec4(b.z, t.z, b.z.negate(), t.z.negate())),
  )
  const currentBorderSize = panel.distance.x.sub(panel.distance.y)
  const outsideNormalWeight = select(
    currentBorderSize.lessThan(1e-5),
    float(0),
    max(0, panel.distance.y.negate().div(currentBorderSize)).mul(panel.borderBend.negate()),
  )
  return normalize(mix(normal, outsideNormal, outsideNormalWeight))
}

/**
 * Applies the instance matrix in the vertex stage like three's built-in instancing (and the GLSL USE_INSTANCING
 * chunks) but from plain instance attributes.
 */
export function applyPanelInstancing(builder: NodeBuilder, instanceMatrix: Node<'mat4'>): void {
  positionLocal.assign(instanceMatrix.mul(vec4(positionLocal, 1)).xyz)
  if ((builder as NodeBuilder & { hasGeometryAttribute(name: string): boolean }).hasGeometryAttribute('normal')) {
    // GLSL defaultnormal_vertex: transformedNormal /= vec3(dot(im[0], im[0]), ...); transformedNormal = im * transformedNormal
    const c0 = column(instanceMatrix, 0).xyz
    const c1 = column(instanceMatrix, 1).xyz
    const c2 = column(instanceMatrix, 2).xyz
    normalLocal.assign(mat3(instanceMatrix).mul(normalLocal.div(vec3(dot(c0, c0), dot(c1, c1), dot(c2, c2)))))
  }
}

/**
 * instanced position for the shadow pass (three's shadow pass material reads `castShadowPositionNode`)
 */
export function createInstancedShadowPosition(instanceMatrix: Node<'mat4'>): Node<'vec3'> {
  return instanceMatrix.mul(vec4(positionLocal, 1)).xyz
}

/**
 * Shadow mask of a panel: fragments discarded by the panel shape or the instanced clipping cast no shadow (the
 * former PanelDepthMaterial / PanelDistanceMaterial). The material's own alpha is ignored, like before.
 */
export function createPanelShadowMask(inputs: PanelInputs): Node<'bool'> {
  return Fn(() => {
    let clipOpacity: Node<'float'> | undefined
    let keep: Node<'bool'> | undefined
    if (inputs.clipDistances != null) {
      clipOpacity = computeClipOpacity(inputs.clipDistances)
      keep = clipOpacity.lessThan(0.01).not()
    }
    const shape = computePanelShape(inputs)
    const { opacity } = computePanelOpacity(shape, undefined, clipOpacity)
    const opaque = opacity.lessThan(0.01).not()
    return keep == null ? opaque : keep.and(opaque)
  })() as Node<'bool'>
}
