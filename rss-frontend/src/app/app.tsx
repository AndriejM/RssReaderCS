import {Outlet} from "react-router-dom";
import {AppHeader} from "@/features/header";
import {ThemeProvider} from "@/shared/ui/components/theme/theme-provider.tsx";
import ConfirmationDialog from "@/shared/ui/components/alert/confirmation-dialog.tsx";
import {Toaster} from "@/shared/ui/kit/sonner.tsx";
import {SettingsBootstrap} from "@/app/settings-bootstrap.tsx";


export function App() {
  // No query is read here on purpose: SettingsBootstrap loads the configuration without
  // suspense, so a failing GET /app-config/get can no longer take the shell down (DEF-35).
  return (
      <ThemeProvider defaultTheme="dark" storageKey="vite-ui-theme">
        <SettingsBootstrap/>
        <div>
          <ConfirmationDialog />
          <Toaster />
          <AppHeader/>
          <Outlet/>
        </div>
      </ThemeProvider>
  );
}
