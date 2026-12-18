import { build } from 'esbuild'
await build({
  entryPoints: ['runtime/entry.tsx'],
  bundle: true,
  platform: 'browser',
  target: 'es2020',
  format: 'iife',
  jsx: 'automatic',
  minify: true,
  outfile: 'public/preview-runtime.js',
  define: { 'process.env.NODE_ENV': '"production"' },
})
