import { useEffect } from 'react';
import { Link, Navigate, Outlet, useLocation, useSearchParams } from 'react-router-dom';
import { CONNECTED, PAGES_CONNECTED, useAcademic } from '../academic/client';
import { authPath, enterSample, leaveSample, onboardingStep, safeDestination, stepPath, useAuth } from './demo/auth';
import { selectWorkspace } from './demo/state';

export const publicSpecimen = (pathname:string) => /^\/app\/scans\/scan-000[1-3](?:\/findings\/[a-z0-9]+)?$/.test(pathname);

export function WorkspaceEntry({explicitSample = false}: {explicitSample?: boolean}) {
  const auth = useAuth();
  const connected = useAcademic();
  const [query] = useSearchParams();
  const destination = safeDestination(query.get('return'));
  useEffect(() => {
    if (explicitSample) { enterSample(); selectWorkspace('sample'); }
    else leaveSample();
  }, [explicitSample]);
  if (explicitSample) return auth.sample ? <Navigate to={destination} replace /> : null;
  if (auth.sample) return null;
  if (CONNECTED) {
    if (connected.pending) return <p role="status">Checking your workspace session…</p>;
    return <Navigate to={connected.session.account ? destination : authPath('/signin',destination)} replace />;
  }
  if (auth.challenge) return <Navigate to={authPath('/auth/'+auth.challenge.kind, destination)} replace />;
  if (auth.account) return <Navigate to={stepPath(onboardingStep(auth.account), destination)} replace />;
  return <Navigate to={authPath(auth.reason === 'expired' ? '/auth/expired' : '/signin', destination)} replace />;
}

export function WorkspaceAccess() {
  const auth = useAuth();
  const connected = useAcademic();
  const {pathname, search, hash} = useLocation();
  const destination = safeDestination(pathname + search + hash);
  if (PAGES_CONNECTED && pathname.startsWith('/console/')) return <main><h1>Administration unavailable</h1>
    <p>This preview grants access to personal workspaces.</p><Link to="/app">Return to workspace</Link></main>;
  if (auth.sample) return <Outlet />;
  if (CONNECTED) {
    if (publicSpecimen(pathname)) return <Outlet />;
    if (connected.pending) return <p role="status">Checking your workspace session…</p>;
    if (connected.session.account?.mustChange) return <Navigate to={authPath('/auth/change-password',destination)} replace/>;
    if (connected.session.onboarding?.required&&!['/app/complete-profile','/app/settings'].includes(pathname))
      return <Navigate to={authPath('/app/complete-profile',destination)} replace/>;
    if (connected.error) return <main><h1>Connected workspace unavailable</h1><p role="alert">{connected.error}</p>
      <button type="button" onClick={()=>void connected.refresh()}>Retry connection</button> <Link to="/app/sample">Open browser sample</Link></main>;
    return connected.session.account ? <Outlet /> : <Navigate to={authPath('/signin',destination)} replace />;
  }
  if (auth.account) {
    const step = onboardingStep(auth.account);
    return step === 'done' ? <Outlet /> : <Navigate to={stepPath(step, destination)} replace />;
  }
  if (auth.challenge) return <Navigate to={authPath('/auth/'+auth.challenge.kind,destination)} replace />;
  // Preserve the longstanding public specimen links. Other workspace routes require entry.
  if (publicSpecimen(pathname)) return <Outlet />;
  return <Navigate to={authPath(auth.reason === 'expired' ? '/auth/expired' : '/signin', destination)} replace />;
}
