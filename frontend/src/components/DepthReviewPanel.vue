<template>
  <section class="scenario-panel review-panel" data-testid="depth-review-panel" aria-label="P7 深度核对">
    <header class="panel-head">
      <div>
        <h3>样点深度核对（日志复核办理）</h3>
        <p class="panel-desc">
          同一原编号下的首测与复量分别核对：履行原单核对查出最早受理深度；未采用深度可作为复核材料留存；
          签收复量时在原编号下采用复量深度并保留首测依据。复核只读取已通过字段核验并落盘的登记记录。
        </p>
      </div>
    </header>

    <form class="review-form" @submit.prevent="query">
      <label class="review-field">
        <span>样点编号</span>
        <input v-model="code" data-testid="depth-point-code" placeholder="例如：P7" autocomplete="off" />
      </label>
      <label class="review-field">
        <span>复核人员</span>
        <input v-model="reviewer" data-testid="depth-reviewer" placeholder="例如：复核人" autocomplete="off" />
      </label>
      <button class="btn" type="submit" data-testid="depth-query">查询深度记录</button>
      <button class="btn" type="button" data-testid="depth-check-original" @click="checkOriginal">
        履行原单核对
      </button>
      <button class="btn primary" type="button" data-testid="depth-sign-remeasure" @click="signLatest">
        签收复量（采用最新复量）
      </button>
    </form>

    <p v-if="message" class="panel-message" :class="messageKind" data-testid="depth-review-message" role="status">
      {{ message }}
    </p>

    <div v-if="caseData" class="case-summary" data-testid="depth-case-summary">
      <span class="badge" :data-status="caseData.status">{{ caseData.status }}</span>
      <span v-if="caseData.originalDepthText" data-testid="summary-original">
        首测依据：{{ caseData.originalDepthText }}（#{{ caseData.originalSampleId }}，最早受理）
      </span>
      <span v-if="caseData.adoptedDepthText" data-testid="summary-adopted">
        正式采用：{{ caseData.adoptedDepthText }}（#{{ caseData.remeasureSampleId }}，签收：{{ caseData.signer }}）
      </span>
      <span v-if="caseData.supplementCode" data-testid="summary-supplement">
        补采安排：{{ caseData.supplementCode }}
      </span>
    </div>

    <div v-if="queried" class="depth-records">
      <h4>该样点已核验的深度记录（{{ measurements.length }}）</h4>
      <p v-if="!measurements.length" class="panel-empty" data-testid="depth-measurements-empty">
        还没有查到该样点通过字段核验的登记记录。规则加载失败页面里未提交的填写内容不会出现在这里。
      </p>
      <table v-else class="data-table">
        <thead>
          <tr>
            <th>记录#</th>
            <th>采样深度</th>
            <th>采样方法</th>
            <th>登记状态</th>
            <th>核对角色</th>
            <th>复核操作</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="(row, index) in measurements"
            :key="String(row.id)"
            :data-testid="`depth-measurement-${row.id}`"
          >
            <td>{{ row.id }}<span v-if="index === 0" class="tag-first">最早受理</span></td>
            <td data-testid="`depth-value-${row.id}`">{{ row['采样深度'] }}</td>
            <td>{{ row['采样方法'] ?? '—' }}</td>
            <td>{{ row.status }}</td>
            <td>{{ String(row['复核采用状态'] ?? (index === 0 ? '首测候选' : '复量候选')) }}</td>
            <td class="row-actions">
              <button
                class="link"
                type="button"
                :data-testid="`depth-material-${row.id}`"
                @click="attachRowMaterial(row)"
              >
                作为复核材料
              </button>
              <button
                class="link primary-link"
                type="button"
                :data-testid="`depth-adopt-${row.id}`"
                @click="signAdopt(row)"
              >
                签收并采用此深度
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="material-box">
      <h4>把未采用的深度登记为复核材料（不另登 P7）</h4>
      <div class="material-form">
        <input
          v-model="materialDepth"
          data-testid="depth-material-depth"
          placeholder="未采用深度，例如：20.5厘米"
        />
        <input
          v-model="materialNote"
          data-testid="depth-material-note"
          placeholder="材料说明（可留空）"
        />
        <button class="btn" type="button" data-testid="depth-add-material" @click="addFreeMaterial">
          加入复核材料
        </button>
      </div>
      <ul v-if="caseData && caseData.materials.length" class="material-list" data-testid="depth-material-list">
        <li v-for="material in caseData.materials" :key="material.id" :data-testid="`depth-material-item-${material.id}`">
          <strong>{{ material.depthText }}</strong>
          <span>{{ material.origin }} · {{ material.note }}</span>
        </li>
      </ul>
    </div>
  </section>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { STORE_CHANGED_EVENT } from '@/data/local-store'
import type { EntryRow } from '@/data/types'
import {
  addReviewMaterial,
  checkOriginalOrder,
  getDepthCase,
  listPointMeasurements,
  signRemeasure,
  type DepthReviewCase,
} from '@/api/review-workflow'

const code = ref('P7')
const reviewer = ref('复核人')
const measurements = ref<EntryRow[]>([])
const caseData = ref<DepthReviewCase | null>(null)
const queried = ref(false)
const message = ref('')
const messageKind = ref<'ok' | 'error'>('ok')
const materialDepth = ref('')
const materialNote = ref('')

function flash(text: string, kind: 'ok' | 'error' = 'ok') {
  message.value = text
  messageKind.value = kind
}

function refreshView() {
  const point = code.value.trim()
  if (!point) return
  measurements.value = listPointMeasurements(point)
  caseData.value = getDepthCase(point) ?? null
  queried.value = true
}

function query() {
  refreshView()
  if (!measurements.value.length) {
    flash(`未查到样点 ${code.value.trim()} 的已核验记录`, 'error')
  } else {
    flash(`已加载 ${code.value.trim()} 的 ${measurements.value.length} 条深度记录`)
  }
}

function checkOriginal() {
  const result = checkOriginalOrder(code.value, reviewer.value)
  if (result.ok) {
    flash(result.message)
    refreshView()
  } else {
    flash(result.message, 'error')
  }
}

function attachRowMaterial(row: EntryRow) {
  const result = addReviewMaterial(
    code.value,
    { sourceSampleId: Number(row.id), note: `记录 #${row.id} 的深度未被采用，作为复核材料` },
    reviewer.value,
  )
  flash(result.message, result.ok ? 'ok' : 'error')
  refreshView()
}

function addFreeMaterial() {
  const result = addReviewMaterial(
    code.value,
    { depthText: materialDepth.value, note: materialNote.value, origin: '复核现场录入材料' },
    reviewer.value,
  )
  if (result.ok) {
    materialDepth.value = ''
    materialNote.value = ''
    flash(result.message)
    refreshView()
  } else {
    flash(result.message, 'error')
  }
}

function signAdopt(row: EntryRow) {
  const result = signRemeasure(code.value, { signer: reviewer.value, adoptSampleId: Number(row.id) })
  if (result.ok) {
    flash(result.message)
    refreshView()
  } else {
    flash(result.message, 'error')
  }
}

function signLatest() {
  const result = signRemeasure(code.value, { signer: reviewer.value })
  if (result.ok) {
    flash(result.message)
    refreshView()
  } else {
    flash(result.message, 'error')
  }
}

function onStoreChange() {
  if (code.value.trim()) refreshView()
}

onMounted(() => {
  refreshView()
  window.addEventListener(STORE_CHANGED_EVENT, onStoreChange)
  window.addEventListener('storage', onStoreChange)
})

onUnmounted(() => {
  window.removeEventListener(STORE_CHANGED_EVENT, onStoreChange)
  window.removeEventListener('storage', onStoreChange)
})
</script>
