<template>
  <section class="page" :data-module="meta.key">
    <header class="page-head">
      <div>
        <h2>{{ meta.name }}</h2>
        <p class="page-desc">{{ meta.desc }}</p>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-testid="open-create" type="button" @click="openCreate()">
          登记{{ meta.entity }}
        </button>
        <button class="btn" data-testid="export" type="button" @click="exportRows">
          导出{{ meta.name }}清单
        </button>
      </div>
    </header>

    <div class="stat-row">
      <article v-for="item in stats" :key="item.label" class="stat-card">
        <span class="stat-label">{{ item.label }}</span>
        <strong class="stat-value">{{ item.value }}</strong>
      </article>
    </div>

    <p class="status-legend">
      <span v-for="item in statusSummary" :key="item.status" class="legend-item">
        {{ item.status }}：{{ item.count }}
      </span>
    </p>

    <form class="filter-bar" @submit.prevent="reload">
      <label v-for="field in filterFields" :key="field" class="filter-item">
        <span>{{ field }}</span>
        <input v-model="filters[field]" :data-testid="`filter-${field}`" :placeholder="`按${field}检索`" />
      </label>
      <button class="btn" data-testid="query" type="submit">查询</button>
      <button class="btn ghost" data-testid="reset" type="button" @click="resetFilters">重置条件</button>
    </form>

    <div class="table-scroll"><table class="data-table">
      <thead>
        <tr>
          <th v-for="column in meta.fields" :key="column">{{ column }}</th>
          <th v-if="meta.key === 'sample'">关联点位</th>
          <th>当前状态</th>
          <th>可执行动作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="String(row.id)" :data-testid="`row-${row.id}`" :data-status="String(row.status)">
          <td v-for="column in meta.fields" :key="column">{{ row[column] ?? '—' }}</td>
          <td v-if="meta.key === 'sample'" :data-testid="`sample-link-${row.id}`">
            <template v-if="row['关联路径编号']">
              {{ row['关联点位名称'] || '已关联点位' }}
              <span class="link-path">（{{ row['关联路径编号'] }}<template v-if="row['关联区域名称']"> / {{ row['关联区域名称'] }}</template>）</span>
            </template>
            <template v-else>—</template>
          </td>
          <td>{{ row.status }}</td>
          <td class="row-actions">
            <button
              class="link"
              type="button"
              :data-testid="`view-row-${row.id}`"
              @click="openDetail(row)"
            >
              查看
            </button>
            <button
              v-if="meta.key === 'site' && row.status === '已确认'"
              class="link"
              type="button"
              :data-testid="`site-to-sample-${row.id}`"
              @click="continueToSample(row)"
            >
              登记采样
            </button>
            <button
              v-for="action in meta.actions"
              :key="action"
              class="link"
              type="button"
              :data-testid="`action-${row.id}-${action}`"
              @click="runAction(action, row)"
            >
              {{ action }}
            </button>
          </td>
        </tr>
        <tr v-if="!rows.length">
          <td :colspan="meta.fields.length + extraColumnCount + 2" class="empty-state">
            暂无{{ meta.name }}数据，可先登记{{ meta.entity }}
          </td>
        </tr>
      </tbody>
    </table></div>

    <ResupplyPanel v-if="meta.key === 'sample'" />
    <DepthReviewPanel v-if="meta.key === 'review'" />

    <div v-if="showCreate" class="modal-backdrop" data-testid="create-modal">
      <form class="modal create-modal" novalidate @submit.prevent="submitCreate">
        <h3>登记{{ meta.entity }}</h3>

        <div
          class="contract-status"
          :data-testid="'contract-status'"
          :data-state="contractState"
          role="status"
        >
          <template v-if="contractState === 'loading'">
            <span class="contract-dot loading" />登记字段契约按需加载中…（本表单使用 {{ meta.name }} 自己的规则）
          </template>
          <template v-else-if="contractState === 'error'">
            <span class="contract-dot error" />登记规则加载失败：{{ contractError }}
            <button class="btn small" type="button" data-testid="contract-retry" @click="retryContract">
              重新加载规则
            </button>
          </template>
          <template v-else-if="contractState === 'ready' && contract">
            <span class="contract-dot ok" />登记字段契约已核验（{{ contract.version }}），字段顺序：{{ contract.fields.map((f) => f.name).join(' / ') }}
          </template>
          <template v-else>尚未加载登记字段契约</template>
        </div>

        <div v-if="formError" class="form-error" data-testid="create-error" role="alert">{{ formError }}</div>

        <label v-for="field in meta.fields" :key="field" class="create-field">
          <span>
            {{ field }}
            <em v-if="requiredFields.includes(field)" class="required-mark">*必填</em>
          </span>
          <input
            v-model="createValues[field]"
            :data-testid="`create-${field}`"
            :placeholder="contractFieldPlaceholder(field)"
            :maxlength="field === '附注' ? 1000 : 120"
            :aria-invalid="Boolean(fieldErrors[field])"
          />
          <small v-if="fieldErrors[field]" class="field-error" :data-testid="`field-error-${field}`">
            {{ fieldErrors[field] }}
          </small>
        </label>

        <div v-if="meta.key === 'sample'" class="create-field link-field">
          <span>
            关联点位路径编号
            <em class="optional-mark">按路径精确关联已确认点位</em>
          </span>
          <input
            v-model="linkPath"
            data-testid="create-关联路径编号"
            list="confirmed-site-paths"
            placeholder="例如：北坡-07"
            autocomplete="off"
          />
          <datalist id="confirmed-site-paths">
            <option
              v-for="site in confirmedSites"
              :key="String(site.id)"
              :value="String(site['路径编号'] ?? '')"
            >
              {{ site['点位名称'] }} / {{ site['区域名称'] }}
            </option>
          </datalist>
          <small
            v-if="linkHint"
            class="link-hint"
            :data-testid="'link-status'"
            :data-state="linkHint.ok ? 'ok' : 'error'"
          >
            {{ linkHint.text }}
          </small>
        </div>

        <div class="page-actions">
          <button class="btn" type="button" data-testid="cancel-create" @click="closeCreate">取消</button>
          <button
            class="btn primary"
            data-testid="submit-create"
            type="submit"
            :disabled="creating || contractState !== 'ready'"
          >
            {{ creating ? '提交中…' : contractState === 'ready' ? '确认登记' : '规则核验后可提交' }}
          </button>
        </div>
      </form>
    </div>

    <div v-if="detailRow" class="modal-backdrop" data-testid="row-detail" @click.self="closeDetail">
      <div class="modal detail-modal">
        <h3>{{ meta.entity }}详情 · 记录 #{{ detailRow.id }}</h3>
        <dl class="detail-list">
          <div v-for="field in meta.fields" :key="field" class="detail-row">
            <dt>{{ field }}</dt>
            <dd :data-testid="`detail-field-${field}`">{{ detailRow[field] ?? '' }}</dd>
          </div>
          <div class="detail-row">
            <dt>当前状态</dt>
            <dd data-testid="detail-field-status">{{ detailRow.status }}</dd>
          </div>
        </dl>
        <label class="create-field">
          <span>附注（历史空值保持为空，可补充后保存）</span>
          <textarea
            v-model="detailNote"
            data-testid="detail-note-input"
            rows="3"
            maxlength="1000"
            placeholder="未填写附注的历史行这里为空"
          ></textarea>
        </label>
        <p v-if="detailMessage" class="panel-message ok" data-testid="detail-message">{{ detailMessage }}</p>
        <div class="page-actions">
          <button class="btn" type="button" data-testid="close-detail" @click="closeDetail">关闭</button>
          <button class="btn primary" type="button" data-testid="save-detail-note" @click="saveDetailNote">
            保存附注
          </button>
        </div>
      </div>
    </div>

    <footer class="page-foot">
      <span>共 {{ total }} 条{{ meta.name }}记录</span>
      <span v-if="successMessage" class="success-text" data-testid="page-success">{{ successMessage }}</span>
      <span v-if="errorMessage" class="error-text" data-testid="page-error">{{ errorMessage }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import {
  createEntry,
  downloadEntries,
  listEntries,
  listConfirmedSites,
  moduleMeta,
  resolveSiteLink,
  runAction as applyAction,
  updateEntry,
} from '@/api/local-service'
import {
  loadRegistrationContract,
  validateWithContract,
  parseDepthCentimeters,
} from '@/api/contract-service'
import type { RegistrationContract } from '@/data/contracts'
import { STORE_CHANGED_EVENT } from '@/data/local-store'
import type { EntryRow } from '@/data/types'
import ResupplyPanel from '@/components/ResupplyPanel.vue'
import DepthReviewPanel from '@/components/DepthReviewPanel.vue'

const props = defineProps<{ moduleKey: string }>()
const route = useRoute()
const router = useRouter()
const meta = moduleMeta(props.moduleKey)

const rows = ref<EntryRow[]>([])
const total = ref(0)
const errorMessage = ref('')
const successMessage = ref('')
const filters = ref<Record<string, string>>({})
const filterFields = meta.fields.slice(0, 3)
const extraColumnCount = meta.key === 'sample' ? 1 : 0

const showCreate = ref(false)
const creating = ref(false)
const createValues = ref<Record<string, string>>({})
const formError = ref('')
const fieldErrors = ref<Record<string, string>>({})
const linkPath = ref('')
const confirmedSites = ref<EntryRow[]>([])
const storeTick = ref(0)

// 每个弹窗会话持有自己的契约与加载令牌；模块切换/关闭后迟到的响应一律丢弃。
const contractState = ref<'idle' | 'loading' | 'ready' | 'error'>('idle')
const contract = ref<RegistrationContract | null>(null)
const contractError = ref('')
let contractSession = 0
let disposed = false

const detailRow = ref<EntryRow | null>(null)
const detailNote = ref('')
const detailMessage = ref('')

const stats = computed(() => [
  { label: meta.metrics[0], value: total.value },
  { label: meta.metrics[1], value: rows.value.filter((row) => row.status === meta.statuses[1]).length },
  {
    label: meta.metrics[2],
    value: rows.value.filter((row) => row.status === (meta.statuses.includes('已确认') ? '已确认' : meta.statuses[meta.statuses.length - 1])).length,
  },
])
const statusSummary = computed(() =>
  meta.statuses.map((status) => ({
    status,
    count: rows.value.filter((row) => String(row.status) === status).length,
  })),
)
const requiredFields = computed(() => contract.value?.requiredFields ?? meta.fields.slice(0, 3))

const linkHint = computed<{ ok: boolean; text: string } | null>(() => {
  void storeTick.value
  const path = linkPath.value.trim()
  if (!path) return null
  const resolution = resolveSiteLink(path)
  if (resolution.ok) {
    const site = resolution.site
    return {
      ok: true,
      text: `将精确关联到本次已确认点位：${String(site['点位名称'] ?? '')} / ${String(site['区域名称'] ?? '')} / ${path}（记录 #${site.id}）；同名点位不会误关联`,
    }
  }
  return { ok: false, text: resolution.message }
})

function contractFieldPlaceholder(field: string): string {
  const spec = contract.value?.fields.find((item) => item.name === field)
  return spec?.placeholder ?? ''
}

function resetFilters() {
  filters.value = {}
  void reload()
}

async function exportRows() {
  errorMessage.value = ''
  try {
    await downloadEntries(meta.key, filters.value)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '导出失败'
  }
}

function refreshConfirmedSites() {
  confirmedSites.value = listConfirmedSites()
}

async function loadContractForSession(session: number) {
  contractState.value = 'loading'
  contractError.value = ''
  try {
    const loaded = await loadRegistrationContract(meta.key)
    // 旧会话（重试/关闭/切模块后组件销毁）的响应不得覆盖当前表单契约。
    if (disposed || session !== contractSession) return
    contract.value = loaded
    contractState.value = 'ready'
  } catch (error) {
    if (disposed || session !== contractSession) return
    contract.value = null
    contractError.value = error instanceof Error ? error.message : '登记规则加载失败'
    contractState.value = 'error'
  }
}

function openCreate(presetLink = '') {
  createValues.value = Object.fromEntries(meta.fields.map((field) => [field, '']))
  fieldErrors.value = {}
  formError.value = ''
  errorMessage.value = ''
  successMessage.value = ''
  linkPath.value = presetLink
  refreshConfirmedSites()
  showCreate.value = true
  contract.value = null
  contractError.value = ''
  const session = ++contractSession
  void loadContractForSession(session)
}

function closeCreate() {
  showCreate.value = false
  contractSession += 1
  formError.value = ''
  fieldErrors.value = {}
}

function retryContract() {
  const session = ++contractSession
  // 注意：不重置 createValues / linkPath，已填内容原样保留。
  void loadContractForSession(session)
}

function continueToSample(row: EntryRow) {
  void router.push({
    path: '/sample',
    query: { linkPath: String(row['路径编号'] ?? ''), siteId: String(row.id) },
  })
}

function openDetail(row: EntryRow) {
  detailRow.value = row
  detailNote.value = String(row['附注'] ?? '')
  detailMessage.value = ''
}

function closeDetail() {
  detailRow.value = null
  detailMessage.value = ''
}

function saveDetailNote() {
  if (!detailRow.value) return
  const result = updateEntry(meta.key, Number(detailRow.value.id), { 附注: detailNote.value })
  if (!result.ok) {
    detailMessage.value = result.message
    return
  }
  detailMessage.value = '附注已按当前值保存（空值仍为空）'
  detailRow.value = { ...detailRow.value, 附注: detailNote.value }
  void reload()
}

async function submitCreate() {
  if (creating.value) return
  if (contractState.value !== 'ready' || !contract.value) {
    formError.value = '登记字段契约尚未核验完成：请等待规则加载，或点击「重新加载规则」后再提交；未核验的记录不能登记。'
    return
  }
  creating.value = true
  formError.value = ''
  errorMessage.value = ''
  try {
    const errors = validateWithContract(contract.value, createValues.value)
    fieldErrors.value = errors
    const missing = contract.value.requiredFields.filter((field) => !createValues.value[field]?.trim())
    if (missing.length > 0) {
      formError.value = `缺少必填字段：${missing.join('、')}`
      return
    }
    if (Object.keys(errors).length > 0) {
      formError.value = '表单存在未通过字段核验的内容，请按字段提示修正后再提交。'
      return
    }

    const extras: Record<string, string | number | boolean> = {
      字段核验: '通过',
      契约版本: contract.value.version,
    }

    if (meta.key === 'sample') {
      const path = linkPath.value.trim()
      if (path) {
        const resolution = resolveSiteLink(path)
        if (!resolution.ok) {
          formError.value = `点位关联失败：${resolution.message}`
          return
        }
        const site = resolution.site
        extras['关联路径编号'] = String(site['路径编号'] ?? path)
        extras['关联点位id'] = Number(site.id)
        extras['关联点位名称'] = String(site['点位名称'] ?? '')
        extras['关联区域名称'] = String(site['区域名称'] ?? '')
      }
      const cm = parseDepthCentimeters(createValues.value['采样深度'] ?? '')
      if (cm !== null) extras['深度厘米'] = cm
    }

    const result = createEntry(meta.key, createValues.value, { contract: contract.value, extras })
    if (!result.ok) {
      formError.value = result.message
      return
    }
    successMessage.value = result.message
    showCreate.value = false
    contractSession += 1
    await reload()
  } catch (error) {
    formError.value = error instanceof Error ? error.message : '登记失败'
  } finally {
    creating.value = false
  }
}

async function runAction(action: string, row: EntryRow) {
  errorMessage.value = ''
  try {
    const result = applyAction(meta.key, Number(row.id), action)
    if (!result.ok) throw new Error(result.message)
    successMessage.value = result.message
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '操作失败'
  }
}

let requestNumber = 0
async function reload() {
  const current = ++requestNumber
  errorMessage.value = ''
  try {
    const payload = await listEntries(meta.key, filters.value)
    if (current !== requestNumber || disposed) return
    rows.value = payload.items
    total.value = payload.total
  } catch (error) {
    if (current === requestNumber && !disposed) {
      errorMessage.value = error instanceof Error ? error.message : '业务列表读取失败'
    }
  }
}

function handleStoreChange() {
  storeTick.value += 1
  refreshConfirmedSites()
  void reload()
}

onMounted(() => {
  void reload()
  refreshConfirmedSites()
  window.addEventListener(STORE_CHANGED_EVENT, handleStoreChange)
  window.addEventListener('storage', handleStoreChange)
  // 从已确认点位的「登记采样」跳入时，带着北坡路径编号直接打开原表单。
  const preset = typeof route.query.linkPath === 'string' ? route.query.linkPath : ''
  if (preset) openCreate(preset)
})

onUnmounted(() => {
  disposed = true
  contractSession += 1
  window.removeEventListener(STORE_CHANGED_EVENT, handleStoreChange)
  window.removeEventListener('storage', handleStoreChange)
})
</script>
