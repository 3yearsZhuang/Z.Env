import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import {
  Modules,
  moduleCatalog,
  saveModules,
  type ModuleCatalog,
  type Selection,
} from "../lib/modules";
import { Button } from "./ui/button";
const ModuleCenter = lazy(() => import("./ModuleCenter"));

export default function ModuleHost({
  children,
  preview,
}: {
  children: ReactNode;
  preview: boolean;
}) {
  const [catalog, setCatalog] = useState<ModuleCatalog>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active)
        void moduleCatalog().then(
          (data) => {
            if (active) setCatalog(data);
          },
          (e) => {
            if (active) setError(String(e));
          },
        );
    });
    return () => {
      active = false;
    };
  }, [attempt]);
  if (!catalog)
    return (
      <main className="module-loading">
        {error ? (
          <>
            <p role="alert">{error}</p>
            <Button
              onClick={() => {
                setError("");
                setAttempt((n) => n + 1);
              }}
            >
              重新读取
            </Button>
          </>
        ) : (
          <p role="status">正在读取功能模块…</p>
        )}
      </main>
    );
  const save = async (next: Selection) => setCatalog(await saveModules(catalog.revision, next));
  return (
    <Modules.Provider value={{ enabled: catalog.enabled, catalog, save, preview }}>
      {catalog.firstRun ? (
        <main
          className={`module-welcome${localStorage.getItem("zenv-artwork") === "off" ? "" : " illustrated"}`}
        >
          <div>
            <h1>
              <img src="/zenv-icon.png" width="38" height="38" alt="" />
              欢迎使用 Z.Env
            </h1>
            <p>选择这台设备需要的功能。以后可以在设置中调整。</p>
            <Suspense fallback={<p>正在加载模块…</p>}>
              <ModuleCenter welcome />
            </Suspense>
          </div>
        </main>
      ) : (
        children
      )}
    </Modules.Provider>
  );
}
