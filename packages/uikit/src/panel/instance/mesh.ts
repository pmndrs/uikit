import { Box3, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, Sphere } from 'three'
import { createPanelGeometry } from '../geometry.js'
import { RootContext } from '../../context.js'
import { createInstancedGeometry, disposeInstancedMesh, InstanceAttributeView } from '../../instance-attributes.js'
import { computeWorldToGlobalMatrix } from '../../utils.js'

/**
 * The panel material reads the per-instance data through instance attribute views over the group's buffers
 * (`uikitMatrix0-3`, `uikitData0-3`, `uikitClipping0-3`). The mesh intentionally neither sets `isInstancedMesh` (three's
 * built-in node instancing would move the instance matrices into a uniform buffer whose length is baked into the
 * shader, i.e. a new pipeline for every buffer size) nor `count` (see createInstancedGeometry); `instanceCount` drives
 * the instanced draw.
 */
export class InstancedPanelMesh extends Mesh<InstancedBufferGeometry> {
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
    public readonly instanceData: InstancedBufferAttribute,
    public readonly instanceClipping: InstancedBufferAttribute,
  ) {
    const panelGeometry = createInstancedGeometry(createPanelGeometry())
    super(panelGeometry)
    this.pointerEvents = 'none'
    this.instanceAttributeViews = [
      new InstanceAttributeView(panelGeometry, 'uikitMatrix', instanceMatrix),
      new InstanceAttributeView(panelGeometry, 'uikitData', instanceData),
      new InstanceAttributeView(panelGeometry, 'uikitClipping', instanceClipping),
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

  dispose() {
    this.root.onUpdateMatrixWorldSet.delete(this.customUpdateMatrixWorld)
    disposeInstancedMesh(this, this.root)
  }

  clone(): this {
    const cloned = new InstancedPanelMesh(
      this.root,
      this.instanceMatrix,
      this.instanceData,
      this.instanceClipping,
    ) as this
    cloned.instanceCount = this.instanceCount
    cloned.material = this.material
    return cloned
  }

  copy(): this {
    throw new Error('InstancedPanelMesh.copy() is not supported. Use clone() instead.')
  }

  // Functions not needed because intersection and morphing are intentionally disabled.
  computeBoundingBox(): void {}
  computeBoundingSphere(): void {}
  updateMorphTargets(): void {}
  raycast(): void {}
  spherecast(): void {}
}
