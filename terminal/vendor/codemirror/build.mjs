import { build } from 'esbuild'
await build({ entryPoints: ['entry.js'], bundle: true, format: 'esm', outfile: 'codemirror.esm.js', target: 'es2022', legalComments: 'inline' })
await build({ entryPoints: ['node_modules/jsonc-parser/lib/esm/main.js'], bundle: true, format: 'esm', outfile: 'jsonc-parser.esm.js', target: 'es2022', legalComments: 'inline' })
