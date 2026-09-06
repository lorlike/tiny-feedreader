import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { changePassword, getSettings, saveSettings, testAi } from "@/lib/api";
import { Layout } from "@/components/layout";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
      setTestResult({ ok: true, text: `✓ ${res.message}` });
    } catch (e) {
      setTestResult({ ok: false, text: `✗ ${e instanceof Error ? e.message : "测试失败"}` });
    } finally {
      setTesting(false);
    }
  };

  const changePwd = useMutation({
    mutationFn: (formData: FormData) =>
      changePassword(formData.get("current_password") as string, formData.get("new_password") as string),
    onSuccess: () => {
      toast({ message: "密码已修改,其他会话已全部退出" });
      queryClient.invalidateQueries();
    },
    onError: (e) => toast({ message: e.message, variant: "error" }),
  });

  if (isLoading || !settings) {
    return (
      <Layout>
        <main className="mx-auto max-w-xl space-y-4 p-6">
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-40 w-full" />
        </main>
      </Layout>
    );
  }

  return (
    <Layout>
      <main className="mx-auto max-w-xl px-4 pb-16 pt-6">
        <h1 className="mb-4 text-xl font-semibold">设置</h1>

        <Card className="mb-5">
          <CardHeader>
            <CardTitle className="text-base">AI 服务(OpenAI 兼容接口)</CardTitle>
          </CardHeader>
          <CardContent>
            {!settings.encryptionEnabled && (
              <p className="mb-3 text-xs text-destructive">
                未设置 ENCRYPTION_KEY,API Key 将明文存库。建议:wrangler secret put ENCRYPTION_KEY
              </p>
            )}
            <form
              className="grid gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                save.mutate();
              }}
            >
              <Label className="grid gap-1.5">
                Base URL
                <Input value={aiBaseUrl} onChange={(e) => setAiBaseUrl(e.target.value)} placeholder="https://api.deepseek.com/v1" />
              </Label>
              <Label className="grid gap-1.5">
                API Key {settings.hasApiKey && <span className="text-xs text-muted-foreground">(已保存,留空则不修改)</span>}
                <Input
                  type="password"
                  value={aiApiKey}
                  onChange={(e) => setAiApiKey(e.target.value)}
                  placeholder={settings.hasApiKey ? "●●●●●●●●" : "sk-..."}
                  autoComplete="off"
                />
              </Label>
              <Label className="grid gap-1.5">
                模型
                <Input value={aiModel} onChange={(e) => setAiModel(e.target.value)} placeholder="deepseek-chat" />
              </Label>

              <div className="flex items-center gap-3">
                <Button type="button" variant="outline" size="sm" onClick={runTest} disabled={testing}>
                  {testing ? "测试中…" : "测试连接"}
                </Button>
                {testResult && (
                  <span className={`text-xs ${testResult.ok ? "text-emerald-600 dark:text-emerald-400" : "text-destructive"}`}>
                    {testResult.text}
                  </span>
                )}
              </div>

              <h2 className="mt-2 text-sm font-semibold">数据保留</h2>
              <Label className="grid gap-1.5">
                已读文章保留天数(收藏永久保留)
                <Input
                  type="number"
                  min={7}
                  max={3650}
                  value={retentionDays}
                  onChange={(e) => setRetentionDays(e.target.value)}
                />
              </Label>
              <Button type="submit" className="justify-self-start" disabled={save.isPending}>
                保存设置
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">修改密码</CardTitle>
          </CardHeader>
          <CardContent>
            <form
              className="grid gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                changePwd.mutate(new FormData(e.currentTarget));
              }}
            >
              <Label className="grid gap-1.5">
                当前密码
                <Input type="password" name="current_password" required autoComplete="current-password" />
              </Label>
              <Label className="grid gap-1.5">
                新密码(至少 8 位)
                <Input type="password" name="new_password" minLength={8} required autoComplete="new-password" />
              </Label>
              <Button type="submit" variant="outline" className="justify-self-start" disabled={changePwd.isPending}>
                修改并注销所有会话
              </Button>
            </form>
          </CardContent>
        </Card>
      </main>
    </Layout>
  );
}
