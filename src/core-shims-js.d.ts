// TypeScript 声明：允许导入 .js 文件（Alpha-Node X 迁移的 Vue 3 组件）
declare module '*.js' {
  import type { Component } from 'vue'
  const component: Component
  export default component
  export * from '*.js'
}

declare module '*.css' {
  const content: string
  export default content
}
