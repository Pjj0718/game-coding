import { useEffect, useRef } from 'react'
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api.js'
import 'monaco-editor/esm/vs/basic-languages/typescript/typescript.contribution.js'
import 'monaco-editor/esm/vs/basic-languages/css/css.contribution.js'
import 'monaco-editor/esm/vs/editor/contrib/find/browser/findController.js'
import Worker from 'monaco-editor/esm/vs/editor/editor.worker?worker'
;(self as any).MonacoEnvironment = { getWorker: () => new Worker() }

monaco.editor.defineTheme('forma-dark', {
  base: 'vs-dark',
  inherit: true,
  rules: [
    { token: 'keyword', foreground: 'C7A9FF' },
    { token: 'string', foreground: 'B4DBAD' },
    { token: 'comment', foreground: '89919D' },
    { token: 'number', foreground: 'EBC095' },
  ],
  colors: {
    'editor.background': '#101113',
    'editor.foreground': '#E4E5EB',
    'editorGutter.background': '#101113',
    'editor.lineHighlightBackground': '#1B1C21',
    'editor.lineHighlightBorder': '#00000000',
    'editorLineNumber.foreground': '#787B85',
    'editorLineNumber.activeForeground': '#DFE0E6',
    'editor.selectionBackground': '#554B7D99',
    'editor.inactiveSelectionBackground': '#47445688',
    'editorCursor.foreground': '#EEE9FF',
    'editorWidget.background': '#212226',
    'editorWidget.border': '#393A40',
    focusBorder: '#A99BE5',
  },
})

export default function Editor({
  name,
  value,
  compare,
  onChange,
  readOnly,
}: {
  name: string
  value: string
  compare?: string
  onChange: (s: string) => void
  readOnly: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const change = useRef(onChange)
  change.current = onChange
  useEffect(() => {
    const language = name.endsWith('css') ? 'css' : name.endsWith('json') ? 'json' : 'typescript'
    const node = ref.current!
    const options: monaco.editor.IStandaloneEditorConstructionOptions = {
      theme: 'forma-dark',
      ariaLabel: '编辑 ' + name,
      placeholder: name === 'App.tsx' ? '在这里编写并默认导出 React 组件…' : undefined,
      automaticLayout: true,
      scrollBeyondLastLine: false,
      fontSize: 13,
      lineHeight: 22,
      wordWrap: 'on',
      fontFamily: 'Consolas, monospace',
      padding: { top: 14, bottom: 12 },
      tabSize: 2,
      readOnly,
      // Monaco's word highlighter leaves a pending timer when a preview replaces the editor.
      occurrencesHighlight: 'off',
      minimap: { enabled: false },
      lineNumbersMinChars: 3,
      bracketPairColorization: { enabled: true },
    }
    if (compare !== undefined) {
      const diff = monaco.editor.createDiffEditor(node, {
        ...options,
        readOnly: true,
        renderSideBySideInlineBreakpoint: 740,
        useInlineViewWhenSpaceIsLimited: true,
      })
      const original = monaco.editor.createModel(compare, language),
        modified = monaco.editor.createModel(value, language)
      diff.setModel({ original, modified })
      return () => {
        diff.dispose()
        original.dispose()
        modified.dispose()
      }
    }
    const editor = monaco.editor.create(node, { ...options, value, language })
    const event = editor.onDidChangeModelContent(() => change.current(editor.getValue()))
    return () => {
      event.dispose()
      editor.dispose()
    }
  }, [name, compare, readOnly])
  return <div className="editor" ref={ref} />
}
