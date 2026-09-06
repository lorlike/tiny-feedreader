export type Theme = "light" | "dark" | "system";
const KEY = "theme";

export function getStoredTheme(): Theme {
  const t = localStorage.getItem(KEY);
  return t === "light" || t === "dark" || t === "system" ? t : "system";
}

export function resolvedDark(theme: Theme): boolean {
  return theme === "dark" || (theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
}

export function applyTheme(theme: Theme): void {
  localStorage.setItem(KEY, theme);
  applyClass(theme);
}

/** 挂载系统偏好监听(theme = system 时跟随);返回取消函数 */
export function initTheme(): () => void {
  applyClass(getStoredTheme());
  const media = matchMedia("(prefers-color-scheme: dark)");
  const onChange = () => {
    if (getStoredTheme() === "system") applyClass("system");
    // color-scheme 让原生控件(滚动条/表单)跟随
  };
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

function applyClass(theme: Theme): void {
  const dark = resolvedDark(theme);
  document.documentElement.classList.toggle("dark", dark);
  document.documentElement.style.colorScheme = dark ? "dark" : "light";
}
