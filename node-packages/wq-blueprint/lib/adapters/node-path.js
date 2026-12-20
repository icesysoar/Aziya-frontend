/**
 * adapters/stubs/node-path.ts —— 浏览器侧 `node:path` 的包内替身。
 *
 * 只实现 `playbook.ts` 真正用到的那几个：join / resolve / basename / dirname。
 * 语义对齐 POSIX 版（浏览器没有盘符概念）。
 */
const path = {
    join(...parts) {
        return parts
            .map((p, i) => (i === 0 ? String(p).replace(/[\\/]+$/, '') : String(p).replace(/^[\\/]+|[\\/]+$/g, '')))
            .filter((p) => p !== '')
            .join('/');
    },
    resolve(...parts) {
        const joined = path.join(...parts);
        return joined.startsWith('/') ? joined : '/' + joined;
    },
    basename(p, ext) {
        const base = String(p).split(/[\\/]/).pop() || '';
        if (ext && base.endsWith(ext))
            return base.slice(0, -ext.length);
        return base;
    },
    dirname(p) {
        const parts = String(p).split(/[\\/]/);
        parts.pop();
        return parts.join('/') || '.';
    },
    extname(p) {
        const base = String(p).split(/[\\/]/).pop() || '';
        const i = base.lastIndexOf('.');
        return i > 0 ? base.slice(i) : '';
    },
    sep: '/',
};
export default path;
