import { Navigate, Route, Routes } from "react-router";
import { ArticlePage } from "./pages/article";
import { FeedsPage } from "./pages/feeds";
import { ListPage } from "./pages/list";
import { SettingsPage } from "./pages/settings";

/**
 * 鉴权在边缘完成:Cloudflare Access 未放行的请求根本到不了 Worker,
 * 因此前端不再有登录/初始化门卫,只有路由。
 */
export function App() {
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
