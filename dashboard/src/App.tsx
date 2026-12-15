import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { ApprovalPage } from './pages/ApprovalPage';
import { DiagnosisPage } from './pages/DiagnosisPage';
import { FailureDetailPage } from './pages/FailureDetailPage';
import { FailureHistoryPage } from './pages/FailureHistoryPage';
import { OverviewPage } from './pages/OverviewPage';
import { PatchViewerPage } from './pages/PatchViewerPage';
import { PullRequestsPage } from './pages/PullRequestsPage';
import { RepositoriesPage } from './pages/RepositoriesPage';
import { SandboxPage } from './pages/SandboxPage';
import { SecurityScanPage } from './pages/SecurityScanPage';

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Layout />}>
          <Route index element={<OverviewPage />} />
          <Route path="repositories" element={<RepositoriesPage />} />
          <Route path="failures" element={<FailureHistoryPage />} />
          <Route path="failures/:id" element={<FailureDetailPage />} />
          <Route path="failure-details" element={<FailureDetailPage />} />
          <Route path="diagnosis" element={<DiagnosisPage />} />
          <Route path="patches" element={<PatchViewerPage />} />
          <Route path="sandbox" element={<SandboxPage />} />
          <Route path="security" element={<SecurityScanPage />} />
          <Route path="approval" element={<ApprovalPage />} />
          <Route path="pull-requests" element={<PullRequestsPage />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
