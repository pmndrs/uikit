import { expect } from 'chai'
import { signal } from '@preact/signals-core'
import { addHoverHandlers, setupCursorCleanup } from '../src/hover.js'
import { EventHandlersProperties } from '../src/events.js'
import { Properties } from '../src/properties/index.js'

function createMockProps(cursor?: string) {
  return { value: { cursor, onHoverChange: undefined } } as unknown as Properties
}

describe('hover cursor cleanup', () => {
  const originalDocument = globalThis.document
  let styleCursor = 'default'

  beforeEach(() => {
    styleCursor = 'default'
    ;(globalThis as any).document = {
      body: {
        style: {
          get cursor() {
            return styleCursor
          },
          set cursor(value: string) {
            styleCursor = value
          },
        },
      },
    }
  })

  afterEach(() => {
    ;(globalThis as any).document = originalDocument
  })

  it('resets cursor when a hovered element entered twice unmounts/aborts', () => {
    const controller = new AbortController()
    const hovered = signal<Array<number>>([])
    const target: EventHandlersProperties = {}

    setupCursorCleanup(hovered, controller.signal)
    addHoverHandlers(target, createMockProps('pointer'), hovered, signal(false), signal(false))

    target.onPointerEnter?.({ pointerId: 1 } as any)
    target.onPointerEnter?.({ pointerId: 2 } as any)
    expect(styleCursor).to.equal('pointer')

    controller.abort()
    expect(styleCursor).to.equal('default')
  })

  it('preserves parent cursor when nested hovered element unmounts', () => {
    const parentController = new AbortController()
    const parentHovered = signal<Array<number>>([])
    const parentTarget: EventHandlersProperties = {}

    const childController = new AbortController()
    const childHovered = signal<Array<number>>([])
    const childTarget: EventHandlersProperties = {}

    setupCursorCleanup(parentHovered, parentController.signal)
    addHoverHandlers(parentTarget, createMockProps('text'), parentHovered, signal(false), signal(false))

    setupCursorCleanup(childHovered, childController.signal)
    addHoverHandlers(childTarget, createMockProps('pointer'), childHovered, signal(false), signal(false))

    parentTarget.onPointerEnter?.({ pointerId: 1 } as any)
    expect(styleCursor).to.equal('text')

    childTarget.onPointerEnter?.({ pointerId: 1 } as any)
    expect(styleCursor).to.equal('pointer')

    childController.abort()
    expect(styleCursor).to.equal('text')

    parentController.abort()
    expect(styleCursor).to.equal('default')
  })

  it('resets cursor when cursor property is removed while hovered', () => {
    const controller = new AbortController()
    const hovered = signal<Array<number>>([])
    const target: EventHandlersProperties = {}

    setupCursorCleanup(hovered, controller.signal)
    addHoverHandlers(target, createMockProps('pointer'), hovered, signal(false), signal(false))

    target.onPointerEnter?.({ pointerId: 1 } as any)
    expect(styleCursor).to.equal('pointer')

    addHoverHandlers({}, createMockProps(undefined), hovered, signal(false), signal(false))
    expect(styleCursor).to.equal('default')

    controller.abort()
  })
})
