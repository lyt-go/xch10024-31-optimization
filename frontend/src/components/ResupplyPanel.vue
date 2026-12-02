<template>
  <section class="scenario-panel" data-testid="resupply-panel" aria-label="补采安排">
    <header class="panel-head">
      <div>
        <h3>补采安排（按正式采用深度判定）</h3>
        <p class="panel-desc">
          采样标记在日志复核签收复量后，以正式采用深度对照 20 厘米阈值；不足 20 厘米时在原样点编号下幂等开出一条补采安排。
        </p>
      </div>
      <button class="btn" type="button" data-testid="resupply-refresh" @click="refresh">刷新安排</button>
    </header>

    <table v-if="arrangements.length" class="data-table resupply-table">
      <thead>
        <tr>
          <th>补采编号</th>
          <th>原样点编号</th>
          <th>关联路径编号</th>
          <th>正式采用深度</th>
          <th>判定阈值</th>
          <th>判定结论</th>
          <th>安排状态</th>
          <th>开出时刻</th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="item in arrangements"
          :key="String(item['补采编号'])"
          :data-testid="`resupply-row-${item['样点编号']}`"
          :data-code="String(item['样点编号'])"
        >
          <td>{{ item['补采编号'] }}</td>
          <td><strong>{{ item['样点编号'] }}</strong></td>
          <td>{{ item['关联路径编号'] || '—' }}</td>
          <td>{{ item['采用深度'] }}（{{ item['采用深度厘米'] }}厘米）</td>
          <td>{{ item['判定阈值厘米'] }}厘米</td>
          <td>{{ item['判定结论'] }}</td>
          <td><span class="badge badge-ok">{{ item['安排状态'] }}</span></td>
          <td>{{ formatTime(String(item['开出时刻'])) }}</td>
        </tr>
      </tbody>
    </table>
    <p v-else class="panel-empty" data-testid="resupply-empty">
      暂无补采安排：完成 P7 深度核对并签收复量后，这里会按正式采用深度自动开出。
    </p>
    <p v-if="message" class="panel-message" data-testid="resupply-message">{{ message }}</p>
  </section>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { STORE_CHANGED_EVENT } from '@/data/local-store'
import { listResupply, type ResupplyArrangement } from '@/api/review-workflow'

const arrangements = ref<ResupplyArrangement[]>([])
const message = ref('')

function formatTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString('zh-CN', { hour12: false })
}

function refresh() {
  arrangements.value = listResupply().sort((a, b) => Number(a.id) - Number(b.id))
}

function onStoreChange() {
  refresh()
}

onMounted(() => {
  refresh()
  window.addEventListener(STORE_CHANGED_EVENT, onStoreChange)
  window.addEventListener('storage', onStoreChange)
})

onUnmounted(() => {
  window.removeEventListener(STORE_CHANGED_EVENT, onStoreChange)
  window.removeEventListener('storage', onStoreChange)
})

defineExpose({ refresh })
</script>
