import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider } from './services/AuthContext'
import ProtectedRoute from './components/ProtectedRoute'
import Layout from './components/Layout'
import LoginPage from './pages/LoginPage'
import RegisterPage from './pages/RegisterPage'
import ProfilePage from './pages/ProfilePage'
import DashboardPage from './pages/DashboardPage'
import GeneSearchPage from './pages/GeneSearchPage'
import DiseaseSearchPage from './pages/DiseaseSearchPage'
import DrugSearchPage from './pages/DrugSearchPage'
import KnowledgeGraphPage from './pages/KnowledgeGraphPage'
import AIAnalysisPage from './pages/AIAnalysisPage'
import ReportsPage from './pages/ReportsPage'

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />

          <Route
            path="/"
            element={
              <ProtectedRoute>
                <Layout />
              </ProtectedRoute>
            }
          >
            <Route index element={<DashboardPage />} />
            <Route path="genes" element={<GeneSearchPage />} />
            <Route path="diseases" element={<DiseaseSearchPage />} />
            <Route path="drugs" element={<DrugSearchPage />} />
            <Route path="graph" element={<KnowledgeGraphPage />} />
            <Route path="ai" element={<AIAnalysisPage />} />
            <Route path="reports" element={<ReportsPage />} />
            <Route path="profile" element={<ProfilePage />} />
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  )
}
