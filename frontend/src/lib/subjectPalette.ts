export type CrystalShape =
  | "octahedron"
  | "icosahedron"
  | "dodecahedron"
  | "prism"
  | "rhombic";

export interface SubjectPigment {
  code: string;
  label: string;
  short: string;
  group: "public" | "major";
  tag: string;
  score: number;
  minutes: number;
  shape: CrystalShape;
  /** 不规则几何线构图编号，确保每张文件夹拥有独特非重复构图 */
  patternIndex: number;
  accent: string;
  accentDark: string;
  wire: string;
  core: string;
  deep: string;
  foil: string;
  washLight: string;
  washDark: string;
  borderLight: string;
  glow: string;
}

/**
 * 矿石和纸清雅多色色板（和谐、通透、有层次，零大黑块、零泥棕、零蓝白 SaaS）：
 * - 高等数学（一）：青岚翡翠 Celadon Jade (#2A836E)
 * - 信息技术概论：松雾青碧 Sea-Sage Teal (#367A85)
 * - 政治：朱砂珊瑚 Gallery Terracotta-Coral (#C95A4B)
 * - 英语：曦光杏金 Sunlit Golden-Apricot (#C28238)
 * - 错题热力图：浅胭脂红 Muted Rose-Carmine (#C44D62)
 * - FSRS 记忆卡：淡藤紫晶 Soft Wisteria-Iris (#7A65A8)
 */
export const SUBJECT_PIGMENTS: Record<string, SubjectPigment> = {
  math1: {
    code: "math1",
    label: "高等数学（一）",
    short: "高数一",
    group: "major",
    tag: "专业综合 · 150分",
    score: 150,
    minutes: 90,
    shape: "dodecahedron",
    patternIndex: 2,
    accent: "#2A836E",
    accentDark: "#5CD4B6",
    wire: "#206958",
    core: "#65C4AB",
    deep: "#184F42",
    foil: "#3C9E87",
    washLight: "#E8F5F1",
    washDark: "rgba(92, 212, 182, 0.14)",
    borderLight: "rgba(42, 131, 110, 0.30)",
    glow: "rgba(42, 131, 110, 0.24)",
  },
  it_intro: {
    code: "it_intro",
    label: "信息技术概论",
    short: "信息概论",
    group: "major",
    tag: "专业综合 · 150分",
    score: 150,
    minutes: 90,
    shape: "icosahedron",
    patternIndex: 3,
    accent: "#367A85",
    accentDark: "#6DC6D4",
    wire: "#2A616A",
    core: "#6EB6C2",
    deep: "#1E4950",
    foil: "#4B929E",
    washLight: "#E9F3F5",
    washDark: "rgba(109, 198, 212, 0.14)",
    borderLight: "rgba(54, 122, 133, 0.30)",
    glow: "rgba(54, 122, 133, 0.24)",
  },
  politics: {
    code: "politics",
    label: "政治",
    short: "政治",
    group: "public",
    tag: "公共必背 · 100分",
    score: 100,
    minutes: 60,
    shape: "octahedron",
    patternIndex: 0,
    accent: "#C95A4B",
    accentDark: "#F08A7C",
    wire: "#A64639",
    core: "#DE7D70",
    deep: "#7E3329",
    foil: "#D86D5F",
    washLight: "#FAEEEC",
    washDark: "rgba(240, 138, 124, 0.14)",
    borderLight: "rgba(201, 90, 75, 0.30)",
    glow: "rgba(201, 90, 75, 0.24)",
  },
  english: {
    code: "english",
    label: "英语",
    short: "英语",
    group: "public",
    tag: "公共必考 · 100分",
    score: 100,
    minutes: 60,
    shape: "prism",
    patternIndex: 1,
    accent: "#C28238",
    accentDark: "#E8B56C",
    wire: "#9E6728",
    core: "#DAA05A",
    deep: "#784C1C",
    foil: "#D19349",
    washLight: "#FAF3E8",
    washDark: "rgba(232, 181, 108, 0.14)",
    borderLight: "rgba(194, 130, 56, 0.30)",
    glow: "rgba(194, 130, 56, 0.24)",
  },
};

export type ExtraPigment = Pick<
  SubjectPigment,
  | "shape"
  | "patternIndex"
  | "accent"
  | "accentDark"
  | "wire"
  | "core"
  | "deep"
  | "foil"
  | "washLight"
  | "washDark"
  | "borderLight"
  | "glow"
>;

export const EXTRA_PIGMENTS: Record<"wrong" | "fsrs", ExtraPigment> = {
  wrong: {
    shape: "rhombic",
    patternIndex: 4,
    accent: "#C44D62",
    accentDark: "#EE8296",
    wire: "#9F3B4D",
    core: "#DB7688",
    deep: "#782A38",
    foil: "#D46175",
    washLight: "#FAECF0",
    washDark: "rgba(238, 130, 150, 0.14)",
    borderLight: "rgba(196, 77, 98, 0.30)",
    glow: "rgba(196, 77, 98, 0.24)",
  },
  fsrs: {
    shape: "icosahedron",
    patternIndex: 5,
    accent: "#7A65A8",
    accentDark: "#B49EE3",
    wire: "#604D8A",
    core: "#A490CF",
    deep: "#463769",
    foil: "#8E78BD",
    washLight: "#F2EFF9",
    washDark: "rgba(180, 158, 227, 0.14)",
    borderLight: "rgba(122, 101, 168, 0.30)",
    glow: "rgba(122, 101, 168, 0.24)",
  },
};

export function getSubjectPigment(code?: string | null): SubjectPigment {
  if (code && code in SUBJECT_PIGMENTS) return SUBJECT_PIGMENTS[code];
  return SUBJECT_PIGMENTS.math1;
}
