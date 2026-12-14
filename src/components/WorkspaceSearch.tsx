import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import { createPortal } from "react-dom";
import { Search } from "lucide-react";
import { Input } from "./ui/input";

export type ScopeKey =
  "software" | "projects" | "services" | "docker" | "env" | "ai" | "history" | "logs";
export type SearchScope = {
  label: string;
  placeholder: string;
  value: string;
  change: (value: string) => void;
};
type Registry = {
  scopes: Partial<Record<ScopeKey, SearchScope>>;
  register: (key: ScopeKey, scope: SearchScope) => () => void;
  modalHost: HTMLElement | null;
  setModalHost: (host: HTMLElement | null) => void;
};
const WorkspaceSearch = createContext<Registry | null>(null);

export function WorkspaceSearchProvider({ children }: { children: ReactNode }) {
  const [scopes, setScopes] = useState<Registry["scopes"]>({});
  const [modalHost, setModalHost] = useState<HTMLElement | null>(null);
  const register = useCallback<Registry["register"]>((key, scope) => {
    setScopes((previous) => ({ ...previous, [key]: scope }));
    return () => {
      setScopes((previous) => {
        if (previous[key] !== scope) return previous;
        const next = { ...previous };
        delete next[key];
        return next;
      });
    };
  }, []);
  const registry = useMemo(
    () => ({ scopes, register, modalHost, setModalHost }),
    [scopes, register, modalHost],
  );
  return <WorkspaceSearch.Provider value={registry}>{children}</WorkspaceSearch.Provider>;
}

export function useWorkspaceSearch() {
  return useContext(WorkspaceSearch);
}

export function WorkspaceSearchLauncher({ children }: { children: ReactNode }) {
  const host = useContext(WorkspaceSearch)?.modalHost;
  return host ? createPortal(children, host) : children;
}

export function ModalSearchHost() {
  const setHost = useContext(WorkspaceSearch)?.setModalHost;
  return setHost ? <div className="modal-search-host" ref={setHost} /> : null;
}

/** Local filters retain original ownership. A standalone view can still be embedded without App. */
export function SearchBinding({
  scope,
  label,
  placeholder,
  value,
  change,
  standaloneClass,
  inputRef,
  standaloneVisible = true,
}: SearchScope & {
  scope: ScopeKey;
  standaloneClass?: string;
  inputRef?: Ref<HTMLInputElement>;
  standaloneVisible?: boolean;
}) {
  const register = useContext(WorkspaceSearch)?.register;
  const changeRef = useRef(change);
  useLayoutEffect(() => {
    changeRef.current = change;
  }, [change]);
  useLayoutEffect(
    () =>
      register?.(scope, { label, placeholder, value, change: (next) => changeRef.current(next) }),
    [register, scope, label, placeholder, value],
  );
  if (register) {
    return value.trim() ? (
      <div className="workspace-filter-summary">
        <span>当前筛选：{value}</span>
        <button type="button" onClick={() => change("")} aria-label={`清除${label}`}>
          清除
        </button>
      </div>
    ) : null;
  }
  if (!standaloneVisible) return null;
  return (
    <label className={standaloneClass}>
      <Search size={15} aria-hidden="true" />
      <Input
        ref={inputRef}
        type="search"
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(event) => change(event.currentTarget.value)}
      />
    </label>
  );
}
