import type { CrystalMorphology } from "./crystalThree";

const paletteKeys = ["math", "it", "politics", "english", "amethyst", "crimson", "amber", "teal"] as const;
export type SpatialPaletteKey = (typeof paletteKeys)[number];

export interface CustomSpatialNode {
  id: string;
  title: string;
  shortTitle: string;
  subtitle: string;
  route: string;
  morphology: CrystalMorphology;
  paletteKey: SpatialPaletteKey;
  position: [number, number, number];
  createdAt: number;
}

export interface SpatialUniverseConfig {
  version: 1;
  hiddenNodeIds: string[];
  customNodes: CustomSpatialNode[];
}

export const SPATIAL_CONFIG_STORAGE_KEY = "zsb.spatial.universe.config.v1";

const morphologies = new Set<unknown>([
  "core", "octa", "icosa", "obelisk", "dodeca", "prism", "compass", "cluster",
  "deck", "fracture", "relay", "capsule", "sundial", "matrix", "astrolabe", "armillary",
] satisfies CrystalMorphology[]);
const palettes = new Set<unknown>(paletteKeys);
const goldenAngle = Math.PI * (3 - Math.sqrt(5));
const heightStep = Math.sqrt(3) - 1;

export function resetSpatialUniverseConfig(): SpatialUniverseConfig {
  return { version: 1, hiddenNodeIds: [], customNodes: [] };
}

export function loadSpatialUniverseConfig(storage?: Pick<Storage, "getItem">): SpatialUniverseConfig {
  try {
    const saved = (storage ?? globalThis.localStorage)?.getItem(SPATIAL_CONFIG_STORAGE_KEY);
    if (saved == null) return resetSpatialUniverseConfig();
    const config: unknown = JSON.parse(saved);
    if (!isRecord(config) || config.version !== 1) return resetSpatialUniverseConfig();
    return {
      version: 1,
      hiddenNodeIds: Array.isArray(config.hiddenNodeIds)
        ? [...new Set(config.hiddenNodeIds.filter((id): id is string => typeof id === "string" && id !== "core"))]
        : [],
      customNodes: Array.isArray(config.customNodes) ? config.customNodes.filter(isCustomSpatialNode) : [],
    };
  } catch {
    return resetSpatialUniverseConfig();
  }
}

export function saveSpatialUniverseConfig(config: SpatialUniverseConfig, storage?: Pick<Storage, "setItem">): void {
  try {
    (storage ?? globalThis.localStorage)?.setItem(SPATIAL_CONFIG_STORAGE_KEY, JSON.stringify({
      ...config,
      hiddenNodeIds: config.hiddenNodeIds.filter((id) => id !== "core"),
    }));
  } catch {
    // WKWebView can disallow storage.
  }
}

export function toggleBuiltinNodeVisibility(config: SpatialUniverseConfig, nodeId: string): SpatialUniverseConfig {
  if (nodeId === "core") return config;
  const hiddenNodeIds = config.hiddenNodeIds.includes(nodeId)
    ? config.hiddenNodeIds.filter((id) => id !== nodeId)
    : [...config.hiddenNodeIds, nodeId];
  return { ...config, hiddenNodeIds };
}

export function addCustomSpatialNode(
  config: SpatialUniverseConfig,
  input: {
    title: string;
    subtitle?: string;
    route: string;
    morphology: CrystalMorphology;
    paletteKey: SpatialPaletteKey;
  },
  occupiedPositions: ReadonlyArray<[number, number, number]> = [],
): SpatialUniverseConfig {
  const title = [...input.title.trim()].slice(0, 16);
  const route = input.route.trim();
  if (!title.length || !isInternalRoute(route)) return config;

  const position = findPosition([...occupiedPositions, ...config.customNodes.map((node) => node.position)]);
  if (!position) return config;

  const createdAt = Date.now();
  const id = globalThis.crypto?.randomUUID?.() ?? createdAt + "_" + Math.random().toString(36).slice(2);
  const node: CustomSpatialNode = {
    id: "custom_" + id,
    title: title.join(""),
    shortTitle: title.slice(0, 6).join(""),
    subtitle: input.subtitle?.trim() ?? "",
    route,
    morphology: input.morphology,
    paletteKey: input.paletteKey,
    position,
    createdAt,
  };
  return { ...config, customNodes: [...config.customNodes, node] };
}

export function removeCustomSpatialNode(config: SpatialUniverseConfig, customId: string): SpatialUniverseConfig {
  const customNodes = config.customNodes.filter((node) => node.id !== customId);
  return customNodes.length === config.customNodes.length ? config : { ...config, customNodes };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isInternalRoute(route: string): boolean {
  return /^\/(?!\/)[^\s\\]*$/.test(route);
}

function isCustomSpatialNode(value: unknown): value is CustomSpatialNode {
  if (!isRecord(value)) return false;
  const { id, title, shortTitle, subtitle, route, morphology, paletteKey, position, createdAt } = value;
  return typeof id === "string" && id.startsWith("custom_")
    && typeof title === "string" && title.length > 0 && [...title].length <= 16
    && typeof shortTitle === "string" && shortTitle.length > 0 && [...shortTitle].length <= 6
    && typeof subtitle === "string" && typeof route === "string" && isInternalRoute(route)
    && morphologies.has(morphology) && palettes.has(paletteKey)
    && Array.isArray(position) && position.length === 3 && position.every(Number.isFinite)
    && typeof createdAt === "number" && Number.isFinite(createdAt);
}

function findPosition(occupied: ReadonlyArray<[number, number, number]>): CustomSpatialNode["position"] | undefined {
  for (let index = 0; index < 1024; index++) {
    const angle = index * goldenAngle;
    // Independent phases spread the spiral through the ring's thickness and height.
    const radius = 6.6 + 1.2 * ((index * Math.SQRT2) % 1);
    const y = -2.2 + 4.6 * ((index * heightStep) % 1);
    const x = radius * Math.cos(angle);
    const z = radius * Math.sin(angle);
    if (occupied.every(([otherX, otherY, otherZ]) => Math.hypot(x - otherX, y - otherY, z - otherZ) >= 1.65)) {
      return [x, y, z];
    }
  }
}
