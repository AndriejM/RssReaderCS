import {UserConfigSettings} from '@/features/settings/user-config-settings'
import {UserSettings} from '@/features/settings/user-settings.tsx'
import {ProfilesSettings} from '@/features/settings/profiles-settings.tsx'
import {FeedsSettings} from "@/features/settings/feeds-settings.tsx";
import {AppConfigSettings} from "@/features/settings/app-config-settings.tsx";
import {useI18n} from "@/shared/i18n/use-i18n.ts";

function SettingsPage() {
  const {t} = useI18n();
  return (
      // DEF-51: страница настроек жила вообще без landmarks — ни main, ни заголовка.
      <main>
        <h1 className="sr-only">{t("settings.title")}</h1>
        <UserSettings/>
        <ProfilesSettings/>
        <UserConfigSettings/>
        <FeedsSettings/>
        <AppConfigSettings/>
      </main>
  )
}

export const Component = SettingsPage;
