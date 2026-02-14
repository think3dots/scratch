import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useMemo,
  type ReactNode,
} from "react";
import type { Editor } from "@tiptap/react";
import type {
  Entity,
  Relationship,
  Reflection,
  ReflectConfig,
  DetectedEntity,
  LLMConfig,
} from "../types";
import { DEFAULT_REFLECT_CONFIG } from "../types";
import { readReflectData, writeReflectData } from "../services/storage";
import { loadEntities, addEntity as addEntityService } from "../services/entities";
import { loadRelationships } from "../services/relationships";
import { useEntityDetection } from "../hooks/useEntityDetection";
import { useReflections } from "../hooks/useReflections";
import { useNotesData } from "../../context/NotesContext";
import { getSettings, updateSettings } from "../../services/notes";

// --- Data Context ---

interface ReflectDataState {
  enabled: boolean;
  config: ReflectConfig;
  entities: Entity[];
  relationships: Relationship[];
  detectedEntities: DetectedEntity[];
  reflections: Reflection[];
  allReflections: Reflection[];
  generating: boolean;
}

const ReflectDataContext = createContext<ReflectDataState>({
  enabled: false,
  config: DEFAULT_REFLECT_CONFIG,
  entities: [],
  relationships: [],
  detectedEntities: [],
  reflections: [],
  allReflections: [],
  generating: false,
});

// --- Actions Context ---

interface ReflectActions {
  setEnabled: (enabled: boolean) => void;
  setConfig: (config: ReflectConfig) => void;
  confirmEntity: (entity: DetectedEntity) => void;
  dismissEntity: (entityName: string) => void;
  dismissReflection: (reflectionId: string) => void;
  feedbackReflection: (reflectionId: string, feedback: "positive" | "negative") => void;
  setEditor: (editor: Editor | null) => void;
}

const ReflectActionsContext = createContext<ReflectActions>({
  setEnabled: () => {},
  setConfig: () => {},
  confirmEntity: () => {},
  dismissEntity: () => {},
  dismissReflection: () => {},
  feedbackReflection: () => {},
  setEditor: () => {},
});

// --- Provider ---

export function ReflectProvider({ children }: { children: ReactNode }) {
  const { currentNote } = useNotesData();
  const folder = currentNote?.folder ?? null;
  const noteId = currentNote?.id ?? null;

  const [enabled, setEnabledState] = useState(false);
  const [config, setConfigState] = useState<ReflectConfig>(DEFAULT_REFLECT_CONFIG);
  const [entities, setEntities] = useState<Entity[]>([]);
  const [relationships, setRelationships] = useState<Relationship[]>([]);
  const [editor, setEditor] = useState<Editor | null>(null);

  // Load config and enabled state from storage
  useEffect(() => {
    if (!folder) return;
    readReflectData<ReflectConfig>(folder, "config.json", DEFAULT_REFLECT_CONFIG).then(
      setConfigState,
    );
  }, [folder]);

  // Load enabled state from folder settings
  useEffect(() => {
    if (!folder) return;
    getSettings(folder).then((settings) => {
      setEnabledState(settings.reflectEnabled ?? false);
    });
  }, [folder]);

  // Load entities and relationships when enabled
  useEffect(() => {
    if (!folder || !enabled) {
      setEntities([]);
      setRelationships([]);
      return;
    }
    loadEntities(folder).then(setEntities);
    loadRelationships(folder).then(setRelationships);
  }, [folder, enabled]);

  // Entity detection (local NLP)
  const entityDetectionEnabled = enabled && config.features.entityDetection;
  const detectedEntities = useEntityDetection(editor, entityDetectionEnabled);

  // Reflections
  const reflectionsEnabled = enabled && config.features.reflections;
  const llmConfig: LLMConfig | null = enabled ? config.llm : null;
  const {
    reflections,
    allReflections,
    generating,
    dismiss: dismissReflectionAction,
    feedback: feedbackReflectionAction,
  } = useReflections(editor, folder, noteId, entities, llmConfig, reflectionsEnabled);

  // Actions
  const setEnabled = useCallback(
    async (value: boolean) => {
      setEnabledState(value);
      if (!folder) return;
      const settings = await getSettings(folder);
      await updateSettings(folder, { ...settings, reflectEnabled: value });
    },
    [folder],
  );

  const setConfig = useCallback(
    async (newConfig: ReflectConfig) => {
      setConfigState(newConfig);
      if (!folder) return;
      await writeReflectData(folder, "config.json", newConfig);
    },
    [folder],
  );

  const confirmEntity = useCallback(
    async (detected: DetectedEntity) => {
      if (!folder || !noteId) return;
      const now = Date.now();
      const entity: Entity = {
        id: `ent_${now}_${Math.random().toString(36).slice(2, 8)}`,
        name: detected.name,
        type: detected.type,
        source: detected.source,
        confidence: detected.confidence,
        noteIds: [noteId],
        createdAt: now,
        updatedAt: now,
      };
      const updated = await addEntityService(folder, entity);
      setEntities(updated);
    },
    [folder, noteId],
  );

  const dismissEntity = useCallback((_entityName: string) => {
    // Dismissals are tracked in EntitySuggestion component state (session-only)
  }, []);

  // Memoize contexts
  const dataValue = useMemo<ReflectDataState>(
    () => ({
      enabled,
      config,
      entities,
      relationships,
      detectedEntities,
      reflections,
      allReflections,
      generating,
    }),
    [enabled, config, entities, relationships, detectedEntities, reflections, allReflections, generating],
  );

  const actionsValue = useMemo<ReflectActions>(
    () => ({
      setEnabled,
      setConfig,
      confirmEntity,
      dismissEntity,
      dismissReflection: dismissReflectionAction,
      feedbackReflection: feedbackReflectionAction,
      setEditor,
    }),
    [setEnabled, setConfig, confirmEntity, dismissEntity, dismissReflectionAction, feedbackReflectionAction],
  );

  return (
    <ReflectDataContext.Provider value={dataValue}>
      <ReflectActionsContext.Provider value={actionsValue}>
        {children}
      </ReflectActionsContext.Provider>
    </ReflectDataContext.Provider>
  );
}

export function useReflectData() {
  return useContext(ReflectDataContext);
}

export function useReflectActions() {
  return useContext(ReflectActionsContext);
}
