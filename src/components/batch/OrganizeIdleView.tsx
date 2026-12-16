import { Check, Loader2, ShieldAlert, ShieldCheck, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { AppSelect } from '@/components/ui/select';
import { cn } from '@/lib/cn';
import { t } from '@/lib/i18n';
import type { ScopeOption } from '@/lib/organizePlan';

export function OrganizeIdleView({
  scopes,
  scopeId,
  onScopeChange,
  aiReady,
  hasPublicMeta,
  grantingPublicMeta,
  fullPage = false,
  totalBookmarks,
  folderCount,
  rootShortcutCount,
  onStart,
  onGrantPublicMeta,
  onOpenSettings,
  errorMsg,
}: {
  scopes: ScopeOption[];
  scopeId: string;
  onScopeChange: (id: string) => void;
  aiReady: boolean;
  hasPublicMeta: boolean;
  grantingPublicMeta: boolean;
  fullPage?: boolean;
  totalBookmarks: number;
  folderCount: number;
  rootShortcutCount: number;
  onStart: () => void;
  onGrantPublicMeta: () => void;
  onOpenSettings?: () => void;
  errorMsg: string;
}) {
  const activeScope = scopes.find((s) => s.id === scopeId) || scopes[0];
  const scopeOptions = scopes.map((s) => ({ value: s.id, label: s.label }));

  return (
    <div
      className={cn(
        'flex-1 min-h-0 overflow-y-auto [scrollbar-width:thin] bg-background',
        fullPage ? 'px-6 py-7 sm:px-8' : 'p-5',
      )}
    >
      <div
        className={cn(
          'rounded-xl border border-line bg-surface shadow-[var(--shadow-card)] p-5 space-y-5',
          fullPage && 'max-w-[740px] mx-auto w-full p-6',
        )}
      >
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-accent shrink-0" />
            <h2 className="m-0 text-[15px] font-semibold text-ink">{t('organizeTitle')}</h2>
          </div>
          <p className="m-0 text-[12.5px] leading-relaxed text-ink2">
            {aiReady ? t('organizeDescReady') : t('organizeDescLocalOnly')}
          </p>
        </div>

        <div className="grid grid-cols-3 max-sm:grid-cols-1 gap-2.5">
          <div className="px-3.5 py-2.5 rounded-lg border border-line bg-background">
            <div className="text-[11.5px] text-ink3">{t('organizeStatBookmarks')}</div>
            <div className="mt-0.5 text-base font-semibold text-ink tabular-nums">{totalBookmarks}</div>
          </div>
          <div className="px-3.5 py-2.5 rounded-lg border border-line bg-background">
            <div className="text-[11.5px] text-ink3">{t('organizeStatFolders')}</div>
            <div className="mt-0.5 text-base font-semibold text-ink tabular-nums">{folderCount}</div>
          </div>
          <div className="px-3.5 py-2.5 rounded-lg border border-line bg-background">
            <div className="text-[11.5px] text-ink3">{t('organizeStatRootShortcuts')}</div>
            <div className="mt-0.5 flex items-baseline gap-1.5">
              <span className="text-base font-semibold text-ink tabular-nums">{rootShortcutCount}</span>
              <span className="text-[11px] text-ink3">{t('organizeStatRootLocked')}</span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex-1 min-w-[216px]">
            <AppSelect
              ariaLabel={t('scopeSelectAria')}
              value={scopeId}
              onValueChange={onScopeChange}
              options={scopeOptions}
              triggerClassName="h-9 text-[13px]"
            />
          </div>

          <Button
            disabled={!activeScope || (activeScope.items.length === 0 && folderCount === 0)}
            onClick={onStart}
            className="h-9 px-4 shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {aiReady ? t('organizeStartBtn') : t('organizeStartLocalBtn')}
          </Button>
        </div>

        {aiReady && !hasPublicMeta && (
          <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg border border-amber-line bg-amber-soft/55 text-xs">
            <div className="flex items-start gap-2 min-w-0">
              <ShieldAlert className="w-3.5 h-3.5 text-amber shrink-0 mt-0.5" />
              <span className="leading-snug text-ink2">{t('organizePublicMetaPermHint')}</span>
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={grantingPublicMeta}
              onClick={onGrantPublicMeta}
              className="shrink-0"
            >
              {grantingPublicMeta && <Loader2 className="w-3 h-3 animate-spin" />}
              {t('organizePublicMetaPermBtn')}
            </Button>
          </div>
        )}

        {!aiReady && onOpenSettings && (
          <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg border border-line bg-background text-xs">
            <span className="text-ink2">{t('organizeLocalKeyHint')}</span>
            <Button variant="outline" size="sm" onClick={onOpenSettings} className="shrink-0">
              {t('organizeGoSettingsBtn')}
            </Button>
          </div>
        )}

        <div className="pt-4 border-t border-line space-y-2 text-xs text-ink2">
          <div className="flex items-start gap-2">
            <Check className="w-3.5 h-3.5 text-emerald shrink-0 mt-0.5 stroke-[2.3]" />
            <span className="leading-relaxed">{t('organizeRuleSafe')}</span>
          </div>
          <div className="flex items-start gap-2">
            <ShieldCheck className="w-3.5 h-3.5 text-ink3 shrink-0 mt-0.5" />
            <span className="leading-relaxed">{t('organizeRuleRespect')}</span>
          </div>
          <div className="flex items-start gap-2">
            <ShieldCheck className="w-3.5 h-3.5 text-ink3 shrink-0 mt-0.5" />
            <span className="leading-relaxed">{t('organizeRuleRoot')}</span>
          </div>
        </div>

        {errorMsg && (
          <div>
            <Badge variant="danger">{errorMsg}</Badge>
          </div>
        )}
      </div>
    </div>
  );
}
