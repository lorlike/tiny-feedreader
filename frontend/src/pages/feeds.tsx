import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Pencil, Plus, RefreshCw, Rss, Trash2 } from "lucide-react";
import { addFeeds, deleteFeed, fetchFeedNow, listFeeds, updateFeed, type Feed } from "@/lib/api";
import { fmtDate } from "@/lib/utils";
import { Layout } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { useToast } from "@/components/toaster";

const INTERVALS: [number, string][] = [
  [15, "15 分钟"],
  [30, "30 分钟"],
  [60, "1 小时"],
  [180, "3 小时"],
  [360, "6 小时"],
  [720, "12 小时"],
  [1440, "每天"],
];

export function FeedsPage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const { data, isPending } = useQuery({ queryKey: ["feeds"], queryFn: listFeeds });
  const [editing, setEditing] = React.useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<Feed | null>(null);

  const [adding, setAdding] = React.useState(false);
  const addCardRef = React.useRef<HTMLDivElement>(null);
  const addBtnRef = React.useRef<HTMLButtonElement>(null);

  // 点卡片以外的任何地方(或按 Esc)收起表单
  React.useEffect(() => {
    if (!adding) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (addCardRef.current?.contains(target)) return;
      if (addBtnRef.current?.contains(target)) return;
      setAdding(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAdding(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [adding]);
  const invalidate = () => queryClient.invalidateQueries();

  const add = useMutation({
    mutationFn: (urls: string) => addFeeds(urls),
    onSuccess: (res) => {
      toast({ message: `已添加 ${res.added} 个订阅源,正在后台抓取` });
      setAdding(false);
    },
    onError: (e) => toast({ message: e.message, variant: "error" }),
    onSettled: invalidate,
  });

  const remove = useMutation({
    mutationFn: (id: number) => deleteFeed(id),
    onSuccess: () => toast({ message: "已删除" }),
    onError: (e) => toast({ message: e.message, variant: "error" }),
    onSettled: invalidate,
  });

  const fetchNow = useMutation({
    mutationFn: (id: number) => fetchFeedNow(id),
    onSuccess: () => toast({ message: "已抓取" }),
    onError: (e) => toast({ message: e.message, variant: "error" }),
    onSettled: invalidate,
  });

  return (
    <Layout>
      <div className="mx-auto flex w-full max-w-3xl flex-col px-4 pt-6 lg:h-[calc(100dvh-3.5rem)] lg:overflow-hidden lg:pb-4">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h1 className="text-xl font-semibold">订阅源</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {data ? `${data.feeds.length} 个源 · 每分钟检查到期任务` : "加载中…"}
            </p>
          </div>
          <Button ref={addBtnRef} onClick={() => setAdding((v) => !v)} aria-expanded={adding}>
            <Plus />
            添加订阅
          </Button>
        </div>

        {adding && (
          <div ref={addCardRef} className="mb-4 shrink-0">
            <Card>
            <CardHeader>
              <CardTitle className="text-base">添加订阅</CardTitle>
              <CardDescription>每行一条,可批量粘贴 RSS / Atom 地址。</CardDescription>
            </CardHeader>
            <CardContent>
              <form
                className="grid gap-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  add.mutate(new FormData(e.currentTarget).get("urls") as string);
                  (e.target as HTMLFormElement).reset();
                }}
              >
                <Label htmlFor="new-feeds" className="sr-only">
                  Feed 地址
                </Label>
                <Textarea
                  id="new-feeds"
                  name="urls"
                  rows={4}
                  required
                  autoFocus
                  placeholder={"https://example.com/feed.xml\nhttps://other.example/rss"}
                />
                <Button type="submit" className="justify-self-start" disabled={add.isPending}>
                  {add.isPending ? "添加中…" : "添加"}
                </Button>
              </form>
            </CardContent>
          </Card>
          </div>
        )}

        <div className="min-h-0 space-y-3 pb-4 lg:flex-1 lg:overflow-y-auto lg:pr-1 lg:pb-0">
          {isPending &&
            [...Array(3)].map((_, i) => <Skeleton key={i} className="h-28 w-full rounded-xl" />)}

          {(data?.feeds ?? []).map((f) =>
            editing === f.id ? (
              <FeedEditCard
                key={f.id}
                feed={f}
                onDone={() => {
                  setEditing(null);
                  invalidate();
                }}
              />
            ) : (
              <FeedCard
                key={f.id}
                feed={f}
                busy={fetchNow.isPending}
                onEdit={() => setEditing(f.id)}
                onDelete={() => setDeleteTarget(f)}
                onFetch={() => fetchNow.mutate(f.id)}
              />
            ),
          )}

          {!isPending && (data?.feeds.length ?? 0) === 0 && (
            <Card>
              <CardContent className="flex flex-col items-center gap-2 py-12 text-center text-sm text-muted-foreground">
                <Rss className="size-6" />
                还没有订阅源,点右上角「添加订阅」开始吧。
              </CardContent>
            </Card>
          )}
        </div>

        <ConfirmDialog
          open={deleteTarget !== null}
          onOpenChange={(open) => !open && setDeleteTarget(null)}
          title="删除订阅源"
          description={`将删除「${deleteTarget?.title ?? ""}」及其全部文章,此操作不可恢复。`}
          confirmText="删除"
          confirmVariant="destructive"
          busy={remove.isPending}
          onConfirm={() => {
            if (deleteTarget) remove.mutate(deleteTarget.id);
            setDeleteTarget(null);
          }}
        />
      </div>
    </Layout>
  );
}

function FeedCard(props: {
  feed: Feed;
  busy: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onFetch: () => void;
}) {
  const { feed: f } = props;
  const flags = [
    f.fetchFullContent && "全文提取",
    f.autoSummarize && "自动摘要",
    f.autoTranslate && "自动翻译",
  ].filter(Boolean) as string[];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex min-w-0 items-center gap-2 text-base">
          <Rss className="size-4 shrink-0 text-muted-foreground" />
          <a href={`/?filter=all&feed=${f.id}`} className="min-w-0 truncate hover:underline">
            {f.title}
          </a>
          {f.unread > 0 && <Badge>{f.unread} 未读</Badge>}
        </CardTitle>
        <CardDescription className="break-all">{f.url}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span>每 {INTERVALS.find(([v]) => v === f.fetchIntervalMin)?.[1] ?? `${f.fetchIntervalMin} 分钟`}抓取</span>
          <span>·</span>
          <span>{f.lastFetchAt ? `上次 ${fmtDate(f.lastFetchAt)}` : "尚未抓取"}</span>
          {flags.map((flag) => (
            <Badge key={flag} variant="outline" className="font-normal">
              {flag}
            </Badge>
          ))}
        </div>
        {f.lastError && (
          <p className="flex items-start gap-1.5 text-xs text-destructive">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
            <span className="break-all">
              {f.errorCount > 1 ? `连续 ${f.errorCount} 次失败:` : "出错:"}
              {f.lastError}
            </span>
          </p>
        )}
        <Separator />
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={props.onFetch} disabled={props.busy}>
            <RefreshCw />
            抓取
          </Button>
          <Button size="sm" variant="outline" onClick={props.onEdit}>
            <Pencil />
            编辑
          </Button>
          <Button size="sm" variant="ghost" className="text-destructive" onClick={props.onDelete}>
            <Trash2 />
            删除
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function FeedEditCard({ feed, onDone }: { feed: Feed; onDone: () => void }) {
  const toast = useToast();
  const [titleOverride, setTitleOverride] = React.useState("");
  const [interval, setIntervalValue] = React.useState(feed.fetchIntervalMin);
  const [full, setFull] = React.useState(feed.fetchFullContent);
  const [summarize, setSummarize] = React.useState(feed.autoSummarize);
  const [translate, setTranslate] = React.useState(feed.autoTranslate);

  const save = useMutation({
    mutationFn: () =>
      updateFeed(feed.id, {
        titleOverride: titleOverride.trim() || null,
        fetchIntervalMin: interval,
        fetchFullContent: full,
        autoSummarize: summarize,
        autoTranslate: translate,
      }),
    onSuccess: () => {
      toast({ message: "已保存" });
      onDone();
    },
    onError: (e) => toast({ message: e.message, variant: "error" }),
  });

  const toggles: [string, string, boolean, (v: boolean) => void][] = [
    ["full", "全文提取", full, setFull],
    ["summarize", "自动摘要", summarize, setSummarize],
    ["translate", "自动翻译", translate, setTranslate],
  ];

  return (
    <Card className="border-primary/40">
      <CardHeader>
        <CardTitle className="text-base">{feed.title}</CardTitle>
        <CardDescription className="break-all">{feed.url}</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor={`title-${feed.id}`}>显示名称</Label>
            <Input
              id={`title-${feed.id}`}
              value={titleOverride}
              onChange={(e) => setTitleOverride(e.target.value)}
              placeholder="留空则使用 feed 自带标题"
            />
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor={`interval-${feed.id}`}>抓取间隔</Label>
            <Select value={String(interval)} onValueChange={(v) => setIntervalValue(Number(v))}>
              <SelectTrigger id={`interval-${feed.id}`} className="w-full sm:w-48">
                <SelectValue placeholder="选择间隔" />
              </SelectTrigger>
              <SelectContent>
                {INTERVALS.map(([v, label]) => (
                  <SelectItem key={v} value={String(v)}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <Separator />

          <div className="grid gap-3">
            {toggles.map(([key, label, checked, setter]) => (
              <div key={key} className="flex items-center justify-between gap-3">
                <Label htmlFor={`${key}-${feed.id}`} className="text-sm font-normal">
                  {label}
                </Label>
                <Switch id={`${key}-${feed.id}`} checked={checked} onCheckedChange={setter} />
              </div>
            ))}
          </div>

          <div className="flex gap-2">
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? "保存中…" : "保存"}
            </Button>
            <Button type="button" variant="outline" onClick={onDone}>
              取消
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
