import * as React from "react";
import { Moon, Sun } from "lucide-react";
import { applyTheme, getStoredTheme, toggleTheme, type Theme } from "@/lib/theme";
import { Button } from "@/components/ui/button";

function labelFor(theme: Theme) {
  return theme === "dark" ? "深色模式(点击切换为浅色)" : "浅色模式(点击切换为深色)";
}

/** 顶栏主题切换:浅色 ↔ 深色,持久化到 localStorage */
export function ThemeToggle() {
  const [theme, setTheme] = React.useState<Theme>(getStoredTheme);

  const toggle = () => {
    const next = toggleTheme(theme);
    setTheme(next);
    applyTheme(next);
  };

  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={toggle}
      title={labelFor(theme)}
      aria-label={labelFor(theme)}
    >
      {theme === "dark" ? <Moon className="size-4" /> : <Sun className="size-4" />}
      <span className="sr-only">{labelFor(theme)}</span>
    </Button>
  );
}
