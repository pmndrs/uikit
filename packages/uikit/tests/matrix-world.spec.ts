import { expect } from 'chai'
import { DataTexture, Group, Matrix4 } from 'three'
import { Container, Image } from '../src/index.js'

async function setup() {
  const group = new Group()
  const root = new Container({ width: 200, height: 100, flexDirection: 'row' })
  // images (like custom and content components) keep their own matrixWorld up to date
  const child = new Image({ src: new DataTexture(new Uint8Array(4), 1, 1), width: 50, height: 20 })
  root.add(child)
  group.add(root)
  const frame = () => {
    root.update(1 / 60)
    group.updateMatrixWorld()
  }
  // yoga loads asynchronously when the first component is created
  for (let i = 0; i < 100 && child.size.value == null; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10))
    frame()
  }
  frame()
  frame()
  return { group, root, child, frame }
}

// the matrix computed outside of the root's update (no cached inputs)
function freshMatrixWorld(child: Image): Matrix4 {
  const saved = child.matrixWorld.clone()
  child.updateWorldMatrix(false, false)
  const result = child.matrixWorld.clone()
  child.matrixWorld.copy(saved)
  return result
}

describe('Component.updateWorldMatrix', () => {
  it('keeps the matrix world when nothing changed', async () => {
    const { child, frame } = await setup()
    const before = child.matrixWorld.clone()
    frame()
    expect(child.matrixWorld.equals(before)).to.equal(true)
    expect(child.matrixWorld.equals(freshMatrixWorld(child))).to.equal(true)
  })

  it('updates the matrix world when the root moves', async () => {
    const { group, child, frame } = await setup()
    const before = child.matrixWorld.clone()
    group.position.set(1, 2, 3)
    group.rotation.set(0.1, 0.2, 0.3)
    frame()
    expect(child.matrixWorld.equals(before)).to.equal(false)
    expect(child.matrixWorld.equals(freshMatrixWorld(child))).to.equal(true)
  })

  it('updates the matrix world when the layout changes', async () => {
    const { child, frame } = await setup()
    const before = child.matrixWorld.clone()
    child.setProperties({ width: 80 })
    frame()
    frame()
    expect(child.matrixWorld.equals(before)).to.equal(false)
    expect(child.matrixWorld.equals(freshMatrixWorld(child))).to.equal(true)
  })

  it('updates the matrix world after it was computed outside of the root update', async () => {
    const { group, child, frame } = await setup()
    group.position.set(0, 1, 0)
    group.updateMatrix()
    group.matrixWorld.copy(group.matrix)
    // e.g. a raycast computes the matrix world on demand
    child.updateWorldMatrix(false, false)
    group.position.set(0, 0, 0)
    frame()
    expect(child.matrixWorld.equals(freshMatrixWorld(child))).to.equal(true)
  })
})
