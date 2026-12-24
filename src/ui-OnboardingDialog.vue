<script setup lang="ts">
/**
 * OnboardingDialog.vue — 首启引导向导（2026-10-24 吸收自 IcesyAgent desktop/src/react/onboarding/，精简三步）
 * ============================================================================
 * 吸收裁定：IcesyAgent 七步（Locale/Name/Provider/Model/Theme/Workspace/Tutorial）里，
 * Locale（Aziya 仅两种语言走既有设置）、Theme（设置里现成）、Workspace（工作区即安装目录）
 * 三步在 Aziya 是已有面板，不复刻；吸收其**骨架**：欢迎/称呼 → 连模型指引 → 完成，
 * 何时弹（首启检测）与「完成标记」两件判据在这里。
 *
 * 首启判据（两层，缺一不弹——老用户升级不被打扰）：
 *   ① localStorage 无 `openaziya.onboarding.v1` 完成标记；
 *   ② GET /api/user-profile 回来的 name 为空（填过称呼 = 用过，不弹）。
 * 完成标记唯一写口 = markDone()；后端不可达（fetch 失败）**不弹**（宁可漏一次首启，
 * 不在真用户面前弹错窗）。
 */
import { onMounted, ref } from 'vue'
import { buildConnectionConfig } from './core-connection-config.ts'
import { restFetch } from '../node-packages/net/core/net-rest.ts'
const FLAG = 'openaziya.onboarding.v1'
const visible = ref(false)
const step = ref(0)
const name = ref('')
const saving = ref(false)
const cfg = buildConnectionConfig()

onMounted(async () => {
  try {
    if (localStorage.getItem(FLAG)) return
    const d = (await restFetch(cfg, '/api/user-profile')) as { name?: string } | null
    if (d && String(d.name || '').trim()) { localStorage.setItem(FLAG, String(Date.now())); return }
    visible.value = true
  } catch { /* 后端不可达 → 不弹（宁可漏，不弹错） */ }
})

function markDone(): void {
  if (!localStorage.getItem(FLAG)) localStorage.setItem(FLAG, String(Date.now()))
  visible.value = false
}

async function saveName(): Promise<void> {
  const n = name.value.trim()
  if (!n || saving.value) { if (n) return; step.value = 1; return }
  saving.value = true
  try {
    const cur = (await restFetch(cfg, '/api/user-profile')) as { content?: string; yuan?: string } | null
    await restFetch(cfg, '/api/user-profile', {
      method: 'PUT',
      body: { name: n, content: String(cur?.content || ''), yuan: String(cur?.yuan || '🧑') },
    })
    window.dispatchEvent(new CustomEvent('openaziya:agents-updated'))
    step.value = 1
  } catch { /* 保存失败停在本步，用户可重试或跳过 */ } finally { saving.value = false }
}

function openModelSettings(): void {
  window.dispatchEvent(new CustomEvent('alpha-open-settings', { detail: { category: 'models' } }))
  markDone()
}
</script>

<template>
  <div v-if="visible" class="ob-overlay" role="dialog" aria-modal="true" aria-label="首次使用引导" data-testid="onboarding-overlay">
    <div class="ob-card" data-testid="onboarding-card">
      <div class="ob-dots" aria-hidden="true">
        <span v-for="i in 3" :key="i" class="ob-dot" :class="{ 'is-on': step === i - 1 }"></span>
      </div>

      <template v-if="step === 0">
        <h2 class="ob-title" data-testid="onboarding-title">欢迎使用 OpenAziya</h2>
        <p class="ob-desc">这里的一切由「节点」编排：对话、知识库、群聊、生成、量化。先自我介绍一下？</p>
        <input
          v-model="name"
          class="ob-input"
          data-testid="onboarding-name-input"
          type="text"
          maxlength="40"
          placeholder="怎么称呼你？"
          aria-label="你的称呼"
          @keydown.enter="saveName"
        />
        <div class="ob-actions" data-testid="onboarding-actions">
          <button type="button" class="ob-skip" data-testid="onboarding-skip" @click="step = 1">跳过</button>
          <button type="button" class="ob-main" data-testid="onboarding-next" :disabled="saving || !name.trim()" @click="saveName">{{ saving ? '保存中…' : '下一步' }}</button>
        </div>
      </template>

      <template v-else-if="step === 1">
        <h2 class="ob-title" data-testid="onboarding-title">接上一个模型</h2>
        <p class="ob-desc">到「设置 → 模型服务」填 API Key（支持 OpenAI 兼容 / Anthropic 风格 / Ollama 本地模型），聊天、生成等功能随即点亮。</p>
        <div class="ob-actions" data-testid="onboarding-actions">
          <button type="button" class="ob-skip" data-testid="onboarding-skip" @click="markDone">稍后再说</button>
          <button type="button" class="ob-main" data-testid="onboarding-open-models" @click="openModelSettings">打开模型设置</button>
        </div>
      </template>

      <template v-else>
        <h2 class="ob-title" data-testid="onboarding-title">一切就绪</h2>
        <p class="ob-desc">拖一颗「输入栏」或「对话栏」节点即可开始；随时可在设置里回看本页用过的功能。</p>
        <div class="ob-actions" data-testid="onboarding-actions">
          <button type="button" class="ob-main" data-testid="onboarding-finish" @click="markDone">开始使用</button>
        </div>
      </template>
    </div>
  </div>
</template>

<style>
.ob-overlay {
  position: fixed; inset: 0; z-index: 90;
  display: flex; align-items: center; justify-content: center;
  background: rgba(0, 0, 0, 0.42);
}
.ob-card {
  width: min(420px, calc(100vw - 48px));
  padding: 26px 28px;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-xl);
  background: var(--an-card, #fff);
  color: var(--an-foreground);
  box-shadow: 0 18px 50px rgba(0, 0, 0, 0.22);
}
.ob-dots { display: flex; gap: 6px; margin-bottom: 14px; }
.ob-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--an-border); }
.ob-dot.is-on { background: var(--an-primary, #2d9089); }
.ob-title { margin: 0 0 8px; font-size: var(--an-text-2xl); font-weight: 600; }
.ob-desc { margin: 0 0 16px; font-size: var(--an-text-base2); line-height: 1.7; color: var(--an-muted-foreground, #8e8e93); }
.ob-input {
  width: 100%; height: 36px; padding: 0 12px; margin-bottom: 14px;
  border: 1px solid var(--an-border); border-radius: var(--an-radius-s);
  background: transparent; color: inherit; font-size: var(--an-text-base2);
}
.ob-actions { display: flex; justify-content: flex-end; gap: 10px; }
.ob-skip {
  height: 32px; padding: 0 14px; border: none; border-radius: var(--an-radius-md);
  background: transparent; color: var(--an-muted-foreground, #8e8e93);
  font-size: var(--an-text-base2); cursor: pointer;
}
.ob-main {
  height: 32px; padding: 0 16px; border: none; border-radius: var(--an-radius-md);
  background: var(--an-primary, #2d9089); color: var(--an-primary-foreground, #fff);
  font-size: var(--an-text-base2); cursor: pointer;
}
.ob-main:disabled { opacity: 0.5; cursor: default; }
</style>
