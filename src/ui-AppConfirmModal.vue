<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, watch } from 'vue'
import { confirmIsOpen, confirmState, settleConfirm, settlePrompt } from './core-app-confirm.ts'
import { useOverlayDismiss } from './ui-overlay-manager.ts'
/**
 * 形状照参照物抄：obsidian.asar 的 `.modal-container` / `.modal-bg` / `.modal` /
 * `.modal-title` / `.modal-content` / `.modal-button-container` + `button.mod-cta`。
 * 现读到的那几格：`.modal { padding: var(--size-4-4)=16px; width: var(--dialog-width)=560px;
 * max-width: 80vw; min-height: 100px; display:flex; flex-direction:column }`、
 * `.modal-confirmation-state { align-items:center; justify-content:center; text-align:center }`、
 * 主按钮 `button.mod-cta { background: var(--interactive-accent) }` / 删除档
 * `button.mod-destructive.mod-cta { background: var(--background-modifier-error) }`。
 * 层级 = 浮层表模态档 --an-z-popover-modal (10080)：高于扇形 10001 与菜单 10050，确认框恒在最上面。
 * 打开时登记为 modal：把还没收起的菜单/下拉先收起，避免确认完菜单还残留在下面。
 */
useOverlayDismiss({
  id: 'app-confirm-modal',
  kind: 'modal',
  active: () => confirmState.open,
  root: () => document.querySelector('.an-modal-container'),
  // 遮罩点击取消与 Esc 由本组件自己处理；这里只负责互斥收起别的浮层与层级登记。
  dismissOnOutside: false,
  dismissOnEscape: false,
})
function cancel(): void {
  if (confirmState.kind !== 'confirm') settlePrompt(null)
  else settleConfirm(false)
}
function accept(): void {
  if (confirmState.kind === 'form') {
    for (const f of confirmState.fields) {
      if (f.required && String(confirmState.formValues[f.name] ?? '').trim() === '') return
    }
    settlePrompt({ ...confirmState.formValues })
    return
  }
  if (confirmState.kind === 'prompt' || confirmState.kind === 'prompt-multiline') settlePrompt(confirmState.value)
  else settleConfirm(true)
}

function onKey(ev: KeyboardEvent): void {
  // ⚠ 必须先问开态（2026-11-21 Tab 菜单 E2E 实测根因）：这条监听**永远挂在 window 捕获阶段**，
  // 捕获更早，全应用的 Esc（Tab 菜单 / 右键菜单 / 任何输入框）都被它吞掉。
  if (!confirmIsOpen()) return
  if (ev.key !== 'Escape') return
  ev.stopPropagation()
  ev.preventDefault()
  cancel()
}

// 焦点：确认档落在主按钮（回车即确认），输入档落在那一行输入框（打字即答、回车交回）。
// 走 document 取那颗是因为这一层 Teleport 出去了 —— wrapper/模板 ref 在这一屏拿不到，
// 而"问完没答就回车"要是落到背景那颗钮上，等于替人按下确认。
watch(confirmIsOpen, (open) => {
  if (!open) return
  void nextTick(() => {
    const sel = confirmState.kind === 'confirm' ? '[data-testid="app-confirm-cta"]'
      : confirmState.kind === 'prompt' ? '[data-testid="app-confirm-input"]'
      : confirmState.kind === 'form' ? '[data-testid="app-confirm-field"]'
      : '[data-testid="app-confirm-textarea"]'
    document.querySelector<HTMLElement>(sel)?.focus()
  })
})

onMounted(() => { window.addEventListener('keydown', onKey, true) })
onBeforeUnmount(() => { window.removeEventListener('keydown', onKey, true) })
</script>

<template>
  <Teleport to="body">
    <div v-if="confirmState.open" class="an-modal-container mod-confirmation" data-testid="app-confirm">
      <div class="an-modal-bg" data-testid="app-confirm-bg" @click="cancel()"></div>
      <div class="an-modal" role="dialog" aria-modal="true">
        <div class="an-modal-confirmation-state">
          <div class="an-modal-title">{{ confirmState.title }}</div>
          <div class="an-modal-content">{{ confirmState.body }}</div>
          <div v-if="confirmState.kind === 'form'" class="an-modal-form" data-testid="app-confirm-form">
            <label v-for="f in confirmState.fields" :key="f.name" class="an-modal-field">
              <span>{{ f.label }}</span>
              <select
                v-if="f.type === 'select'"
                v-model="confirmState.formValues[f.name]"
                data-testid="app-confirm-field"
              >
                <option v-for="o in (f.options || [])" :key="typeof o === 'string' ? o : o.value" :value="typeof o === 'string' ? o : o.value">
                  {{ typeof o === 'string' ? o : (o.label || o.value) }}
                </option>
              </select>
              <textarea
                v-else-if="f.type === 'textarea'"
                v-model="confirmState.formValues[f.name]"
                :rows="confirmState.rows"
                :placeholder="f.placeholder"
                data-testid="app-confirm-field"
              ></textarea>
              <input
                v-else-if="f.type === 'checkbox'"
                v-model="confirmState.formValues[f.name]"
                type="checkbox"
                data-testid="app-confirm-field"
              >
              <input
                v-else
                v-model="confirmState.formValues[f.name]"
                type="text"
                :placeholder="f.placeholder"
                data-testid="app-confirm-field"
                @keydown.enter.prevent="accept()"
              >
            </label>
          </div>
          <input
            v-if="confirmState.kind === 'prompt'"
            v-model="confirmState.value"
            class="an-modal-input"
            type="text"
            :placeholder="confirmState.placeholder"
            data-testid="app-confirm-input"
            @keydown.enter.prevent="accept()"
          >
          <textarea
            v-if="confirmState.kind === 'prompt-multiline'"
            v-model="confirmState.value"
            class="an-modal-input an-modal-textarea"
            :rows="confirmState.rows"
            :placeholder="confirmState.placeholder"
            data-testid="app-confirm-textarea"
            @keydown.ctrl.enter.prevent="accept()"
            @keydown.meta.enter.prevent="accept()"
          ></textarea>
        </div>
        <div class="an-modal-button-container">
          <button class="an-modal-btn" type="button" data-testid="app-confirm-cancel" @click="cancel()">取消</button>
          <button
            class="an-modal-btn mod-cta"
            :class="{ 'mod-destructive': confirmState.destructive }"
            type="button"
            data-testid="app-confirm-cta"
            @click="accept()"
          >{{ confirmState.cta }}</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.an-modal-container {
  position: fixed;
  inset: 0;
  z-index: var(--an-z-popover-modal, 10080);
  display: flex;
  align-items: center;
  justify-content: center;
}
.an-modal-bg { position: absolute; inset: 0; background: var(--an-mask); }
.an-modal {
  position: relative;
  box-sizing: border-box;
  width: 560px;
  max-width: 80vw;
  max-height: calc(100dvh - 32px);
  overflow-y: auto;
  min-height: 100px;
  display: flex;
  flex-direction: column;
  padding: 16px;
  background: var(--an-card);
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-md);
  box-shadow: var(--an-shadow-float);
}
.an-modal-confirmation-state {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  gap: 8px;
}
.an-modal-title { font-size: var(--an-text-lg); font-weight: 600; color: var(--an-card-foreground); }
.an-modal-content { font-size: var(--an-text-base); color: var(--an-muted-foreground); white-space: pre-line; }
.an-modal-input {
  box-sizing: border-box;
  width: 100%;
  padding: 6px 8px;
  border: 0;
  border-radius: var(--an-radius-sm);
  background: var(--an-input);
  color: var(--an-card-foreground);
  font: inherit;
  text-align: start;
}
.an-modal-input:focus { outline: none; box-shadow: inset 0 0 0 1px var(--an-primary), 0 0 0 3px color-mix(in srgb, var(--an-primary) 28%, transparent); }
.an-modal-textarea { resize: vertical; min-height: 120px; text-align: start; font: inherit; }
.an-modal-button-container { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; margin-top: 16px; }
.an-modal-btn {
  box-sizing: border-box;
  padding: 6px 12px;
  border: 1px solid var(--an-input-border);
  border-radius: var(--an-radius-sm);
  background: var(--an-input);
  color: var(--an-card-foreground);
  font: inherit;
  cursor: pointer;
}
.an-modal-btn.mod-cta { background: var(--an-primary); color: var(--an-primary-foreground); border-color: transparent; }
.an-modal-btn.mod-destructive { background: var(--an-error); }
/* 批次 3 · 窄屏确认框贴边但留白：仅 <=639 生效 */
@media (max-width: 639px) {
  .an-modal { width: calc(100vw - 24px); max-width: calc(100vw - 24px); }
}
</style>
