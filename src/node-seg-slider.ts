import { nextTick, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'
/**
 * 分段控件（规范件 `.azb__seg`）那枚滑块的位置：跟着「选中的那一项」走。
 *
 * 为什么是一份而不是一处：每一块有页签的板子都要算同一段几何（取选中项的 `offsetLeft/offsetWidth`、
 * 挂载首量、切档重排、窗口缩放重排、卸载摘监听），各写各的迟早有一处漏掉其中一步。
 * 尺寸要等宿主布局完成才有值，所以调用方在 `<script setup>` 里用即可。
 */
export function useSegSlider(
  wrap: Ref<HTMLElement | null | undefined>,
  active: Ref<unknown>,
) {
  const style = ref<{ transform: string; width: string } | null>(null)
  function update(): void {
    const box = wrap.value
    const el = box?.querySelector<HTMLElement>('.azb__seg-item.is-on')
    if (!box || !el) {
      style.value = null
      return
    }
    style.value = { transform: `translateX(${el.offsetLeft}px)`, width: `${el.offsetWidth}px` }
  }
  let onResize: (() => void) | null = null
  watch(active, () => {
    void nextTick(update)
  })
  onMounted(() => {
    void nextTick(update)
    onResize = update
    window.addEventListener('resize', onResize)
  })
  onBeforeUnmount(() => {
    if (onResize) window.removeEventListener('resize', onResize)
    onResize = null
  })
  return style
}
