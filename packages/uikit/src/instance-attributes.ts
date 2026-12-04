import {
  Box3,
  BufferGeometry,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  Mesh,
  Sphere,
  StaticDrawUsage,
} from 'three'
import type { Node } from 'three/webgpu'
import { attribute, mat4 } from 'three/tsl'
import type { RootContext } from './context.js'

/**
 * Instanced geometry sharing the attributes and index of `source`; the instance count lives on the geometry
 * (`instanceCount`, starts at 0).
 *
 * The uikit instanced meshes expose it as `mesh.instanceCount` instead of `mesh.count`: WebGPURenderer adds the object
 * uuid to the render object cache key of every object with `count > 1` (or `isInstancedMesh`), which would make each
 * new group mesh (created whenever a group buffer grows or shrinks) run its own NodeBuilder build. Without it all
 * meshes of a material share one node builder state and the shader is built once.
 */
export function createInstancedGeometry(source: BufferGeometry): InstancedBufferGeometry {
  const geometry = new InstancedBufferGeometry()
  geometry.setIndex(source.index)
  for (const name in source.attributes) {
    geometry.setAttribute(name, source.attributes[name]!)
  }
  geometry.instanceCount = 0
  // WebGPURenderer takes the transparent sort depth from geometry.boundingSphere (WebGLRenderer used the mesh's own
  // empty boundingSphere): keep it at the mesh origin like before
  geometry.boundingSphere = new Sphere()
  // the source geometry's bounds do not cover the instances, so the geometry reports empty bounds like the meshes'
  // own boundingBox (and the no-op computeBoundingBox of an InstancedMesh): scene bounds walkers that fall back to
  // geometry bounds for plain meshes skip these meshes
  geometry.boundingBox = new Box3()
  geometry.computeBoundingBox = noop
  geometry.computeBoundingSphere = noop
  return geometry
}

function noop() {}

/**
 * GPU view of a CPU-side `InstancedBufferAttribute` (the panel and glyph groups keep writing into those, unchanged).
 *
 * WebGPU vertex inputs are at most 4 components wide, so 16-float (mat4) attributes are exposed as 4 interleaved vec4
 * attributes named `${name}0` .. `${name}3` over the same array. The view's buffer always uses `StaticDrawUsage`:
 * WebGPURenderer re-uploads `DynamicDrawUsage` buffers completely on every draw, while the static path uploads only
 * on version changes (using the update ranges), which matches what `WebGLRenderer` did with these attributes.
 */
export class InstanceAttributeView {
  readonly buffer: InstancedInterleavedBuffer

  constructor(
    geometry: BufferGeometry,
    name: string,
    readonly source: InstancedBufferAttribute,
  ) {
    const itemSize = source.itemSize
    this.buffer = new InstancedInterleavedBuffer(source.array, itemSize, 1)
    this.buffer.setUsage(StaticDrawUsage)
    this.buffer.version = source.version
    if (itemSize === 16) {
      for (let i = 0; i < 4; i++) {
        geometry.setAttribute(`${name}${i}`, new InterleavedBufferAttribute(this.buffer, 4, i * 4))
      }
    } else {
      geometry.setAttribute(name, new InterleavedBufferAttribute(this.buffer, itemSize, 0))
    }
  }

  /**
   * forwards `needsUpdate`/`addUpdateRange` calls made on the source attribute to the GPU buffer
   * (must run before the renderer checks the geometry, e.g. from `Object3D.onBeforeRender`)
   */
  sync(): void {
    const { source, buffer } = this
    if (buffer.version === source.version) {
      return
    }
    const ranges = source.updateRanges
    if (ranges.length === 0) {
      // full update requested
      buffer.clearUpdateRanges()
    } else {
      for (let i = 0; i < ranges.length; i++) {
        const range = ranges[i]!
        buffer.addUpdateRange(range.start, range.count)
      }
      source.clearUpdateRanges()
    }
    buffer.version = source.version
  }
}

/**
 * Disposes a uikit instanced mesh. Its geometry (GPU buffers) is released right away; releasing its render objects
 * (the 'dispose' event) is deferred to the second next uikit frame: groups replace their mesh whenever their buffers
 * grow or shrink, and the replacement (created in the same uikit update) can then pick up the node builder state this
 * mesh still holds instead of rebuilding the shader once the last user released it. Disposing the material (when a
 * group is destroyed) releases the render objects immediately anyway.
 */
export function disposeInstancedMesh(mesh: Mesh, root: Pick<RootContext, 'onFrameSet'>): void {
  mesh.geometry.dispose()
  let frames = 2
  const onFrame = () => {
    if (--frames > 0) {
      return
    }
    root.onFrameSet.delete(onFrame)
    mesh.dispatchEvent({ type: 'dispose' })
  }
  root.onFrameSet.add(onFrame)
}

/**
 * TSL node reading a 16-float instance attribute exposed by `InstanceAttributeView` as a mat4 (column-major, like
 * the GLSL `attribute mat4`)
 */
export function instanceMat4(name: string): Node<'mat4'> {
  return mat4(
    attribute(`${name}0`, 'vec4'),
    attribute(`${name}1`, 'vec4'),
    attribute(`${name}2`, 'vec4'),
    attribute(`${name}3`, 'vec4'),
  )
}
