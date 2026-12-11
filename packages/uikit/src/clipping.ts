import { Signal, computed } from '@preact/signals-core'
import { Matrix4, Plane, Vector3 } from 'three'
import type { Box3, Line3, Material, Matrix3, Sphere, Vector2Tuple } from 'three'
import type { Node, NodeMaterial } from 'three/webgpu'
import { Fn, bool, dot, mat4, positionWorld, reference, uniform } from 'three/tsl'
import { Overflow } from 'yoga-layout/load'
import { Container } from './components/container.js'
import { Component } from './components/component.js'
import { Fix_TS_56_Float32Array } from './utils.js'

const dotLt45deg = Math.cos((45 / 180) * Math.PI)

const helperPlanes = [new Plane(), new Plane(), new Plane(), new Plane()]
const positionHelper = new Vector3()

export class ClippingRect {
  public readonly planes: Array<Plane>

  private readonly facePlane: Plane
  private readonly originalCenter: Vector3

  constructor(globalMatrix: Matrix4, centerX: number, centerY: number, width: number, height: number) {
    this.originalCenter = new Vector3(centerX, centerY, 0).applyMatrix4(globalMatrix)
    this.facePlane = new Plane(new Vector3(0, 0, 1), 0).applyMatrix4(globalMatrix)
    const halfWidth = width / 2
    const halfHeight = height / 2
    const top = centerY + halfHeight
    const right = centerX + halfWidth
    const bottom = -centerY + halfHeight
    const left = -centerX + halfWidth

    this.planes = [
      new Plane(new Vector3(0, -1, 0), bottom).applyMatrix4(globalMatrix),
      new Plane(new Vector3(-1, 0, 0), left).applyMatrix4(globalMatrix),
      new Plane(new Vector3(0, 1, 0), top).applyMatrix4(globalMatrix),
      new Plane(new Vector3(1, 0, 0), right).applyMatrix4(globalMatrix),
    ]
  }

  min({ planes }: ClippingRect): this {
    for (let i = 0; i < 4; i++) {
      const p1 = this.facePlane
      const p2 = planes[i]!
      const n1n2DotProduct = p1.normal.dot(p2.normal)
      if (Math.abs(n1n2DotProduct) > 0.99) {
        return this //projection unsuccessfull => clipping rect is 90 deg rotated
      }
      const helperPlane = helperPlanes[i]!
      if (Math.abs(n1n2DotProduct) < 0.01) {
        //projection unnecassary => already correctly projected
        helperPlane.copy(p2)
        continue
      }
      helperPlane.normal.crossVectors(p1.normal, p2.normal).normalize().cross(p1.normal).negate()
      //from: https://en.wikipedia.org/wiki/Plane%E2%80%93plane_intersection
      const divisor = 1 - n1n2DotProduct * n1n2DotProduct
      const c1 = (p1.constant - p2.constant * n1n2DotProduct) / divisor
      const c2 = (p2.constant - p1.constant * n1n2DotProduct) / divisor
      positionHelper.copy(p1.normal).multiplyScalar(c1).addScaledVector(p2.normal, c2)
      helperPlane.constant = -positionHelper.dot(helperPlane.normal)
    }

    //2. step: find index offset (e.g. if the child was rotate by 90deg in z-axis)
    let indexOffset = 0
    const firstPlaneNormal = this.planes[0]!.normal
    while (helperPlanes[indexOffset]!.normal.dot(firstPlaneNormal) > dotLt45deg) {
      break
    }
    //3. step: minimize (if the helper plane is smaller => copy from the planes because they have the original orientation)
    for (let i = 0; i < 4; i++) {
      const plane = this.planes[i]!
      const otherPlaneIndex = (i + indexOffset) % 4
      if (
        helperPlanes[otherPlaneIndex]!.distanceToPoint(this.originalCenter) < plane.distanceToPoint(this.originalCenter)
      ) {
        plane.copy(planes[otherPlaneIndex]!)
      }
    }
    return this
  }

  toArray(array: ArrayLike<number>, offset: number) {
    for (let i = 0; i < 4; i++) {
      const { normal, constant } = this.planes[i]!
      normal.toArray(array, offset)
      ;(array as Array<number>)[offset + 3] = constant
      offset += 4
    }
  }
}

const helperPoints = [new Vector3(), new Vector3(), new Vector3(), new Vector3()]
const multiplier = [
  [-0.5, -0.5],
  [0.5, -0.5],
  [0.5, 0.5],
  [-0.5, 0.5],
] as const

export function computedIsClipped(
  parent: Signal<Container | undefined>,
  globalMatrix: Signal<Matrix4 | undefined>,
  size: Signal<Vector2Tuple | undefined>,
  pixelSizeSignal: Signal<number>,
): Signal<boolean> {
  return computed(() => {
    const parentValue = parent.value
    if (parentValue == null) {
      return false
    }
    const sizeValue = size.value
    if (sizeValue == null) {
      return true
    }
    const global = globalMatrix.value
    const rect = parentValue.clippingRect.value
    if (rect == null || global == null) {
      return false
    }
    const [width, height] = sizeValue
    const pixelSize = pixelSizeSignal.value
    for (let i = 0; i < 4; i++) {
      const [mx, my] = multiplier[i]!
      helperPoints[i]!.set(mx * pixelSize * width, my * pixelSize * height, 0).applyMatrix4(global)
    }

    const { planes } = rect
    let allOutside: boolean
    for (let planeIndex = 0; planeIndex < 4; planeIndex++) {
      const clippingPlane = planes[planeIndex]!
      allOutside = true
      for (let pointIndex = 0; pointIndex < 4; pointIndex++) {
        const point = helperPoints[pointIndex]!
        if (clippingPlane.distanceToPoint(point) >= 0) {
          //inside
          allOutside = false
        }
      }
      if (allOutside) {
        return true
      }
    }
    return false
  })
}

export function computedClippingRect(
  globalMatrix: Signal<Matrix4 | undefined>,
  { overflow, borderInset, size }: Component,
  pixelSizeSignal: Signal<number>,
  parentClippingRect: Signal<ClippingRect | undefined> | undefined,
): Signal<ClippingRect | undefined> {
  return computed(() => {
    const global = globalMatrix.value
    const parentClippingRectValue = parentClippingRect?.value
    if (global == null || overflow.value === Overflow.Visible) {
      return parentClippingRectValue
    }
    const sizeValue = size.value
    const borderInsetValue = borderInset.value
    if (sizeValue == null || borderInsetValue == null) {
      return undefined
    }
    const [width, height] = sizeValue
    const [top, right, bottom, left] = borderInsetValue
    const pixelSize = pixelSizeSignal.value
    const rect = new ClippingRect(
      global,
      ((right - left) * pixelSize) / 2,
      ((top - bottom) * pixelSize) / 2,
      (width - left - right) * pixelSize,
      (height - top - bottom) * pixelSize,
    )
    if (parentClippingRectValue != null) {
      rect.min(parentClippingRectValue)
    }
    return rect
  })
}

export const NoClippingPlane = new Plane(new Vector3(-1, 0, 0), Number.MAX_SAFE_INTEGER)
export const defaultClippingData: Fix_TS_56_Float32Array = new Float32Array(16)
for (let i = 0; i < 4; i++) {
  NoClippingPlane.normal.toArray(defaultClippingData, i * 4)
  defaultClippingData[i * 4 + 3] = NoClippingPlane.constant
}

export function createGlobalClippingPlanes(component: Component) {
  const getGlobalMatrix = () => component.root.peek().component.parent?.matrixWorld
  const getLocalPlanes = () => component.parentContainer.peek()?.clippingRect.value?.planes
  const planes = new Array(4)
    .fill(undefined)
    .map<Plane>((_, i) => new RelativePlane(() => getLocalPlanes()?.[i], getGlobalMatrix, getLocalPlanes))
  return planes
}

const maskPlaneHelper = new Plane()

function writePlanes(planes: Array<Plane>, elements: ArrayLike<number> & { [index: number]: number }): void {
  for (let i = 0; i < 4; i++) {
    const plane = planes[i]!
    if (plane instanceof RelativePlane) {
      plane.computeInto(maskPlaneHelper)
    } else {
      maskPlaneHelper.copy(plane)
    }
    maskPlaneHelper.normal.toArray(elements as Array<number>, i * 4)
    elements[i * 4 + 3] = maskPlaneHelper.constant
  }
}

/**
 * Remembers the inputs the 4 planes were last computed from, so the planes (each a plane copy plus a matrix
 * transformation with a normal matrix inversion) are only recomputed when the clipping rect (layout, scroll) or the
 * global matrix of the root changed, instead of on every frame for every clipped element.
 */
class PlanesInputCache {
  private valid = false
  private readonly sources: Array<unknown> = [undefined, undefined, undefined, undefined]
  private readonly matrixElements = new Float64Array(16)
  private hasMatrix = false
  private readonly planeValues = new Float64Array(16)

  /**
   * @returns true if the planes need to be recomputed
   */
  update(planes: Array<Plane>): boolean {
    let changed = !this.valid
    this.valid = true
    let checkedMatrix: Matrix4 | undefined
    let checkedLocalPlanes: (() => ReadonlyArray<Plane> | undefined) | undefined
    for (let i = 0; i < 4; i++) {
      const plane = planes[i]!
      if (!(plane instanceof RelativePlane)) {
        changed = this.updatePlaneValues(i, plane) || changed
        continue
      }
      if (plane.getLocalPlanes == null || plane.getLocalPlanes !== checkedLocalPlanes) {
        // planes of the same clipping rect share getLocalPlanes: one read checks all of them
        checkedLocalPlanes = plane.getLocalPlanes
        const source = plane.getLocalPlanes != null ? plane.getLocalPlanes() : plane.getLocalPlane()
        if (source !== this.sources[i]) {
          this.sources[i] = source
          changed = true
        }
      }
      const matrix = plane.getGlobalMatrix()
      if (matrix === checkedMatrix) {
        continue
      }
      checkedMatrix = matrix
      if (matrix == null) {
        changed ||= this.hasMatrix
        this.hasMatrix = false
      } else if (!this.hasMatrix || !elementsEqual(this.matrixElements, matrix.elements)) {
        this.matrixElements.set(matrix.elements)
        this.hasMatrix = true
        changed = true
      }
    }
    return changed
  }

  private updatePlaneValues(index: number, { normal, constant }: Plane): boolean {
    const values = this.planeValues
    const offset = index * 4
    if (
      values[offset] === normal.x &&
      values[offset + 1] === normal.y &&
      values[offset + 2] === normal.z &&
      values[offset + 3] === constant
    ) {
      return false
    }
    values[offset] = normal.x
    values[offset + 1] = normal.y
    values[offset + 2] = normal.z
    values[offset + 3] = constant
    return true
  }
}

function elementsEqual(cached: Float64Array, elements: ArrayLike<number>): boolean {
  for (let i = 0; i < 16; i++) {
    if (cached[i] !== elements[i]) {
      return false
    }
  }
  return true
}

/**
 * Value of the per-object clipping uniform (see `getObjectClippingMaskNode`): reads like a Matrix4 whose columns are
 * the 4 planes (normal, constant), recomputed from `planes` (e.g. `createGlobalClippingPlanes`) when read after their
 * inputs changed (the renderer reads it when it updates the uniform before drawing).
 */
export class ClippingPlanesValue {
  readonly data: Fix_TS_56_Float32Array = new Float32Array(16)
  private readonly inputCache = new PlanesInputCache()

  constructor(readonly planes: Array<Plane>) {}

  get elements(): Fix_TS_56_Float32Array {
    if (this.inputCache.update(this.planes)) {
      writePlanes(this.planes, this.data)
    }
    return this.data
  }

  toJSON(): undefined {
    return undefined
  }
}

function createPlanesMask(planesNode: Node<'mat4'>): Node<'bool'> {
  return Fn(() => {
    const outside = (i: number) => {
      const plane = (planesNode as unknown as { element(index: number): Node<'vec4'> }).element(i)
      return dot(positionWorld, plane.xyz).add(plane.w).lessThan(0)
    }
    return outside(0).or(outside(1)).or(outside(2)).or(outside(3)).not()
  })() as Node<'bool'>
}

/**
 * Clipping of the non-instanced uikit meshes (images, custom components, the children of content components).
 * WebGPURenderer ignores `material.clippingPlanes` (and has no `localClippingEnabled`), so the 4 planes (world space)
 * are tested in the shader. These mask nodes are meant for `material.maskNode` (see `applyClippingMask`): false
 * outside of the planes, i.e. the same hard per-fragment clipping as before.
 *
 * `createClippingMaskNode` creates a mask with its own uniform for one owner (used for application materials, which
 * may also be rendered outside of uikit). Its planes are re-read once per render.
 */
export function createClippingMaskNode(planes: Array<Plane>): Node<'bool'> {
  const matrix = new Matrix4()
  const inputCache = new PlanesInputCache()
  const planesNode = uniform(matrix).onRenderUpdate(() => {
    if (inputCache.update(planes)) {
      writePlanes(planes, matrix.elements)
    }
  })
  return createPlanesMask(planesNode as unknown as Node<'mat4'>)
}

let objectClippingMaskNode: Node<'bool'> | undefined

/**
 * Shared mask reading the planes from the rendered object (`object.uikitClippingPlanes`, a `ClippingPlanesValue`), so
 * all materials using it share one shader build. Only for materials that are exclusively rendered by objects providing
 * `uikitClippingPlanes` (uikit's own image and svg materials).
 */
export function getObjectClippingMaskNode(): Node<'bool'> {
  // mat4(): column access on the value (ReferenceNode.element() would index the reference like an array);
  // object null: the reference reads from the rendered object
  objectClippingMaskNode ??= createPlanesMask(
    mat4(reference('uikitClippingPlanes', 'mat4', null)) as unknown as Node<'mat4'>,
  )
  return objectClippingMaskNode
}

const objectClippingKey = Symbol('uikit-object-clipping')

/**
 * marks a material that is only rendered by objects providing `uikitClippingPlanes` (see getObjectClippingMaskNode)
 */
export function setObjectClippingMaterial(material: Material): void {
  ;(material as Material & { [objectClippingKey]?: boolean })[objectClippingKey] = true
}

export function isObjectClippingMaterial(material: Material): boolean {
  return (material as Material & { [objectClippingKey]?: boolean })[objectClippingKey] === true
}

const clippingStateKey = Symbol('uikit-clipping')

type ClippingState = {
  maskNode: Node | null
  maskShadowNode: Node | null
  applied: Node | undefined
}

type ClippableMaterial = Material &
  Partial<Pick<NodeMaterial, 'maskNode' | 'maskShadowNode'>> & {
    [clippingStateKey]?: ClippingState
    uikitClippingKey?: string
  }

let unclippedShadowMask: Node<'bool'> | undefined
const combinedMasks = new WeakMap<Node, WeakMap<Node, Node<'bool'>>>()

/**
 * cached `a && b`, so materials combining the same masks keep sharing their shader build
 */
function combineMasks(a: Node, b: Node): Node<'bool'> {
  let byB = combinedMasks.get(a)
  if (byB == null) {
    combinedMasks.set(a, (byB = new WeakMap()))
  }
  let combined = byB.get(b)
  if (combined == null) {
    byB.set(b, (combined = bool(a as never).and(b as Node<'bool'>)))
  }
  return combined
}

/**
 * Applies a clipping mask node (see `createClippingMaskNode`) to a material (or an array of materials), composing it
 * with masks the material already has. Shadows are clipped only if `material.clipShadows` is true, like with
 * WebGLRenderer's clipping planes. Idempotent for the same mask node.
 */
export function applyClippingMask(material: Material | Array<Material>, maskNode: Node<'bool'>): void {
  if (Array.isArray(material)) {
    for (const entry of material) {
      applyClippingMask(entry, maskNode)
    }
    return
  }
  const target = material as ClippableMaterial
  let state = target[clippingStateKey]
  if (state == null) {
    state = {
      maskNode: target.maskNode ?? null,
      maskShadowNode: target.maskShadowNode ?? null,
      applied: undefined,
    }
    target[clippingStateKey] = state
  }
  if (state.applied === maskNode) {
    return
  }
  state.applied = maskNode
  target.maskNode = state.maskNode == null ? maskNode : combineMasks(state.maskNode, maskNode)
  if (target.clipShadows === true) {
    const shadowMask = state.maskShadowNode ?? state.maskNode
    target.maskShadowNode = shadowMask == null ? maskNode : combineMasks(shadowMask, maskNode)
  } else {
    // three falls back to maskNode in the shadow pass when there is no maskShadowNode
    target.maskShadowNode = state.maskShadowNode ?? state.maskNode ?? (unclippedShadowMask ??= bool(true))
  }
  // a string is part of the render object cache key, also for classic materials whose cache key ignores nodes
  target.uikitClippingKey = `uikit-clipping-${maskNode.id}`
  target.needsUpdate = true
}

const helperPlane = new Plane()

class RelativePlane implements Plane {
  get normal(): Vector3 {
    this.computeInto(helperPlane)
    return helperPlane.normal
  }
  get constant(): number {
    this.computeInto(helperPlane)
    return helperPlane.constant
  }
  isPlane = true as const

  constructor(
    readonly getLocalPlane: () => Plane | undefined,
    readonly getGlobalMatrix: () => Matrix4 | undefined,
    /**
     * optional getter of the array the local plane is taken from (shared by the 4 planes of a clipping rect), lets
     * PlanesInputCache check the 4 planes with one read
     */
    readonly getLocalPlanes?: () => ReadonlyArray<Plane> | undefined,
  ) {}

  computeInto(target: Plane): Plane {
    const localPlane = this.getLocalPlane()
    const globalMatrix = this.getGlobalMatrix()
    if (localPlane == null || globalMatrix == null) {
      return target.copy(NoClippingPlane)
    }
    return target.copy(localPlane).applyMatrix4(globalMatrix)
  }

  set(normal: Vector3, constant: number): this {
    return this
  }
  setComponents(x: number, y: number, z: number, w: number): this {
    return this
  }
  setFromNormalAndCoplanarPoint(normal: Vector3, point: Vector3): this {
    return this
  }
  setFromCoplanarPoints(a: Vector3, b: Vector3, c: Vector3): this {
    return this
  }
  clone(): this {
    return this.computeInto(new Plane()) as unknown as this
  }
  copy(plane: Plane): this {
    this.computeInto(plane)
    return this
  }
  normalize(): this {
    return this
  }
  negate(): this {
    return this
  }
  distanceToPoint(point: Vector3): number {
    return this.computeInto(helperPlane).distanceToPoint(point)
  }
  distanceToSphere(sphere: Sphere): number {
    return this.computeInto(helperPlane).distanceToSphere(sphere)
  }
  projectPoint(point: Vector3, target: Vector3): Vector3 {
    return this.computeInto(helperPlane).projectPoint(point, target)
  }
  intersectLine(line: Line3, target: Vector3): Vector3 | null {
    return this.computeInto(helperPlane).intersectLine(line, target)
  }
  intersectsLine(line: Line3): boolean {
    return this.computeInto(helperPlane).intersectsLine(line)
  }
  intersectsBox(box: Box3): boolean {
    return this.computeInto(helperPlane).intersectsBox(box)
  }
  intersectsSphere(sphere: Sphere): boolean {
    return this.computeInto(helperPlane).intersectsSphere(sphere)
  }
  coplanarPoint(target: Vector3): Vector3 {
    return this.computeInto(helperPlane).coplanarPoint(target)
  }
  applyMatrix4(matrix: Matrix4, optionalNormalMatrix?: Matrix3): this {
    return this
  }
  translate(offset: Vector3): this {
    return this
  }
  equals(plane: Plane): boolean {
    return this.computeInto(helperPlane).equals(plane)
  }
  isIntersectionLine(l: any) {
    return this.computeInto(helperPlane).isIntersectionLine(l)
  }
  toJSON(): ReturnType<Plane['toJSON']> {
    return this.computeInto(helperPlane).toJSON()
  }
  fromJSON(): this {
    return this
  }
}
