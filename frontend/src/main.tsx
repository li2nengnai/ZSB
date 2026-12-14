import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";
import { MotionConfig } from "framer-motion";
import App from "./App";
import { bootstrapOtaRuntime } from "./lib/otaUpdater";
import { hydrateOfflineStorage } from "./lib/offlineEngine/idbBridge";
import { initBakedPaperTextures } from "./lib/paperTexture";
import "./index.css";
import "./lib/homeInteractions/reading-zoom.js";
import "./lib/homeInteractions/scene-touch.js";
import "./lib/homeInteractions/reading-zoom.css";
import "./lib/homeInteractions/study-hints.css";
import "./lib/homeInteractions/short-dock.css";
import "./lib/homeInteractions/subject-focus.css";

initBakedPaperTextures();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

async function mountApp(): Promise<void> {
  await hydrateOfflineStorage();
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <MotionConfig reducedMotion="user">
            <App />
          </MotionConfig>
        </BrowserRouter>
      </QueryClientProvider>
    </StrictMode>
  );
  return new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}

void bootstrapOtaRuntime(mountApp).catch((error) => {
  console.error("[ZSB OTA] bootstrap fallback:", error);
  const rootEl = document.getElementById("root");
  if (rootEl && rootEl.childElementCount === 0) {
    void mountApp();
  }
});
