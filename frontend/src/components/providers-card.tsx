import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { GripVertical, Pencil, PlugZap, Plus, Server, Trash2 } from "lucide-react";
import {
  createProvider,
  deleteProvider,
  listProviders,
  reorderProviders,
  testProvider,
  updateProvider,
} from "@/lib/api";
import { PRESETS, baseUrlTag, presetByKey } from "@/lib/ai-presets";
import type { AiProvider, ProviderInput, ProviderKind } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/toaster";

/** AI 提供商列表:拖拽排序 = 降级顺序(上面的先试,失败/限流再试下一个) */
export function ProvidersCard() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const { data, isPending } = useQuery({ queryKey: ["providers"], queryFn: listProviders });

  const [editing, setEditing] = React.useState<AiProvider | null>(null);
  const [creating, setCreating] = React.useState(false);
  const [deleteTarget, setDeleteTarget] = React.useState<AiProvider | null>(null);

  // 拖拽期间用本地顺序,松开后再落库,避免闪回
  const [order, setOrder] = React.useState<number[] | null>(null);
  /** 正在拖的行 / 从把手按下后"武装"的行(只有按在把手上才能拖) */
  const [draggingId, setDraggingId] = React.useState<number | null>(null);
  const [armedId, setArmedId] = React.useState<number | null>(null);
  const providers = React.useMemo(() => {
    const list = data?.providers ?? [];
    if (!order) return list;
    const byId = new Map(list.map((p) => [p.id, p]));
    return order.map((id) => byId.get(id)).filter((p): p is AiProvider => Boolean(p));
  }, [data, order]);

  const invalidate = () => {
    setOrder(null);
    queryClient.invalidateQueries({ queryKey: ["providers"] });
  };

  const reorder = useMutation({
    mutationFn: (ids: number[]) => reorderProviders(ids),
    onError: (e) => toast({ message: e.message, variant: "error" }),
    onSettled: invalidate,
  });

  const toggle = useMutation({
    mutationFn: (p: AiProvider) =>
      updateProvider(p.id, {
        name: p.name,
        kind: p.kind,
        baseUrl: p.baseUrl,
        model: p.model,
        enabled: !p.enabled,
      }),
    onError: (e) => toast({ message: e.message, variant: "error" }),
    onSettled: invalidate,
  });

  const remove = useMutation({
    mutationFn: (id: number) => deleteProvider(id),
    onSuccess: () => toast({ message: "已删除" }),
    onError: (e) => toast({ message: e.message, variant: "error" }),
    onSettled: invalidate,
  });

  const testOne = useMutation({
    mutationFn: (p: AiProvider) =>
      testProvider({ id: p.id, name: p.name, kind: p.kind, baseUrl: p.baseUrl, model: p.model, enabled: p.enabled }),
    onSuccess: (res) => toast({ message: res.message }),
    onError: (e) => toast({ message: e.message, variant: "error" }),
  });

  /** 拖到某一行上方时立即在本地换位(松手才落库) */
  const moveOver = (overId: number) => {
    if (draggingId === null || draggingId === overId) return;
    const ids = providers.map((p) => p.id);
    const from = ids.indexOf(draggingId);
    const to = ids.indexOf(overId);
    if (from < 0 || to < 0) return;
    const next = [...ids];
    next.splice(to, 0, ...next.splice(from, 1));
    setOrder(next);
  };

  const finishDrag = () => {
    setArmedId(null);
    setDraggingId(null);
    if (order) reorder.mutate(order);
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle className="text-base">AI 提供商</CardTitle>
            <CardDescription>
              按从上到下的顺序尝试;失败、超时或限流时自动降级到下一个。流式输出一旦开始就不再切换。
            </CardDescription>
          </div>
          <Button size="sm" onClick={() => setCreating(true)}>
            <Plus />
            添加提供商
          </Button>
        </div>
      </CardHeader>
      <CardContent className="grid gap-2">
        {isPending && <Skeleton className="h-16 w-full rounded-lg" />}

        {!isPending && providers.length === 0 && (
          <p className="rounded-lg border border-dashed px-3 py-8 text-center text-sm text-muted-foreground">
            还没有提供商,点「添加提供商」选一个预设即可。
          </p>
        )}

        <div className="grid gap-2">
          {providers.map((p, index) => (
            <ProviderRow
              key={p.id}
              provider={p}
              index={index}
              draggable={armedId === p.id}
              dragging={draggingId === p.id}
              onArm={(armed) => setArmedId(armed ? p.id : null)}
              onDragStart={() => setDraggingId(p.id)}
              onDragOver={() => moveOver(p.id)}
              onDragEnd={finishDrag}
              onEdit={() => setEditing(p)}
              onDelete={() => setDeleteTarget(p)}
              onToggle={() => toggle.mutate(p)}
              onTest={() => testOne.mutate(p)}
              testing={testOne.isPending && testOne.variables?.id === p.id}
            />
          ))}
        </div>
      </CardContent>

      <ProviderDialog
        open={creating || editing !== null}
        provider={editing}
        workersAiEnabled={data?.workersAiEnabled ?? false}
        onOpenChange={(open) => {
          if (!open) {
            setCreating(false);
            setEditing(null);
          }
        }}
        onSaved={invalidate}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="删除提供商"
        description={`将从降级链里移除「${deleteTarget?.name ?? ""}」。`}
        confirmText="删除"
        confirmVariant="destructive"
        busy={remove.isPending}
        onConfirm={() => {
          if (deleteTarget) remove.mutate(deleteTarget.id);
          setDeleteTarget(null);
        }}
      />
    </Card>
  );
}

function ProviderRow(props: {
  provider: AiProvider;
  index: number;
  draggable: boolean;
  dragging: boolean;
  onArm: (armed: boolean) => void;
  onDragStart: () => void;
  onDragOver: () => void;
  onDragEnd: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onToggle: () => void;
  onTest: () => void;
  testing: boolean;
}) {
  const { provider: p, index } = props;

  return (
    <div
      draggable={props.draggable}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", String(p.id));
        props.onDragStart();
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        props.onDragOver();
      }}
      onDrop={(e) => {
        e.preventDefault();
        props.onDragEnd();
      }}
      onDragEnd={props.onDragEnd}
      className={`flex min-w-0 items-center gap-2 overflow-hidden rounded-lg border bg-card px-2 py-2 transition-shadow ${
        props.dragging ? "opacity-60 shadow-lg ring-2 ring-primary/40" : ""
      }`}
    >
      <button
        type="button"
        className="cursor-grab touch-none rounded p-1 text-muted-foreground hover:bg-accent active:cursor-grabbing"
        aria-label={`拖动调整「${p.name}」的顺序`}
        title="拖动调整顺序"
        onMouseDown={() => props.onArm(true)}
        onMouseUp={() => props.onArm(false)}
      >
        <GripVertical className="size-4" />
      </button>

      <span className="w-4 shrink-0 text-center text-xs text-muted-foreground">{index + 1}</span>

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={`truncate text-sm font-medium ${p.enabled ? "" : "text-muted-foreground line-through"}`}>
            {p.name}
          </span>
          {p.kind === "workers-ai" ? (
            <Badge variant="secondary" className="shrink-0 font-normal">
              Workers AI
            </Badge>
          ) : (
            <Badge
              variant="outline"
              className="shrink-0 font-normal text-muted-foreground"
              title={p.baseUrl}
            >
              {baseUrlTag(p.baseUrl) || "自定义"}
            </Badge>
          )}
          {p.kind === "openai" && !p.hasApiKey && (
            <Badge variant="outline" className="shrink-0 font-normal text-destructive">
              缺 Key
            </Badge>
          )}
        </div>
        <p className="truncate text-xs text-muted-foreground">{p.model}</p>
      </div>

      <Switch checked={p.enabled} onCheckedChange={props.onToggle} aria-label={`启用 ${p.name}`} />

      <div className="flex shrink-0 items-center gap-1">
        <Button variant="ghost" size="icon" className="size-8" onClick={props.onTest} disabled={props.testing} aria-label="测试连接">
          <PlugZap className={props.testing ? "animate-pulse" : undefined} />
        </Button>
        <Button variant="ghost" size="icon" className="size-8" onClick={props.onEdit} aria-label="编辑">
          <Pencil />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="size-8 text-destructive"
          onClick={props.onDelete}
          aria-label="删除"
        >
          <Trash2 />
        </Button>
      </div>
    </div>
  );
}

const emptyForm = { preset: "openrouter-gateway", name: "", kind: "openai" as ProviderKind, baseUrl: "", model: "", apiKey: "", enabled: true };

function ProviderDialog(props: {
  open: boolean;
  provider: AiProvider | null;
  workersAiEnabled: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [form, setForm] = React.useState(emptyForm);
  const [result, setResult] = React.useState<{ ok: boolean; text: string } | null>(null);
  const [testing, setTesting] = React.useState(false);

  // 打开时按「编辑」或「预设新建」初始化
  React.useEffect(() => {
    if (!props.open) return;
    setResult(null);
    if (props.provider) {
      setForm({
        preset: "custom",
        name: props.provider.name,
        kind: props.provider.kind,
        baseUrl: props.provider.baseUrl,
        model: props.provider.model,
        apiKey: "",
        enabled: props.provider.enabled,
      });
    } else {
      const preset = presetByKey(emptyForm.preset)!;
      setForm({ ...emptyForm, baseUrl: preset.baseUrl, model: preset.model });
    }
  }, [props.open, props.provider]);

  const applyPreset = (key: string) => {
    const preset = presetByKey(key);
    if (!preset) return;
    setForm((f) => ({
      ...f,
      preset: key,
      kind: preset.kind,
      baseUrl: preset.baseUrl,
      model: preset.model || f.model,
      name: f.name || preset.label,
    }));
  };

  const input: ProviderInput = {
    name: form.name.trim(),
    kind: form.kind,
    baseUrl: form.baseUrl.trim(),
    model: form.model.trim(),
    enabled: form.enabled,
    apiKey: form.apiKey.trim() || undefined,
  };

  const save = useMutation({
    mutationFn: () => (props.provider ? updateProvider(props.provider.id, input) : createProvider(input)),
    onSuccess: () => {
      toast({ message: "已保存" });
      props.onSaved();
      props.onOpenChange(false);
    },
    onError: (e) => toast({ message: e.message, variant: "error" }),
  });

  const runTest = async () => {
    setTesting(true);
    setResult(null);
    try {
      const res = await testProvider({ ...input, id: props.provider?.id });
      setResult({ ok: true, text: res.message });
    } catch (e) {
      setResult({ ok: false, text: e instanceof Error ? e.message : "测试失败" });
    } finally {
      setTesting(false);
    }
  };

  const preset = presetByKey(form.preset);

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{props.provider ? "编辑提供商" : "添加提供商"}</DialogTitle>
          <DialogDescription>
            选中预设会自动填好 Base URL;Workers AI 走账号内的 AI 绑定,不需要 Key。
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3">
          {!props.provider && (
            <div className="grid gap-1.5">
              <Label htmlFor="provider-preset">预设</Label>
              <Select value={form.preset} onValueChange={applyPreset}>
                <SelectTrigger id="provider-preset" className="w-full">
                  <SelectValue placeholder="选择预设" />
                </SelectTrigger>
                <SelectContent>
                  {PRESETS.filter((p) => p.key !== "workers-ai" || props.workersAiEnabled).map((p) => (
                    <SelectItem key={p.key} value={p.key}>
                      {p.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {preset?.hint && <p className="text-xs text-muted-foreground">{preset.hint}</p>}
            </div>
          )}

          <div className="grid gap-1.5">
            <Label htmlFor="provider-name">名称</Label>
            <Input
              id="provider-name"
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              placeholder="例如:OpenRouter"
            />
          </div>

          {form.kind === "openai" ? (
            <>
              <div className="grid gap-1.5">
                <Label htmlFor="provider-base">Base URL</Label>
                <Input
                  id="provider-base"
                  value={form.baseUrl}
                  onChange={(e) => setForm((f) => ({ ...f, baseUrl: e.target.value }))}
                  placeholder="https://api.deepseek.com/v1"
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="provider-key">API Key</Label>
                <Input
                  id="provider-key"
                  type="password"
                  value={form.apiKey}
                  onChange={(e) => setForm((f) => ({ ...f, apiKey: e.target.value }))}
                  placeholder={props.provider?.hasApiKey ? "留空则不修改" : "sk-..."}
                  autoComplete="off"
                />
              </div>
            </>
          ) : (
            <p className="flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
              <Server className="size-4" />
              走 env.AI 绑定,不需要 Base URL 与 Key
            </p>
          )}

          <div className="grid gap-1.5">
            <Label htmlFor="provider-model">模型</Label>
            <Input
              id="provider-model"
              value={form.model}
              onChange={(e) => setForm((f) => ({ ...f, model: e.target.value }))}
              placeholder={form.kind === "workers-ai" ? "@cf/meta/llama-4-scout-17b-16e-instruct" : "deepseek-chat"}
            />
          </div>

          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="provider-enabled" className="text-sm font-normal">
              启用
            </Label>
            <Switch
              id="provider-enabled"
              checked={form.enabled}
              onCheckedChange={(v) => setForm((f) => ({ ...f, enabled: v }))}
            />
          </div>
        </div>

        {result && (
          <p className={`text-xs ${result.ok ? "text-emerald-600 dark:text-emerald-400" : "text-destructive"}`}>
            {result.ok ? "✓" : "✗"} {result.text}
          </p>
        )}

        <DialogFooter className="gap-2 sm:justify-between">
          <Button type="button" variant="outline" size="sm" onClick={runTest} disabled={testing}>
            <PlugZap />
            {testing ? "测试中…" : "测试连接"}
          </Button>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => props.onOpenChange(false)}>
              取消
            </Button>
            <Button type="button" onClick={() => save.mutate()} disabled={save.isPending}>
              {save.isPending ? "保存中…" : "保存"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
