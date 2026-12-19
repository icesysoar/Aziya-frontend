/* 契约 §11 端口规则闸（P4 控件不当端口 / P6 端口必连显式声明）—— 检查器专用判据实现。
   与 sys-check-shell-package.ts 分开：闸脚本要真跑模块才拿得到 register 期定义，本文件是纯函数，
   单测可直测正反样本；检查器只调用这一份，不另写第二套口径。 */

export interface PortRuleDefinition {
  type?: unknown;
  inputs?: Record<string, unknown>;
  widgets?: Record<string, unknown>;
}

export function portRuleErrors(def: PortRuleDefinition): string[] {
  const errors: string[] = [];
  const label = String(def.type || '(未命名节点)');
  const inputs = def.inputs && typeof def.inputs === 'object' ? def.inputs : {};
  const widgets = def.widgets && typeof def.widgets === 'object' ? def.widgets : {};

  // P4：控件不得当端口 —— 同名口既在 widgets 又在 inputs。旧实现（node-capability.ts 的
  // `if (required[name]) continue`）静默去重把端口吞掉：控件决定外观、端口决定连线语义，
  // 同一个名字占两处必有一条是死的；必须先判红拆干净。
  for (const name of Object.keys(inputs)) {
    if (Object.prototype.hasOwnProperty.call(widgets, name)) {
      errors.push(`契约 §11 P4 控件不得当端口：${label}.${name} 同时出现在 widgets 与 inputs —— 参数归 widgets，数据流才归 inputs，不许同名`);
    }
  }

  // P6：数据输入口必须显式表态 required: true（必连，Houdini opmininputs）/ false（可选）。
  // 不写或写非布尔判红：没表态的口默认「摆上去就能跑」，正是「没连线也能用」的根。
  for (const [name, port] of Object.entries(inputs)) {
    const required = port && typeof port === 'object' ? (port as { required?: unknown }).required : undefined;
    if (typeof required !== 'boolean') {
      errors.push(`契约 §11 P6 输入口必须显式声明 required：${label}.inputs.${name} 缺 required: true|false（true=必连，未接线执行闸拦下；false=可不连）`);
    }
  }
  return errors;
}
