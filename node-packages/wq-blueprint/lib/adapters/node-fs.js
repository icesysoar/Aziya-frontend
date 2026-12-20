/**
 * adapters/stubs/node-fs.ts —— 浏览器侧 `node:fs` 的包内替身。
 *
 * 为什么需要它：原版 `playbook.ts` 直接 `import fs from 'node:fs'` 读方法库文件
 * （`data/skills/wq-strategy-matrix/playbook.json`）。浏览器没有文件系统，
 * 原宿主构建时把 `node:fs` 外置成宿主垫片，浏览器侧同样是空壳 —— 这是**原版既有行为**，
 * 不是本次移植引入的退化（原仓自带锁 `wq-playbook-browser-safe.test.ts` 钉的就是：
 * "浏览器侧不许崩，且必须说清为什么读不到"）。
 *
 * 所以本替身保持同一语义：读不到就返回空骨架 + 一句说明，绝不静默装作"没有方法"。
 * 差别只在于这里把"为什么"写得比宿主垫片更清楚（宿主垫片只抛，这层给的是可读原因）。
 *
 * ⚠ 若日后想让包真读到方法卡，正确做法是：把 playbook.json 作为 `assets/` 随包交付，
 *   由 v2 的 `ctx.assetUrl()` / 后端 `context.readPackageFile()` 取，
 *   再把内容塞进本模块的 `installFile()` 内存表 —— 不要在这里去拼宿主磁盘路径。
 */
/** 包内可预置的虚拟文件表（key = 绝对路径风格） */
const virtualFiles = new Map();
/** 预置一份虚拟文件（未来接 assets/ 时用） */
export function installFile(filePath, content) {
    virtualFiles.set(String(filePath), String(content));
}
function statOf(content) {
    return {
        mtimeMs: 0,
        size: content.length,
        isFile: () => true,
        isDirectory: () => false,
    };
}
const fs = {
    existsSync(filePath) {
        return virtualFiles.has(String(filePath));
    },
    readFileSync(filePath, _encoding) {
        const content = virtualFiles.get(String(filePath));
        if (content === undefined) {
            throw new Error('ENOENT: 浏览器侧没有文件系统（package-adapter/node-fs）');
        }
        return content;
    },
    statSync(filePath) {
        const content = virtualFiles.get(String(filePath));
        if (content === undefined) {
            throw new Error('ENOENT: 浏览器侧没有文件系统（package-adapter/node-fs）');
        }
        return statOf(content);
    },
    writeFileSync(filePath, content) {
        virtualFiles.set(String(filePath), String(content));
    },
};
export default fs;
