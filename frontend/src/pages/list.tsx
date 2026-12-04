import * as React from "react";
import { Link, useSearchParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCheck, RefreshCw, Rss, Search, Star, X } from "lucide-react";
import { getUnread, listArticles, readAll, refreshAll, setArticleState } from "@/lib/api";
import type { ArticleListItem } from "@/lib/types";
import { pageWindow } from "@/lib/pagination";
import { fmtDate } from "@/lib/utils";
import { Layout } from "@/components/layout";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/components/toaster";

const FILTERS = [
  { key: "unread", label: "未读" },
  { key: "all", label: "全部" },
  { key: "starred", label: "收藏" },
  { key: "history", label: "历史" },
] as const;

export function ListPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const toast = useToast();

  const filter = searchParams.get("filter") ?? "unread";
  const feedParam = searchParams.get("feed");
  const feedId = feedParam ? Number(feedParam) : null;
  const q = searchParams.get("q") ?? "";
  const page = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);

  const listQuery = useQuery({
    queryKey: ["articles", filter, feedId, q, page],
    queryFn: () => listArticles({ filter, feed: feedId ?? undefined, q, page }),
    placeholderData: (prev) => prev,
  });

  /** 改 URL 参数;切筛选/搜索/翻页时清掉 page(回到第 1 页) */
  const setParam = (patch: Record<string, string | null>, resetPage = true) => {
    const next = new URLSearchParams(searchParams);
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === "") next.delete(k);
      else next.set(k, v);
    }
    if (resetPage) next.delete("page");
    setSearchParams(next);
  };

  const toggle = useMutation({
    mutationFn: (args: { id: number; action: "read" | "unread" | "star" | "unstar" }) =>
      setArticleState(args.id, args.action),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["articles"] });
      queryClient.invalidateQueries({ queryKey: ["unread"] });
    },
    onError: (e) => toast({ message: e.message, variant: "error" }),
  });

  const readAllMut = useMutation({
    mutationFn: () => readAll(feedId),
    onSuccess: (res) => {
      toast({ message: `已标为已读 ${res.marked} 篇` });
      queryClient.invalidateQueries();
    },
    onError: (e) => toast({ message: e.message, variant: "error" }),
  });

  const data = listQuery.data;
  const historyMode = filter === "history";
  const [readAllOpen, setReadAllOpen] = React.useState(false);
  /** 桌面端列表在内部滚动,翻页后要把它滚回顶部(移动端仍滚窗口) */
  const listRef = React.useRef<HTMLDivElement>(null);

  return (
    <Layout>
      <div className="mx-auto flex w-full max-w-5xl flex-col lg:h-[calc(100dvh-3.5rem)] lg:flex-row lg:overflow-hidden">
        <Sidebar
          filter={filter}
          feedId={feedId}
          q={q}
          feeds={data?.feeds ?? []}
          unreadTotal={data?.unreadTotal ?? 0}
          onFilter={(next) => setParam({ filter: next, feed: next === "history" ? null : feedParam })}
          onFeed={(id) => setParam({ filter: "all", feed: String(id) })}
          onSearch={(nextQ) => setParam({ q: nextQ || null, feed: null })}
        />

        <main className="flex min-w-0 flex-1 flex-col px-4 py-4 lg:min-h-0">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            {filter !== "history" && filter !== "starred" && (
              <Button variant="outline" size="sm" onClick={() => setReadAllOpen(true)} disabled={readAllMut.isPending}>
                <CheckCheck />
                全部标为已读
              </Button>
            )}
            <RefreshButton onDone={() => queryClient.invalidateQueries()} />
            {data && (
              <span className="ml-auto text-xs text-muted-foreground">
                共 {data.total} 篇{historyMode ? "(浏览历史)" : ""}
              </span>
            )}
          </div>

          {q && (
            <div className="mb-3 flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
              <Search className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 truncate">
                “{q}” · {listQuery.isFetching ? "…" : (data?.resultCount ?? 0)} 条结果
              </span>
              <Button variant="ghost" size="icon" className="ml-auto size-7" onClick={() => setParam({ q: null })} aria-label="清除搜索">
                <X />
              </Button>
            </div>
          )}

          <div ref={listRef} className="min-h-0 lg:flex-1 lg:overflow-y-auto lg:pr-1">
          {listQuery.isPending ? (
            <div className="space-y-2">
              {[...Array(6)].map((_, i) => (
                <Skeleton key={i} className="h-20 w-full rounded-lg" />
              ))}
            </div>
          ) : (
            <Card className="overflow-hidden py-0">
              <CardContent className="p-0">
                <ul className="divide-y">
                  {(data?.items ?? []).map((a) => (
                    <ListItem key={a.id} item={a} historyMode={historyMode} onToggle={toggle.mutate} />
                  ))}
                </ul>
                {(data?.items.length ?? 0) === 0 && (
                  <p className="px-4 py-16 text-center text-sm text-muted-foreground">
                    {historyMode ? "还没有浏览记录。" : q ? `没有匹配 “${q}” 的文章。` : "这里空空如也。"}
                  </p>
                )}
              </CardContent>
            </Card>
          )}
          </div>

          {data && data.totalPages > 1 && (
            <div className="shrink-0 border-t pt-2 lg:mt-2">
              <ArticlePagination
                page={data.page}
                totalPages={data.totalPages}
                fetching={listQuery.isFetching}
                onPageChange={(next) => setParam({ page: next > 1 ? String(next) : null }, false)}
                onScrolledTop={() => listRef.current?.scrollTo({ top: 0 })}
              />
            </div>
          )}
        </main>

        <ConfirmDialog
          open={readAllOpen}
          onOpenChange={setReadAllOpen}
          title="全部标为已读"
          description={`将把${feedId ? "此订阅源的" : "全部"}未读文章标为已读。此操作不影响浏览历史,且可通过「标为未读」恢复。`}
          confirmText="全部标为已读"
          busy={readAllMut.isPending}
          onConfirm={() => {
            setReadAllOpen(false);
            readAllMut.mutate();
          }}
        />
      </div>
    </Layout>
  );
}

function ArticlePagination(props: {
  page: number;
  totalPages: number;
  fetching: boolean;
  onPageChange: (page: number) => void;
  onScrolledTop: () => void;
}) {
  const { page, totalPages, fetching, onPageChange, onScrolledTop } = props;
  const go = (next: number) => {
    if (next < 1 || next > totalPages || next === page || fetching) return;
    onPageChange(next);
    onScrolledTop();
    window.scrollTo({ top: 0 });
  };

  return (
    <Pagination className="mt-5">
      <PaginationContent>
        <PaginationItem>
          <PaginationPrevious
            href="#"
            aria-disabled={page <= 1}
            className={page <= 1 ? "pointer-events-none opacity-50" : undefined}
            onClick={(e) => {
              e.preventDefault();
              go(page - 1);
            }}
          />
        </PaginationItem>
        {pageWindow(page, totalPages).map((item, i) =>
          item === "ellipsis" ? (
            <PaginationItem key={`gap-${i}`}>
              <PaginationEllipsis />
            </PaginationItem>
          ) : (
            <PaginationItem key={item}>
              <PaginationLink
                href="#"
                isActive={item === page}
                onClick={(e) => {
                  e.preventDefault();
                  go(item);
                }}
              >
                {item}
              </PaginationLink>
            </PaginationItem>
          ),
        )}
        <PaginationItem>
          <PaginationNext
            href="#"
            aria-disabled={page >= totalPages}
            className={page >= totalPages ? "pointer-events-none opacity-50" : undefined}
            onClick={(e) => {
              e.preventDefault();
              go(page + 1);
            }}
          />
        </PaginationItem>
      </PaginationContent>
    </Pagination>
  );
}

function Sidebar(props: {
  filter: string;
  feedId: number | null;
  q: string;
  feeds: { id: number; title: string; unread: number }[];
  unreadTotal: number;
  onFilter: (filter: string) => void;
  onFeed: (id: number) => void;
  onSearch: (q: string) => void;
}) {
  return (
    <aside className="w-full shrink-0 border-b bg-muted/30 p-3 lg:h-full lg:w-64 lg:overflow-y-auto lg:border-b-0 lg:border-r">
      <form
        className="relative"
        onSubmit={(e) => {
          e.preventDefault();
          props.onSearch((new FormData(e.currentTarget).get("q") as string).trim());
        }}
      >
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input type="search" name="q" defaultValue={props.q} placeholder="搜索标题与正文…" className="pl-8" />
      </form>

      <Tabs value={props.filter} onValueChange={props.onFilter} className="mt-3">
        <TabsList className="grid w-full grid-cols-4">
          {FILTERS.map((f) => (
            <TabsTrigger key={f.key} value={f.key} className="text-xs">
              {f.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {props.unreadTotal > 0 && (
        <p className="mt-3 text-xs text-muted-foreground">未读 {props.unreadTotal} 篇</p>
      )}

      <div className="mt-2 flex flex-col gap-0.5">
        <p className="px-2 py-1 text-xs font-medium text-muted-foreground">订阅源</p>
        {props.feeds.map((f) => (
          <Button
            key={f.id}
            variant={props.feedId === f.id ? "secondary" : "ghost"}
            size="sm"
            className="justify-start gap-2 font-normal"
            onClick={() => props.onFeed(f.id)}
          >
            <Rss className="shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate text-left">{f.title}</span>
            {f.unread > 0 && <Badge variant="secondary">{f.unread}</Badge>}
          </Button>
        ))}
        {props.feeds.length === 0 && (
          <p className="p-2 text-xs text-muted-foreground">
            还没有订阅源,去 <Link to="/feeds" className="text-primary hover:underline">添加 →</Link>
          </p>
        )}
      </div>
    </aside>
  );
}

function RefreshButton({ onDone }: { onDone: () => void }) {
  const [busy, setBusy] = React.useState(false);
  const toast = useToast();

  const handle = async () => {
    setBusy(true);
    try {
      await refreshAll();
      let last = -1;
      for (let i = 0; i < 60; i++) {
        await new Promise((r) => setTimeout(r, 3000));
        const unread = await getUnread();
        if (i > 2 && unread.unreadTotal === last) break;
        last = unread.unreadTotal;
      }
      toast({ message: "刷新完成" });
      onDone();
    } catch (e) {
      toast({ message: e instanceof Error ? e.message : "刷新失败", variant: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button variant="outline" size="sm" onClick={handle} disabled={busy}>
      <RefreshCw className={busy ? "animate-spin" : undefined} />
      {busy ? "刷新中…" : "立即刷新"}
    </Button>
  );
}

function ListItem(props: {
  item: ArticleListItem;
  historyMode: boolean;
  onToggle: (args: { id: number; action: "read" | "unread" | "star" | "unstar" }) => void;
}) {
  const { item, historyMode } = props;
  const time = historyMode ? (item.readAt ?? item.publishedAt) : item.publishedAt;

  return (
    <li className="flex items-center gap-1 px-2 py-2 hover:bg-muted/50">
      <Button
        variant="ghost"
        size="icon"
        className={`size-8 shrink-0 ${item.isStarred ? "text-primary" : "text-muted-foreground"}`}
        onClick={() => props.onToggle({ id: item.id, action: item.isStarred ? "unstar" : "star" })}
        aria-label={item.isStarred ? "取消收藏" : "收藏"}
      >
        <Star className={item.isStarred ? "fill-primary" : undefined} />
      </Button>
      <Link to={`/article/${item.id}`} className="min-w-0 flex-1 rounded-md px-2 py-1 no-underline">
        <span className="block truncate text-xs text-muted-foreground">{item.feedTitle}</span>
        <span className={`mt-0.5 block truncate ${item.isRead ? "text-muted-foreground" : "font-semibold"}`}>
          {item.title}
        </span>
        <span className="mt-0.5 block text-xs text-muted-foreground">{fmtDate(time)}</span>
      </Link>
      <Button
        variant="ghost"
        size="sm"
        className="shrink-0 text-xs text-muted-foreground"
        onClick={() => props.onToggle({ id: item.id, action: item.isRead ? "unread" : "read" })}
      >
        {item.isRead ? "标为未读" : "标为已读"}
      </Button>
    </li>
  );
}
