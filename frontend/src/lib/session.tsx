import * as React from "react";
import { getSession } from "./api";
import type { Session } from "./types";

type SessionCtx = {
  session: Session | null; // undefined = 加载中
  reload: () => Promise<void>;
};

const Ctx = React.createContext<SessionCtx>({ session: null, reload: async () => {} });

export function useSession() {
  return React.useContext(Ctx);
}

/** SPA 的会话门卫:显式状态管理,登录/登出后 reload 即可可靠切换界面 */
export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = React.useState<Session | null | undefined>(undefined);

  const reload = React.useCallback(async () => {
    try {
      setSession(await getSession());
    } catch {
      // /api/session 理论上不报错;网络异常时按未登录处理
      setSession({ initialized: false, authenticated: false });
    }
  }, []);

  React.useEffect(() => {
    void reload();
  }, [reload]);

  return <Ctx.Provider value={{ session: session ?? null, reload }}>{children}</Ctx.Provider>;
}
