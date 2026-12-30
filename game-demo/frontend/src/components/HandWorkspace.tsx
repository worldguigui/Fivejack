import { memo, type ReactNode } from 'react'

/**
 * 内容工作区：当前选中手牌的版式容器（单人与联机共用）。
 *
 * <p>只负责页面布局，不承载任何手牌特效。手牌外围特效（暗角 / 危险装饰 /
 * 结算纱层 / 圣剑）归属于各自的手牌面板 HandCardPanel，作用范围与锚点
 * 均限定在该组面板内，保证每组手牌的特效互相独立。</p>
 */
interface HandWorkspaceProps {
  children: ReactNode
}

function HandWorkspaceImpl({ children }: HandWorkspaceProps) {
  return (
    <section className="hand-workspace" aria-label="手牌内容工作区">
      <div className="hand-workspace-content">{children}</div>
    </section>
  )
}

export const HandWorkspace = memo(HandWorkspaceImpl)
