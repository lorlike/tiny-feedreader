import * as React from "react";
import { Moon, Sun } from "lucide-react";
import { applyTheme, getStoredTheme, toggleTheme, type Theme } from "@/lib/theme";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

function labelFor(theme: Theme) {
  return theme === "dark" ? "深色模式" : "浅色模式";
}

/** 顶栏主题切换:浅色 / 深色,持久化到 localStorage */
export function ThemeToggle() {
  const [theme, setTheme] = React.useState<Theme>(getStoredTheme);

  const pick = (next: Theme) => {
    setTheme(next);
    applyTheme(next);
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={`主题:${labelFor(theme)}`}>
          <Sun className="size-4 scale-100 rotate-0 transition-all dark:scale-0 dark:-rotate-90" />
          <Moon className="absolute size-4 scale-0 rotate-90 transition-all dark:scale-100 dark:rotate-0" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => pick("light")}>
          <Sun /> 浅色
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => pick("dark")}>
          <Moon /> 深色
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => pick(toggleTheme(theme))} className="text-muted-foreground">
          切换为{theme === "dark" ? "浅色" : "深色"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
