import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Save, ShieldAlert } from "lucide-react";
import { getSettings, saveSettings } from "@/lib/api";
import { Layout } from "@/components/layout";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { ProvidersCard } from "@/components/providers-card";
import { useToast } from "@/components/toaster";

export function SettingsPage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const { data: settings, isLoading } = useQuery({ queryKey: ["settings"], queryFn: getSettings });

  const [retentionDays, setRetentionDays] = React.useState("90");
  const [noReferrer, setNoReferrer] = React.useState(true);

  // 查询返回后同步表单初值
  React.useEffect(() => {
    if (settings) {
      setRetentionDays(String(settings.retentionDays));
      setNoReferrer(settings.noReferrer);
    }
  }, [settings]);

  const save = useMutation({
    mutationFn: () =>
      saveSettings({
        retentionDays: Math.min(3650, Math.max(7, Number(retentionDays) || 90)),
        noReferrer,
      }),
    onSuccess: () => {
      toast({ message: "已保存" });
      queryClient.invalidateQueries({ queryKey: ["settings"] });
    },
    onError: (e) => toast({ message: e.message, variant: "error" }),
  });

  if (isLoading || !settings) {
    return (
      <Layout>
        <main className="mx-auto w-full max-w-2xl space-y-4 px-4 py-6">
          <Skeleton className="h-8 w-32" />
          <Skeleton className="h-52 w-full rounded-xl" />
          <Skeleton className="h-32 w-full rounded-xl" />
        </main>
      </Layout>
    );
  }

  return (
    <Layout>
      <main className="mx-auto w-full max-w-2xl px-4 pb-16 pt-6">
        <h1 className="text-xl font-semibold">设置</h1>
        <p className="mt-1 text-sm text-muted-foreground">AI 服务与数据保留策略。鉴权由 Cloudflare Access 负责,这里没有密码。</p>

        {!settings.encryptionEnabled && (
          <div className="mt-4 flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
            <ShieldAlert className="mt-0.5 size-4 shrink-0" />
            <span>
              未设置 ENCRYPTION_KEY,提供商 API Key 将明文存库。建议:
              <code className="rounded bg-destructive/10 px-1">wrangler secret put ENCRYPTION_KEY</code>
            </span>
          </div>
        )}

        <div className="mt-5">
          <ProvidersCard />
        </div>

        <form
          className="mt-4 grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <Card>
            <CardHeader>
              <CardTitle className="text-base">数据保留</CardTitle>
              <CardDescription>已读文章超过保留天数后自动清理,收藏的文章永久保留。</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid max-w-xs gap-1.5">
                <Label htmlFor="retention">保留天数</Label>
                <Input
                  id="retention"
                  type="number"
                  min={7}
                  max={3650}
                  value={retentionDays}
                  onChange={(e) => setRetentionDays(e.target.value)}
                />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">页面策略</CardTitle>
              <CardDescription>
                给页面响应加{" "}
                <code className="rounded bg-muted px-1 py-0.5 text-[0.85em]">Referrer-Policy: no-referrer</code>
                ,让图片请求不带 Referer —— B 站、微博等图床会拦第三方 referer(403)。
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="no-referrer" className="text-sm font-normal">
                  图片请求不携带 Referer
                </Label>
                <Switch id="no-referrer" checked={noReferrer} onCheckedChange={setNoReferrer} />
              </div>
            </CardContent>
          </Card>

          <div className="flex justify-end">
            <Button type="submit" disabled={save.isPending}>
              <Save />
              {save.isPending ? "保存中…" : "保存设置"}
            </Button>
          </div>
        </form>
      </main>
    </Layout>
  );
}
