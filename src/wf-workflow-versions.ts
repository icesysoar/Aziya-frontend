/**
 * workflow-versions.ts — Pinia store: 工作流版本化（F6）
 * ============================================================================
 * 职责收敛 (S2.4)：把「版本快照 + localStorage 持久化」从 ui-store 抽出为独立
 * 单一职责 store。ui-store 以兼容门面暴露同名 API，调用方无需改动。
 *
 * 独立性：不依赖 ui-store；saveCurrentAsVersion 接收 nodes/edges 作为入参，
 * 由调用方（ui-store 门面）注入当前画布数据，保持纯数据操作可单测。
 * ============================================================================
 */

import { defineStore } from 'pinia'
import { ref } from 'vue'
import { createVersion } from './core-versioning.ts'
import { pushVersions } from './wf-catalog.ts'
const VERSIONS_KEY = 'openaziya:workflow-versions'

export const useWorkflowVersionsStore = defineStore('workflowVersions', () => {
  const versions = ref<any[]>([])

  function loadVersionsFromStorage() {
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(VERSIONS_KEY) : null
      versions.value = raw ? JSON.parse(raw) : []
    } catch {
      versions.value = []
    }
  }

  function persistVersions() {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(VERSIONS_KEY, JSON.stringify(versions.value))
      }
    } catch { /* 忽略持久化失败 */ }
    // ：localStorage 降离线兜底镜像，盘上（data/workflow-versions.json）为准 → 整表上盘
    void pushVersions(versions.value)
  }

  /** 把一份 nodes/edges 存为带版本的快照 */
  function saveCurrentAsVersion(nodes: any[], edges: any[], name?: string) {
    const snap = createVersion(name || `版本 ${versions.value.length + 1}`, nodes, edges)
    versions.value = [snap, ...versions.value]
    persistVersions()
    return snap
  }

  function listVersions() {
    return versions.value
  }

  function getVersion(id: string) {
    return versions.value.find((v) => v.id === id)
  }

  function deleteVersion(id: string) {
    versions.value = versions.value.filter((v) => v.id !== id)
    persistVersions()
  }

  loadVersionsFromStorage()

  return {
    versions,
    saveCurrentAsVersion,
    listVersions,
    getVersion,
    deleteVersion,
  }
})