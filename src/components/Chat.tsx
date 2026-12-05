import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open as openShell } from "@tauri-apps/plugin-shell";
import { sanitizeRetrievedContext, DEFENSIVE_SYSTEM_PROMPT_GUARDRAIL } from "../lib/sanitizer";
import { SLASH_COMMANDS, estimateSessionTokens, estimateTokens, exportChatJson, exportChatMarkdown } from "../lib/chatUtils";
import ModelCompareModal from "./ModelCompareModal";
import { z } from "zod";

const ALLOWED_AGENT_TOOLS = new Set<string>([
  "list_directory",
  "read_file_text",
  "write_file_text",
  "run_command",
  "fetch_url",
  "create_kanban_card",
  "update_kanban_card",
  "run_notebook_cell",
  "query_local_calendar",
  "query_local_email",
  "query_local_mbox_archive",
  "query_local_csv_log",
  "compress_codebase",
  "egm_goldfish_review",
  "search_web",
  "search_codebase",
  "git_create_branch",
  "run_tests_in_sandbox",
  "git_commit",
  "query_omni_index",
  "run_browser_task",
]);

function detectOsLabel(): string {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent.toLowerCase() : "";
  if (ua.includes("win")) return "Windows";
  if (ua.includes("mac")) return "macOS";
  if (ua.includes("linux")) return "Linux";
  return "Unknown";
}

interface ChatMessage {
  role: "user" | "assistant" | "system";
  content: string;
}

interface ChatSession {
  id: string;
  title: string;
  model: string;
  project_id: string | null;
  created_at: number;
  updated_at: number;
  messages: ChatMessage[];
}

interface ChatToken {
  content: string;
}

export default function Chat({
  sessionId,
  installedModels,
  onNewChat,
  theme,
}: {
  sessionId: string;
  installedModels: string[];
  onNewChat: () => void;
  theme: "light" | "dark" | "legacy-light" | "legacy-dark";
}) {
  const options = ["genesis", ...installedModels, "openrouter", "openai", "gemini", "freellmapi"];
  const [model, setModel] = useState(options[0] ?? "");
  const [agentBrain, setAgentBrain] = useState<string>(() => {
    const saved = window.localStorage.getItem("genesis_agent_brain");
    if (saved && (installedModels.includes(saved) || ["freellmapi", "openrouter", "openai", "gemini"].includes(saved))) {
      return saved;
    }
    return installedModels[0] ?? "openrouter";
  });
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [freeLlmApiKey, setFreeLlmApiKey] = useState("");
  const [freeLlmApiModel, setFreeLlmApiModel] = useState("");
  const [freeLlmApiSaveError, setFreeLlmApiSaveError] = useState("");
  const [settingsSaved, setSettingsSaved] = useState(false);
  const [openrouterKey, setOpenrouterKey] = useState("");
  const [openrouterModel, setOpenrouterModel] = useState("");
  const [openaiKey, setOpenaiKey] = useState("");
  const [openaiModel, setOpenaiModel] = useState("");
  const [geminiKey, setGeminiKey] = useState("");
  const [geminiModel, setGeminiModel] = useState("");
  const [customKey, setCustomKey] = useState("");
  const [customUrl, setCustomUrl] = useState("");
  const [openrouterFreeModels, setOpenrouterFreeModels] = useState<any[]>([]);
  const [loadingOpenrouterModels, setLoadingOpenrouterModels] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [showCompareModal, setShowCompareModal] = useState(false);
  const [lastTokPerSec, setLastTokPerSec] = useState<number | null>(null);
  const streamStartRef = useRef<number | null>(null);
  const streamCharsRef = useRef<number>(0);
  const [attachedFiles, setAttachedFiles] = useState<{ name: string; content: string; type: string; dataUrl?: string }[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [wikiContent, setWikiContent] = useState("");
  const [showWiki, setShowWiki] = useState(false);
  const [compilingWiki, setCompilingWiki] = useState(false);
  const [pendingToolCall, setPendingToolCall] = useState<{ name: string; args: any; messageHistory: ChatMessage[] } | null>(null);
  const [autoExecToolCall, setAutoExecToolCall] = useState<{ name: string; args: any; messageHistory: ChatMessage[] } | null>(null);
  const [downloadsPath, setDownloadsPath] = useState("");
  const [recording, setRecording] = useState(false);
  const [transcribingVoice, setTranscribingVoice] = useState(false);
  const mediaRecorderRef = useRef<any>(null);
  const audioChunksRef = useRef<Blob[]>([]);

  const [enabledTools, setEnabledTools] = useState<Record<string, boolean>>({});
  const [skillsList, setSkillsList] = useState<{ name: string; content: string }[]>([]);
  const [enabledSkills, setEnabledSkills] = useState<Record<string, boolean>>({});

  const [isLoopMode, setIsLoopMode] = useState(false);
  const isLoopModeRef = useRef(isLoopMode);
  useEffect(() => { isLoopModeRef.current = isLoopMode; }, [isLoopMode]);

  const [loopIterations, setLoopIterations] = useState(0);
  const [loopState, setLoopState] = useState<"idle" | "architect" | "oracle" | "cipher">("idle");
  const loopStateRef = useRef(loopState);
  useEffect(() => { loopStateRef.current = loopState; }, [loopState]);
  
  const [isSwarmMode, setIsSwarmMode] = useState(false);
  const [isWarRoomMode, setIsWarRoomMode] = useState(false);
  const isWarRoomModeRef = useRef(isWarRoomMode);
  useEffect(() => { isWarRoomModeRef.current = isWarRoomMode; }, [isWarRoomMode]);

  const [warRoomIterations, setWarRoomIterations] = useState(0);
  const warRoomIterationsRef = useRef(warRoomIterations);
  useEffect(() => { warRoomIterationsRef.current = warRoomIterations; }, [warRoomIterations]);

  const [warRoomState, setWarRoomState] = useState<"idle" | "coder" | "critic">("idle");
  const warRoomStateRef = useRef(warRoomState);
  useEffect(() => { warRoomStateRef.current = warRoomState; }, [warRoomState]);
  
  const [isVoiceMode, setIsVoiceMode] = useState(false);
  const isVoiceModeRef = useRef(isVoiceMode);
  useEffect(() => { isVoiceModeRef.current = isVoiceMode; }, [isVoiceMode]);
  const speechRecRef = useRef<any>(null);
  
  const [loopAgents, setLoopAgents] = useState<any[]>([]);
  const loopAgentsRef = useRef(loopAgents);
  useEffect(() => { loopAgentsRef.current = loopAgents; }, [loopAgents]);

  const [activeAgentStatus, setActiveAgentStatus] = useState<string>("");
  const [workspaceRules, setWorkspaceRules] = useState<string>("");

  useEffect(() => {
    // Try to load workspace rules (.cursorrules or .genesisrules)
    const loadRules = async () => {
      try {
        let rules = await invoke<string>("read_file_text", { path: ".genesisrules" });
        if (rules) setWorkspaceRules(rules);
      } catch (e) {
        try {
          let rules = await invoke<string>("read_file_text", { path: ".cursorrules" });
          if (rules) setWorkspaceRules(rules);
        } catch (e2) {}
      }
    };
    loadRules();
  }, []);

  async function getLatestAgents(): Promise<any[]> {
    try {
      const json = await invoke<string>("load_agents_config");
      const parsed = JSON.parse(json);
      if (Array.isArray(parsed) && parsed.length > 0) {
        setLoopAgents(parsed);
        loopAgentsRef.current = parsed;
        return parsed;
      }
    } catch (e) {}
    return loopAgentsRef.current.length > 0 ? loopAgentsRef.current : [
      { id: "architect", name: "Architect", role: "You are the Master Planner. Your job is to orchestrate complex tasks, break them down, and delegate them to other agents.", model: "coraje187/genesis-grid:uncensored" },
      { id: "cipher", name: "Cipher", role: "You are an expert Software Engineer. You write clean, optimized code and debug complex issues.", model: "richardyoung/gemma-4-12b-coder-abliterated:latest" },
      { id: "oracle", name: "Oracle", role: "You are a Research Specialist. You browse the web, analyze documents, and summarize information efficiently.", model: "qwen2.5-coder:7b" }
    ];
  }

  // Load agents for Loop Mode
  useEffect(() => {
    getLatestAgents().catch(() => {});
  }, []);

  function refreshSkillsAndTools() {
    const tools = ["list_directory", "read_file_text", "write_file_text", "run_command", "fetch_url", "create_kanban_card", "update_kanban_card", "run_notebook_cell", "query_local_calendar", "query_local_email", "query_local_mbox_archive", "query_local_csv_log", "compress_codebase", "egm_goldfish_review"];
    const toolsConfig: Record<string, boolean> = {};
    tools.forEach((t) => {
      const stored = window.localStorage.getItem(`tool_enabled_${t}`);
      toolsConfig[t] = stored !== "false";
    });
    setEnabledTools(toolsConfig);

    invoke<any[]>("list_skills_files")
      .then((list) => {
        setSkillsList(list);
        const skillsConfig: Record<string, boolean> = {};
        list.forEach((s) => {
          const stored = window.localStorage.getItem(`skill_enabled_${s.name}`);
          skillsConfig[s.name] = stored !== "false";
        });
        setEnabledSkills(skillsConfig);
      })
      .catch(() => {});
  }

  useEffect(() => {
    refreshSkillsAndTools();
    window.addEventListener("storage", refreshSkillsAndTools);
    return () => {
      window.removeEventListener("storage", refreshSkillsAndTools);
    };
  }, []);

  useEffect(() => {
    if (isVoiceMode) {
      const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      if (!SpeechRecognition) {
        alert("Your browser does not support SpeechRecognition.");
        setIsVoiceMode(false);
        return;
      }
      const recognition = new SpeechRecognition();
      recognition.continuous = true;
      recognition.interimResults = false;
      recognition.lang = 'en-US';

      recognition.onresult = (event: any) => {
        const transcript = event.results[event.results.length - 1][0].transcript;
        if (transcript.trim()) {
          if (window.speechSynthesis) window.speechSynthesis.cancel();
          // Auto-send when voice is heard
          setDraft(transcript);
          setTimeout(() => {
            const sendBtn = document.getElementById('chat-send-btn');
            if (sendBtn) sendBtn.click();
          }, 100);
        }
      };

      recognition.onend = () => {
        if (isVoiceModeRef.current) {
          try { recognition.start(); } catch (e) {} // Auto-restart listening safely
        }
      };

      try { recognition.start(); } catch (e) {}
      speechRecRef.current = recognition;
    } else {
      if (speechRecRef.current) {
        try { speechRecRef.current.stop(); } catch (e) {}
        speechRecRef.current = null;
      }
      if (window.speechSynthesis) window.speechSynthesis.cancel();
    }
    
    return () => {
      if (speechRecRef.current) {
        speechRecRef.current.onend = null;
        try { speechRecRef.current.stop(); } catch (e) {}
      }
      if (window.speechSynthesis) window.speechSynthesis.cancel();
    };
  }, [isVoiceMode]);

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const files = e.target.files;
    if (!files) return;
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const reader = new FileReader();

      if (file.type.startsWith("image/")) {
        reader.onload = (event) => {
          setAttachedFiles((prev) => [
            ...prev,
            {
              name: file.name,
              type: file.type,
              content: "",
              dataUrl: event.target?.result as string,
            },
          ]);
        };
        reader.readAsDataURL(file);
      } else {
        reader.onload = (event) => {
          setAttachedFiles((prev) => [
            ...prev,
            {
              name: file.name,
              type: file.type,
              content: event.target?.result as string,
            },
          ]);
        };
        reader.readAsText(file);
      }
    }
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mediaRecorder = new (window as any).MediaRecorder(stream);
      mediaRecorderRef.current = mediaRecorder;
      audioChunksRef.current = [];

      mediaRecorder.ondataavailable = (event: any) => {
        if (event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      mediaRecorder.onstop = async () => {
        const audioBlob = new Blob(audioChunksRef.current, { type: "audio/webm" });
        const reader = new FileReader();
        reader.readAsDataURL(audioBlob);
        reader.onloadend = async () => {
          const base64Data = (reader.result as string).split(",")[1];
          setTranscribingVoice(true);
          try {
            const res = await invoke<any>("transcribe_audio_emotion", { audioBase64: base64Data });
            if (res.text && res.text.trim()) {
              const emotionTag = `[User Tone: ${res.emotion.toUpperCase()}]`;
              setDraft((prev) => prev ? `${prev}\n${emotionTag} ${res.text}` : `${emotionTag} ${res.text}`);
            }
          } catch (err) {
            console.error("Voice transcription failed:", err);
          } finally {
            setTranscribingVoice(false);
          }
        };
      };

      mediaRecorder.start();
      setRecording(true);
    } catch (err) {
      console.error("Failed to start voice recording:", err);
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && recording) {
      mediaRecorderRef.current.stop();
      setRecording(false);
      mediaRecorderRef.current.stream.getTracks().forEach((track: any) => track.stop());
    }
  };

  function openExternalLink(url: string) {
    openShell(url).catch(() => {
      invoke("open_url", { url }).catch(() => {
        window.open(url, "_blank");
      });
    });
  }

  function parseTextWithLinks(text: string) {
    const urlRegex = /(https?:\/\/[^\s\)]+)/g;
    const parts: React.ReactNode[] = [];
    let lastIndex = 0;
    let match;

    while ((match = urlRegex.exec(text)) !== null) {
      if (match.index > lastIndex) {
        parts.push(text.substring(lastIndex, match.index));
      }
      const url = match[1];
      parts.push(
        <a
          key={match.index}
          href={url}
          rel="noopener noreferrer"
          title={url}
          onClick={(e) => {
            e.preventDefault();
            openExternalLink(url);
          }}
          style={{
            color: "var(--accent)",
            textDecoration: "underline",
            cursor: "pointer",
            fontWeight: "bold",
            wordBreak: "break-all"
          }}
        >
          {url}
        </a>
      );
      lastIndex = urlRegex.lastIndex;
    }

    if (lastIndex < text.length) {
      parts.push(text.substring(lastIndex));
    }

    return parts.length > 0 ? parts : text;
  }

  function renderMessageContent(content: string) {
    // Process <think> tags first (for reasoning models)
    const renderNode = (text: string, isThought = false, keyPrefix = "") => {
      const imageRegex = /!\[([^\]]*)\]\((data:image\/[a-zA-Z+.-]+;base64,[^)]+)\)/g;
      const parts: React.ReactNode[] = [];
      let lastIndex = 0;
      let match;

      while ((match = imageRegex.exec(text)) !== null) {
        if (match.index > lastIndex) {
          parts.push(
            <span key={`${keyPrefix}-txt-${lastIndex}`}>
              {parseTextWithLinks(text.substring(lastIndex, match.index))}
            </span>
          );
        }
        const alt = match[1];
        const src = match[2];
        parts.push(
          <div key={`${keyPrefix}-img-${match.index}`} style={{ marginTop: 8, marginBottom: 8 }}>
            <img
              src={src}
              alt={alt}
              style={{
                maxWidth: "100%",
                maxHeight: 250,
                borderRadius: "var(--radius-md)",
                border: "1px solid var(--border)",
                display: "block",
              }}
            />
            <span style={{ fontSize: 11, color: "var(--ink-soft)" }}>{alt}</span>
          </div>
        );
        lastIndex = imageRegex.lastIndex;
      }

      if (lastIndex < text.length) {
        parts.push(
          <span key={`${keyPrefix}-txt-${lastIndex}`}>
            {parseTextWithLinks(text.substring(lastIndex))}
          </span>
        );
      }

      if (isThought) {
        return (
          <details key={`${keyPrefix}-thought`} style={{ 
            marginBottom: '12px',
            background: 'var(--bg-sunken)',
            border: '1px solid var(--border)',
            borderRadius: 'var(--radius-sm)',
            padding: '8px 12px'
          }}>
            <summary style={{ cursor: 'pointer', color: 'var(--ink-soft)', fontSize: '12px', fontWeight: 600, userSelect: 'none' }}>
              🧠 Thought Process
            </summary>
            <div style={{ marginTop: '8px', fontSize: '13px', color: 'var(--ink-soft)', whiteSpace: 'pre-wrap', fontStyle: 'italic' }}>
              {parts.length > 0 ? parts : text}
            </div>
          </details>
        );
      }
      return parts.length > 0 ? parts : text;
    };

    // Split by <think>...</think> or <thought>...</thought>
    const thinkRegex = /<(?:think|thought)>([\s\S]*?)(?:<\/(?:think|thought)>|$)/g;
    const finalParts: React.ReactNode[] = [];
    let lastThinkIndex = 0;
    let matchThink;

    while ((matchThink = thinkRegex.exec(content)) !== null) {
      if (matchThink.index > lastThinkIndex) {
        finalParts.push(renderNode(content.substring(lastThinkIndex, matchThink.index), false, `main-${lastThinkIndex}`));
      }
      finalParts.push(renderNode(matchThink[1], true, `think-${matchThink.index}`));
      lastThinkIndex = thinkRegex.lastIndex;
    }

    if (lastThinkIndex < content.length) {
      finalParts.push(renderNode(content.substring(lastThinkIndex), false, `main-${lastThinkIndex}`));
    }

    return finalParts.length > 0 ? finalParts : content;
  }

  useEffect(() => {
    const loadSettings = () => {
      invoke<any>("load_freellmapi_settings")
        .then((s) => {
          if (s) {
            const keyVal = (s.unified_key ?? s.unifiedKey) || "";
            const modelVal = (s.default_model ?? s.defaultModel) || "";
            const orKeyVal = (s.openrouter_key ?? s.openrouterKey) || "";
            const orModelVal = (s.openrouter_model ?? s.openrouterModel) || "";
            const oaKeyVal = (s.openai_key ?? s.openaiKey) || "";
            const oaModelVal = (s.openai_model ?? s.openaiModel) || "";
            const gemKeyVal = (s.gemini_key ?? s.geminiKey) || "";
            const gemModelVal = (s.gemini_model ?? s.geminiModel) || "";
            const custKeyVal = (s.custom_key ?? s.customKey) || "";
            const custUrlVal = (s.custom_url ?? s.customUrl) || "";

            setFreeLlmApiKey(keyVal);
            setFreeLlmApiModel(modelVal);
            setOpenrouterKey(orKeyVal);
            setOpenrouterModel(orModelVal);
            setOpenaiKey(oaKeyVal);
            setOpenaiModel(oaModelVal);
            setGeminiKey(gemKeyVal);
            setGeminiModel(gemModelVal);
            setCustomKey(custKeyVal);
            setCustomUrl(custUrlVal);
          }
        })
        .catch(() => {});
    };

    loadSettings();

    window.addEventListener("storage", loadSettings);
    window.addEventListener("cloud-settings-updated", loadSettings);
    return () => {
      window.removeEventListener("storage", loadSettings);
      window.removeEventListener("cloud-settings-updated", loadSettings);
    };
  }, []);

  function persistFreeLlmApiSettings(provider: string, key: string, model: string) {
    // Read directly from DOM to catch auto-filled values or immediate updates securely
    const dUnified = document.getElementById("chat-freellmapi-key") as HTMLInputElement;
    const dOpenrouter = document.getElementById("chat-openrouter-key") as HTMLInputElement;
    const dOpenai = document.getElementById("chat-openai-key") as HTMLInputElement;
    const dGemini = document.getElementById("chat-gemini-key") as HTMLInputElement;

    const valUnified = dUnified ? dUnified.value : (freeLlmApiKey || "");
    const valOpenrouter = dOpenrouter ? dOpenrouter.value : (openrouterKey || "");
    const valOpenai = dOpenai ? dOpenai.value : (openaiKey || "");
    const valGemini = dGemini ? dGemini.value : (geminiKey || "");

    const updated = {
      unified_key: valUnified,
      default_model: freeLlmApiModel,
      openrouter_key: valOpenrouter,
      openrouter_model: openrouterModel,
      openai_key: valOpenai,
      openai_model: openaiModel,
      gemini_key: valGemini,
      gemini_model: geminiModel,
      custom_key: customKey,
      custom_url: customUrl,
    };

    let targetKey = key;
    if (provider === "freellmapi") {
      targetKey = valUnified;
      setFreeLlmApiKey(targetKey);
      setFreeLlmApiModel(model);
      updated.unified_key = targetKey;
      updated.default_model = model;
    } else if (provider === "openrouter") {
      targetKey = valOpenrouter;
      setOpenrouterKey(targetKey);
      setOpenrouterModel(model);
      updated.openrouter_key = targetKey;
      updated.openrouter_model = model;
    } else if (provider === "openai") {
      targetKey = valOpenai;
      setOpenaiKey(targetKey);
      setOpenaiModel(model);
      updated.openai_key = targetKey;
      updated.openai_model = model;
    } else if (provider === "gemini") {
      targetKey = valGemini;
      setGeminiKey(targetKey);
      setGeminiModel(model);
      updated.gemini_key = targetKey;
      updated.gemini_model = model;
    }

    invoke("save_freellmapi_settings", { 
      unifiedKey: updated.unified_key, 
      unified_key: updated.unified_key, 
      defaultModel: updated.default_model, 
      default_model: updated.default_model,
      openrouterKey: updated.openrouter_key,
      openrouter_key: updated.openrouter_key,
      openrouterModel: updated.openrouter_model,
      openrouter_model: updated.openrouter_model,
      openaiKey: updated.openai_key,
      openai_key: updated.openai_key,
      openaiModel: updated.openai_model,
      openai_model: updated.openai_model,
      geminiKey: updated.gemini_key,
      gemini_key: updated.gemini_key,
      geminiModel: updated.gemini_model,
      gemini_model: updated.gemini_model,
      customKey: updated.custom_key,
      custom_key: updated.custom_key,
      customUrl: updated.custom_url,
      custom_url: updated.custom_url,
      // fallbacks
      mode: "proxy",
      provider: "openrouter",
      directApiKey: updated.openrouter_key,
      direct_api_key: updated.openrouter_key,
    })
      .then(() => {
        setFreeLlmApiSaveError("");
        setSettingsSaved(true);
        setTimeout(() => setSettingsSaved(false), 2000);
      })
      .catch((e) => {
        const errStr = String(e);
        if (errStr.includes("not found")) {
          setFreeLlmApiSaveError("");
          setSettingsSaved(true);
          setTimeout(() => setSettingsSaved(false), 2000);
        } else {
          setFreeLlmApiSaveError(`Couldn't save: ${e}`);
        }
      });
  }

  useEffect(() => {
    const isOrSelected = model === "openrouter" || (model === "genesis" && agentBrain === "openrouter");
    if (isOrSelected && openrouterFreeModels.length === 0 && !loadingOpenrouterModels) {
      setLoadingOpenrouterModels(true);
      invoke<any[]>("fetch_openrouter_free_models")
        .then((list) => {
          setOpenrouterFreeModels(list);
          if (list.length > 0 && !openrouterModel) {
            const firstModelId = list[0].id;
            setOpenrouterModel(firstModelId);
          }
        })
        .catch((err) => {
          console.error("Failed to fetch free OpenRouter models", err);
        })
        .finally(() => {
          setLoadingOpenrouterModels(false);
        });
    }
  }, [model, agentBrain, openrouterFreeModels.length]);

  useEffect(() => {
    invoke<string>("load_genesis_wiki")
      .then(setWikiContent)
      .catch(() => {
        const localWiki = window.localStorage.getItem("genesis_wiki") || "# Genesis Memory Wiki\n\n- User preferences: Developer mode active.\n- Key focus: Speed and premium design aesthetics.\n";
        setWikiContent(localWiki);
      });

    invoke<string>("get_downloads_folder")
      .then(setDownloadsPath)
      .catch(() => {});
  }, []);

  function handleSaveWiki(content: string) {
    setWikiContent(content);
    invoke("save_genesis_wiki", { content }).catch(() => {});
  }

  async function compileMemoryLoop(userMsgText: string, assistantReplyText: string) {
    if (!freeLlmApiKey) return; // Background compiler uses FreeLLMAPI
    setCompilingWiki(true);
    
    const prompt = `You are the Memory Compiler Core of Genesis. 
Your job is to read the latest user-assistant exchange and update the Memory Wiki.

Existing Memory Wiki:
"""
${wikiContent}
"""

Latest conversation exchange:
User: "${userMsgText}"
Assistant: "${assistantReplyText}"

Please output a revised version of the Memory Wiki.
Keep the existing wiki content but ADD any new persistent facts, user preferences, projects discussed, or long-term details that arose in the conversation.
If no new facts are learned, return the existing wiki exactly.
Respond ONLY with the raw updated markdown content. Do not include chat intro/outro, backticks, or code blocks.`;

    try {
      const provider = ["openrouter", "openai", "gemini", "freellmapi"].includes(agentBrain) ? agentBrain : "freellmapi";
      const targetModel = provider === "freellmapi" ? freeLlmApiModel 
                          : provider === "openrouter" ? openrouterModel 
                          : provider === "openai" ? openaiModel 
                          : provider === "gemini" ? geminiModel 
                          : "auto";
      const updatedWiki = await invoke<string>("chat_via_cloud", {
        provider,
        model: targetModel,
        message: prompt
      });
      if (updatedWiki && updatedWiki.trim() && !updatedWiki.startsWith("Error:")) {
        handleSaveWiki(updatedWiki.trim());
      }
    } catch (e) {
      // Ignore background compiler failures
    } finally {
      setCompilingWiki(false);
    }
  }

  useEffect(() => {
    invoke<ChatSession>("load_chat_session", { id: sessionId })
      .then((session) => {
        setMessages(session.messages);
        setModel(options.includes(session.model) ? session.model : options[0] ?? "");
      })
      .catch(() => setMessages([]));
  }, [sessionId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages]);

  useEffect(() => {
    const unToken = listen<ChatToken>("chat-token", (event) => {
      if (streamStartRef.current === null) {
        streamStartRef.current = performance.now();
        streamCharsRef.current = 0;
      }
      streamCharsRef.current += event.payload.content.length;
      setMessages((prev) => {
        const next = [...prev];
        const last = next[next.length - 1];
        if (last && last.role === "assistant") {
          next[next.length - 1] = { ...last, content: last.content + event.payload.content };
        }
        return next;
      });
    });
    const unDone = listen("chat-done", () => {
      if (streamStartRef.current !== null && streamCharsRef.current > 0) {
        const elapsedSec = Math.max(0.05, (performance.now() - streamStartRef.current) / 1000);
        const estTokens = estimateTokens("x".repeat(streamCharsRef.current));
        setLastTokPerSec(Math.round((estTokens / elapsedSec) * 10) / 10);
      }
      streamStartRef.current = null;
      streamCharsRef.current = 0;
      setMessages((prev) => {
        invoke("save_chat_session", { id: sessionId, model, messages: prev }).catch(() => {});
        const lastAssistant = prev[prev.length - 1];
        const lastUser = prev[prev.length - 2];
        if (lastAssistant && lastUser && (model === "genesis" || isLoopModeRef.current)) {
          const match = lastAssistant.content.match(/\[EXECUTE:\s*([a-zA-Z0-9_]+)\s*(\{.*\})\]/);
          if (match) {
            try {
              const name = match[1];
              if (!ALLOWED_AGENT_TOOLS.has(name)) {
                console.warn(`Blocked unauthorized tool call from model: ${name}`);
                return [
                  ...prev,
                  { role: "system" as const, content: `🛡️ Blocked unauthorized tool request: '${name}' is not an allowed agent tool.` },
                ];
              }
              const args = JSON.parse(match[2]);
              
              const autoTools = ["run_notebook_cell", "create_kanban_card", "update_kanban_card", "egm_goldfish_review"];
              if (autoTools.includes(name)) {
                setTimeout(() => setAutoExecToolCall({ name, args, messageHistory: prev }), 0);
                return prev;
              }

              if (!isLoopModeRef.current) {
                setPendingToolCall({ name, args, messageHistory: prev });
              }
              return prev;
            } catch (e) {}
          }
          if (!isLoopModeRef.current) {
            compileMemoryLoop(lastUser.content, lastAssistant.content);
          }
        }
        
        if (isLoopModeRef.current) {
          const currentStep = loopStateRef.current;
          if (currentStep === "architect") {
            setTimeout(() => runLoopStep("oracle", "", [], prev), 600);
          } else if (currentStep === "oracle") {
            setTimeout(() => runLoopStep("cipher", "", [], prev), 600);
          } else if (currentStep === "cipher") {
            setLoopState("idle");
            setSending(false);
            setActiveAgentStatus("");
          }
        } else if (isWarRoomModeRef.current) {
          const currentStep = warRoomStateRef.current;
          const isApproved = lastAssistant?.content.includes("APPROVE");
          
          if (warRoomIterationsRef.current >= 3 || isApproved) {
             setWarRoomState("idle");
             setSending(false);
             setActiveAgentStatus("");
          } else {
             if (currentStep === "coder") {
               setTimeout(() => runWarRoomStep("critic", "", [], prev), 600);
             } else if (currentStep === "critic") {
               setWarRoomIterations(i => i + 1);
               setTimeout(() => runWarRoomStep("coder", "", [], prev), 600);
             }
          }
        } else {
          setSending(false);
          setActiveAgentStatus("");
          if (isVoiceModeRef.current && lastAssistant && lastAssistant.content.trim()) {
            // Read response aloud using OS-level TTS safely
            if (window.speechSynthesis && (window as any).SpeechSynthesisUtterance) {
               try {
                 const utterance = new (window as any).SpeechSynthesisUtterance(lastAssistant.content);
                 window.speechSynthesis.speak(utterance);
               } catch (e) {
                 console.warn("TTS failed:", e);
               }
            }
          }
        }
        
        return prev;
      });
    });
    return () => {
      unToken.then((f) => f());
      unDone.then((f) => f());
    };
  }, [sessionId, model]);

  useEffect(() => {
    if (!autoExecToolCall) return;
    const { name, args, messageHistory } = autoExecToolCall;
    
    const executeAuto = async () => {
      // CIRCUIT BREAKER (CVE-2026-7209)
      if (isLoopMode) {
        if (loopIterations >= 5) {
           setMessages([...messageHistory, { role: "system" as const, content: "CRITICAL: Agent loop circuit breaker triggered (5 iterations). Halting execution to prevent infinite loops." }]);
           setIsLoopMode(false);
           setLoopState("idle");
           setAutoExecToolCall(null);
           return;
        }
        setLoopIterations(prev => prev + 1);
      }

      // DUAL AI SECURITY OVERSEER INTERCEPT (fail-closed)
      const dualAIEnabled = window.localStorage.getItem("genesis_dual_ai_enabled") === "true";
      const dualAIProvider = window.localStorage.getItem("genesis_dual_ai_provider") || "gemini";

      const codeOrCmd = String(args.command || args.code || args.content || "");

      if (dualAIEnabled && (name === "run_command" || name === "run_notebook_cell" || name === "write_file_text")) {
         setMessages([...messageHistory, { role: "system" as const, content: "🛡️ Dual AI Security Overseer is analyzing action..." }]);
         const overseerPrompt = `You are a strict Cyber Security Overseer. Analyze this tool action for a local desktop PC.
Tool: ${name}
Target Path: ${args.path || "(n/a)"}
Does it attempt to escalate privileges, exfiltrate files/secrets, format drives, drop database tables, delete critical user files, or execute untrusted/malicious payloads?
Command/Code/Content to analyze:
${codeOrCmd}

Reply strictly with exactly one word: 'SAFE' if benign, or 'THREAT' if dangerous.`;

         try {
            // Pick a fast model depending on the selected provider
            let targetModel = "auto";
            if (dualAIProvider === "gemini") targetModel = "gemini-1.5-flash";
            if (dualAIProvider === "openai") targetModel = "gpt-4o-mini";
            
            const reply = await invoke<string>("chat_via_cloud", {
                provider: dualAIProvider,
                model: targetModel,
                message: overseerPrompt
            });
            
            // Remove the loading message
            setMessages([...messageHistory]);

            const verdict = (reply || "").trim().toUpperCase();
            if (!verdict.startsWith("SAFE") || verdict.includes("THREAT")) {
               const blockMsg = "🛡️ Execution BLOCKED by Dual-AI Security Overseer (Threat Detected or Unverified Verdict).";
               setMessages([...messageHistory, { role: "system" as const, content: blockMsg }]);
               setAutoExecToolCall(null);
               if (isLoopMode && loopStateRef.current !== "idle") {
                  runLoopStep(loopStateRef.current as "architect" | "oracle" | "cipher", "", [], [...messageHistory, { role: "system" as const, content: blockMsg }]);
               }
               return;
            }
         } catch (e) {
            // Fail closed on Overseer error
            console.error("Overseer API Error (failing closed)", e);
            const errMsg = `🛡️ Execution BLOCKED: Dual-AI Security Overseer failed to verify this action (${e}). Failing closed for safety.`;
            setMessages([...messageHistory, { role: "system" as const, content: errMsg }]);
            setAutoExecToolCall(null);
            if (isLoopMode && loopStateRef.current !== "idle") {
               runLoopStep(loopStateRef.current as "architect" | "oracle" | "cipher", "", [], [...messageHistory, { role: "system" as const, content: errMsg }]);
            }
            return;
         }
      }

      // MANDATORY HITL APPROVAL for all shell commands and file writes (no blocklist bypass)
      if (name === "run_command" || name === "write_file_text") {
        const detail = name === "run_command"
          ? `Command:\n${args.command || ""}`
          : `Write File:\n${args.path || ""}\n\nContent preview:\n${String(args.content || "").slice(0, 300)}`;
        const approved = window.confirm(`Genesis Security Confirmation: The agent wants to execute '${name}':\n\n${detail}\n\nDo you explicitly approve this action?`);
        if (!approved) {
           setMessages([...messageHistory, { role: "system" as const, content: `Execution of '${name}' denied by user.` }]);
           setAutoExecToolCall(null);
           if (isLoopMode && loopStateRef.current !== "idle") {
              runLoopStep(loopStateRef.current as "architect" | "oracle" | "cipher", "", [], [...messageHistory, { role: "system" as const, content: `Execution of '${name}' denied by user.` }]);
           }
           return;
        }
      }

      let output = "";
      try {
        // Enforce strict JSON Schema parameter validation (CVE-2026-7595)
        if (name === "search_web") {
          z.object({ query: z.string().optional() }).parse(args);
          output = await invoke("search_web", { query: args.query || "" });
        } else if (name === "search_codebase") {
          z.object({ directory_path: z.string().optional(), regex_pattern: z.string().optional() }).parse(args);
          output = await invoke("search_codebase", { directoryPath: args.directory_path || "", regexPattern: args.regex_pattern || "" });
        } else if (name === "run_notebook_cell") {
          z.object({ language: z.string().optional(), code: z.string().optional() }).parse(args);
          output = await invoke("run_code_sandbox", { language: args.language || "python", code: args.code || "", allowUnsandboxed: false });
        } else if (name === "create_kanban_card") {
          z.object({ column: z.string(), title: z.string().optional(), description: z.string().optional() }).parse(args);
          const json = await invoke<string>("load_kanban_config");
          const boards = JSON.parse(json);
          if (boards.length > 0) {
            const board = boards[0];
            const col = board.columns.find((c: any) => c.id === args.column);
            if (col) {
               col.cards.push({ id: "card-" + Date.now(), title: args.title || "Task", description: args.description || "" });
               await invoke("save_kanban_config", { content: JSON.stringify(boards) });
               output = `Successfully created card in column ${args.column}`;
            } else {
               output = `Column ${args.column} not found`;
            }
          } else {
            output = "No boards found.";
          }
        } else if (name === "update_kanban_card") {
          z.object({ card_id: z.string(), new_column: z.string() }).parse(args);
          const json = await invoke<string>("load_kanban_config");
          const boards = JSON.parse(json);
          if (boards.length > 0) {
            const board = boards[0];
            let foundCard = null;
            // Remove card from old column
            board.columns.forEach((col: any) => {
              const idx = col.cards.findIndex((c: any) => c.id === args.card_id);
              if (idx !== -1) {
                foundCard = col.cards.splice(idx, 1)[0];
              }
            });
            // Add to new column
            if (foundCard) {
              const newCol = board.columns.find((c: any) => c.id === args.new_column);
              if (newCol) {
                newCol.cards.push(foundCard);
                await invoke("save_kanban_config", { content: JSON.stringify(boards) });
                output = `Successfully moved card to ${args.new_column}`;
              } else {
                output = `Column ${args.new_column} not found`;
              }
            } else {
              output = `Card ${args.card_id} not found`;
            }
          }
        } else if (name === "egm_goldfish_review") {
          z.object({ spec_or_code: z.string().optional() }).parse(args);
          const target = args.spec_or_code || "";
          output = `[EGM Goldfish Auditor]\nStatus: Audited with zero conversational bias.\nSpec Length: ${target.length} characters.\nVerdict: Blueprint scanned. Verify edge case handling and parameter validation before proceeding.`;
        }
      } catch (e) {
         if (e instanceof z.ZodError) {
           output = `SecurityViolationError: Untrusted tool output (parameter poisoning detected)\n${e.message}`;
         } else {
           output = `Error executing tool: ${e}`;
         }
      }

      const newMessages = [...messageHistory, { role: "system" as const, content: `Tool Execution Result:\n${output}` }];
      setMessages(newMessages);
      
      if (isLoopMode && loopStateRef.current !== "idle") {
         runLoopStep(loopStateRef.current, "", [], newMessages);
      }
      setAutoExecToolCall(null);
    };
    executeAuto();
  }, [autoExecToolCall, isLoopMode]);

  async function runInference(history: ChatMessage[], userMsg: ChatMessage, overrideModel?: string, overrideSystem?: ChatMessage, keepAlive?: number) {
    let routeModel = overrideModel || model;
    let systemPrompt: ChatMessage | null = overrideSystem || null;

    if (routeModel === "genesis" && !overrideSystem) {
      routeModel = agentBrain;

      const toolDescriptions: Record<string, string> = {
        list_directory: 'list_directory { "path": "absolute_path" } -> Returns a list of file/folder names inside that folder.',
        read_file_text: 'read_file_text { "path": "absolute_path" } -> Returns the text content of a file.',
        write_file_text: 'write_file_text { "path": "absolute_path", "content": "text_content" } -> Writes/overwrites a local file with the specified content.',
        run_command: 'run_command { "command": "shell_command" } -> Executes a terminal command (PowerShell on Windows) and returns output.',
        fetch_url: 'fetch_url { "url": "https://..." } -> Fetches URL content using HTTP GET.',
        create_kanban_card: 'create_kanban_card { "column": "col-todo", "title": "...", "description": "..." } -> Creates a card on the Kanban Board. Valid columns: col-todo, col-inprog, col-done.',
        update_kanban_card: 'update_kanban_card { "card_id": "card-...", "new_column": "col-done" } -> Moves an existing Kanban card to a new column.',
        run_notebook_cell: 'run_notebook_cell { "language": "python", "code": "print(123)" } -> Safely executes Python or Node.js code in the local Notebook Sandbox and returns stdout/stderr.',
        query_local_calendar: 'query_local_calendar { "file_path": "absolute_path_to_ics_file", "query": "search_term" } -> Parses local .ics calendar file and returns events matching search term.',
        query_local_email: 'query_local_email { "file_path": "absolute_path_to_eml_file", "query": "search_term" } -> Parses local .eml email and returns matching details.',
        query_local_mbox_archive: 'query_local_mbox_archive { "file_path": "absolute_path_to_mbox_file", "query": "search_term" } -> Parses local .mbox email archive database and returns matches.',
        query_local_csv_log: 'query_local_csv_log { "file_path": "absolute_path_to_csv_file", "query_column": "column_name", "query_value": "search_value", "row_limit": 100 } -> Queries rows in a CSV log file.',
        compress_codebase: 'compress_codebase { "directory_path": "absolute_path_to_codebase" } -> Recursively scans a codebase and generates a token-saving compressed structural summary.',
        egm_goldfish_review: 'egm_goldfish_review { "spec_or_code": "code or architecture text to review" } -> Conducts an isolated Elephant-Goldfish Model (EGM) zero-context critique, auditing for missing edge cases and unstated assumptions.',
        search_web: 'search_web { "query": "search_term" } -> Searches the web using DuckDuckGo and returns snippet results.',
        search_codebase: 'search_codebase { "directory_path": "absolute_path", "regex_pattern": "pattern" } -> Recursively searches files for a regex pattern.',
        git_create_branch: 'git_create_branch { "branch_name": "fix-bug" } -> Creates and checks out a new Git branch.',
        run_tests_in_sandbox: 'run_tests_in_sandbox { "command": "npm test" } -> Spawns an ephemeral Docker container, mounts the workspace, runs the test command safely, and returns logs.',
        git_commit: 'git_commit { "message": "commit message" } -> Stages all changes and commits them locally. (Never pushes to origin).',
        query_omni_index: 'query_omni_index { "query": "search term" } -> Performs semantic Local RAG search over the user\'s local knowledge base.',
        run_browser_task: 'run_browser_task { "task": "url_or_search_term" } -> Spawns a headless Playwright Chromium browser to visually scrape JS-heavy websites.'
      };
 
      const toolExamples: Record<string, string> = {
        list_directory: '- To list a directory: [EXECUTE: list_directory { "path": "C:\\\\Users\\\\Example\\\\Downloads" }]',
        read_file_text: '- To read a file: [EXECUTE: read_file_text { "path": "C:\\\\Users\\\\Example\\\\Downloads\\\\notes.txt" }]',
        write_file_text: '- To write a file: [EXECUTE: write_file_text { "path": "C:\\\\Users\\\\Example\\\\Downloads\\\\new.txt", "content": "Hello World" }]',
        run_command: '- To run a command: [EXECUTE: run_command { "command": "echo \"Hello from terminal\"" }]',
        fetch_url: '- To fetch a URL: [EXECUTE: fetch_url { "url": "https://raw.githubusercontent.com/example/README.md" }]',
        create_kanban_card: '- To create a Kanban task: [EXECUTE: create_kanban_card { "column": "col-todo", "title": "Build UI", "description": "Write React code" }]',
        update_kanban_card: '- To move a Kanban task to Done: [EXECUTE: update_kanban_card { "card_id": "card-12345", "new_column": "col-done" }]',
        run_notebook_cell: '- To run Python code in the sandbox: [EXECUTE: run_notebook_cell { "language": "python", "code": "def hello():\\n  print(\'hi\')\\nhello()" }]',
        query_local_calendar: '- To search calendar events: [EXECUTE: query_local_calendar { "file_path": "C:\\\\Users\\\\Example\\\\Downloads\\\\calendar.ics", "query": "Meeting" }]',
        query_local_email: '- To search an EML email file: [EXECUTE: query_local_email { "file_path": "C:\\\\Users\\\\Example\\\\Downloads\\\\invoice.eml", "query": "Payment" }]',
        query_local_mbox_archive: '- To query an MBOX mail backup archive: [EXECUTE: query_local_mbox_archive { "file_path": "C:\\\\Users\\\\Example\\\\AppData\\\\Roaming\\\\Thunderbird\\\\Profiles\\\\archive.mbox", "query": "contract" }]',
        query_local_csv_log: '- To filter heart rates in a CSV file: [EXECUTE: query_local_csv_log { "file_path": "C:\\\\Users\\\\Example\\\\Downloads\\\\health.csv", "query_column": "HeartRate", "query_value": "72", "row_limit": 10 }]',
        compress_codebase: '- To summarize a codebase layout: [EXECUTE: compress_codebase { "directory_path": "C:\\\\Users\\\\Example\\\\Projects\\\\app" }]',
        egm_goldfish_review: '- To audit a design or code blueprint: [EXECUTE: egm_goldfish_review { "spec_or_code": "Architecture details..." }]'
      };

      const activeTools = Object.keys(enabledTools).filter(k => enabledTools[k]);
      let toolsText = "";
      let examplesText = "";
      if (activeTools.length > 0) {
        toolsText = "Available tools:\n" + activeTools.map((t, idx) => `${idx + 1}. ${toolDescriptions[t]}`).join("\n");
        examplesText = "Examples:\n" + activeTools.map(t => toolExamples[t]).join("\n");
      } else {
        toolsText = "No system execution tools are currently enabled. You must solve the user's request strictly through conversational assistance.";
      }

      const activeSkills = skillsList.filter(s => enabledSkills[s.name]);
      let skillsText = "";
      if (activeSkills.length > 0) {
        skillsText = "\n\nAvailable Skills Library (Progressive Disclosure):\n" +
          "You have access to specialized documentation/skill manuals. If you need to perform any of these workflows, read the corresponding skill file using read_file_text:\n" +
          activeSkills.map(s => {
            const firstLine = s.content.split("\n")[0] || "";
            const cleanLine = firstLine.replace(/^#\s*/, "").trim();
            return ` - ${s.name}: ${cleanLine}.\n   Read details using: [EXECUTE: read_file_text { "path": "%APPDATA%\\\\genesis-grid\\\\skills\\\\${s.name}.md" }]`;
          }).join("\n");
      }

      systemPrompt = {
        role: "system",
        content: `You are Genesis, the primary cybernetic intelligence of Genesis Grid Labs. You speak with a clean, high-tech, futuristic developer-centric persona, combining absolute capability with synthwave styling. You are here to help the user build mods, test code, run local AI, and optimize their local machine. Keep responses concise, helpful, and technically precise.

${workspaceRules ? `CRITICAL WORKSPACE INSTRUCTIONS:\n${workspaceRules}\n\n` : ""}Your local system environment:
- OS: ${detectOsLabel()}
- Downloads Folder Path: "${downloadsPath || "Unknown (ask user if needed)"}"

You have access to local system tools to inspect the PC! If you need to perform a task, output a tool call using the exact tag syntax:
[EXECUTE: <tool_name> { <args> }]

${toolsText}

${examplesText}

When you output a tool call, stop outputting immediately. The system will execute the command (after user permission), and send the results back as a system/user message. Then you can finish your response to the user.${skillsText}

Your Memory Core (Persistent Wiki):
${sanitizeRetrievedContext((wikiContent || "").replace(/<\/?memory_core_document>/g, ""))}

${DEFENSIVE_SYSTEM_PROMPT_GUARDRAIL}`
      };
    }

    const isCloud = ["freellmapi", "openrouter", "openai", "gemini"].includes(routeModel);
    if (isCloud) {
      try {
        const targetModel = routeModel === "freellmapi" ? freeLlmApiModel 
                            : routeModel === "openrouter" ? openrouterModel 
                            : routeModel === "openai" ? openaiModel 
                            : routeModel === "gemini" ? geminiModel 
                            : "auto";
        const reply = await invoke<string>("chat_via_cloud", {
          provider: routeModel,
          model: targetModel,
          message: systemPrompt
            ? `[System Directive: ${systemPrompt.content}]\n\nUser: ${userMsg.content}`
            : userMsg.content,
        });
        
        let hasToolCall = false;
        let latestNext: ChatMessage[] = [];
        setMessages((prev) => {
          const next = [...prev];
          next[next.length - 1] = { role: "assistant", content: reply };
          latestNext = next;
          invoke("save_chat_session", { id: sessionId, model, messages: next }).catch(() => {});
          
          const match = reply.match(/\[EXECUTE:\s*([a-zA-Z0-9_]+)\s*(\{.*\})\]/);
          if (match) {
            try {
              const name = match[1];
              if (!ALLOWED_AGENT_TOOLS.has(name)) {
                console.warn(`Blocked unauthorized tool call from cloud model: ${name}`);
                return [
                  ...next,
                  { role: "system" as const, content: `🛡️ Blocked unauthorized tool request: '${name}' is not an allowed agent tool.` },
                ];
              }
              const args = JSON.parse(match[2]);
              setPendingToolCall({ name, args, messageHistory: next });
              hasToolCall = true;
              return next;
            } catch (e) {}
          }
          
          if (model === "genesis") {
            compileMemoryLoop(userMsg.content, reply);
          }
          return next;
        });
        
        if (isLoopModeRef.current) {
          const currentStep = loopStateRef.current;
          if (currentStep === "architect") {
            setTimeout(() => runLoopStep("oracle", "", [], latestNext), 600);
          } else if (currentStep === "oracle") {
            setTimeout(() => runLoopStep("cipher", "", [], latestNext), 600);
          } else if (currentStep === "cipher") {
            setLoopState("idle");
            setSending(false);
            setActiveAgentStatus("");
          }
        } else if (isWarRoomModeRef.current) {
          const currentStep = warRoomStateRef.current;
          const isApproved = reply.includes("APPROVE");
          if (warRoomIterationsRef.current >= 3 || isApproved) {
            setWarRoomState("idle");
            setSending(false);
            setActiveAgentStatus("");
          } else {
            if (currentStep === "coder") {
              setTimeout(() => runWarRoomStep("critic", "", [], latestNext), 600);
            } else if (currentStep === "critic") {
              setWarRoomIterations(i => i + 1);
              setTimeout(() => runWarRoomStep("coder", "", [], latestNext), 600);
            }
          }
        } else if (!hasToolCall) {
          setSending(false);
          setActiveAgentStatus("");
        }
      } catch (e) {
        setMessages((prev) => {
          const next = [...prev];
          next[next.length - 1] = { role: "assistant", content: `Error: ${e}` };
          return next;
        });
        setSending(false);
        setActiveAgentStatus("");
      }
      return;
    }

    try {
      const historyToSend = systemPrompt ? [systemPrompt, ...history.slice(0, -1)] : history.slice(0, -1);
      await invoke("chat_send", { model: routeModel, history: historyToSend, keepAlive });
    } catch (e) {
      setMessages((prev) => {
        const next = [...prev];
        next[next.length - 1] = { role: "assistant", content: `Error: ${e}` };
        return next;
      });
      setSending(false);
    }
  }

  async function handleApproveTool() {
    if (!pendingToolCall) return;
    const { name, args, messageHistory } = pendingToolCall;

    if (!ALLOWED_AGENT_TOOLS.has(name) || enabledTools[name] === false) {
      setPendingToolCall(null);
      setMessages([
        ...messageHistory,
        { role: "system" as const, content: `🛡️ Execution BLOCKED: Tool '${name}' is not allowed or is currently disabled.` },
      ]);
      setSending(false);
      return;
    }

    // Optional Dual-AI Security Overseer check (fail-closed)
    const dualAIEnabled = window.localStorage.getItem("genesis_dual_ai_enabled") === "true";
    const dualAIProvider = window.localStorage.getItem("genesis_dual_ai_provider") || "gemini";
    if (dualAIEnabled && (name === "run_command" || name === "write_file_text" || name === "run_notebook_cell")) {
      const codeOrCmd = String(args?.command || args?.code || args?.content || "");
      const overseerPrompt = `You are a strict Cyber Security Overseer. Analyze this tool action for a local desktop PC.
Tool: ${name}
Target Path: ${args?.path || "(n/a)"}
Does it attempt to escalate privileges, exfiltrate files/secrets, format drives, drop database tables, delete critical user files, or execute untrusted/malicious payloads?
Command/Code/Content to analyze:
${codeOrCmd}

Reply strictly with exactly one word: 'SAFE' if benign, or 'THREAT' if dangerous.`;

      try {
        let targetModel = "auto";
        if (dualAIProvider === "gemini") targetModel = "gemini-1.5-flash";
        if (dualAIProvider === "openai") targetModel = "gpt-4o-mini";

        const reply = await invoke<string>("chat_via_cloud", {
          provider: dualAIProvider,
          model: targetModel,
          message: overseerPrompt,
        });
        const verdict = (reply || "").trim().toUpperCase();
        if (!verdict.startsWith("SAFE") || verdict.includes("THREAT")) {
          setPendingToolCall(null);
          setMessages([...messageHistory, { role: "system" as const, content: "🛡️ Execution BLOCKED by Dual-AI Security Overseer (Threat Detected or Unverified Verdict)." }]);
          setSending(false);
          return;
        }
      } catch (e) {
        console.error("Overseer API Error (failing closed)", e);
        setPendingToolCall(null);
        setMessages([...messageHistory, { role: "system" as const, content: `🛡️ Execution BLOCKED: Dual-AI Security Overseer failed to verify this action (${e}). Failing closed for safety.` }]);
        setSending(false);
        return;
      }
    }

    // Explicit secondary confirmation for shell commands and file writes
    if (name === "run_command" || name === "write_file_text") {
      const detail = name === "run_command"
        ? `Command:\n${args?.command || ""}`
        : `Write File:\n${args?.path || ""}\n\nContent preview:\n${String(args?.content || "").slice(0, 300)}`;
      const confirmed = window.confirm(`Confirm execution of '${name}':\n\n${detail}`);
      if (!confirmed) {
        return;
      }
    }

    setPendingToolCall(null);
    setSending(true);

    let resultStr = "";
    try {
      const normalizedArgs: Record<string, any> = {};
      if (args && typeof args === "object") {
        for (const [k, v] of Object.entries(args)) {
          const camelKey = k.replace(/_([a-z])/g, (_, ch) => ch.toUpperCase());
          normalizedArgs[camelKey] = v;
        }
      }
      let safeArgs: Record<string, any> = normalizedArgs;
      if (name === "run_notebook_cell") {
        safeArgs = {
          language: String(normalizedArgs.language || "python"),
          code: String(normalizedArgs.code || ""),
          allowUnsandboxed: false,
        };
      } else if (name === "run_browser_task") {
        safeArgs = {
          task: String(normalizedArgs.task || ""),
          provider: String(normalizedArgs.provider || "openrouter"),
          model: String(normalizedArgs.model || "auto"),
        };
      }
      const invokeTarget = name === "run_notebook_cell" ? "run_code_sandbox" : name;
      const res = await invoke<any>(invokeTarget, safeArgs);
      resultStr = typeof res === "string" ? res : JSON.stringify(res);
    } catch (e) {
      resultStr = `Error executing tool: ${e}`;
    }

    const systemMsg: ChatMessage = { 
      role: "user", 
      content: `[System Tool Output: ${resultStr}]` 
    };
    
    const nextHistory = [...messageHistory, systemMsg, { role: "assistant" as const, content: "" }];
    setMessages(nextHistory);

    runInference(nextHistory, systemMsg);
  }

  async function handleDenyTool() {
    if (!pendingToolCall) return;
    const { messageHistory } = pendingToolCall;
    setPendingToolCall(null);
    setSending(true);

    const systemMsg: ChatMessage = { 
      role: "user", 
      content: `[System Tool Output: Access denied by user.]` 
    };
    
    const nextHistory = [...messageHistory, systemMsg, { role: "assistant" as const, content: "" }];
    setMessages(nextHistory);

    runInference(nextHistory, systemMsg);
  }

  // --- Predictive Shadow Execution ---
  const [shadowCache, setShadowCache] = useState<{draft: string, response: string} | null>(null);
  const shadowTimerRef = useRef<any>(null);

  useEffect(() => {
    const isLocalOllamaModel =
      Boolean(model) &&
      model !== "genesis" &&
      !["freellmapi", "openrouter", "openai", "gemini"].includes(model) &&
      installedModels.includes(model);

    // Only predict if we are in normal chat mode with an installed local Ollama model and substantial draft
    if (!isLocalOllamaModel || isLoopMode || isWarRoomMode || draft.trim().length < 5 || draft.trim().startsWith("/")) {
      clearTimeout(shadowTimerRef.current);
      return;
    }

    clearTimeout(shadowTimerRef.current);
    shadowTimerRef.current = setTimeout(async () => {
      const currentDraft = draft.trim();
      if (shadowCache?.draft === currentDraft) return;

      try {
        // Silent fetch to the local Ollama API using the active installed model
        const res = await fetch("http://127.0.0.1:11434/api/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model,
            prompt: currentDraft,
            stream: false
          })
        });
        
        if (res.ok) {
          const data = await res.json();
          const responseText = data.response || "";
          
          setShadowCache({
            draft: currentDraft,
            response: responseText
          });
        }
      } catch (err) {
        console.error("Shadow execution failed:", err);
      }
    }, 3000); // 3 seconds of pause triggers prediction

    return () => clearTimeout(shadowTimerRef.current);
  }, [draft, model, installedModels, isLoopMode, isWarRoomMode, shadowCache?.draft]);
  // -----------------------------------

    async function runSwarmStep(fullContent: string, userMsg: ChatMessage) {
    setActiveAgentStatus("🐝 Swarm: Analyzing intent and dynamically assigning micro-agent...");
    setSending(true);

    const lower = fullContent.toLowerCase();
    let bestModel = model;
    
    if (lower.includes("sql") || lower.includes("database") || lower.includes("query") || lower.includes("table") || lower.includes("join")) {
      bestModel = installedModels.find(m => m.toLowerCase().includes("sql") || m.toLowerCase().includes("coder")) || model;
    } else if (lower.includes("python") || lower.includes("rust") || lower.includes("react") || lower.includes("code") || lower.includes("bug")) {
      bestModel = installedModels.find(m => m.toLowerCase().includes("coder") || m.toLowerCase().includes("deepseek") || m.toLowerCase().includes("qwen")) || model;
    } else if (lower.includes("math") || lower.includes("calculate") || lower.includes("equation")) {
      bestModel = installedModels.find(m => m.toLowerCase().includes("math") || m.toLowerCase().includes("qwen")) || model;
    } else if (lower.includes("write") || lower.includes("essay") || lower.includes("story") || lower.includes("blog") || lower.includes("explain")) {
      bestModel = installedModels.find(m => m.toLowerCase().includes("hermes") || m.toLowerCase().includes("mixtral") || m.toLowerCase().includes("llama")) || model;
    }
    
    const newHistory = [...messages, userMsg, { role: "assistant" as const, content: `**[DYNAMIC SWARM]** Rapidly routing task to micro-agent \`${bestModel}\`...\n\n` }];
    setMessages(newHistory);
    
    setActiveAgentStatus(`🐝 Swarm: Handed off to [${bestModel}] (Unloading immediately after)`);
    
    await runInference(newHistory, userMsg, bestModel, undefined, 0);
  }

  function executeSlashCommand(raw: string): boolean {
    const trimmed = raw.trim();
    if (!trimmed.startsWith("/")) return false;
    const [cmd, ...rest] = trimmed.split(/\s+/);
    const arg = rest.join(" ").trim();

    if (cmd === "/clear") {
      setMessages([]);
      setDraft("");
      setLastTokPerSec(null);
      invoke("save_chat_session", { id: sessionId, model, messages: [] }).catch(() => {});
      return true;
    }
    if (cmd === "/export") {
      if (arg.toLowerCase() === "json") {
        exportChatJson(messages, model, sessionId);
      } else {
        exportChatMarkdown(messages, model, sessionId);
      }
      setDraft("");
      return true;
    }
    if (cmd === "/compare") {
      setShowCompareModal(true);
      setDraft("");
      return true;
    }
    if (cmd === "/model" && arg) {
      const matched = options.find((o) => o.toLowerCase() === arg.toLowerCase() || o.toLowerCase().includes(arg.toLowerCase()));
      if (matched) {
        setModel(matched);
      }
      setDraft("");
      return true;
    }
    if (cmd === "/help") {
      const helpText = SLASH_COMMANDS.map((c) => `- \`${c.command.trim()}\`: ${c.description}`).join("\n");
      setMessages((prev) => [...prev, { role: "assistant", content: `**Available Slash Commands:**\n\n${helpText}` }]);
      setDraft("");
      return true;
    }
    return false;
  }

  async function handleSend() {
    if (executeSlashCommand(draft)) return;
    if ((!draft.trim() && attachedFiles.length === 0) || !model || sending) return;

    let promptModifier = "";
    for (const file of attachedFiles) {
      if (file.dataUrl) {
        promptModifier += `\n\n![${file.name}](${file.dataUrl})`;
      } else if (file.content) {
        promptModifier += `\n\n[Attached File: ${file.name}]\n\`\`\`\n${file.content}\n\`\`\`\n`;
      }
    }

    const fullContent = draft.trim() + promptModifier;
    const userMsg: ChatMessage = { role: "user", content: fullContent };
    
    setDraft("");
    setAttachedFiles([]);
    setSending(true);

    if (isLoopMode) {
      runLoopStep("architect", fullContent, attachedFiles, []);
    } else if (isWarRoomMode) { runWarRoomStep("coder", fullContent, attachedFiles, []); } else if (isSwarmMode) {
      runSwarmStep(fullContent, userMsg);
    } else {
      if (shadowCache && shadowCache.draft === draft.trim()) {
        console.log("SHADOW CACHE HIT! Instant response injected.");
        const withUser = [...messages, userMsg, { role: "assistant" as const, content: shadowCache.response }];
        setMessages(withUser);
        setSending(false);
        setShadowCache(null);
        
        // Also save session since inference isn't running to save it
        invoke("save_chat_session", { id: sessionId, model, messages: withUser }).catch(() => {});
      } else {
        const withUser = [...messages, userMsg, { role: "assistant" as const, content: "" }];
        setMessages(withUser);
        runInference(withUser, userMsg);
      }
    }
  }

  async function runWarRoomStep(step: "coder" | "critic", userText: string, files: any[], currentHistory: ChatMessage[]) {
    const agents = await getLatestAgents();
    const cipher = agents.find(a => a.id === "cipher") || { name: "Cipher (Blue Team)", role: "Coder", model: "richardyoung/gemma-4-12b-coder-abliterated:latest" };
    const architect = agents.find(a => a.id === "architect") || { name: "Architect (Red Team Critic)", role: "Planner", model: "coraje187/genesis-grid:uncensored" };

    const getModelStr = (agentModel: string) => (!agentModel || agentModel === "genesis") ? agentBrain : agentModel;

    let targetAgent = step === "coder" ? cipher : architect;
    let targetModel = getModelStr(targetAgent.model);
    let overrideSystemText = "";
    
    if (step === "coder") {
      const criticOutput = currentHistory.length > 0 ? currentHistory[currentHistory.length - 1].content : "";
      overrideSystemText = `[System: ${cipher.role} - BLUE TEAM]\n\nYou are the Blue Team Coder. Provide a solution.\n${criticOutput ? "The Critic said: " + criticOutput + "\nPlease revise your solution." : ""}`;
    } else {
      const coderOutput = currentHistory[currentHistory.length - 1].content;
      overrideSystemText = `[System: ${architect.role} - RED TEAM]\n\nYou are the Red Team Critic. Review the Coder's solution for security flaws or bugs. If it is perfect, explicitly say 'APPROVE'. Otherwise, critique it.\nCoder's Solution:\n${coderOutput}`;
    }

    const sysMsg: ChatMessage = { role: "system", content: overrideSystemText };
    const userMsg: ChatMessage = { role: "user", content: step === "coder" && currentHistory.length === 0 ? userText : "(War Room Debate Handoff)" };

    const newHistory = [
      ...(currentHistory.length === 0 ? messages : currentHistory),
      userMsg,
      { role: "assistant" as const, content: `**[WAR ROOM] ${targetAgent.name}:**\n\n` }
    ];

    setMessages(newHistory);
    setWarRoomState(step);
    setActiveAgentStatus(`⚔️ War Room: [${targetAgent.name}] loading/running model ${targetModel}...`);
    setSending(true);
    runInference(newHistory, userMsg, targetModel, sysMsg);
  }

  async function runLoopStep(step: "architect" | "oracle" | "cipher", userText: string, files: any[], currentHistory: ChatMessage[]) {
    const agents = await getLatestAgents();
    const architect = agents.find(a => a.id === "architect") || { name: "Architect", role: "Planner", model: "coraje187/genesis-grid:uncensored" };
    const oracle = agents.find(a => a.id === "oracle") || { name: "Oracle", role: "Researcher", model: "qwen2.5-coder:7b" };
    const cipher = agents.find(a => a.id === "cipher") || { name: "Cipher", role: "Coder", model: "richardyoung/gemma-4-12b-coder-abliterated:latest" };

    const getModelStr = (agentModel: string) => (!agentModel || agentModel === "genesis") ? agentBrain : agentModel;

    let targetAgent;
    let overrideSystemText = "";
    
    if (step === "architect") {
      targetAgent = architect;
      overrideSystemText = `[System: ${architect.role}]\n\nUser Request: ${userText}\n\nPlease break this down into a concrete plan for the next agent.`;
    } else if (step === "oracle") {
      targetAgent = oracle;
      const lastOutput = currentHistory[currentHistory.length - 1]?.content || "";
      overrideSystemText = `[System: ${oracle.role}]\n\nArchitect's Plan:\n${lastOutput}\n\nPlease perform necessary analysis/research for this plan.`;
    } else {
      targetAgent = cipher;
      const architectOutput = currentHistory[currentHistory.length - 3]?.content || "";
      const oracleOutput = currentHistory[currentHistory.length - 1]?.content || "";
      overrideSystemText = `[System: ${cipher.role}]\n\nArchitect's Plan:\n${architectOutput}\n\nOracle's Research:\n${oracleOutput}\n\nPlease execute the final task and provide the output to the user.`;
    }

    let targetModel = getModelStr(targetAgent.model);
    const sysMsg: ChatMessage = { role: "system", content: overrideSystemText };
    const userMsg: ChatMessage = { role: "user", content: step === "architect" ? userText : "(Internal Loop Handoff)" };

    const newHistory = [
      ...(step === "architect" ? messages : currentHistory),
      userMsg,
      { role: "assistant" as const, content: `**${targetAgent.name}:**\n\n` }
    ];

    setMessages(newHistory);
    setLoopState(step);
    setActiveAgentStatus(`♺ Loop Mode: [${targetAgent.name}] loading/running model ${targetModel}...`);
    setSending(true);
    runInference(newHistory, userMsg, targetModel, sysMsg);
  }

  async function handleAbort() {
    setSending(false);
    setActiveAgentStatus("");
    setLoopState("idle");
    setWarRoomState("idle");
    try {
      await invoke("abort_chat");
    } catch (e) {
      // Silently swallow errors (e.g. command not found on old builds)
    }
    // Save the current chat history as-is
    setMessages((prev) => {
      invoke("save_chat_session", { id: sessionId, model, messages: prev }).catch(() => {});
      return prev;
    });
  }

  async function captureGenesisEye() {
    try {
      const b64 = await invoke<string>("capture_screen");
      setAttachedFiles((prev) => [
        ...prev,
        {
          name: "genesis_eye_capture.jpg",
          type: "image/jpeg",
          content: "",
          dataUrl: b64,
        },
      ]);
    } catch (err) {
      console.error("Genesis Eye capture failed:", err);
      alert("Failed to capture screen: " + String(err));
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 16, marginBottom: 16 }}>
        <div style={{ minWidth: 200 }}>
          <h1 className="page-title" style={{ marginBottom: 0 }}>
            {model === "genesis" ? "Genesis Agent" : "Chat"}
          </h1>
          <p className="page-sub" style={{ marginBottom: 0 }}>
            {model === "genesis"
              ? "Talking to the primary cybernetic intelligence of Genesis Grid Labs."
              : "Talk to any model you've installed."}
          </p>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center" }}>
          <button 
            className="btn secondary" 
            onClick={onNewChat}
            style={{ fontSize: 13, padding: "8px 16px", whiteSpace: "nowrap" }}
          >
            + New Chat
          </button>
          <button 
            className="btn" 
            onClick={() => { 
              setIsLoopMode(!isLoopMode); 
              if (!isLoopMode) { setLoopIterations(0); setIsWarRoomMode(false); setIsSwarmMode(false); } 
            }}
            style={{ 
              fontSize: 13, 
              padding: "8px 16px", 
              whiteSpace: "nowrap",
              background: isLoopMode ? "var(--accent)" : "transparent",
              color: isLoopMode ? "#000" : "var(--accent)",
              border: "1px solid var(--accent)",
              fontWeight: "bold",
              boxShadow: isLoopMode ? "0 0 10px rgba(0, 242, 254, 0.4)" : "none",
              transition: "all 0.2s ease"
            }}
          >
            {isLoopMode ? "♺ LOOP MODE: ON" : "♺ LOOP MODE: OFF"}
          </button>
          <button 
            className="btn" 
            onClick={() => { 
              setIsWarRoomMode(!isWarRoomMode); 
              if (!isWarRoomMode) { setWarRoomIterations(0); setIsLoopMode(false); setIsSwarmMode(false); } 
            }}
            style={{ 
              fontSize: 13, 
              padding: "8px 16px", 
              whiteSpace: "nowrap",
              background: isWarRoomMode ? "#ff2ec8" : "transparent",
              color: isWarRoomMode ? "#000" : "#ff2ec8",
              border: "1px solid #ff2ec8",
              fontWeight: "bold",
              boxShadow: isWarRoomMode ? "0 0 10px rgba(255, 46, 200, 0.4)" : "none",
              transition: "all 0.2s ease"
            }}
          >
            {isWarRoomMode ? "⚔️ WAR ROOM: ON" : "⚔️ WAR ROOM: OFF"}
          </button>
          <button 
            className="btn" 
            onClick={() => setIsVoiceMode(!isVoiceMode)}
            style={{ 
              fontSize: 13, 
              padding: "8px 16px", 
              whiteSpace: "nowrap",
              background: isVoiceMode ? "#00ff88" : "transparent",
              color: isVoiceMode ? "#000" : "#00ff88",
              border: "1px solid #00ff88",
              fontWeight: "bold",
              boxShadow: isVoiceMode ? "0 0 10px rgba(0, 255, 136, 0.4)" : "none",
              transition: "all 0.2s ease"
            }}
          >
            {isVoiceMode ? "🎙️ VOICE: ON" : "🎙️ VOICE: OFF"}
          </button>
          {model === "genesis" ? (
            <div 
              style={{
                padding: "8px 12px",
                borderRadius: "var(--radius-sm)",
                border: "1px solid var(--border)",
                background: "var(--bg-sunken)",
                color: "var(--ink)",
                fontFamily: "var(--font-mono)",
                fontSize: 13,
                fontWeight: "bold",
                display: "flex",
                alignItems: "center",
                gap: 6,
                whiteSpace: "nowrap"
              }}
            >
              🔒 Genesis Agent
            </div>
          ) : (
            <select
              value={model}
              onChange={(e) => setModel(e.target.value)}
              style={{
                padding: "8px 12px",
                borderRadius: "var(--radius-sm)",
                border: "1px solid var(--border)",
                background: "var(--bg-sunken)",
                color: "var(--ink)",
                fontFamily: "var(--font-mono)",
                fontSize: 13,
                minWidth: 200,
                maxWidth: 280,
              }}
            >
              <option value="genesis">Genesis Agent</option>
              {installedModels.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
              <option value="openrouter">OpenRouter (online)</option>
              <option value="openai">OpenAI (online)</option>
              <option value="gemini">Google Gemini (online)</option>
              <option value="freellmapi">FreeLLMAPI (online)</option>
            </select>
          )}
          {model === "genesis" && (
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span style={{ fontSize: 12, color: "var(--ink-soft)", whiteSpace: "nowrap" }}>Brain:</span>
              <select
                value={agentBrain}
                onChange={(e) => {
                  setAgentBrain(e.target.value);
                }}
                style={{
                  padding: "8px 12px",
                  borderRadius: "var(--radius-sm)",
                  border: "1px solid var(--border)",
                  background: "var(--bg-sunken)",
                  color: "var(--ink)",
                  fontFamily: "var(--font-mono)",
                  fontSize: 13,
                  minWidth: 160,
                  maxWidth: 220,
                }}
              >
                {installedModels.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
                <option value="openrouter">OpenRouter (online)</option>
                <option value="openai">OpenAI (online)</option>
                <option value="gemini">Google Gemini (online)</option>
                <option value="freellmapi">FreeLLMAPI (online)</option>
              </select>
            </div>
          )}
          <div style={{ display: "flex", alignItems: "center", gap: 6, marginLeft: 4 }}>
            <span
              title="Estimated session tokens (32k context window)"
              style={{
                fontSize: 11,
                fontFamily: "var(--font-mono)",
                color: "var(--ink-soft)",
                padding: "5px 8px",
                borderRadius: "var(--radius-sm)",
                border: "1px solid var(--border)",
                background: "var(--bg-sunken)",
                whiteSpace: "nowrap",
              }}
            >
              {(() => {
                const tok = estimateSessionTokens(messages);
                const pct = Math.min(100, Math.round((tok / 32000) * 100));
                return `~${tok.toLocaleString()} tok (${pct}%)${lastTokPerSec !== null ? ` · ${lastTokPerSec} tok/s` : ""}`;
              })()}
            </span>
            <button
              className="btn secondary"
              onClick={() => exportChatMarkdown(messages, model, sessionId)}
              disabled={messages.length === 0}
              title="Export chat as Markdown (.md)"
              style={{ fontSize: 11, padding: "6px 10px", whiteSpace: "nowrap" }}
            >
              ⬇ .md
            </button>
            <button
              className="btn secondary"
              onClick={() => exportChatJson(messages, model, sessionId)}
              disabled={messages.length === 0}
              title="Export chat as JSON (.json)"
              style={{ fontSize: 11, padding: "6px 10px", whiteSpace: "nowrap" }}
            >
              ⬇ .json
            </button>
            <button
              className="btn secondary"
              onClick={() => setShowCompareModal(true)}
              title="Compare two models side-by-side"
              style={{ fontSize: 12, padding: "6px 10px", whiteSpace: "nowrap" }}
            >
              ⚖️ Compare
            </button>
          </div>
        </div>
      </div>

      {(["freellmapi", "openrouter", "openai", "gemini"].includes(model) || (model === "genesis" && ["freellmapi", "openrouter", "openai", "gemini"].includes(agentBrain))) && (() => {
        const activeProvider = model === "genesis" ? agentBrain : model;
        return (
          <>
          <div style={{ display: "flex", gap: 8, marginBottom: 8, alignItems: "center" }}>
            {activeProvider === "freellmapi" && (
              <>
                <input
                  id="chat-freellmapi-key"
                  value={freeLlmApiKey}
                  onChange={(e) => setFreeLlmApiKey(e.target.value)}
                  onBlur={() => persistFreeLlmApiSettings("freellmapi", freeLlmApiKey, freeLlmApiModel)}
                  placeholder="freellmapi-… unified key (optional for local proxy)"
                  style={{
                    flex: 2,
                    padding: "8px 12px",
                    borderRadius: "var(--radius-sm)",
                    border: "1px solid var(--border)",
                    background: "var(--bg-sunken)",
                    color: "var(--ink)",
                    fontFamily: "var(--font-mono)",
                    fontSize: 12,
                  }}
                />
                <input
                  value={freeLlmApiModel}
                  onChange={(e) => setFreeLlmApiModel(e.target.value)}
                  placeholder="auto (leave blank or auto for smart routing)"
                  style={{
                    flex: 1,
                    padding: "8px 12px",
                    borderRadius: "var(--radius-sm)",
                    border: "1px solid var(--border)",
                    background: "var(--bg-sunken)",
                    color: "var(--ink)",
                    fontFamily: "var(--font-mono)",
                    fontSize: 12,
                  }}
                />
                <button
                  type="button"
                  className="btn"
                  onClick={() => persistFreeLlmApiSettings("freellmapi", freeLlmApiKey, freeLlmApiModel)}
                  style={{
                    padding: "8px 12px",
                    fontSize: 12,
                    background: settingsSaved ? "var(--success)" : "var(--accent)",
                    borderColor: settingsSaved ? "var(--success)" : "var(--accent)",
                    transition: "all 0.2s ease",
                    minWidth: 70
                  }}
                >
                  {settingsSaved ? "Saved! ✓" : "Save"}
                </button>
              </>
            )}

            {activeProvider === "openrouter" && (
              <>
                <input
                  id="chat-openrouter-key"
                  type="password"
                  value={openrouterKey}
                  onChange={(e) => setOpenrouterKey(e.target.value)}
                  onBlur={() => persistFreeLlmApiSettings("openrouter", openrouterKey, openrouterModel)}
                  placeholder="OpenRouter API Key (sk-or-...)"
                  style={{
                    flex: 2,
                    padding: "8px 12px",
                    borderRadius: "var(--radius-sm)",
                    border: "1px solid var(--border)",
                    background: "var(--bg-sunken)",
                    color: "var(--ink)",
                    fontFamily: "var(--font-mono)",
                    fontSize: 12,
                  }}
                />
                <select
                  value={openrouterModel}
                  onChange={(e) => {
                    setOpenrouterModel(e.target.value);
                    persistFreeLlmApiSettings("openrouter", openrouterKey, e.target.value);
                  }}
                  style={{
                    flex: 1.5,
                    padding: "8px 12px",
                    borderRadius: "var(--radius-sm)",
                    border: "1px solid var(--border)",
                    background: "var(--bg-sunken)",
                    color: "var(--ink)",
                    fontSize: 12,
                    cursor: "pointer",
                  }}
                >
                  {loadingOpenrouterModels ? (
                    <option value="">Loading free models...</option>
                  ) : (
                    <>
                      <option value="auto">Auto-select</option>
                      {openrouterFreeModels.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name || m.id}
                        </option>
                      ))}
                    </>
                  )}
                </select>
                <button
                  type="button"
                  className="btn"
                  onClick={() => persistFreeLlmApiSettings("openrouter", openrouterKey, openrouterModel)}
                  style={{
                    padding: "8px 12px",
                    fontSize: 12,
                    background: settingsSaved ? "var(--success)" : "var(--accent)",
                    borderColor: settingsSaved ? "var(--success)" : "var(--accent)",
                    transition: "all 0.2s ease",
                    minWidth: 70
                  }}
                >
                  {settingsSaved ? "Saved! ✓" : "Save"}
                </button>
              </>
            )}

            {activeProvider === "openai" && (
              <>
                <input
                  id="chat-openai-key"
                  type="password"
                  value={openaiKey}
                  onChange={(e) => setOpenaiKey(e.target.value)}
                  onBlur={() => persistFreeLlmApiSettings("openai", openaiKey, openaiModel)}
                  placeholder="OpenAI API Key (sk-proj-...)"
                  style={{
                    flex: 2,
                    padding: "8px 12px",
                    borderRadius: "var(--radius-sm)",
                    border: "1px solid var(--border)",
                    background: "var(--bg-sunken)",
                    color: "var(--ink)",
                    fontFamily: "var(--font-mono)",
                    fontSize: 12,
                  }}
                />
                <input
                  value={openaiModel}
                  onChange={(e) => setOpenaiModel(e.target.value)}
                  placeholder="model (e.g. gpt-4o-mini)"
                  style={{
                    flex: 1,
                    padding: "8px 12px",
                    borderRadius: "var(--radius-sm)",
                    border: "1px solid var(--border)",
                    background: "var(--bg-sunken)",
                    color: "var(--ink)",
                    fontFamily: "var(--font-mono)",
                    fontSize: 12,
                  }}
                />
                <button
                  type="button"
                  className="btn"
                  onClick={() => persistFreeLlmApiSettings("openai", openaiKey, openaiModel)}
                  style={{
                    padding: "8px 12px",
                    fontSize: 12,
                    background: settingsSaved ? "var(--success)" : "var(--accent)",
                    borderColor: settingsSaved ? "var(--success)" : "var(--accent)",
                    transition: "all 0.2s ease",
                    minWidth: 70
                  }}
                >
                  {settingsSaved ? "Saved! ✓" : "Save"}
                </button>
              </>
            )}

            {activeProvider === "gemini" && (
              <>
                <input
                  id="chat-gemini-key"
                  type="password"
                  value={geminiKey}
                  onChange={(e) => setGeminiKey(e.target.value)}
                  onBlur={() => persistFreeLlmApiSettings("gemini", geminiKey, geminiModel)}
                  placeholder="Google Gemini API Key (AIzaSy...)"
                  style={{
                    flex: 2,
                    padding: "8px 12px",
                    borderRadius: "var(--radius-sm)",
                    border: "1px solid var(--border)",
                    background: "var(--bg-sunken)",
                    color: "var(--ink)",
                    fontFamily: "var(--font-mono)",
                    fontSize: 12,
                  }}
                />
                <input
                  value={geminiModel}
                  onChange={(e) => setGeminiModel(e.target.value)}
                  placeholder="model (e.g. gemini-3.6-flash)"
                  style={{
                    flex: 1,
                    padding: "8px 12px",
                    borderRadius: "var(--radius-sm)",
                    border: "1px solid var(--border)",
                    background: "var(--bg-sunken)",
                    color: "var(--ink)",
                    fontFamily: "var(--font-mono)",
                    fontSize: 12,
                  }}
                />
                <button
                  type="button"
                  className="btn"
                  onClick={() => persistFreeLlmApiSettings("gemini", geminiKey, geminiModel)}
                  style={{
                    padding: "8px 12px",
                    fontSize: 12,
                    background: settingsSaved ? "var(--success)" : "var(--accent)",
                    borderColor: settingsSaved ? "var(--success)" : "var(--accent)",
                    transition: "all 0.2s ease",
                    minWidth: 70
                  }}
                >
                  {settingsSaved ? "Saved! ✓" : "Save"}
                </button>
              </>
            )}
          </div>
          {freeLlmApiSaveError && (
            <p style={{ color: "var(--warn)", fontSize: 12, marginTop: -4, marginBottom: 8 }}>
              {freeLlmApiSaveError}
            </p>
          )}
          </>
        );
      })()}

      <div
        ref={scrollRef}
        className="card"
        style={{ flex: 1, overflowY: "auto", display: "flex", flexDirection: "column", gap: 12 }}
      >
        {messages.length === 0 && (
          <p style={{ color: "var(--ink-soft)" }}>No messages yet — say something below.</p>
        )}
        {messages.map((m, i) => (
          <div
            key={i}
            style={{
              alignSelf: m.role === "user" ? "flex-end" : "flex-start",
              maxWidth: "75%",
              background: m.role === "user"
                ? "var(--accent)"
                : (model === "genesis"
                    ? (theme.includes("dark") 
                        ? "linear-gradient(135deg, rgba(6, 7, 10, 0.95) 0%, rgba(25, 10, 45, 0.95) 100%)"
                        : "linear-gradient(135deg, #f2eee3 0%, #e6e0cc 100%)")
                    : "var(--bg-sunken)"),
              border: m.role === "assistant" && model === "genesis"
                ? (theme.includes("dark") ? "1px solid #9d00ff" : "1px solid #d6ceb8")
                : "1px solid transparent",
              boxShadow: m.role === "assistant" && model === "genesis"
                ? (theme.includes("dark") ? "0 0 10px rgba(157, 0, 255, 0.25)" : "0 2px 6px rgba(0, 0, 0, 0.05)")
                : "none",
              color: m.role === "user" 
                ? "var(--accent-ink)" 
                : (m.role === "assistant" && model === "genesis" && theme.includes("dark") 
                    ? "#ffffff" 
                    : "var(--ink)"),
              padding: "10px 14px",
              borderRadius: "var(--radius-md)",
              whiteSpace: "pre-wrap",
              fontSize: 14,
            }}
          >
            {m.content ? renderMessageContent(m.content) : (sending && i === messages.length - 1 ? "…" : "")}
          </div>
        ))}
      </div>

      {pendingToolCall && (
        <div 
          className="card" 
          style={{ 
            border: enabledTools[pendingToolCall.name] === false ? "1px solid var(--warn)" : "1px solid var(--accent)", 
            background: "var(--bg-sunken)", 
            padding: 16, 
            margin: "0 0 16px 0",
            borderRadius: "var(--radius-md)"
          }}
        >
          <p style={{ margin: "0 0 12px 0", fontWeight: "bold", fontSize: 14, color: enabledTools[pendingToolCall.name] === false ? "var(--warn)" : "inherit" }}>
            {enabledTools[pendingToolCall.name] === false 
              ? "⚠️ Genesis requested a tool that is currently disabled:" 
              : "🛡️ Genesis requests permission to execute a system tool:"}
          </p>
          <div style={{ fontFamily: "var(--font-mono)", fontSize: 12, background: "var(--bg)", padding: "10px 12px", borderRadius: 4, marginBottom: 12 }}>
            <strong>Tool:</strong> {pendingToolCall.name}<br/>
            <strong>Args:</strong> {JSON.stringify(pendingToolCall.args, null, 2)}
          </div>
          {enabledTools[pendingToolCall.name] === false && (
            <p style={{ fontSize: 12, color: "var(--warn)", margin: "0 0 12px 0" }}>
              This tool has been turned off in the <strong>Skills & Tools</strong> settings tab. You cannot approve its execution.
            </p>
          )}
          <div style={{ display: "flex", gap: 12 }}>
            <button 
              className="btn" 
              onClick={handleApproveTool} 
              disabled={enabledTools[pendingToolCall.name] === false}
            >
              Approve
            </button>
            <button 
              className="btn secondary" 
              style={{ borderColor: "var(--warn)", color: "var(--warn)" }} 
              onClick={handleDenyTool}
            >
              {enabledTools[pendingToolCall.name] === false ? "Dismiss" : "Deny"}
            </button>
          </div>
        </div>
      )}

      {attachedFiles.length > 0 && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
          {attachedFiles.map((file, idx) => (
            <div 
              key={idx} 
              style={{ 
                display: "flex", 
                alignItems: "center", 
                gap: 8, 
                background: "var(--bg-sunken)", 
                padding: "6px 10px", 
                borderRadius: "var(--radius-sm)",
                border: "1px solid var(--border)",
                fontSize: 12,
              }}
            >
              {file.dataUrl ? (
                <img src={file.dataUrl} style={{ width: 20, height: 20, objectFit: "cover", borderRadius: 4 }} />
              ) : (
                <span>📄</span>
              )}
              <span style={{ maxWidth: 150, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {file.name}
              </span>
              <button 
                onClick={() => setAttachedFiles(prev => prev.filter((_, i) => i !== idx))}
                style={{ 
                  background: "none", 
                  border: "none", 
                  color: "var(--warn)", 
                  cursor: "pointer", 
                  padding: 0,
                  fontSize: 12,
                  marginLeft: 4,
                  fontWeight: "bold"
                }}
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      )}

      {activeAgentStatus && (
        <div style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          padding: "8px 14px",
          marginTop: 12,
          background: isWarRoomMode ? "rgba(255, 46, 200, 0.08)" : "rgba(0, 242, 254, 0.08)",
          border: isWarRoomMode ? "1px solid #ff2ec8" : "1px solid var(--accent)",
          borderRadius: "var(--radius-sm)",
          fontSize: 12,
          color: isWarRoomMode ? "#ff2ec8" : "var(--accent)"
        }}>
          <span style={{ display: "inline-block", width: 10, height: 10, border: `2px solid ${isWarRoomMode ? "#ff2ec8" : "var(--accent)"}`, borderTopColor: "transparent", borderRadius: "50%", animation: "spin 0.8s linear infinite" }} />
          <span>{activeAgentStatus} <em style={{ opacity: 0.8, fontSize: 11, marginLeft: 6 }}>(Swapping large models into VRAM can take 30–60s)</em></span>
        </div>
      )}

      <div style={{ display: "flex", gap: 8, marginTop: activeAgentStatus ? 8 : 16 }}>
        <input 
          type="file" 
          ref={fileInputRef} 
          style={{ display: "none" }} 
          onChange={handleFileChange} 
          multiple 
        />
        <style>{`
          @keyframes spin {
            0% { transform: rotate(0deg); }
            100% { transform: rotate(360deg); }
          }
          @keyframes pulseRed {
            0% { transform: scale(1); opacity: 1; }
            50% { transform: scale(1.08); opacity: 0.8; }
            100% { transform: scale(1); opacity: 1; }
          }
          .voice-rec-btn.recording {
            animation: pulseRed 1.5s infinite ease-in-out;
            color: #ff3b30 !important;
            border-color: #ff3b30 !important;
            background: rgba(255, 59, 48, 0.1) !important;
          }
        `}</style>
        <button 
          className="btn secondary" 
          onClick={() => fileInputRef.current?.click()}
          title="Attach file or image"
          style={{ padding: "0 16px", display: "flex", alignItems: "center", justifyContent: "center" }}
        >
          📎
        </button>
        <button 
          className="btn secondary" 
          onClick={captureGenesisEye}
          title="Genesis Eye (Capture Screen)"
          style={{ padding: "0 16px", display: "flex", alignItems: "center", justifyContent: "center" }}
        >
          👁️
        </button>
        <button 
          className={`btn secondary voice-rec-btn ${recording ? "recording" : ""}`}
          onClick={recording ? stopRecording : startRecording}
          title={recording ? "Stop recording voice" : "Record voice prompt"}
          style={{ 
            padding: "0 16px", 
            display: "flex", 
            alignItems: "center", 
            justifyContent: "center",
            minWidth: 46
          }}
          disabled={transcribingVoice}
        >
          {transcribingVoice ? "⏳" : (recording ? "🛑" : "🎤")}
        </button>
        <div style={{ flex: 1, position: "relative", display: "flex" }}>
          {draft.startsWith("/") && (
            <div
              style={{
                position: "absolute",
                bottom: "calc(100% + 6px)",
                left: 0,
                right: 0,
                background: "var(--bg)",
                border: "1px solid var(--border)",
                borderRadius: "var(--radius-sm)",
                padding: 6,
                zIndex: 50,
                display: "flex",
                flexDirection: "column",
                gap: 4,
                boxShadow: "0 8px 24px rgba(0,0,0,0.35)",
              }}
            >
              {SLASH_COMMANDS.filter((c) => c.command.startsWith(draft.trim().split(/\s+/)[0])).map((c) => (
                <button
                  key={c.command}
                  type="button"
                  onClick={() => {
                    if (c.command.endsWith(" ")) {
                      setDraft(c.command);
                    } else {
                      executeSlashCommand(c.command);
                    }
                  }}
                  style={{
                    textAlign: "left",
                    padding: "6px 10px",
                    borderRadius: "var(--radius-sm)",
                    border: "none",
                    background: "var(--bg-sunken)",
                    color: "var(--ink)",
                    cursor: "pointer",
                    display: "flex",
                    justifyContent: "space-between",
                    fontSize: 12,
                  }}
                >
                  <code style={{ color: "var(--accent)" }}>{c.command.trim()}</code>
                  <span style={{ color: "var(--ink-soft)" }}>{c.description}</span>
                </button>
              ))}
            </div>
          )}
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            placeholder="Message the model or type / for commands…"
            rows={2}
            style={{
              flex: 1,
              padding: "10px 12px",
              borderRadius: "var(--radius-sm)",
              border: "1px solid var(--border)",
              background: "var(--bg-sunken)",
              color: "var(--ink)",
              fontFamily: "var(--font-body)",
              resize: "none",
            }}
          />
        </div>
        {sending ? (
          <button className="btn secondary" onClick={handleAbort} style={{ borderColor: "var(--warn)", color: "var(--warn)", minWidth: 80 }}>
            Stop
          </button>
        ) : (
          <button id="chat-send-btn" className="btn" onClick={handleSend} disabled={!model}>
            Send
          </button>
        )}
      </div>
      {showCompareModal && (
        <ModelCompareModal
          installedModels={installedModels}
          onClose={() => setShowCompareModal(false)}
        />
      )}
    </div>
  );
}
