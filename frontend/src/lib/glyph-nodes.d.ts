import type * as THREE from "three";

export const glyphModules: string;
export function glyphModel(
  kind: "core" | "octa" | "icosa" | "obelisk" | "dodeca",
  root: THREE.Object3D,
  host: {
    Material: typeof THREE.ShaderMaterial;
    Mesh: typeof THREE.Mesh;
    Buffer: typeof THREE.BufferGeometry;
    Attr: typeof THREE.Float32BufferAttribute;
    Color: typeof THREE.Color;
    openAtlas: () => THREE.CanvasTexture | null;
    closeAtlas: (atlas: THREE.CanvasTexture) => void;
    alphabet: string;
  },
): {
  show: (visible: boolean) => void;
  theme: (dark: boolean) => void;
  state: (phase: number, opacity: number) => void;
  dispose: () => void;
} | null;
