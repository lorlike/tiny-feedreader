import * as React from "react";
import { Link, useSearchParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  listArticles,
  readAll,
  refreshAll,
  setArticleState,
  getUnread,
} from "@/lib/api";
import type { ArticleListItem } from "@/lib/types";
import { fmtDate } from "@/lib/utils";
import { Layout } from "@/components/layout";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/toaster";

const FILTERS = [
  { key: "unread", label: "未读" },
  { key: "all", label: "全部" },
  { key: "starred", label: "收藏" },
  { key: "history", label: "历史" },
];

export function ListPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const toast = useToast();

  const filter = searchParams.get("filter") ?? "unread";
  const feedParam = searchParams.get("feed");
  const feedId = feedParam ? Number(feedParam) : null;
  const q = searchParams.get("q") ?? "";
  const cursor = searchParams.get("cursor") ?? "";

  const listQuery = useQuery({
    queryKey: ["articles", filter, feedId, q, cursor],
    queryFn: () => listArticles({ filter, feed: feedId ?? undefined, q, cursor }),
    placeholderData: (prev) => prev,
  });

  const setParam = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams);
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === "") next.delete(k);
      else next.set(k, v);
    }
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


  return (
    <Layout>
      <div className="flex min-h-[calc(100dvh-3.4rem)] flex-col lg:flex-row">
      <Sidebar
        filter={filter}
        feedId={feedId}
        q={q}
        feeds={data?.feeds ?? []}
        unreadTotal={data?.unreadTotal ?? 0}
        onSearch={(nextQ) => setParam({ q: nextQ || null, cursor: null })}
      />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-3">
        {filter !== "history" && filter !== "starred" && (
          <div className="mb-2 flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              className="text-xs text-muted-foreground"
              onClick={() => setReadAllOpen(true)}
            >
              {feedId ? "此源全部标为已读" : "全部标为已读"}
            </Button>
            <RefreshButton onDone={() => queryClient.invalidateQueries()} />
          </div>
        )}
        {q && (
          <p className="mb-2 flex items-center gap-2 rounded-md border bg-card px-3 py-1.5 text-sm text-muted-foreground">
            搜索 “{q}”:{resultCountText(listQuery.isFetching, data?.resultCount)} 条结果
            <button
              type="button"
              className="ml-auto text-primary hover:underline"
              onClick={() => setParam({ q: null, cursor: null })}
            >
              清除
            </button>
          </p>
        )}
        {listQuery.isPending ? (
          <div className="space-y-2 py-2">
            {[...Array(6)].map((_, i) => (
              <Skeleton key={i} className="h-20 w-full" />
            ))}
          </div>
        ) : (
          <ul className="list-none p-0">
            {(data?.items ?? []).map((a) => (
              <ListItem key={a.id} item={a} historyMode={historyMode} onToggle={toggle.mutate} />
            ))}
          </ul>
        )}
        {!listQuery.isPending && (data?.items.length ?? 0) === 0 && (
          <p className="py-16 text-center text-muted-foreground">
            {historyMode ? "还没有浏览记录。" : q ? `没有匹配 “${q}” 的文章。` : "这里空空如也。"}
          </p>
        )}
        {data?.nextCursor && (
          <div className="py-3 text-center">
            <button
              type="button"
              className="text-primary hover:underline"
              onClick={() => setParam({ cursor: data.nextCursor })}
            >
              更多文章 →
            </button>
          </div>
        )}
      </main>
      <ConfirmDialog
        open={readAllOpen}
        onOpenChange={setReadAllOpen}
        title={feedId ? "此源全部标为已读" : "全部标为已读"}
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

function resultCountText(fetching: boolean, count: number | undefined | null) {
  return fetching && count === undefined ? "…" : (count ?? 0);
}

function Sidebar(props: {
  filter: string;
  feedId: number | null;
  q: string;
  feeds: { id: number; title: string; unread: number }[];
  unreadTotal: number;
  onSearch: (q: string) => void;
}) {

  return (
    <aside className="w-full shrink-0 border-b bg-card/40 p-3 lg:w-60 lg:border-b-0 lg:border-r">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          props.onSearch(new FormData(e.currentTarget).get("q") as string);
        }}
      >
        <Input type="search" name="q" defaultValue={props.q} placeholder="搜索标题与正文…" />
      </form>
      <div className="mt-2 flex flex-wrap gap-0.5 lg:flex-col">
        {FILTERS.map((f) => (
          <FilterLink key={f.key} to={{ filter: f.key }} active={props.filter === f.key}>
            <span className="min-w-0 truncate">{f.label}</span>
            {f.key === "unread" && props.unreadTotal > 0 && <Badge>{props.unreadTotal}</Badge>}
          </FilterLink>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-0.5 border-t border-dashed pt-2 lg:flex-col">
        {props.feeds.map((f) => (
          <FilterLink
            key={f.id}
            to={{ filter: "all", feed: f.id }}
            active={props.feedId === f.id}
          >
            <span className="min-w-0 truncate">{f.title}</span>
            {f.unread > 0 && <Badge>{f.unread}</Badge>}
          </FilterLink>
        ))}
        {props.feeds.length === 0 && (
          <p className="p-1 text-xs text-muted-foreground">
            还没有订阅源,去 <Link to="/feeds">添加 →</Link>
          </p>
        )}
      </div>
    </aside>
  );
}


function FilterLink(props: {
  to: { filter: string; feed?: number };
  active: boolean;
  children: React.ReactNode;
}) {
  const sp = new URLSearchParams({ filter: props.to.filter });
  if (props.to.feed) sp.set("feed", String(props.to.feed));
  return (
    <Link
      to={`/?${sp}`}
      className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-sm no-underline hover:bg-accent ${
        props.active ? "bg-accent font-semibold text-accent-foreground" : "text-foreground"
      }`}
    >
      {props.children}
    </Link>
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
      let stable = 0;
      for (let i = 0; i < 60; i++) {
        await new Promise((r) => setTimeout(r, 3000));
        const unread = await getUnread();
        if (i > 2 && unread.unreadTotal === last) break;
        last = unread.unreadTotal;
        if (i > 2 && unread.unreadTotal === last) stable++;
        if (stable >= 2) break;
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
    <Button variant="ghost" size="sm" className="text-xs text-muted-foreground" onClick={handle} disabled={busy}>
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
    <li className="flex items-center gap-1 border-b py-1.5">
      <button
        type="button"
        className={`shrink-0 cursor-pointer rounded px-1.5 py-1 hover:bg-accent ${item.isStarred ? "text-primary" : "text-muted-foreground"}`}
        onClick={() => props.onToggle({ id: item.id, action: item.isStarred ? "unstar" : "star" })}
        aria-label="收藏"
      >
        {item.isStarred ? "★" : "☆"}
      </button>
      <Link to={`/article/${item.id}`} className="min-w-0 flex-1 block rounded px-2 py-1.5 no-underline hover:bg-accent">
        <span className="block truncate text-xs text-muted-foreground">{item.feedTitle}</span>
        <span className={`mt-0.5 block ${item.isRead ? "font-normal text-muted-foreground" : "font-semibold"}`}>
          {item.title}
        </span>
        <span className="mt-0.5 block text-xs text-muted-foreground">{fmtDate(time)}</span>
      </Link>
      <button
        type="button"
        className="shrink-0 cursor-pointer rounded px-1.5 py-1 text-muted-foreground hover:bg-accent"
        onClick={() => props.onToggle({ id: item.id, action: item.isRead ? "unread" : "read" })}
        aria-label="已读"
      >
        {item.isRead ? "标为未读" : "标为已读"}
      </button>
    </li>
  );
}
