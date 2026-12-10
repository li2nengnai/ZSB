# ZSB Studio · Design System Master (Mineral Washi & Cinnabar Seal Editorial)

## 1. Visual Direction
- **Identity:** Mineral Washi, Pen-Drafted Surveying Linework & Cinnabar Seal (`和纸测绘线稿 + 朱砂印泥 + 3D 矿物晶雕`) — 100% offline-first, calm editorial exam-prep atmosphere.
- **Mobile Editorial Rule (`<768px`):** Preserve the Washi grain, cinnabar seal accent, and all 3D mineral models, while eliminating desktop box-in-box clutter via open hairline dividers, generous breathing room, and native iOS spring bottom sheets.
- **Forbidden anti-patterns:** No harsh pitch-black blobs, no generic SaaS blue chrome, no `<12px` interactive mobile copy, no `<44px` primary mobile tap targets, no desktop keyboard shortcut hints (`ESC`/`Ctrl+K`/`Ctrl+V`/`Space`) on touch/narrow viewports.

## 2. Color Tokens (Single Source of Truth — synced with `frontend/src/index.css`)
- **Light (`宣纸暖白`):**
  - Canvas `#EBE3D3` / Surface `#F8F3E8` / Soft `#F1EADB` / Clay `#E5DCC9`
  - Ink `#221C16` / Secondary `#584C3F` / Muted `#786A5B`
  - Primary Accent Cinnabar Seal `#A63A2D` / Warm `#A86424` / Sage `#4D6D53` / Iris `#6B4E57`
  - Semantic: Success `#3F6B4E` | Warning `#8A5419` | Danger `#B03A2D`
- **Dark (`松墨暗夜`):**
  - Canvas `#151310` / Surface `#201C18` / Soft `#27221D`
  - Ink `#F3EDE0` / Secondary `#BFB4A3` / Muted `#9A8F7E`
  - Primary Accent Luminous Cinnabar `#D96B59` / Warm `#E4B26B` / Sage `#98C4A1` / Iris `#C9A7B0`
- **Subject Mineral Hexes:**
  - `math1` `#226655` (`#5ED6B7` dark) | `it_intro` `#2B6E8A` (`#6EC9EA` dark) | `politics` `#A63A2D` (`#D96B59` dark) | `english` `#8F5A2B` (`#E4B26B` dark) | `wrong` `#C93B57` (`#F4607B` dark) | `fsrs` `#665292` (`#BCA8E8` dark)

## 3. Mobile Ergonomics & Layout Rules (`<768px`)
- **Viewport & Overflow:** `min-height: 100dvh`, `overflow-x: clip`, `overscroll-behavior-y: contain`, `env(safe-area-inset-top/bottom)` on all fixed/sticky bars. Zero horizontal overflow at `375px` / `390px`.
- **4-Step Mobile Type Scale:**
  - Display / Page Title: `18–22px` (`LXGW WenKai`, bold)
  - Question Stem / Primary Reading: `15–16px` (`line-height: 1.65`)
  - UI Controls / Tabs / Options: `13.5–15px`
  - Supporting Metadata / Badges / Tabular Numbers: `>=12px` (`tabular-nums`)
- **Touch Targets:** Minimum `44x44px` for all primary buttons, nav tabs, icon buttons, and selectable rows; minimum `8px` gap between adjacent touch targets.
- **Persistent Mobile Navigation (5-Slot Bottom Tab Bar):**
  - `星图 (/)` · `刷题 (/practice)` · `模考 (/mock-exam)` · `背卡 (/flashcards)` · `更多 (BottomSheet)`
  - Auto-yields to dedicated `StickyActionDock` during active practice/mock-exam sessions.
- **Dual-Platform Isolation:** Windows and iOS update/runtime sections remain strictly separated; mobile defaults to expanding iOS/Web OTA first while collapsing Windows `.exe` details.
