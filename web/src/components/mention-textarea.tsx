"use client";
import { tr } from "@/lib/i18n/core";
import { useUILanguage } from "@/lib/i18n/provider";

import * as React from "react";

import { AtSignIcon, ChevronRightIcon, Loader2Icon, XIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { InputGroupTextarea } from "@/components/ui/input-group";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import {
  activeMention,
  type ChatMention,
  mentionKinds,
  mentionSearch,
  mentionToken,
  selectedMentions,
} from "@/lib/chat-mentions";
import { cn } from "@/lib/utils";

type Props = Omit<React.ComponentProps<"textarea">, "value" | "onChange" | "ref"> & {
  value: string;
  onValueChange: (value: string) => void;
  inputGroup?: boolean;
};

type CandidateProps = {
  categories: ReturnType<typeof mentionSearch>["categories"];
  kind: string;
  listId: string;
  activeIndex: number;
  items: ChatMention[];
  loading: boolean;
  error?: string;
  nextCursor?: string;
  loadingMore: boolean;
  pageError?: string;
  choose: (index: number) => void;
  loadMore: () => void;
  retry: () => void;
};

/** Only the candidate panel can fail; the controlled input and draft stay mounted. */
class MentionCandidatesBoundary extends React.Component<
  {
    children: React.ReactNode;
    retry: () => void;
  },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    console.error("[mentions] candidate panel render failed");
  }
  render() {
    if (this.state.failed)
      return (
        <div role="alert" className="p-3 text-sm text-destructive">
          <span>{tr("引用候选显示异常，输入内容已保留")}</span>
          <button
            type="button"
            className="ms-2 underline"
            onMouseDown={(event) => event.preventDefault()}
            onClick={this.props.retry}
          >
            {tr("重试")}
          </button>
        </div>
      );
    return this.props.children;
  }
}

function MentionCandidates({
  categories,
  kind,
  listId,
  activeIndex,
  items,
  loading,
  error,
  nextCursor,
  loadingMore,
  pageError,
  choose,
  loadMore,
  retry,
}: CandidateProps) {
  "use no memo"; // Translated labels read the external language store.
  useUILanguage();
  return (
    <>
      <div className="flex items-center justify-between px-2 py-1 text-muted-foreground text-xs">
        <span>
          {categories.length
            ? tr("选择引用类型")
            : tr("搜索{{v0}}", {
                v0: mentionKinds.find((entry) => entry.kind === kind)?.label ?? tr("全部记录"),
              })}
        </span>
        <span>{tr("↑↓ 选择 · Enter 确认 · Esc 关闭")}</span>
      </div>
      <div
        id={listId}
        role="listbox"
        aria-label={tr("引用候选")}
        className="max-h-60 overflow-y-auto"
        onScroll={(event) => {
          const list = event.currentTarget;
          if (list.scrollHeight - list.scrollTop - list.clientHeight < 64) loadMore();
        }}
      >
        {categories.map((kind, index) => (
          <button
            key={kind.kind}
            id={`${listId}-${index}`}
            type="button"
            role="option"
            aria-selected={activeIndex === index}
            className={cn(
              "flex w-full items-center gap-2 rounded-md px-2 py-2 text-start text-sm hover:bg-accent",
              activeIndex === index && "bg-accent",
            )}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => choose(index)}
          >
            <AtSignIcon className="size-4 text-muted-foreground" />
            <span>{kind.label}</span>
            <ChevronRightIcon className="ms-auto size-4 text-muted-foreground" />
          </button>
        ))}
        {!categories.length && loading && (
          <div role="status" className="flex items-center gap-2 p-3 text-muted-foreground text-sm">
            <Loader2Icon className="size-4 animate-spin" />
            {tr("搜索中…")}
          </div>
        )}
        {!categories.length && !loading && error && (
          <div role="alert" className="p-3 text-destructive text-sm">
            <span>
              {tr("搜索失败：")}
              {error}
            </span>
            <button
              type="button"
              className="ms-2 underline"
              onMouseDown={(event) => event.preventDefault()}
              onClick={retry}
            >
              {tr("重试")}
            </button>
          </div>
        )}
        {!categories.length && !loading && !error && !items.length && (
          <div role="status" className="p-3 text-muted-foreground text-sm">
            {tr("没有匹配记录，请更换名称、地址或 ID")}
          </div>
        )}
        {items.map((item, index) => (
          <button
            key={`${item.kind}:${item.id}`}
            id={`${listId}-${index}`}
            type="button"
            role="option"
            aria-selected={activeIndex === index}
            className={cn(
              "flex w-full flex-col gap-0.5 rounded-md px-2 py-2 text-start hover:bg-accent",
              activeIndex === index && "bg-accent",
            )}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => choose(index)}
          >
            <span className="flex w-full items-center gap-2">
              <Badge variant="outline">{mentionKinds.find((kind) => kind.kind === item.kind)?.label}</Badge>
              <span className="truncate text-sm">{item.label}</span>
              <span className="ms-auto shrink-0 text-muted-foreground text-xs">#{item.id}</span>
            </span>
            <span className="w-full truncate text-muted-foreground text-xs">{item.description}</span>
          </button>
        ))}
      </div>
      {!categories.length && (
        <p className="px-2 py-1 text-muted-foreground text-xs">
          {loadingMore && <span role="status">{tr("正在加载更多…")}</span>}
          {pageError && (
            <span role="alert" className="me-2 text-destructive">
              {pageError}
            </span>
          )}
          {!loadingMore && nextCursor && (
            <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={loadMore}>
              {pageError
                ? tr("加载失败，点击重试")
                : tr("已显示 {{v0}} 条，向下滚动加载更多", { v0: items.length })}
            </button>
          )}
          {!loadingMore &&
            !nextCursor &&
            !loading &&
            !error &&
            items.length > 0 &&
            tr("已显示全部 {{v0}} 条", { v0: items.length })}
          {!loadingMore &&
            !nextCursor &&
            (loading || !!error || items.length === 0) &&
            tr("输入名称、地址或 ID 搜索记录")}
        </p>
      )}
    </>
  );
}

export function MentionTextarea({
  value,
  onValueChange,
  onKeyDown,
  className,
  inputGroup,
  disabled,
  ...props
}: Props) {
  "use no memo"; // Locale lookups depend on the active external language store.

  useUILanguage();
  const textarea = React.useRef<HTMLTextAreaElement>(null);
  const composing = React.useRef(false);
  const pendingKeyboardIndex = React.useRef<number | null>(null);
  const [cursor, setCursor] = React.useState<number | null>(null);
  const [dismissed, setDismissed] = React.useState(false);
  const [activeIndex, setActiveIndex] = React.useState(0);
  const [retryVersion, setRetryVersion] = React.useState(0);
  const [result, setResult] = React.useState<{
    key: string;
    items: ChatMention[];
    next_cursor?: string;
    error?: string;
    loadingMore?: boolean;
    pageError?: string;
  } | null>(null);
  const request = React.useRef<{ key: string; controller: AbortController; loadingMore: boolean } | null>(
    null,
  );
  const listId = React.useId();
  const active = cursor === null ? null : activeMention(value, cursor);
  const search = mentionSearch(active?.query ?? "");
  const open = !!active && !dismissed && !disabled;
  const categories = search.categories;
  const requestKey = open && !categories.length ? `${search.kind}:${search.query}` : "";
  const loading = !!requestKey && result?.key !== requestKey;
  const items = result?.key === requestKey ? result.items : [];
  const error = result?.key === requestKey ? result.error : undefined;
  const nextCursor = result?.key === requestKey ? result.next_cursor : undefined;
  const loadingMore = result?.key === requestKey && result.loadingMore;
  const pageError = result?.key === requestKey ? result.pageError : undefined;
  const count = categories.length || items.length;
  const selected = selectedMentions(value);

  function retrySearch() {
    pendingKeyboardIndex.current = null;
    setActiveIndex(0);
    setResult(null);
    setRetryVersion((version) => version + 1);
  }

  React.useEffect(() => {
    if (!requestKey) {
      request.current = null;
      return;
    }
    setResult(null);
    const controller = new AbortController();
    request.current = { key: requestKey, controller, loadingMore: false };
    const timer = setTimeout(() => {
      api.chatMentions(search.kind, search.query, controller.signal).then(
        (page) => {
          if (!controller.signal.aborted) setResult({ key: requestKey, ...page });
        },
        (error: unknown) => {
          if (!controller.signal.aborted)
            setResult({
              key: requestKey,
              items: [],
              error: error instanceof Error ? error.message : tr("引用搜索响应格式异常，请重试"),
            });
        },
      );
    }, 180);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [requestKey, search.kind, search.query, retryVersion]);

  function loadMore() {
    const session = request.current;
    if (
      !nextCursor ||
      !session ||
      session.key !== requestKey ||
      session.controller.signal.aborted ||
      session.loadingMore
    )
      return;
    session.loadingMore = true;
    setResult((current) =>
      current?.key === requestKey ? { ...current, loadingMore: true, pageError: undefined } : current,
    );
    api
      .chatMentions(search.kind, search.query, session.controller.signal, nextCursor)
      .then((page) => {
        if (session.controller.signal.aborted) return;
        if (page.next_cursor && page.next_cursor === nextCursor)
          throw new Error(tr("引用搜索响应格式异常，请重试"));
        setResult((current) => {
          if (current?.key !== session.key) return current;
          const seen = new Set(current.items.map((item) => `${item.kind}:${item.id}`));
          return {
            ...current,
            items: [
              ...current.items,
              ...page.items.filter((item) => {
                const key = `${item.kind}:${item.id}`;
                if (seen.has(key)) return false;
                seen.add(key);
                return true;
              }),
            ],
            next_cursor: page.next_cursor,
            loadingMore: false,
          };
        });
      })
      .catch((error: unknown) => {
        if (!session.controller.signal.aborted) {
          pendingKeyboardIndex.current = null;
          setActiveIndex((index) => Math.min(index, Math.max(0, items.length - 1)));
          setResult((current) =>
            current?.key === session.key
              ? {
                  ...current,
                  loadingMore: false,
                  pageError: error instanceof Error ? error.message : tr("引用搜索响应格式异常，请重试"),
                }
              : current,
          );
        }
      })
      .finally(() => {
        session.loadingMore = false;
      });
  }

  React.useEffect(() => {
    if (open) document.getElementById(`${listId}-${activeIndex}`)?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, listId, open]);

  React.useEffect(() => {
    if (open && pendingKeyboardIndex.current !== null && pendingKeyboardIndex.current < count) {
      document
        .getElementById(`${listId}-${pendingKeyboardIndex.current}`)
        ?.scrollIntoView({ block: "nearest" });
      pendingKeyboardIndex.current = null;
    }
  }, [count, listId, open]);

  function replaceActive(text: string, close: boolean) {
    if (!active) return;
    const next = value.slice(0, active.start) + text + value.slice(active.end);
    const caret = active.start + text.length;
    onValueChange(next);
    setCursor(caret);
    setDismissed(close);
    setActiveIndex(0);
    requestAnimationFrame(() => {
      textarea.current?.focus();
      textarea.current?.setSelectionRange(caret, caret);
    });
  }

  function choose(index: number) {
    if (categories[index]) replaceActive(`@${categories[index].label} `, false);
    else if (items[index]) replaceActive(`${mentionToken(items[index])} `, true);
  }

  function keyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (open) {
      if (event.key === "Escape") {
        event.preventDefault();
        setDismissed(true);
        return;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        if (event.key === "ArrowDown" && count && activeIndex >= count - 1 && nextCursor) {
          pendingKeyboardIndex.current = count;
          setActiveIndex(count);
          loadMore();
          return;
        }
        if (count) setActiveIndex((index) => (index + (event.key === "ArrowDown" ? 1 : count - 1)) % count);
        return;
      }
      if (
        (event.key === "Enter" || event.key === "Tab") &&
        !event.shiftKey &&
        !event.ctrlKey &&
        !event.metaKey
      ) {
        if (event.key === "Tab" && (loading || !count)) {
          setDismissed(true);
          return;
        }
        event.preventDefault();
        if (!loading && count) choose(Math.min(activeIndex, count - 1));
        return;
      }
    }
    onKeyDown?.(event);
  }

  const Control = inputGroup ? InputGroupTextarea : Textarea;
  return (
    <div className="min-w-0 flex-1 self-stretch">
      <Popover
        open={open}
        onOpenChange={(next) => {
          if (!next) setDismissed(true);
        }}
      >
        <PopoverAnchor asChild>
          <div>
            <Control
              {...props}
              ref={textarea}
              value={value}
              disabled={disabled}
              className={className}
              aria-label={props["aria-label"] ?? tr("消息，输入 @ 引用记录")}
              aria-autocomplete="list"
              aria-controls={open ? listId : undefined}
              aria-expanded={open}
              aria-activedescendant={
                open && count ? `${listId}-${Math.min(activeIndex, count - 1)}` : undefined
              }
              onChange={(event) => {
                pendingKeyboardIndex.current = null;
                onValueChange(event.target.value);
                setCursor(event.target.selectionStart);
                setDismissed(false);
                setActiveIndex(0);
              }}
              onSelect={(event) => setCursor(event.currentTarget.selectionStart)}
              onCompositionStart={() => {
                composing.current = true;
              }}
              onCompositionEnd={() => {
                composing.current = false;
              }}
              onKeyDown={keyDown}
            />
          </div>
        </PopoverAnchor>
        <PopoverContent
          side="top"
          align="start"
          className="w-[min(28rem,calc(100vw-2rem))] gap-1 p-1.5"
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onInteractOutside={(event) => {
            if (event.target === textarea.current) event.preventDefault();
          }}
          aria-label={tr("选择引用记录")}
        >
          <MentionCandidatesBoundary key={`${requestKey}:${retryVersion}`} retry={retrySearch}>
            <MentionCandidates
              categories={categories}
              kind={search.kind}
              listId={listId}
              activeIndex={activeIndex}
              items={items}
              loading={loading}
              error={error}
              nextCursor={nextCursor}
              loadingMore={!!loadingMore}
              pageError={pageError}
              choose={choose}
              loadMore={loadMore}
              retry={retrySearch}
            />
          </MentionCandidatesBoundary>
        </PopoverContent>
      </Popover>
      {selected.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 px-1 pt-1">
          {selected.map((item) => (
            <Badge key={item.start} variant="secondary" className="max-w-full gap-1">
              <span className="max-w-64 truncate" title={item.label}>
                {item.label}
              </span>
              <button
                type="button"
                disabled={disabled}
                aria-label={tr("移除引用 {{v0}}", { v0: item.label })}
                onClick={() => {
                  onValueChange(value.slice(0, item.start) + value.slice(item.start + item.token.length));
                  setCursor(null);
                }}
              >
                <XIcon className="size-3" />
              </button>
            </Badge>
          ))}
          <span className="text-muted-foreground text-xs">{tr("发送时读取最新详情 · 最多 10 条")}</span>
        </div>
      )}
    </div>
  );
}
