import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App } from "./App";
import { ToasterProvider } from "./components/toaster";
import { SessionProvider } from "./lib/session";
import { initTheme } from "./lib/theme";
import "./index.css";

initTheme();

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <SessionProvider>
        <ToasterProvider>
          <BrowserRouter>
            <App />
          </BrowserRouter>
        </ToasterProvider>
      </SessionProvider>
    </QueryClientProvider>
  </StrictMode>,
);
