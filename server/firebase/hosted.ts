import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { isAbsolute } from "node:path";
import {
  applicationDefault,
  deleteApp,
  initializeApp,
} from "firebase-admin/app";
import { getAuth, type Auth, type UserRecord } from "firebase-admin/auth";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import type { AccountSecurityConfig } from "../account-security.ts";
import { factorKey } from "../account-factors.ts";
import { normalizedEmail } from "../security.ts";
import {
  resolveRuntimeOptions,
  type ServerOptions,
} from "../runtime-config.ts";
import { createOperationalStore } from "./operational.ts";
import { liveProject } from "./live-config.ts";
import { configuredVivaProviders } from "./provider-config.ts";
import {
  approvedFirebasePasswordAuth,
  verifyApprovedFirebaseIdentity,
} from "./viva-auth.ts";
import { vivaEmail } from "./viva-policy.ts";

type Web = NonNullable<AccountSecurityConfig["firebaseWeb"]>;
const passwordClaim = "codeSentinelBetaPassword";
const namespacePattern = /^beta-[a-z0-9](?:[a-z0-9-]{0,47}[a-z0-9])?$/;

async function readPrivate(path: string | undefined, name: string) {
  if (!path || !isAbsolute(path))
    throw new Error("Set an absolute private path for " + name + ".");
  const file = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW,
  ).catch(() => null);
  if (!file) throw new Error("Cannot open the private " + name + " file.");
  try {
    const stat = await file.stat();
    if (
      !stat.isFile() ||
      stat.uid !== process.getuid?.() ||
      stat.mode & 0o077 ||
      stat.size > 32_768
    )
      throw new Error("Use an owner-only regular file for " + name + ".");
    return await file.readFile("utf8");
  } finally {
    await file.close();
  }
}

async function privateJson(
  path: string | undefined,
  name: string,
): Promise<Record<string, unknown>> {
  const value = await readPrivate(path, name);
  try {
    const parsed: unknown = JSON.parse(value);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
      return parsed as Record<string, unknown>;
  } catch {
    /* Report the configuration name without printing its contents. */
  }
  throw new Error("Invalid JSON for " + name + ".");
}

function userOrNull(error: unknown) {
  if ((error as { code?: unknown })?.code === "auth/user-not-found")
    return null;
  throw error;
}

export function hostedFirebaseOptions({
  origin,
  namespace,
  auth,
  firestore,
  web,
  totpKey,
  allowedEmails,
  request = fetch,
}: {
  origin: string;
  namespace: string;
  auth: Auth;
  firestore: Firestore;
  web: Web;
  totpKey: Buffer;
  allowedEmails: () => Promise<ReadonlySet<string>>;
  request?: typeof fetch;
}): ServerOptions {
  if (!namespacePattern.test(namespace))
    throw new Error("Use a dedicated beta-* Firestore namespace.");
  const scope = {
    projectId: web.projectId,
    passwordClaim,
    allowVivaAccounts: false,
  };
  const approved = async (email: string) =>
    !vivaEmail.test(email) && (await allowedEmails()).has(email);
  const password = approvedFirebasePasswordAuth(
    auth,
    web.apiKey,
    approved,
    scope,
    request,
  );
  const verify = (token: string, pending = false) =>
    verifyApprovedFirebaseIdentity(auth, token, approved, pending, scope);
  const active = async (user: UserRecord | null, email: string) =>
    !!user &&
    !user.disabled &&
    user.emailVerified &&
    user.email?.toLowerCase() === email &&
    (await approved(email));

  async function sendAction(
    action:
      | { requestType: "VERIFY_EMAIL"; idToken: string }
      | { requestType: "PASSWORD_RESET"; email: string },
  ) {
    const url = new URL(
      "https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode",
    );
    url.searchParams.set("key", web.apiKey);
    const response = await request(url, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(8_000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...action, continueUrl: origin + "/signin" }),
    });
    if (!response.ok)
      throw new Error("Firebase email action could not be sent.");
    await response.body?.cancel();
  }

  return {
    origin,
    firebaseHosted: true,
    operationalStore: createOperationalStore(firestore, namespace, {
      viva: true,
    }),
    accountSecurity: {
      oauth: {},
      firebaseLive: true,
      totpKey,
      firebaseWeb: web,
      firebaseIdentity: verify,
      firebasePendingIdentity: (token) => verify(token, true),
      firebasePassword: password.password,
      firebasePasswordAllowed: password.allowed,
      firebasePasswordAccounts: password,
      async validateFirebaseSession({ uid, email, provider, authTime }) {
        const user = await auth.getUser(uid).catch(userOrNull);
        if (!user || !(await active(user, email))) return false;
        if (user.tokensValidAfterTime) {
          const validAfter = Date.parse(user.tokensValidAfterTime);
          if (
            !Number.isFinite(validAfter) ||
            authTime === undefined ||
            authTime * 1000 < validAfter
          )
            return false;
        }
        return provider === "password"
          ? user.customClaims?.[passwordClaim] === true
          : (provider === "google.com" || provider === "github.com") &&
              user.providerData.some((item) => item.providerId === provider);
      },
      async firebaseProviderSubject(uid, provider) {
        const user = await auth.getUser(uid).catch(userOrNull);
        if (!user?.email || !(await active(user, user.email.toLowerCase())))
          return;
        const identity = user.providerData.find(
          (item) => item.providerId === provider + ".com",
        );
        if (identity?.email && (await approved(identity.email.toLowerCase())))
          return identity.uid;
      },
      async firebaseVerification(token) {
        const identity = await verify(token, true);
        if (identity.emailVerified || identity.provider !== "password")
          throw new Error("Email verification is unavailable.");
        await sendAction({ requestType: "VERIFY_EMAIL", idToken: token });
      },
      async firebaseRecovery(email) {
        if (!(await approved(email))) return;
        const user = await auth.getUserByEmail(email).catch(userOrNull);
        if (
          user?.customClaims?.[passwordClaim] === true &&
          (await active(user, email))
        )
          await sendAction({ requestType: "PASSWORD_RESET", email });
      },
    },
  };
}

export async function loadHostedFirebase() {
  const {
    CS_PUBLIC_ORIGIN: origin,
    CS_FIREBASE_NAMESPACE: namespace,
    CS_FIREBASE_WEB_CONFIG: webPath,
    CS_FIREBASE_ALLOWED_EMAILS: emailsPath,
    GOOGLE_APPLICATION_CREDENTIALS: adcPath,
  } = process.env;
  if (
    process.env.FIREBASE_AUTH_EMULATOR_HOST ||
    process.env.FIRESTORE_EMULATOR_HOST
  )
    throw new Error("Hosted Firebase cannot use emulator host settings.");
  if (
    !origin ||
    new URL(origin).protocol !== "https:" ||
    new URL(origin).origin !== origin ||
    !namespace ||
    !namespacePattern.test(namespace)
  )
    throw new Error(
      "Set the exact hosted HTTPS origin and a dedicated beta-* Firestore namespace.",
    );
  const totpKey = factorKey(process.env.CS_TOTP_ENCRYPTION_KEY);
  if (!totpKey)
    throw new Error("Set a dedicated hosted authenticator encryption key.");
  const allowedEmails = async () => {
    const data = await readPrivate(emailsPath, "Firebase account allowlist");
    return new Set(
      data
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map(normalizedEmail),
    );
  };
  if (!(await allowedEmails()).size)
    throw new Error("Approve at least one hosted Firebase email.");
  const [web, adc] = await Promise.all([
    privateJson(webPath, "Firebase Web configuration"),
    privateJson(adcPath, "Firebase service account"),
  ]);
  if (
    web.projectId !== liveProject ||
    web.authDomain !== liveProject + ".firebaseapp.com" ||
    typeof web.apiKey !== "string" ||
    !/^[-\w]{20,100}$/.test(web.apiKey) ||
    typeof web.appId !== "string" ||
    !/^1:\d+:web:[a-f0-9]+$/.test(web.appId)
  )
    throw new Error(
      "Use the registered CodeSentinel Firebase Web configuration.",
    );
  if (
    adc.type !== "service_account" ||
    adc.project_id !== liveProject ||
    typeof adc.client_email !== "string" ||
    !adc.client_email.endsWith(
      "@" + liveProject + ".iam.gserviceaccount.com",
    ) ||
    typeof adc.private_key !== "string"
  )
    throw new Error(
      "Use a dedicated service account in the CodeSentinel Firebase project.",
    );

  const app = initializeApp(
    { projectId: liveProject, credential: applicationDefault() },
    "codesentinel-hosted",
  );
  const firestore = getFirestore(app);
  const close = async () => {
    try {
      await firestore.terminate();
    } finally {
      await deleteApp(app);
    }
  };
  try {
    const options = hostedFirebaseOptions({
      namespace,
      origin,
      totpKey,
      allowedEmails,
      auth: getAuth(app),
      firestore,
      web: {
        apiKey: web.apiKey,
        projectId: liveProject,
        authDomain: web.authDomain,
        appId: web.appId,
        google: false,
        github: false,
      },
    });
    // Check the same runtime gates before inspecting any cloud configuration.
    resolveRuntimeOptions(options);
    const providers = await configuredVivaProviders(
      app,
      new URL(origin).hostname,
      true,
    ).catch(() => {
      throw new Error("Firebase provider configuration could not be verified.");
    });
    if (!providers.authorized)
      throw new Error(
        "Add the HTTPS hostname to Firebase Authentication authorized domains.",
      );
    Object.assign(options.accountSecurity!.firebaseWeb!, {
      google: providers.google,
      github: providers.github,
    });
    return { options, close };
  } catch (error) {
    await close();
    throw error;
  }
}
