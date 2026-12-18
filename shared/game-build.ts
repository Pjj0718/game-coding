import type { Files, GameBuild } from './model'
import { readCommunity } from './community'
import type { Plugin, build } from 'esbuild-wasm'
const externals = ['react', 'react/jsx-runtime', '@platform/sdk', 'lucide-react']
function virtual(files: Files): Plugin {
  return {
    name: 'project',
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        if (externals.includes(args.path)) return { path: args.path, external: true }
        if (!args.path.startsWith('.'))
          return {
            errors: [{ text: '当前预览不提供依赖 ' + args.path + '，请用 React、CSS 或内置模块替代。' }],
          }
        const parts = args.importer.split('/').slice(0, -1)
        for (const part of args.path.split('/')) {
          if (part === '..') parts.pop()
          else if (part && part !== '.') parts.push(part)
        }
        const key = parts.join('/')
        for (const ext of ['', '.ts', '.tsx', '.js', '.jsx', '.json', '/index.tsx', '/index.ts']) {
          if (Object.hasOwn(files, key + ext)) return { path: key + ext, namespace: 'virtual' }
        }
        return { errors: [{ text: '缺少文件 ' + key }] }
      })
      build.onLoad({ filter: /.*/, namespace: 'virtual' }, ({ path }) => ({
        contents: files[path],
        loader: path.split('.').pop() as 'tsx' | 'ts' | 'jsx' | 'js' | 'css' | 'json',
      }))
    },
  }
}

// 仅解析项目文件和内置模块，发布和预览共用相同的编译规则。
export async function buildGame(files: Files, compile: typeof build): Promise<GameBuild> {
  const community = readCommunity(files)
  const result = await compile({
    stdin: {
      contents: "import App from './App.tsx'; window.mountForma(App)",
      loader: 'tsx',
      sourcefile: 'index.tsx',
    },
    outfile: 'bundle.js',
    format: 'iife',
    bundle: true,
    write: false,
    jsx: 'automatic',
    target: 'es2020',
    logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [virtual(files)],
  })
  const code = result.outputFiles.find((f) => f.path.endsWith('.js'))!.text
  const css = result.outputFiles.find((f) => f.path.endsWith('.css'))?.text ?? ''
  return { code, css, community }
}
