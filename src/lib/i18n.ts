import enMessages from '../../public/_locales/en/messages.json' with { type: 'json' };
import zhCnMessages from '../../public/_locales/zh_CN/messages.json' with { type: 'json' };

export type MessageKey = keyof typeof enMessages;

interface LocaleEntry {
  message: string;
  placeholders?: Record<string, { content: string }>;
}

const EN_DICT = enMessages as Record<MessageKey, LocaleEntry>;
const ZH_DICT = zhCnMessages as Record<MessageKey, LocaleEntry>;

export function getUiLanguage(): string {
  if (typeof chrome !== 'undefined' && typeof chrome.i18n?.getUILanguage === 'function') {
    return chrome.i18n.getUILanguage();
  }
  if (typeof navigator !== 'undefined' && navigator.language) {
    return navigator.language;
  }
  return 'en';
}

export function isChineseLocale(): boolean {
  return /^zh(?:$|[-_])/i.test(getUiLanguage());
}

export function t(key: MessageKey, substitutions?: string | number | Array<string | number>): string {
  const subs =
    substitutions === undefined
      ? []
      : (Array.isArray(substitutions) ? substitutions : [substitutions]).map(String);

  // Resolve directly from the bundled _locales JSON so zh/zh-CN/zh-Hans work reliably across unpacked reloads.
  const entry = (isChineseLocale() ? ZH_DICT : EN_DICT)[key];
  let out = entry.message;
  if (!subs.length || !entry.placeholders) return out;

  for (const [name, def] of Object.entries(entry.placeholders)) {
    const idxMatch = def.content.match(/^\$(\d+)$/);
    if (!idxMatch) continue;
    const val = subs[Number(idxMatch[1]) - 1] ?? '';
    out = out.replace(new RegExp(`\\$${name}\\$`, 'gi'), () => val);
  }
  return out;
}
