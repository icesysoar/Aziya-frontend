/**
 * element-picker.ts —— 壳内「点一下拾取元素」的页内脚本（渲染层与 mock 层共用一份）
 * ============================================================================
 * 为什么放在 lib：拾取必须发生在**页面自己的坐标系里**（`elementFromPoint(clientX, clientY)`），
 * 不做 Electron 窗口坐标 → 页面 CSS 像素的换算，DPR / 缩放 / 窗口位置一概不碰。
 * 这段脚本由壳视图用 `webview.executeJavaScript` 注入，选择器算法与
 * `src/mock/browser-selector.ts` 里的 PICK / SNAPSHOT 是同一份（SELECTOR_HELPERS 只在这里定义）。
 *
 * 契约：
 *   · POINT_PICK_INJECTED_FN 求值成一个 Promise，点选成功 resolve JSON 字符串，
 *     取消（Esc / 再点按钮）resolve `{cancelled:true}`；
 *   · STOP_PICK_INJECTED_FN 让正在跑的那一份就地收摊（供「再次点按钮」用）；
 *   · HIGHLIGHT_INJECTED_FN 按存下来的主定位符回点一次，画 2 秒高亮框自证。
 * ⚠ 本文件里不许出现反引号：脚本整体是模板字符串，反引号会当场截断它。
 */

/** 与 browser-selector.ts 的 cssPathOf / xpathOf 同形的页内实现（改一处必须同步另一处） */
export const SELECTOR_HELPERS = `function nthOfType(el){var s=el.parentElement?el.parentElement.children:([el]);var t=el.tagName.toLowerCase();var n=0;for(var i=0;i<s.length;i++){if(s[i].tagName.toLowerCase()===t)n++;if(s[i]===el)return n;}return 1;}
function seg(el){var t=el.tagName.toLowerCase();if(el.id)return '#'+el.id;var c=(el.className||'').toString().trim().split(/\\s+/).filter(Boolean)[0];if(c){var h=/--[A-Za-z0-9_]{6,}$/.exec(c);if(h&&h.index>0&&c.slice(0,h.index).indexOf('"')<0)return t+'[class*="'+c.slice(0,h.index)+'"]';return t+'.'+c;}var s=el.parentElement?el.parentElement.children:([el]);var n=0;for(var i=0;i<s.length;i++){n++;if(s[i]===el)return t+':nth-child('+n+')';}return t+':nth-child(1)';}
function cssOf(el){var c=[];var cur=el;while(cur){c.unshift(seg(cur));cur=cur.parentElement;}return c.join(' > ');}
function xpOf(el){var c=[];var cur=el;while(cur){c.unshift('/'+cur.tagName.toLowerCase()+'['+nthOfType(cur)+']');cur=cur.parentElement;}return c.join('');}`

/** 点选器：hover 画高亮框，捕获阶段拦 click 算定位符；Esc / 再点按钮退出。 */
export const POINT_PICK_INJECTED_FN = `(function(){${SELECTOR_HELPERS}
  var API_KEY='__AZIYA_ELEMENT_PICK__';
  var existing=window[API_KEY];
  if(existing){try{existing.stop()}catch(e){}return Promise.resolve(JSON.stringify({cancelled:true}));}
  return new Promise(function(resolve){
    var done=false;
    var current=null;
    var api={stop:function(){finish({cancelled:true})}};
    var box=document.createElement('div');
    var tip=document.createElement('div');
    box.setAttribute('data-aziya-pick','box');
    tip.setAttribute('data-aziya-pick','tip');
    function style(el,obj){for(var k in obj){el.style[k]=obj[k];}}
    style(box,{position:'fixed',zIndex:'2147483647',pointerEvents:'none',border:'2px solid #249c92',background:'rgba(36,156,146,0.14)',boxShadow:'0 0 0 2px rgba(36,156,146,0.35)',borderRadius:'2px',display:'none'});
    style(tip,{position:'fixed',zIndex:'2147483647',pointerEvents:'none',maxWidth:'420px',padding:'3px 6px',borderRadius:'4px',background:'rgba(18,18,20,0.88)',color:'#fff',font:'12px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace',whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis',display:'none'});
    document.documentElement.appendChild(box);
    document.documentElement.appendChild(tip);
    function cleanup(){
      try{document.removeEventListener('mousemove',onMove,true)}catch(e){}
      try{window.removeEventListener('mousemove',onMove,true)}catch(e){}
      try{window.removeEventListener('mousedown',swallow,true)}catch(e){}
      try{window.removeEventListener('mouseup',swallow,true)}catch(e){}
      try{window.removeEventListener('pointerdown',swallow,true)}catch(e){}
      try{window.removeEventListener('pointerup',swallow,true)}catch(e){}
      try{window.removeEventListener('click',onClick,true)}catch(e){}
      try{window.removeEventListener('submit',swallow,true)}catch(e){}
      try{window.removeEventListener('keydown',onKey,true)}catch(e){}
      try{window.removeEventListener('scroll',onScroll,true)}catch(e){}
      try{window.removeEventListener('resize',onScroll,true)}catch(e){}
      try{box.remove()}catch(e){}
      try{tip.remove()}catch(e){}
      try{if(window[API_KEY]===api)delete window[API_KEY]}catch(e){}
    }
    function finish(r){if(done)return;done=true;cleanup();resolve(JSON.stringify(r));}
    function hit(e){try{return document.elementFromPoint(e.clientX,e.clientY)||null}catch(err){return null}}
    function paint(el){
      current=el;
      if(!el){box.style.display='none';tip.style.display='none';return;}
      var b=el.getBoundingClientRect();
      box.style.display='block';box.style.left=b.left+'px';box.style.top=b.top+'px';box.style.width=b.width+'px';box.style.height=b.height+'px';
      var sc='';try{sc=cssOf(el)}catch(err){}
      tip.style.display='block';
      tip.textContent=el.tagName.toLowerCase()+(sc?'  '+sc:'');
      var tx=Math.max(6,Math.min(b.left,window.innerWidth-420));
      var ty=b.top>26?b.top-24:b.bottom+6;
      tip.style.left=tx+'px';tip.style.top=Math.max(4,ty)+'px';
    }
    function onMove(e){if(done)return;var el=hit(e);if(el===current)return;paint(el);}
    function swallow(e){if(done)return;e.stopPropagation();if(e.stopImmediatePropagation)e.stopImmediatePropagation();if(e.type==='submit'&&e.preventDefault)e.preventDefault();}
    function onClick(e){
      if(done)return;
      if(typeof e.button==='number'&&e.button!==0)return;
      e.preventDefault();
      e.stopPropagation();
      if(e.stopImmediatePropagation)e.stopImmediatePropagation();
      var el=hit(e)||current||e.target;
      if(!el){finish({cancelled:true});return;}
      if(el.getAttribute&&el.getAttribute('data-aziya-pick')){finish({cancelled:true});return;}
      var selector='',xpath='',text='',count=0,rect=null;
      try{selector=cssOf(el)}catch(err){}
      try{xpath=xpOf(el)}catch(err){}
      try{text=(el.innerText||el.textContent||'').replace(/\\s+/g,' ').trim().slice(0,240)}catch(err){}
      try{count=selector?document.querySelectorAll(selector).length:0}catch(err){count=0}
      try{var b=el.getBoundingClientRect();rect={x:Math.round(b.left),y:Math.round(b.top),w:Math.round(b.width),h:Math.round(b.height)}}catch(err){}
      finish({cancelled:false,selector:selector,xpath:xpath,text:text,anchor_count:count,tag:el.tagName.toLowerCase(),url:location.href,title:document.title,box:rect});
    }
    function onKey(e){if(done)return;if(e.key==='Escape'||e.keyCode===27){e.preventDefault();e.stopPropagation();if(e.stopImmediatePropagation)e.stopImmediatePropagation();api.stop();}}
    function onScroll(){if(current&&!done)paint(current);}
    window[API_KEY]=api;
    window.addEventListener('mousemove',onMove,true);
    window.addEventListener('mousedown',swallow,true);
    window.addEventListener('mouseup',swallow,true);
    window.addEventListener('pointerdown',swallow,true);
    window.addEventListener('pointerup',swallow,true);
    window.addEventListener('click',onClick,true);
    window.addEventListener('submit',swallow,true);
    window.addEventListener('keydown',onKey,true);
    window.addEventListener('scroll',onScroll,true);
    window.addEventListener('resize',onScroll,true);
  });
})()`

/** 让正在跑的点选器就地收摊（「再次点拾取按钮」走这条；没在跑就什么都不做） */
export const STOP_PICK_INJECTED_FN = `(function(){var a=window.__AZIYA_ELEMENT_PICK__;if(a&&typeof a.stop==='function'){try{a.stop()}catch(e){}return 'stopped';}return 'idle';})()`

/** 按主定位符回点一次 + 画 2 秒高亮框（「试跑高亮」自证用） */
export const HIGHLIGHT_INJECTED_FN = `(function(selector){
  try{
    var el=document.querySelector(selector);
    if(!el)return JSON.stringify({ok:false,count:0,error:'这个定位符在当前页面上找不到元素'});
    var count=document.querySelectorAll(selector).length;
    try{el.scrollIntoView({block:'center',inline:'center',behavior:'auto'})}catch(e){}
    var old=document.getElementById('__aziya_highlight__');
    if(old){try{old.remove()}catch(e){}}
    var b=el.getBoundingClientRect();
    var box=document.createElement('div');
    box.id='__aziya_highlight__';
    box.setAttribute('data-aziya-highlight','1');
    box.style.cssText='position:fixed;z-index:2147483647;pointer-events:none;border:2px solid #ff9f0a;background:rgba(255,159,10,0.18);box-shadow:0 0 0 3px rgba(255,159,10,0.30);border-radius:3px;transition:opacity .3s ease;left:'+b.left+'px;top:'+b.top+'px;width:'+b.width+'px;height:'+b.height+'px;';
    document.documentElement.appendChild(box);
    setTimeout(function(){try{box.style.opacity='0'}catch(e){};setTimeout(function(){try{box.remove()}catch(e){}},320)},2200);
    return JSON.stringify({ok:true,count:count,text:(el.innerText||el.textContent||'').trim().slice(0,120)});
  }catch(e){return JSON.stringify({ok:false,count:0,error:String(e&&e.message||e)});}
})`
