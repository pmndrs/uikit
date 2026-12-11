import { readdir, unlink, writeFile } from 'fs/promises'
import { createRequire } from 'module'

const baseDir = '../icons/'
const require = createRequire(import.meta.url)
const canonicalNames = new Set(Object.keys(require('../node_modules/lucide-static/icon-nodes.json')))

async function main() {
  const allIcons = await readdir(baseDir)
  // Keep only icons whose basename matches a canonical lucide name, skipping
  // deprecated aliases that would collide to the same TypeScript name.
  const icons = allIcons.filter((icon) => {
    if (icon === '.gitkeep') return false
    const basename = icon.slice(0, -4)
    return canonicalNames.has(basename)
  })
  // Remove any stale generated files no longer produced by the current icon set.
  const expectedFiles = new Set(['index.ts', ...icons.map((icon) => `${getName(icon)}.tsx`)])
  const existing = await readdir('src')
  await Promise.all(
    existing
      .filter((f) => f.endsWith('.tsx') && !expectedFiles.has(f))
      .map((f) => unlink(`src/${f}`)),
  )

  for (const icon of icons) {
    const name = `${getName(icon)}`
    const code = `
import { ForwardRefExoticComponent, PropsWithoutRef, RefAttributes } from 'react'
import { ${name}Icon as Vanilla${name}Icon } from '@pmndrs/uikit-lucide'
import { SvgProperties, build } from '@react-three/uikit'

export const ${name}Icon: ForwardRefExoticComponent<
  PropsWithoutRef<SvgProperties> & RefAttributes<Vanilla${name}Icon>
> = /*@__PURE__*/ build<Vanilla${name}Icon, SvgProperties>(Vanilla${name}Icon, 'Lucide${name}Icon')
export const ${name}: ForwardRefExoticComponent<
  PropsWithoutRef<SvgProperties> & RefAttributes<Vanilla${name}Icon>
> = ${name}Icon
    `
    writeFile(`src/${name}.tsx`, code)
  }
  writeFile(
    'src/index.ts',
    icons
      .map((icon) => `export * from "./${getName(icon)}.js";`)
      .join('\n'),
  )
}

function getName(file: string): string {
  const name = file.slice(0, -4)
  return name[0]!.toUpperCase() + name.slice(1).replace(/-./g, (x) => x[1]!.toUpperCase())
}

main()
