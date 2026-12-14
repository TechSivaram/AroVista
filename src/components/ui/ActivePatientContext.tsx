import { useEffect, useState } from "react";
import { CalendarDays, LoaderCircle, UserRound } from "lucide-react";
import { getPatientDisplayName, readPatient, type FhirPatient } from "../../services/fhirPatientService";

type Props = { patientId: string };

function formatBirthDate(value?: string): string {
  if (!value) return "Date of birth not recorded";
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function calculateAge(value?: string): number | undefined {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const birth = new Date(`${value}T00:00:00`);
  if (Number.isNaN(birth.getTime())) return undefined;
  const today = new Date();
  let age = today.getFullYear() - birth.getFullYear();
  const beforeBirthday = today.getMonth() < birth.getMonth() ||
    (today.getMonth() === birth.getMonth() && today.getDate() < birth.getDate());
  if (beforeBirthday) age -= 1;
  return age >= 0 ? age : undefined;
}

export default function ActivePatientContext({ patientId }: Props) {
  const [patient, setPatient] = useState<FhirPatient | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setPatient(null);
    readPatient(patientId)
      .then((result) => { if (active) setPatient(result); })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : "Unable to load the active patient details.");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [patientId]);

  if (loading) return <section className="active-patient-context" aria-live="polite"><LoaderCircle className="spin" size={18} /><span>Loading selected patient…</span></section>;
  if (error || !patient) return <section className="active-patient-context active-patient-context-error" role="alert"><UserRound size={22} /><div><strong>Selected patient</strong><span>Patient/{patientId}</span><small>{error || "Patient details were not returned by the FHIR server."}</small></div></section>;

  const age = calculateAge(patient.birthDate);
  const identifier = patient.identifier?.find((item) => item.value)?.value;
  const demographics = [patient.gender, age !== undefined ? `${age} years` : undefined].filter(Boolean).join(" · ");

  return (
    <section className="active-patient-context" aria-label="Selected patient context">
      <div className="active-patient-avatar"><UserRound size={24} /></div>
      <div className="active-patient-main">
        <span className="active-patient-eyebrow">CURRENT PATIENT</span>
        <h2>{getPatientDisplayName(patient)}</h2>
        <div className="active-patient-demographics">
          <span>Patient/{patient.id}</span>
          {demographics && <><i aria-hidden="true">·</i><span>{demographics}</span></>}
          {patient.birthDate && <><i aria-hidden="true">·</i><span><CalendarDays size={13} /> DOB {formatBirthDate(patient.birthDate)}</span></>}
          {identifier && <><i aria-hidden="true">·</i><span>ID: {identifier}</span></>}
        </div>
      </div>
      <span className={`active-patient-status ${patient.active === false ? "inactive" : "active"}`}>{patient.active === false ? "Inactive" : "Active"}</span>
    </section>
  );
}
