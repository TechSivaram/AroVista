import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, CalendarDays, ChevronDown, LoaderCircle, Search, UserRound } from "lucide-react";
import PageHeader from "../components/ui/PageHeader";
import { getStoredLaunchContext } from "../services/smartAuthorizationService";
import { setSelectedPatientId } from "../services/fhirClinicalService";
import {
  getPatientDisplayName,
  loadMorePatients,
  readPatient,
  searchPatients,
  type FhirPatient,
} from "../services/fhirPatientService";

function formatDate(value?: string): string {
  if (!value) return "Not recorded";
  const parsed = new Date(`${value}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function PatientSummary({ patient }: { patient: FhirPatient }) {
  const identifier = patient.identifier?.find((item) => item.value)?.value;
  const address = patient.address?.[0];
  const addressText = address?.text || [address?.line?.join(", "), address?.city, address?.state, address?.postalCode, address?.country]
    .filter(Boolean).join(", ");
  const contact = patient.telecom?.find((item) => item.system === "phone")?.value
    || patient.telecom?.find((item) => item.system === "email")?.value;

  return (
    <section className="patient-detail-panel">
      <div className="patient-detail-heading">
        <div className="patient-avatar"><UserRound size={27} /></div>
        <div><span className="eyebrow">PATIENT RECORD</span><h2>{getPatientDisplayName(patient)}</h2><p>FHIR Patient/{patient.id}</p></div>
        <span className={`patient-status ${patient.active === false ? "inactive" : "active"}`}>{patient.active === false ? "Inactive" : "Active / unspecified"}</span>
      </div>
      <div className="patient-facts">
        <div><span>Patient ID</span><strong>{patient.id}</strong></div>
        <div><span>Date of birth</span><strong><CalendarDays size={14} /> {formatDate(patient.birthDate)}</strong></div>
        <div><span>Gender</span><strong>{patient.gender || "Not recorded"}</strong></div>
        <div><span>Identifier</span><strong>{identifier || "Not recorded"}</strong></div>
        <div><span>Contact</span><strong>{contact || "Not recorded"}</strong></div>
        <div><span>Address</span><strong>{addressText || "Not recorded"}</strong></div>
      </div>
    </section>
  );
}

export default function PatientPage() {
  const { patientId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const launchContext = useMemo(() => getStoredLaunchContext(), []);
  const isEhrLaunch = launchContext?.launchMode === "ehr";
  const [patient, setPatient] = useState<FhirPatient | null>(null);
  const [patients, setPatients] = useState<FhirPatient[]>([]);
  const [nextUrl, setNextUrl] = useState<string | undefined>();
  const [total, setTotal] = useState<number | undefined>();
  const [query, setQuery] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get("name:contains") || params.get("name") || "";
  });
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadList = useCallback(async (search: string | URLSearchParams) => {
    setLoading(true);
    setError(null);
    setPatient(null);
    try {
      const result = await searchPatients(search);
      setPatients(result.patients);
      setTotal(result.total);
      setNextUrl(result.nextUrl);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to retrieve patients from the FHIR server.");
      setPatients([]);
      setNextUrl(undefined);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (patientId) {
      setSelectedPatientId(patientId);
      setLoading(true);
      setError(null);
      readPatient(patientId)
        .then(setPatient)
        .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Unable to retrieve this patient."))
        .finally(() => setLoading(false));
      return;
    }
    if (isEhrLaunch) {
      if (launchContext.patientId) {
        navigate(`/patient/${encodeURIComponent(launchContext.patientId)}`, { replace: true });
      }
      // An EHR launch is not a standalone patient-picker session. If the
      // authorization server did not return a patient claim, stop here rather
      // than issuing an unauthorized Patient search that commonly returns 403.
      return;
    }
    const searchParams = new URLSearchParams(location.search);
    setQuery(searchParams.get("name:contains") || searchParams.get("name") || "");
    void loadList(searchParams);
  }, [patientId, isEhrLaunch, launchContext, navigate, loadList, location.search]);

  async function submitSearch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const searchParams = new URLSearchParams(location.search);
    searchParams.delete("name");
    searchParams.set("name:contains", query.trim());
    await loadList(searchParams);
    navigate({ pathname: location.pathname, search: searchParams.toString() }, { replace: true });
  }

  async function showMore() {
    if (!nextUrl || loadingMore) return;
    setLoadingMore(true);
    setError(null);
    try {
      const result = await loadMorePatients(nextUrl);
      setPatients((current) => [...current, ...result.patients]);
      setNextUrl(result.nextUrl);
      setTotal(result.total ?? total);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to load more patients.");
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <>
      <PageHeader title={patient ? "Patient details" : patientId ? "Patient details" : "Select a patient"}
        description={patient ? "Demographics retrieved from the authorized FHIR Patient resource." : "Search and select a patient that your SMART session is authorized to access."} />

      {isEhrLaunch && !launchContext?.patientId && !patientId && (
        <div className="patient-error" role="alert">The EHR launch completed without a patient context. Restart the launch from an EHR patient record; this launch will not show the standalone patient list.</div>
      )}
      {error && <div className="patient-error" role="alert">{error}</div>}
      {loading && <div className="patient-loading" role="status"><LoaderCircle className="spin" size={20} /> {patientId ? "Loading patient record…" : "Loading patients…"}</div>}

      {patient && !loading && (
        <>
          {!isEhrLaunch && <button className="button button-secondary patient-back" onClick={() => { setPatient(null); navigate("/patient"); }}><ArrowLeft size={15} /> Back to patient list</button>}
          <PatientSummary patient={patient} />
        </>
      )}

      {!patientId && !isEhrLaunch && !loading && (
        <>
          <form className="patient-search" onSubmit={submitSearch}>
            <Search size={18} />
            <input aria-label="Search patients" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search by patient name" />
            <button className="button button-primary" type="submit">Search</button>
          </form>
          <div className="patient-list-heading"><div><h2>Patients</h2><p>{total === undefined ? `${patients.length} loaded` : `${total} matching patient${total === 1 ? "" : "s"}`}</p></div></div>
          {patients.length > 0 ? (
            <div className="patient-list">
              {patients.map((item) => (
                <button className="patient-list-item" key={item.id} onClick={() => navigate(`/patient/${encodeURIComponent(item.id)}`)}>
                  <span className="patient-list-avatar"><UserRound size={19} /></span>
                  <span className="patient-list-main"><strong>{getPatientDisplayName(item)}</strong><small>Patient ID: {item.id}</small></span>
                  <span className="patient-list-meta">{item.gender || "Gender not recorded"} · {item.birthDate ? formatDate(item.birthDate) : "DOB not recorded"}</span>
                  <ChevronDown className="patient-list-chevron" size={17} />
                </button>
              ))}
            </div>
          ) : (
            <div className="empty-state patient-empty"><div className="empty-icon"><UserRound size={27} /></div><h2>{error ? "Patient list unavailable" : "No patients found"}</h2><p>{error ? "Check the SMART Patient read/search permission and the FHIR server response." : "Try a different search, or check whether this user has access to Patient resources."}</p></div>
          )}
          {nextUrl && <div className="patient-more"><button className="button button-secondary" onClick={showMore} disabled={loadingMore}>{loadingMore ? "Loading…" : "Load more patients"}</button></div>}
        </>
      )}
    </>
  );
}
