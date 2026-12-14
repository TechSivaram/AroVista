import { Fragment, useCallback, useEffect, useState } from "react";
import { AlertCircle, CalendarDays, FileText, LoaderCircle, RefreshCw, Search, UserRound, ClipboardList } from "lucide-react";
import PageHeader from "../components/ui/PageHeader";
import ActivePatientContext from "../components/ui/ActivePatientContext";
import Code39Barcode from "../components/ui/Code39Barcode";
import { getActivePatientId, loadClinicalNextPage, readObservationReferences, readFhirReference, searchReportProvenance, searchDiagnosticReports, type FhirDiagnosticReport, type FhirObservation, type FhirOrganization, type FhirPractitioner, type FhirPractitionerRole, type FhirSpecimen } from "../services/fhirClinicalService";
import { getPatientDisplayName, readPatient, type FhirPatient } from "../services/fhirPatientService";

function conceptText(concept?: { text?: string; coding?: Array<{ display?: string; code?: string }> }): string {
  return concept?.text || concept?.coding?.find((coding) => coding.display)?.display || concept?.coding?.find((coding) => coding.code)?.code || "";
}
function reportDate(report: FhirDiagnosticReport): string {
  const raw = report.effectiveDateTime || report.effectivePeriod?.start || report.issued;
  if (!raw) return "Date not recorded";
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? raw : parsed.toLocaleString(undefined, { dateStyle: "medium", ...(raw.includes("T") ? { timeStyle: "short" as const } : {}) });
}
function reportType(report: FhirDiagnosticReport): string {
  return report.category?.map(conceptText).filter(Boolean).join(" · ") || "Diagnostic report";
}
function statusClass(status?: string): string {
  return `report-status report-status-${(status || "unknown").toLowerCase().replace(/[^a-z0-9-]/g, "-")}`;
}

export default function ReportsPage() {
  const [patientId] = useState(() => getActivePatientId());
  const [reports, setReports] = useState<FhirDiagnosticReport[]>([]);
  const [total, setTotal] = useState<number | undefined>();
  const [nextUrl, setNextUrl] = useState<string | undefined>();
  const [pageUrls, setPageUrls] = useState<string[]>([]);
  const [pageIndex, setPageIndex] = useState(0);
  const [status, setStatus] = useState("");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("-date");
  const [loading, setLoading] = useState(false);
  const [loadingPage, setLoadingPage] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedReport, setSelectedReport] = useState<FhirDiagnosticReport | null>(null);
  const [patientDetails, setPatientDetails] = useState<FhirPatient | null>(null);
  const [patientDetailsError, setPatientDetailsError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (!patientId) return;
    readPatient(patientId)
      .then((patient) => { if (active) setPatientDetails(patient); })
      .catch((reason: unknown) => {
        if (active) setPatientDetailsError(reason instanceof Error ? reason.message : "Unable to load patient details.");
      });
    return () => { active = false; };
  }, [patientId]);
  const [detailObservations, setDetailObservations] = useState<FhirObservation[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [reportOrganization, setReportOrganization] = useState<FhirOrganization | null>(null);
  const [reportSpecimens, setReportSpecimens] = useState<FhirSpecimen[]>([]);
  const [technicianNames, setTechnicianNames] = useState<string[]>([]);
  const [reviewerNames, setReviewerNames] = useState<string[]>([]);
  const [authorizerNames, setAuthorizerNames] = useState<string[]>([]);
  const [authorizationRecordedAt, setAuthorizationRecordedAt] = useState<string>("");

  const load = useCallback(async (selectedStatus: string, selectedQuery: string, selectedSort: string) => {
    if (!patientId) return;
    setLoading(true); setError(null); setReports([]); setNextUrl(undefined); setPageUrls([]); setPageIndex(0);
    try {
      const result = await searchDiagnosticReports(patientId, selectedStatus, selectedQuery.trim(), selectedSort);
      setReports(result.resources); setTotal(result.total); setNextUrl(result.nextUrl); setPageUrls(result.selfUrl ? [result.selfUrl] : []);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to retrieve diagnostic reports from the FHIR server.");
    } finally { setLoading(false); }
  }, [patientId]);

  useEffect(() => { void load("", "", "-date"); }, [load]);

  async function openReport(report: FhirDiagnosticReport) {
    setSelectedReport(report);
    setDetailObservations([]);
    setDetailError(null);
    setReportOrganization(null); setReportSpecimens([]);
    setTechnicianNames([]); setReviewerNames([]); setAuthorizerNames([]); setAuthorizationRecordedAt("");
    setDetailLoading(true);
    try {
      const [observations, organizations, specimens, roles, practitioners, provenance] = await Promise.all([
        readObservationReferences((report.result || []).map((item) => item.reference || "").filter(Boolean)),
        Promise.all((report.performer || []).map((item) => readFhirReference<FhirOrganization>(item.reference))).then((items) => items.filter((item): item is FhirOrganization => Boolean(item))),
        Promise.all((report.specimen || []).map((item) => readFhirReference<FhirSpecimen>(item.reference))).then((items) => items.filter((item): item is FhirSpecimen => Boolean(item))),
        Promise.all((report.resultsInterpreter || []).map((item) => readFhirReference<FhirPractitionerRole>(item.reference))).then((items) => items.filter((item): item is FhirPractitionerRole => Boolean(item))),
        Promise.all((report.resultsInterpreter || []).map((item) => readFhirReference<FhirPractitioner>(item.reference))).then((items) => items.filter((item): item is FhirPractitioner => Boolean(item))),
        searchReportProvenance(report.id),
      ]);
      setDetailObservations(observations);
      setReportOrganization(organizations[0] || null);
      setReportSpecimens(specimens);
      const rolePractitioners = await Promise.all(roles.map((role) => readFhirReference<FhirPractitioner>(role.practitioner?.reference)));
      const nameOf = (person?: FhirPractitioner | null) => person?.name?.[0]?.text || [person?.name?.[0]?.prefix?.join(" "), person?.name?.[0]?.given?.join(" "), person?.name?.[0]?.family].filter(Boolean).join(" ");
      setReviewerNames([...practitioners.map(nameOf), ...rolePractitioners.map(nameOf)].filter(Boolean));
      const collectors = await Promise.all(specimens.map((specimen) => readFhirReference<FhirPractitioner>(specimen.collection?.collector?.reference)));
      const observationPerformers = await Promise.all(observations.flatMap((observation) => (observation.performer || []).map((item) => readFhirReference<FhirPractitioner>(item.reference))));
      setTechnicianNames([...collectors.map(nameOf), ...observationPerformers.map(nameOf)].filter(Boolean));
      const provenanceAgents = provenance.flatMap((item) => item.agent || []);
      const authorizationReferences = provenanceAgents
        .map((agent) => agent.who?.reference || agent.onBehalfOf?.reference)
        .filter((reference): reference is string => Boolean(reference));
      const authorizationResources = await Promise.all(authorizationReferences.map((reference) => readFhirReference<FhirPractitioner | FhirPractitionerRole | FhirOrganization>(reference)));
      const authorizationNames = provenanceAgents.map((agent, index) => {
        const resource = authorizationResources[index] as (FhirPractitioner | FhirPractitionerRole | FhirOrganization | null);
        if (agent.who?.display) return agent.who.display;
        if (resource && "name" in resource && typeof resource.name === "string") return resource.name;
        if (resource && "name" in resource && Array.isArray(resource.name)) {
          const person = resource as FhirPractitioner;
          const name = person.name?.[0];
          return name?.text || [name?.prefix?.join(" "), name?.given?.join(" "), name?.family].filter(Boolean).join(" ");
        }
        if (resource && "practitioner" in resource) return agent.who?.reference || "";
        return agent.who?.reference || agent.onBehalfOf?.display || agent.onBehalfOf?.reference || "";
      }).filter(Boolean);
      setAuthorizerNames([...new Set(authorizationNames)]);
      const recorded = provenance.map((item) => item.recorded).filter(Boolean).sort().at(-1);
      setAuthorizationRecordedAt(recorded ? new Date(recorded).toLocaleString() : "");
      if (!observations.length && report.result?.length) setDetailError("The report references could not be retrieved. Check Observation read permissions and references.");
    } catch (reason) {
      setDetailError(reason instanceof Error ? reason.message : "Unable to retrieve report details.");
    } finally { setDetailLoading(false); }
  }

  function resultValue(observation: FhirObservation): string {
    const q = observation.valueQuantity;
    if (q?.value !== undefined) return `${q.value} ${q.unit || q.code || ""}`.trim();
    if (observation.valueString !== undefined) return observation.valueString;
    if (observation.valueInteger !== undefined) return String(observation.valueInteger);
    if (observation.valueBoolean !== undefined) return observation.valueBoolean ? "Yes" : "No";
    return observation.valueCodeableConcept?.text || observation.valueCodeableConcept?.coding?.[0]?.display || "Result not recorded";
  }
  type ReferenceRangeDisplay = { value: string; note?: string };
  function formatReferenceRanges(ranges: FhirObservation["referenceRange"]): ReferenceRangeDisplay[] {
    return (ranges || []).map((range) => {
      const low = range.low?.value;
      const high = range.high?.value;
      const unit = range.low?.unit || range.low?.code || range.high?.unit || range.high?.code || "";
      let value = "";
      if (low !== undefined && high !== undefined) value = `${range.low?.comparator || ""}${low}–${range.high?.comparator || ""}${high} ${unit}`.trim();
      else if (low !== undefined) value = `${range.low?.comparator || "≥"} ${low} ${unit}`.trim();
      else if (high !== undefined) value = `${range.high?.comparator || "≤"} ${high} ${unit}`.trim();
      // If numeric bounds are unavailable, retain the supplied text as the primary value.
      else value = range.text || "";
      // When numeric bounds exist, keep the FHIR text as a separate explanatory note.
      const note = low !== undefined || high !== undefined ? range.text?.trim() : undefined;
      return { value, note: note || undefined };
    }).filter((item) => item.value || item.note);
  }
  function referenceRange(observation: FhirObservation): ReferenceRangeDisplay[] {
    const direct = formatReferenceRanges(observation.referenceRange);
    const components = (observation.component || []).flatMap((component) => {
      const name = conceptText(component.code);
      return formatReferenceRanges(component.referenceRange).map((range) => ({
        value: `${name ? `${name}: ` : ""}${range.value}`,
        note: range.note,
      }));
    });
    return [...direct, ...components];
  }
  function observationName(observation: FhirObservation): string {
    return observation.code?.text || observation.code?.coding?.find((coding) => coding.display)?.display || observation.code?.coding?.[0]?.code || "Laboratory result";
  }

  async function goToPage(url: string, targetIndex: number, addHistory = false) {
    if (loadingPage) return;
    setLoadingPage(true); setError(null);
    try {
      const result = await loadClinicalNextPage<FhirDiagnosticReport>(url);
      setReports(result.resources); setNextUrl(result.nextUrl); setTotal(result.total ?? total); setPageIndex(targetIndex);
      if (addHistory) setPageUrls((current) => [...current.slice(0, targetIndex), result.selfUrl || url]);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to load the requested reports page."); }
    finally { setLoadingPage(false); }
  }

  return <>
    <PageHeader title="Diagnostic reports" description="Formal laboratory, imaging and diagnostic reports for the active patient." />
    {!patientId ? <div className="empty-state"><div className="empty-icon"><AlertCircle size={27} /></div><h2>No patient selected</h2><p>Select a patient from the Patient page before viewing diagnostic reports.</p></div> : <>
      <ActivePatientContext patientId={patientId} />
      <form className="report-filters" onSubmit={(event) => { event.preventDefault(); void load(status, query, sort); }}>
        <label><span>Find a report</span><div className="report-search"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="e.g. CBC, lipid profile, ECG" /></div></label>
        <label><span>Report status</span><select value={status} onChange={(event) => { setStatus(event.target.value); void load(event.target.value, query, sort); }}><option value="">All statuses</option><option value="final">Final</option><option value="preliminary">Preliminary</option><option value="amended">Amended</option><option value="corrected">Corrected</option><option value="registered">Registered</option></select></label>
        <label><span>Report date</span><select value={sort} onChange={(event) => { setSort(event.target.value); void load(status, query, event.target.value); }}><option value="-date">Newest first</option><option value="date">Oldest first</option></select></label>
        <button className="button button-primary" type="submit" disabled={loading}>Search reports</button>
        <button className="button button-secondary" type="button" onClick={() => void load(status, query, sort)} disabled={loading}><RefreshCw size={15} /> Refresh</button>
      </form>
      <section className="report-workspace">
        <div className="report-heading"><div><span className="report-eyebrow">PATIENT RECORDS</span><h2>Diagnostic report library</h2><p>{total === undefined ? `${reports.length} reports loaded` : `${reports.length} of ${total} reports on this page`} · Formal diagnostic documents</p></div><div className="report-heading-icon"><ClipboardList size={25}/></div></div>
        {error && <div className="patient-error" role="alert"><strong>FHIR request failed:</strong> {error}</div>}
        {loading ? <div className="patient-loading"><LoaderCircle className="spin" size={20}/> Retrieving diagnostic reports…</div> : reports.length ? <div className="report-list">{reports.map((report) => {
          const title = conceptText(report.code) || "Untitled diagnostic report";
          const performer = report.performer?.map((person) => person.display || person.reference).filter(Boolean).join(", ");
          const resultCount = report.result?.length || 0;
          return <article className="report-card" key={report.id}>
            <div className="report-card-icon"><FileText size={21}/></div>
            <div className="report-card-content">
              <div className="report-card-top"><div><span className="report-kind">{reportType(report)}</span><h3>{title}</h3></div><div className="report-card-actions"><button className="report-open-button" type="button" onClick={() => void openReport(report)}><FileText size={13} strokeWidth={2.4}/>Open report <span aria-hidden="true">→</span></button><span className={statusClass(report.status)}>{report.status || "Status unknown"}</span></div></div>
              <div className="report-card-details"><span><CalendarDays size={14}/>{reportDate(report)}</span>{performer && <span><UserRound size={14}/>{performer}</span>}<span><ClipboardList size={14}/>{resultCount} linked result{resultCount === 1 ? "" : "s"}</span></div>
              {report.conclusion && <div className="report-conclusion"><strong>Clinical conclusion</strong><p>{report.conclusion}</p></div>}
              {report.result?.length ? <div className="report-linked-results"><strong>Associated observations</strong><div>{report.result.map((result, index) => <span key={`${result.reference || result.display || "result"}-${index}`}>{result.display || result.reference || "Observation result"}</span>)}</div></div> : <p className="report-no-results">No linked Observation results supplied with this report.</p>}
              <span className="report-resource-id">DiagnosticReport/{report.id}</span>
            </div>
          </article>;
        })}</div> : !error && <div className="report-empty"><div className="report-empty-icon"><FileText size={28}/></div><h3>No diagnostic reports found</h3><p>The FHIR server returned no DiagnosticReport resources for this patient and filter selection.</p><span>Reports are separate clinical documents; individual measurements appear in Observations.</span></div>}
        {selectedReport && <div className="report-detail-backdrop" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) setSelectedReport(null); }}>
          <section className="report-print-sheet" role="dialog" aria-modal="true" aria-label="Diagnostic report details">
            <div className="report-detail-toolbar"><button className="button button-secondary" type="button" onClick={() => setSelectedReport(null)}>← Back to reports</button><button className="button button-primary" type="button" onClick={() => window.print()}>Print / Save as PDF</button></div>
            <div className="lab-report-brandbar">
              {reportOrganization?.photo?.[0]?.data && reportOrganization.photo[0].contentType ? <img className="lab-report-logo" src={`data:${reportOrganization.photo[0].contentType};base64,${reportOrganization.photo[0].data}`} alt={`${reportOrganization.name || "Laboratory"} logo`} /> : reportOrganization?.photo?.[0]?.url ? <img className="lab-report-logo" src={reportOrganization.photo[0].url} alt={`${reportOrganization.name || "Laboratory"} logo`} /> : <div className="lab-report-mark"><FileText size={27}/></div>}
              <div className="lab-report-brand"><strong>{reportOrganization?.name || selectedReport.performer?.map((person) => person.display || person.reference).filter(Boolean).join(" · ") || "PERFORMING LABORATORY"}</strong><span>Clinical laboratory · Diagnostic report</span><small>{reportOrganization?.address?.map((address) => address.text || [...(address.line || []), address.city, address.state, address.postalCode, address.country].filter(Boolean).join(", ")).filter(Boolean).join(" · ") || "Laboratory address not supplied"}</small></div>
              <div className="lab-report-brand-contact"><strong>AROVISTA</strong><span>SMART on FHIR</span><span>{reportOrganization?.telecom?.map((item) => item.value).filter(Boolean).join(" · ") || "Laboratory contact not supplied"}</span></div>
            </div>
            <div className="lab-report-ribbon"><span>CLINICAL DIAGNOSTIC REPORT</span><span>{selectedReport.status || "Status not recorded"}</span></div>
            <header className="print-report-header"><div><span className="report-eyebrow">LABORATORY REPORT</span><h1>{conceptText(selectedReport.code) || "Diagnostic Report"}</h1><p>{reportType(selectedReport)}</p></div><span className={statusClass(selectedReport.status)}>{selectedReport.status || "Status unknown"}</span></header>
            <div className="lab-report-patient-grid">
              <section><small>Patient name</small><strong>{patientDetails ? getPatientDisplayName(patientDetails) : patientDetailsError ? "Patient details unavailable" : "Loading patient…"}</strong><span>Patient ID: {patientDetails?.identifier?.[0]?.value || patientDetails?.id || patientId}</span><span>Age / Sex: {patientDetails?.birthDate ? `${Math.max(0, Math.floor((Date.now() - new Date(`${patientDetails.birthDate}T00:00:00`).getTime()) / 31557600000))} years` : "Age not recorded"} / {patientDetails?.gender || "Not recorded"}</span><span>DOB: {patientDetails?.birthDate || "Not recorded"}</span></section>
              <section><small>Sample / report details</small><strong>{reportSpecimens.map((item) => conceptText(item.type)).filter(Boolean).join(", ") || selectedReport.specimen?.map((item) => item.display || item.reference).filter(Boolean).join(", ") || "Sample details not supplied"}</strong><span>Report date: {reportDate(selectedReport)}</span><span>Collected: {reportSpecimens.map((item) => item.collection?.collectedDateTime || item.collection?.collectedPeriod?.start).filter(Boolean).map((value) => new Date(value as string).toLocaleString()).join(", ") || "Not supplied"}</span><span>Collection method: {reportSpecimens.map((item) => conceptText(item.collection?.method)).filter(Boolean).join(", ") || "Not supplied"}</span><span>Reported / issued: {selectedReport.issued ? new Date(selectedReport.issued).toLocaleString() : "Not recorded"}</span></section>
              <section><small>Report identification</small><strong>{selectedReport.id}</strong><span>Status: {selectedReport.status || "Not recorded"}</span><span>Category: {reportType(selectedReport)}</span><span>FHIR resource: DiagnosticReport</span></section>
            </div>
            {patientDetailsError && <p className="print-report-note">Patient demographics could not be retrieved: {patientDetailsError}</p>}
            {(reportSpecimens.some((item) => item.identifier?.some((identifier) => identifier.value) || item.accessionIdentifier?.value) || selectedReport.id) && <section className="report-code-strip">
              <Code39Barcode label="REPORT ID" value={selectedReport.id} />
              {reportSpecimens.map((specimen) => <Fragment key={specimen.id}>
                {specimen.identifier?.filter((identifier) => identifier.value).map((identifier, index) => <Code39Barcode key={`${specimen.id}-id-${index}`} label="SPECIMEN ID" value={identifier.value!} />)}
                {specimen.accessionIdentifier?.value && <Code39Barcode key={`${specimen.id}-accession`} label="ACCESSION NUMBER" value={specimen.accessionIdentifier.value} />}
              </Fragment>)}
            </section>}
            <div className="lab-report-section-heading"><span>01</span><h2>Laboratory / Diagnostic Results</h2></div>
            {detailLoading ? <p>Loading linked clinical results…</p> : detailObservations.length ? <div className="print-report-table-wrap"><table className="print-report-table"><thead><tr><th>Investigation</th><th>Result</th><th>Reference range</th><th>Status</th></tr></thead><tbody>{detailObservations.map((observation) => <tr key={observation.id}><td>{observationName(observation)}</td><td>{resultValue(observation)}</td><td>{referenceRange(observation).length ? referenceRange(observation).map((range, index) => <div className="report-reference-range" key={`${observation.id}-range-${index}`}><span>{range.value || "Not provided"}</span>{range.note && <small className="report-reference-range-note">Note: {range.note}</small>}</div>) : "Not provided"}</td><td>{observation.interpretation?.map(conceptText).filter(Boolean).join(", ") || observation.status || "—"}</td></tr>)}</tbody></table></div> : <p className="print-report-note">{detailError || (selectedReport.result?.length ? "No linked Observation details are available." : "This DiagnosticReport does not contain linked Observation results.")}</p>}
            {selectedReport.conclusion && <section className="print-report-conclusion"><h2>Interpretation / Clinical conclusion</h2><p>{selectedReport.conclusion}</p></section>}
            {selectedReport.conclusionCode?.length ? <p><strong>Conclusion codes:</strong> {selectedReport.conclusionCode.map(conceptText).filter(Boolean).join("; ")}</p> : null}
            <section className="lab-report-signoff"><div><small>Laboratory technician / performer</small><strong>{technicianNames.join(", ") || "Not identified in source data"}</strong><span>From Specimen.collection.collector or Observation.performer, when supplied.</span><div className="report-signature-area"><span>Signature</span><i /><span>Date</span><i /></div></div><div><small>Reviewed by</small><strong>{reviewerNames.join(", ") || selectedReport.resultsInterpreter?.map((person) => person.display || person.reference).filter(Boolean).join(", ") || "Not identified in source data"}</strong><span>Resolved from DiagnosticReport.resultsInterpreter and PractitionerRole.</span><div className="report-signature-area"><span>Signature</span><i /><span>Date</span><i /></div></div><div><small>Authorized / recorded by</small><strong>{authorizerNames.join(", ") || "Not identified in source data"}</strong><span>Authorization record: {authorizerNames.length ? "FHIR Provenance agent identified." : "Not supplied in FHIR Provenance data."}</span>{authorizationRecordedAt && <span>Recorded: {authorizationRecordedAt}</span>}<div className="report-signature-area"><span>Signature / stamp</span><i /><span>Date</span><i /></div></div></section>
            {selectedReport.presentedForm?.length ? <section className="print-report-attachments"><h2>Original report attachments</h2>{selectedReport.presentedForm.map((file, index) => <p key={index}>{file.title || "Attached report"} {file.contentType ? `(${file.contentType})` : ""} {file.url ? <a href={file.url} target="_blank" rel="noreferrer">Open attachment</a> : file.data ? "Embedded attachment supplied" : ""}</p>)}</section> : null}
            <footer className="print-report-footer"><span>Generated by AroVista from FHIR DiagnosticReport and linked Observation resources.</span><span>Report ID: {selectedReport.id} · Page numbering supplied by the PDF viewer.</span><small>Missing values are marked as not provided. No clinical results, signatures or personnel identities have been inferred.</small></footer>
          </section>
        </div>}
        {!loading && <div className="observation-pagination report-pagination"><button className="button button-secondary" type="button" onClick={() => { const previous = pageUrls[pageIndex - 1]; if (previous) void goToPage(previous, pageIndex - 1); }} disabled={loadingPage || pageIndex === 0 || !pageUrls[pageIndex - 1]}>‹ Previous</button><span className="observation-page-status">{loadingPage ? "Loading page…" : `Page ${pageIndex + 1}${total !== undefined ? ` of ${Math.max(1, Math.ceil(total / 20))}` : ""} · ${reports.length} reports`}</span><button className="button button-secondary" type="button" onClick={() => { if (nextUrl) void goToPage(nextUrl, pageIndex + 1, true); }} disabled={loadingPage || !nextUrl}>Next ›</button></div>}
      </section>
    </>}
  </>;
}
