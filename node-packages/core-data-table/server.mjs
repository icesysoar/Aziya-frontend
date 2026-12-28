// core.data.table 后端执行器：与前端同一份定义（数据层经执行上下文 ctx.tdm 注入）
import { DATA_TABLE_DEF } from './index.mjs'

export const executors = { 'core.data.table': DATA_TABLE_DEF.execute }
