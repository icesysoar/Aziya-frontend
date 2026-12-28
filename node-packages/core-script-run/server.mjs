// core.script.run 后端执行器：与前端同一份定义与解释器
import { SCRIPT_RUN_DEF } from './index.mjs'

export const executors = { 'core.script.run': SCRIPT_RUN_DEF.execute }
