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
import { AcademicProvider } from './academic/client';
import { WorkspaceAccess, WorkspaceEntry } from './app/Access';
import { Support, supportRoutes } from './app/screens/Support';
import { Landing } from './site/Landing';

const AppShell=lazy(()=>import('./app/Shell').then(module=>({default:module.AppShell})));
const Auth=lazy(()=>import('./app/screens/Auth').then(module=>({default:module.Auth})));
const Specimen=lazy(()=>import('./site/Specimen').then(module=>({default:module.Specimen})));
const Finding=lazy(()=>import('./app/Finding').then(module=>({default:module.Finding})));
const Detective=lazy(()=>import('./app/screens/Detective').then(module=>({default:module.Detective})));
const Studio=lazy(()=>import('./app/screens/Studio').then(module=>({default:module.Studio})));
const PullRequests=lazy(()=>import('./app/screens/Directories').then(module=>({default:module.PullRequests})));
const Organization=lazy(()=>import('./app/screens/Organizations').then(module=>({default:module.Organization})));
const Organizations=lazy(()=>import('./app/screens/Organizations').then(module=>({default:module.Organizations})));
const Platform=lazy(()=>import('./app/screens/Platform').then(module=>({default:module.Platform})));
const AccountSettings=lazy(()=>import('./app/screens/Account').then(module=>({default:module.AccountSettings})));
const Profile=lazy(()=>import('./app/screens/Account').then(module=>({default:module.Profile})));
const CompareScans=lazy(()=>import('./app/screens/ScanWorkspace').then(module=>({default:module.CompareScans})));
const Findings=lazy(()=>import('./app/pages').then(module=>({default:module.Findings})));
const Home=lazy(()=>import('./app/pages').then(module=>({default:module.Home})));
const Integrations=lazy(()=>import('./app/pages').then(module=>({default:module.Integrations})));
const NewScan=lazy(()=>import('./app/pages').then(module=>({default:module.NewScan})));
const NotFound=lazy(()=>import('./app/pages').then(module=>({default:module.NotFound})));
const PullDetail=lazy(()=>import('./app/pages').then(module=>({default:module.PullDetail})));
const Repositories=lazy(()=>import('./app/pages').then(module=>({default:module.Repositories})));
const RepositoryDetail=lazy(()=>import('./app/pages').then(module=>({default:module.RepositoryDetail})));
const Rules=lazy(()=>import('./app/pages').then(module=>({default:module.Rules})));
const ScanReport=lazy(()=>import('./app/pages').then(module=>({default:module.ScanReport})));
const Scans=lazy(()=>import('./app/pages').then(module=>({default:module.Scans})));

const CharacterPreview = import.meta.env.DEV ? lazy(() => import('./app/character/Preview')) : null;

function ScrollTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

// Start the browser app and connect its screens to the router and session provider.
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MotionConfig reducedMotion="user">
      <BrowserRouter>
        <AcademicProvider>
        <ScrollTop />
        <Suspense fallback={<p className="cs-route-pending" role="status">Loading page…</p>}><Routes>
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
            <Route path="complete-profile" element={<Profile />} />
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
            <Route path="firebase-workspace" element={<NotFound />} />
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
            <Route path="/console/platform" element={<NotFound />} />
            <Route path="/console/owner" element={<Platform key="owner" console="owner" />} />
          </Route>
          </Route>
          <Route element={<AppShell />}>
            {supportRoutes.map(([route])=><Route key={route} path={`/${route}`} element={<Support route={route} />} />)}
            <Route path="/status/:code" element={<Support route="status" />} />
            <Route path="*" element={<Support route="404" />} />
          </Route>
        </Routes></Suspense>
        </AcademicProvider>
      </BrowserRouter>
    </MotionConfig>
  </StrictMode>,
);
