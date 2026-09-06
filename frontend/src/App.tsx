import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Navigate, Route, Routes } from "react-router";
import { getSession } from "./lib/api";
import { AuthPage } from "./pages/auth";
import { ArticlePage } from "./pages/article";
import { FeedsPage } from "./pages/feeds";
import { ListPage } from "./pages/list";
import { SettingsPage } from "./pages/settings";
import { Skeleton } from "./components/ui/skeleton";

export function App() {
  const { data: session, isLoading } = useQuery({
    queryKey: ["session"],
    queryFn: getSession,
    retry: false,
  });

  if (isLoading || !session) {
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

/** 供登录/登出后刷新会话状态 */
export function useRefreshSession() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ["session"] });
}
