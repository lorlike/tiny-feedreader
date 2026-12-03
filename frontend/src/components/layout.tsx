import { NavLink, Outlet } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { getMe } from "@/lib/api";
import { ThemeToggle } from "@/components/theme-toggle";

/** 全局顶栏 + 页面出口 */
export function Layout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b bg-card px-4 py-2.5 sm:px-6">
        <NavLink to="/" className="font-bold tracking-wide">
          tiny-feedreader
        </NavLink>
        <NavLinks />
      </header>
      {children}
    </div>
  );
}

function NavLinks() {
  // 鉴权在边缘完成;这里只拿身份来显示邮箱和 Access 的登出入口
  const { data: me } = useQuery({ queryKey: ["me"], queryFn: getMe, staleTime: 10 * 60_000 });

  const linkCls = ({ isActive }: { isActive: boolean }) =>
    isActive ? "text-foreground" : "text-muted-foreground hover:text-foreground";

  return (
    <nav className="flex items-center gap-3 text-sm">
      <ThemeToggle />
      <NavLink to="/feeds" className={linkCls}>
        订阅源
      </NavLink>
      <NavLink to="/settings" className={linkCls}>
        设置
      </NavLink>
      {me && (
        <span className="hidden text-muted-foreground sm:inline" title={me.email}>
          {me.email}
        </span>
      )}
      {me?.accessLogoutUrl && (
        // Access 登出:清掉 CF_Authorization cookie 后回到 Access 登录页
        <a href={me.accessLogoutUrl} className="text-muted-foreground hover:text-foreground">
          退出
        </a>
      )}
    </nav>
  );
}

export { Outlet };
