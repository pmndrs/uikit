import { expect } from 'chai'
import { Group, Object3D } from 'three'
import { Container } from '../src/index.js'
import { InstancedPanelMesh } from '../src/panel/instance/mesh.js'
import { InstancedGlyphMesh } from '../src/text/render/instanced-glyph-mesh.js'

// glyph meshes (InstancedGlyphMesh) follow the same code path; text needs a browser to load its font
describe('uikit render meshes', () => {
  it('follow the layers of the root component', async () => {
    const group = new Group()
    const root = new Container({ width: 200, height: 100, backgroundColor: 'red' })
    root.add(new Container({ width: 50, height: 50, backgroundColor: 'blue' }))
    group.add(root)
    root.layers.set(3)
    const meshes: Array<Object3D> = []
    for (let i = 0; i < 100 && meshes.length === 0; i++) {
      await new Promise((resolve) => setTimeout(resolve, 10))
      root.update(1 / 60)
      group.updateMatrixWorld()
      meshes.length = 0
      root.traverse((object) => {
        if (object instanceof InstancedPanelMesh || object instanceof InstancedGlyphMesh) {
          meshes.push(object)
        }
      })
    }
    expect(meshes.some((mesh) => mesh instanceof InstancedPanelMesh)).to.equal(true)
    for (const mesh of meshes) {
      expect(mesh.layers.mask).to.equal(root.layers.mask)
    }
    root.layers.enable(5)
    group.updateMatrixWorld()
    for (const mesh of meshes) {
      expect(mesh.layers.mask).to.equal(root.layers.mask)
    }
  })
})
