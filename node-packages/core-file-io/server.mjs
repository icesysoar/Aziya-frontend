// core.file.read / core.file.write 后端执行器：与前端同一份定义（数据层经执行上下文 ctx.tdm / ctx.files 注入）
import { FILE_READ_DEF, FILE_WRITE_DEF } from './index.mjs'

export const executors = {
  'core.file.read': FILE_READ_DEF.execute,
  'core.file.write': FILE_WRITE_DEF.execute,
}
