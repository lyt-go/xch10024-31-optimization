import * as localService from '@/api/local-service'
import { contractControl, loadRegistrationContract } from '@/api/contract-service'
import * as workflow from '@/api/review-workflow'
import { storageKey } from '@/data/local-store'

/**
 * 供本地自动化核验/外部脚本使用的只读+动作桥（不改变业务规则）。
 * 常规用户流程全部走界面；这里只是把同一套服务函数暴露到 window。
 */
export function installFieldNotebookApi(): void {
  if (typeof window === 'undefined') return
  const api = {
    app: 'field-notebook',
    version: 'scenario-1',
    storageKey: storageKey(),
    contracts: {
      load: loadRegistrationContract,
      control: contractControl,
    },
    service: localService,
    review: workflow,
    state() {
      const raw = window.localStorage.getItem(storageKey())
      return raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
    },
    resetStorage() {
      window.localStorage.removeItem(storageKey())
      window.location.reload()
    },
  }
  ;(window as unknown as Record<string, unknown>).__FIELD_NOTEBOOK__ = api
}
