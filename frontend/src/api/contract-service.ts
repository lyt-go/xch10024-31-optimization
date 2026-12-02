import { isRegistrationContract, type RegistrationContract } from '@/data/contracts'

/**
 * 登记字段契约的按需加载服务。
 *
 * 设计要点：
 * 1. 每次打开登记弹窗都发起一次独立加载，返回的契约只属于那次弹窗会话；
 *    服务本身不保存「当前模块契约」这类全局可变状态，因此 A 模块迟到的
 *    加载响应不可能被 B 模块的表单拿到（切换模块竞态的根因）。
 * 2. 加载走真实请求 `contracts/<key>.json`，可用浏览器网络拦截做延迟/失败，
 *    也可以通过查询参数或 window 控制台注入延迟与故障，复现「规则加载失败」。
 * 3. 加载失败抛出 ContractLoadError，弹窗保留已填值并提供「重新加载规则」。
 */

export class ContractLoadError extends Error {
  readonly key: string
  constructor(key: string, message: string) {
    super(message)
    this.name = 'ContractLoadError'
    this.key = key
  }
}

type FaultRule = { fail: boolean; once: boolean; message?: string }

interface ContractControlState {
  delayMs: number
  faults: Map<string, FaultRule>
  loads: number
  failures: number
}

const state: ContractControlState = {
  delayMs: 0,
  faults: new Map(),
  loads: 0,
  failures: 0,
}

function queryParams(): URLSearchParams {
  if (typeof window === 'undefined') return new URLSearchParams()
  return new URLSearchParams(window.location.search)
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)))
}

function parseKeyList(raw: string | null): string[] {
  if (!raw) return []
  return raw.split(',').map((item) => item.trim()).filter(Boolean)
}

/** 运行期故障/延迟控制台（也挂在 window.__FIELD_NOTEBOOK__.contract 上）。 */
export const contractControl = {
  /** 给之后所有契约加载追加固定延迟（毫秒）。 */
  setDelay(ms: number): void {
    state.delayMs = Number.isFinite(ms) ? Math.max(0, Math.floor(ms)) : 0
  },
  getDelay(): number {
    return state.delayMs
  },
  /** 让指定模块的契约加载失败；once=true 时只失败下一次（模拟可恢复故障）。 */
  fail(key: string, options: { once?: boolean; message?: string } = {}): void {
    state.faults.set(key, { fail: true, once: options.once ?? false, message: options.message })
  },
  /** 清除故障；不传 key 则清除全部。 */
  clear(key?: string): void {
    if (key === undefined) state.faults.clear()
    else state.faults.delete(key)
  },
  snapshot() {
    return {
      delayMs: state.delayMs,
      faults: Object.fromEntries(state.faults.entries()),
      loads: state.loads,
      failures: state.failures,
    }
  },
}

/** 读取查询参数里的一次性/持续性故障配置。 */
function queryFault(key: string): FaultRule | null {
  const params = queryParams()
  const persistent = parseKeyList(params.get('contractFail'))
  if (persistent.includes(key)) {
    return { fail: true, once: false, message: `查询参数注入：${key} 登记规则加载失败` }
  }
  const once = parseKeyList(params.get('contractFailOnce'))
  if (once.includes(key)) {
    return { fail: true, once: true, message: `查询参数注入：${key} 登记规则首次加载失败` }
  }
  return null
}

function globalFault(key: string): FaultRule | null {
  const g = (typeof window !== 'undefined' ? (window as unknown as Record<string, unknown>) : {})
  const legacy = g.__CONTRACT_FAULTS__ as Record<string, Partial<FaultRule>> | undefined
  const rule = legacy?.[key]
  if (rule && rule.fail !== false) {
    return { fail: true, once: Boolean(rule.once), message: rule.message }
  }
  return null
}

function contractUrl(key: string): string {
  const base = (import.meta.env.BASE_URL || '/').replace(/\/$/, '')
  return `${base}/contracts/${encodeURIComponent(key)}.json`
}

/**
 * 按需加载某模块的登记字段契约。每次调用都是独立请求，调用方用会话令牌
 * 判断响应是否仍属于当前弹窗。
 */
export async function loadRegistrationContract(key: string): Promise<RegistrationContract> {
  state.loads += 1

  const queryDelay = Number(queryParams().get('contractDelay') ?? '0')
  const delay = Math.max(state.delayMs, Number.isFinite(queryDelay) ? queryDelay : 0)
  // 至少让出一个宏任务，保证加载在调用方看来是真正异步的。
  await sleep(delay > 0 ? delay : 0)

  // 故障注入优先级：运行期控制台 > window 全局开关 > 查询参数。
  const injected = state.faults.get(key) ?? globalFault(key) ?? queryFault(key)
  if (injected && injected.fail) {
    if (injected.once) state.faults.delete(key)
    state.failures += 1
    throw new ContractLoadError(key, injected.message ?? `${key} 登记规则加载失败，请重试`)
  }

  let response: Response
  try {
    response = await fetch(contractUrl(key), {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    })
  } catch (error) {
    state.failures += 1
    throw new ContractLoadError(
      key,
      `登记字段契约请求未返回（${error instanceof Error ? error.message : '网络异常'}），请检查规则服务后重试`,
    )
  }

  if (!response.ok) {
    state.failures += 1
    throw new ContractLoadError(key, `登记字段契约加载失败（HTTP ${response.status}），请重新加载规则`)
  }

  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    state.failures += 1
    throw new ContractLoadError(key, '登记字段契约内容无法解析，请重新加载规则')
  }

  if (!isRegistrationContract(payload) || payload.key !== key) {
    state.failures += 1
    throw new ContractLoadError(key, '登记字段契约与当前模块不匹配，已拒绝用于表单校验')
  }
  return payload
}

/** 用契约校验表单值，返回字段级错误（空字符串表示通过）。 */
export function validateWithContract(
  contract: RegistrationContract,
  values: Record<string, string>,
): Record<string, string> {
  const errors: Record<string, string> = {}
  for (const field of contract.fields) {
    const raw = values[field.name] ?? ''
    const value = raw.trim()
    if (field.required && !value) {
      errors[field.name] = `必填字段「${field.name}」不能为空`
      continue
    }
    if (!value) continue
    if (field.kind === 'depth-cm') {
      const cm = parseDepthCentimeters(value)
      if (cm === null) {
        errors[field.name] = '深度需填写数值与单位，例如 22厘米 或 22cm'
      }
    }
    if (field.kind === 'number' && !Number.isFinite(Number(value.replace(/[^\d.\-]/g, '')))) {
      errors[field.name] = '需填写数值'
    }
  }
  return errors
}

/** 把「22厘米 / 22 cm / 18 / 180毫米」解析为厘米数值；无法解析返回 null。 */
export function parseDepthCentimeters(text: string): number | null {
  if (text === null || text === undefined) return null
  const matched = String(text).match(/(-?\d+(?:\.\d+)?)\s*(厘米|公分|cm|CM|毫米|mm|MM|米|m|M)?/)
  if (!matched) return null
  const value = Number.parseFloat(matched[1])
  if (!Number.isFinite(value)) return null
  const unit = matched[2] ?? ''
  let cm = value
  if (unit === '毫米' || unit === 'mm' || unit === 'MM') cm = value / 10
  else if (unit === '米' || unit === 'm' || unit === 'M') cm = value * 100
  return Math.round(cm * 100) / 100
}
