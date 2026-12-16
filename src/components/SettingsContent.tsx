import { useCallback, useEffect, useState } from 'react';
import { Check, Eye, EyeOff, Loader2, Monitor, Moon, ShieldAlert, Sun } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { AppSelect } from '@/components/ui/select';
import {
  hasModelPermission,
  isAiReady,
  MODEL_OPTIONS,
  requestModelPermission,
  testModelConnection,
} from '@/lib/ai';
import { t, type MessageKey } from '@/lib/i18n';
import { getExtensionVersion } from '@/lib/storage';
import { cn } from '@/lib/cn';
import type { AiConfig, Prefs, ThemeMode } from '@/lib/types';

const THEME_OPTIONS: ReadonlyArray<{
  value: ThemeMode;
  labelKey: MessageKey;
  Icon: typeof Sun;
}> = [
  { value: 'auto', labelKey: 'themeAuto', Icon: Monitor },
  { value: 'light', labelKey: 'themeLight', Icon: Sun },
  { value: 'dark', labelKey: 'themeDark', Icon: Moon },
];

export function SettingsContent({
  prefs,
  onPatch,
  fullPage = false,
}: {
  prefs: Prefs;
  onPatch: (patch: Partial<Prefs>, msg?: string) => void;
  fullPage?: boolean;
}) {
  const [showKey, setShowKey] = useState(false);
  const [apiKeyDraft, setApiKeyDraft] = useState(prefs.ai.apiKey);
  const [hasPermission, setHasPermission] = useState(true);
  const [grantingPermission, setGrantingPermission] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  const refreshPermission = useCallback(async () => {
    const granted = await hasModelPermission();
    setHasPermission(granted);
  }, []);

  useEffect(() => {
    setApiKeyDraft(prefs.ai.apiKey);
  }, [prefs.ai.apiKey]);

  useEffect(() => {
    void refreshPermission();
    if (typeof chrome === 'undefined' || !chrome.permissions) return;
    const onPermChange = () => void refreshPermission();
    chrome.permissions.onAdded?.addListener(onPermChange);
    chrome.permissions.onRemoved?.addListener(onPermChange);
    return () => {
      chrome.permissions.onAdded?.removeListener(onPermChange);
      chrome.permissions.onRemoved?.removeListener(onPermChange);
    };
  }, [refreshPermission]);

  const updateAi = (nextPartial: Partial<AiConfig>, msg = t('saved')) => {
    const nextKey = nextPartial.apiKey !== undefined ? nextPartial.apiKey.trim() : prefs.ai.apiKey;
    const nextAi: AiConfig = {
      ...prefs.ai,
      ...nextPartial,
      apiKey: nextKey,
    };
    onPatch({ ai: nextAi }, msg);
  };

  const handleSaveKey = (fromUserAction = false) => {
    const trimmed = apiKeyDraft.trim();
    if (trimmed !== prefs.ai.apiKey) {
      if (fromUserAction && trimmed) {
        void requestModelPermission().then(setHasPermission);
      } else {
        void refreshPermission();
      }
      updateAi({ apiKey: trimmed }, trimmed ? t('settingsApiKeySaved') : t('settingsApiKeyCleared'));
      setTestResult(null);
    }
  };

  const handleGrantPermission = async () => {
    if (grantingPermission) return;
    setGrantingPermission(true);
    const granted = await requestModelPermission();
    setHasPermission(granted);
    setGrantingPermission(false);
    if (granted) {
      setTestResult(null);
      onPatch({}, t('settingsPermissionGranted'));
    } else {
      setTestResult({ ok: false, text: t('errPermissionShort') });
    }
  };

  const handleTestAi = async () => {
    const trimmed = apiKeyDraft.trim();
    if (!trimmed) {
      setTestResult({ ok: false, text: t('settingsEnterApiKeyFirst') });
      return;
    }

    setTesting(true);
    setTestResult(null);
    const granted = (await hasModelPermission()) || (await requestModelPermission());
    setHasPermission(granted);
    if (!granted) {
      setTesting(false);
      setTestResult({ ok: false, text: t('errPermissionShort') });
      return;
    }

    const aiCfg: AiConfig = { ...prefs.ai, apiKey: trimmed };
    if (trimmed !== prefs.ai.apiKey) {
      onPatch({ ai: aiCfg }, t('settingsApiKeySaved'));
    }

    const res = await testModelConnection(aiCfg);
    setTesting(false);
    if (res.ok) {
      setTestResult({ ok: true, text: t('settingsConnectionOk', res.latencyMs) });
    } else {
      setTestResult({ ok: false, text: res.error });
    }
  };

  const version = getExtensionVersion();
  const aiActive = isAiReady(prefs.ai);
  const needsPermission = aiActive && !hasPermission;
  let statusBadgeVariant: 'warning' | 'success' | 'muted' = 'muted';
  let statusBadgeText = t('settingsModelNotConfigured');
  if (needsPermission) {
    statusBadgeVariant = 'warning';
    statusBadgeText = t('settingsModelNeedPermission');
  } else if (aiActive) {
    statusBadgeVariant = 'success';
    statusBadgeText = t('settingsModelEnabled');
  }

  const modelOptions = MODEL_OPTIONS.map((m) => ({ value: m.id, label: t(m.labelKey) }));

  return (
    <div
      className={cn(
        'flex-1 min-h-0 overflow-y-auto [scrollbar-width:thin] bg-background',
        fullPage ? 'px-6 py-7 sm:px-8' : 'p-5',
      )}
    >
      <div className={cn('space-y-5', fullPage && 'max-w-[740px] mx-auto w-full space-y-6')}>
        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2 px-0.5">
            <h2 className="m-0 text-xs font-semibold text-ink2">{t('settingsModelSection')}</h2>
            <Badge variant={statusBadgeVariant}>
              {needsPermission ? (
                <ShieldAlert className="w-3 h-3 stroke-[2.2]" />
              ) : (
                aiActive && <Check className="w-3 h-3 stroke-[2.4]" />
              )}
              {statusBadgeText}
            </Badge>
          </div>

          <div className="rounded-xl border border-line bg-surface shadow-[var(--shadow-card)] divide-y divide-line overflow-hidden">
            <div className="grid grid-cols-[140px_minmax(0,1fr)] max-sm:grid-cols-1 gap-3 px-4 py-3.5">
              <div className="space-y-0.5 pt-0.5">
                <div className="text-[13px] font-medium text-ink">{t('settingsApiKeyLabel')}</div>
                <div className="text-xs text-ink3">{t('settingsApiKeyHint')}</div>
              </div>

              <div className="min-w-0 space-y-2">
                <div className="flex items-center gap-2">
                  <div className="relative flex-1 min-w-0">
                    <Input
                      type={showKey ? 'text' : 'password'}
                      value={apiKeyDraft}
                      onChange={(e) => setApiKeyDraft(e.target.value)}
                      onBlur={() => handleSaveKey(false)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleSaveKey(true);
                      }}
                      placeholder={t('settingsApiKeyPlaceholder')}
                      autoComplete="off"
                      spellCheck={false}
                      className="h-[34px] font-mono text-xs pr-9"
                    />
                    <button
                      type="button"
                      aria-label={showKey ? t('settingsHideApiKey') : t('settingsShowApiKey')}
                      onClick={() => setShowKey((v) => !v)}
                      className="absolute right-1 top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-7 h-7 rounded-sm text-ink3 hover:text-ink hover:bg-hover cursor-pointer transition-colors"
                    >
                      {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                  <Button
                    variant="outline"
                    disabled={testing}
                    onClick={handleTestAi}
                    className="h-[34px] shrink-0"
                  >
                    {testing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    {t('settingsTestConnection')}
                  </Button>
                </div>

                {needsPermission && (
                  <div className="flex items-center justify-between gap-2.5 px-3 py-2 rounded-lg border border-amber-line bg-amber-soft/60 text-xs text-ink">
                    <div className="flex items-start gap-1.5 min-w-0">
                      <ShieldAlert className="w-3.5 h-3.5 text-amber shrink-0 mt-0.5" />
                      <span className="leading-snug text-ink2">{t('settingsPermissionNeeded')}</span>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={grantingPermission}
                      onClick={() => void handleGrantPermission()}
                      className="h-7 shrink-0"
                    >
                      {grantingPermission && <Loader2 className="w-3 h-3 animate-spin" />}
                      {t('settingsGrantPermissionBtn')}
                    </Button>
                  </div>
                )}

                {testResult && (
                  <div>
                    <Badge
                      variant={testResult.ok ? 'success' : 'danger'}
                      className="h-auto py-1 px-2.5 rounded-md leading-snug whitespace-normal break-words max-w-full"
                    >
                      {testResult.text}
                    </Badge>
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-[140px_minmax(0,1fr)] max-sm:grid-cols-1 gap-3 px-4 py-3.5 items-center">
              <div className="space-y-0.5">
                <div className="text-[13px] font-medium text-ink">{t('settingsModelLabel')}</div>
                <div className="text-xs text-ink3">{t('settingsModelHint')}</div>
              </div>

              <div className="min-w-0 max-w-[280px]">
                <AppSelect
                  ariaLabel={t('settingsModelLabel')}
                  value={prefs.ai.model}
                  onValueChange={(model) => updateAi({ model })}
                  options={modelOptions}
                />
              </div>
            </div>
          </div>
        </section>

        <section className="space-y-2">
          <h2 className="m-0 px-0.5 text-xs font-semibold text-ink2">{t('settingsAppearanceSection')}</h2>

          <div className="rounded-xl border border-line bg-surface shadow-[var(--shadow-card)] overflow-hidden">
            <div className="grid grid-cols-[140px_minmax(0,1fr)] max-sm:grid-cols-1 gap-3 px-4 py-3.5 items-center">
              <div className="space-y-0.5">
                <div className="text-[13px] font-medium text-ink">{t('settingsThemeLabel')}</div>
                <div className="text-xs text-ink3">{t('settingsThemeHint')}</div>
              </div>

              <div
                role="radiogroup"
                aria-label={t('settingsThemeLabel')}
                className="inline-flex items-center w-fit p-[3px] rounded-md bg-subtle leading-none"
              >
                {THEME_OPTIONS.map(({ value, labelKey, Icon }) => {
                  const active = prefs.theme === value;
                  const label = t(labelKey);
                  const toastText =
                    value === 'auto' ? t('themeSetAutoToast') : t('themeSetToast', label);
                  return (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => onPatch({ theme: value }, toastText)}
                      className={cn(
                        'inline-flex items-center gap-1.5 h-[26px] px-3 rounded-sm text-[12.5px] cursor-pointer transition-[background-color,color,box-shadow] duration-120',
                        active
                          ? 'bg-surface text-ink font-medium shadow-[var(--shadow-xs)]'
                          : 'text-ink2 hover:text-ink',
                      )}
                    >
                      <Icon className={cn('w-3.5 h-3.5 shrink-0', active ? 'text-accent' : 'text-ink3')} />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        <section className="space-y-2">
          <h2 className="m-0 px-0.5 text-xs font-semibold text-ink2">{t('settingsAboutSection')}</h2>

          <div className="rounded-xl border border-line bg-surface shadow-[var(--shadow-card)] divide-y divide-line overflow-hidden">
            <div className="grid grid-cols-[140px_minmax(0,1fr)] max-sm:grid-cols-1 gap-3 px-4 py-3.5 items-baseline">
              <div className="text-[13px] font-medium text-ink">{t('settingsPrivacyLabel')}</div>
              <p className="m-0 text-[13px] leading-relaxed text-ink2">
                {t('settingsPrivacyText')}
              </p>
            </div>

            {version && (
              <div className="grid grid-cols-[140px_minmax(0,1fr)] max-sm:grid-cols-1 gap-3 px-4 py-3.5 items-center">
                <div className="text-[13px] font-medium text-ink">{t('settingsVersionLabel')}</div>
                <div className="flex items-center gap-2 text-[13px] text-ink">
                  <span className="font-mono font-semibold tracking-[-0.02em]">Bibo</span>
                  <span className="px-2 py-0.5 rounded-full bg-subtle font-mono text-xs text-ink2">
                    {version}
                  </span>
                </div>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
