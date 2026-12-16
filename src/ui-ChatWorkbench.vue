<!--
  ui-ChatWorkbench.vue — 聊天页样板（回答「聊天页面长什么样」）
  页面只用壳的标准件：四块积木从 chat-workbench-data 声明来，参数控件从注册表取件。
  包作者看这一屏就知道：自己只声明「哪块积木 + 哪个槽位」，外观与控件不归自己管。
-->
<script setup lang="ts">
import { computed, reactive } from 'vue'
import { controlOf, controlProps, planForKind } from './core-registry.ts'
import {
  AGENT_SLOTS, CHAT_BLOCKS, SAMPLE_CONTEXT, SAMPLE_MESSAGES,
  type AgentSlot, type SampleMessage,
} from './chat-workbench-data.ts'
import { CHAT_WORKBENCH_TITLE } from './chat-workbench-shared.ts'
import { IconClose } from './node-alpha-icons.ts'

const emit = defineEmits<{ close: [] }>()

const blockOf = (id: string) => CHAT_BLOCKS.find((b) => b.id === id)!
const values = reactive<Record<string, unknown>>(
  Object.fromEntries(AGENT_SLOTS.map((s) => [s.slot, s.value])),
)

/** 取件 + 传参只走注册表，不在这里认组件名、不手写任何输入标签 */
function controlFor(s: AgentSlot) {
  const plan = planForKind(s.kind, {
    options: s.options,
    fields: s.fields,
    rows: s.kind === 'textarea' ? 3 : undefined,
  })!
  const props = controlProps(plan, {
    value: values[s.slot],
    placeholder: s.placeholder,
  })
  return { is: controlOf(s.kind), props }
}

function onSlotInput(s: AgentSlot, val: unknown) {
  values[s.slot] = val
}

const groups = computed(() => {
  const out: { name: string; slots: AgentSlot[] }[] = []
  for (const s of AGENT_SLOTS) {
    let g = out.find((x) => x.name === s.group)
    if (!g) { g = { name: s.group, slots: [] }; out.push(g) }
    g.slots.push(s)
  }
  return out
})
const composerText = reactive({ value: '把这三份资料里的共同结论整理一下，标出来源。' })

// 页面上的示例交互：假数据只在这层被改，四块积木与槽位数据本身不动。
const messages = reactive<SampleMessage[]>(SAMPLE_MESSAGES.map((m) => ({ ...m })))
const sessions = reactive([
  '资料整理 · 三号任务', '模型档位对比', 'MCP 接入排查',
])
const activeSession = reactive({ index: 0 })
const folded = reactive<Record<string, boolean>>({})

function sendMessage() {
  const text = composerText.value.trim()
  if (!text) return
  messages.push({
    id: `m-local-${messages.length + 1}`,
    role: 'user',
    author: '我',
    time: new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }),
    text,
  })
  composerText.value = ''
}
function pickSession(i: number) { activeSession.index = i }
function toggleTool(id: string) { folded[id] = !folded[id] }
</script>

<template>
  <div class="cw">
    <header class="cw__bar">
      <span class="cw__bar-title">{{ CHAT_WORKBENCH_TITLE }} · 标准页面</span>
      <span class="cw__bar-note">四块官方积木 · 22 槽位 · 全壳 token</span>
      <button class="azb__btn azb__btn--ico cw__bar-close" type="button" aria-label="关闭" @click="emit('close')"><IconClose /></button>
    </header>

    <div class="cw__body">
      <!-- 左栏：会话 + 上下文引用块 -->
      <aside class="cw__rail">
        <div class="cw__rail-head">会话</div>
        <button
          v-for="(s, i) in sessions"
          :key="s"
          class="azb__btn cw__session"
          :class="{ 'is-on': activeSession.index === i }"
          type="button"
          @click="pickSession(i)"
        >{{ s }}</button>

        <section class="cw__ctx" :data-block="blockOf('chat.context').id">
          <h3 class="cw__ctx-title">{{ blockOf('chat.context').title }}</h3>
          <div v-for="c in SAMPLE_CONTEXT" :key="c.source" class="cw__ctx-item">
            <span class="cw__ctx-src">{{ c.source }}</span>
            <span class="cw__ctx-quote">{{ c.quote }}</span>
          </div>
        </section>
      </aside>

      <!-- 主列：消息流 + 输入区 -->
      <main class="cw__main">
        <section class="cw__messages" :data-block="blockOf('chat.messages').id">
          <article v-for="m in messages" :key="m.id" class="cw__msg" :class="`cw__msg--${m.role}`">
            <div class="cw__avatar">{{ m.author.slice(0, 1) }}</div>
            <div class="cw__bubble">
              <div class="cw__meta"><span class="cw__author">{{ m.author }}</span><span class="cw__time">{{ m.time }}</span></div>
              <p class="cw__text">{{ m.text }}</p>

              <div v-if="m.tool" :data-block="blockOf('chat.toolcard').id" class="cw__tool">
                <span class="cw__tool-name">{{ m.tool.name }}</span>
                <span class="cw__tool-status" :class="m.tool.status === 'done' ? 'is-done' : 'is-running'">{{ m.tool.status }}</span>
                <button
                  class="azb__btn azb__btn--mini cw__tool-toggle"
                  type="button"
                  :aria-expanded="!folded[m.id]"
                  @click="toggleTool(m.id)"
                >{{ folded[m.id] ? '展开结果' : '收起结果' }}</button>
                <span v-if="!folded[m.id]" class="cw__tool-detail">{{ m.tool.detail }}</span>
              </div>
            </div>
          </article>
        </section>

        <section class="cw__composer" :data-block="blockOf('chat.composer').id">
          <textarea
            class="cw__composer-text alpha-widget--textarea"
            rows="3"
            aria-label="消息输入"
            :value="composerText.value"
            @input="composerText.value = ($event.target as HTMLTextAreaElement).value"
          />
          <div class="cw__composer-foot">
            <span class="cw__hint">技能：pdf · web-search</span>
            <button class="azb__btn azb__btn--primary cw__send" type="button" @click="sendMessage">发送</button>
          </div>
        </section>
      </main>

      <!-- 右栏：22 槽位参数面板，控件全部从注册表取 -->
      <aside class="cw__params">
        <div class="cw__params-head">助手参数 <span class="cw__count">{{ AGENT_SLOTS.length }} 槽位</span></div>
        <div class="cw__params-scroll">
          <section v-for="g in groups" :key="g.name" class="cw__group">
            <h3 class="cw__group-title">{{ g.name }}</h3>
            <div v-for="s in g.slots" :key="s.slot" class="cw__row" :data-slot="s.slot">
              <label class="cw__label">{{ s.label }}<span class="cw__slot-id">{{ s.slot }}</span></label>
              <component
                :is="controlFor(s).is"
                v-bind="controlFor(s).props"
                class="cw__control"
                @update:model-value="onSlotInput(s, $event)"
              />
            </div>
          </section>
        </div>
      </aside>
    </div>
  </div>
</template>

<style src="./ui-chat-workbench.css"></style>
