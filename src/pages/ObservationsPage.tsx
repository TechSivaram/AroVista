import { useCallback, useEffect, useState } from "react";
import { Activity, AlertCircle, CalendarDays, LoaderCircle, RefreshCw, Search } from "lucide-react";
import PageHeader from "../components/ui/PageHeader";
import ActivePatientContext from "../components/ui/ActivePatientContext";
import { getActivePatientId, loadClinicalNextPage, searchObservations, type FhirObservation } from "../services/fhirClinicalService";

function conceptText(concept?: { text?: string; coding?: Array<{ display?: string; code?: string }> }): string {
  return concept?.text || concept?.coding?.find((coding) => coding.display)?.display || concept?.coding?.find((coding) => coding.code)?.code || "";
}

function observationValue(item: FhirObservation): string {
  if (item.valueQuantity?.value !== undefined) {
    const quantity = item.valueQuantity;
    return [quantity.comparator, quantity.value, quantity.unit || quantity.code].filter((part) => part !== undefined && part !== "").join(" ");
  }
  if (item.valueString !== undefined) return item.valueString;
  if (item.valueInteger !== undefined) return String(item.valueInteger);
  if (item.valueBoolean !== undefined) return item.valueBoolean ? "Yes" : "No";
  if (item.valueCodeableConcept) return conceptText(item.valueCodeableConcept) || "Recorded";
  if (item.component?.length) {
    return item.component.map((component) => {
      const label = conceptText(component.code) || "Component";
      const value = component.valueQuantity?.value !== undefined
        ? [component.valueQuantity.value, component.valueQuantity.unit || component.valueQuantity.code].filter(Boolean).join(" ")
        : component.valueString || "Recorded";
      return `${label}: ${value}`;
    }).join(" · ");
  }
  return "No value recorded";
}

function formatDate(item: FhirObservation): string {
  const raw = item.effectiveDateTime || item.effectivePeriod?.start || item.issued;
  if (!raw) return "Date not recorded";
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? raw : parsed.toLocaleString(undefined, { dateStyle: "medium", ...(raw.includes("T") ? { timeStyle: "short" as const } : {}) });
}

export default function ObservationsPage() {
  const [patientId] = useState(() => getActivePatientId());
  const [items, setItems] = useState<FhirObservation[]>([]);
  const [total, setTotal] = useState<number | undefined>();
  const [nextUrl, setNextUrl] = useState<string | undefined>();
  const [pageUrls, setPageUrls] = useState<string[]>([]);
  const [pageIndex, setPageIndex] = useState(0);
  const [category, setCategory] = useState("");
  const [code, setCode] = useState("");
  const [sort, setSort] = useState("-date");
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (selectedCategory: string, selectedCode: string, selectedSort: string) => {
    if (!patientId) return;
    setLoading(true);
    setError(null);
    setItems([]);
    setNextUrl(undefined);
    setPageUrls([]);
    setPageIndex(0);
    try {
      const result = await searchObservations(patientId, selectedCategory, selectedCode.trim(), selectedSort);
      setItems(result.resources);
      setTotal(result.total);
      setNextUrl(result.nextUrl);
      setPageUrls(result.selfUrl ? [result.selfUrl] : []);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to retrieve observations from the FHIR server.");
    } finally {
      setLoading(false);
    }
  }, [patientId]);

  useEffect(() => { void load("", "", "-date"); }, [load]);

  async function goToPage(targetUrl: string, targetIndex: number, addToHistory = false) {
    if (loadingMore) return;
    setLoadingMore(true);
    setError(null);
    try {
      const result = await loadClinicalNextPage<FhirObservation>(targetUrl);
      setItems(result.resources);
      setNextUrl(result.nextUrl);
      setTotal(result.total ?? total);
      setPageIndex(targetIndex);
      if (addToHistory) {
        const currentUrl = result.selfUrl || targetUrl;
        setPageUrls((current) => [...current.slice(0, targetIndex), currentUrl]);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to load the requested observations page.");
    } finally {
      setLoadingMore(false);
    }
  }

  function loadNextPage() {
    if (nextUrl) void goToPage(nextUrl, pageIndex + 1, true);
  }

  function loadPreviousPage() {
    const previousUrl = pageUrls[pageIndex - 1];
    if (previousUrl) void goToPage(previousUrl, pageIndex - 1);
  }

  return (
    <>
      <PageHeader title="Observations" description="Vitals, laboratory values and other clinical observations for the active patient." />
      {!patientId ? (
        <div className="empty-state"><div className="empty-icon"><AlertCircle size={27} /></div><h2>No patient selected</h2><p>Select a patient from the Patient page before viewing clinical observations.</p></div>
      ) : (
        <>
          <ActivePatientContext patientId={patientId} />
          <form className="observation-filters" onSubmit={(event) => { event.preventDefault(); void load(category, code, sort); }}>
            <label><span>Search observation text</span><div className="observation-search-input"><Search size={16} /><input value={code} onChange={(event) => setCode(event.target.value)} placeholder="e.g. Glu, glucose, blood pressure" /></div></label>
            <label><span>Category</span><select value={category} onChange={(event) => { setCategory(event.target.value); void load(event.target.value, code, sort); }}><option value="">All categories</option><option value="vital-signs">Vital signs</option><option value="laboratory">Laboratory</option><option value="social-history">Social history</option><option value="exam">Exam</option><option value="imaging">Imaging</option><option value="procedure">Procedure</option></select></label>
            <label><span>Sort by date</span><select value={sort} onChange={(event) => { setSort(event.target.value); void load(category, code, event.target.value); }}><option value="-date">Newest first</option><option value="date">Oldest first</option></select></label>
            <button className="button button-primary" type="submit" disabled={loading}>Search</button>
            <button className="button button-secondary" type="button" onClick={() => void load(category, code, sort)} disabled={loading}><RefreshCw size={15} /> Refresh</button>
          </form>
          <section className="observation-results">
            <div className="observation-results-heading"><div><h2>Observation results</h2><p>{total === undefined ? `${items.length} loaded` : `${items.length} of ${total} loaded`} for the selected patient</p></div><span>FHIR Observation</span></div>
            {error && <div className="patient-error" role="alert"><strong>FHIR request failed:</strong> {error}</div>}
            {loading ? <div className="patient-loading"><LoaderCircle className="spin" size={20} /> Loading observations from FHIR server…</div> : items.length ? (
              <div className="observation-list">{items.map((item) => {
                const categoryText = item.category?.map(conceptText).filter(Boolean).join(", ") || "General";
                const interpretation = item.interpretation?.map(conceptText).filter(Boolean).join(", ");
                return <article className="observation-item" key={item.id}>
                  <div className="observation-item-icon"><Activity size={19} /></div>
                  <div className="observation-item-main"><h3>{conceptText(item.code) || "Unnamed observation"}</h3><div className="observation-item-date"><CalendarDays size={14} /> <strong>{formatDate(item)}</strong></div><div className="observation-item-meta"><span>{categoryText}</span><span>{item.status || "Status not recorded"}</span></div>{interpretation && <p className="observation-interpretation">Interpretation: {interpretation}</p>}{item.referenceRange?.length ? <p className="observation-reference">Reference: {item.referenceRange.map((range) => range.text || [range.low?.value, range.low?.unit, range.high?.value !== undefined ? "–" : "", range.high?.value, range.high?.unit].filter(Boolean).join(" ")).filter(Boolean).join("; ")}</p> : null}</div>
                  <strong className="observation-item-value">{observationValue(item)}</strong>
                </article>;
              })}</div>
            ) : !error && <div className="empty-state observation-empty"><div className="empty-icon"><Activity size={27} /></div><h2>No observations found</h2><p>The FHIR server returned no Observation resources for this patient and filter selection.</p></div>}
            {!loading && <div className="observation-pagination">
              <button className="button button-secondary" type="button" onClick={loadPreviousPage} disabled={loadingMore || pageIndex === 0 || !pageUrls[pageIndex - 1]}>‹ Previous</button>
              <span className="observation-page-status">{loadingMore ? "Loading page…" : `Page ${pageIndex + 1}${total !== undefined ? ` of ${Math.max(1, Math.ceil(total / 20))}` : ""} · ${items.length} shown`}</span>
              <button className="button button-secondary" type="button" onClick={loadNextPage} disabled={loadingMore || !nextUrl}>Next ›</button>
            </div>}
          </section>
        </>
      )}
    </>
  );
}
