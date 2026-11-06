/** 用户可显式选择的主题;「跟随系统」不是选项,只作为无记录时的初始值 */
export type Theme = "light" | "dark";
type StoredTheme = Theme | "system";
const KEY = "theme";

function prefersDark(): boolean {
  return matchMedia("(prefers-color-scheme: dark)").matches;
}

function readRaw(): StoredTheme | null {
  try {
    const t = localStorage.getItem(KEY);
    return t === "light" || t === "dark" || t === "system" ? t : null;
  } catch {
    return null;
  }
}

/**
 * 当前生效主题。首次访问(无记录)时按系统偏好决定并把结果写入 localStorage,
 * 之后不再跟随系统,直到用户手动切换。
 */
export function getStoredTheme(): Theme {
  const raw = readRaw();
  if (raw === "light" || raw === "dark") return raw;
  const initial: Theme = prefersDark() ? "dark" : "light";
  write(initial);
  return initial;
}

export function toggleTheme(theme: Theme): Theme {
  return theme === "dark" ? "light" : "dark";
}

export function applyTheme(theme: Theme): void {
  write(theme);
  applyClass(theme);
}

/** 挂载时应用已存主题(无记录则按系统偏好初始化并记录);返回取消函数(保留签名,无监听) */
export function initTheme(): () => void {
  applyClass(getStoredTheme());
  return () => {};
}

function write(theme: Theme): void {
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    // 隐私模式等写入失败:仅本次会话生效
  }
}

function applyClass(theme: Theme): void {
  const dark = theme === "dark";
  document.documentElement.classList.toggle("dark", dark);
  document.documentElement.style.colorScheme = dark ? "dark" : "light";
}
