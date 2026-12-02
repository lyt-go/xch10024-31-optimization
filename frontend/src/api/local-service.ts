import { MODULE_BY_KEY } from '@/data/modules'
import { allRows, listRows, resetRows, saveRows } from '@/data/local-store'
import type { ActionResult, EntryRow, ModuleMeta, OverviewResult, PageResult } from '@/data/types'
import { domainFor } from '@/domain'
import type { RegistrationContract } from '@/data/contracts'

// 会写进数据的「往回走」动作：命中就把这条记录标成异常态，看板上能一眼看出来。
const NEGATIVE_ACTIONS = ['撤回', '撤销', '作废', '拒绝', '驳回', '停用', '忽略', '下线', '回滚']

export function moduleMeta(key: string): ModuleMeta {
  const meta = MODULE_BY_KEY.get(key)
  if (!meta) {
    throw new Error(`没有登记名为 ${key} 的业务模块`)
  }
  return meta
}

export function filterRows(rows: EntryRow[], filters: Record<string, string>): EntryRow[] {
  const pairs = Object.entries(filters).filter(([, value]) => value.trim() !== '')
  if (pairs.length === 0) {
    return rows
  }
  return rows.filter((row) =>
    pairs.every(([field, value]) => String(row[field] ?? '').includes(value.trim())),
  )
}

export function listEntries(key: string, filters: Record<string, string> = {}): PageResult {
  const matched = filterRows(listRows(key), filters)
  return { items: matched, total: matched.length, page: 1, size: matched.length }
}

export type CreateOptions = {
  /** 本次表单会话绑定的字段契约；缺省时退回领域模块的静态必填规则。 */
  contract?: RegistrationContract | null
  /** 写入行的非 CSV 扩展键（关联、深度解析、核验标记等）。 */
  extras?: Record<string, string | number | boolean>
}

export type CreateResult = ActionResult & { id?: number }

export function createEntry(
  key: string,
  values: Record<string, string>,
  options: CreateOptions = {},
): CreateResult {
  const meta = moduleMeta(key)
  // 校验只使用「本次表单加载到的契约」；没有契约时才用领域规则兜底。
  const missing = options.contract
    ? options.contract.requiredFields.filter((field) => !values[field]?.trim())
    : domainFor(key).validate(values)
  if (missing.length) {
    return { ok: false, message: `缺少必填字段：${missing.join('、')}` }
  }
  const rows = listRows(key)
  const id = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
  const entry: EntryRow = {
    id,
    // 行数据严格按模块元数据的 canonical 字段顺序落盘，保证 CSV 列顺序稳定。
    ...Object.fromEntries(meta.fields.map((field) => [field, values[field]?.trim() ?? ''])),
    ...(options.extras ?? {}),
    status: meta.statuses[0],
    pending: true,
    abnormal: false,
  }
  saveRows(key, [...rows, entry])
  return { ok: true, message: `${meta.entity}已登记`, id }
}

/** 更新一条记录的部分字段（用于历史行附注等原样编辑），保留其它字段与状态。 */
export function updateEntry(
  key: string,
  id: number,
  patch: Record<string, string>,
): ActionResult {
  const meta = moduleMeta(key)
  const rows = listRows(key)
  const index = rows.findIndex((row) => Number(row.id) === id)
  if (index < 0) {
    return { ok: false, message: `没有找到编号为 ${id} 的${meta.entity}` }
  }
  const updated: EntryRow = { ...rows[index] }
  for (const [field, value] of Object.entries(patch)) {
    updated[field] = value
  }
  const next = [...rows]
  next[index] = updated
  saveRows(key, next)
  return { ok: true, message: `${meta.entity}已更新` }
}

export function runAction(key: string, id: number, action: string): ActionResult {
  const meta = moduleMeta(key)
  const target = domainFor(key).actionTarget(action)
  if (!target) {
    return { ok: false, message: `${meta.entity}没有登记「${action}」这个动作` }
  }
  const rows = listRows(key)
  const index = rows.findIndex((row) => Number(row.id) === id)
  if (index < 0) {
    return { ok: false, message: `没有找到编号为 ${id} 的${meta.entity}` }
  }
  const hold = meta.hold
  if (hold && action === hold.action) {
    const link = rows[index][hold.match_field]
    if (!link || listRows(hold.source).some(row => row[hold.match_field] === link && row.status === hold.source_status)) {
      return { ok: false, message: hold.message }
    }
  }
  const lastStatus = meta.statuses[meta.statuses.length - 1]
  const updated: EntryRow = {
    ...rows[index],
    status: target,
    pending: target !== lastStatus && target !== '已确认',
    abnormal: NEGATIVE_ACTIONS.some((verb) => action.startsWith(verb)),
  }
  const next = [...rows]
  next[index] = updated
  saveRows(key, next)
  return { ok: true, message: `${meta.entity}已${action}，当前状态「${target}」` }
}

export function resetModule(key: string): PageResult {
  resetRows(key)
  return listEntries(key)
}

/** 按路径编号精确解析「本次实际确认」的点位；同名点位靠路径编号区分。 */
export type SiteLinkResolution =
  | { ok: true; site: EntryRow }
  | { ok: false; reason: 'empty' | 'not-found' | 'not-confirmed'; message: string }

export function resolveSiteLink(pathNumber: string): SiteLinkResolution {
  const path = pathNumber.trim()
  if (!path) {
    return { ok: false, reason: 'empty', message: '未填写关联点位路径编号' }
  }
  const matches = listRows('site').filter((row) => String(row['路径编号'] ?? '').trim() === path)
  const confirmed = matches.find((row) => row.status === '已确认')
  if (confirmed) return { ok: true, site: confirmed }
  if (matches.length > 0) {
    return {
      ok: false,
      reason: 'not-confirmed',
      message: `路径编号「${path}」对应的观察点位尚未确认，请先在观察点位完成确认`,
    }
  }
  return {
    ok: false,
    reason: 'not-found',
    message: `路径编号「${path}」没有对应的观察点位，请核对北坡路径编号`,
  }
}

/** 列出全部已确认点位，供采样表单的关联控件做候选与同名提示。 */
export function listConfirmedSites(): EntryRow[] {
  return listRows('site').filter((row) => row.status === '已确认')
}

function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value)
  if (/^[=+@-]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

export function exportEntries(
  key: string,
  filters: Record<string, string> = {},
): { filename: string; content: string } {
  const meta = moduleMeta(key)
  // CSV 列契约保持原样：id + meta.fields 原顺序 + status；空附注导出为空单元格。
  const header = ['id', ...meta.fields, 'status']
  const lines = [header.map(csvCell).join(',')]
  for (const row of filterRows(listRows(key), filters)) {
    lines.push([row.id, ...meta.fields.map((field) => row[field] ?? ''), row.status].map(csvCell).join(','))
  }
  // 开头的 U+FEFF 是 UTF-8 BOM，与历史导出文件保持一致，Excel 打开中文不乱码。
  return { filename: `${meta.key}.csv`, content: `\uFEFF${lines.join('\n')}` }
}

export function downloadEntries(key: string, filters: Record<string, string> = {}): void {
  const { filename, content } = exportEntries(key, filters)
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}

export function loadOverview(): OverviewResult {
  const rows = allRows()
  const modules = [...MODULE_BY_KEY.values()].map((meta) => {
    const entries = rows[meta.key] ?? []
    return {
      name: meta.name,
      created: entries.length,
      pending: entries.filter((row) => row.pending).length,
      abnormal: entries.filter((row) => row.abnormal).length,
    }
  })
  const cards = [
    { label: '业务模块', value: modules.length },
    { label: '登记总量', value: modules.reduce((sum, item) => sum + item.created, 0) },
    { label: '待处理', value: modules.reduce((sum, item) => sum + item.pending, 0) },
    { label: '异常量', value: modules.reduce((sum, item) => sum + item.abnormal, 0) },
  ]
  return { cards, modules }
}
