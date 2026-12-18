import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'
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

// 后台使用与工作台相同的 iframe 沙箱和启动检查。只打包平台自己的代码。
await build({
  entryPoints: ['runtime/preflight.ts'],
  bundle: true,
  platform: 'browser',
  target: 'es2020',
  format: 'iife',
  globalName: 'gameCheck',
  minify: true,
  outfile: 'public/preview-check.js',
  plugins: [
    {
      name: 'runtime-raw',
      setup(builder) {
        builder.onLoad({ filter: /[/\\](bridge|swipe)\.js$/ }, async ({ path }) => ({
          contents: await readFile(path, 'utf8'),
          loader: 'text',
        }))
      },
    },
  ],
})
