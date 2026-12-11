import { isDarkMode } from '@pmndrs/uikit'
import type { PanelColorHook, PanelNodes } from '@pmndrs/uikit'
import { computed } from '@preact/signals-core'
import { Color, ColorRepresentation } from 'three'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import type { Node, NodeBuilder } from 'three/webgpu'
import { clamp, mix, uv, vec3, vec4 } from 'three/tsl'

export const panelMaterialClass = computed(() => (isDarkMode.value ? DarkBackgroundMaterial : LightBackgroundMaterial))

/**
 * vertical gradient (bottom to top over the uv) replacing the rgb of the panel, while the panel shape, border and
 * clipping still define the alpha (the GLSL version replaced gl_FragColor.rgb at opaque_fragment)
 */
function uvGradient(top: ColorRepresentation, bottom: ColorRepresentation, uvNode: Node<'vec2'>): Node<'vec3'> {
  const topColor = new Color(top)
  const bottomColor = new Color(bottom)
  const t = clamp(uvNode.y, 0, 1)
  return mix(vec3(bottomColor.r, bottomColor.g, bottomColor.b), vec3(topColor.r, topColor.g, topColor.b), t)
}

class BackgroundMaterial extends MeshBasicNodeMaterial implements PanelColorHook {
  constructor(
    private readonly topColor: ColorRepresentation,
    private readonly bottomColor: ColorRepresentation,
  ) {
    super()
  }

  /**
   * uikit panel hook: called by the panel nodes with the panel values, returns the final diffuse color
   */
  setupPanelColor(_builder: NodeBuilder, panel: PanelNodes): Node {
    return vec4(uvGradient(this.topColor, this.bottomColor, panel.uv), panel.opacity)
  }

  /**
   * when used outside of a uikit panel, the gradient replaces the output rgb directly
   */
  setupOutput(builder: NodeBuilder, outputNode: Node): Node {
    if ((this as { isPanelMaterial?: boolean }).isPanelMaterial !== true) {
      outputNode = vec4(uvGradient(this.topColor, this.bottomColor, uv()), (outputNode as Node<'vec4'>).a)
    }
    return super.setupOutput(builder, outputNode)
  }
}

export class DarkBackgroundMaterial extends BackgroundMaterial {
  static get type(): string {
    return 'DarkBackgroundMaterial'
  }

  constructor() {
    super('#414141', '#272727')
  }
}

export class LightBackgroundMaterial extends BackgroundMaterial {
  static get type(): string {
    return 'LightBackgroundMaterial'
  }

  constructor() {
    super('#ffffff', '#f2f2f2')
  }
}
