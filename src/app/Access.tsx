import { useEffect } from 'react';
import { Navigate, Outlet, useLocation, useSearchParams } from 'react-router-dom';
import { authPath, enterSample, leaveSample, onboardingStep, safeDestination, stepPath, useAuth } from './demo/auth';
import { selectWorkspace } from './demo/state';

export function WorkspaceEntry({explicitSample = false}: {explicitSample?: boolean}) {
  const auth = useAuth();
  const [query] = useSearchParams();
  const destination = safeDestination(query.get('return'));
  useEffect(() => {
    if (explicitSample) { enterSample(); selectWorkspace('sample'); }
    else leaveSample();
  }, [explicitSample]);
  if (explicitSample) return auth.sample ? <Navigate to={destination} replace /> : null;
  if (auth.sample) return null;
  if (auth.challenge) return <Navigate to={authPath('/auth/'+auth.challenge.kind, destination)} replace />;
  if (auth.account) return <Navigate to={stepPath(onboardingStep(auth.account), destination)} replace />;
  return <Navigate to={authPath(auth.reason === 'expired' ? '/auth/expired' : '/signin', destination)} replace />;
}

export function WorkspaceAccess() {
  const auth = useAuth();
  const {pathname, search, hash} = useLocation();
  const destination = safeDestination(pathname + search + hash);
  if (auth.sample) return <Outlet />;
  if (auth.account) {
    const step = onboardingStep(auth.account);
    return step === 'done' ? <Outlet /> : <Navigate to={stepPath(step, destination)} replace />;
  }
  if (auth.challenge) return <Navigate to={authPath('/auth/'+auth.challenge.kind,destination)} replace />;
  // Preserve the longstanding public specimen links. Other workspace routes require entry.
  if (/^\/app\/scans\/scan-000[1-3](?:\/findings\/[a-z0-9]+)?$/.test(pathname)) return <Outlet />;
  return <Navigate to={authPath(auth.reason === 'expired' ? '/auth/expired' : '/signin', destination)} replace />;
}
