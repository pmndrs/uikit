import {
  FrontSide,
  Material,
  MeshBasicMaterial,
  MeshLambertMaterial,
  MeshMatcapMaterial,
  MeshNormalMaterial,
  MeshPhongMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  MeshToonMaterial,
} from 'three'
import {
  MeshBasicNodeMaterial,
  MeshLambertNodeMaterial,
  MeshMatcapNodeMaterial,
  MeshNormalNodeMaterial,
  MeshPhongNodeMaterial,
  MeshPhysicalNodeMaterial,
  MeshStandardNodeMaterial,
  MeshToonNodeMaterial,
  NodeMaterial,
} from 'three/webgpu'
import type { Node, NodeBuilder } from 'three/webgpu'
import { diffuseColor, vec4 } from 'three/tsl'
import {
  applyPanelInstancing,
  bendPanelNormal,
  buildPanelNodes,
  createInstancedShadowPosition,
  createPanelInputs,
  createPanelShadowMask,
} from './shader.js'
import type { PanelInputs, PanelNodes } from './shader.js'

/**
 * A panel material class: a node material class (e.g. `MeshBasicNodeMaterial`, a TSL subclass) or a classic material
 * class (`MeshBasicMaterial`, `MeshStandardMaterial`, subclasses), which is mapped to its node material counterpart.
 */
export type MaterialClass = { new (...args: Array<any>): Material }

export type NodeMaterialClass = { new (...args: Array<any>): NodeMaterial }

export type PanelMaterialInfo = { type: 'instanced' } | { type: 'normal'; data: Float32Array }

/**
 * Optional hook of a panel material class: called by the panel nodes in the fragment stage with the panel values,
 * returns the material's diffuse color (vec4) or undefined for the default `vec4(panel.color, panel.opacity)`.
 * Replace the rgb but keep `panel.opacity` to keep the panel shape, border and clipping.
 */
export interface PanelColorHook {
  setupPanelColor?(builder: NodeBuilder, panel: PanelNodes): Node | undefined
}

export type PanelMaterial = NodeMaterial &
  PanelColorHook & {
    readonly isPanelMaterial: true
    readonly panelClassKey: string
    panelType: PanelMaterialInfo['type']
    panelInputs: PanelInputs
  }

const nodeMaterialClasses = new Map<MaterialClass, NodeMaterialClass>([
  [MeshBasicMaterial, MeshBasicNodeMaterial],
  [MeshLambertMaterial, MeshLambertNodeMaterial],
  [MeshPhongMaterial, MeshPhongNodeMaterial],
  [MeshStandardMaterial, MeshStandardNodeMaterial],
  [MeshPhysicalMaterial, MeshPhysicalNodeMaterial],
  [MeshToonMaterial, MeshToonNodeMaterial],
  [MeshMatcapMaterial, MeshMatcapNodeMaterial],
  [MeshNormalMaterial, MeshNormalNodeMaterial],
])

const nodeMaterialClassesByType: Record<string, NodeMaterialClass | undefined> = {
  MeshBasicMaterial: MeshBasicNodeMaterial,
  MeshLambertMaterial: MeshLambertNodeMaterial,
  MeshPhongMaterial: MeshPhongNodeMaterial,
  MeshStandardMaterial: MeshStandardNodeMaterial,
  MeshPhysicalMaterial: MeshPhysicalNodeMaterial,
  MeshToonMaterial: MeshToonNodeMaterial,
  MeshMatcapMaterial: MeshMatcapNodeMaterial,
  MeshNormalMaterial: MeshNormalNodeMaterial,
}

const convertedMaterialClasses = new WeakMap<MaterialClass, NodeMaterialClass>()

const skippedParameters = new Set(['uuid', 'id', 'type', 'version', 'userData', 'defines', '_listeners'])

function isNodeMaterialClass(MaterialClass: MaterialClass): MaterialClass is NodeMaterialClass {
  return (MaterialClass as unknown) === NodeMaterial || MaterialClass.prototype instanceof NodeMaterial
}

/**
 * Maps a panel material class to the node material class used with WebGPURenderer:
 * - node material classes (e.g. `MeshStandardNodeMaterial` or TSL subclasses) are used as they are,
 * - the built-in classic classes map to their node counterparts (`MeshBasicMaterial` -> `MeshBasicNodeMaterial`, ...),
 * - subclasses of classic classes map to a (cached) subclass of the node counterpart of their `type` that copies the
 *   parameters their constructor sets. GLSL customizations (`onBeforeCompile`) cannot be carried over and trigger a
 *   warning.
 */
export function toNodeMaterialClass(MaterialClass: MaterialClass): NodeMaterialClass {
  if (isNodeMaterialClass(MaterialClass)) {
    return MaterialClass
  }
  const builtIn = nodeMaterialClasses.get(MaterialClass)
  if (builtIn != null) {
    return builtIn
  }
  let converted = convertedMaterialClasses.get(MaterialClass)
  if (converted != null) {
    return converted
  }
  const template = new MaterialClass()
  let Base = nodeMaterialClassesByType[template.type]
  if (Base == null) {
    console.warn(
      `uikit: panel material class "${MaterialClass.name}" (type "${template.type}") has no node material equivalent; using MeshBasicNodeMaterial instead.`,
    )
    Base = MeshBasicNodeMaterial
  }
  if (
    Object.prototype.hasOwnProperty.call(template, 'onBeforeCompile') ||
    template.onBeforeCompile !== Material.prototype.onBeforeCompile
  ) {
    console.warn(
      `uikit: the onBeforeCompile customization of panel material class "${MaterialClass.name}" is ignored by WebGPURenderer; port it to a node material subclass (see setupPanelColor).`,
    )
  }
  const NodeBase = Base
  converted = class extends NodeBase {
    constructor() {
      super()
      copyMaterialParameters(template, this)
    }
  }
  Object.defineProperty(converted, 'name', { value: `${MaterialClass.name}Node` })
  convertedMaterialClasses.set(MaterialClass, converted)
  return converted
}

function copyMaterialParameters(source: Material, target: Material): void {
  const sourceRecord = source as unknown as Record<string, any>
  const targetRecord = target as unknown as Record<string, any>
  for (const key in sourceRecord) {
    if (skippedParameters.has(key) || /^is[A-Z]/.test(key)) {
      continue
    }
    const value = sourceRecord[key]
    if (typeof value === 'function' || !(key in targetRecord)) {
      continue
    }
    if (value == null || typeof value !== 'object' || value.isTexture === true) {
      targetRecord[key] = value
    } else if (Array.isArray(value)) {
      targetRecord[key] = value.slice()
    } else if (targetRecord[key] != null && typeof targetRecord[key].copy === 'function') {
      targetRecord[key].copy(value)
    } else if (typeof value.clone === 'function') {
      targetRecord[key] = value.clone()
    } else {
      targetRecord[key] = value
    }
  }
  target.userData = JSON.parse(JSON.stringify(source.userData))
}

const panelNodesByBuilder = new WeakMap<NodeBuilder, PanelNodes>()
const panelMaterialClasses = new WeakMap<NodeMaterialClass, { new (): PanelMaterial }>()
let panelMaterialClassCount = 0

/**
 * Returns the (cached) panel subclass of a node material class. It composes the panel with whatever the base class
 * computes: the base diffuse color (color, map, colorNode, ...) is the input of the panel background, the panel then
 * defines rgb and alpha. Materials can override the result by implementing
 * `setupPanelColor(builder, panel): Node<vec4> | undefined` (see `PanelNodes`), e.g. to replace the rgb while keeping
 * `panel.opacity`, which is what the horizon background materials do.
 */
export function getPanelMaterialClass(NodeMaterialClass: NodeMaterialClass): { new (): PanelMaterial } {
  let PanelMaterial = panelMaterialClasses.get(NodeMaterialClass)
  if (PanelMaterial != null) {
    return PanelMaterial
  }
  const panelClassKey = `uikit-panel-class-${panelMaterialClassCount++}`
  const Result = class extends (NodeMaterialClass as { new (): NodeMaterial }) {
    readonly isPanelMaterial = true as const
    /**
     * Identifies the material class in the render object cache key. Panel materials share all their nodes, so
     * without it two classes with the same `type` (e.g. a TSL subclass that does not override `static get type`)
     * would share one shader build although their setup methods differ.
     */
    readonly panelClassKey = panelClassKey
    /**
     * 'instanced' or 'normal'; a string, so it is part of the render object cache key
     */
    panelType!: PanelMaterialInfo['type']
    panelInputs!: PanelInputs

    copy(source: this): this {
      super.copy(source)
      this.panelType = source.panelType
      this.panelInputs = source.panelInputs
      return this
    }

    setupPosition(builder: NodeBuilder): Node {
      const instanceMatrix = this.panelInputs.instanceMatrix
      if (instanceMatrix != null) {
        applyPanelInstancing(builder, instanceMatrix)
      }
      return super.setupPosition(builder)
    }

    setupDiffuseColor(builder: NodeBuilder): void {
      super.setupDiffuseColor(builder)
      const panel = buildPanelNodes(this.panelInputs, diffuseColor as unknown as Node<'vec4'>)
      panelNodesByBuilder.set(builder, panel)
      const hook = (this as PanelColorHook).setupPanelColor
      const color = typeof hook === 'function' ? hook.call(this, builder, panel) : undefined
      diffuseColor.assign(color ?? vec4(panel.color, panel.opacity))
    }

    // NodeMaterial.setup calls setupNormal(builder), although the typings declare no parameter
    setupNormal(builder?: NodeBuilder): Node {
      const normal = super.setupNormal()
      // the original only bent the normals of materials with normal_fragment_maps (all but MeshBasicMaterial)
      if ((this as { isMeshBasicNodeMaterial?: boolean }).isMeshBasicNodeMaterial === true) {
        return normal
      }
      const panel = builder == null ? undefined : panelNodesByBuilder.get(builder)
      return panel == null ? normal : bendPanelNormal(normal as Node<'vec3'>, panel)
    }
  }
  Object.defineProperty(Result, 'name', { value: `Panel${NodeMaterialClass.name}` })
  PanelMaterial = Result as unknown as { new (): PanelMaterial }
  panelMaterialClasses.set(NodeMaterialClass, PanelMaterial)
  return PanelMaterial
}

let instancedShadowNodes: { position: Node; mask: Node } | undefined
let normalShadowMask: Node | undefined

/**
 * Creates the material of an instanced panel group (`info.type === 'instanced'`, data from the instance attributes
 * of InstancedPanelMesh) or of a single panel such as an image (`info.type === 'normal'`). For the latter, the object
 * rendering it provides the data as `object.uikitPanelData = createPanelDataValue(info.data)`.
 * `MaterialClass` may be a node material class or a classic material class (see `toNodeMaterialClass`).
 * All panel nodes are shared, so panel materials of the same class and settings share one shader build.
 */
export function createPanelMaterial<T extends MaterialClass>(MaterialClass: T, info: PanelMaterialInfo): PanelMaterial {
  const PanelMaterial = getPanelMaterialClass(toNodeMaterialClass(MaterialClass))
  const material = new PanelMaterial()
  const inputs = createPanelInputs(info)
  material.panelType = info.type
  material.panelInputs = inputs
  if (info.type === 'instanced') {
    instancedShadowNodes ??= {
      position: createInstancedShadowPosition(inputs.instanceMatrix!),
      mask: createPanelShadowMask(inputs),
    }
    material.castShadowPositionNode = instancedShadowNodes.position
    material.maskShadowNode = instancedShadowNodes.mask
  } else {
    normalShadowMask ??= createPanelShadowMask(inputs)
    material.maskShadowNode = normalShadowMask
  }
  material.side = FrontSide
  material.clipShadows = true
  material.transparent = true
  material.toneMapped = false
  material.shadowSide = FrontSide
  return material
}
