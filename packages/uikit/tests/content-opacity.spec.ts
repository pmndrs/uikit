import { expect } from 'chai'
import { Mesh, MeshBasicMaterial, Object3D, PlaneGeometry } from 'three'
import { Content } from '../src/index.js'

function createContent(opacity: number | undefined, materialOpacity: number, color?: string) {
  const content = new Content({ opacity, color })
  new Object3D().add(content)
  const material = new MeshBasicMaterial({ opacity: materialOpacity })
  const meshes = [new Mesh(new PlaneGeometry(), material), new Mesh(new PlaneGeometry(), material)]
  content.add(...meshes)
  content.notifyAncestorsChanged()
  return { content, material }
}

describe('Content opacity', () => {
  it('keeps the opacity of the child materials', () => {
    const { material } = createContent(undefined, 0.5)
    expect(material.opacity).to.equal(0.5)
  })

  it('multiplies the child material opacity with the component opacity', () => {
    const { content, material } = createContent(0.5, 0.5)
    expect(material.opacity).to.equal(0.25)
    content.notifyAncestorsChanged()
    expect(material.opacity).to.equal(0.25)
  })

  it('keeps the child material opacity when overriding the color', () => {
    const { material } = createContent(0.5, 0.5, 'red')
    expect(material.opacity).to.equal(0.25)
  })
})
