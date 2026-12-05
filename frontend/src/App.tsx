import { lazy, type ComponentType } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { Layout } from "@/components/Layout";
import { DashboardPage } from "@/pages/DashboardPage";

// Non-home pages load on demand. A stale chunk after an OTA swap triggers one reload.
function page<K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) {
  return lazy(() =>
    load()
      .then((m) => {
        sessionStorage.removeItem("zsb.chunk_reload");
        return { default: m[name] };
      })
      .catch((error) => {
        if (!sessionStorage.getItem("zsb.chunk_reload")) {
          sessionStorage.setItem("zsb.chunk_reload", "1");
          window.location.reload();
        }
        throw error;
      })
  );
}

const AiToolsPage = page(() => import("@/pages/AiToolsPage"), "AiToolsPage");
const FlashcardsPage = page(() => import("@/pages/FlashcardsPage"), "FlashcardsPage");
const ImportExportPage = page(() => import("@/pages/ImportExportPage"), "ImportExportPage");
const ItLabPage = page(() => import("@/pages/ItLabPage"), "ItLabPage");
const KnowledgeStudioPage = page(() => import("@/pages/KnowledgeStudioPage"), "KnowledgeStudioPage");
const MockExamPage = page(() => import("@/pages/MockExamPage"), "MockExamPage");
const PlanFocusPage = page(() => import("@/pages/PlanFocusPage"), "PlanFocusPage");
const PolicyAdmissionPage = page(() => import("@/pages/PolicyAdmissionPage"), "PolicyAdmissionPage");
const PracticePage = page(() => import("@/pages/PracticePage"), "PracticePage");
const SettingsPage = page(() => import("@/pages/SettingsPage"), "SettingsPage");
const WrongBookPage = page(() => import("@/pages/WrongBookPage"), "WrongBookPage");

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/plan" element={<PlanFocusPage />} />
        <Route path="/practice" element={<PracticePage />} />
        <Route path="/mock-exam" element={<MockExamPage />} />
        <Route path="/knowledge" element={<KnowledgeStudioPage />} />
        <Route path="/flashcards" element={<FlashcardsPage />} />
        <Route path="/wrong-book" element={<WrongBookPage />} />
        <Route path="/it-lab" element={<ItLabPage />} />
        <Route path="/policy" element={<PolicyAdmissionPage />} />
        <Route path="/ai-tools" element={<AiToolsPage />} />
        <Route path="/import-export" element={<ImportExportPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
