import '@fontsource-variable/atkinson-hyperlegible-next';
// Atkinson Next is loaded only for the typeface comparison on /specimen.
import '@fontsource-variable/atkinson-hyperlegible-mono';
import '@fontsource-variable/instrument-sans';
import './styles/tokens.css';
import './styles/base.css';
import './styles/code.css';
import './styles/app.css';
import './styles/site.css';
import './styles/specimen.css';

import { MotionConfig } from 'motion/react';
import { lazy, StrictMode, Suspense, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes, useLocation } from 'react-router-dom';
import { Finding } from './app/Finding';
import {
  Findings, Home, Integrations, NewScan, NotFound, PullDetail, Repositories, RepositoryDetail, Rules, ScanReport, Scans,
} from './app/pages';
import { WorkspaceAccess, WorkspaceEntry } from './app/Access';
import { AppShell } from './app/Shell';
import { Detective } from './app/screens/Detective';
import { Studio } from './app/screens/Studio';
import { PullRequests } from './app/screens/Directories';
import { Auth } from './app/screens/Auth';
import { Organization, Organizations } from './app/screens/Organizations';
import { Platform } from './app/screens/Platform';
import { Support, supportRoutes } from './app/screens/Support';
import { AccountSettings, Profile } from './app/screens/Account';
import { CompareScans } from './app/screens/ScanWorkspace';
import { Landing } from './site/Landing';
import { Specimen } from './site/Specimen';

const CharacterPreview = import.meta.env.DEV ? lazy(() => import('./app/character/Preview')) : null;

function ScrollTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MotionConfig reducedMotion="user">
      <BrowserRouter>
        <ScrollTop />
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/specimen" element={<Specimen />} />
          {CharacterPreview && <Route path="/character-preview" element={<Suspense fallback={null}><CharacterPreview /></Suspense>} />}
          <Route path="/signin" element={<Auth />} />
          <Route path="/signup" element={<Auth />} />
          <Route path="/auth/:step" element={<Auth />} />
          <Route path="/onboarding/:step" element={<Auth />} />
          <Route path="/app/enter" element={<WorkspaceEntry />} />
          <Route path="/app/sample" element={<WorkspaceEntry explicitSample />} />
          <Route element={<WorkspaceAccess />}>
          <Route path="/app" element={<AppShell />}>
            <Route index element={<Home />} />
            <Route path="new-scan" element={<NewScan />} />
            <Route path="scans" element={<Scans />} />
            <Route path="scans/compare" element={<CompareScans />} />
            <Route path="scans/:scanId" element={<ScanReport />} />
            <Route path="scans/:scanId/findings/:fp" element={<Finding />} />
            <Route path="findings" element={<Findings />} />
            <Route path="pulls" element={<PullRequests />} />
            <Route path="detective" element={<Detective />} />
            <Route path="studio" element={<Studio />} />
            <Route path="repositories" element={<Repositories />} />
            <Route path="repositories/:repositoryId" element={<RepositoryDetail />} />
            <Route path="repositories/:repositoryId/pulls/:pullNumber" element={<PullDetail />} />
            <Route path="rules" element={<Rules />} />
            <Route path="integrations" element={<Integrations />} />
            <Route path="org" element={<Organization />} />
            <Route path="org/:section" element={<Organization />} />
            <Route path="orgs" element={<Organizations />} />
            <Route path="members" element={<Organization initialSection="members" />} />
            <Route path="profile" element={<Profile />} />
            <Route path="settings" element={<AccountSettings />} />
            <Route path="help" element={<Support route="help" />} />
            <Route path="*" element={<NotFound />} />
          </Route>
          <Route element={<AppShell />}>
            <Route path="/console/admin" element={<Platform key="admin" console="admin" />} />
            <Route path="/console/owner" element={<Platform key="owner" console="owner" />} />
          </Route>
          </Route>
          <Route element={<AppShell />}>
            {supportRoutes.map(([route])=><Route key={route} path={`/${route}`} element={<Support route={route} />} />)}
            <Route path="/status/:code" element={<Support route="status" />} />
            <Route path="*" element={<Support route="404" />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </MotionConfig>
  </StrictMode>,
);
