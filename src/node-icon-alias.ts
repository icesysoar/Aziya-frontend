/**
 * node-icon-alias.ts — Houdini `IconMapping` 式的图标别名表（2026-12-01）。
 *
 * Houdini 的 `IconMapping` 是“旧名 := 新名”的行级表，用来让历史节点 / 包 / 文档里的
 * 图标名在改名后仍然命中同一枚字形。Aziya 的图标目录从 32 枚开始，包侧声明的 key
 * 会漂（`db` / `file` / `image` / `container` 等），没有统一别名层时，改名就等于断引用。
 *
 * 本表只负责“名字归一”：
 *   - 键是旧名 / 同义名（包里写的 `canvas.icon`）；
 *   - 值是规范 key（必须落在 `TYPE_ICON_GLYPHS` 里）；
 *   - 消费侧在 `catalogGlyph()` 里先走本表再查目录，避免“有名字没字形”。
 */

export const ICON_ALIAS_MAP: Readonly<Record<string, string>> = {
  // 数据源 / 数据库
  'data-source': 'data',
  'data_source': 'data',
  'db': 'data',
  'database-icon': 'data',
  'node': 'data',
  'source': 'data',
  'input': 'data',

  // 文件 / 文本
  'file': 'file-text',
  'text-file': 'file-text',
  'document': 'file-text',
  'content': 'file-text',
  'note': 'file-text',

  // 图片 / 素材 IO
  'picture': 'image',
  'load-image': 'image',
  'image-icon': 'image',
  'save-image': 'imageSave',
  'output-image': 'imageSave',
  'store-image': 'imageSave',

  // 蓝图 / 容器
  'block': 'blueprint',
  'container': 'blueprint',
  'subgraph': 'blueprint',
  'network': 'blueprint',

  // 代码 / Python
  'script': 'python',
  'py': 'python',
  'program': 'python',

  // 聊天 / LLM
  'message': 'chat',
  'conversation': 'chat',
  'dialog': 'chat',
  'llm': 'chat',
  'bot': 'chat',
  'assistant': 'chat',

  // 日志 / 终端
  'terminal': 'log',
  'console': 'log',
  'trace': 'log',

  // 图表 / 图形
  'chart': 'chart',
  'graph': 'graph',
  'network-graph': 'graph',
  'relations': 'graph',
  // 旧「合并」自画字形已退役（2026-12-21）：老包/旧映射里还写 merge 的，归一到已有 graph。
  'merge': 'graph',

  // 布局 / 白板
  'canvas': 'layout',
  'board': 'layout',
  'workspace': 'layout',

  // 用户 / 助手
  'user': 'user',
  'person': 'user',
  'account-user': 'user',

  // 生成 / 增强
  'sparkle': 'sparkles',
  'generation': 'sparkles',
  'enhance': 'sparkles',
  'ai': 'sparkles',
  'creative': 'sparkles',

  // 通过 / 断言
  'ok': 'check',
  'success': 'check',
  'assert': 'check',

  // 目录 / 大纲
  'book': 'book-open',
  'outline': 'book-open',
  'library': 'book-open',
  'index': 'book-open',

  // 文本 / 代码
  'text': 'text',
  'prompt': 'text',
  'code': 'code',
  'programming': 'code',

  // 模型 / 算力
  'model': 'cpu',
  'gpu': 'cpu',
  'compute': 'cpu',

  // 监控 / 评分
  'meter': 'gauge',
  'monitor': 'gauge',
  'stat': 'gauge',

  // 表格 / 列表
  'row': 'table',
  'grid': 'table',
  'list': 'list',
  'sidebar': 'list',

  // 警告 / 风险
  'warning': 'warn',
  'error': 'warn',
  'danger': 'warn',
  'alert': 'warn',

  // 日历 / 计划
  'date': 'calendar',
  'time': 'calendar',
  'plan': 'calendar',
  'schedule': 'calendar',

  // 设置 / 拼图
  'settings': 'puzzle',
  'config': 'puzzle',
  'options': 'puzzle',

  // 交换 / 重排
  'exchange': 'swap',
  'reverse': 'swap',

  // 刷新 / 重跑
  'reload': 'refresh',
  'retry': 'refresh',
  'rerun': 'refresh',

  // 筛选
  'screen': 'filter',
  'select': 'filter',

  // 网络 / 外网
  'web': 'globe',
  'browser': 'globe',
  'internet': 'globe',

  // 发送
  'deliver': 'send',
  'notify': 'send',

  // 编辑
  'pencil': 'edit',
  'write': 'edit',
  'draft': 'edit',

  // 账户 / 钱包
  'account': 'wallet',
  'money': 'wallet',
  'finance': 'wallet',

  // 参数
  'parameter': 'param',
  'slider': 'param',
  'controls': 'param',
  'option': 'param',
};

/**
 * 把任意图标 key 归一到规范 key。
 * 未命中的 key 原样返回（后续由 `catalogGlyph` 判已知 / 未知并画兜底）。
 */
export function resolveIconAlias(key: unknown): string {
  const k = String(key || '').trim();
  if (!k) return k;
  return ICON_ALIAS_MAP[k] || k;
}
