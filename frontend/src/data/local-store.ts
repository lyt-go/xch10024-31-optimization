import { SEED_ROWS } from './seed'
import type { EntryRow } from './types'

// 本地持久化：数据放在 localStorage 里，刷新、关掉再打开都还在。
const STORAGE_KEY = 'field-notebook:entries'

/** 同页数据变更事件：写入后派发，工作台与场景面板据此刷新。 */
export const STORE_CHANGED_EVENT = 'field-notebook:store-changed'

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function seedBlob(): Record<string, EntryRow[]> {
  return clone(SEED_ROWS)
}

function readStorage(): Record<string, unknown> {
  const fallback = seedBlob() as Record<string, unknown>
  if (typeof window === 'undefined' || !window.localStorage) {
    return fallback
  }
  const raw = window.localStorage.getItem(STORAGE_KEY)
  if (!raw) {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(fallback))
    } catch {
      // 存储不可用时退化为内存种子，本次会话仍可操作。
    }
    return fallback
  }
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    // 种子模块始终作为缺省基底；场景扩展切片（depthReview/resupply）随解析结果保留。
    return { ...fallback, ...parsed }
  } catch {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(fallback))
    } catch {
      // ignore
    }
    return fallback
  }
}

function writeStorage(blob: Record<string, unknown>): void {
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(blob))
    window.dispatchEvent(new CustomEvent(STORE_CHANGED_EVENT, { detail: { key: STORAGE_KEY } }))
  }
}

/** 每次都以 localStorage 为最新真相，避免另一个标签页（甲/乙）写入后本页缓存陈旧、覆盖他人记录。 */
export function allRows(): Record<string, EntryRow[]> {
  return readStorage() as Record<string, EntryRow[]>
}

export function listRows(key: string): EntryRow[] {
  const rows = readStorage()[key]
  return Array.isArray(rows) ? (rows as EntryRow[]) : []
}

export function saveRows(key: string, rows: EntryRow[]): void {
  const blob = readStorage()
  blob[key] = rows
  writeStorage(blob)
}

/** 读取场景扩展切片（复核案例、补采安排等），不存在时返回兜底值。 */
export function readSlice<T>(key: string, fallback: T): T {
  const value = readStorage()[key]
  if (value === undefined || value === null) return clone(fallback)
  return value as T
}

export function writeSlice(key: string, value: unknown): void {
  const blob = readStorage()
  blob[key] = value
  writeStorage(blob)
}

export function resetRows(key: string): EntryRow[] {
  const rows = clone(SEED_ROWS[key] ?? [])
  saveRows(key, rows)
  return rows
}

export function storageKey(): string {
  return STORAGE_KEY
}
