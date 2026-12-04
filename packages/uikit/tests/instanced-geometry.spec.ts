import { expect } from 'chai'
import { Box3, InstancedBufferAttribute, MeshBasicMaterial } from 'three'
import { Container } from '../src/index.js'
import { RootContext } from '../src/context.js'
import { InstancedPanelMesh } from '../src/panel/instance/mesh.js'
import { InstancedGlyphMesh } from '../src/text/render/instanced-glyph-mesh.js'

function createMockRootContext(): Omit<RootContext, 'glyphGroupManager' | 'panelGroupManager'> {
  return {
    isUpdateRunning: false,
    onFrameSet: new Set(),
    onUpdateMatrixWorldSet: new Set(),
    requestCalculateLayout: () => {},
    requestRender: () => {},
    component: new Container(),
  }
}

const attribute = (itemSize: number) => new InstancedBufferAttribute(new Float32Array(itemSize), itemSize)

describe('instanced panel/glyph geometry bounds', () => {
  it('reports empty bounds so scene bounds walkers skip the instanced meshes', () => {
    const root = createMockRootContext()
    const meshes = [
      new InstancedPanelMesh(root, attribute(16), attribute(16), attribute(16)),
      new InstancedGlyphMesh(
        root,
        attribute(16),
        attribute(4),
        attribute(4),
        attribute(16),
        attribute(1),
        new MeshBasicMaterial(),
      ),
    ]
    for (const mesh of meshes) {
      mesh.geometry.computeBoundingBox()
      mesh.geometry.computeBoundingSphere()
      expect(mesh.geometry.boundingBox!.isEmpty()).to.equal(true)
      expect(mesh.geometry.boundingSphere!.isEmpty()).to.equal(true)
      expect(new Box3().setFromObject(mesh).isEmpty()).to.equal(true)
    }
  })
})
