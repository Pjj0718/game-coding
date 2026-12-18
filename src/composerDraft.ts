import type { ActiveTask, ProjectRef } from '../shared/model'

export type ComposerDraft = {
  text: string
  // 任务发送后的草稿与在途请求分开，生成新版本后也保留。
  nextText?: string
  pending?: ActiveTask
  resumeId?: string
}

// 只保留当前标签页的输入。身份和项目归属由服务端的 /view 校验，旧版草稿不能覆盖新版。
function storageKey(id: string) {
  return 'game-coding:composer:' + id
}

export function readComposer(project: ProjectRef): ComposerDraft | undefined {
  try {
    const raw = sessionStorage.getItem(storageKey(project.id))
    if (!raw) return
    const draft = JSON.parse(raw)
    if (draft.revision === project.revision && typeof draft.text === 'string') return draft
    if (
      draft.revision < project.revision &&
      draft.pending &&
      typeof draft.nextText === 'string' &&
      draft.nextText
    )
      return { text: draft.nextText }
    sessionStorage.removeItem(storageKey(project.id))
  } catch {
    // 浏览器禁用本地存储时仍然可以从服务端恢复正在运行的任务。
  }
}

export function writeComposer(project: ProjectRef, draft?: ComposerDraft) {
  try {
    const key = storageKey(project.id)
    if (draft && (draft.text || draft.pending))
      sessionStorage.setItem(key, JSON.stringify({ ...draft, revision: project.revision }))
    else sessionStorage.removeItem(key)
  } catch {
    // 存储配额或隐私设置不应打断生成。
  }
}
