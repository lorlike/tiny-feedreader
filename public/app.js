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

function alertError(e) {
  alert(e.message || "操作失败");
}

/* 表单删除确认 */
document.addEventListener("submit", (e) => {
  const form = e.target.closest("form[data-confirm]");
  if (form && !confirm(form.dataset.confirm)) e.preventDefault();
});

/* ---------- AI 轮询 ---------- */

function pollArticle(id, task, btn, busyText) {
  setButton(btn, busyText, true);
  let tries = 0;
  const timer = setInterval(async () => {
    tries += 1;
    if (tries > 300) {
      clearInterval(timer);
      setButton(btn, "超时,请刷新页面", true);
      return;
    }
    try {
      const data = await fetch(`/api/articles/${id}`).then((r) => r.json());
      const state = task === "summary" ? data.aiSummaryState : data.aiTranslationState;
      const jobStatus = task === "summary" ? data.summaryJobStatus : data.translateJobStatus;
      const jobActive = jobStatus === "pending" || jobStatus === "running";
      const failed = state === "error" || (jobStatus === "error" && !jobActive);
      if (state === "done" && !jobActive) {
        clearInterval(timer);
        location.reload();
      } else if (failed) {
        clearInterval(timer);
        setButton(btn, "失败,点击重试", false);
      }
    } catch {
      /* 网络抖动,继续轮询 */
    }
  }, 2000);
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
      pollArticle(closestId(btn), "summary", btn, "生成中…");
      await post(`/api/articles/${closestId(btn)}/summarize`);
    } else if (action === "ai-translate") {
      pollArticle(closestId(btn), "translate", btn, "翻译中…");
      await post(`/api/articles/${closestId(btn)}/translate`);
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
