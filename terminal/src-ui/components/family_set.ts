const files = import.meta.glob<string>('../assets/icons/*.svg', { eager: true, query: '?url', import: 'default' })

export const family_set: Record<string, string> = Object.fromEntries(
  Object.entries(files).map(([path, url]) => [path.replace(/^.*\//, '').replace(/\.svg$/, ''), url]),
)

export const family_prefix = 'family:'
