import path from 'node:path'

/** 随包 Node 可执行文件名唯一判据：Windows 是 node.exe，其余平台是 node（与 electron-builder.yml 平台段对齐） */
export function bundledNodeName(platform: NodeJS.Platform | string = process.platform): string {
  return platform === 'win32' ? 'node.exe' : 'node'
}

/** 随包 Node 在 resources 目录下的完整路径（备料、启动器、一致性探针共用） */
export function bundledNodePath(resourcesPath: string, platform: NodeJS.Platform | string = process.platform): string {
  return path.join(resourcesPath, bundledNodeName(platform))
}
