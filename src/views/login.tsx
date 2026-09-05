import type { FC } from "hono/jsx";
import { Layout } from "./layout";

export const LoginPage: FC<{ error?: string }> = ({ error }) => (
  <Layout title="登录">
    <main class="auth">
      <h1>登录 tiny-feedreader</h1>
      {error && <p class="error">{error}</p>}
      <form method="post" action="/login">
        <label>
          密码
          <input type="password" name="password" autofocus required />
        </label>
        <button class="btn primary" type="submit">
          登录
        </button>
      </form>
    </main>
  </Layout>
);

export const SetupPage: FC<{ error?: string }> = ({ error }) => (
  <Layout title="初始化">
    <main class="auth">
      <h1>初始化</h1>
      <p class="hint">首次使用,请设置管理员密码。设置完成后本页面永久关闭。</p>
      {error && <p class="error">{error}</p>}
      <form method="post" action="/setup">
        <label>
          密码(至少 8 位)
          <input type="password" name="password" minlength={8} autofocus required />
        </label>
        <button class="btn primary" type="submit">
          完成
        </button>
      </form>
    </main>
  </Layout>
);
