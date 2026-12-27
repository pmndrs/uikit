import { signal } from '@preact/signals-core'
import { expect } from 'chai'
import { materialSetters } from '../src/panel/material/data.js'

describe('border radius encoding', () => {
  it('keeps whole percentages intact and rounds fractional percentages up', () => {
    const data = new Float32Array(16)
    const size = signal<[number, number]>([100, 100])
    const opacity = signal(1)
    const encode = (radius: number | string) => {
      materialSetters.borderBottomLeftRadius(data, 0, radius, size, opacity, undefined)
      return data[8]
    }

    expect(encode(7)).to.equal(7)
    expect(encode(7.001)).to.equal(8)
    size.value = [100, 40]
    expect(encode('11%')).to.equal(11)
  })
})
