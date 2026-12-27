import { expect } from 'chai'
import { Object3D } from 'three'
import { loadYoga } from 'yoga-layout/load'
import { Container } from '../src/index.js'

describe('scroll layout', () => {
  before(async () => {
    await loadYoga()
  })

  it('scrolls the same distance over equal time at different frame rates', () => {
    function travel(hz: number) {
      const panel = new Container({ width: 100, height: 100, overflow: 'scroll' })
      const content = new Container({ width: 100, height: 1000 })
      panel.add(content)
      new Object3D().add(panel)
      panel.update(0)

      panel.scrollVelocity.set(0, 1)
      panel.scrollPosition.value = [0, 200]
      for (let frame = 0; frame < hz / 2; frame++) panel.update(1000 / hz)
      const distance = panel.scrollPosition.value[1] - 200

      content.dispose()
      panel.dispose()
      return distance
    }

    const reference = travel(60)
    expect(reference).to.be.greaterThan(0)
    expect(travel(120)).to.be.closeTo(reference, 1e-6)
  })

  it('uses bottom padding for the vertical scroll extent', () => {
    const scene = new Object3D()
    const root = new Container({
      width: 100,
      height: 100,
      overflow: 'scroll',
      paddingLeft: 10,
      paddingBottom: 20,
    })
    const child = new Container({ width: 50, height: 200 })

    root.add(child)
    scene.add(root)
    root.node.calculateLayout()

    expect(root.maxScrollPosition.value[1]).to.equal(120)

    child.dispose()
    root.dispose()
  })
})
