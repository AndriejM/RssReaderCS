import {useAppConfigStore, useAppConfigStoreAsync} from "@/shared/storage/app-config-store.ts";
import {useUserStoreValue} from "@/shared/storage/user-store.ts";

import {Card, CardAction, CardContent, CardHeader, CardTitle,} from "@/shared/ui/kit/card"
import type {AppConfig} from "@/shared/model/types.ts";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from "@/shared/ui/kit/table.tsx";
import {AppConfigModify} from "@/features/settings/app-config-modify.tsx";
import {Button} from "@/shared/ui/kit/button.tsx";
import useAppConfigModifyStore from "@/shared/storage/appConfig-modify-store.ts";
import {useI18n} from "@/shared/i18n/use-i18n.ts";
import {toast} from "sonner";
import {getLanguage, translateFor} from "@/shared/i18n/i18n.ts";

export function AppConfigSettings() {
  const appConfig = useAppConfigStoreAsync((state) => state.appConfig);
  const appConfigSave = useAppConfigStore((state) => state.saveAppConfig.trigger);
  const setCurrentUser = useAppConfigStore((state) => state.setCurrentUser.trigger);
  // Non-suspense чтение: упавший GET /user/find не должен ронять карточку (DEF-35).
  const {value: users} = useUserStoreValue((state) => state.getUser);
  const {openAppConfigModify} = useAppConfigModifyStore();
  const { t } = useI18n();

  const defaultUserId = appConfig?.appConfigPayload?.defaultUserId;
  const currentUser = users?.find((u) => u.id === defaultUserId);

  async function modifyApp(newAppConfig: AppConfig) {
    const nextDefaultUserId = newAppConfig.appConfigPayload.defaultUserId;
    try {
      await appConfigSave(newAppConfig);
      if (nextDefaultUserId !== defaultUserId) {
        // Смена текущего пользователя идёт через set-current-user (он валидирует
        // пользователя и перезапускает планировщик под нового) — тот же путь, что
        // и у селектора в шапке, с перезагрузкой страницы, чтобы шапка и читалка
        // подхватили нового пользователя.
        await setCurrentUser(nextDefaultUserId);
        window.location.reload();
        return;
      }
      // Язык здесь не меняется, но translateFor(getLanguage()) — устоявшийся
      // паттерн тостов (DEF-25).
      toast.success(translateFor(getLanguage(), "settings.appConfig.saved"));
    } catch {
      toast.error(t("settings.appConfig.saveError"));
    }
  }

  return (
      <>
        <AppConfigModify/>
        <div className="flex justify-center pt-5" >
          <Card className="w-3/4">
            <CardHeader>
              <CardTitle>{t("settings.appConfig.title")}</CardTitle>
              <CardAction>
                <Button variant="outline" onClick={() => {
                  openAppConfigModify({
                    title: t("settings.appConfig.modifyTitle"),
                    description: t("settings.appConfig.modifyDesc"),
                    cancelLabel: t("common.cancel"),
                    actionLabel: t("common.modify"),
                    onAction: (appConfig: AppConfig) => {void modifyApp(appConfig);},
                    onCancel: () => { },
                    appConfig: appConfig
                  });
                }}
                >{t("settings.appConfig.modify")}</Button>
              </CardAction>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("common.name")}</TableHead>
                    <TableHead>{t("settings.appConfig.value")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                      <TableRow>
                        <TableCell>{t("appconfig.userLabel")}</TableCell>
                        <TableCell>
                          {currentUser
                              ? `${currentUser.id} · ${currentUser.userName}`
                              : String(defaultUserId ?? "")}
                        </TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell>{t("appconfig.cleanLabel")}</TableCell>
                        <TableCell>{appConfig.appConfigPayload?.daysForCleanRssItems}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell>{t("appconfig.setReadLabel")}</TableCell>
                        <TableCell>{appConfig.appConfigPayload?.daysForSetRead}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell>{t("appconfig.setClickedLabel")}</TableCell>
                        <TableCell>{appConfig.appConfigPayload?.isSetClickedRssToRead ? t("common.yes") : t("common.no")}</TableCell>
                      </TableRow>
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </div>
      </>
  )
}