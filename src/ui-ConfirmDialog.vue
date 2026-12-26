<!--
  J1: 确认对话框 (替代原生 confirm)
  - 删除节点 / 清空画布 / 不可逆操作前弹出
  - 含 "取消" / "确认" 按钮
  - Esc 取消, 回车确认
  - 点击遮罩或取消按钮关闭 = 取消

  用法 (组件式, 挂一次即可):
    <ConfirmDialog />

  或命令式调用:
    import { confirmDialog } from './ui-ConfirmDialog.vue';
    const ok = await confirmDialog({ title: '...', message: '...' });
    if (ok) { ... }

  样式仍在全局 alpha-settings.css「确认对话框」一段, 故本文件不带 <style>。
  由 TS 渲染函数 (ConfirmDialog.ts) 改写为 SFC: 逻辑与 DOM 结构逐条对齐, 未改行为。
-->
<script lang="ts">
import { defineComponent, ref } from 'vue';
import { closeAllOverlays } from './ui-overlay-manager.ts';

type ConfirmOptions = {
    title?: string;
    message?: string;
    confirmText?: string;
    cancelText?: string;
    danger?: boolean;
};

// 命令式调用状态 (单例)
const _dialogState = ref({
    visible: false,
    title: '',
    message: '',
    confirmText: '确认',
    cancelText: '取消',
    danger: false,
});
let _resolvePromise: ((ok: boolean) => void) | null = null;
// 单例只装一个弹窗：并发调用（批量关闭多张脏卡逐个 await 确认）必须排队，
// 否则后调者覆盖 _resolvePromise，先调者永远挂起、且先弹窗的按钮会 resolve 到后调者（答非所问）。
const _pending: Array<() => void> = [];

export function confirmDialog(options: ConfirmOptions): Promise<boolean> {
    return new Promise((resolve) => {
        const open = () => {
            // 统一浮层口径：确认框弹出前把还没收起的菜单/下拉收掉，避免确认完菜单残留。
            closeAllOverlays('close');
            _dialogState.value = {
                visible: true,
                title: options.title || '确认',
                message: options.message || '',
                confirmText: options.confirmText || '确认',
                // 传空串 = 隐藏取消按钮 (纯提示场景); 不传 = 默认「取消」
                cancelText: options.cancelText !== undefined ? options.cancelText : '取消',
                danger: options.danger !== false,
            };
            _resolvePromise = resolve;
        };
        if (_dialogState.value.visible || _resolvePromise) _pending.push(open);
        else open();
    });
}

function _close(result: boolean) {
    _dialogState.value = { ..._dialogState.value, visible: false };
    if (_resolvePromise) {
        _resolvePromise(result);
        _resolvePromise = null;
    }
    const next = _pending.shift();
    if (next) next();
}

// 挂载到 window 供全局调用
if (typeof window !== 'undefined') {
    (window as unknown as Record<string, unknown>).__alphaConfirm = confirmDialog;
}

export default defineComponent({
    name: 'AlphaConfirmDialog',
    setup() {
        function onKeydown(e: KeyboardEvent) {
            if (!_dialogState.value.visible) return;
            if (e.key === 'Escape') { e.preventDefault(); _close(false); }
            else if (e.key === 'Enter') { e.preventDefault(); _close(true); }
        }
        // 全局监听 (组件挂载时注册)
        if (typeof window !== 'undefined') {
            window.addEventListener('keydown', onKeydown, true);
        }

        return { s: _dialogState, close: _close };
    },
});
</script>

<template>
    <!-- Teleport 至 body: 本组件挂载点在 CanvasPanel DOM 流深处,
         不脱离挂载位置时样式失效会「贴角落渲染」(工作流库删除确认错位问题的根因之一) -->
    <Teleport v-if="s.visible" to="body">
        <div class="alpha-confirm-overlay" @click.self="close(false)">
            <div
                class="alpha-confirm-dialog"
                :class="{ 'alpha-confirm-dialog--danger': s.danger }"
                @click.stop
            >
                <div class="alpha-confirm-dialog__title">{{ s.title }}</div>
                <div v-if="s.message" class="alpha-confirm-dialog__message">{{ s.message }}</div>
                <div class="alpha-confirm-dialog__actions">
                    <!-- 2026-09-22: cancelText 为空串时隐藏取消按钮 (纯提示场景单按钮) -->
                    <button
                        v-if="s.cancelText"
                        class="alpha-confirm-dialog__btn alpha-confirm-dialog__btn--cancel"
                        @click="close(false)"
                    >{{ s.cancelText }}</button>
                    <button
                        class="alpha-confirm-dialog__btn alpha-confirm-dialog__btn--confirm"
                        :class="{ 'alpha-confirm-dialog__btn--danger': s.danger }"
                        autofocus
                        @click="close(true)"
                    >{{ s.confirmText }}</button>
                </div>
            </div>
        </div>
    </Teleport>
</template>
