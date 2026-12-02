import { MODULES, moduleMeta } from '@/data/modules'
import { domainFor } from '@/domain'

/**
 * 登记字段契约（按需加载）。
 *
 * 每个业务模块一份契约，描述登记表单的字段顺序、必填项与字段类型。
 * 契约通过 `public/contracts/<key>.json` 在打开登记弹窗时按需拉取，
 * 弹窗实例只绑定本次加载到的那一份契约，模块切换后旧契约的迟到响应
 * 永远不会校验新模块的表单。
 */

export type ContractFieldKind = 'text' | 'depth-cm' | 'number' | 'longtext'

export interface ContractFieldSpec {
  /** 字段名，与 modules.ts 中 meta.fields 的顺序和文案完全一致（CSV 列契约）。 */
  name: string
  required: boolean
  kind: ContractFieldKind
  placeholder?: string
  maxLength?: number
}

export interface LinkContract {
  /** 表单内的关联控件名（仅用于登记交互，不进入 CSV 列）。 */
  testId: string
  label: string
  /** 写入行数据的额外键。 */
  extraKey: string
  placeholder: string
  description: string
}

export interface DepthRule {
  field: string
  unit: 'cm'
  /** 补采判定阈值：正式采用深度小于该值时需要补采。 */
  thresholdCm: number
  supplementCodePrefix: string
}

export interface RegistrationContract {
  schema: 'field-contract/v1'
  key: string
  name: string
  entity: string
  version: string
  fields: ContractFieldSpec[]
  requiredFields: string[]
  /** 采样标记：按路径编号关联已确认观察点位。 */
  link?: LinkContract
  /** 采样深度规则与补采阈值。 */
  depthRule?: DepthRule
}

export const CONTRACT_REVISION = '2026.12.02-r1'

function kindOf(field: string): ContractFieldKind {
  if (field === '采样深度') return 'depth-cm'
  if (field === '附注' || field === '修订说明') return 'longtext'
  if (field === '个体数量' || field === '路段长度' || field === '电量记录') return 'number'
  return 'text'
}

function placeholderFor(field: string): string | undefined {
  if (field === '采样深度') return '例如：22厘米'
  if (field === '路径编号') return '例如：北坡-07'
  if (field === '样点编号') return '例如：P7'
  if (field === '附注') return '可留空，留空按原空值处理'
  return undefined
}

/** 模块级契约增强（只描述跨模块关联与深度规则，不改 canonical 字段顺序）。 */
const CONTRACT_ENHANCEMENTS: Record<string, Partial<Pick<RegistrationContract, 'link' | 'depthRule'>>> = {
  sample: {
    link: {
      testId: 'create-关联路径编号',
      label: '关联点位路径编号',
      extraKey: '关联路径编号',
      placeholder: '输入已确认点位的路径编号，例如：北坡-07',
      description: '按路径编号精确关联本次已确认的观察点位；同名点位不会被误关联。',
    },
    depthRule: {
      field: '采样深度',
      unit: 'cm',
      thresholdCm: 20,
      supplementCodePrefix: 'BC-P7',
    },
  },
}

export function buildContract(key: string): RegistrationContract {
  const meta = moduleMeta(key)
  const domain = domainFor(key)
  const required = new Set(domain.REQUIRED_FIELDS)
  const fields: ContractFieldSpec[] = meta.fields.map((name) => ({
    name,
    required: required.has(name),
    kind: kindOf(name),
    placeholder: placeholderFor(name),
    maxLength: name === '附注' || name === '修订说明' ? 1000 : 120,
  }))
  return {
    schema: 'field-contract/v1',
    key,
    name: meta.name,
    entity: meta.entity,
    version: CONTRACT_REVISION,
    fields,
    requiredFields: meta.fields.filter((name) => required.has(name)),
    ...CONTRACT_ENHANCEMENTS[key],
  }
}

export const ALL_CONTRACTS: RegistrationContract[] = MODULES.map((meta) => buildContract(meta.key))

export function isRegistrationContract(value: unknown): value is RegistrationContract {
  if (!value || typeof value !== 'object') return false
  const c = value as Partial<RegistrationContract>
  return (
    c.schema === 'field-contract/v1' &&
    typeof c.key === 'string' &&
    typeof c.version === 'string' &&
    Array.isArray(c.fields) &&
    c.fields.every((f) => f && typeof f.name === 'string' && typeof f.kind === 'string')
  )
}
