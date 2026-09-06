import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { login, setup } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** 首次初始化(setup)与登录共用页面;成功后刷新会话状态进入应用 */
export function AuthPage({ mode }: { mode: "setup" | "login" }) {
  const queryClient = useQueryClient();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === "setup") await setup(password);
      else await login(password);
      await queryClient.invalidateQueries({ queryKey: ["session"] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto mt-[18vh] max-w-xs px-4">
      <h1 className="text-xl font-semibold">{mode === "setup" ? "初始化 tiny-feedreader" : "登录 tiny-feedreader"}</h1>
      {mode === "setup" && <p className="mt-2 text-sm text-muted-foreground">首次使用,设置管理员密码后本页面永久关闭。</p>}
      {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
      <form onSubmit={submit} className="mt-4 grid gap-3">
        <Label className="grid gap-1.5">
          密码{mode === "setup" && "(至少 8 位)"}
          <Input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            minLength={mode === "setup" ? 8 : undefined}
            autoFocus
            required
          />
        </Label>
        <Button type="submit" disabled={busy} className="justify-self-start">
          {busy ? "提交中…" : mode === "setup" ? "完成" : "登录"}
        </Button>
      </form>
      {mode === "login" && <p className="mt-4 text-xs text-muted-foreground">登录状态保留 30 天。</p>}
    </main>
  );
}
