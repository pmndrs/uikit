import { MeshPhongNodeMaterial, MeshPhysicalNodeMaterial } from 'three/webgpu'
import { toNodeMaterialClass } from './create.js'
import type { MaterialClass, NodeMaterialClass } from './create.js'

export class PlasticMaterial extends MeshPhongNodeMaterial {
  constructor() {
    super({
      specular: '#111',
      shininess: 100,
    })
  }
}

export class GlassMaterial extends MeshPhysicalNodeMaterial {
  constructor() {
    // the original also passed `reflectivity: 0.5`, which only sets ior (to 1.5) and was overridden by `ior: 2`;
    // MeshPhysicalNodeMaterial has no reflectivity accessor (it would only warn)
    super({
      roughness: 0.1,
      iridescence: 0.001,
      thickness: 0.05,
      metalness: 0.3,
      ior: 2,
    })
  }
}

export class MetalMaterial extends MeshPhysicalNodeMaterial {
  constructor() {
    super({
      iridescence: 0.001,
      metalness: 0.8,
      roughness: 0.1,
    })
  }
}

export const materialClasses = {
  glass: GlassMaterial,
  metal: MetalMaterial,
  plastic: PlasticMaterial,
}

export type PanelMaterialClass = MaterialClass | keyof typeof materialClasses

/**
 * resolves the `panelMaterialClass` property to the node material class used for the panel (see toNodeMaterialClass)
 */
export function resolvePanelMaterialClassProperty(input: PanelMaterialClass): NodeMaterialClass {
  if (typeof input != 'string') {
    return toNodeMaterialClass(input)
  }
  return materialClasses[input]
}
