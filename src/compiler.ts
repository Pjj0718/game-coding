import wasmURL from 'esbuild-wasm/esbuild.wasm?url'
import type { Files } from '../shared/model'
import { buildGame } from '../shared/game-build'
export type Bundle = { runtime: string; code: string; css: string }
let init: Promise<void> | undefined
let runtime: Promise<string> | undefined

export function loadRuntime() {
  runtime ??= fetch('/preview-runtime.js')
    .then((res) => {
      if (!res.ok) throw Error('预览运行时缺失，请先执行 npm run build')
      return res.text()
    })
    .catch((e) => {
      runtime = undefined
      throw e
    })
  return runtime
}

export async function compile(files: Files): Promise<Bundle> {
  const compiler = await import('esbuild-wasm')
  init ??= compiler.initialize({ wasmURL, worker: true }).catch((e) => {
    init = undefined
    throw e
  })
  await init
  const [output, source] = await Promise.all([buildGame(files, compiler.build), loadRuntime()])
  return { ...output, runtime: source }
}
