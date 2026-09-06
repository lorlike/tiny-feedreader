import type { FC } from "hono/jsx";
import { Flash, Layout, Nav } from "./layout";

export const SettingsPage: FC<{
  aiBaseUrl: string;
  aiModel: string;
  hasApiKey: boolean;
  retentionDays: number;
  encryptionEnabled: boolean;
  msg?: string;
}> = ({ aiBaseUrl, aiModel, hasApiKey, retentionDays, encryptionEnabled, msg }) => (
  <Layout title="设置">
    <Nav refresh={false} />
    <Flash msg={msg} />
    <main class="page narrow">
      <h1>设置</h1>

      <section class="card">
        <h2>AI 服务(OpenAI 兼容接口)</h2>
        {!encryptionEnabled && (
          <p class="hint error">未设置 ENCRYPTION_KEY secret,API Key 将明文存库。建议:`wrangler secret put ENCRYPTION_KEY`。</p>
        )}
        <form method="post" action="/settings">
          <label>
            Base URL
            <input
              type="url"
              name="ai_base_url"
              value={aiBaseUrl}
              placeholder="https://api.deepseek.com/v1"
            />
          </label>
          <label>
            API Key {hasApiKey && <span class="hint">(已保存,留空则不修改)</span>}
            <input type="password" name="ai_api_key" placeholder={hasApiKey ? "●●●●●●●●" : "sk-..."} autocomplete="off" />
          </label>
          <label>
            模型
            <input type="text" name="ai_model" value={aiModel} placeholder="deepseek-chat" />
          </label>
          <div class="ai-test">
            <button class="btn" type="button" data-action="test-ai">
              测试连接
            </button>
            <span class="hint" id="ai-test-result" />
          </div>

          <h2>数据保留</h2>
          <label>
            已读文章保留天数(收藏永久保留)
            <input type="number" name="retention_days" min={7} max={3650} value={retentionDays} />
          </label>

          <button class="btn primary" type="submit">
            保存设置
          </button>
        </form>
      </section>

      <section class="card">
        <h2>修改密码</h2>
        <form method="post" action="/settings/password">
          <label>
            当前密码
            <input type="password" name="current_password" required autocomplete="current-password" />
          </label>
          <label>
            新密码(至少 8 位)
            <input type="password" name="new_password" minlength={8} required autocomplete="new-password" />
          </label>
          <button class="btn" type="submit">
            修改并注销所有会话
          </button>
        </form>
      </section>
    </main>
  </Layout>
);
