<!--
  SettingsPathGuardPanel.vue — 设置 · 通用 ·「路径闸」档位编辑器
  ============================================================================
  2026-10-24 吸收收尾（IcesyAgent path-guard 的 SecurityTab 语义，不搬代码）：
  判据（四级裁决/最长前缀/目录段语义）只住 lib/path-guard.ts（9 把锁），REST 口
  GET/PUT /api/path-guard 在 mock/routes-settings.ts —— 本组件只是**那一份文档的编辑面**，
  不写第二套解析器（前端只做展示形状，保存即全量 PUT，后端 parsePathGuardPolicy 归一并
  如实回报 dropped 坏条目数）。
  档位枚举从 PATH_GUARD_LEVELS 现推（不抄词表）；生效时机：fs 工具面经 setPathGuardLoader
  的 TTL 缓存读这份档，保存后 ≤2s 生效，无需重启。
-->
<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { AnSelect, AnTextInput } from './node-widgets.ts'
import { buildConnectionConfig } from './core-connection-config.ts'
import { restFetch } from '../node-packages/net/core/net-rest.ts'
import { PATH_GUARD_LEVELS, type PathGuardLevel } from './core-path-guard.ts'
const cfg = buildConnectionConfig()

interface ZoneRow {
  path: string
  level: PathGuardLevel
}

const defaultLevel = ref<PathGuardLevel>('read-only')
const zones = ref<ZoneRow[]>([])
const loaded = ref(false)
const busy = ref(false)
const notice = ref('')
const dropped = ref(0)

/** 档位显示名（枚举顺序即展示顺序——blocked 最严在最上） */
const LEVEL_LABEL: Record<PathGuardLevel, string> = {
  blocked: '禁止（读也不许）',
  'read-only': '只读（可看不可改）',
  'read-write': '读写（可看可改）',
  full: '完全（当前与读写同效）',
}
const levelOptions = PATH_GUARD_LEVELS.map((lv) => ({ value: lv, label: LEVEL_LABEL[lv] || lv }))

function normalizeRow(raw: unknown): ZoneRow {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const lv = String(o.level || '') as PathGuardLevel
  return { path: String(o.path || ''), level: PATH_GUARD_LEVELS.includes(lv) ? lv : 'read-only' }
}

async function load(): Promise<void> {
  try {
    const d = (await restFetch(cfg, '/api/path-guard')) as {
      policy?: { defaultLevel?: PathGuardLevel; zones?: unknown[] }
      dropped?: number
    } | null
    const p = d?.policy
    if (p && PATH_GUARD_LEVELS.includes(p.defaultLevel as PathGuardLevel)) defaultLevel.value = p.defaultLevel as PathGuardLevel
    zones.value = (Array.isArray(p?.zones) ? p!.zones : []).map(normalizeRow)
    dropped.value = Number(d?.dropped) || 0
    loaded.value = true
  } catch (e) {
    notice.value = `读取失败：${e instanceof Error ? e.message : String(e)}`
  }
}

async function save(): Promise<void> {
  if (busy.value) return
  busy.value = true
  notice.value = ''
  try {
    const r = (await restFetch(cfg, '/api/path-guard', {
      method: 'PUT',
      body: { defaultLevel: defaultLevel.value, zones: zones.value },
    })) as { ok?: boolean; dropped?: number; warn?: string; error?: string } | null
    if (r && r.ok === false) {
      notice.value = r.error || '保存失败'
      return
    }
    dropped.value = Number(r?.dropped) || 0
    notice.value = r?.warn || '已保存 —— fs 工具最迟 2 秒后按新档位裁决'
    await load()
  } catch (e) {
    notice.value = `保存失败：${e instanceof Error ? e.message : String(e)}`
  } finally {
    busy.value = false
  }
}

function addZone(): void {
  zones.value.push(normalizeRow(null))
}

function removeZone(i: number): void {
  zones.value.splice(i, 1)
}

onMounted(load)
</script>

<template>
  <section class="pgp">
    <button class="pgp__head" type="button" @click="loaded = !loaded">
      <span class="pgp__title">路径闸（fs 工具访问档位）</span>
      <span class="pgp__tag">{{ zones.length }} 个区域</span>
      <span class="pgp__chev" :class="{ 'is-open': loaded }">⌄</span>
    </button>

    <div v-if="loaded" class="pgp__body">
      <div class="pgp__hint">
        助手的文件读写工具按路径前缀裁决：命中的区域用区域档位，没命中用缺省档。匹配按目录段（<code>f:/a/b</code> 不管得住 <code>f:/a/bc</code>），保存后最迟 2 秒生效。
      </div>

      <!-- 缺省档 -->
      <div class="pgp__row">
        <div class="pgp__row-text">
          <span class="pgp__label">缺省档（没命中任何区域时）</span>
        </div>
        <AnSelect
          class="pgp__select"
          :model-value="defaultLevel"
          :disabled="busy"
          :options="levelOptions"
          @update:model-value="defaultLevel = $event as PathGuardLevel"
        />
      </div>

      <!-- 区域表 -->
      <div v-for="(z, i) in zones" :key="i" class="pgp__row pgp__row--zone">
        <AnTextInput
          v-model="z.path"
          class="pgp__field"
          :disabled="busy"
          placeholder="绝对路径前缀，如 f:/work 或 /home/me/docs"
        />
        <AnSelect
          class="pgp__select"
          :model-value="z.level"
          :disabled="busy"
          :options="levelOptions"
          @update:model-value="z.level = $event as PathGuardLevel"
        />
        <button class="pgp__btn pgp__btn--ghost" type="button" :disabled="busy" title="删掉这条区域（保存后生效）" @click="removeZone(i)">删</button>
      </div>

      <div class="pgp__acts">
        <button class="pgp__btn" type="button" :disabled="busy" @click="addZone">＋ 加一条区域</button>
        <button class="pgp__btn pgp__btn--primary" type="button" :disabled="busy" @click="save">保存</button>
      </div>

      <p v-if="dropped" class="pgp__warn" role="status">注意：有 {{ dropped }} 条形状不对的区域（路径为空 / 不是绝对路径 / 档位不认识）被丢弃了 —— 盘上那一份才是生效的。</p>
      <p v-if="notice" class="pgp__notice" role="status">{{ notice }}</p>
    </div>
  </section>
</template>

<style scoped>
.pgp { display: flex; flex-direction: column; border: 1px solid var(--an-border); border-radius: var(--an-avatar-radius); overflow: hidden; }
.pgp__head {
  display: flex; align-items: center; gap: 8px; width: 100%; padding: 8px 10px;
  border: none; background: transparent; cursor: pointer; text-align: left;
  font-family: inherit; color: var(--an-card-foreground, #f5f5f7);
}
.pgp__title { font: var(--an-font-body); font-weight: 600; }
.pgp__tag { font: var(--an-font-micro); color: var(--an-muted-foreground, #8e8e93); }
.pgp__chev { margin-left: auto; color: var(--an-muted-foreground, #8e8e93); transition: transform 0.15s ease; }
.pgp__chev.is-open { transform: rotate(180deg); }
.pgp__body { display: flex; flex-direction: column; }
.pgp__hint {
  padding: 7px 10px; font: var(--an-font-micro); line-height: 1.5;
  color: var(--an-muted-foreground, #8e8e93);
  border-top: 1px solid var(--an-border);
}
.pgp__hint code { font-family: var(--font-family-mono, monospace); }
.pgp__row {
  display: flex; align-items: center; gap: 8px; padding: 7px 10px;
  border-top: 1px solid var(--an-border);
}
.pgp__row--zone { gap: 6px; }
.pgp__row-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1; }
.pgp__label { font: var(--an-font-caption); color: var(--an-card-foreground, #f5f5f7); }
/* `.an-select` 皮肤是 `width:100%`（供节点参数栏铺满）；放进这一行的 flex 里，
   `flex-basis:auto` 就解析成 100% 父宽 ⇒ 整行被下拉吃掉、左边说明被挤成一字一行（2026-10-26 截图）。
   这里给它确定宽度：有上限、不参与伸缩。 */
.pgp__select { flex: 0 0 240px; max-width: 55%; min-width: 0; }
.pgp__field { flex: 1; min-width: 0; }
.pgp__acts { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-top: 1px solid var(--an-border); }
.pgp__btn {
  padding: 4px 12px; border-radius: var(--an-radius-mm); cursor: pointer; font: var(--an-font-caption); font-family: inherit;
  border: 1px solid var(--an-border);
  background: transparent; color: var(--an-card-foreground, #f5f5f7);
}
.pgp__btn:hover { border-color: var(--an-primary, #2d9089); }
.pgp__btn:disabled { opacity: 0.5; cursor: not-allowed; }
.pgp__btn--primary { background: var(--an-primary, #2d9089); border-color: transparent; color: var(--an-primary-foreground, #ffffff); }
.pgp__btn--primary:hover { background: var(--an-primary-hover, #36a89f); }
.pgp__btn--ghost { border-color: transparent; color: var(--an-muted-foreground, #8e8e93); }
/* #e5484d 与 --an-danger(#ff453a) 不等值，T03 保留 */
.pgp__btn--ghost:hover { color: #e5484d; border-color: #e5484d; }
.pgp__warn {
  margin: 0; padding: 6px 10px; font: var(--an-font-caption);
  /* 同上方 #e5484d：无等值 token，T03 保留 */
  color: #e5484d; border-top: 1px solid var(--an-divider, rgba(255,255,255,0.06));
}
.pgp__notice {
  margin: 0; padding: 6px 10px; font: var(--an-font-caption);
  color: var(--an-primary, #2d9089); border-top: 1px solid var(--an-divider, rgba(255,255,255,0.06));
}
</style>
