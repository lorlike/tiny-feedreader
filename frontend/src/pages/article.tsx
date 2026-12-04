import * as React from "react";
import { Link, useParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { consumeSSE } from "@/lib/sse";
import { apiFetch, getArticle, setArticleState } from "@/lib/api";
import { renderMath } from "@/lib/math";
import type { ArticleBlock } from "@/lib/types";
import { fmtDate } from "@/lib/utils";
import { Check, Star } from "lucide-react";
import { Layout } from "@/components/layout";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/toaster";

export function ArticlePage() {
  const id = Number(useParams().id);
  const queryClient = useQueryClient();
  const toast = useToast();

  const query = useQuery({
    queryKey: ["article", id],
    queryFn: () => getArticle(id),
    enabled: Number.isInteger(id) && id > 0,
  });

  // 翻译的本地覆盖状态:null = 跟随服务端;hook 必须全部在条件渲染之前
  const [transStateOverride, setTransStateOverride] = React.useState<string | null>(null);
  const [blocksOverride, setBlocksOverride] = React.useState<ArticleBlock[] | null>(null);
  const [onlyTranslation, setOnlyTranslation] = React.useState(false);
  const [translating, setTranslating] = React.useState(false);

  // 打开即标已读(服务端也会标):静默刷新未读数
  React.useEffect(() => {
    if (query.data?.article.isRead) {
      queryClient.invalidateQueries({ queryKey: ["unread"] });
    }
  }, [query.data?.article.isRead, queryClient]);

  if (query.isPending) {
    return (
      <Layout>
        <main className="mx-auto max-w-3xl space-y-4 p-6">
          <Skeleton className="h-8 w-3/4" />
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-64 w-full" />
        </main>
      </Layout>
    );
  }
  if (query.isError) {
    return (
      <Layout>
        <main className="p-6 text-destructive">{query.error.message}</main>
      </Layout>
    );
  }

  const article = query.data.article;
  const feed = query.data.feed;
  const aiConfigured = query.data.aiConfigured;
  const transState = transStateOverride ?? article.aiTranslationState;
  const blocks = blocksOverride ?? query.data.blocks;
  const translated = transState === "done" && blocks.some((b) => b.trans);
  const showTranslateSection = article.lang !== "zh";

  const runTranslate = async () => {
    setTranslating(true);
    setTransStateOverride("running");
    setBlocksOverride(query.data.blocks.map((b) => ({ ...b, trans: null })));
    try {
      const res = await apiFetch(`/api/articles/${id}/translate/stream`, { method: "POST" });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      await consumeSSE(res, (ev) => {
        if (ev.blocks && typeof ev.blocks === "object") {
          const payload = ev.blocks as Record<string, string>;
          setBlocksOverride((prev) => {
            const base = prev ?? query.data.blocks;
            return base.map((b, i) => (payload[String(i)] ? { ...b, trans: payload[String(i)] } : b));
          });
        } else if (ev.error) throw new Error(String(ev.error));
        else if (ev.done) setTransStateOverride("done");
      });
      setTransStateOverride("done");
      queryClient.invalidateQueries({ queryKey: ["article", id] });
      toast({ message: "翻译完成" });
    } catch (e) {
      setTransStateOverride("error");
      toast({ message: e instanceof Error ? e.message : "翻译失败", variant: "error" });
    } finally {
      setTranslating(false);
    }
  };

  return (
    <Layout>
      <main className="mx-auto max-w-3xl px-5 pb-16 pt-6">
        <header>
          <h1 className="text-2xl font-bold leading-tight">{article.title}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 border-b pb-3 text-sm text-muted-foreground">
            <Link to={`/?filter=all&feed=${feed.id}`} className="hover:underline">
              {feed.title}
            </Link>
            {article.author && <span>· {article.author}</span>}
            <span>· {fmtDate(article.publishedAt)}</span>
            {article.url && (
              <a href={article.url} target="_blank" rel="noopener noreferrer" className="hover:underline">
                原文 ↗
              </a>
            )}
            <span className="ml-auto flex items-center gap-1">
              <StarButton id={article.id} isStarred={article.isStarred} />
              <ReadToggle id={article.id} isRead={article.isRead} />
            </span>
          </div>
        </header>

        <SummaryBox id={article.id} state={article.aiSummaryState} summary={article.aiSummary} aiConfigured={aiConfigured} />

        {showTranslateSection && (
          <Card className="my-5 gap-0 border-l-2 border-l-primary/70 py-3">
            <CardContent className="px-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-primary">翻译</h2>
              <div className="flex items-center gap-2">
                {aiConfigured && transState !== "done" && (
                  <Button size="sm" variant="ghost" onClick={runTranslate} disabled={translating}>
                    {translating
                      ? "翻译中…"
                      : transState === "error"
                        ? "重试翻译"
                        : transState === "none"
                          ? "翻译为中文"
                          : "重新翻译"}
                  </Button>
                )}
                {translated && (
                  <Button size="sm" variant="ghost" onClick={() => setOnlyTranslation((v) => !v)}>
                    {onlyTranslation ? "双语对照" : "只看译文"}
                  </Button>
                )}
              </div>
            </div>
            {translating && <p className="mt-2 text-xs text-muted-foreground">翻译中…(按段落批次返回)</p>}
            {transState === "error" && !translating && (
              <p className="mt-2 text-sm text-destructive">翻译失败,请检查 AI 设置后重试。</p>
            )}
            </CardContent>
          </Card>
        )}

        <ArticleBody blocks={blocks} onlyTranslation={onlyTranslation} />
      </main>
    </Layout>
  );
}

function StarButton({ id, isStarred }: { id: number; isStarred: boolean }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const mutate = useMutation({
    mutationFn: () => setArticleState(id, isStarred ? "unstar" : "star"),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["article", id] });
      queryClient.invalidateQueries({ queryKey: ["articles"] });
    },
    onError: (e) => toast({ message: e.message, variant: "error" }),
  });
  return (
    <Button variant="ghost" size="sm" className="text-xs" onClick={() => mutate.mutate()} disabled={mutate.isPending}>
      <Star className={isStarred ? "fill-primary text-primary" : undefined} />
      {isStarred ? "已收藏" : "收藏"}
    </Button>
  );
}

function ReadToggle({ id, isRead }: { id: number; isRead: boolean }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const mutate = useMutation({
    mutationFn: () => setArticleState(id, isRead ? "unread" : "read"),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["article", id] });
      queryClient.invalidateQueries({ queryKey: ["articles"] });
      queryClient.invalidateQueries({ queryKey: ["unread"] });
    },
    onError: (e) => toast({ message: e.message, variant: "error" }),
  });
  return (
    <Button variant="ghost" size="sm" className="text-xs" onClick={() => mutate.mutate()} disabled={mutate.isPending}>
      <Check className="text-muted-foreground" />
      {isRead ? "标为未读" : "标为已读"}
    </Button>
  );
}

/** 摘要:流式直连,token 实时渲染 */
function SummaryBox(props: { id: number; state: string; summary: string | null; aiConfigured: boolean }) {
  const toast = useToast();
  const [state, setState] = React.useState<string>(props.state);
  const [text, setText] = React.useState(props.summary ?? "");
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => setState(props.state), [props.state]);
  React.useEffect(() => setText(props.summary ?? ""), [props.summary]);

  const run = async () => {
    setBusy(true);
    setState("running");
    setText("");
    try {
      const res = await apiFetch(`/api/articles/${props.id}/summarize/stream`, { method: "POST" });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      await consumeSSE(res, (ev) => {
        if (typeof ev.delta === "string") setText((prev) => prev + ev.delta);
        else if (ev.error) throw new Error(String(ev.error));
        else if (ev.done) setState("done");
      });
      setState("done");
    } catch (e) {
      setState("error");
      toast({ message: e instanceof Error ? e.message : "生成失败", variant: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="my-5 gap-0 border-l-2 border-l-primary/70 py-3">
      <CardContent className="px-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-primary">AI 摘要</h2>
        {props.aiConfigured && state !== "done" && (
          <Button size="sm" variant="ghost" onClick={run} disabled={busy}>
            {busy
              ? "生成中…"
              : state === "error"
                ? "重试摘要"
                : state === "none"
                  ? "生成摘要"
                  : "重新生成"}
          </Button>
        )}
        {!props.aiConfigured && <span className="text-xs text-muted-foreground">未配置 AI 服务(设置页)</span>}
      </div>
      {state === "done" && text && <p className="mt-2 whitespace-pre-wrap text-sm">{text}</p>}
      {busy && <p className="mt-2 text-xs text-muted-foreground">生成中…</p>}
      {state === "error" && !busy && (
        <p className="mt-2 text-sm text-destructive">生成失败,请检查 AI 设置后重试。</p>
      )}
      </CardContent>
    </Card>
  );
}

function ArticleBody({ blocks, onlyTranslation }: { blocks: ArticleBlock[]; onlyTranslation: boolean }) {
  const bodyRef = React.useRef<HTMLDivElement>(null);

  // 正文与译文里的 $…$ / $$…$$ 交给 KaTeX;KaTeX 按需加载
  React.useEffect(() => {
    const root = bodyRef.current;
    if (!root) return;
    void renderMath(root);
  }, [blocks, onlyTranslation]);

  return (
    <div ref={bodyRef} className={`article-content ${onlyTranslation ? "translation-only" : ""}`}>
      {blocks.length === 0 && <p className="text-muted-foreground">(无正文,可访问原文查看)</p>}
      {blocks.map((b, i) => (
        <div className="block" key={i}>
          <div className="orig" dangerouslySetInnerHTML={{ __html: b.html }} />
          {b.trans && <div className="trans">{b.trans}</div>}
        </div>
      ))}
    </div>
  );
}
