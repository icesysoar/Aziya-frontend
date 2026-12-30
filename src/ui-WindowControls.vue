<script setup lang="ts">
/**
 * WindowControls.vue — 最小化 / 最大化 / 关闭 三颗钮的唯一实现
 * ============================================================================
 * 2026-10-21 用户：「设置、浏览器的最小化/最大化/关闭按钮跟主窗口不一致，主窗口是设置好的」。
 * 主窗（AppTopShell）一直是自绘这三颗；设置窗与 AI 浏览器窗还挂着系统的 `titleBarOverlay`，
 * 所以两套钮长得不一样。这里把主窗那一套抽出来，三扇窗共用一份。
 *
 * 行为按「发消息那颗窗」走：主进程 `win:minimize / win:toggle-max / win:close` 四个口
 * 都以 `BrowserWindow.fromWebContents(e.sender)` 为准（见 electron/main/main.ts），
 * 所以这一份组件在三扇窗里都只关/最小化自己那一扇，不写死主窗。
 */
function ctrl(action: 'minimize' | 'maximize' | 'close'): void {
  ;(window as unknown as { electron?: { windowControl?: (a: string) => void } }).electron?.windowControl?.(action)
}
</script>

<template>
  <div class="window-ctl">
    <button class="azb__btn an-control-btn window-ctl__btn" type="button" data-shell-control="button" title="最小化" @click="ctrl('minimize')">
      <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M2 6h8" /></svg>
    </button>
    <button class="azb__btn an-control-btn window-ctl__btn" type="button" data-shell-control="button" title="最大化" @click="ctrl('maximize')">
      <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.2"><rect x="2" y="2" width="8" height="8" rx="1" /></svg>
    </button>
    <button class="azb__btn an-control-btn window-ctl__btn window-ctl__btn--close" type="button" data-shell-control="button" title="关闭" @click="ctrl('close')">
      <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M3 3l6 6M9 3L3 9" /></svg>
    </button>
  </div>
</template>

<style scoped>
/* 形状照主窗那一颗原样搬来（28×28 / 12px 字形 / 悬停填底 / 关闭悬停红），
   从此窗控只有这一份 —— 主窗 AppTopShell 也用它，调形状只改这里。 */
.window-ctl {
  display: flex;
  align-items: center;
  gap: 2px;
  -webkit-app-region: no-drag;
}
.window-ctl__btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  color: var(--an-muted-foreground, #8e8e93);
  background: transparent;
  border: none;
  border-radius: var(--an-radius-sm);
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}
.window-ctl__btn svg {
  width: 12px;
  height: 12px;
  display: block;
}
.window-ctl__btn:hover {
  background: var(--an-input, rgba(255, 255, 255, 0.06));
  color: var(--an-card-foreground, #f5f5f7);
}
.window-ctl__btn--close:hover {
  background: var(--an-error, #ff453a);
  color: #fff;
}
</style>
