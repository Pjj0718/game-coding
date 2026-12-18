import { createOpenAICompatible } from '@ai-sdk/openai-compatible'

function taskBudget() {
  const value = process.env.FORMA_TASK_BUDGET_CNY?.trim()
  if (!value) return undefined
  const budget = Number(value)
  if (!Number.isFinite(budget) || budget <= 0) throw Error('FORMA_TASK_BUDGET_CNY 应为正数')
  return budget
}

export class ModelConfig {
  // 只有服务端环境变量能开启连续执行，运行规则与监听地址无关。
  readonly continuous = process.env.FORMA_CONTINUOUS === '1'
  readonly id = process.env.DEEPSEEK_FLASH_MODEL?.trim() || 'deepseek-flash'
  readonly endpoint = (process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, '')
  private readonly key = process.env.DEEPSEEK_API_KEY?.trim()
  readonly enabled = !!this.key && process.env.FORMA_OFFLINE !== '1'
  readonly maxOutputTokens = 60_000
  readonly timeoutMs = 120_000
  readonly maxRetries = 0
  // 思考模式不支持 temperature，明确指定强度，不依赖提供方的默认值。
  readonly thinking = 'enabled'
  readonly reasoningEffort = 'high'
  readonly maxInputTokens = 100_000
  readonly compactAt = 80_000
  readonly compactTarget = 7_000
  readonly toolResultTokens = 4_000
  // Allow for DSML tool instructions, role markers and provider formatting.
  readonly templateReserve = 640
  readonly stallThreshold = 3
  readonly taskMs = this.continuous ? undefined : 15 * 60_000
  readonly checkpointMs = 30 * 60_000
  readonly checkMs = 45_000
  readonly budgetCny = this.continuous ? undefined : taskBudget()
  // Conservative peak, uncached CNY per million tokens. See .env.example.
  readonly inputRate = 2
  readonly outputRate = 8
  estimateCost(input: number, output: number) {
    return (input * this.inputRate + output * this.outputRate) / 1_000_000
  }
  metadata() {
    return {
      model: this.id,
      thinking: this.thinking,
      reasoningEffort: this.reasoningEffort,
      maxOutputTokens: this.maxOutputTokens,
      maxInputTokens: this.maxInputTokens,
      compactAt: this.compactAt,
      compactTarget: this.compactTarget,
      toolResultTokens: this.toolResultTokens,
      continuous: this.continuous,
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
      transformRequestBody: (body) => ({
        ...body,
        thinking: { type: this.thinking },
        reasoning_effort: this.reasoningEffort,
      }),
    })
    return {
      model: provider.chatModel(this.id),
      maxOutputTokens: this.maxOutputTokens,
      maxRetries: this.maxRetries,
      abortSignal: AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)]),
    }
  }
}

export const config = new ModelConfig()
