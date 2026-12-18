import { createOpenAICompatible } from '@ai-sdk/openai-compatible'

function taskBudget() {
  const value = process.env.FORMA_TASK_BUDGET_CNY?.trim()
  if (!value) return undefined
  const budget = Number(value)
  if (!Number.isFinite(budget) || budget <= 0) throw Error('FORMA_TASK_BUDGET_CNY 应为正数')
  return budget
}

export class ModelConfig {
  readonly id = process.env.DEEPSEEK_FLASH_MODEL?.trim() || 'deepseek-flash'
  readonly endpoint = (process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, '')
  private readonly key = process.env.DEEPSEEK_API_KEY?.trim()
  readonly enabled = !!this.key && process.env.FORMA_OFFLINE !== '1'
  readonly temperature = 0.2
  readonly maxOutputTokens = 8192
  readonly timeoutMs = 120_000
  readonly maxRetries = 0
  readonly thinking = 'disabled'
  readonly maxInputTokens = 20_000
  readonly compactAt = 18_000
  readonly compactTarget = 7_000
  readonly toolResultTokens = 4_000
  // Allow for DSML tool instructions, role markers and provider formatting.
  readonly templateReserve = 640
  readonly stallThreshold = 3
  readonly taskMs = 15 * 60_000
  readonly checkpointMs = 30 * 60_000
  readonly checkMs = 45_000
  readonly budgetCny = taskBudget()
  // Conservative peak, uncached CNY per million tokens. See .env.example.
  readonly inputRate = 2
  readonly outputRate = 8
  estimateCost(input: number, output: number) {
    return (input * this.inputRate + output * this.outputRate) / 1_000_000
  }
  metadata() {
    return {
      model: this.id,
      temperature: this.temperature,
      thinking: this.thinking,
      maxOutputTokens: this.maxOutputTokens,
      maxInputTokens: this.maxInputTokens,
      compactAt: this.compactAt,
      compactTarget: this.compactTarget,
      toolResultTokens: this.toolResultTokens,
      taskMs: this.taskMs,
      budgetCny: this.budgetCny,
      timeoutMs: this.timeoutMs,
      maxRetries: this.maxRetries,
      stream: true,
    }
  }
  options(signal: AbortSignal, transport?: typeof fetch) {
    if (this.id !== 'deepseek-flash' || new URL(this.endpoint).origin !== 'https://api.deepseek.com')
      throw new Error('请确认服务端 DeepSeek Flash 配置')
    const provider = createOpenAICompatible({
      name: 'deepseek',
      baseURL: this.endpoint,
      apiKey: this.key,
      includeUsage: true,
      fetch: transport,
      transformRequestBody: (body) => ({ ...body, thinking: { type: this.thinking } }),
    })
    return {
      model: provider.chatModel(this.id),
      temperature: this.temperature,
      maxOutputTokens: this.maxOutputTokens,
      maxRetries: this.maxRetries,
      abortSignal: AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)]),
    }
  }
}

export const config = new ModelConfig()
