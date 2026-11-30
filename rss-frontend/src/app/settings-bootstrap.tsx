import {useEffect} from "react";
import {toast} from "sonner";
import {useAppConfigStoreValue} from "@/shared/storage/app-config-store.ts";
import {useSettingsStore, useSettingsStoreValue} from "@/shared/storage/settings-store.ts";
import {userConfigStore} from "@/shared/storage/user-config-store.ts";
import {setLanguage, type Language} from "@/shared/i18n/i18n.ts";
import {useI18n} from "@/shared/i18n/use-i18n.ts";

export function SettingsBootstrap() {
  // Both reads are the non-suspense variant: the shell must stay alive when a config
  // request fails (DEF-35). The user gets a toast instead of a blank page, and the
  // queries keep their error so any later retry (or reload) can still surface it.
  const {value: appConfig, error: appConfigError} = useAppConfigStoreValue((state) => state.appConfig);
  const {value: settings, error: settingsError} = useSettingsStoreValue((state) => state.getUserSettings);
  const updateUserId = useSettingsStore((state) => state.updateUserId);
  const updateUserConfigId = userConfigStore((state) => state.updateUserId);
  const {t} = useI18n();

  const defaultUserId = appConfig?.appConfigPayload?.defaultUserId;

  useEffect(() => {
    if (defaultUserId !== undefined) {
      updateUserId(defaultUserId);
      updateUserConfigId(defaultUserId);
    }
  }, [defaultUserId, updateUserId, updateUserConfigId]);

  useEffect(() => {
    if (!settings) {
      return;
    }
    setLanguage(settings.language as Language);
  }, [settings]);

  useEffect(() => {
    if (appConfigError) {
      toast.error(t("common.configLoadError"));
    }
  }, [appConfigError, t]);

  useEffect(() => {
    if (settingsError) {
      toast.error(t("common.settingsLoadError"));
    }
  }, [settingsError, t]);

  return null;
}
