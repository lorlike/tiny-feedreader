import * as React from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { applyTheme, getStoredTheme, resolvedDark, type Theme } from "@/lib/theme";
import { Button } from "@/components/ui/button";

const ORDER: Theme[] = ["light", "dark", "system"];

function iconFor(theme: Theme) {
  if (theme === "light") return <Sun className="size-4" />;
  if (theme === "dark") return <Moon className="size-4" />;
  return <Monitor className="size-4" />;
}

function labelFor(theme: Theme) {
  if (theme === "light") return "浅色模式(点击切换为深色)";
  if (theme === "dark") return "深色模式(点击切换为跟随系统)";
  return "跟随系统(点击切换为浅色)";
}

/** 顶栏主题切换:浅色 → 深色 → 跟随系统 循环,持久化到 localStorage */
export function ThemeToggle() {
  const [theme, setTheme] = React.useState<Theme>(getStoredTheme);

  const cycle = () => {
    const next = ORDER[(ORDER.indexOf(theme) + 1) % ORDER.length];
    setTheme(next);
    applyTheme(next);
  };

  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={cycle}
      title={labelFor(theme)}
      aria-label={labelFor(theme)}
    >
      {iconFor(resolvedDark(theme) ? "dark" : "light")}
      <span className="sr-only">{labelFor(theme)}</span>
    </Button>
  );
}
