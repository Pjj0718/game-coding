import { probe } from '../src/sandbox'
import type { Bundle } from '../src/compiler'
import type { AspectRatio, Row } from '../shared/model'

export type CheckInput = {
  bundle: Bundle
  ratio: AspectRatio | null
  records: Pick<Row, 'collection' | 'id' | 'body'>[]
}

// 在无登录状态的临时浏览器中执行。只向沙箱提供当前项目的只读存档。
export async function check({ bundle, ratio, records }: CheckInput) {
  try {
    await probe(bundle, '', new AbortController().signal, ratio, {
      readSave: async (collection) =>
        records.filter((row) => row.collection === collection).map((row) => ({ ...row.body, id: row.id })),
    })
  } catch (error) {
    return error instanceof Error && error.message ? error.message.slice(0, 2000) : '预览启动失败'
  }
}
