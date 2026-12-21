import React, { lazy, Suspense } from "react";
import ReactDOM from "react-dom/client";
import { isTauri } from "@tauri-apps/api/core";
import "./index.css";
import "./styles.css";
import App from "./App";
import ModuleHost from "./components/ModuleHost";

const previewName = new URLSearchParams(window.location.search).get("preview");
const materialPreview = previewName === "material" || previewName === "miuix";
const macosOverlay = isTauri() && navigator.platform.startsWith("Mac");
if (macosOverlay) document.documentElement.classList.add("macos-overlay");

const MaterialPreview =
  import.meta.env.DEV && materialPreview
    ? lazy(() => import("./components/MaterialPreview"))
    : null;

async function start() {
  // Vite 将此分支及样本从桌面生产构建移除。真实桥接失败时不替换本机数据。
  const initialHistory =
    import.meta.env.DEV &&
    !isTauri() &&
    !("__TAURI_INTERNALS__" in window) &&
    !materialPreview &&
    previewName !== "off"
      ? (await import("./browserPreview")).startBrowserPreview()
      : undefined;
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      {macosOverlay && (
        <div className="window-drag-region" data-tauri-drag-region="" aria-hidden="true" />
      )}
      {MaterialPreview ? (
        <Suspense fallback={null}>
          <MaterialPreview />
        </Suspense>
      ) : (
        <ModuleHost preview={!!initialHistory}>
          <App initialHistory={initialHistory} />
        </ModuleHost>
      )}
    </React.StrictMode>,
  );
}
void start();
