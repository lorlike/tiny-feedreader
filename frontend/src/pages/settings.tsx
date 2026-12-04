import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PlugZap, Save, ShieldAlert } from "lucide-react";
import { getSettings, saveSettings, testAi } from "@/lib/api";
import { Layout } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/toaster";

export function SettingsPage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const { data: settings, isLoading } = useQuery({ queryKey: ["settings"], queryFn: getSettings });

  const [aiBaseUrl, setAiBaseUrl] = React.useState("");
  const [aiApiKey, setAiApiKey] = React.useState("");
  const [aiModel, setAiModel] = React.useState("");
  const [retentionDays, setRetentionDays] = React.useState("90");
  const [testResult, setTestResult] = React.useState<{ ok: boolean; text: string } | null>(null);
  const [testing, setTesting] = React.useState(false);

  // 查询返回后同步表单初值
  React.useEffect(() => {
    if (settings) {
      setAiBaseUrl(settings.aiBaseUrl);
      setAiModel(settings.aiModel);
      setRetentionDays(String(settings.retentionDays));
    }
  }, [settings]);

  const save = useMutation({
    mutationFn: () =>
      saveSettings({
        aiBaseUrl: aiBaseUrl.trim(),
        aiApiKey: aiApiKey.trim() || undefined,
        aiModel: aiModel.trim(),
        retentionDays: Math.min(3650, Math.max(7, Number(retentionDays) || 90)),
      }),
    onSuccess: () => {
      setAiApiKey("");
      toast({ message: "已保存" });
      queryClient.invalidateQueries({ queryKey: ["settings"] });
    },
    onError: (e) => toast({ message: e.message, variant: "error" }),
  });

  const runTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await testAi({
        ai_base_url: aiBaseUrl.trim(),
        ai_api_key: aiApiKey.trim(),
        ai_model: aiModel.trim(),
      });
      setTestResult({ ok: true, text: res.message });
    } catch (e) {
      setTestResult({ ok: false, text: e instanceof Error ? e.message : "测试失败" });
    } finally {
      setTesting(false);
    }
  };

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

        <form
          className="mt-5 grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <Card>
            <CardHeader>
              <CardTitle className="text-base">AI 服务</CardTitle>
              <CardDescription>
                任意 OpenAI 兼容接口,或 Cloudflare AI Gateway 的 provider 端点(网关需 Worker 配置{" "}
                <code className="rounded bg-muted px-1 py-0.5 text-[0.85em]">AI_GATEWAY_TOKEN</code>)。
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4">
              {!settings.encryptionEnabled && (
                <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                  <ShieldAlert className="mt-0.5 size-4 shrink-0" />
                  <span>
                    未设置 ENCRYPTION_KEY,API Key 将明文存库。建议:<code className="rounded bg-destructive/10 px-1">wrangler secret put ENCRYPTION_KEY</code>
                  </span>
                </div>
              )}

              <div className="grid gap-1.5">
                <Label htmlFor="ai-base-url">Base URL</Label>
                <Input
                  id="ai-base-url"
                  value={aiBaseUrl}
                  onChange={(e) => setAiBaseUrl(e.target.value)}
                  placeholder="https://api.deepseek.com/v1"
                />
              </div>

              <div className="grid gap-1.5">
                <div className="flex items-center gap-2">
                  <Label htmlFor="ai-api-key">API Key</Label>
                  {settings.hasApiKey && (
                    <Badge variant="secondary" className="font-normal">
                      已保存
                    </Badge>
                  )}
                </div>
                <Input
                  id="ai-api-key"
                  type="password"
                  value={aiApiKey}
                  onChange={(e) => setAiApiKey(e.target.value)}
                  placeholder={settings.hasApiKey ? "留空则不修改" : "sk-..."}
                  autoComplete="off"
                />
              </div>

              <div className="grid gap-1.5">
                <Label htmlFor="ai-model">模型</Label>
                <Input
                  id="ai-model"
                  value={aiModel}
                  onChange={(e) => setAiModel(e.target.value)}
                  placeholder="deepseek-chat"
                />
              </div>

              <Separator />

              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" variant="outline" size="sm" onClick={runTest} disabled={testing}>
                  <PlugZap />
                  {testing ? "测试中…" : "测试连接"}
                </Button>
                {testResult && (
                  <span
                    className={`text-xs ${testResult.ok ? "text-emerald-600 dark:text-emerald-400" : "text-destructive"}`}
                  >
                    {testResult.ok ? "✓" : "✗"} {testResult.text}
                  </span>
                )}
              </div>
            </CardContent>
          </Card>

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
