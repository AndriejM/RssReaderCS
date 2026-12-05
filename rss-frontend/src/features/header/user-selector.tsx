import {useUserStoreValue} from "@/shared/storage/user-store.ts";
import {useAppConfigStore, useAppConfigStoreValue} from "@/shared/storage/app-config-store.ts";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from "@/shared/ui/kit/select.tsx";
import {useI18n} from "@/shared/i18n/use-i18n.ts";

export function UserSelector() {
  const {t} = useI18n();
  // Non-suspense reads: the selector lives in the header above every page, so a failed
  // GET /user/find or /app-config/get must leave it empty, not blank the whole app.
  const {value: users} = useUserStoreValue((state) => state.getUser);
  const {value: appConfig} = useAppConfigStoreValue((state) => state.appConfig);
  const setCurrentUser = useAppConfigStore((state) => state.setCurrentUser.trigger);

  function refreshPage(){
    window.location.reload();
  }

  const changeUser = (value: string) => {
    setCurrentUser(parseInt(value, 10)).then(() => refreshPage());
  }

  return (
      // The payload is optional at runtime: a partial or reshaped /app-config/get response
      // must not blank the header (the suspense read only guarantees the request settled).
      <Select defaultValue={String(appConfig?.appConfigPayload?.defaultUserId ?? "")} onValueChange={changeUser}>
        <SelectTrigger className="w-[180px]" aria-label={t("nav.profile")}>
          <SelectValue placeholder={t("nav.profile")}/>
        </SelectTrigger>
        <SelectContent>
          {(users ?? []).map((u) => {
                return (
                    <SelectItem key={u.id} value={u.id.toString()}>{u.id} · {u.userName}</SelectItem>
                )
              }
          )
          }
        </SelectContent>
      </Select>
  );
}