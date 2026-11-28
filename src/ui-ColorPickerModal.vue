<!--
  J3: 颜色拾取器弹窗 (标记/节点颜色共用)
  - 预设色板 (12 色, 与 lib/node-groups.ts 的 DEFAULT_COLORS 同一份)
  - 自定义颜色 (input[type=color] + hex 输入)
  - 透明/清除颜色选项
  - Esc 关闭, 点击遮罩关闭

  用法 (组件式, 挂一次即可):
    <ColorPickerModal />

  或命令式调用:
    import { pickColor } from './ui-ColorPickerModal.vue';
    const color = await pickColor({ current: '#ff0000', allowClear: true });
    if (color) { ... }  // color 可能是 null (清除) 或 '#rrggbb'

  样式仍在全局 css「颜色拾取器」一段, 故本文件不带 <style>。
  由 TS 渲染函数 (ColorPickerModal.ts) 改写为 SFC: 逻辑与 DOM 结构逐条对齐, 未改行为。
  注: 与 ConfirmDialog 不同, 本弹窗原本就没有 Teleport, 迁移时保持原样。
-->
<script lang="ts">
import { defineComponent, ref } from 'vue';
import { DEFAULT_COLORS } from './node-groups.ts';

type PickColorOptions = { current?: string; allowClear?: boolean };

// 命令式调用状态 (单例)
const _pickerState = ref({ visible: false, current: '', allowClear: false });
let _resolvePromise: ((color: string | null) => void) | null = null;

export function pickColor(options: PickColorOptions = {}): Promise<string | null> {
    return new Promise((resolve) => {
        _pickerState.value = {
            visible: true,
            current: options.current || '',
            allowClear: options.allowClear !== false,
        };
        _resolvePromise = resolve;
    });
}

function _close(result: string | null) {
    _pickerState.value = { ..._pickerState.value, visible: false };
    if (_resolvePromise) {
        _resolvePromise(result);
        _resolvePromise = null;
    }
}

if (typeof window !== 'undefined') {
    (window as unknown as Record<string, unknown>).__alphaPickColor = pickColor;
}

export default defineComponent({
    name: 'AlphaColorPickerModal',
    setup() {
        const customColor = ref('#9c9c9c');

        function onKeydown(e: KeyboardEvent) {
            if (!_pickerState.value.visible) return;
            if (e.key === 'Escape') { e.preventDefault(); _close(null); }
        }
        if (typeof window !== 'undefined') {
            window.addEventListener('keydown', onKeydown, true);
        }

        function onCustomInput(e: Event) {
            customColor.value = (e.target as HTMLInputElement).value;
        }
        function onHexChange(e: Event) {
            const v = (e.target as HTMLInputElement).value.trim();
            if (/^#[0-9a-fA-F]{6}$/.test(v)) {
                customColor.value = v;
                _close(v);
            }
        }
        function swatchStyle(c: string) {
            return { background: c };
        }
        function isActive(c: string) {
            return _pickerState.value.current.toLowerCase() === c.toLowerCase();
        }

        return {
            s: _pickerState,
            customColor,
            DEFAULT_COLORS,
            onCustomInput,
            onHexChange,
            swatchStyle,
            isActive,
            pick: (c: string) => _close(c),
            apply: () => _close(customColor.value),
            cancel: () => _close(null),
        };
    },
});
</script>

<template>
    <div v-if="s.visible" class="alpha-colorpicker-overlay" @click.self="cancel()">
        <div class="alpha-colorpicker" @click.stop>
            <div class="alpha-colorpicker__title">选择颜色</div>

            <!-- 预设色板 -->
            <div class="alpha-colorpicker__swatches">
                <div
                    v-for="c in DEFAULT_COLORS"
                    :key="c"
                    class="alpha-colorpicker__swatch"
                    :class="{ 'alpha-colorpicker__swatch--active': isActive(c) }"
                    :style="swatchStyle(c)"
                    :title="c"
                    @click="pick(c)"
                ></div>
            </div>

            <!-- 分隔线 -->
            <div class="alpha-colorpicker__divider"></div>

            <!-- 自定义颜色 -->
            <div class="alpha-colorpicker__custom">
                <label class="alpha-colorpicker__custom-label">自定义</label>
                <input
                    type="color"
                    class="alpha-colorpicker__native-input"
                    :value="s.current || customColor"
                    @input="onCustomInput"
                >
                <input
                    type="text"
                    class="alpha-colorpicker__hex-input"
                    :value="s.current || customColor"
                    placeholder="#rrggbb"
                    @change="onHexChange"
                >
                <button class="alpha-colorpicker__apply-btn" @click="apply()">应用</button>
            </div>

            <!-- 清除颜色 + 取消 -->
            <div class="alpha-colorpicker__actions">
                <button
                    v-if="s.allowClear"
                    class="alpha-colorpicker__btn alpha-colorpicker__btn--clear"
                    @click="cancel()"
                >清除颜色</button>
                <button class="alpha-colorpicker__btn alpha-colorpicker__btn--cancel" @click="cancel()">取消</button>
            </div>
        </div>
    </div>
</template>
