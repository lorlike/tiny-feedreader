import * as React from "react";
import { cn } from "@/lib/utils";

type Toast = { id: number; message: string; variant: "default" | "error" };
type ToastInput = { message: string; variant?: "default" | "error" };

const ToastContext = React.createContext<(t: ToastInput) => void>(() => {});

export function useToast() {
  return React.useContext(ToastContext);
}

export function ToasterProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = React.useState<Toast[]>([]);
  const counter = React.useRef(0);

  const push = React.useCallback((t: ToastInput) => {
    const id = ++counter.current;
    setToasts((prev) => [...prev.slice(-3), { id, message: t.message, variant: t.variant ?? "default" }]);
    setTimeout(() => setToasts((prev) => prev.filter((x) => x.id !== id)), 4000);
  }, []);

  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-6 z-100 flex flex-col items-center gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={cn(
              "max-w-[90vw] rounded-md border bg-popover px-4 py-2.5 text-sm shadow-lg",
              t.variant === "error" ? "border-destructive/40 text-destructive" : "text-foreground",
            )}
          >
            {t.message}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
