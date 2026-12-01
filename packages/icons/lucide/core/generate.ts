import { readdir, readFile, unlink, writeFile } from 'fs/promises'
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
  const expectedFiles = new Set(['index.ts', ...icons.map((icon) => `${getName(icon)}.ts`)])
  const existing = await readdir('src')
  await Promise.all(
    existing
      .filter((f) => f.endsWith('.ts') && !expectedFiles.has(f))
      .map((f) => unlink(`src/${f}`)),
  )

  for (const icon of icons) {
    const name = `${getName(icon)}`
    const raw = await readFile(`${baseDir}${icon}`)
    const svg = raw.toString()
    const code = `
      /* eslint-disable no-shadow-restricted-names */
      import { RenderContext, Svg, SvgProperties, SvgOutProperties, InProperties, WithSignal } from '@pmndrs/uikit'
      const content = \`${svg}\`;
      export class ${name}Icon<OutProperties extends SvgOutProperties = SvgOutProperties> extends Svg<OutProperties> {
        constructor(
          inputProperties?: InProperties<OutProperties>,
          initialClasses?: Array<SvgProperties | string>,
          config?: {
            renderContext?: RenderContext
            defaultOverrides?: InProperties<OutProperties>
            defaults?: WithSignal<OutProperties>
          },
        ) {
          super(inputProperties, initialClasses, {
            ...config,
            defaultOverrides: {
              content,
              width: 24,
              height: 24,
              ...config?.defaultOverrides
            } as InProperties<OutProperties>,
          })
        }
      }
      export const ${name} = ${name}Icon
    `
    writeFile(`src/${name}.ts`, code)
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
