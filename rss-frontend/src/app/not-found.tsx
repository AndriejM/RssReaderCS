import {Link, useLocation} from "react-router-dom";
import {useI18n} from "@/shared/i18n/use-i18n.ts";
import {Button} from "@/shared/ui/kit/button.tsx";
import {ROUTES} from "@/shared/model/routes.ts";

/**
 * Page for an address that matches no route (DEF-7). It is rendered inside `<App/>`, so the
 * header, the profile selector and the navigation stay usable. The root `errorElement` cannot
 * play this role: it replaces the route that owns it, i.e. the whole shell, leaving a reload
 * button that reloads the same broken address.
 */
export function NotFoundView() {
  const {t} = useI18n();
  const {pathname} = useLocation();

  return (
      <div className="space-y-3 p-6">
        <h1 className="text-lg font-medium">{t("notFound.title")}</h1>
        <p className="break-all text-sm text-muted-foreground">
          {t("notFound.body", {path: pathname})}
        </p>
        <div className="flex gap-3">
          <Button asChild>
            <Link to={ROUTES.RSS_LIST}>{t("notFound.back")}</Link>
          </Button>
          <Button asChild variant="outline">
            <Link to={ROUTES.SETTINGS}>{t("settings.title")}</Link>
          </Button>
        </div>
      </div>
  );
}
