import React from 'react';
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/tauri";
import { getVersion } from "@tauri-apps/api/app";
import { checkUpdate, installUpdate, onUpdaterEvent } from "@tauri-apps/api/updater";
import { relaunch } from "@tauri-apps/api/process";
import { listen } from "@tauri-apps/api/event";
import { useTranslation } from "react-i18next";
import HardwareCheck from "./components/HardwareCheck";
import ModelLibrary from "./components/ModelLibrary";
import OnlineFallback from "./components/OnlineFallback";
import Chat from "./components/Chat";
import ChatHistory from "./components/ChatHistory";
import MemoryCore from "./components/MemoryCore";
import SkillsTools from "./components/SkillsTools";
import AgentsView from "./components/AgentsView";
import KanbanBoard from "./components/KanbanBoard";
import Notebook from "./components/Notebook";
import FileExplorer from "./components/FileExplorer";
import HermesMuse from "./components/HermesMuse";
import BrowserUseMode from "./components/BrowserUseMode";
import { SystemProfile } from "./lib/modelTiers";

type View = "chat" | "chats" | "hardware" | "library" | "online" | "memory" | "skills_tools" | "agents" | "kanban" | "notebook" | "muse" | "browser";
type Theme = "light" | "dark" | "legacy-light" | "legacy-dark";

interface InstallProgress {
  stage: "downloading" | "installing" | "done" | "error";
  percent: number;
  message: string;
}


function KeepAlive({ viewName, currentView, children }: { viewName: string, currentView: string, children: any }) {
  const [mounted, setMounted] = useState(viewName === currentView);
  useEffect(() => {
    if (viewName === currentView) setMounted(true);
  }, [currentView]);
  if (!mounted) return null;
  const isChat = viewName === "chat";


  return (


    <div style={{ display: viewName === currentView ? (isChat ? "flex" : "block") : "none", height: "100%", width: "100%", flexDirection: isChat ? "column" : undefined, minHeight: isChat ? 0 : undefined }}>
      {children}
    </div>
  );
}

export default function App() {
  const { t } = useTranslation();
  const [theme, setTheme] = useState<Theme>("dark");
  const [view, setView] = useState<View>("chat");
  const [profile, setProfile] = useState<SystemProfile | null>(null);
  const [ollamaReady, setOllamaReady] = useState<boolean | null>(null);
  const [ollamaServerRunning, setOllamaServerRunning] = useState<boolean | null>(null);
  const [startingServer, setStartingServer] = useState(false);
  const [installProgress, setInstallProgress] = useState<InstallProgress | null>(null);
  const [installing, setInstalling] = useState(false);
  const [installedModels, setInstalledModels] = useState<string[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [appVersion, setAppVersion] = useState<string>("");
  const [updateAvailable, setUpdateAvailable] = useState<any>(null);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [showFileExplorer, setShowFileExplorer] = useState(true);

  function refreshInstalledModels() {
    invoke<string[]>("list_installed_models").then(setInstalledModels).catch(() => setInstalledModels([]));
  }

  function checkOllamaServer() {
    invoke<boolean>("ollama_server_running").then(setOllamaServerRunning).catch(() => setOllamaServerRunning(false));
  }


  useEffect(() => {
    if (!activeSessionId) {
      invoke<any[]>("list_chat_sessions").then((list) => {
        if (list && list.length > 0) {
          setActiveSessionId(list[0].id);
        } else {
          invoke<{ id: string }>("new_chat_session", { model: "genesis", projectId: null })
            .then((s) => setActiveSessionId(s.id));
        }
      }).catch(console.error);
    }
  }, []);

  useEffect(() => {
    getVersion().then(setAppVersion).catch(console.error);
    async function runUpdateCheck() {
      try {
        const info = await invoke<{ available: boolean; latest_version: string; release_url: string; download_url?: string }>("check_for_updates");
        if (info.available) {
          setUpdateAvailable({ version: info.latest_version, downloadUrl: info.download_url, releaseUrl: info.release_url });
        }
      } catch (error) {
        console.error("Update check failed", error);
      }
    }
    runUpdateCheck();
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  useEffect(() => {
    const applyCustomTheme = () => {
      try {
        const stored = localStorage.getItem("custom_theme");
        const doc = document.documentElement;
        if (stored) {
          const colors = JSON.parse(stored);
          if (colors.bg) doc.style.setProperty("--bg", colors.bg);
          if (colors.bgRaised) doc.style.setProperty("--bg-raised", colors.bgRaised);
          if (colors.ink) doc.style.setProperty("--ink", colors.ink);
          if (colors.accent) doc.style.setProperty("--accent", colors.accent);
        } else {
          doc.style.removeProperty("--bg");
          doc.style.removeProperty("--bg-raised");
          doc.style.removeProperty("--ink");
          doc.style.removeProperty("--accent");
        }
      } catch (e) {}
    };
    
    applyCustomTheme();
    window.addEventListener("theme-changed", applyCustomTheme);
    return () => window.removeEventListener("theme-changed", applyCustomTheme);
  }, []);

  useEffect(() => {
    invoke<boolean>("ollama_installed").then(setOllamaReady).catch(() => setOllamaReady(false));
    invoke<SystemProfile>("scan_system").then(setProfile).catch(() => {});
    refreshInstalledModels();
    checkOllamaServer();
    const serverPoll = setInterval(checkOllamaServer, 5000);

    const unlisten = listen<InstallProgress>("ollama-install-progress", (event) => {
      setInstallProgress(event.payload);
      if (event.payload.stage === "done") {
        setOllamaReady(true);
        setInstalling(false);
        checkOllamaServer();
      }
      if (event.payload.stage === "error") {
        setInstalling(false);
      }
    });
    return () => {
      unlisten.then((f) => f());
      clearInterval(serverPoll);
    };
  }, []);

  async function handleInstallOllama() {
    setInstalling(true);
    setInstallProgress({ stage: "downloading", percent: 0, message: "Starting…" });
    try {
      await invoke<string>("install_ollama");
    } catch (e) {
      setInstallProgress({ stage: "error", percent: 0, message: String(e) });
      setInstalling(false);
    }
  }

  async function handleStartOllamaServer() {
    setStartingServer(true);
    try {
      await invoke<string>("start_ollama_server");
      setTimeout(() => {
        checkOllamaServer();
        setStartingServer(false);
      }, 1500);
    } catch (e) {
      setStartingServer(false);
    }
  }

  function openSession(sessionId: string) {
    setActiveSessionId(sessionId);
    setView("chat");
  }

  async function goToChat() {
    refreshInstalledModels();
    if (!activeSessionId) {
      const model = "genesis";
      const session = await invoke<{ id: string }>("new_chat_session", { model, projectId: null });
      setActiveSessionId(session.id);
    }
    setView("chat");
  }


  const handleCloseExplorer = React.useCallback(() => setShowFileExplorer(false), []);

  const handleMinimize = React.useCallback(async () => {
    try {
      await invoke("minimize_window");
    } catch (e) {
      console.warn("Tauri minimize_window failed:", e);
    }
  }, []);

  const memoAgents = React.useMemo(() => <AgentsView installedModels={installedModels} />, [installedModels]);
  const memoKanban = React.useMemo(() => <KanbanBoard />, []);
  const memoNotebook = React.useMemo(() => <Notebook />, []);
  const memoBrowser = React.useMemo(() => <BrowserUseMode />, []);
  const memoMuse = React.useMemo(() => <HermesMuse />, []);
  const memoChats = React.useMemo(() => <ChatHistory installedModels={installedModels} onOpenSession={openSession} />, [installedModels]);
  const memoMemory = React.useMemo(() => <MemoryCore />, []);
  const memoSkills = React.useMemo(() => <SkillsTools />, []);
  const memoHardware = React.useMemo(() => <HardwareCheck theme={theme} />, [theme]);
  const memoLibrary = React.useMemo(() => <ModelLibrary profile={profile} />, [profile]);
  const memoOnline = React.useMemo(() => <OnlineFallback />, []);
  const memoChat = React.useMemo(() => (
    activeSessionId ? (
      <Chat 
        sessionId={activeSessionId} 
        installedModels={installedModels} 
        theme={theme}
        onNewChat={async () => {
          const session = await invoke<{ id: string }>("new_chat_session", { model: "genesis", projectId: null });
          setActiveSessionId(session.id);
        }}
      />
    ) : (
      <p style={{ color: "var(--ink-soft)" }}>Starting a new chat.</p>
    )
  ), [activeSessionId, installedModels, theme]);

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingRight: '4px' }}>
          <div className="wordmark" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <div className="status-dot" title="Core Online"></div>
            Genesis Grid
          </div>
          <button
            onClick={handleMinimize}
            className="sidebar-close-btn"
            style={{
              background: "transparent",
              border: "none",
              color: "var(--ink-soft)",
              cursor: "pointer",
              padding: "4px 8px",
              borderRadius: "4px",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: "14px"
            }}
            title="Minimize Genesis Grid"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <line x1="5" y1="12" x2="19" y2="12"></line>
            </svg>
          </button>
        </div>

        <button 
          className="nav-item" 
          style={{ 
            display: 'flex', 
            justifyContent: 'space-between', 
            alignItems: 'center',
            background: 'var(--bg-sunken)',
            border: '1px solid var(--border)',
            padding: '8px 12px',
            marginTop: '-10px'
          }}
        >
          <span style={{ color: 'var(--ink-soft)' }}>Search...</span>
          <kbd style={{ 
            fontFamily: 'var(--font-mono)', 
            fontSize: '10px', 
            background: 'var(--bg-raised)', 
            padding: '2px 6px', 
            borderRadius: '4px',
            border: '1px solid var(--border)'
          }}>⌘K</kbd>
        </button>

        {updateAvailable && (
          <div className="card" style={{ padding: 12, fontSize: 12, background: "var(--accent)", color: "#fff", border: "none" }}>
            <div style={{ fontWeight: "bold" }}>Update v{updateAvailable.version} is available!</div>
            {updateAvailable.body && (
              <div style={{ fontSize: 11, opacity: 0.9, margin: "6px 0", maxHeight: 60, overflowY: "auto", background: "rgba(0,0,0,0.15)", padding: 6, borderRadius: 4 }}>
                {updateAvailable.body}
              </div>
            )}
            {updateError && (
              <div style={{ fontSize: 11, color: "#ffdddd", marginTop: 4 }}>
                ⚠️ {updateError}
              </div>
            )}
            <button
              className="btn"
              style={{ marginTop: 8, width: "100%", background: "#fff", color: "var(--accent)", fontWeight: "bold" }}
              onClick={async () => {
                setInstallingUpdate(true);
                setUpdateError(null);
                try {
                  if (updateAvailable.downloadUrl) {
                    const msg = await invoke<string>("install_app_update", { downloadUrl: updateAvailable.downloadUrl });
                    alert(msg || "Update installed. Restarting Genesis Grid...");
                  } else {
                    await invoke("open_url", { url: updateAvailable.releaseUrl || "https://github.com/Coraje187/genesis-grid/releases/latest" });
                  }
                } catch (e: any) {
                  console.error(e);
                  setUpdateError(e?.message || String(e));
                } finally {
                  setInstallingUpdate(false);
                }
              }}
              disabled={installingUpdate}
            >
              {installingUpdate ? "Downloading & Installing…" : "Install Update"}
            </button>
          </div>
        )}

        {ollamaReady === false && (
          <div className="card" style={{ padding: 12, fontSize: 12 }}>
            Ollama isn't installed yet. Genesis Grid needs it to run local
            models.
            {installProgress && (
              <div style={{ margin: "8px 0", color: "var(--ink-soft)" }}>
                {installProgress.message}
                {installProgress.stage === "downloading" && (
                  <div
                    style={{
                      marginTop: 6,
                      height: 4,
                      background: "var(--bg-sunken)",
                      borderRadius: 2,
                      overflow: "hidden",
                    }}
                  >
                    <div
                      style={{
                        width: `${installProgress.percent}%`,
                        height: "100%",
                        background: "var(--accent)",
                        transition: "width 0.2s ease",
                      }}
                    />
                  </div>
                )}
              </div>
            )}
            <button
              className="btn"
              style={{ marginTop: 8, width: "100%" }}
              onClick={handleInstallOllama}
              disabled={installing}
            >
              {installing ? "Installing…" : "Install Ollama"}
            </button>
          </div>
        )}

        {ollamaReady === true && ollamaServerRunning === false && (
          <div className="card" style={{ padding: 12, fontSize: 12 }}>
            Ollama is installed but not running right now.
            <button
              className="btn"
              style={{ marginTop: 8, width: "100%" }}
              onClick={handleStartOllamaServer}
              disabled={startingServer}
            >
              {startingServer ? "Starting…" : "Start Ollama"}
            </button>
          </div>
        )}

        <nav className="nav-list">
          <button
            className="nav-item"
            aria-current={view === "chat" ? "page" : undefined}
            onClick={goToChat}
          >
            {t("chat")}
          </button>
          <button
            className="nav-item"
            aria-current={view === "chats" ? "page" : undefined}
            onClick={() => setView("chats")}
          >
            {t("chatsAndProjects")}
          </button>
          <button
            className="nav-item"
            aria-current={view === "agents" ? "page" : undefined}
            onClick={() => setView("agents")}
          >
            Agents Crew
          </button>
          <button
            className="nav-item"
            aria-current={view === "kanban" ? "page" : undefined}
            onClick={() => setView("kanban")}
          >
            Kanban Board
          </button>
          <button
            className="nav-item"
            aria-current={view === "notebook" ? "page" : undefined}
            onClick={() => setView("notebook")}
          >
            Open Notebook
          </button>
          <button
            className="nav-item"
            aria-current={view === "browser" ? "page" : undefined}
            onClick={() => setView("browser")}
          >
            Web Agent
          </button>
          <button
            className="nav-item"
            aria-current={view === "memory" ? "page" : undefined}
            onClick={() => setView("memory")}
          >
            {t("memoryCore")}
          </button>
          <button
            className="nav-item"
            aria-current={view === "muse" ? "page" : undefined}
            onClick={() => setView("muse")}
          >
            Creator Forge
          </button>
          <button
            className="nav-item"
            aria-current={view === "hardware" ? "page" : undefined}
            onClick={() => setView("hardware")}
          >
            {t("myMachine")}
          </button>
          <button
            className="nav-item"
            aria-current={view === "library" ? "page" : undefined}
            onClick={() => {
              setView("library");
            }}
          >
            {t("modelLibrary")}
          </button>
          <button
            className="nav-item"
            aria-current={view === "online" ? "page" : undefined}
            onClick={() => setView("online")}
          >
            {t("useOnlineInstead")}
          </button>
          <button
            className="nav-item"
            onClick={() => setShowFileExplorer(!showFileExplorer)}
          >
            {showFileExplorer ? "Hide Explorer" : "Show Explorer"}
          </button>
        </nav>

        <button
          className="nav-item"
          aria-current={view === "skills_tools" ? "page" : undefined}
          onClick={() => setView("skills_tools")}
          style={{ marginTop: "auto" }}
        >
          {t("settings")}
        </button>

        <div className="theme-toggle" style={{ marginTop: 0 }}>
          <button onClick={() => {
            const themes: Theme[] = ["dark", "light", "legacy-dark", "legacy-light"];
            const nextIndex = (themes.indexOf(theme) + 1) % themes.length;
            setTheme(themes[nextIndex]);
          }}>
            Theme: {theme === "dark" ? "Gold Dark" : theme === "light" ? "Gold Light" : theme === "legacy-dark" ? "Classic Dark" : "Classic Light"}
          </button>
        </div>

                <div 
          className="brand-footer"
          onClick={() => invoke("open_url", { url: "https://genesisgridlabs.xyz/" })}
          style={{ cursor: "pointer", textDecoration: "underline", paddingBottom: "20px" }}
        >
          © 2026 Genesis Grid Labs,
          <div style={{ fontSize: 10, opacity: 0.6, marginTop: 4, textDecoration: "none" }}>
            v{appVersion}
          </div>
        </div>
      </aside>

      <main className="main-view" style={{ position: "relative" }}>
        <div style={{ position: "absolute", top: 16, right: 16, zIndex: 100, display: "flex", alignItems: "center", gap: "8px" }}>
          <button 
            onClick={handleMinimize}
            className="sidebar-close-btn"
            style={{
              background: "var(--bg-sunken)",
              border: "1px solid var(--border)",
              padding: "6px",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center"
            }}
            title="Minimize Genesis Grid"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <line x1="5" y1="12" x2="19" y2="12"></line>
            </svg>
          </button>
          {!showFileExplorer && (
            <button 
              onClick={() => setShowFileExplorer(true)}
              className="sidebar-close-btn"
              style={{
                background: "var(--bg-sunken)",
                border: "1px solid var(--border)",
                padding: "6px",
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                justifyContent: "center"
              }}
              title="Open Explorer"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
                <line x1="15" y1="3" x2="15" y2="21"></line>
              </svg>
            </button>
          )}
        </div>
        <KeepAlive viewName="agents" currentView={view}>{memoAgents}</KeepAlive>
        <KeepAlive viewName="kanban" currentView={view}>{memoKanban}</KeepAlive>
        <KeepAlive viewName="notebook" currentView={view}>{memoNotebook}</KeepAlive>
        <KeepAlive viewName="browser" currentView={view}>{memoBrowser}</KeepAlive>
        <KeepAlive viewName="muse" currentView={view}>{memoMuse}</KeepAlive>
        <KeepAlive viewName="chat" currentView={view}>{memoChat}</KeepAlive>
        <KeepAlive viewName="chats" currentView={view}>{memoChats}</KeepAlive>
        <KeepAlive viewName="memory" currentView={view}>{memoMemory}</KeepAlive>
        <KeepAlive viewName="skills_tools" currentView={view}>{memoSkills}</KeepAlive>
        <KeepAlive viewName="hardware" currentView={view}>{memoHardware}</KeepAlive>
        <KeepAlive viewName="library" currentView={view}>{memoLibrary}</KeepAlive>
        <KeepAlive viewName="online" currentView={view}>{memoOnline}</KeepAlive>
      </main>
      
      {showFileExplorer && (
        <aside className="right-sidebar">
          <FileExplorer onClose={handleCloseExplorer} onMinimize={handleMinimize} />
        </aside>
      )}
    </div>
  );
}
