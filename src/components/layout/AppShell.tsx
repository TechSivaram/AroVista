import {
  Activity,
  FileText,
  LayoutDashboard,
  UserRound,
  ShieldCheck,
  LogOut,
  Settings,
} from "lucide-react";
import { useEffect, useState } from "react";
import { NavLink, Outlet, Navigate, useLocation } from "react-router-dom";
import {
  getStoredLaunchContext,
  getStoredSmartTokens,
  logoutStandaloneSmartSession,
  completeStandaloneLogoutFromRedirect,
} from "../../services/smartAuthorizationService";

const navigation = [
  { to: "/", label: "Overview", icon: LayoutDashboard, end: true },
  { to: "/patient", label: "Patient", icon: UserRound },
  { to: "/observations", label: "Observations", icon: Activity },
  { to: "/reports", label: "Reports", icon: FileText },
];

const SMART_SESSION_CHANGED_EVENT = "AroVista:smart-session-changed";

export default function AppShell() {
  // sessionStorage changes made by the OAuth callback do not emit a browser
  // storage event in the same tab. Subscribe to an app-level event so the
  // shell re-evaluates the session as soon as token exchange completes.
  const [, setSessionVersion] = useState(0);

  useEffect(() => {
    const refreshSessionState = () =>
      setSessionVersion((version) => version + 1);
    window.addEventListener(SMART_SESSION_CHANGED_EVENT, refreshSessionState);
    window.addEventListener("pageshow", refreshSessionState);

    // TSCloak returns to the registered post-logout URI with the state value.
    // Subscribe first so clearing the verified session immediately refreshes
    // the shell and removes the Logout button without requiring a reload.
    completeStandaloneLogoutFromRedirect();
    return () => {
      window.removeEventListener(
        SMART_SESSION_CHANGED_EVENT,
        refreshSessionState,
      );
      window.removeEventListener("pageshow", refreshSessionState);
    };
  }, []);

  const launchContext = getStoredLaunchContext();
  const hasSmartSession = Boolean(getStoredSmartTokens()?.access_token);
  const location = useLocation();
  const clinicalPaths = ["/patient", "/observations", "/reports"];
  const isProtectedClinicalRoute = clinicalPaths.some(
    (path) =>
      location.pathname === path || location.pathname.startsWith(`${path}/`),
  );
  const showStandaloneLogout =
    hasSmartSession && launchContext?.launchMode === "standalone";

  async function handleLogout() {
    try {
      await logoutStandaloneSmartSession();
    } catch (error) {
      window.alert(
        error instanceof Error
          ? error.message
          : "Unable to complete OpenID Connect logout.",
      );
    }
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark"><img src="/arovista-app-icon.webp" alt="" /></div>
          <div className="brand-copy"><strong>AroVista</strong><span>SMART on FHIR</span></div>
        </div>
        <div className="nav-label">WORKSPACE</div>
        <nav className="nav-list" aria-label="Main navigation">
          {navigation
            .filter(({ to }) => to === "/" || hasSmartSession)
            .map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) =>
                  `nav-link${isActive ? " active" : ""}`
                }
              >
                <Icon size={18} strokeWidth={1.8} />
                <span>{label}</span>
              </NavLink>
            ))}
        </nav>
        <div className="nav-label system-nav-label">SYSTEM</div>
        <nav
          className="nav-list system-nav-list"
          aria-label="System navigation"
        >
          <NavLink
            to="/system"
            className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}
          >
            <Settings size={18} strokeWidth={1.8} />
            <span>FHIR Server</span>
          </NavLink>
        </nav>
        <div className="sidebar-bottom">
          <div className="security-note">
            <ShieldCheck size={17} />
            <span>Secure clinical workspace</span>
          </div>
          <span className="version">Foundation · Batch 1</span>
        </div>
      </aside>
      <nav className="mobile-bottom-nav" aria-label="Mobile navigation">
        {navigation
          .filter(({ to }) => to === "/" || hasSmartSession)
          .map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={`mobile-${to}`}
              to={to}
              end={end}
              className={({ isActive }) =>
                `nav-link${isActive ? " active" : ""}`
              }
            >
              <Icon size={18} strokeWidth={1.8} />
              <span>{label}</span>
            </NavLink>
          ))}
        <NavLink
          to="/system"
          className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}
        >
          <Settings size={18} strokeWidth={1.8} />
          <span>FHIR Server</span>
        </NavLink>
      </nav>
      <main className="main-area">
        <header className="topbar">
          <div className="mobile-brand">
            <div className="brand-mark"><img src="/arovista-app-icon.webp" alt="" /></div>
            <div className="brand-copy"><strong>AroVista</strong><span>SMART on FHIR</span></div>
          </div>
          <div className="topbar-context">
            <span className="status-dot" /> Development environment
          </div>
          <div className="topbar-right">
            {showStandaloneLogout ? (
              <button
                type="button"
                className="button button-logout"
                onClick={handleLogout}
              >
                <LogOut size={15} /> Logout
              </button>
            ) : (
              <span>AroConnex integration</span>
            )}
          </div>
        </header>
        <div className="page-content">
          {isProtectedClinicalRoute && !hasSmartSession ? (
            <Navigate to="/" replace />
          ) : (
            <Outlet />
          )}
        </div>
      </main>
    </div>
  );
}
