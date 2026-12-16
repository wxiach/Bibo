import { useEffect, useState } from 'react';
import { ManagePanel, type ManageTab } from '@/components/ManagePanel';
import { usePrefs } from '@/components/usePrefs';
import { getUiLanguage, t } from '@/lib/i18n';

function tabFromHash(): ManageTab {
  const hash = window.location.hash.replace(/^#/, '').toLowerCase();
  if (hash === 'settings' || hash === 'snapshots' || hash === 'organize' || hash === 'cache') {
    return hash;
  }
  return 'settings';
}

export function OptionsApp() {
  const { prefs, patchPrefs } = usePrefs();
  const [activeTab, setActiveTab] = useState<ManageTab>(tabFromHash);

  useEffect(() => {
    document.documentElement.lang = getUiLanguage();
    document.title = t('optionsTitle');
  }, []);

  useEffect(() => {
    const onHashChange = () => setActiveTab(tabFromHash());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  return (
    <ManagePanel
      prefs={prefs}
      onPatchPrefs={patchPrefs}
      initialTab={activeTab}
      fullPage
      className="w-full h-screen"
    />
  );
}
