import { NavLink, Outlet, useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { logout } from "@/lib/api";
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
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const handleLogout = async () => {
    await logout();
    queryClient.clear();
    navigate("/", { replace: true });
  };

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
      <button
        type="button"
        onClick={handleLogout}
        className="cursor-pointer text-muted-foreground hover:text-foreground"
      >
        退出
      </button>
    </nav>
  );
}

export { Outlet };
