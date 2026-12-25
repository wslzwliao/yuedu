import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Download, GitBranch, RefreshCw } from 'lucide-react';

interface UpdateStatusResponse {
  available: boolean;
  reason?: string;
  branch?: string;
  commit?: string;
  commitMessage?: string;
  remoteUrl?: string;
  dirty?: boolean;
  checkedRemote?: boolean;
  behindCount?: number;
  aheadCount?: number;
  incomingCommits?: string[];
  checkError?: string;
}

interface PullResponse {
  ok: boolean;
  updated?: boolean;
  beforeHash?: string;
  afterHash?: string;
  pullOutput?: string;
  built?: boolean;
  buildLog?: string;
  restartRequired?: boolean;
  error?: string;
}

export function SystemUpdatePanel() {
  const [status, setStatus] = useState<UpdateStatusResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(false);
  const [pulling, setPulling] = useState(false);
  const [rebuildAfterPull, setRebuildAfterPull] = useState(true);
  const [result, setResult] = useState<PullResponse | null>(null);

  const loadStatus = useCallback(async (checkRemote: boolean) => {
    if (checkRemote) setChecking(true);
    else setLoading(true);
    try {
      const res = await fetch(`/api/system/update/status${checkRemote ? '?check=1' : ''}`);
      const data = (await res.json()) as UpdateStatusResponse;
      setStatus(data);
    } catch (err) {
      setStatus({
        available: false,
        reason: err instanceof Error ? err.message : '无法获取更新状态',
      });
    } finally {
      setLoading(false);
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus(false);
  }, [loadStatus]);

  const handlePull = async () => {
    setPulling(true);
    setResult(null);
    try {
      const res = await fetch('/api/system/update/pull', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rebuild: rebuildAfterPull }),
      });
      const data = (await res.json()) as PullResponse;
      setResult(data);
      if (data.ok) {
        void loadStatus(false);
      }
    } catch (err) {
      setResult({
        ok: false,
        error: err instanceof Error ? err.message : '拉取更新请求失败',
      });
    } finally {
      setPulling(false);
    }
  };

  return (
    <div className="space-y-5 pt-6">
      <div>
        <h2 className="text-base font-semibold">手动更新与 Git 同步</h2>
        <p className="text-xs text-[var(--text-secondary)] mt-1">
          适用于本地电脑或 Termux 部署环境（通过 Git 拉取最新代码）；推送代码到 GitHub 请在平台同步面板操作。
        </p>
      </div>

      <div className="p-5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] space-y-4">
        {loading && !status ? (
          <div className="py-6 text-center text-xs text-[var(--text-muted)]">正在读取本地 Git 状态...</div>
        ) : !status?.available ? (
          <div className="flex items-start gap-2.5 text-sm text-[var(--text-secondary)] leading-relaxed">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[var(--text-muted)]" />
            <div className="space-y-1">
              <p className="font-medium text-[var(--text-primary)]">当前环境暂不支持在线拉取更新</p>
              <p className="text-xs text-[var(--text-muted)]">
                {status?.reason || '请在本地 git clone 的项目目录中运行后使用。'}
              </p>
            </div>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
                <span className="text-[var(--text-muted)] block mb-1">当前分支 / 提交</span>
                <p className="font-mono-tabular font-medium flex items-center gap-1.5 text-[var(--text-primary)]">
                  <GitBranch className="w-3.5 h-3.5 text-[var(--accent)]" />
                  <span>{status.branch || 'unknown'}</span>
                  <span className="opacity-60">@{status.commit}</span>
                </p>
                {status.commitMessage && (
                  <p className="text-[var(--text-secondary)] truncate mt-1">{status.commitMessage}</p>
                )}
              </div>

              <div className="p-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
                <span className="text-[var(--text-muted)] block mb-1">远程仓库</span>
                <p className="font-mono-tabular text-[var(--text-primary)] truncate">
                  {status.remoteUrl || '未配置 origin'}
                </p>
                <p className="mt-1 text-[var(--text-muted)]">
                  {status.dirty ? '检测到本地有未提交更改（拉取会被保护性阻止）' : '工作区干净，可安全快进拉取'}
                </p>
              </div>
            </div>

            {status.checkedRemote && (
              <div className="p-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs space-y-1.5">
                {status.checkError ? (
                  <p className="text-[var(--danger)]">检查远程失败：{status.checkError}</p>
                ) : (status.behindCount || 0) > 0 ? (
                  <>
                    <p className="font-medium text-[var(--accent)]">
                      发现 {status.behindCount} 个新提交可更新
                    </p>
                    {status.incomingCommits && status.incomingCommits.length > 0 && (
                      <ul className="space-y-0.5 font-mono-tabular text-[var(--text-secondary)]">
                        {status.incomingCommits.map((line, i) => (
                          <li key={i} className="truncate">
                            · {line}
                          </li>
                        ))}
                      </ul>
                    )}
                  </>
                ) : (
                  <p className="text-[var(--accent)] flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>当前已是最新版本</span>
                  </p>
                )}
              </div>
            )}

            <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
              <input
                type="checkbox"
                checked={rebuildAfterPull}
                onChange={(e) => setRebuildAfterPull(e.target.checked)}
                className="w-4 h-4 accent-[var(--accent)]"
              />
              <span>拉取到新版本后自动执行构建（npm run build，耗时稍长）</span>
            </label>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => void loadStatus(true)}
                disabled={checking || pulling}
                className="h-10 px-4 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs font-medium hover:bg-[var(--bg-subtle)] flex items-center gap-1.5 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
                <span>{checking ? '检查中...' : '检查更新'}</span>
              </button>

              <button
                type="button"
                onClick={() => void handlePull()}
                disabled={pulling || checking || status.dirty}
                className="h-10 px-4 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-medium flex items-center gap-1.5 disabled:opacity-50"
              >
                <Download className={`w-3.5 h-3.5 ${pulling ? 'animate-pulse' : ''}`} />
                <span>{pulling ? '正在更新...' : '拉取更新'}</span>
              </button>
            </div>
          </>
        )}

        {result && (
          <div
            className={`p-3 rounded-lg border text-xs space-y-1.5 ${
              result.ok
                ? 'border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--text-primary)]'
                : 'border-[var(--danger)]/40 bg-[var(--bg-canvas)] text-[var(--danger)]'
            }`}
          >
            {result.ok ? (
              <>
                <p className="font-medium">
                  {result.updated
                    ? `已更新：${result.beforeHash} → ${result.afterHash}${result.built ? '（已完成构建）' : ''}`
                    : '已是最新版本，无需拉取'}
                </p>
                {result.pullOutput && (
                  <pre className="whitespace-pre-wrap break-all font-mono-tabular text-[11px] opacity-80">
                    {result.pullOutput}
                  </pre>
                )}
                {result.restartRequired && (
                  <p className="text-[var(--text-secondary)]">
                    提示：请在终端或 Termux 菜单中重启服务以加载最新后端代码，然后刷新网页。
                  </p>
                )}
              </>
            ) : (
              <p>{result.error || '更新失败'}</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
