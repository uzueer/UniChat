import React, { Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import './styles/motion.css';
import './styles/brand.css';

const LandingPage = lazy(() => import('./pages/LandingPage.jsx'));
const AuthPage = lazy(() => import('./pages/AuthPage.jsx'));
const DashboardPage = lazy(() => import('./pages/DashboardPage.jsx'));
const CommunityPage = lazy(() => import('./pages/CommunityPage.jsx'));
const RandomChatPage = lazy(() => import('./pages/RandomChatPage.jsx'));
const SpacesPage = lazy(() => import('./pages/SpacesPage.jsx'));

function App() {
  return <BrowserRouter>
    <Suspense fallback={<div className="route-loading" role="status">Opening UniChat…</div>}>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/auth.html" element={<AuthPage />} />
        <Route path="/dashboard.html" element={<DashboardPage />} />
        <Route path="/community.html" element={<CommunityPage />} />
        <Route path="/random-chat.html" element={<RandomChatPage />} />
        <Route path="/spaces.html" element={<SpacesPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  </BrowserRouter>;
}

createRoot(document.getElementById('root')).render(<App />);
