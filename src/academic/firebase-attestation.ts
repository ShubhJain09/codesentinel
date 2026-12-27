const appId = import.meta.env.VITE_CS_FIREBASE_APP_ID;
const projectId = import.meta.env.VITE_CS_FIREBASE_PROJECT_ID;
const apiKey = import.meta.env.VITE_CS_FIREBASE_WEB_API_KEY;
const siteKey = import.meta.env.VITE_CS_FIREBASE_RECAPTCHA_SITE_KEY;

let check: Promise<import('firebase/app-check').AppCheck> | undefined;

export async function firebaseAttestation() {
  if (!appId || !projectId || !apiKey || !siteKey) return undefined;
  try {
    check ??= Promise.all([import('firebase/app'), import('firebase/app-check')]).then(([firebase,attestation]) =>
      attestation.initializeAppCheck(firebase.initializeApp({appId,projectId,apiKey}, 'codesentinel-attestation'), {
        provider:new attestation.ReCaptchaEnterpriseProvider(siteKey),
        isTokenAutoRefreshEnabled:false,
      }));
    const {getToken}=await import('firebase/app-check');
    return (await getToken(await check)).token;
  } catch {
    // Observation collects verification status at the backend. Attestation does not replace the user session.
    return undefined;
  }
}
