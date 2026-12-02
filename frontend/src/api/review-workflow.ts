import { listRows, readSlice, saveRows, writeSlice } from '@/data/local-store'
import { moduleMeta } from '@/data/modules'
import type { EntryRow } from '@/data/types'
import { parseDepthCentimeters } from '@/api/contract-service'
import {
  judgeSupplement,
  supplementCode,
  SUPPLEMENT_DEPTH_THRESHOLD_CM,
} from '@/domain/depth'

/**
 * 日志复核中的「样点深度核对」工作流。
 *
 * 关键约束：
 * - 首测（最早受理）与复量（之后签收）都是同一个样点编号（如 P7）下的不同记录，
 *   复核只做核对/采用，绝不把某个深度另登成一个新 P7；
 * - 复核候选只来自已落盘且通过字段核验的登记记录；规则加载失败页面里
 *   未提交的表单值只存在于弹窗状态，永远不会进入这里；
 * - 签收复量后在原编号下采用复量深度、保留首测依据，并按正式采用深度
 *   对照 20 厘米阈值，幂等开出一条补采安排。
 */

export interface ReviewMaterial {
  id: string
  depthText: string
  sourceSampleId?: number
  note: string
  origin: string
  at: string
}

export type DepthCaseStatus = '核对中' | '原单已核对' | '复量已签收' | '已完成'

export interface DepthReviewCase {
  pointCode: string
  reviewer: string
  status: DepthCaseStatus
  originalSampleId?: number
  originalDepthText?: string
  originalDepthCm?: number
  originalCheckedAt?: string
  remeasureSampleId?: number
  remeasureDepthText?: string
  remeasureDepthCm?: number
  signer?: string
  signedAt?: string
  adoptedDepthText?: string
  adoptedDepthCm?: number
  materials: ReviewMaterial[]
  reviewRowId?: number
  supplementCode?: string
  supplementCreatedAt?: string
  createdAt: string
  updatedAt: string
}

export interface ResupplyArrangement {
  id: number
  补采编号: string
  样点编号: string
  关联路径编号: string
  采用深度: string
  采用深度厘米: number
  判定阈值厘米: number
  判定结论: string
  补采要求: string
  安排状态: '已开出'
  来源复核案例: string
  开出时刻: string
  status: string
  pending: boolean
  abnormal: boolean
  [field: string]: string | number | boolean
}

const CASE_SLICE = 'depthReview'
const SUPPLY_SLICE = 'resupply'

function nowIso(): string {
  return new Date().toISOString()
}

function isVerifiedRow(row: EntryRow): boolean {
  // 新登记行带「字段核验=通过」；历史种子行没有该标记，按历史已核验数据处理。
  return row['字段核验'] !== '未通过'
}

/** 同一SPEC样点编号下的全部已登记测量，按受理顺序（行 id 单调）排列。 */
export function listPointMeasurements(pointCode: string): EntryRow[] {
  const code = pointCode.trim()
  return listRows('sample')
    .filter((row) => String(row['样点编号'] ?? '').trim() === code)
    .filter(isVerifiedRow)
    .sort((a, b) => (Number(a.id) || 0) - (Number(b.id) || 0))
}

export function listDepthCases(): DepthReviewCase[] {
  return readSlice<DepthReviewCase[]>(CASE_SLICE, [])
}

export function getDepthCase(pointCode: string): DepthReviewCase | undefined {
  const code = pointCode.trim()
  return listDepthCases().find((item) => item.pointCode === code)
}

function saveDepthCase(next: DepthReviewCase): void {
  const cases = listDepthCases()
  const index = cases.findIndex((item) => item.pointCode === next.pointCode)
  if (index >= 0) cases[index] = next
  else cases.push(next)
  writeSlice(CASE_SLICE, cases)
}

function getOrCreateCase(pointCode: string, reviewer?: string): DepthReviewCase {
  const code = pointCode.trim()
  const existing = getDepthCase(code)
  if (existing) {
    if (reviewer?.trim()) existing.reviewer = reviewer.trim()
    return existing
  }
  const at = nowIso()
  return {
    pointCode: code,
    reviewer: reviewer?.trim() || '复核人',
    status: '核对中',
    materials: [],
    createdAt: at,
    updatedAt: at,
  }
}

function buildSummary(c: DepthReviewCase): string {
  const parts: string[] = [`${c.pointCode} 深度核对办理`]
  if (c.originalDepthText) {
    parts.push(`履行原单核对查出最早受理首测 ${c.originalDepthText}（样点记录#${c.originalSampleId}），保留为首测依据`)
  }
  if (c.adoptedDepthText) {
    const signer = c.signer || c.reviewer || '复核人'
    parts.push(`签收复量后在原编号 ${c.pointCode} 下正式采用 ${c.adoptedDepthText}（样点记录#${c.remeasureSampleId}，签收：${signer}）`)
  }
  if (c.materials.length) {
    parts.push(`未采用深度已作为复核材料 ${c.materials.length} 份处理，未另登样点编号`)
  }
  if (c.supplementCode) {
    parts.push(`按正式采用深度 ${c.adoptedDepthText ?? ''} 对照 ${SUPPLEMENT_DEPTH_THRESHOLD_CM} 厘米阈值，已在原 ${c.pointCode} 下开出补采安排 ${c.supplementCode}`)
  }
  return parts.join('；') + '。'
}

/** 把核对结论写进日志复核模块的一条记录（按记录编号=样点编号 幂等更新）。 */
function upsertReviewRow(c: DepthReviewCase): number {
  const meta = moduleMeta('review')
  const rows = listRows('review')
  const existing = rows.find((row) => String(row['记录编号'] ?? '').trim() === c.pointCode)
  const summary = buildSummary(c)
  const materialText = c.materials
    .map((m) => `${m.depthText}${m.sourceSampleId ? `(#${m.sourceSampleId})` : ''}：${m.note || m.origin}`)
    .join(' | ')

  if (existing) {
    existing['复核人员'] = c.reviewer || String(existing['复核人员'] ?? '') || '复核人'
    existing['修订说明'] = summary
    existing['深度核对样点'] = c.pointCode
    existing['首测依据深度'] = c.originalDepthText ?? ''
    existing['正式采用深度'] = c.adoptedDepthText ?? c.remeasureDepthText ?? ''
    existing['复核材料'] = materialText
    existing['补采安排编号'] = c.supplementCode ?? ''
    saveRows('review', rows)
    c.reviewRowId = Number(existing.id)
    return Number(existing.id)
  }

  const id = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
  const row: EntryRow = {
    id,
    ...Object.fromEntries(
      meta.fields.map((field) => {
        if (field === '记录编号') return [field, c.pointCode]
        if (field === '复核人员') return [field, c.reviewer || '复核人']
        if (field === '修订说明') return [field, summary]
        if (field === '登记编号') return [field, `REVI-${c.pointCode}`]
        if (field === '负责人') return [field, c.reviewer || '复核人']
        if (field === '生效版本') return [field, 'depth-review-v1']
        return [field, '']
      }),
    ),
    深度核对样点: c.pointCode,
    首测依据深度: c.originalDepthText ?? '',
    正式采用深度: c.adoptedDepthText ?? c.remeasureDepthText ?? '',
    复核材料: materialText,
    补采安排编号: c.supplementCode ?? '',
    status: '待确认',
    pending: true,
    abnormal: false,
  }
  saveRows('review', [...rows, row])
  c.reviewRowId = id
  return id
}

export type CheckOriginalResult =
  | { ok: true; case: DepthReviewCase; original: EntryRow; message: string }
  | { ok: false; message: string }

/** 履行原单核对：查出同一 P7 最早受理的那次深度（首测）。 */
export function checkOriginalOrder(pointCode: string, reviewer?: string): CheckOriginalResult {
  const code = pointCode.trim()
  if (!code) return { ok: false, message: '请填写要核对的样点编号（例如 P7）' }
  const measurements = listPointMeasurements(code)
  if (measurements.length === 0) {
    return { ok: false, message: `未查到样点 ${code} 的任何已核验登记记录，无法履行原单核对` }
  }
  const original = measurements[0]
  const c = getOrCreateCase(code, reviewer)
  c.originalSampleId = Number(original.id)
  c.originalDepthText = String(original['采样深度'] ?? '')
  c.originalDepthCm = parseDepthCentimeters(c.originalDepthText) ?? undefined
  c.originalCheckedAt = nowIso()
  if (c.status === '核对中') c.status = '原单已核对'
  c.updatedAt = nowIso()
  upsertReviewRow(c)
  saveDepthCase(c)
  return {
    ok: true,
    case: c,
    original,
    message: `履行原单核对完成：${code} 最早受理的是 ${c.originalDepthText}（登记记录 #${original.id}，当前状态「${original.status}」），已作为首测依据`,
  }
}

export type MaterialInput = {
  depthText?: string
  note?: string
  origin?: string
  sourceSampleId?: number
}

/** 把一个未采用的深度作为复核材料挂到案例上；绝不创建新的样点/P7 记录。 */
export function addReviewMaterial(
  pointCode: string,
  input: MaterialInput,
  reviewer?: string,
): { ok: boolean; message: string; material?: ReviewMaterial } {
  const code = pointCode.trim()
  if (!code) return { ok: false, message: '请填写要核对的样点编号（例如 P7）' }
  const c = getOrCreateCase(code, reviewer)

  let depthText = (input.depthText ?? '').trim()
  let sourceSampleId = input.sourceSampleId
  if (sourceSampleId !== undefined) {
    const source = listPointMeasurements(code).find((row) => Number(row.id) === Number(sourceSampleId))
    if (!source) return { ok: false, message: '选择的深度记录不在该样点的已核验记录中，不能作为复核材料' }
    depthText = String(source['采样深度'] ?? depthText)
  }
  if (!depthText) return { ok: false, message: '请填写要作为复核材料的未采用深度' }

  const material: ReviewMaterial = {
    id: `MAT-${code}-${c.materials.length + 1}-${Date.now() % 1000000}`,
    depthText,
    sourceSampleId,
    note: input.note?.trim() || '未采用深度，作为复核材料留存',
    origin: input.origin?.trim() || (sourceSampleId ? '已登记测量（未采用）' : '复核现场材料'),
    at: nowIso(),
  }
  c.materials.push(material)
  c.updatedAt = nowIso()
  upsertReviewRow(c)
  saveDepthCase(c)
  return {
    ok: true,
    material,
    message: `已将未采用深度 ${depthText} 作为复核材料处理（${material.id}）；没有另登成新的 ${code}`,
  }
}

function linkPathOf(rows: EntryRow[], adopted: EntryRow): string {
  const direct = String(adopted['关联路径编号'] ?? '').trim()
  if (direct) return direct
  const withLink = rows.find((row) => String(row['关联路径编号'] ?? '').trim())
  return withLink ? String(withLink['关联路径编号']) : ''
}

/** 幂等开出补采安排：同一原 P7 最多一条。 */
function ensureResupply(
  c: DepthReviewCase,
  adopted: EntryRow,
): { arrangement: ResupplyArrangement | null; created: boolean } {
  const verdict = judgeSupplement(c.adoptedDepthText ?? String(adopted['采样深度'] ?? ''))
  if (!verdict.needSupplement || verdict.cm === null) return { arrangement: null, created: false }

  const all = readSlice<ResupplyArrangement[]>('resupply', [])
  const code = c.pointCode
  const codeNo = supplementCode(code)
  const existing = all.find((item) => item['样点编号'] === code || item['补采编号'] === codeNo)
  if (existing) {
    c.supplementCode = String(existing['补采编号'])
    c.supplementCreatedAt = existing['开出时刻']
    return { arrangement: existing, created: false }
  }

  const id = Math.max(0, ...all.map((item) => Number(item.id) || 0)) + 1
  const arrangement: ResupplyArrangement = {
    id,
    补采编号: codeNo,
    样点编号: code,
    关联路径编号: linkPathOf(listPointMeasurements(code), adopted),
    采用深度: c.adoptedDepthText ?? String(adopted['采样深度'] ?? ''),
    采用深度厘米: verdict.cm,
    判定阈值厘米: SUPPLEMENT_DEPTH_THRESHOLD_CM,
    判定结论: verdict.reason,
    补采要求: `在原 ${code} 样点下按原路径补采，补采深度应达到 ${SUPPLEMENT_DEPTH_THRESHOLD_CM} 厘米以上`,
    安排状态: '已开出',
    来源复核案例: `depth-review:${code}`,
    开出时刻: nowIso(),
    status: '已开出',
    pending: false,
    abnormal: false,
  }
  writeSlice('resupply', [...all, arrangement])
  c.supplementCode = codeNo
  c.supplementCreatedAt = arrangement.开出时刻
  return { arrangement, created: true }
}

export type SignResult =
  | {
      ok: true
      case: DepthReviewCase
      adopted: EntryRow
      original: EntryRow
      arrangement: ResupplyArrangement | null
      created: boolean
      message: string
    }
  | { ok: false; message: string }

/** 签收复量：在原 P7 编号下采用指定的复量深度，保留首测依据，并触发补采判定。 */
export function signRemeasure(
  pointCode: string,
  options: { signer?: string; adoptSampleId?: number } = {},
): SignResult {
  const code = pointCode.trim()
  if (!code) return { ok: false, message: '请填写要核对的样点编号（例如 P7）' }
  const measurements = listPointMeasurements(code)
  if (measurements.length === 0) {
    return { ok: false, message: `未查到样点 ${code} 的已核验登记记录，不能签收复量` }
  }

  const original = measurements[0]
  const adopted =
    options.adoptSampleId !== undefined
      ? measurements.find((row) => Number(row.id) === Number(options.adoptSampleId))
      : measurements[measurements.length - 1]
  if (!adopted) return { ok: false, message: '指定的复量记录不存在或未通过字段核验' }

  const c = getOrCreateCase(code, options.signer)
  c.originalSampleId = Number(original.id)
  c.originalDepthText = String(original['采样深度'] ?? '')
  c.originalDepthCm = parseDepthCentimeters(c.originalDepthText) ?? undefined
  c.originalCheckedAt = c.originalCheckedAt || nowIso()

  c.remeasureSampleId = Number(adopted.id)
  c.remeasureDepthText = String(adopted['采样深度'] ?? '')
  c.remeasureDepthCm = parseDepthCentimeters(c.remeasureDepthText) ?? undefined
  c.adoptedDepthText = c.remeasureDepthText
  c.adoptedDepthCm = c.remeasureDepthCm
  c.signer = options.signer?.trim() || c.reviewer || '复核人'
  c.signedAt = nowIso()
  c.status = '复量已签收'
  c.updatedAt = nowIso()

  // 回写样点记录的核对角色：首测保留为依据，复量标记为正式采用。
  const sampleRows = listRows('sample')
  for (const row of sampleRows) {
    if (String(row['样点编号'] ?? '').trim() !== code) continue
    const rid = Number(row.id)
    if (rid === Number(original.id)) {
      row['深度核对角色'] = '首测'
      row['复核采用状态'] = '首测依据'
    } else if (rid === Number(adopted.id)) {
      row['深度核对角色'] = '复量'
      row['复核采用状态'] = '正式采用'
      row['采用签收人'] = c.signer
      row['采用时间'] = c.signedAt
    } else {
      row['深度核对角色'] = '复测候选'
    }
  }
  saveRows('sample', sampleRows)

  const supply = ensureResupply(c, adopted)
  const arrangement = supply.arrangement
  upsertReviewRow(c)
  saveDepthCase(c)

  const verdict = judgeSupplement(c.adoptedDepthText ?? '')
  let message = `已签收复量：在原编号 ${code} 下正式采用 ${c.adoptedDepthText}（记录 #${adopted.id}），最早受理的 ${c.originalDepthText}（#${original.id}）保留为首测依据`
  if (arrangement) {
    message += verdict.needSupplement
      ? `；采用深度 ${verdict.cm} 厘米未达 ${SUPPLEMENT_DEPTH_THRESHOLD_CM} 厘米，${supply.created ? '已' : '已存在'}在原 ${code} 下开出补采安排 ${arrangement['补采编号']}`
      : `；采用深度已达 ${SUPPLEMENT_DEPTH_THRESHOLD_CM} 厘米，无需补采`
  }
  return { ok: true, case: c, adopted, original, arrangement, created: supply.created, message }
}

export function listResupply(): ResupplyArrangement[] {
  return readSlice<ResupplyArrangement[]>('resupply', [])
}
