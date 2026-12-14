import { appConfig } from "../config/appConfig";

type SmartConfiguration = {
  issuer?: string;
  authorization_endpoint?: string;
  token_endpoint?: string;
  code_challenge_methods_supported?: string[];
};

type OpenIdConfiguration = {
  issuer?: string;
  end_session_endpoint?: string;
};

type ResolvedLaunchContext = {
  launch?: string;
  patientId?: string;
  encounterId?: string;
};

export type SmartTokenResponse = {
  access_token: string;
  token_type: string;
  expires_in?: number;
  scope?: string;
  patient?: string;
  encounter?: string;
  id_token?: string;
  refresh_token?: string;
};

const STORAGE_KEY = "AroVista.smart.tokens";
const TRANSACTION_KEY = "AroVista.smart.transaction";
const CONTEXT_KEY = "AroVista.smart.launch-context";
const LOGOUT_STATE_KEY = "AroVista.smart.logout-state";
const SMART_SESSION_CHANGED_EVENT = "AroVista:smart-session-changed";
let callbackInFlight: Promise<SmartTokenResponse> | null = null;
let sessionExpiryHandling = false;

function notifySmartSessionChanged(): void {
  window.dispatchEvent(new Event(SMART_SESSION_CHANGED_EVENT));
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function randomUrlSafe(bytes = 32): string {
  const value = new Uint8Array(bytes);
  crypto.getRandomValues(value);
  return base64Url(value);
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return base64Url(new Uint8Array(digest));
}

function smartConfigurationUrl(fhirBaseUrl: string): string {
  return `${fhirBaseUrl.replace(/\/+$/, "")}/.well-known/smart-configuration`;
}

function normalizeFhirIssuer(value: string): string {
  const url = new URL(value);
  if (
    url.protocol !== "https:" &&
    url.hostname !== "localhost" &&
    url.hostname !== "127.0.0.1"
  ) {
    throw new Error("The EHR FHIR issuer must use HTTPS outside localhost.");
  }
  if (url.search || url.hash || url.username || url.password) {
    throw new Error(
      "The EHR FHIR issuer must be a base URL without query, fragment, or credentials.",
    );
  }
  return url.toString().replace(/\/$/, "");
}

async function readSmartConfiguration(
  fhirBaseUrl: string,
): Promise<SmartConfiguration> {
  const discoveryUrl = smartConfigurationUrl(fhirBaseUrl);
  const response = await fetch(discoveryUrl, {
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    throw new Error(
      `SMART discovery failed (HTTP ${response.status}) at ${discoveryUrl}.`,
    );
  }
  return (await response.json()) as SmartConfiguration;
}

async function beginAuthorization(options: {
  fhirBaseUrl: string;
  scope: string;
  launchHandle?: string;
  launchMode: "standalone" | "ehr";
}): Promise<void> {
  // A new SMART launch must never inherit a previous user's/patient's browser context.
  // In particular, an old selected-patient value must not be used when an EHR
  // launch returns without a patient claim.
  sessionStorage.removeItem(STORAGE_KEY);
  sessionStorage.removeItem(CONTEXT_KEY);
  sessionStorage.removeItem("AroVista.selected-patient-id");

  const smart = await readSmartConfiguration(options.fhirBaseUrl);
  const authorizationEndpoint = requireHttpUrl(
    smart.authorization_endpoint,
    "authorization_endpoint",
  );
  const tokenEndpoint = requireHttpUrl(smart.token_endpoint, "token_endpoint");
  if (!smart.code_challenge_methods_supported?.includes("S256")) {
    throw new Error(
      "The SMART server does not advertise required PKCE S256 support.",
    );
  }

  const state = randomUrlSafe();
  const verifier = randomUrlSafe(64);
  const challenge = await sha256(verifier);
  sessionStorage.setItem(
    TRANSACTION_KEY,
    JSON.stringify({
      state,
      verifier,
      redirectUri: appConfig.redirectUri,
      tokenEndpoint,
      fhirBaseUrl: options.fhirBaseUrl,
      launchMode: options.launchMode,
      launchHandle: options.launchHandle,
      startedAt: Date.now(),
    }),
  );

  const authorizationUrl = new URL(authorizationEndpoint);
  const authorizationParams = new URLSearchParams({
    response_type: "code",
    client_id: appConfig.clientId,
    redirect_uri: appConfig.redirectUri,
    scope: options.scope,
    aud: options.fhirBaseUrl,
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  if (options.launchHandle)
    authorizationParams.set("launch", options.launchHandle);
  authorizationUrl.search = authorizationParams.toString();
  window.location.assign(authorizationUrl.toString());
}

function requireHttpUrl(value: string | undefined, field: string): string {
  if (!value) throw new Error(`SMART discovery response is missing ${field}.`);
  const url = new URL(value);
  if (
    url.protocol !== "https:" &&
    url.hostname !== "localhost" &&
    url.hostname !== "127.0.0.1"
  ) {
    throw new Error(`${field} must use HTTPS outside localhost.`);
  }
  return url.toString();
}

export async function startStandaloneLaunch(): Promise<void> {
  await beginAuthorization({
    fhirBaseUrl: appConfig.fhirBaseUrl,
    scope: [
      "openid",
      "launch/patient",
      "user/Patient.rs",
      "user/Observation.rs",
      "user/DiagnosticReport.rs",
      "user/Organization.rs",
      "user/Specimen.rs",
      "user/Practitioner.rs",
      "user/PractitionerRole.rs",
      "user/Provenance.rs",
    ].join(" "),
    launchMode: "standalone",
  });
}

/** Starts an EHR-initiated SMART launch from /launch?iss=...&launch=... */
export async function startEhrLaunch(
  iss: string,
  launchHandle: string,
): Promise<void> {
  const fhirBaseUrl = normalizeFhirIssuer(iss);
  const trustedFhirBaseUrl = normalizeFhirIssuer(appConfig.fhirBaseUrl);
  if (fhirBaseUrl !== trustedFhirBaseUrl) {
    throw new Error(
      `Untrusted FHIR issuer: ${fhirBaseUrl}. Configure this issuer before launching.`,
    );
  }
  if (!launchHandle.trim() || launchHandle.length > 2048) {
    throw new Error("The EHR launch parameter is missing or invalid.");
  }
  await beginAuthorization({
    fhirBaseUrl,
    scope: "launch openid patient/*.rs user/Organization.rs user/Specimen.rs user/Practitioner.rs user/PractitionerRole.rs user/Provenance.rs",
    launchHandle,
    launchMode: "ehr",
  });
}

/**
 * Resolves the initial EHR launch context.
 *
 * For now, the launch claim is treated as the patient identifier as requested.
 * Replace this implementation later with the AroConnex context-resolution call.
 * Decoding the JWT payload here does not validate its signature; the FHIR
 * resource server must still validate the access token before granting access.
 */
async function resolveLaunchContext(
  accessToken: string,
): Promise<ResolvedLaunchContext> {
  const tokenParts = accessToken.split(".");
  if (tokenParts.length !== 3 || !tokenParts[1]) {
    throw new Error("The EHR access token is not a valid JWT.");
  }

  const base64 = tokenParts[1]
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(tokenParts[1].length / 4) * 4, "=");

  let claims: { launch?: unknown };
  try {
    claims = JSON.parse(atob(base64)) as { launch?: unknown };
  } catch {
    throw new Error("The EHR access token contains an unreadable JWT payload.");
  }

  if (typeof claims.launch !== "string" || !claims.launch.trim()) {
    throw new Error("The EHR access token does not contain a launch claim.");
  }

  return {
    launch: claims.launch,
    patientId: claims.launch,
    encounterId: undefined,
  };
}

export function completeAuthorizationCallback(
  search: string,
): Promise<SmartTokenResponse> {
  if (callbackInFlight) return callbackInFlight;
  callbackInFlight = completeAuthorizationCallbackCore(search);
  return callbackInFlight;
}

async function completeAuthorizationCallbackCore(
  search: string,
): Promise<SmartTokenResponse> {
  const params = new URLSearchParams(search);
  const oauthError = params.get("error");
  if (oauthError) {
    throw new Error(params.get("error_description") || oauthError);
  }

  const code = params.get("code");
  const returnedState = params.get("state");
  if (!code || !returnedState) {
    throw new Error(
      "The authorization response must contain both code and state.",
    );
  }

  const rawTransaction = sessionStorage.getItem(TRANSACTION_KEY);
  if (!rawTransaction) {
    throw new Error(
      "The SMART authorization transaction is missing or the browser session was cleared. Start again.",
    );
  }

  const transaction = JSON.parse(rawTransaction) as {
    state: string;
    verifier: string;
    redirectUri: string;
    tokenEndpoint: string;
    fhirBaseUrl?: string;
    launchMode?: "standalone" | "ehr";
    launchHandle?: string;
    startedAt: number;
  };

  if (Date.now() - transaction.startedAt > 10 * 60 * 1000) {
    sessionStorage.removeItem(TRANSACTION_KEY);
    throw new Error("The SMART authorization request expired. Start again.");
  }
  if (returnedState !== transaction.state) {
    sessionStorage.removeItem(TRANSACTION_KEY);
    throw new Error(
      "SMART state validation failed. The authorization response was rejected.",
    );
  }

  const tokenResponse = await fetch(transaction.tokenEndpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: transaction.redirectUri,
      client_id: appConfig.clientId,
      code_verifier: transaction.verifier,
    }),
  });

  const payload = (await tokenResponse
    .json()
    .catch(() => ({}))) as SmartTokenResponse & {
    error?: string;
    error_description?: string;
  };

  if (!tokenResponse.ok) {
    throw new Error(
      payload.error_description ||
        payload.error ||
        `Token exchange failed (HTTP ${tokenResponse.status}).`,
    );
  }
  if (!payload.access_token || payload.token_type?.toLowerCase() !== "bearer") {
    throw new Error(
      "The token endpoint response did not contain a valid Bearer access token.",
    );
  }

  const launchMode = transaction.launchMode ?? "standalone";
  const resolvedContext =
    launchMode === "ehr"
      ? await resolveLaunchContext(payload.access_token)
      : undefined;

  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  sessionStorage.setItem(
    CONTEXT_KEY,
    JSON.stringify({
      fhirBaseUrl: transaction.fhirBaseUrl ?? appConfig.fhirBaseUrl,
      launchMode,
      launchHandle: resolvedContext?.launch ?? transaction.launchHandle,
      patientId: resolvedContext?.patientId ?? payload.patient,
      encounterId: resolvedContext?.encounterId ?? payload.encounter,
    }),
  );
  sessionStorage.removeItem(TRANSACTION_KEY);
  notifySmartSessionChanged();
  return payload;
}

export function getStoredSmartTokens(): SmartTokenResponse | null {
  const raw = sessionStorage.getItem(STORAGE_KEY);
  return raw ? (JSON.parse(raw) as SmartTokenResponse) : null;
}

export function getStoredLaunchContext(): {
  fhirBaseUrl: string;
  launchMode: "standalone" | "ehr";
  launchHandle?: string;
  patientId?: string;
  encounterId?: string;
} | null {
  const raw = sessionStorage.getItem(CONTEXT_KEY);
  return raw ? JSON.parse(raw) : null;
}

/**
 * Performs OpenID Connect RP-Initiated Logout for a standalone SMART session.
 *
 * The OIDC issuer is taken from SMART discovery when available; otherwise the
 * authorization endpoint's origin is used (TSCloak is deployed at the issuer
 * origin in this integration). The post-logout redirect URI must be registered
 * at the OIDC provider.
 */
export async function logoutStandaloneSmartSession(): Promise<void> {
  const tokens = getStoredSmartTokens();
  const context = getStoredLaunchContext();

  if (!tokens?.id_token) {
    throw new Error(
      "The ID token is unavailable. OIDC logout cannot be initiated; the session has not been silently cleared.",
    );
  }

  const fhirBaseUrl = context?.fhirBaseUrl ?? appConfig.fhirBaseUrl;
  const smart = await readSmartConfiguration(fhirBaseUrl);
  const authorizationEndpoint = requireHttpUrl(
    smart.authorization_endpoint,
    "authorization_endpoint",
  );

  const issuer = smart.issuer
    ? new URL(smart.issuer).toString().replace(/\/$/, "")
    : new URL(authorizationEndpoint).origin;
  const discoveryUrl = `${issuer}/.well-known/openid-configuration`;
  const discoveryResponse = await fetch(discoveryUrl, {
    headers: { Accept: "application/json" },
  });

  if (!discoveryResponse.ok) {
    throw new Error(
      `OpenID Connect discovery failed (HTTP ${discoveryResponse.status}) at ${discoveryUrl}.`,
    );
  }

  const oidc = (await discoveryResponse.json()) as OpenIdConfiguration;
  if (!oidc.end_session_endpoint) {
    throw new Error(
      "The OpenID Connect provider does not advertise end_session_endpoint. Configure RP-Initiated Logout in TSCloak.",
    );
  }
  if (oidc.issuer && oidc.issuer.replace(/\/$/, "") !== issuer) {
    throw new Error(
      "The OIDC discovery issuer does not match the configured issuer.",
    );
  }

  const endSessionEndpoint = requireHttpUrl(
    oidc.end_session_endpoint,
    "end_session_endpoint",
  );
  const postLogoutRedirectUri =
    appConfig.postLogoutRedirectUri ??
    new URL("/", appConfig.redirectUri).toString();
  const logoutUrl = new URL(endSessionEndpoint);
  logoutUrl.searchParams.set("id_token_hint", tokens.id_token);
  logoutUrl.searchParams.set("post_logout_redirect_uri", postLogoutRedirectUri);
  const logoutState = randomUrlSafe();
  // Bind the post-logout redirect to this browser session. Only a matching
  // state returned by TSCloak is allowed to clear the local SMART session.
  sessionStorage.setItem(LOGOUT_STATE_KEY, logoutState);
  logoutUrl.searchParams.set("state", logoutState);

  // Do not clear the local SMART session before the provider's confirmation.
  // If the user selects Cancel on TSCloak, they return to AroVista and must
  // retain the access token and launch context so FHIR requests keep working.
  // Local session cleanup must happen only after the provider confirms logout.
  window.location.assign(logoutUrl.toString());
}

/**
 * Completes local logout only when TSCloak redirects back with the state
 * generated for this logout attempt. A Cancel action must not return this
 * success callback; it should leave the browser on TSCloak and preserve the
 * AroVista session.
 */
export function completeStandaloneLogoutFromRedirect(): boolean {
  const returnedState = new URLSearchParams(window.location.search).get(
    "state",
  );
  const expectedState = sessionStorage.getItem(LOGOUT_STATE_KEY);
  if (!returnedState || !expectedState || returnedState !== expectedState) {
    return false;
  }

  sessionStorage.removeItem(LOGOUT_STATE_KEY);
  clearSmartSession();

  // Remove the one-time state from the address bar and leave a clean app URL.
  window.history.replaceState(
    {},
    document.title,
    `${window.location.pathname}${window.location.hash}`,
  );
  return true;
}


/**
 * Called when a FHIR request proves that the current SMART access token is no
 * longer accepted. Standalone sessions are sent straight back through SMART
 * authorization. EHR-launched sessions return to the app entry page so the
 * user can relaunch from the EHR (the original launch handle may be one-time).
 */
export function handleSmartSessionExpired(): void {
  if (sessionExpiryHandling) return;
  sessionExpiryHandling = true;

  const context = getStoredLaunchContext();
  const shouldRestartStandalone = !context || context.launchMode === "standalone";
  clearSmartSession();
  sessionStorage.removeItem("AroVista.selected-patient-id");

  if (shouldRestartStandalone) {
    // Re-enter the registered SMART authorization flow instead of leaving the
    // user on a clinical page with a stale-session error.
    startStandaloneLaunch().catch(() => {
      window.location.assign("/?session=expired");
    });
    return;
  }

  // An EHR launch handle is generally short-lived/one-time-use. Do not replay
  // it or silently convert the patient-bound launch into a standalone session.
  window.location.assign("/?session=expired&ehr=1");
}

export function clearSmartSession(): void {
  sessionStorage.removeItem(STORAGE_KEY);
  sessionStorage.removeItem(TRANSACTION_KEY);
  sessionStorage.removeItem(CONTEXT_KEY);
  sessionStorage.removeItem(LOGOUT_STATE_KEY);
  notifySmartSessionChanged();
}
