import { getStoredLaunchContext, getStoredSmartTokens, handleSmartSessionExpired } from "./smartAuthorizationService";

export type FhirCoding = { system?: string; code?: string; display?: string };
export type FhirCodeableConcept = { text?: string; coding?: FhirCoding[] };
export type FhirQuantity = { value?: number; comparator?: string; unit?: string; code?: string; system?: string };
export type FhirReferenceRange = { low?: FhirQuantity; high?: FhirQuantity; text?: string; type?: FhirCodeableConcept };
export type FhirObservation = {
  resourceType: "Observation";
  id: string;
  status?: string;
  category?: FhirCodeableConcept[];
  code?: FhirCodeableConcept;
  effectiveDateTime?: string;
  effectivePeriod?: { start?: string; end?: string };
  issued?: string;
  valueQuantity?: FhirQuantity;
  valueString?: string;
  valueBoolean?: boolean;
  valueInteger?: number;
  valueCodeableConcept?: FhirCodeableConcept;
  interpretation?: FhirCodeableConcept[];
  performer?: Array<{ reference?: string; display?: string }>;
  referenceRange?: FhirReferenceRange[];
  component?: Array<{ code?: FhirCodeableConcept; valueQuantity?: FhirQuantity; valueString?: string; interpretation?: FhirCodeableConcept[]; referenceRange?: FhirReferenceRange[] }>;
};
export type FhirDiagnosticReport = {
  resourceType: "DiagnosticReport";
  id: string;
  status?: string;
  category?: FhirCodeableConcept[];
  code?: FhirCodeableConcept;
  effectiveDateTime?: string;
  effectivePeriod?: { start?: string; end?: string };
  issued?: string;
  performer?: Array<{ display?: string; reference?: string }>;
  resultsInterpreter?: Array<{ display?: string; reference?: string }>;
  specimen?: Array<{ display?: string; reference?: string }>;
  conclusion?: string;
  conclusionCode?: FhirCodeableConcept[];
  result?: Array<{ reference?: string; display?: string }>;
  presentedForm?: Array<{ contentType?: string; url?: string; title?: string; data?: string }>;
};
type Bundle<T> = {
  resourceType: "Bundle";
  total?: number;
  entry?: Array<{ resource?: T }>;
  link?: Array<{ relation?: string; url?: string }>;
};
export type FhirSearchResult<T> = { resources: T[]; total?: number; nextUrl?: string; selfUrl?: string };

const SELECTED_PATIENT_KEY = "AroVista.selected-patient-id";

export function setSelectedPatientId(patientId: string): void {
  sessionStorage.setItem(SELECTED_PATIENT_KEY, patientId);
}
export function getActivePatientId(): string | null {
  const context = getStoredLaunchContext();
  if (context?.launchMode === "ehr") {
    // An EHR launch is bound to the patient returned by the authorization
    // server. Never fall back to a patient selected in an earlier session.
    return context.patientId || null;
  }
  return context?.patientId || sessionStorage.getItem(SELECTED_PATIENT_KEY);
}

function accessToken(): string {
  const tokens = getStoredSmartTokens();
  if (!tokens?.access_token || tokens.token_type?.toLowerCase() !== "bearer") {
    throw new Error("Your SMART session is missing or expired. Start the SMART launch again.");
  }
  return tokens.access_token;
}
function getFhirUrl(pathOrUrl: string): URL {
  const context = getStoredLaunchContext();
  const baseUrl = context?.fhirBaseUrl;
  if (!baseUrl) throw new Error("The SMART launch context does not contain a FHIR server URL.");
  const base = new URL(`${baseUrl.replace(/\/+$/, "")}/`);
  const url = new URL(pathOrUrl, base);
  const basePath = base.pathname.replace(/\/$/, "");
  if (url.origin !== base.origin || !url.pathname.startsWith(`${basePath}/`)) {
    throw new Error("The FHIR server returned a link outside the configured FHIR base URL. The request was blocked.");
  }
  return url;
}
async function request<T>(url: URL): Promise<T> {
  const response = await fetch(url, {
    headers: { Accept: "application/fhir+json, application/json", Authorization: `Bearer ${accessToken()}` },
  });
  const body = await response.json().catch(() => null) as (T & { issue?: Array<{ diagnostics?: string }> }) | null;
  if (!response.ok) {
    const diagnostics = body && "issue" in body ? body.issue?.map((item) => item.diagnostics).filter(Boolean).join("; ") : "";
    if (response.status === 401) {
      handleSmartSessionExpired();
      throw new Error("Your SMART session expired. Redirecting to sign-in…");
    }
    if (response.status === 403) throw new Error("Access denied (403). Check that the SMART token includes permission to read this resource.");
    throw new Error(diagnostics || `FHIR request failed with HTTP ${response.status}.`);
  }
  if (!body || typeof body !== "object") throw new Error("The FHIR server returned an empty or invalid JSON response.");
  return body as T;
}
function parseBundle<T>(bundle: Bundle<T>): FhirSearchResult<T> {
  if (bundle.resourceType !== "Bundle") throw new Error("The FHIR search did not return a valid Bundle.");
  return {
    resources: (bundle.entry || []).map((entry) => entry.resource).filter((resource): resource is T => Boolean(resource)),
    total: bundle.total,
    nextUrl: bundle.link?.find((link) => link.relation === "next")?.url,
    selfUrl: bundle.link?.find((link) => link.relation === "self")?.url,
  };
}
async function search<T>(resourceType: string, patientId: string, params: Record<string, string>): Promise<FhirSearchResult<T>> {
  if (!patientId || /[/?#]/.test(patientId)) throw new Error("Select a valid patient before opening clinical records.");
  const url = getFhirUrl(resourceType);
  url.searchParams.set("patient", patientId);
  url.searchParams.set("_count", "100");
  Object.entries(params).forEach(([key, value]) => { if (value) url.searchParams.set(key, value); });
  const result = parseBundle(await request<Bundle<T>>(url));
  return { ...result, selfUrl: result.selfUrl || url.href };
}
export function searchObservations(
  patientId: string,
  category = "",
  query = "",
  sort = "-date",
): Promise<FhirSearchResult<FhirObservation>> {
  return search<FhirObservation>("Observation", patientId, {
    category,
    "code:text": query.trim(),
    _sort: sort,
    _count: "20",
  });
}
export function searchDiagnosticReports(patientId: string, status = "", query = "", sort = "-date"): Promise<FhirSearchResult<FhirDiagnosticReport>> {
  return search<FhirDiagnosticReport>("DiagnosticReport", patientId, { status, "code:text": query.trim(), _sort: sort, _count: "20" });
}
export async function loadClinicalNextPage<T>(nextUrl: string): Promise<FhirSearchResult<T>> {
  return parseBundle(await request<Bundle<T>>(getFhirUrl(nextUrl)));
}
export async function readObservationReferences(references: string[]): Promise<FhirObservation[]> {
  const unique = [...new Set(references)].filter((reference) => /^Observation\/[^/?#]+$/.test(reference));
  const results = await Promise.all(unique.map(async (reference) => {
    try { return await request<FhirObservation>(getFhirUrl(reference)); } catch { return null; }
  }));
  return results.filter((item): item is FhirObservation => item?.resourceType === "Observation");
}


export type FhirOrganization = {
  resourceType: "Organization"; id: string; name?: string; alias?: string[]; photo?: Array<{ contentType?: string; data?: string; url?: string; title?: string }>;
  telecom?: Array<{ system?: string; value?: string; use?: string }>;
  address?: Array<{ text?: string; line?: string[]; city?: string; state?: string; postalCode?: string; country?: string }>;
};
export type FhirPractitioner = {
  resourceType: "Practitioner"; id: string;
  name?: Array<{ text?: string; prefix?: string[]; given?: string[]; family?: string; suffix?: string[] }>;
  qualification?: Array<{ code?: FhirCodeableConcept; issuer?: { display?: string; reference?: string } }>;
  telecom?: Array<{ system?: string; value?: string }>;
};
export type FhirPractitionerRole = {
  resourceType: "PractitionerRole"; id: string;
  practitioner?: { reference?: string; display?: string };
  organization?: { reference?: string; display?: string };
  code?: FhirCodeableConcept[];
  specialty?: FhirCodeableConcept[];
  qualification?: Array<{ code?: FhirCodeableConcept }>;
};
export type FhirSpecimen = {
  resourceType: "Specimen"; id: string; type?: FhirCodeableConcept; identifier?: Array<{ system?: string; value?: string; type?: FhirCodeableConcept }>; accessionIdentifier?: { system?: string; value?: string };
  collection?: { collectedDateTime?: string; collectedPeriod?: { start?: string; end?: string }; collector?: { reference?: string; display?: string }; method?: FhirCodeableConcept; bodySite?: FhirCodeableConcept };
  receivedTime?: string;
};
export type FhirProvenance = {
  resourceType: "Provenance"; id: string; recorded?: string;
  activity?: FhirCodeableConcept;
  agent?: Array<{ type?: FhirCodeableConcept; who?: { reference?: string; display?: string }; onBehalfOf?: { reference?: string; display?: string } }>;
};

/** Reads a contained FHIR reference only when it is a relative resource reference. */
export async function readFhirReference<T>(reference?: string): Promise<T | null> {
  if (!reference || !/^(Organization|Practitioner|PractitionerRole|Specimen|Provenance)\/[^/?#]+$/.test(reference)) return null;
  try { return await request<T>(getFhirUrl(reference)); } catch { return null; }
}

/** Finds Provenance records that explicitly target a DiagnosticReport. */
export async function searchReportProvenance(reportId: string): Promise<FhirProvenance[]> {
  if (!reportId || /[/?#]/.test(reportId)) return [];
  try {
    const url = getFhirUrl("Provenance");
    url.searchParams.set("target", `DiagnosticReport/${reportId}`);
    url.searchParams.set("_count", "20");
    const result = parseBundle(await request<Bundle<FhirProvenance>>(url));
    return result.resources.filter((item) => item.resourceType === "Provenance");
  } catch { return []; }
}
