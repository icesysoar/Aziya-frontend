<!--
  GroupChannelCreateForm.vue — 「新建群频道」表单的唯一实现
  ============================================================================
  为什么要有它：同一张建群表单在两个宿主里各长一版 —— 侧栏那份有「成员 <2 就禁用创建」
  的闸，群消息面那份没有；而 store 里 `createChannel()` 的 catch 只有一句「静默降级」。
  结果是同一个动作在两个面板上行为不同，其中一个失败时**界面一个字都不说**。
  2026-09-28 生命周期矩阵实测：服务端本来就会回 400「至少选择 2 位 Agent 成员」，
  那句人话被前端吞掉了。现在表单只有一处，失败说法来自服务端，不在这文件里编第二套。

  宿主契约：状态全住在 workflow-engine/group-chat-store（两个宿主本来就共读同一份 store），
  本组件不持有草稿、不自己发请求；`showNewChannelForm` 的开合同样由宿主决定。
-->
<script setup lang="ts">
import { computed } from 'vue'
import { useGroupChatStore } from '../node-packages/bridge/core/bridge-group-chat-store.ts'
const {
  agents, newChannelName, newChannelDesc, newChannelMembers,
  createChannel, showNewChannelForm, channelError,
} = useGroupChatStore()

const MIN_MEMBERS = 2
const memberCount = computed(() => newChannelMembers.value.length)
const blockedReason = computed(() => {
  if (!newChannelName.value.trim()) return '先给群起个名字：所有频道都按名字寻址，无名群进不去也删不掉'
  if (memberCount.value < MIN_MEMBERS) return `至少勾选 ${MIN_MEMBERS} 位成员：一个人不叫群`
  return ''
})
const canCreate = computed(() => !blockedReason.value)

async function submit() {
  if (!canCreate.value) return
  await createChannel()
}
</script>

<template>
  <div class="oa-gcf">
    <input
      v-model="newChannelName"
      class="oa-gcf__input"
      placeholder="频道名"
      @keyup.enter="void submit()"
    >
    <input v-model="newChannelDesc" class="oa-gcf__input" placeholder="描述（可选）">
    <div class="oa-gcf__members">
      <span class="oa-gcf__label">成员（{{ memberCount }}，至少 {{ MIN_MEMBERS }} 位）</span>
      <label v-for="a in agents" :key="a.id" class="oa-gcf__member">
        <input v-model="newChannelMembers" type="checkbox" :value="a.id"> {{ a.name }}
      </label>
      <span v-if="!agents.length" class="oa-gcf__label">（先在「设置 → 助手」建助手）</span>
    </div>
    <!-- 一句话位置固定：闸的提示（还没点）与服务端的拒因（点了被拒）共用这一行，
         不各开一条 —— 用户看见的是「为什么现在建不了」，不需要知道是谁说的。 -->
    <p v-if="channelError || blockedReason" class="oa-gcf__hint" :class="{ 'oa-gcf__hint--bad': !!channelError }">
      {{ channelError || blockedReason }}
    </p>
    <div class="oa-gcf__acts">
      <button class="oa-gcf__action" type="button" :disabled="!canCreate" :title="blockedReason" @click="void submit()">
        创建频道
      </button>
      <button class="oa-gcf__cancel" type="button" @click="showNewChannelForm = false">取消</button>
    </div>
  </div>
</template>

<style scoped>
.oa-gcf {
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex: none;
  padding: 8px 10px 10px;
  border-top: 1px solid var(--an-border);
  background: var(--an-input, rgba(255, 255, 255, 0.03));
}
.oa-gcf__input {
  padding: 5px 8px;
  border-radius: var(--an-radius-m);
  border: 1px solid var(--an-border);
  background: var(--an-card, #18181a);
  color: var(--an-card-foreground, #f5f5f7);
  font-size: var(--an-text-sm);
  font-family: inherit;
  outline: none;
}
.oa-gcf__input:focus { border-color: var(--an-primary, #2d9089); }
.oa-gcf__members { display: flex; flex-wrap: wrap; gap: 6px 10px; align-items: center; }
.oa-gcf__label { font-size: var(--an-text-xs); color: var(--an-muted-foreground, #8e8e93); }
.oa-gcf__member { display: flex; align-items: center; gap: 4px; font-size: var(--an-text-xs); color: var(--an-card-foreground, #f5f5f7); cursor: pointer; }
.oa-gcf__member input { accent-color: var(--an-primary, #2d9089); }
.oa-gcf__hint { margin: 0; font-size: var(--an-text-xs); line-height: 1.4; color: var(--an-muted-foreground, #8e8e93); }
.oa-gcf__hint--bad { color: var(--an-danger-fg, #ff9a9a); }
.oa-gcf__acts { display: flex; gap: 8px; }
.oa-gcf__action {
  padding: 5px 12px;
  border: none;
  border-radius: var(--an-radius-mm);
  background: var(--an-primary, #2d9089);
  color: var(--an-primary-foreground, #ffffff);
  font-size: var(--an-text-sm);
  font-family: inherit;
  cursor: pointer;
}
.oa-gcf__action:hover { background: var(--an-primary-hover, #36a89f); }
.oa-gcf__action:disabled { opacity: 0.45; cursor: not-allowed; }
.oa-gcf__cancel {
  padding: 5px 10px;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-mm);
  background: transparent;
  color: var(--an-card-foreground, #f5f5f7);
  font-size: var(--an-text-sm);
  font-family: inherit;
  cursor: pointer;
}
</style>
