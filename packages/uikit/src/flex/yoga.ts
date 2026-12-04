import { signal } from '@preact/signals-core'
import { ExperimentalFeature, Node, Yoga, loadYoga } from 'yoga-layout/load'

export const PointScaleFactor = 100

export function createDefaultConfig(Config: Yoga['Config']) {
  const config = Config.create()
  config.setUseWebDefaults(true)
  config.setPointScaleFactor(PointScaleFactor)
  config.setExperimentalFeatureEnabled(ExperimentalFeature.WebFlexBasis, true)
  return config
}

const create = signal<(() => Node) | undefined>(undefined)
let loading = false

/**
 * starts loading yoga (decoding and compiling its wasm) when the first node is requested instead of when uikit is
 * imported, so importing uikit has no side effects and apps that never create a component never pay for it
 */
function startLoadingYoga(): void {
  if (loading) {
    return
  }
  loading = true
  loadYoga()
    .then(({ Node, Config }) => {
      const config = createDefaultConfig(Config)
      create.value = () => Node.create(config)
    })
    .catch(console.error)
}

/**
 * returns undefined until yoga is loaded; reading it inside an effect re-runs the effect once yoga is available
 */
export const createYogaNode = () => {
  startLoadingYoga()
  return create.value?.()
}
