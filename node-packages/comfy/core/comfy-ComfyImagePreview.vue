<!--
  components/ComfyImagePreview.vue — ComfyUI 式图片预览（缩略图 + 点击放大）
  （2026-09-27 自 krea2-blueprint/preview/ImagePreview.vue 上提共享层：第二个消费者 minimax-h3 MediaRefField 出现）
  复刻 ComfyUI 在节点上直接看图的两件事：
    ① **缩略图**：节点/板块内嵌小图（走 /view 的 preview=webp;60，不吃原图带宽）；
    ② **放大查看**：点击弹出全屏层看原图（ComfyUI 的图片弹窗同款），Esc / 点遮罩关闭，
       底部给「新窗口打开 / 复制地址」——原图另存是用户刚需。

  两态同组件：画布节点与应用态面板都渲染同一个 Board ⇒ 这里画出来的图两边都看得见。
  去假口径（quality-03）：加载失败显示人话原因 + 重试，**不显示占位假图**；无图显示空态。
-->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useOverlayDismiss } from '../../../src/ui-overlay-manager.ts'
import { withToken } from './comfy-media-url.ts'
const props = defineProps<{
  /** 缩略图地址（建议走 comfyThumbUrl / resolvePreviewSrc） */
  src: string
  /** 放大层用的原图地址；缺省 = src（去掉 preview 参数后的地址更省事时由调用方传） */
  fullSrc?: string
  alt?: string
  /** 缩略图高度（px）；画布节点上请给小值（96~140）。fill 模式下该值转为空态/加载态的最小高度 */
  height?: number
  /**
   * ComfyUI 式填充模式：预览图宽度 = 容器宽度、高度按图片比例自适应 ——
   * 用于画布节点上（app 形态节点可拖 resize 手柄改宽度，预览图随之缩放，
   * 与 ComfyUI「拖节点大小、图跟着变」同款）。缺省 false = 固定 height。
   */
  fill?: boolean
  /** fill 模式最大高度（px，2026-09-28 用户实测报障）：竖图/大图按比例无限撑高会把同板块
   * 其它控件（上传/下拉/手填行）挤出可视区 —— 给上限后图片 contain 在其中自适应；
   * 0/缺省 = 不限（原行为，krea2 等既有消费者不受影响） */
  fillMaxHeight?: number
  /**
   * 容器撑满模式（2026-10-26，用户实拍：节点拖大后图框不再长）：**框 = 父容器**
   * （父级用 flex 把剩余空间全给它），图在框内 object-fit:contain 等比缩放 ——
   * 节点外框多大图就能多大，与 fill（框锁图片比例、被容器宽封顶）是两种口径。
   * 保存图像节点用这一档（ComfyUI SaveImage 同款：图随节点）；
   * 控件恒可见由结构保证（flex 链上图片区是唯一的弹性件），不再需要视口 cap。 */
  fillContainer?: boolean
  /** 回落地址（双通道预览）：src 加载失败自动换它再试一次（归档通道 ↔ ComfyUI /view 互为回落） */
  fallbackSrc?: string
  /** 是否允许点击放大 */
  zoomable?: boolean
  /**
   * 框下面标一行**量到的**图片尺寸（`544 × 960`，ComfyUI Nodes 2.0 的加载图像就是这一格）。
   * 用户 2026-10-04 附实拍点名的形状之一。没 load 出来就没有这一行 —— 不写「0 × 0」也不写「—」。
   */
  showSize?: boolean
  emptyText?: string
  caption?: string
}>()

const loaded = ref(false)
const failed = ref('')
/** 卡住自证：超过 4s 既没成功也没失败 ⇒ 不是「在加载」，是请求没发出去/挂着
 *  （容器零尺寸 + lazy 是典型原因）。如实说出来，别让面板永远显示「加载中…」。 */
const stalled = ref(false)
let stallTimer: ReturnType<typeof setTimeout> | null = null
const zoomed = ref(false)
const natural = ref<{ w: number; h: number } | null>(null)

const boxHeight = computed(() => `${props.height ?? 120}px`)
/** 当前生效地址（ref 双通道）：src 失败自动切换 fallbackSrc；不可用 computed（reset/onError 要写它） */
const currentSrc = ref(props.src)
const fallbackUsed = ref(false)
watch(
  () => [props.src, props.fallbackSrc],
  () => {
    currentSrc.value = props.src
    fallbackUsed.value = false
  },
)
const bigSrc = computed(() => props.fullSrc || currentSrc.value)

/**
 * fill 模式的容器样式 —— **框的比例永远等于图片的比例**（用户 2026-10-04：
 * 「这个框应该根据导入或者输出的图片比例固定，跟图片一样比例不变，变的是根据节点外观大小按比例缩放」）。
 *
 * 上一版的错：给框写 `max-height` 再让 img `object-fit: contain` —— 那是把框钉成
 * 「容器宽 × 上限高」的另一种比例，图片在里面居中，两侧留白 —— 他看到的「框和图片不一样比例」
 * 就是这一条。现在改成：**框按图片比例算出自己的宽**，上限换算成宽：
 *   maxW = cap × (w/h)   ⇒ 高 = maxW ÷ (w/h) = cap，正好贴住上限而比例不变
 * 于是三种情形都是「等比缩放」，没有一种会拉伸或留黑边：
 *   · 节点宽 → 框宽 = min(容器宽, cap×比例)，高跟着比例走；
 *   · 节点窄 → 框宽 = 容器宽（100%），高 = 宽 ÷ 比例 ⇒ 图跟着缩；
 *   · 上限紧 → 框整体变小并居中，而不是被裁或被 letterbox。
 * 没量到比例前（还没 load / 加载失败）只给一个 minHeight 占位，**不猜比例**。
 */
const thumbStyle = computed(() => {
  // 容器撑满档：框 = 父容器（100%/100%），图 contain 在内 —— 尺寸由父级 flex 决定，不在此猜
  if (props.fillContainer) return { width: '100%', height: '100%' }
  if (!props.fill) return { height: boxHeight.value }
  const st: Record<string, string> = {}
  const r = loaded.value && natural.value && natural.value.w > 0 && natural.value.h > 0
    ? natural.value.w / natural.value.h : 0
  if (!r) st.minHeight = boxHeight.value
  else {
    st.aspectRatio = String(r)
    const cap = Number(props.fillMaxHeight)
    if (Number.isFinite(cap) && cap > 0) st['--k2-fit-max-w'] = `calc(${cap}px * ${r})`
  }
  return st
})

function reset() {
  loaded.value = false
  failed.value = ''
  stalled.value = false
  if (stallTimer) { clearTimeout(stallTimer); stallTimer = null }
  natural.value = null
  currentSrc.value = props.src
  fallbackUsed.value = false
  // 4 秒自证：既没 load 也没 error ⇒ 请求没发出去或挂着（如容器零尺寸 + lazy）。
  // 到点就说「没加载出来 + 地址 + 秒数」，不再让面板永远显示「加载中…」。
  if (stallTimer) clearTimeout(stallTimer)
  stallTimer = setTimeout(() => {
    if (!loaded.value && !failed.value) stalled.value = true
  }, 4000)
}
watch(() => props.src, reset)
onMounted(reset)

function onLoad(e: Event) {
  const img = e.target as HTMLImageElement
  natural.value = { w: img.naturalWidth || 0, h: img.naturalHeight || 0 }
  loaded.value = true
  failed.value = ''
  stalled.value = false
  if (stallTimer) { clearTimeout(stallTimer); stallTimer = null }
}
function onError() {
  // 双通道回落：主通道失败且给了 fallbackSrc 且还没用过 → 自动换通道再试一次（不惊扰用户）
  if (props.fallbackSrc && !fallbackUsed.value && currentSrc.value !== props.fallbackSrc) {
    fallbackUsed.value = true
    loaded.value = false
    if (stallTimer) { clearTimeout(stallTimer); stallTimer = null }
    currentSrc.value = props.fallbackSrc
    return
  }
  loaded.value = false
  stalled.value = false
  if (stallTimer) { clearTimeout(stallTimer); stallTimer = null }
  failed.value = '图片加载失败（归档与 ComfyUI 两条预览通道都不可达 / 文件已不在）'
}
function retry() {
  reset()
  // 加一次性时间戳破缓存（同址失败后浏览器会记住失败态）；重试从主通道重新走双链路
  const img = document.querySelector<HTMLImageElement>(`img[data-k2-preview="${cssEscape(props.src)}"]`)
  if (img) img.src = withToken(currentSrc.value) + (currentSrc.value.includes('?') ? '&' : '?') + '_r=' + Date.now()
}
function cssEscape(s: string): string {
  return String(s || '').replace(/["\\]/g, '\\$&')
}

function openZoom() {
  if (!props.zoomable || failed.value || !props.src) return
  zoomed.value = true
}
function closeZoom() {
  zoomed.value = false
}
// 统一浮层管理器：Esc / 打开别的菜单互斥全走壳那一条（点遮罩关闭仍由 @click.self 保留）
useOverlayDismiss({
  id: 'comfy-image-zoom',
  kind: 'modal',
  active: () => zoomed.value,
  root: () => document.querySelector('.k2-zoom'),
  onDismiss: () => closeZoom(),
})

async function copySrc() {
  try {
    await navigator.clipboard.writeText(bigSrc.value)
  } catch {
    /* 无剪贴板权限：静默（按钮旁有「新窗口打开」兜底） */
  }
}
const sizeText = computed(() => (natural.value ? `${natural.value.w}×${natural.value.h}` : ''))
</script>

<template>
  <div class="k2-img" :class="{ 'k2-img--fill-container': fillContainer }">
    <div
      v-if="!src"
      class="k2-img__empty"
      :style="fillContainer ? { width: '100%', height: '100%' } : { height: boxHeight }"
    >{{ emptyText || '暂无图片' }}</div>

    <div
      v-else
      class="k2-img__thumb"
      :class="{ 'k2-img__thumb--clickable': zoomable && !failed, 'k2-img__thumb--fill': fill, 'k2-img__thumb--container': fillContainer }"
      :style="thumbStyle"
      @click="openZoom"
    >
      <img
        v-show="!failed"
        :src="currentSrc"
        :alt="alt || '预览图'"
        :data-k2-preview="src"
        @load="onLoad"
        @error="onError"
      />
      <!-- 卡住自证（2026-10-07）：4s 既没 load 也没 error ⇒ 不再显示「加载中…」，
           直说「没加载出来」并把地址摆出来（排障第一手就是它，别让面板永远在转圈）。 -->
      <span v-if="!loaded && !failed && stalled" class="k2-img__loading k2-img__loading--stalled">
        4 秒仍未加载出来<br />{{ currentSrc }}
      </span>
      <span v-else-if="!loaded && !failed" class="k2-img__loading">加载中…</span>
      <div v-if="failed" class="k2-img__error">
        <span>{{ failed }}</span>
        <button class="azb__btn an-control-btn" data-shell-control="button" type="button" @click.stop="retry">重试</button>
      </div>
      <span v-if="caption && !failed" class="k2-img__caption">{{ caption }}</span>
    </div>

    <!-- 框下面那一行尺寸（ComfyUI Nodes 2.0 同款）：只在**真量到**时出现。
         没 load 出来不写占位符 —— 「0 × 0」与「—」都会被读成一个测量值。 -->
    <div v-if="showSize && sizeText && !failed" class="k2-img__size">{{ sizeText }}</div>

    <!-- 放大层（ComfyUI 图片弹窗同款） -->
    <teleport to="body">
      <div v-if="zoomed" class="k2-zoom an-menu-pop" data-shell-control="popover" data-overlay="comfy-image-zoom" @click.self="closeZoom">
        <div class="k2-zoom__bar">
          <span class="k2-zoom__title">{{ alt || '预览图' }}</span>
          <span v-if="sizeText" class="k2-zoom__meta">{{ sizeText }}</span>
          <button class="azb__btn an-control-btn" data-shell-control="button" type="button" @click="copySrc">复制地址</button>
          <a :href="bigSrc" target="_blank" rel="noopener">新窗口打开</a>
          <button class="azb__btn an-control-btn" data-shell-control="button" type="button" @click="closeZoom">关闭 (Esc)</button>
        </div>
        <img class="k2-zoom__img" :src="bigSrc" :alt="alt || '预览图'" @click.stop />
      </div>
    </teleport>
  </div>
</template>

<style scoped>
/* `--k2-fit-max-w` 在这里给**默认值**（= 下面那条消费原先手写的兜底 100%，逐字同值）：
   它由组件按 cap×比例 逐元素注入（见 thumbStyle 上方那段），所以它是个局部量，
   而 R16 的扫描只看 CSS 文件 —— 没有这行定义，那条消费就被判「全仓无定义」的悬空债，
   而真值其实天天在跑。定义在根上、注入在元素上：内联永远赢，行为一字不变。 */
.k2-img { display: flex; flex-direction: column; gap: var(--an-space-15); min-width: 0; --k2-fit-max-w: 100%; }
.k2-img__empty {
  display: flex; align-items: center; justify-content: center;
  border: 0.0625rem dashed var(--an-border);
  border-radius: var(--an-radius-md); font-size: var(--an-text-xs); color: var(--an-muted-foreground);
  padding: var(--an-space-15); box-sizing: border-box;
}
.k2-img__thumb {
  position: relative; display: flex; align-items: center; justify-content: center;
  border: 0.0625rem solid var(--an-border);
  border-radius: var(--an-radius-md); overflow: hidden;
  background: var(--an-input);
}
.k2-img__thumb--clickable { cursor: zoom-in; }
.k2-img__thumb img { max-width: 100%; max-height: 100%; object-fit: contain; display: block; }
/* fill 模式：**框 = 图片比例**，宽吃容器（或按上限换算出的宽），高由比例推出。
   `--k2-fit-max-w` 由组件按 cap×比例 注入（见 thumbStyle 上方那段），没注入时吃 `.k2-img`
   根上那份默认值（定义处就在这个 style 块的第一条规则里，不在这里再写一遍兜底）。
   margin-inline:auto 让「上限比容器窄」时框居中，而不是贴左留一条空。
   ⚠ 这三条 `min-width:0` / `width:100%` 是 2026-10-04 第四轮量出来的：本件原先只在 img 上写
   `width:100%`，而 `.k2-img` / `.k2-img__thumb` 两环既不声明宽、又都是 flex item
   （默认 `min-width:auto` ⇒ 被内容的 min-content 钉住，而 img 的 min-content 就是它的自然宽）；
   百分比在没有定宽包含块上退化成 auto ⇒ 节点拖窄时图不跟，被外壳 overflow:hidden 裁掉。
   刻意**不**给非 fill 档加 width:100%：那一档是「固定高、图在里面 contain」，
   有的板块把它摆在横排行里，铺满整宽会把同行控件挤下去 —— 那是另一种「改了但说不出」。 */
.k2-img__thumb--fill { height: auto; width: 100%; min-width: 0; margin-inline: auto; max-width: var(--k2-fit-max-w); }
.k2-img__thumb--fill img { width: 100%; height: 100%; object-fit: contain; min-width: 0; }
/* 容器撑满档（保存图像节点，ComfyUI SaveImage 同款）：根吃父容器，框吃根；
   img contain 居中 —— 框可以比图的比例「宽」或「高」，但图不拉伸不留黑边外的裁剪。
   空态/加载态也吃满（框的大小不再由内容决定，由节点决定）。 */
.k2-img--fill-container { flex: 1 1 auto; min-height: 0; min-width: 0; }
.k2-img--fill-container > .k2-img__empty { flex: 1 1 auto; }
.k2-img--fill-container > .k2-img__thumb { flex: 1 1 auto; min-height: 0; }
.k2-img__thumb--container { min-width: 0; }
.k2-img__thumb--container img { width: 100%; height: 100%; object-fit: contain; min-width: 0; }
.k2-img__loading, .k2-img__caption {
  position: absolute; bottom: var(--an-space-1); left: var(--an-space-15); right: var(--an-space-15);
  font-size: var(--an-text-xs2); color: var(--an-muted-foreground);
}
.k2-img__loading { top: 50%; bottom: auto; transform: translateY(-50%); text-align: center; }
/* 框下面那行尺寸：等宽数字（走秒/换图时不抖版式），颜色走次级文字，不写兜底 */
.k2-img__size {
  font: var(--an-font-caption); color: var(--an-muted-foreground);
  text-align: center; font-variant-numeric: tabular-nums;
}
.k2-img__caption {
  right: auto; max-width: 70%; padding: 0.0625rem 0.3125rem; border-radius: var(--an-radius-m);
  background: var(--an-mask); color: var(--an-overlay-foreground); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.k2-img__error {
  position: absolute; inset: 0; display: flex; flex-direction: column; gap: var(--an-space-15);
  align-items: center; justify-content: center; padding: var(--an-space-2); text-align: center;
  font-size: var(--an-text-xs); color: var(--an-destructive);
}
.k2-img__error button {
  /* 重试钮本体挂壳基类 `.azb__btn` + `.an-control-btn`（描边/圆角/底色/字号/内衬由 `--an-control-*`
     token 与壳皮肤给）；这里只留失败遮罩上读得清的前景色，不复写第二套按钮皮肤。 */
  color: var(--an-card-foreground);
}
</style>

<style>
/* 放大层是 teleport 到 body 的，scoped 样式打不到 —— 用非 scoped 块（类名已加 k2- 前缀防串） */
.k2-zoom {
  position: fixed; inset: 0; z-index: var(--an-z-popover-nested, 10060); display: flex; flex-direction: column;
  background: var(--an-overlay-solid);
}
.k2-zoom__bar {
  display: flex; align-items: center; gap: var(--an-control-gap-md); flex-wrap: wrap;
  padding: var(--an-control-gap-md) calc(var(--an-control-pad-x) + var(--an-control-gap-sm));
  color: var(--an-overlay-foreground); font-size: var(--an-control-font-size-base);
  background: var(--an-hover); border-bottom: 0.0625rem solid var(--an-border);
}
.k2-zoom__title { font-weight: 600; max-width: 40%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.k2-zoom__meta { color: var(--an-text-soft); }
/* 放大层吃壳遮罩色令牌（随明暗主题翻面）：条上的钮只留前景可读性覆盖与控件几何 token，
   按钮其余皮肤（字族/底色/悬停/光标）归壳 `.azb__btn` + `.an-control-btn`，不在放大层里再抄一套。 */
.k2-zoom__bar button,
.k2-zoom__bar a {
  border: var(--an-control-border-width) solid var(--an-border-strong);
  border-radius: var(--an-control-radius-filled);
  color: var(--an-overlay-foreground);
  font-size: var(--an-control-font-size-base);
  text-decoration: none;
}
/* 壳 `.azb__btn:hover:not(:disabled)` 会把字色换成卡面前景 ⇒ 遮罩上压回 `--an-overlay-foreground` */
.k2-zoom__bar button:hover:not(:disabled) { color: var(--an-overlay-foreground); }
/* 链接没有壳按钮基类：按壳文字钮同一档几何（高/内衬/圆角/描边）补齐，仍保持新窗口打开语义 */
.k2-zoom__bar a {
  display: inline-flex; align-items: center; justify-content: center;
  height: var(--an-control-btn-height); padding: 0 var(--an-control-pad-x);
  background: transparent; cursor: pointer;
}
.k2-zoom__img { flex: 1; min-height: 0; width: 100%; object-fit: contain; padding: var(--an-space-25); box-sizing: border-box; }
</style>
