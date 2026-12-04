import { Texture } from 'three'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import type { Node, NodeBuilder } from 'three/webgpu'
import {
  Discard,
  If,
  attribute,
  clamp,
  diffuseColor,
  float,
  fwidth,
  length,
  max,
  min,
  positionLocal,
  pow,
  select,
  smoothstep,
  texture,
  uv,
  varying,
  vec2,
  vec4,
} from 'three/tsl'
import { Font } from '../font.js'
import { instanceMat4 } from '../../instance-attributes.js'
import { computeClipOpacity, createClipDistances } from '../../panel/material/shader.js'

type GlyphInputs = {
  instanceMatrix: Node<'mat4'>
  fontUv: Node<'vec2'>
  rgba: Node<'vec4'>
  renderSolid: Node<'float'>
  clipDistances: Node<'vec4'>
}

let glyphInputs: GlyphInputs | undefined

const fontPageNodes = new WeakMap<Texture, ReturnType<typeof texture>>()

/**
 * one texture node per font page, so all glyph materials of a font share their shader build
 */
function getFontPageNode(page: Texture) {
  let node = fontPageNodes.get(page)
  if (node == null) {
    fontPageNodes.set(page, (node = texture(page)))
  }
  return node
}

/**
 * per-glyph inputs from the instance attribute views of InstancedGlyphMesh (shared by all glyph materials)
 */
function getGlyphInputs(): GlyphInputs {
  if (glyphInputs == null) {
    const instanceMatrix = instanceMat4('uikitMatrix')
    const uvOffset = attribute('instanceUVOffset', 'vec4')
    glyphInputs = {
      instanceMatrix,
      fontUv: varying(uvOffset.xy.add(uv().mul(uvOffset.zw)), 'v_uikitFontUv'),
      rgba: attribute('instanceRGBA', 'vec4'),
      renderSolid: attribute('instanceRenderSolid', 'float'),
      clipDistances: createClipDistances(instanceMatrix, instanceMat4('uikitClipping')),
    }
  }
  return glyphInputs
}

/**
 * MSDF glyph material (TSL port of the GLSL formerly injected via onBeforeCompile): median distance with screen-space
 * anti-aliasing, gamma 1.3 on the coverage, solid rendering for synthetic glyphs, per-glyph color and instanced
 * clipping, reading the per-glyph data from the instance attributes of InstancedGlyphMesh.
 */
export class InstancedGlyphMaterial extends MeshBasicNodeMaterial {
  static get type(): string {
    return 'InstancedGlyphMaterial'
  }

  /**
   * the font page as a node property, so each font gets its own material cache key
   */
  public readonly fontPageNode: ReturnType<typeof texture>

  constructor(public readonly font: Font) {
    super({
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    })
    this.fontPageNode = getFontPageNode(font.page)
    // unlit like the original (a MeshBasicMaterial without maps); keeps scene lights out of the glyph shader
    this.lights = false
  }

  setupPosition(builder: NodeBuilder): Node {
    positionLocal.assign(getGlyphInputs().instanceMatrix.mul(vec4(positionLocal, 1)).xyz)
    return super.setupPosition(builder)
  }

  setupDiffuseColor(builder: NodeBuilder): void {
    super.setupDiffuseColor(builder)
    const font = this.font
    font.page.anisotropy = builder.renderer.getMaxAnisotropy()
    const { fontUv, rgba, renderSolid, clipDistances } = getGlyphInputs()
    const clipOpacity = computeClipOpacity(clipDistances)
    If(clipOpacity.equal(0), () => {
      Discard()
    })
    const distanceRange = float(font.distanceRange)
    const pageSize = vec2(font.pageWidth, font.pageHeight)
    const msdf = (this.fontPageNode.sample(fontUv) as unknown as Node<'vec4'>).rgb
    const median = max(min(msdf.r, msdf.g), min(max(msdf.r, msdf.g), msdf.b))
    // distance to the edge of the glyph in texels
    const dist = median.sub(0.5).mul(distanceRange)
    // anti-aliasing distance from the number of texels per screen pixel, clamped to avoid excessive blurring
    const aaDist = clamp(length(fwidth(fontUv.mul(pageSize))).mul(0.5), 0, distanceRange.mul(0.5))
    const alpha = smoothstep(aaDist.negate(), aaDist, dist).toVar('uikitGlyphAlpha')
    If(alpha.lessThanEqual(0).and(renderSolid.lessThanEqual(0.5)), () => {
      Discard()
    })
    // gamma correction to improve text appearance, or override for synthetic solid glyphs
    const gamma = float(1.3)
    const coverage = select(renderSolid.greaterThan(0.5), float(1), pow(alpha, float(1).div(gamma)))
    diffuseColor.a.assign(diffuseColor.a.mul(clipOpacity.mul(coverage)))
    diffuseColor.assign(diffuseColor.mul(rgba))
  }
}
