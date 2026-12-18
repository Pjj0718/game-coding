import { zipSync, strToU8 } from 'fflate'
import type { Project } from '../shared/model'
import sdk from '../runtime/sdk.ts?raw'
import community from '../shared/community.ts?raw'
import practice from '../shared/practice.ts?raw'

const driver = `
// 独立导出使用浏览器本地存储，数据仅对当前浏览器和站点可见。
window.__records=async ({collection,op,id,body})=>{
  const key='forma:__PROJECT__:'+collection
  let rows=JSON.parse(localStorage.getItem(key)||'[]')
  if(op==='add')rows.unshift({...body,id:crypto.randomUUID()})
  if(op==='update')rows=rows.map(r=>r.id===id?{...r,...body}:r)
  if(op==='remove')rows=rows.filter(r=>r.id!==id)
  if(op!=='list')localStorage.setItem(key,JSON.stringify(rows))
  return rows
}
`
export function download(p: Project) {
  const contents: Record<string, string> = {
    'package.json': JSON.stringify(
      {
        name: 'game-coding-export',
        private: true,
        type: 'module',
        scripts: { dev: 'vite', build: 'vite build' },
        dependencies: {
          react: '^19.2.3',
          'react-dom': '^19.2.3',
          'lucide-react': '^0.562.0',
          zod: '^4.3.0',
        },
        devDependencies: { vite: '^7.3.0', '@vitejs/plugin-react': '^5.1.2' },
      },
      null,
      2,
    ),
    'index.html':
      '<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0;font:14px system-ui}button,input,textarea,select{font:inherit}button{cursor:pointer}</style><div id="root"></div><script type="module" src="/main.jsx"></script></html>',
    'main.jsx':
      "import React from 'react'; import { createRoot } from 'react-dom/client'; import App from './src/App.tsx'; window.React=React; createRoot(document.getElementById('root')).render(<App/>)",
    'vite.config.js':
      "import react from '@vitejs/plugin-react';import {fileURLToPath} from 'node:url';export default {plugins:[react()],resolve:{alias:{'@platform/sdk':fileURLToPath(new URL('./sdk.ts',import.meta.url))}}}",
    'community.ts': community,
    'practice.ts': practice,
    'sdk.ts':
      sdk.replace('../shared/community', './community') +
      driver.replace('__PROJECT__', p.id) +
      `
import { communityRequest, readCommunity } from './community'
import { practiceCommunity } from './practice'
const files=import.meta.glob<string>('./src/platform.json',{eager:true,query:'?raw',import:'default'})
const rules=readCommunity('./src/platform.json' in files ? {'platform.json':files['./src/platform.json']} : {})
const practice=rules && practiceCommunity(rules)
window.__community=async (request)=>{
  if(!practice)throw Error('缺少 platform.json')
  return structuredClone(practice(communityRequest.parse(request)))
}
`,
    'README.md':
      '# ' +
      p.name +
      '\n\n使用 Node 20.19+，执行 npm install 和 npm run dev。仅包含当前版本源码。独立运行时数据保存到当前站点的 localStorage，不含工作台记录。排行榜和统计仅供本页试玩，刷新即清空，不连接平台。\n',
  }
  for (const [path, source] of Object.entries(p.files)) contents['src/' + path] = source
  const zip = zipSync(Object.fromEntries(Object.entries(contents).map(([path, s]) => [path, strToU8(s)])))
  const url = URL.createObjectURL(new Blob([new Uint8Array(zip)], { type: 'application/zip' }))
  const a = document.createElement('a')
  a.href = url
  a.download = p.name + '-v' + p.revision + '.zip'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
