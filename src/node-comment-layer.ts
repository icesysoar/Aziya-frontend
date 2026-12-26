/**
 * node-comment-layer.ts — 画布注释层（C3）：世界坐标里的便签卡片，与 GroupLayer 同一套视口变换。
 *
 * 数据判据在 src/node-comments.ts 一份（形状/尺寸夹紧）；这里只负责「画出来」与「把用户动作报上去」，
 * 不自己写存储（写口是 ui.comments 的 updateComment/removeComment）。
 * 交互：拖标题条移动、右下角把手缩放、双击标题/正文编辑（Esc 取消、失焦/Ctrl+Enter 提交）、× 删除；
 * `interactive=false`（使用中/应用态）时只读显示，不挂任何可操作入口 —— 与 GroupLayer 同一口径。
 */
import { defineComponent, h, ref, computed, onUnmounted, nextTick } from 'vue';
import { clampCommentSize, COMMENT_FONT_SIZES, COMMENT_FONT_PX } from './node-comments.ts';
import { useOverlayDismiss } from './ui-overlay-manager.ts';

export default defineComponent({
  name: 'CommentLayer',
  props: {
    comments: { type: Array, default: () => [] as any[] },
    viewport: { type: Object, default: () => ({ x: 0, y: 0, zoom: 1 }) },
    /** 画布此刻是否可编辑（使用中/应用形态为 false：只读显示） */
    interactive: { type: Boolean, default: true },
  },
  emits: ['move-comment', 'resize-comment', 'edit-comment', 'remove-comment', 'update-comment'],
  setup(props, { emit }) {
    const editingId = ref('');
    const draft = ref('');
    const menu = ref<{ id: string; x: number; y: number } | null>(null);
    // 注释尺寸/底色菜单：点外面或 Esc 收起（此前只有再右键同一张卡片才会切掉）
    useOverlayDismiss({
      id: 'comment-size-menu',
      kind: 'menu',
      active: () => !!menu.value,
      root: () => document.querySelector('.alpha-comment__size-menu'),
      onDismiss: () => { menu.value = null; },
    });
    function patchComment(id: string, patch: Record<string, unknown>) {
      emit('update-comment', id, patch);
      menu.value = null;
    }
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
      const minimized = c.minimized === true;
      const fontSize = (COMMENT_FONT_PX as any)[c.fontSize] || COMMENT_FONT_PX.normal;
      const noBg = c.bgColor === 'transparent' || c.bgColor === '';
      const cardStyle: any = {
        left: c.x + 'px', top: c.y + 'px', width: c.width + 'px',
        height: minimized ? '28px' : c.height + 'px',
      };
      if (c.bgColor && !noBg) cardStyle.background = c.bgColor;
      if (noBg) cardStyle.background = 'transparent';
      if (c.fgColor) cardStyle.color = c.fgColor;
      const sizeMenu = h('div', {
        class: 'alpha-comment__size-menu',
        style: 'position:absolute;top:28px;right:4px;z-index:20;background:var(--an-panel,#1e1e22);border:1px solid var(--an-border,#3a3a40);border-radius:4px;padding:4px;display:flex;flex-direction:column;gap:2px;',
        onMousedown: (e: any) => e.stopPropagation(),
      }, [
        ...COMMENT_FONT_SIZES.map((sz) => h('button', {
          class: 'alpha-comment__size-opt',
          type: 'button',
          style: 'text-align:left;padding:2px 6px;background:transparent;color:inherit;border:0;cursor:pointer;',
          onClick: (e: any) => { e.stopPropagation(); patchComment(c.id, { fontSize: sz }) },
        }, sz)),
        h('button', {
          class: 'alpha-comment__hide-bg',
          type: 'button',
          style: 'text-align:left;padding:2px 6px;background:transparent;color:inherit;border:0;cursor:pointer;',
          onClick: (e: any) => { e.stopPropagation(); patchComment(c.id, { bgColor: noBg ? '#2b2b31' : 'transparent' }) },
        }, noBg ? 'Show background' : 'Hide background'),
        ...(['#2b2b31', '#3a3a44', '#e7cd2f', '#308dff', '#66bb6a'].map((col) => h('button', {
          class: 'alpha-comment__bg-swatch',
          type: 'button',
          title: col,
          style: `width:100%;height:12px;background:${col};border:1px solid #0006;cursor:pointer;`,
          onClick: (e: any) => { e.stopPropagation(); patchComment(c.id, { bgColor: col }) },
        }))),
      ]);
      return h('div', {
        key: c.id,
        class: ['alpha-comment', editing ? 'is-editing' : '', minimized ? 'is-minimized' : '', noBg ? 'is-nobg' : ''].filter(Boolean),
        style: cardStyle,
        onContextmenu: interactive ? (e: any) => {
          e.preventDefault(); e.stopPropagation();
          const r = e.currentTarget.getBoundingClientRect();
          menu.value = menu.value && menu.value.id === c.id ? null : { id: c.id, x: e.clientX - r.left, y: e.clientY - r.top };
        } : undefined,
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
            class: 'alpha-comment__btn alpha-comment__btn--min',
            type: 'button',
            title: minimized ? '还原这条注释' : '最小化这条注释',
            onMousedown: (e: any) => { e.stopPropagation(); },
            onClick: (e: any) => { e.stopPropagation(); emit('update-comment', c.id, { minimized: !minimized }); },
          }, minimized ? '+' : '−')] : []),
          ...(interactive ? [h('button', {
            class: 'alpha-comment__btn',
            type: 'button',
            title: '删除这条注释',
            onMousedown: (e: any) => { e.stopPropagation(); },
            onClick: (e: any) => { e.stopPropagation(); emit('remove-comment', c.id); },
          }, '×')] : []),
        ]),
        minimized ? null : h('div', {
          class: 'alpha-comment__body',
          style: { fontSize: fontSize + 'px' },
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
        interactive && !editing && !minimized ? h('div', {
          class: 'alpha-comment__resize',
          title: '拖动调整注释大小',
          onMousedown: (e: any) => onResizeDown(e, c),
        }) : null,
        menu.value && menu.value.id === c.id ? sizeMenu : null,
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
