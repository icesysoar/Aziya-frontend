// @ts-nocheck
// T5 路由分片（技能/经验/会话目标/供应商测活/界面镜像分发）：自 src/sys-server.ts 按职责拆出，路由顺序/路径/方法/中间件/响应逐条不变
import { makeRouteSend } from './sys-server-route-shared.ts'

export function handleSysServerSettingsRoutes(ctx) {
  const { method, path, q, json, res, req, CUSTOM_TEMPLATES_FILE, GLOBAL_SKILL_ROOT, SESSIONS_ROOT, UI_STATE_FILE, USER_SETTINGS_FILE, WF_TABS_FILE, WF_VERSIONS_FILE, discoverProviderModels, evolution, globalModels, handleAgentStateRoutes, handleExperienceRoutes, handleMirrorRoutes, handleProviderProbeRoutes, handleSkillRoutes, mergeGlobalModels, mergeGlobalModelsSearch, persistGlobalModels, persistSkillState, providersStore, removeSkillRecord, skillRecords, skillState, skillViews, send: baseSend, routeState } = ctx
  const send = makeRouteSend(baseSend, routeState)
  const r = (() => {
  // ---------- 技能面板 + 基因库 (拆至 mock/routes-skills.ts) ----------
  if (handleSkillRoutes({ method, path, q, res, send, json, skillState, skillRecords: () => skillRecords, addSkillRecord: (rec) => skillRecords.push(rec), GLOBAL_SKILL_ROOT, skillViews, persistSkillState, removeSkillRecord })) return true

  // ---------- 经验库 / 候选基因 / 采纳（自进化环；起共用循环状态机，拆至 mock/routes-experience.ts） ----------；`leaseHeld` = 领任务那道闸（宪法 §2.14）要的**唯一**新增依赖：查「这个人此刻持没持有；未过期的接管约」。刻意复用 `takeovers.isTaken()`（读时顺带判过期），不另写一份；「租约有效吗」的判据（§0 硬规则 2）。fail-closed：闭包恒答 boolean，读时抛错也答 false；人生台账（/ M2）：收益流水 + 学习时长 + 五指标概览；判据在 life-ledger-store 一处；共享任务板：与任务台同一道闸、同一份「接管约」判据（不另写一份）
  if (handleExperienceRoutes({ method, path, res, send, json, evolution })) return true

  // ---------- 会话级「目标 / 计划」(Qoder CN 对齐；拆至 mock/routes-agent-state.ts) ----------；这一族**不过领任务那道闸**：它改的是单个会话的临时状态，不是项目任务账。理由写在文件头
  if (handleAgentStateRoutes({ method, path, q, res, send, json, SESSIONS_ROOT })) return true

  // ---------- 供应商测活 / 模型发现 / 全局模型偏好 (拆至 mock/routes-settings.ts, probeProvider 已提模块级) ----------
  if (handleProviderProbeRoutes({ method, path, res, send, json, providersStore, globalModels, discoverProviderModels, persistGlobalModels, mergeGlobalModels, mergeGlobalModelsSearch })) return true

  // ---------- 设置中枢 / 界面镜像 / 版本历史 / 模板 / wf-tabs (拆至 mock/routes-settings.ts) ----------
  if (handleMirrorRoutes({ method, path, res, send, json, USER_SETTINGS_FILE, UI_STATE_FILE, WF_VERSIONS_FILE, CUSTOM_TEMPLATES_FILE, WF_TABS_FILE })) return true

  })()
  return r !== undefined || routeState.handled
}
