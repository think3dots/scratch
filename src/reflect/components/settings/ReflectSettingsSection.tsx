import { useState, useCallback, useEffect } from "react";
import type { ReflectConfig, LLMProviderType } from "../../types";
import { DEFAULT_REFLECT_CONFIG } from "../../types";
import { readReflectData, writeReflectData } from "../../services/storage";
import { createLLMProvider } from "../../services/llm";
import { Button } from "../../../components/ui";

interface ReflectSettingsSectionProps {
  folder: string;
  reflectEnabled: boolean;
  onToggleReflect: (enabled: boolean) => void;
}

export function ReflectSettingsSection({
  folder,
  reflectEnabled,
  onToggleReflect,
}: ReflectSettingsSectionProps) {
  const [config, setConfig] = useState<ReflectConfig>(DEFAULT_REFLECT_CONFIG);
  const [showApiKey, setShowApiKey] = useState(false);
  const [testStatus, setTestStatus] = useState<"idle" | "testing" | "success" | "error">("idle");
  const [testMessage, setTestMessage] = useState("");

  // Load config
  useEffect(() => {
    if (!folder) return;
    readReflectData<ReflectConfig>(folder, "config.json", DEFAULT_REFLECT_CONFIG).then(
      setConfig,
    );
  }, [folder]);

  const saveConfig = useCallback(
    async (newConfig: ReflectConfig) => {
      setConfig(newConfig);
      await writeReflectData(folder, "config.json", newConfig);
    },
    [folder],
  );

  const handleProviderChange = useCallback(
    (provider: LLMProviderType) => {
      saveConfig({
        ...config,
        llm: {
          ...config.llm,
          provider,
          apiKey: provider === "openrouter" ? config.llm.apiKey : undefined,
          endpoint: provider === "ollama" ? (config.llm.endpoint || "http://localhost:11434") : undefined,
        },
      });
    },
    [config, saveConfig],
  );

  const testConnection = useCallback(async () => {
    setTestStatus("testing");
    try {
      const provider = createLLMProvider(config.llm);
      const available = await provider.isAvailable();
      if (available) {
        setTestStatus("success");
        setTestMessage("Connection successful");
      } else {
        setTestStatus("error");
        setTestMessage("Could not connect to provider");
      }
    } catch (e) {
      setTestStatus("error");
      setTestMessage(e instanceof Error ? e.message : "Connection failed");
    }
  }, [config.llm]);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold mb-1">Reflect</h2>
        <p className="text-sm text-text-muted">
          AI-powered knowledge graph and ambient reflections
        </p>
      </div>

      {/* Master Toggle */}
      <div className="flex items-center justify-between py-2">
        <div>
          <div className="text-sm font-medium">Enable Reflect</div>
          <div className="text-xs text-text-muted">
            Entity detection, smart brackets, and reflections
          </div>
        </div>
        <button
          onClick={() => onToggleReflect(!reflectEnabled)}
          className={`relative w-10 h-6 rounded-full transition-colors ${
            reflectEnabled ? "bg-accent" : "bg-border"
          }`}
        >
          <div
            className={`absolute top-1 w-4 h-4 rounded-full bg-white transition-transform ${
              reflectEnabled ? "translate-x-5" : "translate-x-1"
            }`}
          />
        </button>
      </div>

      {reflectEnabled && (
        <>
          {/* LLM Provider */}
          <div className="space-y-3 pt-2 border-t border-border">
            <div className="text-sm font-medium">LLM Provider</div>
            <div className="flex gap-2">
              {(["ollama", "openrouter"] as const).map((p) => (
                <button
                  key={p}
                  onClick={() => handleProviderChange(p)}
                  className={`text-xs px-3 py-1.5 rounded-md border transition-colors ${
                    config.llm.provider === p
                      ? "border-accent bg-accent/10 text-accent"
                      : "border-border hover:border-text-muted"
                  }`}
                >
                  {p === "ollama" ? "Ollama (Local)" : "OpenRouter"}
                </button>
              ))}
            </div>

            {config.llm.provider === "openrouter" && (
              <div className="space-y-2">
                <label className="block">
                  <span className="text-xs text-text-muted">API Key</span>
                  <div className="flex gap-2 mt-1">
                    <input
                      type={showApiKey ? "text" : "password"}
                      value={config.llm.apiKey || ""}
                      onChange={(e) =>
                        saveConfig({
                          ...config,
                          llm: { ...config.llm, apiKey: e.target.value },
                        })
                      }
                      placeholder="sk-or-v1-..."
                      className="flex-1 text-xs px-2 py-1.5 rounded border border-border bg-bg focus:outline-none focus:border-accent"
                    />
                    <button
                      onClick={() => setShowApiKey(!showApiKey)}
                      className="text-xs text-text-muted hover:text-text"
                    >
                      {showApiKey ? "Hide" : "Show"}
                    </button>
                  </div>
                </label>
              </div>
            )}

            {config.llm.provider === "ollama" && (
              <label className="block">
                <span className="text-xs text-text-muted">Endpoint</span>
                <input
                  type="text"
                  value={config.llm.endpoint || "http://localhost:11434"}
                  onChange={(e) =>
                    saveConfig({
                      ...config,
                      llm: { ...config.llm, endpoint: e.target.value },
                    })
                  }
                  className="w-full text-xs px-2 py-1.5 rounded border border-border bg-bg focus:outline-none focus:border-accent mt-1"
                />
              </label>
            )}

            <label className="block">
              <span className="text-xs text-text-muted">Model</span>
              <input
                type="text"
                value={config.llm.model}
                onChange={(e) =>
                  saveConfig({
                    ...config,
                    llm: { ...config.llm, model: e.target.value },
                  })
                }
                placeholder={
                  config.llm.provider === "ollama"
                    ? "llama3.2"
                    : "anthropic/claude-3.5-sonnet"
                }
                className="w-full text-xs px-2 py-1.5 rounded border border-border bg-bg focus:outline-none focus:border-accent mt-1"
              />
            </label>

            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={testConnection}
                disabled={testStatus === "testing"}
              >
                {testStatus === "testing" ? "Testing..." : "Test Connection"}
              </Button>
              {testStatus !== "idle" && testStatus !== "testing" && (
                <span
                  className={`text-xs ${
                    testStatus === "success"
                      ? "text-green-500"
                      : "text-red-500"
                  }`}
                >
                  {testMessage}
                </span>
              )}
            </div>
          </div>

          {/* Feature Toggles */}
          <div className="space-y-2 pt-2 border-t border-border">
            <div className="text-sm font-medium">Features</div>
            {(
              [
                ["entityDetection", "Entity Detection", "Detect people, places, and organizations"],
                ["smartBrackets", "Smart Brackets", "{{completion}} and ??question?? patterns"],
                ["reflections", "Reflections", "AI-generated insights from your notes"],
                ["knowledgeGraph", "Knowledge Graph", "Visual entity relationship map"],
              ] as const
            ).map(([key, label, description]) => (
              <div key={key} className="flex items-center justify-between py-1">
                <div>
                  <div className="text-xs font-medium">{label}</div>
                  <div className="text-[10px] text-text-muted">{description}</div>
                </div>
                <button
                  onClick={() =>
                    saveConfig({
                      ...config,
                      features: {
                        ...config.features,
                        [key]: !config.features[key],
                      },
                    })
                  }
                  className={`relative w-8 h-5 rounded-full transition-colors ${
                    config.features[key] ? "bg-accent" : "bg-border"
                  }`}
                >
                  <div
                    className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-transform ${
                      config.features[key] ? "translate-x-3.5" : "translate-x-0.5"
                    }`}
                  />
                </button>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
