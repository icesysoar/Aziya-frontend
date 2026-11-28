// node-editor/menu-schema.ts — 统一菜单项 schema（T2.3 单一真相源）
// ============================================================================
// 顶栏菜单(TopMenuFull)与节点内右键菜单(CanvasPanel/GroupLayer, 经 menu-render.ts
// 渲染)共用同一套菜单项结构：
//
//   MenuItem = {
//     id?:       string        // 稳定标识（顶栏场景 = emit 事件名; 亦作测试 key）
//     label:     string        // 显示文本（色板项可为颜色码）
//     icon?:     string        // SVG path d（14x14 stroke 线性图标, renderMenuIcon 渲染）
//     color?:    string        // 色板项：label 前色块背景
//     disabled?: boolean       // 禁用态（置灰、不可点）
//     danger?:   boolean       // 危险操作（红字, 如删除/取消分组）
//     submenu?:  MenuItem[]    // 子菜单（hover 展开）
//     action?:   () => void    // 点击动作（节点内场景; 与 id 二选一）
//   } | null                                  // null = 分隔线
//
// 校验规则（validateMenuItems）：label 必填；action 与 id 至少其一（顶栏 id→emit、
// 节点内 action→闭包）；分隔线(null)透传；submenu 递归校验。
// ============================================================================

export type MenuItem = null | {
  id?: string
  label: string
  icon?: string
  color?: string
  disabled?: boolean
  /** 灰掉时那句「为什么不行」：本仓那条纪律是"摆出来的格子要说得出这一格现在不动" */
  title?: string
  danger?: boolean
  /** 这一档现在生效（参照物 `setChecked`：行尾挂一枚对勾，并给整行打 `mod-checked`）。
   *  与 disabled 是两件事：灰掉是「点不动」，打勾是「点得动，而且现在就是这样」。 */
  checked?: boolean
  submenu?: MenuItem[]
  action?: () => void
}

/**
 * 校验菜单项数组，返回错误列表（空数组 = 合法）。纯函数，供构建处自测/单测用。
 * （参数刻意宽松 any：校验器的职责就是接收并报告非法输入）
 */
export function validateMenuItems(items: any, path = 'items'): string[] {
    const errors: string[] = [];
    if (!Array.isArray(items)) {
        return [`${path}: 必须是数组`];
    }
    items.forEach((item, i) => {
        const at = `${path}[${i}]`;
        if (item === null || item === undefined) return; // 分隔线
        if (typeof item !== 'object') {
            errors.push(`${at}: 必须是对象或 null(分隔线), 实际 ${typeof item}`);
            return;
        }
        if (typeof item.label !== 'string' || item.label.length === 0) {
            errors.push(`${at}.label: 必填非空字符串`);
        }
        if (!item.action && !item.id && !item.submenu) {
            errors.push(`${at}: action 与 id 至少其一 (或提供 submenu)`);
        }
        if (item.action && typeof item.action !== 'function') {
            errors.push(`${at}.action: 必须是函数`);
        }
        if (item.id && typeof item.id !== 'string') {
            errors.push(`${at}.id: 必须是字符串 (顶栏场景作 emit 事件名)`);
        }
        if (item.icon && typeof item.icon !== 'string') {
            errors.push(`${at}.icon: 必须是 SVG path 字符串`);
        }
        if (item.submenu) {
            errors.push(...validateMenuItems(item.submenu, `${at}.submenu`));
        }
    });
    return errors;
}
