<!--
  AssistantIdentityRow.vue — 助手「身份行」（2026-11-18 用户：「换头像和改名都统一一下，
  不要设置一个 UI、助手节点一个 UI，一个 UI 全部统一」）
  ============================================================================
  两处宿主共用同一件，长相与手势都只有一份：
    · 设置 → 助手的档案卡「基本」区；
    · 助手节点的摘要头（外面再包一层 asum__hero 的框，动作区走 #actions 插槽）。
  两个动作：
    ① 换头像 = 点这张脸（hover 浮出「换头像」），只发 `avatar` 事件 —— 裁剪 / 上传 / 落盘
       仍归档案卡 openAvatarPicker() 那一条通道，本组件不自己发请求；
    ② 改名 = 名字旁那颗笔，展开行内输入；保存只发一封 `{ agent: { name } }`（单路径 patch，
       不整包覆盖档案），成功后广播 `openaziya:agents-updated`，三处界面一起刷新。
  英文名（存档文件夹）与名字同排：它是落盘目录名，建好不再改，故只读。
-->
<script setup lang="ts">
import { computed, ref } from 'vue'
import { agentConfigPut } from '../node-packages/agent/core/agent-agents.ts'
import type { AgentConfig } from '../node-packages/agent/core/agent-agents.ts'
import { avatarLetterFor, isAvatarImage, resolveAvatarSrc } from '../node-packages/agent/core/agent-avatar.ts'
import { buildConnectionConfig } from './core-connection-config.ts'
import { useToastStore } from './ui-toast.ts'
const props = withDefaults(defineProps<{
  /** 改谁（改名直接打 /api/agents/<id>/config） */
  agentId: string
  /** 显示名（宿主各自的口径：卡里是草稿值、摘要头是名册+配置合流值） */
  name: string
  /** 英文名 = 存档文件夹名（只读） */
  folder: string
  /** 头像原值（四形态之一，渲染前经 lib/agent-avatar 判定） */
  avatar: string
  busy?: boolean
  /** 换头像入口（点脸）。关掉时头像只是块死图，不发事件 */
  avatarEditable?: boolean
  /** 改名入口（笔）。关掉时名字只读 */
  nameEditable?: boolean
}>(), { busy: false, avatarEditable: true, nameEditable: true })

const emit = defineEmits<{ avatar: []; renamed: [name: string] }>()

const cfg = buildConnectionConfig()
const toast = useToastStore()

const avatarIsImage = computed(() => isAvatarImage(props.avatar))
const avatarText = computed(() => avatarLetterFor(props.avatar, props.name || '助手', 'A'))

const renaming = ref(false)
const draft = ref('')
const saving = ref(false)
const error = ref('')

const PENCIL_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>'

function beginRename(): void {
  if (props.busy) return
  draft.value = props.name
  error.value = ''
  renaming.value = true
}
function cancelRename(): void {
  renaming.value = false
  error.value = ''
}
/** 保存 = 单路径 patch {agent:{name}}；与档案卡同一条写口，成功后广播整表刷新 */
async function saveRename(): Promise<void> {
  const next = draft.value.trim()
  if (!next) { error.value = '名字不能为空'; return }
  if (next === props.name.trim()) { cancelRename(); return }
  if (!props.agentId) { error.value = '未选择助手'; return }
  saving.value = true
  error.value = ''
  try {
    const r = (await agentConfigPut(cfg, props.agentId, { agent: { name: next } } as AgentConfig)) as { ok?: boolean; error?: string }
    if (r?.ok === false) { error.value = `保存失败：${r.error || '未知错误'}`; return }
    renaming.value = false
    emit('renamed', next)
    toast.showToast('success', '已自动保存', 1800)
    window.dispatchEvent(new CustomEvent('openaziya:agents-updated', { detail: { id: props.agentId } }))
  } catch (e) {
    error.value = `保存失败：${e instanceof Error ? e.message : String(e)}`
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div class="aid">
    <span class="aid__slot">
      <button
        v-if="avatarEditable"
        class="aid__avatar-btn"
        type="button"
        title="点击更换头像"
        aria-label="更换头像"
        :disabled="busy"
        @click="emit('avatar')"
      >
        <span class="aid__avatar">
          <img v-if="avatarIsImage" :src="resolveAvatarSrc(avatar)" alt="助手头像" />
          <span v-else>{{ avatarText }}</span>
          <span class="aid__hint" aria-hidden="true">换头像</span>
        </span>
      </button>
      <span v-else class="aid__avatar">
        <img v-if="avatarIsImage" :src="resolveAvatarSrc(avatar)" alt="助手头像" />
        <span v-else>{{ avatarText }}</span>
      </span>
      <slot name="avatar-badge" />
    </span>

    <div class="aid__main">
      <div class="aid__line">
        <span class="aid__name" :class="{ 'is-empty': !name.trim() }">{{ name.trim() || '未填写' }}</span>
        <slot name="badges" />
        <button
          v-if="nameEditable && !renaming"
          class="aid__edit" type="button" aria-label="编辑 名字" :disabled="busy"
          @click="beginRename"
        ><span class="aid__ico" v-html="PENCIL_SVG" /><span>编辑</span></button>
      </div>
      <div class="aid__meta">
        <span class="aid__folder" :title="`英文名 = 存档文件夹名，建好不再改：data/agents/${folder}/`">{{ folder }}</span>
        <slot name="meta" />
      </div>
      <div v-if="renaming" class="aid__box">
        <input
          v-model="draft" class="aid__input" type="text" placeholder="Ta 叫什么"
          :disabled="busy || saving" @keyup.enter="saveRename" @keydown.esc="cancelRename"
        />
        <div class="aid__actions">
          <button class="aid__btn aid__btn--primary" type="button" :disabled="busy || saving" @click="saveRename">保存</button>
          <button class="aid__btn" type="button" :disabled="saving" @click="cancelRename">取消</button>
        </div>
        <p v-if="error" class="aid__error" role="status">{{ error }}</p>
      </div>
    </div>

    <slot name="actions" />
  </div>
</template>

<style scoped>
.aid { display: flex; align-items: center; gap: 12px; min-width: 0; flex: 1 1 auto; }
.aid__slot { position: relative; flex: 0 0 auto; border-radius: var(--an-avatar-radius); }
.aid__avatar-btn {
  display: block; padding: 0; border: none; background: none; font: inherit;
  border-radius: var(--an-avatar-radius); cursor: pointer;
}
.aid__avatar-btn:focus-visible { outline: 2px solid var(--an-primary, #2d9089); outline-offset: 2px; }
.aid__avatar {
  width: 44px; height: 44px;
  position: relative;
  display: flex; align-items: center; justify-content: center;
  overflow: hidden;
  border-radius: var(--an-avatar-radius);
  background: var(--an-assistant-gradient, linear-gradient(135deg, #c084fc, #2d9089));
  color: #fff; font-weight: 600; font-size: var(--an-text-2xl);
}
.aid__avatar img { width: 100%; height: 100%; object-fit: cover; }
/* 换头像的提示盖在脸上（与「点脸就是换脸」同一句），不另占一行文字 */
.aid__hint {
  position: absolute; inset: 0;
  display: flex; align-items: center; justify-content: center;
  background: rgba(0, 0, 0, 0.45); color: #fff;
  font-size: var(--an-text-xs); font-weight: 500;
  opacity: 0; transition: opacity 0.15s ease; pointer-events: none;
}
.aid__avatar-btn:hover .aid__hint,
.aid__avatar-btn:focus-visible .aid__hint { opacity: 1; }
.aid__main { display: flex; flex-direction: column; gap: 3px; min-width: 0; flex: 1 1 auto; }
.aid__line { display: flex; align-items: center; gap: 8px; min-width: 0; }
.aid__name {
  font-size: var(--an-text-lg); font-weight: 600; color: var(--an-card-foreground);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.aid__name.is-empty { font-weight: 500; color: var(--an-muted-foreground); }
.aid__meta { display: flex; align-items: center; gap: 6px; font-size: var(--an-text-xs); color: var(--an-muted-foreground); }
.aid__folder {
  font-family: var(--font-family-mono); font-size: var(--an-text-xs);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
/* 笔 = 幽灵小胶囊（图标 + 字），与卡里其余分区的「编辑」同一副长相 */
.aid__edit {
  display: inline-flex; align-items: center; gap: 4px; flex: none; height: 24px; padding: 0 8px;
  border-radius: var(--an-radius-mm); border: 1px solid var(--an-border);
  background: transparent; color: var(--an-muted-foreground);
  font-family: inherit; font-size: var(--an-text-xs); cursor: pointer;
}
.aid__edit:hover:not(:disabled) { color: var(--an-primary, #2d9089); border-color: var(--an-primary, #2d9089); }
.aid__edit:disabled { opacity: 0.45; cursor: not-allowed; }
.aid__ico { display: inline-flex; }
.aid__ico svg { width: 13px; height: 13px; }
.aid__box { display: flex; flex-direction: column; gap: 6px; padding-top: 4px; }
.aid__input {
  height: 30px; padding: 0 9px;
  border: 1px solid var(--an-border); border-radius: var(--an-radius-mm);
  background: var(--an-card); color: var(--an-card-foreground);
  font-family: inherit; font-size: var(--an-text-sm); outline: none;
}
.aid__input:focus { border-color: var(--an-primary, #2d9089); }
.aid__actions { display: flex; gap: 6px; }
.aid__btn {
  height: 26px; padding: 0 10px; border-radius: var(--an-radius-mm); cursor: pointer;
  border: 1px solid var(--an-border); background: transparent;
  color: var(--an-card-foreground); font-family: inherit; font-size: var(--an-text-sm);
}
.aid__btn--primary { border-color: transparent; background: var(--an-primary, #2d9089); color: #fff; }
.aid__btn:disabled { opacity: 0.5; cursor: not-allowed; }
.aid__error { margin: 0; font-size: var(--an-text-xs); color: #e5484d; }
</style>
