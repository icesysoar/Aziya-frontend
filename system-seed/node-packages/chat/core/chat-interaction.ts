/**
 * chat-interaction.ts — 聊天交互共享状态 (AA3.7)
 * ============================================================================
 * 使用态对话栏(chat-dialog)与输入栏(chat-input)是两个独立板块渲染器,
 * 「引用」跨组件联动需要一个共享单例。模块级 ref, 使用态单一会话足够。
 *
 * 2026-11-12（用户裁定）：引用条**不再显示在输入栏**，改为锚定在被引用消息的下方
 * （常见聊天弹层的形态）。这里除了文本/作者，再记一个被引用消息的**下标**（`quoteAnchorIndex`），
 * 由对话栏按它把面板画在那条消息下面；输入栏仍只消费文本/作者拼 `> 谁：…` 前缀，不再渲染引用条。
 *
 * ⚠ DSH 没有引用功能（`ui-chat/chat` 下无 quote、`MessageIconActions.tsx` 只有 copy/branch/clock），
 * 所以「消息下方引文面板」是**我们的自造项**，不是参照物复刻。
 * ============================================================================
 */
import { ref } from 'vue'
/** 被引用消息文本 (空 = 无引用) */
export const quoteText = ref('')
/** 被引用消息作者 (user/assistant) */
export const quoteAuthor = ref('')
/** 被引用消息在对话栏 `messages` 里的下标；-1 = 不锚定（基因/胶囊注入这类没有消息落点） */
export const quoteAnchorIndex = ref(-1)

export function setQuote(text: string, author: string, anchorIndex = -1) {
  quoteText.value = text
  quoteAuthor.value = author
  quoteAnchorIndex.value = anchorIndex
}

export function clearQuote() {
  quoteText.value = ''
  quoteAuthor.value = ''
  quoteAnchorIndex.value = -1
}
