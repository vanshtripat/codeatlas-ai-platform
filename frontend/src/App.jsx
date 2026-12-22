import {Guide,Reports} from './pages/Resources';
import WorkspaceLayout from './components/WorkspaceLayout';
import { RepositoriesPage, RepositoryPage } from './pages/RepositoriesPage';
import React from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import ProtectedRoute from './components/ProtectedRoute';
import LandingPage from './pages/LandingPage';
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';
import DashboardPage from './pages/DashboardPage';
import NewReviewPage from './pages/NewReviewPage';
import ReviewHistoryPage from './pages/ReviewHistoryPage';
import ReviewDetailsPage from './pages/ReviewDetailsPage';

function App() {
  return (
    <AuthProvider>
      <Router>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route element={<ProtectedRoute><WorkspaceLayout /></ProtectedRoute>}>
            <Route path="/guide" element={<Guide/>}/>
            <Route path="/reports" element={<Reports/>}/>
            <Route path="/dashboard" element={<DashboardPage />} />
            <Route path="/reviews" element={<ReviewHistoryPage />} />
            <Route path="/review/new" element={<NewReviewPage />} />
            <Route path="/review/:id" element={<ReviewDetailsPage />} />
            <Route path="/repositories" element={<RepositoriesPage />} />
            <Route path="/repositories/:id" element={<RepositoryPage />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Router>
    </AuthProvider>
  );
}

export default App;
