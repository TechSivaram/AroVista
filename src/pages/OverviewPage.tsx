import { useEffect, useState } from "react";
import {
  Activity,
  ArrowUpRight,
  Database,
  FileText,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import {
  startStandaloneLaunch,
  getStoredSmartTokens,
} from "../services/smartAuthorizationService";
import { appConfig } from "../config/appConfig";
import PageHeader from "../components/ui/PageHeader";
import InfoCard from "../components/ui/InfoCard";
import { Link } from "react-router-dom";

export default function OverviewPage() {
  const [hasSmartSession, setHasSmartSession] = useState(() =>
    Boolean(getStoredSmartTokens()?.access_token),
  );
  const [launching, setLaunching] = useState(false);
  const [launchError, setLaunchError] = useState<string | null>(null);
  const sessionExpired = new URLSearchParams(window.location.search).get("session") === "expired";
  const ehrSessionExpired = new URLSearchParams(window.location.search).get("ehr") === "1";

  // Overview is rendered through React Router's Outlet. Refresh its own
  // session-derived UI when the SMART service announces login/logout changes;
  // do not rely on the parent shell rerendering the Outlet child.
  useEffect(() => {
    const refreshSession = () => {
      setHasSmartSession(Boolean(getStoredSmartTokens()?.access_token));
    };
    window.addEventListener("AroVista:smart-session-changed", refreshSession);
    window.addEventListener("pageshow", refreshSession);
    window.addEventListener("focus", refreshSession);
    return () => {
      window.removeEventListener(
        "AroVista:smart-session-changed",
        refreshSession,
      );
      window.removeEventListener("pageshow", refreshSession);
      window.removeEventListener("focus", refreshSession);
    };
  }, []);

  async function launchStandalone() {
    setLaunching(true);
    setLaunchError(null);
    try {
      await startStandaloneLaunch();
    } catch (error) {
      setLaunchError(
        error instanceof Error
          ? error.message
          : "Unable to start SMART standalone authorization.",
      );
      setLaunching(false);
    }
  }

  return (
    <>
      {sessionExpired && (
        <div className="launch-error" role="alert" style={{ marginBottom: 20 }}>
          Your SMART session has expired. {ehrSessionExpired
            ? "Please relaunch AroVista from your EHR, or start a new standalone sign-in below."
            : "Please sign in again to continue."}
        </div>
      )}
      <PageHeader
        title="Clinical overview"
        description="Connect through your EHR launch or start a standalone SMART session."
      />
      <div className="welcome-panel">
        <div className="welcome-copy">
          <div className="welcome-kicker">
            <ShieldCheck size={15} /> SMART APP FOUNDATION
          </div>
          <h2>Your clinical data, connected.</h2>
          <p>
            AroVista uses SMART authorization to access patient data through
            AroConnex, with permissions granted by the user's EHR.
          </p>
          {!hasSmartSession && (
            <div className="welcome-actions">
              <button
                className="button button-primary"
                onClick={launchStandalone}
                disabled={launching}
              >
                {launching ? "Connecting..." : "Launch standalone"}{" "}
                <ArrowUpRight size={16} />
              </button>
              <span className="muted-inline">
                Authorize access through your EHR
              </span>
            </div>
          )}
          {hasSmartSession && (
            <div className="welcome-actions">
              <span className="muted-inline">SMART session is active.</span>
            </div>
          )}
          {launchError && (
            <p className="launch-error" role="alert">
              {launchError}
            </p>
          )}
        </div>
        <div className="welcome-art" aria-hidden="true">
          <div className="art-ring ring-one" />
          <div className="art-ring ring-two" />
          <div className="art-center">
            <Activity size={38} />
          </div>
          <div className="art-chip chip-top">
            <UserRound size={16} /> Patient
          </div>
          <div className="art-chip chip-bottom">
            <Database size={16} /> FHIR R4
          </div>
        </div>
      </div>

      {hasSmartSession && (
        <>
          <div className="section-heading">
            <div>
              <h2>Application modules</h2>
              <p>Clinical views planned for this SMART application</p>
            </div>
          </div>
          <div className="card-grid">
            <InfoCard
              icon={UserRound}
              label="PATIENT"
              value="Patient context"
              detail="Demographics and encounter context"
            />
            <InfoCard
              icon={Activity}
              label="OBSERVATIONS"
              value="Clinical observations"
              detail="Vitals and laboratory results"
            />
            <InfoCard
              icon={FileText}
              label="REPORTS"
              value="Diagnostic reports"
              detail="Clinical and laboratory reports"
            />
          </div>

          <div className="config-strip">
            <div>
              <span className="config-label">SMART client ID</span>
              <code>{appConfig.clientId}</code>
            </div>
            <div>
              <span className="config-label">Redirect URI</span>
              <code>{appConfig.redirectUri}</code>
            </div>
          </div>
          <div className="footer-note">
            SMART standalone authorization ·{" "}
            <Link to="/patient">
              Explore patient module <ArrowUpRight size={13} />
            </Link>
          </div>
        </>
      )}
    </>
  );
}
