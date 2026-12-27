import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";

export const project = "codesentinel-d67ca";
const issuer = "https://securetoken.google.com/" + project;
const keys = createRemoteJWKSet(
  new URL(
    "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com",
  ),
  { timeoutDuration: 4_000 },
);
export type Provider = "password" | "google.com" | "github.com";
export type Identity = {
  uid: string;
  email: string;
  verified: boolean;
  provider: Provider;
  subject: string;
  authTime: number;
  expires: number;
};
export type WebConfig = {
  apiKey: string;
  projectId: string;
  authDomain: string;
  appId: string;
  google: boolean;
  github: boolean;
};

export class RequestError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export function confirmed(
  condition: unknown,
  status: number,
  message: string,
): asserts condition {
  if (!condition) throw new RequestError(status, message);
}

export function webConfig(raw: string | undefined): WebConfig {
  const web = JSON.parse(raw ?? "{}") as Partial<WebConfig>;
  confirmed(
    web.projectId === project &&
      web.authDomain === project + ".firebaseapp.com" &&
      typeof web.apiKey === "string" &&
      /^AIza[\w-]{35}$/.test(web.apiKey) &&
      typeof web.appId === "string" &&
      /^1:\d+:web:[a-f0-9]+$/.test(web.appId),
    503,
    "Sign-in is temporarily unavailable.",
  );
  return {
    projectId: project,
    authDomain: web.authDomain,
    apiKey: web.apiKey,
    appId: web.appId,
    google: web.google === true,
    github: web.github === true,
  };
}

export function normalizedEmail(value: unknown) {
  confirmed(typeof value === "string", 400, "Enter a valid email address.");
  const email = value.trim().toLowerCase();
  confirmed(
    email.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email),
    400,
    "Enter a valid email address.",
  );
  return email;
}

// Verify Firebase’s signature, issuer, project and required token claims before using the identity.
export async function verifyFirebaseJwt(token: string): Promise<JWTPayload> {
  const { payload } = await jwtVerify(token, keys, {
    issuer,
    audience: project,
    algorithms: ["RS256"],
    requiredClaims: ["sub", "iat", "exp", "auth_time"],
  });
  return payload;
}

export function firebaseIdentity(proof: JWTPayload, fresh: boolean): Identity {
  const uid = proof.sub;
  const now = Math.floor(Date.now() / 1000);
  const authTime = proof.auth_time;
  const detail = proof.firebase as
    | {
        sign_in_provider?: unknown;
        identities?: Record<string, unknown>;
        tenant?: unknown;
      }
    | undefined;
  const provider = detail?.sign_in_provider;
  confirmed(
    proof.aud === project &&
      proof.iss === issuer &&
      typeof uid === "string" &&
      uid.length <= 128 &&
      uid.length > 0 &&
      typeof proof.email === "string" &&
      typeof proof.exp === "number" &&
      proof.exp > now &&
      typeof proof.iat === "number" &&
      proof.iat <= now + 30 &&
      typeof authTime === "number" &&
      Number.isSafeInteger(authTime) &&
      authTime > 0 &&
      authTime <= now + 30 &&
      (!fresh || now - authTime <= 300) &&
      !detail?.tenant &&
      (provider === "password" ||
        provider === "google.com" ||
        provider === "github.com"),
    401,
    "Sign in again using your Firebase account.",
  );
  const email = normalizedEmail(proof.email);
  const subjects = detail?.identities?.[provider];
  const subject =
    provider === "password"
      ? uid
      : Array.isArray(subjects) && subjects.length === 1
        ? subjects[0]
        : null;
  confirmed(
    typeof subject === "string" && subject.length > 0 && subject.length <= 200,
    401,
    "Identity confirmation failed.",
  );
  return {
    uid,
    email,
    verified: proof.email_verified === true,
    provider,
    subject,
    authTime,
    expires: proof.exp,
  };
}

type FirebaseResponse = {
  idToken?: string;
  users?: {
    localId?: string;
    email?: string;
    emailVerified?: boolean;
    disabled?: boolean;
    validSince?: string;
    providerUserInfo?: { providerId?: string; rawId?: string }[];
  }[];
};
export async function firebaseCall(
  web: WebConfig,
  method: "signInWithPassword" | "signUp" | "lookup" | "sendOobCode",
  body: object,
) {
  const endpoint = new URL(
    "https://identitytoolkit.googleapis.com/v1/accounts:" + method,
  );
  endpoint.searchParams.set("key", web.apiKey);
  const response = await fetch(endpoint, {
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(8_000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    if (method === "signUp" && response.status === 400) {
      const payload = (await response.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      if (payload?.error?.message === "EMAIL_EXISTS")
        throw new RequestError(409, "Use your existing Firebase sign-in.");
    } else {
      await response.body?.cancel();
    }
    throw new RequestError(
      response.status === 400 || response.status === 401 ? 401 : 503,
      "Firebase could not complete this request. Check your account or try again.",
    );
  }
  return (await response.json()) as FirebaseResponse;
}

export async function verifyCurrentFirebase(
  web: WebConfig,
  token: string,
  fresh: boolean,
): Promise<Identity> {
  let claims: JWTPayload;
  try {
    claims = await verifyFirebaseJwt(token);
  } catch {
    throw new RequestError(401, "Sign in again using your Firebase account.");
  }
  const identity = firebaseIdentity(claims, fresh);
  // Firebase's authenticated lookup rechecks current account status and its revocation boundary.
  const lookup = await firebaseCall(web, "lookup", { idToken: token });
  const user = lookup.users?.[0];
  confirmed(
    lookup.users?.length === 1 &&
      user?.localId === identity.uid &&
      user.email?.toLowerCase() === identity.email &&
      user.disabled !== true &&
      Number.isSafeInteger(Number(user.validSince ?? "0")) &&
      identity.authTime >= Number(user.validSince ?? "0") &&
      (identity.provider === "password" ||
        user.providerUserInfo?.some(
          (info) =>
            info.providerId === identity.provider &&
            info.rawId === identity.subject,
        )),
    401,
    "Your Firebase session has ended. Sign in again.",
  );
  return {
    ...identity,
    verified: identity.verified && user.emailVerified === true,
  };
}
