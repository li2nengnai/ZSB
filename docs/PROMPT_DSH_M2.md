# 派单给 DSH（workbuddy 号池）：M2 高数公式速查数据 + 全真模拟考扩充题库包

> 遵循根目录 `AGENTS.md`：仅编写静态结构化数据与纯前端只读常量文件，**严禁修改后端架构/安全/路由代码或核心 UI 样式组件**。所有交付物必须通过自动化校验脚本。

---

## 任务 1：高数一高频公式速查数据（`frontend/src/data/math1Formulas.ts`）
创建独立纯 TypeScript 数据文件 `frontend/src/data/math1Formulas.ts`，供前端「高数公式速查弹窗」离线零延迟检索与 KaTeX 渲染使用。

### 必须严格导出的类型与常量
```ts
export interface MathFormulaItem {
  id: string;
  category:
    | "limits"        // 函数与极限
    | "derivatives"   // 导数与微分
    | "integrals"     // 不定与定积分
    | "ode"           // 常微分方程
    | "vectors"       // 向量与空间解析几何
    | "multivariable" // 多元函数微积分
    | "series";       // 无穷级数与泰勒展开
  title: string;
  latex: string;          // 合法标准 KaTeX 公式（不含外层 $ 或 $$）
  condition?: string;     // 适用条件（Markdown，公式部分用 $...$ 包裹，如 "$x \\to 0$，仅乘除替换"）
  mnemonic?: string;      // 简短记忆口诀
  tags: string[];         // 搜索关键词
}

export const MATH1_FORMULA_CATEGORIES: Array<{
  key: MathFormulaItem["category"];
  label: string;
}> = [
  { key: "limits", label: "极限与等价无穷小" },
  { key: "derivatives", label: "导数与求导法则" },
  { key: "integrals", label: "基本积分与分部" },
  { key: "ode", label: "常微分方程" },
  { key: "vectors", label: "向量与空间几何" },
  { key: "multivariable", label: "多元微积分" },
  { key: "series", label: "泰勒与级数" },
];

export const MATH1_FORMULAS: MathFormulaItem[] = [ ... ];
```

### 内容要求
- 至少覆盖 **42 条** 河北专升本《高等数学（一）》核心高频公式（每个分类 5–8 条），重点覆盖：
  1. 两个重要极限、10+ 常用等价无穷小替换、洛必达法则与泰勒前 5 项展开。
  2. 基本初等函数导数表、隐函数/参数方程求导、莱布尼茨公式。
  3. 基本不定积分表、分部积分（反对幂指三）、牛顿-莱布尼茨、华莱士点火公式、奇偶函数对称区间积分。
  4. 可分离变量、一阶线性非齐次通解公式、二阶常系数齐次特征根三情况。
  5. 点积/叉积、平面点法式、直线对称式、点到平面距离。
  6. 全微分、隐函数偏导、梯度/方向导数、二重积分直角/极坐标转换。
- **KaTeX 严格校验**：禁止使用 KaTeX 不支持的自定义宏；所有反斜杠在 TS 字符串中正确双写（例如 `"\\lim_{x \\to 0} \\frac{\\sin x}{x} = 1"`）。
- 完成后必须通过：`npm --prefix frontend run build`。

---

## 任务 2：M2 全真模拟考扩充种子题库（`backend/seed_data/m2_mock_pack.zsb.json`）
为 500 分全真模拟考提供更饱满的题池（使每科题库至少达到 20+ 题，覆盖 6 种题型）。

### 契约与校验要求
1. 严格遵循 `backend/app/schemas/package.py` 的 `ZsbPackageSchema`（`schema_version: "1.0"`）与 `docs/API_CONTRACT.md` §2.1 答案结构。
2. `subjects` 复用现有四科代码：`politics`、`english`、`math1`、`it_intro`。
3. 复用现有 4 个 sample 文件中的 `knowledge_nodes.uid`（或新增以 `node-m2-*` 命名的子节点，注意 `node_uid` 必须在同一文件中声明）。
4. 新增至少 **40 道** 高质量模拟题（四科各至少 10 题，覆盖 `single`/`multiple`/`judge`/`fill`/`essay`/`calc`）：
   - 所有 `uid` 以 `q-m2-{subject}-001` 命名，绝不与现有 sample 文件冲突。
   - 每题标注 `source_ref: "自编模拟样例"`、`license: "CC-BY-4.0"`、`verification_status: "unverified"`（纯数学定理公式题可标 `"verified"`）。
   - 主观题（`essay`/`calc`）必须填写完整的 `scoring_points_json`（每项含 `keyword`、`score > 0`、`description`）用于 M2 政治采分点批改与模拟考自评。
5. 完成后必须运行校验脚本并 100% 通过：
```powershell
backend\.venv\Scripts\python.exe scripts/validate_seed.py
```
（确认 `m2_mock_pack.zsb.json` 及全部既有种子包全部 `[PASS]`。）
