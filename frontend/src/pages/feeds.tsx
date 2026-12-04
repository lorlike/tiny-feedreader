import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  addFeeds,
  deleteFeed,
  fetchFeedNow,
  listFeeds,
  updateFeed,
  type Feed,
} from "@/lib/api";
import { fmtDate } from "@/lib/utils";
import { Layout } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { useToast } from "@/components/toaster";

export function FeedsPage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const { data } = useQuery({ queryKey: ["feeds"], queryFn: listFeeds });
  const [editing, setEditing] = React.useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<Feed | null>(null);

  const invalidate = () => queryClient.invalidateQueries();

  const add = useMutation({
    mutationFn: (urls: string) => addFeeds(urls),
    onSuccess: (res) => toast({ message: `已添加 ${res.added} 个订阅源,正在后台抓取` }),
    onError: (e) => toast({ message: e.message, variant: "error" }),
    onSettled: invalidate,
  });

  const remove = useMutation({
    mutationFn: (id: number) => deleteFeed(id),
    onSuccess: () => toast({ message: "已删除" }),
    onError: (e) => toast({ message: e.message, variant: "error" }),
    onSettled: invalidate,
  });

  return (
    <Layout>
      <main className="mx-auto max-w-3xl px-4 pb-16 pt-6">
        <h1 className="mb-4 text-xl font-semibold">
          订阅源
          <span className="ml-2 align-middle text-sm font-normal text-muted-foreground">
            {data?.feeds.length ?? 0} 个
          </span>
        </h1>

        <Card className="mb-5">
          <CardHeader>
            <CardTitle className="text-base">添加订阅</CardTitle>
          </CardHeader>
          <CardContent>
            <form
              className="grid gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                const urls = new FormData(e.currentTarget).get("urls") as string;
                add.mutate(urls);
                (e.target as HTMLFormElement).reset();
              }}
            >
              <Label className="grid gap-1.5">
                Feed 地址(每行一条,可批量)
                <Textarea name="urls" rows={4} required placeholder={"https://example.com/feed.xml\nhttps://other.example/rss"} />
              </Label>
              <Button type="submit" className="justify-self-start" disabled={add.isPending}>
                添加
              </Button>
            </form>
          </CardContent>
        </Card>

        <div className="space-y-3">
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
              <FeedRow
                key={f.id}
                feed={f}
                onEdit={() => setEditing(f.id)}
                onDelete={() => setDeleteTarget(f)}
                onFetch={() => {
                  toast({ message: "抓取中…" });
                  fetchFeedNow(f.id).then(
                    () => {
                      toast({ message: "已抓取" });
                      invalidate();
                    },
                    (e) => toast({ message: e.message, variant: "error" }),
                  );
                }}
              />
            ),
          )}
          {(data?.feeds.length ?? 0) === 0 && (
            <p className="py-10 text-center text-muted-foreground">还没有订阅源,用上面的表单添加吧。</p>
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
      </main>
    </Layout>
  );
}



function FeedRow(props: {
  feed: Feed;
  onEdit: () => void;
  onDelete: () => void;
  onFetch: () => void;
}) {
  const { feed: f } = props;
  return (
    <Card className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <a href={`/?filter=all&feed=${f.id}`} className="truncate font-semibold hover:underline">
            {f.title}
          </a>
          {f.unread > 0 && <Badge>{f.unread}</Badge>}
        </div>
        <p className="truncate text-xs text-muted-foreground">{f.url}</p>
        <p className="text-xs text-muted-foreground">
          每 {f.fetchIntervalMin} 分钟抓取
          {f.lastFetchAt ? ` · 上次 ${fmtDate(f.lastFetchAt)}` : " · 尚未抓取"}
          {f.fetchFullContent && " · 全文提取"}
          {f.autoSummarize && " · 自动摘要"}
          {f.autoTranslate && " · 自动翻译"}
        </p>
        {f.lastError && <p className="text-xs text-destructive">出错:{f.lastError}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Button size="sm" variant="outline" onClick={props.onFetch}>
          抓取
        </Button>
        <Button size="sm" variant="outline" onClick={props.onEdit}>
          编辑
        </Button>
        <Button size="sm" variant="outline" onClick={props.onDelete}>
          删除
        </Button>
      </div>
    </Card>
  );
}

const INTERVALS: [number, string][] = [
  [15, "15 分钟"],
  [30, "30 分钟"],
  [60, "1 小时"],
  [180, "3 小时"],
  [360, "6 小时"],
  [720, "12 小时"],
  [1440, "每天"],
];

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

  return (
    <Card className="border-primary/50">
      <CardHeader>
      <p className="text-sm text-muted-foreground">
        {feed.title}(<span className="break-all">{feed.url}</span>)
      </p>
      </CardHeader>
      <CardContent>
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Label className="grid gap-1.5">
          显示名称(留空使用 feed 自带标题)
          <Input value={titleOverride} onChange={(e) => setTitleOverride(e.target.value)} />
        </Label>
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
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={full} onCheckedChange={setFull} /> 全文提取(源只给摘要时,抓原文页正文)
        </label>
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={summarize} onCheckedChange={setSummarize} /> 自动摘要(新文章入库时调用 AI)
        </label>
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={translate} onCheckedChange={setTranslate} /> 自动翻译(非中文源生效)
        </label>
        <div className="flex gap-2">
          <Button type="submit" disabled={save.isPending}>
            保存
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
