/**
 * node-comment-layer.ts — 画布注释层（C3）：世界坐标里的便签卡片，与 GroupLayer 同一套视口变换。
 *
 * 数据判据在 src/node-comments.ts 一份（形状/尺寸夹紧）；这里只负责「画出来」与「把用户动作报上去」，
 * 不自己写存储（写口是 ui.comments 的 updateComment/removeComment）。
 * 交互：拖标题条移动、右下角把手缩放、双击标题/正文编辑（Esc 取消、失焦/Ctrl+Enter 提交）、× 删除；
 * `interactive=false`（使用中/应用态）时只读显示，不挂任何可操作入口 —— 与 GroupLayer 同一口径。
 */
import { defineComponent, h, ref, computed, onUnmounted, nextTick } from 'vue';
import { clampCommentSize } from './node-comments.ts';

export default defineComponent({
  name: 'CommentLayer',
  props: {
    comments: { type: Array, default: () => [] as any[] },
    viewport: { type: Object, default: () => ({ x: 0, y: 0, zoom: 1 }) },
    /** 画布此刻是否可编辑（使用中/应用形态为 false：只读显示） */
    interactive: { type: Boolean, default: true },
  },
  emits: ['move-comment', 'resize-comment', 'edit-comment', 'remove-comment'],
  setup(props, { emit }) {
    const editingId = ref('');
    const draft = ref('');
    const cleanups = new Set<() => void>();

    const transformStyle = computed(() => {
      const vp: any = props.viewport || { x: 0, y: 0, zoom: 1 };
      return {
        transform: `translate(${vp.x}px, ${vp.y}px) scale(${vp.zoom})`,
        transformOrigin: '0 0',
      };
    });

    /** 拖拽期间挂 document 上的 mousemove/mouseup；卸载时统一收口，不留全局监听 */
    function track(move: string, up: string, onMove: (e: any) => void) {
      const end = () => {
        document.removeEventListener(move, onMove);
        document.removeEventListener(up, end);
        cleanups.delete(end);
      };
      document.addEventListener(move, onMove);
      document.addEventListener(up, end);
      cleanups.add(end);
    }

    function onHeaderDown(e: any, c: any) {
      if (!props.interactive || e.button !== 0 || editingId.value === c.id) return;
      e.preventDefault();
      e.stopPropagation();
      const zoom = Number(props.viewport?.zoom) || 1;
      const sx = e.clientX;
      const sy = e.clientY;
      const ox = Number(c.x) || 0;
      const oy = Number(c.y) || 0;
      const onMove = (ev: any) => {
        const dx = (ev.clientX - sx) / zoom;
        const dy = (ev.clientY - sy) / zoom;
        emit('move-comment', c.id, ox + dx, oy + dy);
      };
      track('mousemove', 'mouseup', onMove);
    }

    function onResizeDown(e: any, c: any) {
      if (!props.interactive || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const zoom = Number(props.viewport?.zoom) || 1;
      const sx = e.clientX;
      const sy = e.clientY;
      const ow = Number(c.width) || 0;
      const oh = Number(c.height) || 0;
      const onMove = (ev: any) => {
        const size = clampCommentSize(ow + (ev.clientX - sx) / zoom, oh + (ev.clientY - sy) / zoom);
        emit('resize-comment', c.id, size.width, size.height);
      };
      track('mousemove', 'mouseup', onMove);
    }

    function beginEdit(c: any) {
      if (!props.interactive) return;
      editingId.value = c.id;
      draft.value = String(c.text ?? '');
      nextTick(() => {
        try {
          const el = document.querySelector('.alpha-comment__input') as HTMLTextAreaElement | null;
          el?.focus();
          el?.setSelectionRange(el.value.length, el.value.length);
        } catch { /* 输入框还没挂上：下一次重绘即可 */ }
      });
    }

    function commitEdit(c: any) {
      if (editingId.value !== c.id) return;
      editingId.value = '';
      const next = String(draft.value ?? '');
      if (next !== String(c.text ?? '')) emit('edit-comment', c.id, next);
    }

    function renderCard(c: any) {
      const editing = editingId.value === c.id;
      const interactive = props.interactive;
      const text = String(c.text ?? '');
      return h('div', {
        key: c.id,
        class: ['alpha-comment', editing ? 'is-editing' : ''].filter(Boolean),
        style: { left: c.x + 'px', top: c.y + 'px', width: c.width + 'px', height: c.height + 'px' },
      }, [
        h('div', {
          class: 'alpha-comment__header',
          ...(interactive ? {
            onMousedown: (e: any) => onHeaderDown(e, c),
            onDblclick: (e: any) => { e?.stopPropagation?.(); beginEdit(c); },
          } : {}),
        }, [
          h('span', { class: 'alpha-comment__title' }, '注释'),
          ...(interactive ? [h('button', {
            class: 'alpha-comment__btn',
            type: 'button',
            title: '删除这条注释',
            onMousedown: (e: any) => { e.stopPropagation(); },
            onClick: (e: any) => { e.stopPropagation(); emit('remove-comment', c.id); },
          }, '×')] : []),
        ]),
        h('div', {
          class: 'alpha-comment__body',
          onDblclick: interactive ? (e: any) => { e.stopPropagation(); beginEdit(c); } : undefined,
        }, editing
          ? [h('textarea', {
              class: 'alpha-comment__input',
              value: draft.value,
              placeholder: '输入注释…',
              onInput: (e: any) => { draft.value = e.target.value; },
              onMousedown: (e: any) => e.stopPropagation(),
              onDblclick: (e: any) => e.stopPropagation(),
              onBlur: () => commitEdit(c),
              onKeydown: (e: any) => {
                if (e.key === 'Escape') { e.stopPropagation(); editingId.value = ''; }
                else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); commitEdit(c); }
              },
            })]
          : [h('div', { class: ['alpha-comment__text', text ? '' : 'is-empty'].filter(Boolean).join(' ') }, text || '双击输入注释…')]),
        interactive && !editing ? h('div', {
          class: 'alpha-comment__resize',
          title: '拖动调整注释大小',
          onMousedown: (e: any) => onResizeDown(e, c),
        }) : null,
      ]);
    }

    onUnmounted(() => {
      for (const fn of Array.from(cleanups)) fn();
      cleanups.clear();
    });

    return () => h('div', { class: 'alpha-comment-layer' }, [
      h('div', { class: 'alpha-comment-layer__world', style: transformStyle.value },
        (Array.isArray(props.comments) ? props.comments : []).map(renderCard)),
    ]);
  },
});
