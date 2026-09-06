import { Navigate, Route, Routes } from "react-router";
import { useSession } from "./lib/session";
import { AuthPage } from "./pages/auth";
import { ArticlePage } from "./pages/article";
import { FeedsPage } from "./pages/feeds";
import { ListPage } from "./pages/list";
import { SettingsPage } from "./pages/settings";
import { Skeleton } from "./components/ui/skeleton";

export function App() {
  const { session } = useSession();

  if (session === null) {
    return (
      <div className="mx-auto max-w-3xl space-y-4 p-8">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (!session.initialized) return <AuthPage mode="setup" />;
  if (!session.authenticated) return <AuthPage mode="login" />;

  return (
    <Routes>
      <Route path="/" element={<ListPage />} />
      <Route path="/article/:id" element={<ArticlePage />} />
      <Route path="/feeds" element={<FeedsPage />} />
      <Route path="/settings" element={<SettingsPage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
