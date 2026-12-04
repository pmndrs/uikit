import { Box3, InstancedBufferAttribute, InstancedBufferGeometry, Material, Mesh, PlaneGeometry, Sphere } from 'three'
import { RootContext } from '../../context.js'
import { createInstancedGeometry, disposeInstancedMesh, InstanceAttributeView } from '../../instance-attributes.js'
import { computeWorldToGlobalMatrix } from '../../utils.js'

/**
 * The glyph material reads the per-instance data through instance attribute views over the group's buffers
 * (`uikitMatrix0-3`, `uikitClipping0-3`, `instanceUVOffset`, `instanceRGBA`, `instanceRenderSolid`). Like
 * InstancedPanelMesh it sets neither `isInstancedMesh` nor `count`; `instanceCount` drives the instanced draw.
 */
export class InstancedGlyphMesh extends Mesh<InstancedBufferGeometry> {
  public readonly instanceColor = null
  public readonly morphTexture = null
  public readonly boundingBox = new Box3()
  public readonly boundingSphere = new Sphere()

  public readonly instanceAttributeViews: Array<InstanceAttributeView>

  private readonly customUpdateMatrixWorld = () => {
    computeWorldToGlobalMatrix(this.root, this.matrixWorld)
    // the mesh is created by uikit (and replaced when its buffers grow), so it follows the root's layers: a uikit
    // root restricted to some layers (e.g. a camera that only renders those) renders all of its parts there
    this.layers.mask = this.root.component.layers.mask
  }

  constructor(
    protected readonly root: Omit<RootContext, 'glyphGroupManager' | 'panelGroupManager'>,
    public readonly instanceMatrix: InstancedBufferAttribute,
    public readonly instanceRGBA: InstancedBufferAttribute,
    public readonly instanceUV: InstancedBufferAttribute,
    public readonly instanceClipping: InstancedBufferAttribute,
    public readonly instanceRenderSolid: InstancedBufferAttribute,
    material: Material,
  ) {
    const plane = new PlaneGeometry()
    plane.translate(0.5, -0.5, 0)
    const planeGeometry = createInstancedGeometry(plane)
    super(planeGeometry, material)
    this.pointerEvents = 'none'
    this.instanceAttributeViews = [
      new InstanceAttributeView(planeGeometry, 'uikitMatrix', instanceMatrix),
      new InstanceAttributeView(planeGeometry, 'instanceUVOffset', instanceUV),
      new InstanceAttributeView(planeGeometry, 'instanceRGBA', instanceRGBA),
      new InstanceAttributeView(planeGeometry, 'uikitClipping', instanceClipping),
      new InstanceAttributeView(planeGeometry, 'instanceRenderSolid', instanceRenderSolid),
    ]
    this.frustumCulled = false
    root.onUpdateMatrixWorldSet.add(this.customUpdateMatrixWorld)
  }

  /**
   * number of rendered instances
   */
  get instanceCount(): number {
    return this.geometry.instanceCount
  }

  set instanceCount(value: number) {
    this.geometry.instanceCount = value
  }

  onBeforeRender(): void {
    const views = this.instanceAttributeViews
    for (let i = 0; i < views.length; i++) {
      views[i]!.sync()
    }
  }

  clone(): this {
    const cloned = new InstancedGlyphMesh(
      this.root,
      this.instanceMatrix,
      this.instanceRGBA,
      this.instanceUV,
      this.instanceClipping,
      this.instanceRenderSolid,
      this.material as Material,
    ) as this
    cloned.instanceCount = this.instanceCount
    return cloned
  }

  copy(): this {
    throw new Error('InstancedGlyphMesh.copy() is not supported. Use clone() instead.')
  }

  dispose() {
    this.root.onUpdateMatrixWorldSet.delete(this.customUpdateMatrixWorld)
    disposeInstancedMesh(this, this.root)
  }

  //functions not needed because intersection (and morphing) is intenionally disabled
  computeBoundingBox(): void {}
  computeBoundingSphere(): void {}
  updateMorphTargets(): void {}
  raycast(): void {}
  spherecast(): void {}
}
