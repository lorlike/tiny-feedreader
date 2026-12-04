import { NavLink, Outlet } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { LogOut } from "lucide-react";
import { getMe } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme-toggle";

/** 全局顶栏 + 页面出口 */
export function Layout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b bg-background/80 px-4 py-2 backdrop-blur supports-[backdrop-filter]:bg-background/60 sm:px-6 lg:h-14 lg:flex-nowrap lg:py-0">
        <NavLink to="/" className="font-semibold tracking-tight">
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

  return (
    <nav className="flex items-center gap-1 text-sm">
      <ThemeToggle />
      <Button variant="ghost" size="sm" asChild>
        <NavLink to="/feeds" className={({ isActive }) => (isActive ? "bg-accent text-accent-foreground" : "")}>
          订阅源
        </NavLink>
      </Button>
      <Button variant="ghost" size="sm" asChild>
        <NavLink to="/settings" className={({ isActive }) => (isActive ? "bg-accent text-accent-foreground" : "")}>
          设置
        </NavLink>
      </Button>
      {me && (
        <span className="mx-1 hidden max-w-40 truncate text-xs text-muted-foreground sm:inline" title={me.email}>
          {me.email}
        </span>
      )}
      {me?.accessLogoutUrl && (
        // Access 登出:清掉 CF_Authorization cookie 后回到 Access 登录页
        <Button variant="ghost" size="icon" asChild aria-label="退出">
          <a href={me.accessLogoutUrl}>
            <LogOut />
          </a>
        </Button>
      )}
    </nav>
  );
}

export { Outlet };
