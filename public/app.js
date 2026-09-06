/* tiny-feedreader 前端交互:原生 ES Module,无依赖 */

async function post(url) {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function closestId(el) {
  return el.closest("[data-id]")?.dataset.id;
}

function setButton(btn, text, disabled) {
  if (!btn) return;
  btn.textContent = text;
  btn.disabled = Boolean(disabled);
}

/* ---------- 页内 toast(禁止原生 alert/confirm/prompt) ---------- */

let toastTimer = null;
function toast(message, kind = "info") {
  let el = document.getElementById("toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "toast";
    document.body.appendChild(el);
  }
  el.textContent = message;
  el.className = `show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.className = "";
  }, 4000);
}

function alertError(e) {
  toast(e.message || "操作失败", "error");
}

/* 两步确认:第一次点击进入待确认态(按钮变红显示确认文案),再次点击才执行 */
function armButton(btn, armedText, onConfirm) {
  if (btn.dataset.armed === "1") {
    disarmButton(btn);
    onConfirm();
    return;
  }
  btn.dataset.armed = "1";
  btn.dataset.origText = btn.textContent;
  btn.textContent = armedText;
  btn.classList.add("armed");
  setTimeout(() => disarmButton(btn), 4000);
}

function disarmButton(btn) {
  delete btn.dataset.armed;
  if (btn.dataset.origText) btn.textContent = btn.dataset.origText;
  btn.classList.remove("armed");
}

/* 表单两步确认(如删除订阅源):首次提交被拦截并武装按钮,再次点击才真正提交 */
document.addEventListener("submit", (e) => {
  const form = e.target.closest("form[data-confirm]");
  if (!form) return;
  if (form.dataset.armed === "1") {
    delete form.dataset.armed;
    return;
  }
  e.preventDefault();
  form.dataset.armed = "1";
  const btn = form.querySelector("button");
  if (btn) {
    btn.dataset.origText = btn.textContent;
    btn.textContent = form.dataset.confirm;
    btn.classList.add("armed");
  }
  setTimeout(() => {
    if (form.isConnected && form.dataset.armed === "1") {
      delete form.dataset.armed;
      if (btn) {
        btn.textContent = btn.dataset.origText;
        btn.classList.remove("armed");
      }
    }
  }, 4000);
});

/* ---------- 手动 AI:fetch 流式读取 SSE 并实时渲染 ---------- */

async function consumeSSE(res, onEvent) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let newline;
    while ((newline = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, newline).trim();
      buf = buf.slice(newline + 1);
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (payload) onEvent(JSON.parse(payload));
    }
  }
}

async function streamAI(id, task, btn, busyText) {
  setButton(btn, busyText, true);
  const box = document.getElementById(task === "summarize" ? "summary-box" : "translate-box");
  const summaryEl = document.getElementById("summary-body");
  const content = document.getElementById("article-content");
  const blockDivs = content ? [...content.querySelectorAll(".block")] : [];
  try {
    const res = await fetch(`/api/articles/${id}/${task}/stream`, { method: "POST" });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    box.querySelectorAll(".hint").forEach((h) => (h.hidden = true));
    await consumeSSE(res, (ev) => {
      if (ev.delta && summaryEl) {
        summaryEl.hidden = false;
        summaryEl.textContent += ev.delta;
      } else if (ev.blocks) {
        for (const [idx, text] of Object.entries(ev.blocks)) {
          const block = blockDivs[Number(idx)];
          if (!block || !text) continue;
          let t = block.querySelector(".trans");
          if (!t) {
            t = document.createElement("div");
            t.className = "trans";
            block.appendChild(t);
          }
          t.textContent = text;
        }
      } else if (ev.error) {
        box.dataset.state = "error";
        throw new Error(ev.error);
      } else if (ev.done) {
        if (task === "summarize") {
          box.dataset.state = "done";
          btn.hidden = true;
        } else {
          location.reload();
        }
      }
    });
  } catch (err) {
    box.dataset.state = "error";
    const hint = box.querySelector(".hint");
    if (hint) {
      hint.hidden = false;
      hint.textContent = `✗ ${err.message}`;
      hint.className = "hint error";
    }
    setButton(btn, "失败,点击重试", false);
  }
}

/* ---------- 立即刷新(轮询未读数,稳定后重载) ---------- */

async function refreshAll(btn) {
  setButton(btn, "刷新中…", true);
  try {
    await post("/api/refresh");
  } catch (e) {
    alertError(e);
    setButton(btn, "刷新", false);
    return;
  }
  let last = -1;
  let stable = 0;
  let tries = 0;
  const timer = setInterval(async () => {
    tries += 1;
    if (tries > 100) {
      clearInterval(timer);
      location.reload();
      return;
    }
    try {
      const data = await fetch("/api/unread").then((r) => r.json());
      const unread = data.unreadTotal ?? 0;
      btn.textContent = `刷新中… 未读 ${unread}`;
      if (tries > 3 && unread === last) stable += 1;
      else stable = 0;
      last = unread;
      if (stable >= 3) {
        clearInterval(timer);
        location.reload();
      }
    } catch {
      /* 继续轮询 */
    }
  }, 3000);
}

/* ---------- 点击分发 ---------- */

document.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-action]");
  if (!btn || btn.tagName === "FORM") return;
  const action = btn.dataset.action;

  try {
    if (action === "toggle-star") {
      const id = closestId(btn);
      const starred = btn.dataset.starred === "1";
      const data = await post(`/api/articles/${id}/${starred ? "unstar" : "star"}`);
      document.querySelectorAll('[data-action="toggle-star"]').forEach((b) => {
        b.dataset.starred = data.isStarred ? "1" : "0";
        if (b.closest(".article")) b.textContent = data.isStarred ? "★ 已收藏" : "☆ 收藏";
        else b.textContent = data.isStarred ? "★" : "☆";
      });
    } else if (action === "toggle-read") {
      const id = closestId(btn);
      const read = btn.dataset.read === "1";
      const data = await post(`/api/articles/${id}/${read ? "unread" : "read"}`);
      btn.dataset.read = data.isRead ? "1" : "0";
      if (btn.closest(".article")) {
        btn.textContent = data.isRead ? "标为未读" : "标为已读";
      } else {
        const li = btn.closest("li");
        if (li) li.className = data.isRead ? "read" : "unread";
        btn.textContent = data.isRead ? "○" : "●";
      }
    } else if (action === "ai-summarize") {
      await streamAI(closestId(btn), "summarize", btn, "生成中…");
    } else if (action === "ai-translate") {
      await streamAI(closestId(btn), "translate", btn, "翻译中…");
    } else if (action === "toggle-translation") {
      const content = document.getElementById("article-content");
      const only = content.classList.toggle("translation-only");
      setButton(btn, only ? "双语对照" : "只看译文");
    } else if (action === "test-ai") {
      const form = btn.closest("form");
      const result = document.getElementById("ai-test-result");
      const payload = {
        ai_base_url: form.querySelector('[name="ai_base_url"]').value.trim(),
        ai_api_key: form.querySelector('[name="ai_api_key"]').value.trim(),
        ai_model: form.querySelector('[name="ai_model"]').value.trim(),
      };
      setButton(btn, "测试中…", true);
      result.textContent = "";
      result.className = "hint";
      try {
        const res = await fetch("/api/settings/test-ai", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.ok) {
          result.textContent = `✓ ${data.message}`;
          result.className = "hint ok";
        } else {
          result.textContent = `✗ ${data.error || `HTTP ${res.status}`}`;
          result.className = "hint error";
        }
      } catch (err) {
        result.textContent = `✗ ${err.message || "网络错误"}`;
        result.className = "hint error";
      }
      setButton(btn, "测试连接", false);
    } else if (action === "read-all") {
      const feedId = btn.dataset.feed || null;
      armButton(btn, feedId ? "确认:此源全部标为已读?" : "确认:全部标为已读?", async () => {
        setButton(btn, "处理中…", true);
        const res = await fetch("/api/articles/read-all", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ feedId: feedId ? Number(feedId) : null }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        location.reload();
      });
    } else if (action === "refresh") {
      await refreshAll(btn);
    } else if (action === "fetch-feed") {
      const id = closestId(btn);
      setButton(btn, "抓取中…", true);
      try {
        await post(`/api/feeds/${id}/fetch`);
        setTimeout(() => location.reload(), 1500);
      } catch (err) {
        alertError(err);
        setButton(btn, "抓取", false);
      }
    }
  } catch (err) {
    alertError(err);
    if (btn.dataset.action.startsWith("ai-")) setButton(btn, "失败,点击重试", false);
  }
});
