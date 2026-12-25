<template>
  <span class="log-sev" :class="`log-sev--${severity}`" :title="severityTitle(severity)" :aria-label="severityTitle(severity)">
    <svg v-if="severity === 'message'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 8h.01" />
    </svg>
    <svg v-else-if="severity === 'warning'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M12 3.5 21 19.5H3z" />
      <path d="M12 10v4M12 17h.01" />
    </svg>
    <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M8 3h8l5 5v8l-5 5H8l-5-5V8z" />
      <path d="M12 8v5M12 16h.01" />
    </svg>
  </span>
</template>

<script setup lang="ts">
// 原版 Houdini Log Viewer 的严重级徽标：信息 / 警告 / 错误三档，尺寸由宿主 --log-sev-size 决定。
import { severityTitle, type LogSeverity } from './ui-log-format.ts'

defineProps<{ severity: LogSeverity }>()
</script>

<style scoped>
.log-sev {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: var(--log-sev-size, 14px);
  height: var(--log-sev-size, 14px);
}
.log-sev svg { display: block; width: 100%; height: 100%; }
.log-sev--message { color: var(--an-info-fg); }
.log-sev--warning { color: var(--an-warning); }
.log-sev--error { color: var(--an-error); }
</style>
