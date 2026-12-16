import { useCallback, useEffect, useState } from 'react';
import { Camera, History, Loader2, RotateCcw, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/cn';
import { t } from '@/lib/i18n';
import {
  deleteSnapshot,
  listSnapshots,
  restoreSnapshot,
  saveSnapshot,
  type BookmarkSnapshot,
} from '@/lib/snapshots';

function formatSnapshotTime(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const hhmm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;

  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) return t('timeToday', hhmm);

  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hhmm}`;
}

export function SnapshotsTab({
  rootId,
  busy,
  fullPage = false,
  onBusyChange,
  onRestored,
  onFlash,
}: {
  rootId: string;
  busy: boolean;
  fullPage?: boolean;
  onBusyChange: (busy: boolean) => void;
  onRestored: () => void;
  onFlash: (msg: string) => void;
}) {
  const [snapshots, setSnapshots] = useState<BookmarkSnapshot[]>([]);
  const [loading, setLoading] = useState(false);
  const [workingId, setWorkingId] = useState('');
  const [confirmId, setConfirmId] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const list = await listSnapshots();
      setSnapshots(list);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setConfirmId('');
    setErrorMsg('');
    void reload();
  }, [reload]);

  useEffect(() => {
    onBusyChange(Boolean(workingId));
  }, [workingId, onBusyChange]);

  const handleSaveNow = async () => {
    setErrorMsg('');
    setWorkingId('__save__');
    try {
      const created = await saveSnapshot(rootId, t('snapshotReasonManual'));
      if (created) {
        await reload();
        onFlash(t('snapshotSavedToast'));
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('snapshotSaveFailed'));
    } finally {
      setWorkingId('');
    }
  };

  const handleRestore = async (snap: BookmarkSnapshot) => {
    setErrorMsg('');
    setWorkingId(snap.id);
    setConfirmId('');
    try {
      await restoreSnapshot(rootId, snap);
      await reload();
      onRestored();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('snapshotRestoreFailed'));
    } finally {
      setWorkingId('');
    }
  };

  const handleDelete = async (id: string) => {
    const next = await deleteSnapshot(id);
    setSnapshots(next);
    if (confirmId === id) setConfirmId('');
  };

  return (
    <>
      <div className="flex-none border-b border-line bg-surface px-5 py-2.5">
        <div
          className={cn(
            'flex flex-wrap items-center justify-between gap-2.5',
            fullPage && 'max-w-[740px] mx-auto w-full',
          )}
        >
          <span className="text-xs text-ink2">{t('snapshotBanner')}</span>

          <Button disabled={busy} onClick={handleSaveNow}>
            {workingId === '__save__' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Camera className="w-3.5 h-3.5" />
            )}
            {t('snapshotSaveNowBtn')}
          </Button>
        </div>
      </div>

      {errorMsg && (
        <div className="px-5 py-2 border-b border-line bg-surface">
          <div className={cn(fullPage && 'max-w-[740px] mx-auto w-full')}>
            <Badge variant="danger">{errorMsg}</Badge>
          </div>
        </div>
      )}

      <div
        className={cn(
          'flex-1 min-h-0 overflow-y-auto [scrollbar-width:thin] bg-background',
          fullPage ? 'px-6 py-7 sm:px-8' : 'p-5',
        )}
      >
        <div className={cn(fullPage && 'max-w-[740px] mx-auto w-full')}>
          {loading && (
            <div className="py-16 flex items-center justify-center gap-2 text-xs text-ink3">
              <Loader2 className="w-4 h-4 animate-spin text-accent" />
              <span>{t('loading')}</span>
            </div>
          )}
          {!loading && snapshots.length === 0 && (
            <div className="rounded-xl border border-line bg-surface shadow-[var(--shadow-card)] p-8 flex flex-col items-center justify-center text-center gap-2">
              <History className="w-6 h-6 text-ink3 mb-0.5" />
              <p className="m-0 text-sm font-medium text-ink">{t('snapshotEmptyTitle')}</p>
              <p className="m-0 text-xs text-ink3">{t('snapshotEmptyHint')}</p>
            </div>
          )}
          {!loading && snapshots.length > 0 && (
            <div className="rounded-xl border border-line bg-surface shadow-[var(--shadow-card)] divide-y divide-line overflow-hidden">
              {snapshots.map((snap) => {
                const isRestoring = workingId === snap.id;
                const isConfirming = confirmId === snap.id;

                return (
                  <div
                    key={snap.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 hover:bg-hover/60 transition-colors"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="text-[13px] font-medium text-ink">{snap.reason}</span>
                        <span className="text-xs font-mono text-ink3 tabular-nums">
                          {formatSnapshotTime(snap.createdAt)}
                        </span>
                      </div>
                      <div className="text-xs text-ink2 tabular-nums">
                        {t('snapshotStats', [snap.stats.folderCount, snap.stats.itemCount])}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {isConfirming ? (
                        <>
                          <Button
                            variant="danger"
                            size="sm"
                            disabled={busy}
                            onClick={() => handleRestore(snap)}
                          >
                            {t('snapshotConfirmRestore')}
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={busy}
                            onClick={() => setConfirmId('')}
                          >
                            {t('cancel')}
                          </Button>
                        </>
                      ) : (
                        <>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={busy}
                            onClick={() => setConfirmId(snap.id)}
                          >
                            {isRestoring ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <RotateCcw className="w-3.5 h-3.5" />
                            )}
                            {t('snapshotRestoreBtn')}
                          </Button>
                          <button
                            type="button"
                            title={t('snapshotDeleteTitle')}
                            disabled={busy}
                            onClick={() => handleDelete(snap.id)}
                            className="inline-flex items-center justify-center w-7 h-7 rounded-md text-ink3 hover:bg-danger-soft hover:text-danger cursor-pointer transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
