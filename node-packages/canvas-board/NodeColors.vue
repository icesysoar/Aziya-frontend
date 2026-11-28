<script setup lang="ts">
/**
 * 白板「选中卡片上方那一排浮动按键」里**上色那一档**摊开来的调色板行。
 *
 * 为什么单独一个文件：这一排在屏上有两处要摆（右键那张菜单、选中卡片的浮动按键），
 * 摆第二处时如果再把八枚按钮抄一遍，就是给同一个形状两份判据 —— 这里只留一份。
 *
 * 判据一条都不在这里：认哪六档、hex 怎么折、取消上色是摘字段还是留空串，全在
 * `src/lib/canvas-core.ts`（`resolveCanvasColor` / `setNodeColor`）；这里只摆按钮、只回一个值。
 *
 * 顺序上有一处明写的差别：参照物那份"无色"排在最前（现读 app.js 偏移 3201900 那一段
 * `o("")` 先于 `for(a=1;a<=6;a++)`），我们排在最后 —— 本仓这一排已经钉在既有锁里，不为顺序去动它。
 * 自定义取色那枚是他那份的第七枚（`canvas-color-picker-custom` 里 `createEl("input",{type:"color"})`），
 * 两条口子都只有 `change` 落盘（他 `input` 只改屏不 requestSave，我们不在拖动中写盘）。
 *
 * 两处要摆、只留一份判据：卡片头顶那排浮动按键（浮层 ⇒ 参照物 `.canvas-submenu` 那一档绝对定位）
 * 和右键菜单里那一行（`inline` ⇒ 同一个色板站在菜单行里，不飘出去）。
 * 从前这两处各写一遍几何（一份 24 一档环，另一份 18px 无环）⇒ 同一件事屏上两种样子。
 */
const props = withDefaults(defineProps<{ current: string; inline?: boolean; testidPrefix?: string }>(), {
  inline: false,
  testidPrefix: 'canvas-toolbar-color',
})
const emit = defineEmits<{ (e: 'pick', color: string | null): void }>()
/** 参照物那一格把颜色同时用在两处：底色 `background-color: rgb(var(--canvas-color))` 与
 *  hover / is-active 那一圈 `box-shadow: 0 0 0 2px rgb(var(--canvas-color))`（app.css:17174-17199）。
 *  环的颜色就是这一格自己的颜色 ⇒ 只能把色值递进 CSS 的一个自定义属性里，不另写一张表。 */
function swatchStyle(c: string): Record<string, string> {
  const v = 'var(--canvas-color-' + c + ')'
  return { background: v, '--sw': v }
}
</script>

<template>
  <div class="canvas-submenu" :class="{ 'is-inline': inline }" data-testid="canvas-node-colors">
    <button
    data-skin-allow="这块面板就是色板圆点那一族（与白板卡片菜单里的同一形，参照物 .canvas-color-picker-item）"
      v-for="c in ['1', '2', '3', '4', '5', '6']"
      :key="c"
      class="canvas-color-picker-item"
      :class="{ 'is-active': current === c }"
      :style="swatchStyle(c)"
      :data-testid="`${testidPrefix}-${c}`"
      type="button"
      :title="`上色：第 ${c} 档`"
      @click="emit('pick', c)"
    >
      <span class="canvas-color-picker-item__sr">第 {{ c }} 档</span>
    </button>
    <label
    data-skin-allow="这块面板就是色板圆点那一族（与白板卡片菜单里的同一形，参照物 .canvas-color-picker-item）"
      class="canvas-color-picker-item canvas-color-picker-custom"
      :class="{ 'is-active': current !== '' }"
      :style="current ? { background: current, '--sw': current } : undefined"
      :data-testid="`${testidPrefix}-custom`"
      title="自定义颜色"
    >
      <input
        type="color"
        :data-testid="`${testidPrefix}-custom-input`"
        :value="current"
        aria-label="自定义颜色"
        @change="emit('pick', ($event.target as HTMLInputElement).value)"
      >
      <span class="canvas-color-picker-item__sr">自定义</span>
    </label>
    <button
    data-skin-allow="这块面板就是色板圆点那一族（与白板卡片菜单里的同一形，参照物 .canvas-color-picker-item）"
      class="canvas-color-picker-item is-none"
      type="button"
      :data-testid="`${testidPrefix}-none`"
      title="取消上色"
      @click="emit('pick', null)"
    >
      <span class="canvas-color-picker-item__sr">取消上色</span>
    </button>
  </div>
</template>

<style scoped>
/* 几何照参照物那条 `.canvas-submenu`（现读 app.css:17157-17172：`display:flex` +
   `top: calc(100% + 5px)` + `left:50%` + `translateX(-50%)` + `padding: var(--size-4-2)`(=8px) +
   `gap: 1px` + `overflow: hidden`），颜色一律吃我们自己的 token，亮/暗两档都跟主题走。 */
.canvas-submenu {
  position: absolute;
  top: calc(100% + 5px);
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  gap: 1px;
  align-items: center;
  padding: 8px;
  overflow: hidden;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-sm);
  background: var(--an-background);
  box-shadow: 0 2px 10px rgb(0 0 0 / 7%);
}
/* ★ 逐数照参照物 .canvas-color-picker-item（app.css:17174-17199）：
   24×24、margin 2px、radius 12px、border 2px 吃**面板底色**（--background-primary，不是描边色），
   hover 与 is-active 各一圈 2px 的**自身色**环（--sw 由上面那个函数递进来）。
   从前这里是 18×18 + 1px 中性边框、且悬停与选中都没有任何环 ⇒ 色板看着像一排死色点，
   也读不出"当前这一篇上的是哪一档"。 */
.canvas-color-picker-item {
  flex: none;
  width: 24px;
  height: 24px;
  margin: 2px;
  padding: 0;
  border: 2px solid var(--an-background);
  border-radius: 12px;
  cursor: pointer;
}
.canvas-color-picker-item:hover,
.canvas-color-picker-item.is-active {
  box-shadow: 0 0 0 2px var(--sw, var(--an-border));
}
.canvas-color-picker-item.is-none { background: transparent; }
/* 参照物那一枚没选颜色时摆的是**色轮**（app.css:17193-17196：conic-gradient 走 --color-red/yellow/green/blue/purple
   五档；我们规范件里没有这五支裸色名，所以照原样写颜色关键字），选中后底色换成取到的那颗色
   （上面 is-active 时由内联 style 递进来）；取色器本体在参照物是 opacity:0 的（app.css:17187-17191），
   所以屏上只看得见圆。从前这里是一块平底 + 一枚 28px 的裸取色控件，看不出能选色，还把圆撑破了。 */
.canvas-color-picker-item.canvas-color-picker-custom {
  overflow: hidden;
}
.canvas-color-picker-item.canvas-color-picker-custom:not(.is-active) {
  background: conic-gradient(red, yellow, green, blue, purple, red);
}
/* 色轮那一枚没有"自身色"可取，所以它 hover 那一圈用中性悬停描边（app.css:17197-17200），
   不吃上面那条 --sw 兜底 —— 色角色在这一档就是要和别枚不同。 */
.canvas-color-picker-item.canvas-color-picker-custom:not(.is-active):hover {
  box-shadow: 0 0 0 2px var(--an-border-hover);
}
.canvas-color-picker-item.canvas-color-picker-custom input {
  opacity: 0;
  width: 20px;
  height: 20px;
  margin: -4px 0 0 -2px;
  padding: 0;
  border: 0;
  cursor: pointer;
}
/* inline 那一档 = 右键菜单里的同一排：件还是这一件，只是站在菜单行里不飘出去
   （参照物把这一族都摆成浮层，我们这张菜单历史上就把它嵌在行里，属已认的本仓摆位）。 */
.canvas-submenu.is-inline {
  position: static;
  transform: none;
  padding: 4px 6px;
  border: 0;
  background: transparent;
  box-shadow: none;
}
.canvas-color-picker-item__sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
</style>
