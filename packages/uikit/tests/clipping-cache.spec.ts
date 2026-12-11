import { expect } from 'chai'
import { DataTexture, Group } from 'three'
import { Container, Image } from '../src/index.js'
import { ClippingPlanesValue } from '../src/clipping.js'

async function setup() {
  const group = new Group()
  const root = new Container({ width: 200, height: 100 })
  const list = new Container({ width: 200, height: 100, overflow: 'scroll', flexDirection: 'column' })
  const image = new Image({ src: new DataTexture(new Uint8Array(4), 1, 1), width: 50, height: 300, flexShrink: 0 })
  list.add(image)
  root.add(list)
  group.add(root)
  const frame = () => {
    root.update(1 / 60)
    group.updateMatrixWorld()
  }
  // yoga loads asynchronously when the first component is created
  for (let i = 0; i < 100 && image.size.value == null; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10))
    frame()
  }
  frame()
  frame()
  return { group, list, image, frame }
}

// a value without cached inputs computes the planes from scratch
const fresh = (value: ClippingPlanesValue) => Array.from(new ClippingPlanesValue(value.planes).elements)

describe('ClippingPlanesValue', () => {
  it('returns the same planes as a fresh computation when nothing changed', async () => {
    const { image } = await setup()
    const value = image.uikitClippingPlanes
    const first = Array.from(value.elements)
    expect(Array.from(value.elements)).to.deep.equal(first)
    expect(first).to.deep.equal(fresh(value))
  })

  it('recomputes the planes when the root moves', async () => {
    const { group, image, frame } = await setup()
    const value = image.uikitClippingPlanes
    const before = Array.from(value.elements)
    group.position.set(1, 2, 3)
    group.rotation.set(0.3, 0.2, 0.1)
    frame()
    const after = Array.from(value.elements)
    expect(after).to.not.deep.equal(before)
    expect(after).to.deep.equal(fresh(value))
  })

  it('recomputes the planes when the clipping rect changes', async () => {
    const { list, image, frame } = await setup()
    const value = image.uikitClippingPlanes
    const before = Array.from(value.elements)
    list.setProperties({ height: 60 })
    frame()
    frame()
    const after = Array.from(value.elements)
    expect(after).to.not.deep.equal(before)
    expect(after).to.deep.equal(fresh(value))
  })
})
