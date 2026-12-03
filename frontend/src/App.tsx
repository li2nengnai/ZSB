import { Navigate, Route, Routes } from "react-router-dom";
import { Layout } from "@/components/Layout";
import { AiToolsPage } from "@/pages/AiToolsPage";
import { DashboardPage } from "@/pages/DashboardPage";
import { FlashcardsPage } from "@/pages/FlashcardsPage";
import { ImportExportPage } from "@/pages/ImportExportPage";
import { ItLabPage } from "@/pages/ItLabPage";
import { KnowledgeStudioPage } from "@/pages/KnowledgeStudioPage";
import { MockExamPage } from "@/pages/MockExamPage";
import { PlanFocusPage } from "@/pages/PlanFocusPage";
import { PolicyAdmissionPage } from "@/pages/PolicyAdmissionPage";
import { PracticePage } from "@/pages/PracticePage";
import { SettingsPage } from "@/pages/SettingsPage";
import { WrongBookPage } from "@/pages/WrongBookPage";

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
