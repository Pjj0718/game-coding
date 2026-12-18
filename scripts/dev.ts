import './runtime'
import { createServer } from 'vite'
process.env.PORT = '4174'
await import('../server/main')
const dev = await createServer()
await dev.listen()
dev.printUrls()
