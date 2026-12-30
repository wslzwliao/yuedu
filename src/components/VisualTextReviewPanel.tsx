import { Check, X } from 'lucide-react';
import type { VisualTextChangeDraft } from '../lib/characterExtractor';

interface VisualTextReviewPanelProps {
  drafts: VisualTextChangeDraft[];
  onConfirm: (draft: VisualTextChangeDraft) => void;
  onDismiss: (draftId: string) => void;
}

export function VisualTextReviewPanel({
  drafts,
  onConfirm,
  onDismiss,
}: VisualTextReviewPanelProps) {
  if (drafts.length === 0) return null;

  const actionLabel = (action: VisualTextChangeDraft['action']) =>
    action === 'add' ? '新增固定视觉设定' : action === 'update' ? '修改固定视觉设定' : '删除固定视觉设定';

  return (
    <div className="fixed inset-0 z-[90] bg-black/55 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6">
      <section className="w-full max-w-2xl max-h-[85vh] overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-panel)] shadow-2xl flex flex-col">
        <header className="px-5 py-4 border-b border-[var(--border-hairline)]">
          <div className="text-base font-semibold text-[var(--text-primary)]">发现角色固定视觉设定</div>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            以下内容由本次 AI 提炼从目标正文中识别，仅供审核。确认后才会写入角色卡；忽略不会改变现有记录。
          </p>
        </header>
        <div className="overflow-y-auto p-4 space-y-3">
          {drafts.map((draft) => (
            <article key={draft.id} className="rounded-xl border border-[var(--border-hairline)] p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="font-semibold text-[var(--text-primary)]">{draft.name}</div>
                  <div className="text-xs text-[var(--text-secondary)] mt-0.5">{actionLabel(draft.action)}</div>
                </div>
                <span className={`text-xs rounded-full px-2 py-1 ${draft.matchStatus === 'matched' ? 'bg-emerald-500/10 text-emerald-700' : 'bg-amber-500/10 text-amber-700'}`}>
                  {draft.matchStatus === 'matched' ? '已匹配角色卡' : draft.matchStatus === 'ambiguous' ? '角色匹配不唯一' : '未找到角色卡'}
                </span>
              </div>
              {draft.currentDetails && (
                <div className="text-sm">
                  <div className="text-xs text-[var(--text-secondary)] mb-1">角色卡当前记录</div>
                  <div className="rounded-lg bg-[var(--bg-canvas)] p-3 whitespace-pre-wrap break-words">{draft.currentDetails}</div>
                </div>
              )}
              {draft.action !== 'remove' && (
                <div className="text-sm">
                  <div className="text-xs text-[var(--text-secondary)] mb-1">建议写入的内容</div>
                  <div className="rounded-lg bg-[var(--bg-canvas)] p-3 whitespace-pre-wrap break-words">{draft.details}</div>
                </div>
              )}
              <div className="text-xs text-[var(--text-secondary)]">正文依据：{draft.reason}</div>
              {draft.matchStatus !== 'matched' && (
                <div className="text-xs text-amber-700">
                  {draft.matchStatus === 'ambiguous'
                    ? `匹配到多个角色：${draft.matchCandidates.map((item) => item.name).join('、')}。请先整理角色卡名称/别名后重新提炼。`
                    : '没有找到姓名或别名完全匹配的角色卡，因此暂不能保存。'}
                </div>
              )}
              <div className="flex justify-end gap-2 pt-1">
                <button type="button" onClick={() => onDismiss(draft.id)} className="px-3 py-2 rounded-lg text-sm border border-[var(--border-hairline)] text-[var(--text-secondary)]">
                  忽略
                </button>
                <button
                  type="button"
                  disabled={draft.matchStatus !== 'matched'}
                  onClick={() => onConfirm(draft)}
                  className="px-3 py-2 rounded-lg text-sm bg-[var(--accent)] text-white disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1.5"
                >
                  <Check className="w-4 h-4" />
                  确认保存
                </button>
              </div>
            </article>
          ))}
        </div>
        <footer className="px-5 py-3 border-t border-[var(--border-hairline)] flex justify-end">
          <button type="button" onClick={() => drafts.forEach((draft) => onDismiss(draft.id))} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm text-[var(--text-secondary)]">
            <X className="w-4 h-4" /> 全部忽略
          </button>
        </footer>
      </section>
    </div>
  );
}
