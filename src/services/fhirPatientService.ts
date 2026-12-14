import { appConfig } from "../config/appConfig";
import { getStoredLaunchContext, getStoredSmartTokens, handleSmartSessionExpired } from "./smartAuthorizationService";

export type FhirHumanName = {
  text?: string;
  given?: string[];
  family?: string;
  prefix?: string[];
  suffix?: string[];
};

export type FhirPatient = {
  resourceType: "Patient";
  id: string;
  active?: boolean;
  name?: FhirHumanName[];
  gender?: string;
  birthDate?: string;
  identifier?: Array<{ system?: string; value?: string; type?: { text?: string } }>;
  telecom?: Array<{ system?: string; value?: string; use?: string }>;
  address?: Array<{ text?: string; line?: string[]; city?: string; state?: string; postalCode?: string; country?: string }>;
};

type FhirBundle = {
  resourceType: "Bundle";
  type?: string;
  total?: number;
  entry?: Array<{ resource?: FhirPatient }>;
  link?: Array<{ relation?: string; url?: string }>;
};

export type PatientSearchPage = {
  patients: FhirPatient[];
  total?: number;
  nextUrl?: string;
};

function getAccessToken(): string {
  const token = getStoredSmartTokens();
  if (!token?.access_token || token.token_type?.toLowerCase() !== "bearer") {
    throw new Error("Your SMART session is missing or expired. Start the standalone launch again.");
  }
  return token.access_token;
}

function fhirUrl(pathOrUrl: string): URL {
  const launchContext = getStoredLaunchContext();
  const configuredBaseUrl = launchContext?.fhirBaseUrl || appConfig.fhirBaseUrl;
  const base = new URL(`${configuredBaseUrl.replace(/\/+$/, "")}/`);
  const url = new URL(pathOrUrl, base);
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname.replace(/\/$/, "") + "/")) {
    throw new Error("The FHIR server returned a link outside the configured FHIR base URL. The request was blocked.");
  }
  return url;
}

async function requestFhir<T>(url: URL): Promise<T> {
  const response = await fetch(url, {
    method: "GET",
    headers: {
      Accept: "application/fhir+json, application/json",
      Authorization: `Bearer ${getAccessToken()}`,
    },
  });

  const body = await response.json().catch(() => null) as (T & { issue?: Array<{ diagnostics?: string }> }) | null;
  if (!response.ok) {
    const diagnostics = body && "issue" in body
      ? body.issue?.map((issue) => issue.diagnostics).filter(Boolean).join("; ")
      : "";
    if (response.status === 401) {
      handleSmartSessionExpired();
      throw new Error("Your SMART session expired. Redirecting to sign-in…");
    }
    if (response.status === 403) {
      const grantedScopes = getStoredSmartTokens()?.scope || "not returned by the token endpoint";
      const detail = diagnostics ? ` Server details: ${diagnostics}` : "";
      throw new Error(`Access denied (403) while requesting ${url.pathname}. Verify that the issued SMART token grants Patient read/search access and that the FHIR server accepts this token. Granted scopes: ${grantedScopes}.${detail}`);
    }
    throw new Error(diagnostics || `FHIR request failed with HTTP ${response.status}.`);
  }
  if (!body || typeof body !== "object") throw new Error("The FHIR server returned an empty or invalid JSON response.");
  return body as T;
}

function parsePatientBundle(bundle: FhirBundle): PatientSearchPage {
  if (bundle.resourceType !== "Bundle" || !Array.isArray(bundle.entry)) {
    throw new Error("The FHIR Patient search did not return a valid Bundle.");
  }
  const patients = bundle.entry
    .map((entry) => entry.resource)
    .filter((resource): resource is FhirPatient => resource?.resourceType === "Patient" && Boolean(resource.id));
  return {
    patients,
    total: bundle.total,
    nextUrl: bundle.link?.find((link) => link.relation === "next")?.url,
  };
}

export async function searchPatients(search: string | URLSearchParams = ""): Promise<PatientSearchPage> {
  const url = fhirUrl("Patient");
  url.searchParams.set("_count", "30");
  url.searchParams.set("_sort", "name");

  // Accept standard FHIR search parameters, including modifiers such as
  // name:contains, as supplied in a URL like:
  // /Patient?name:contains=Maya&gender=female
  const params = typeof search === "string"
    ? new URLSearchParams(search.trim() ? { "name:contains": search.trim() } : {})
    : search;

  params.forEach((value, key) => {
    if (key && value.trim() && key !== "_count" && key !== "_sort" && key !== "_include" && key !== "_revinclude") {
      url.searchParams.set(key, value.trim());
    }
  });

  return parsePatientBundle(await requestFhir<FhirBundle>(url));
}

export async function loadMorePatients(nextUrl: string): Promise<PatientSearchPage> {
  return parsePatientBundle(await requestFhir<FhirBundle>(fhirUrl(nextUrl)));
}

export async function readPatient(patientId: string): Promise<FhirPatient> {
  if (!patientId.trim() || patientId.length > 256 || /[/?#]/.test(patientId)) {
    throw new Error("The patient ID is invalid.");
  }
  const patient = await requestFhir<FhirPatient>(fhirUrl(`Patient/${encodeURIComponent(patientId)}`));
  if (patient.resourceType !== "Patient" || patient.id !== patientId) {
    throw new Error("The FHIR server returned a Patient resource that does not match the requested ID.");
  }
  return patient;
}

export function getPatientDisplayName(patient: FhirPatient): string {
  const name = patient.name?.[0];
  if (!name) return `Patient ${patient.id}`;
  return name.text || [name.prefix?.join(" "), name.given?.join(" "), name.family, name.suffix?.join(" ")]
    .filter(Boolean).join(" ") || `Patient ${patient.id}`;
}
