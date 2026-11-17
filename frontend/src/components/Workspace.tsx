import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { Database, ArrowLeft, ArrowRight, Radio, Search } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useStats } from "../lib/hooks";
import {
  editing,
  readLocal,
  useIndicator,
  useVisible,
  writeLocal,
} from "../lib/interaction";
import { navigation, shortcutLabel } from "../lib/navigation";
import { useRouteEffects } from "../lib/routeEffects";
import { OverlayContext } from "../lib/overlayContext";
import { IconButton } from "./common";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

export default function Workspace({ children }: { children: ReactNode }) {
  const stats = useStats(true),
    location = useLocation(),
    visible = useVisible();
  const overlay = useContext(OverlayContext);
  const chosen = useRef(
    typeof readLocal("frontiersignal.sidebar") === "boolean",
  );
  const [collapsed, setCollapsed] = useState(() => {
    const saved = readLocal("frontiersignal.sidebar");
    return typeof saved === "boolean" ? saved : innerWidth < 1280;
  });
  const [scrolled, setScrolled] = useState(false);
  const sentinel = useRef<HTMLDivElement>(null),
    menu = useRef<HTMLElement>(null),
    content = useRef<HTMLDivElement>(null);
  const indicator = useIndicator(menu, location.pathname, true);
  useRouteEffects(content);
  const health = useQuery({
    queryKey: ["health"],
    queryFn: ({ signal }) => api<{ status: string }>("/health", { signal }),
    refetchInterval: visible ? 15000 : false,
    refetchOnWindowFocus: "always",
  });
  const toggle = () => {
    chosen.current = true;
    setCollapsed((value) => {
      writeLocal("frontiersignal.sidebar", !value);
      return !value;
    });
  };
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (
        !editing(event) &&
        !event.repeat &&
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        event.key.toLowerCase() === "b" &&
        !document.querySelector('[role="dialog"]')
      ) {
        event.preventDefault();
        toggle();
      }
    };
    const resize = () => {
      if (!chosen.current) setCollapsed(innerWidth < 1280);
    };
    document.addEventListener("keydown", key);
    window.addEventListener("resize", resize);
    return () => {
      document.removeEventListener("keydown", key);
      window.removeEventListener("resize", resize);
    };
  }, []);
  useEffect(() => {
    if (!sentinel.current || typeof IntersectionObserver === "undefined")
      return;
    const observer = new IntersectionObserver(([entry]) =>
      setScrolled(!entry.isIntersecting),
    );
    observer.observe(sentinel.current);
    return () => observer.disconnect();
  }, []);
  return (
    <div className={`workspace ${collapsed ? "is-collapsed" : ""}`}>
      <aside className="sidebar">
        <NavLink
          className="brand"
          to="/"
          aria-label="FrontierSignal AI 情报工作台"
        >
          <span className="brand-symbol">
            <Radio size={23} />
          </span>
          <span className="brand-copy">
            FrontierSignal<small>AI 情报工作台</small>
          </span>
        </NavLink>
        <div className="sidebar-toggle">
          <IconButton
            label={collapsed ? "展开侧栏" : "折叠侧栏"}
            aria-expanded={!collapsed}
            aria-controls="workspace-navigation"
            onClick={toggle}
          >
            {collapsed ? <ArrowRight size={18} /> : <ArrowLeft size={18} />}
          </IconButton>
        </div>
        <div className="nav-caption">工作空间</div>
        <nav id="workspace-navigation" aria-label="主导航" ref={menu}>
          <span ref={indicator} className="nav-indicator" aria-hidden="true" />
          {navigation.map((item) => (
            <Tooltip key={item.to}>
              <TooltipTrigger asChild>
                <NavLink
                  end
                  to={item.to}
                  aria-label={item.label}
                  className={`nav-item ${location.pathname === item.to ? "active" : ""}`}
                >
                  <item.icon size={18} />
                  <span className="nav-label">{item.label}</span>
                  {item.to === "/feed" && (
                    <span className="nav-count">
                      {stats.data?.total ?? "—"}
                    </span>
                  )}
                  {item.to === "/favorites" && (
                    <span className="nav-count">
                      {stats.data?.favorites ?? "—"}
                    </span>
                  )}
                  {item.to === "/tasks" && !!stats.data?.active_tasks && (
                    <span className="nav-count">{stats.data.active_tasks}</span>
                  )}
                </NavLink>
              </TooltipTrigger>
              {collapsed && (
                <TooltipContent side="right">{item.label}</TooltipContent>
              )}
            </Tooltip>
          ))}
        </nav>
        <div
          className="sidebar-bottom"
          aria-label={
            health.isError
              ? "本地服务连接异常"
              : health.isSuccess
                ? "本地服务已连接"
                : "正在连接服务"
          }
        >
          <span
            className={`status-dot ${health.isSuccess && !health.isError ? "online" : ""}`}
          />
          <span className="sidebar-status-copy">
            {health.isError
              ? "本地服务连接异常"
              : health.isSuccess
                ? "本地服务已连接"
                : "正在连接服务"}
            <small>个人工作空间 · 本地数据库</small>
          </span>
        </div>
      </aside>
      <main className="main-area">
        <div ref={sentinel} className="scroll-sentinel" aria-hidden="true" />
        <header className={`topbar ${scrolled ? "is-scrolled" : ""}`}>
          <span>
            工作空间 <span className="breadcrumb-separator">/</span>{" "}
            <strong>
              {navigation.find((item) => item.to === location.pathname)?.label}
            </strong>
          </span>
          <div className="topbar-actions">
            <button
              aria-label="快速查找"
              aria-keyshortcuts="Control+K Meta+K"
              className="command-trigger"
              onClick={() => overlay?.command()}
            >
              <Search size={17} />
              <span>快速查找</span>
              <kbd>{shortcutLabel()} K</kbd>
            </button>
            <span className="local-label">
              <Database size={16} />
              本地工作台
            </span>
          </div>
        </header>
        <div className="page-content" ref={content}>
          {children}
        </div>
      </main>
    </div>
  );
}
