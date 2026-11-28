// 纯展示工具（从 mock-server.ts 提取，便于单测）：根据标签与渐变生成 SVG data URL 缩略图。
// 2026-10-03 清账：本文件原先整文件挂 @ts-nocheck（假 TS），实际只是三个入口参数没标类型；
// 标上之后真过类型闸，R11 的假 TS 计数因此降一处（那条规矩是「只许减不许增」，这是减的那一侧）。

function svgImage(label: string, c1: string, c2: string): string {
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='600' height='400'>` +
    `<defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'>` +
    `<stop offset='0' stop-color='${c1}'/><stop offset='1' stop-color='${c2}'/></linearGradient></defs>` +
    `<rect width='600' height='400' fill='url(#g)'/>` +
    `<text x='300' y='212' font-size='30' fill='white' text-anchor='middle' font-family='sans-serif'>${label}</text></svg>`
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg)
}

export { svgImage }
