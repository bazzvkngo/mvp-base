import React from "react";
import { CircleAlert, LogOut, Menu, ShieldCheck, UserRound, X } from "lucide-react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { sileo } from "sileo";
import AdditionalBusinessDrawer from "../components/AdditionalBusinessDrawer";
import BrandLogo from "../components/BrandLogo";
import BusinessSwitcher from "../components/BusinessSwitcher";
import { RouteErrorBoundary } from "../components/AppErrorBoundary";
import EnvironmentNotice from "../components/EnvironmentNotice";
import NotificationBell from "../components/NotificationBell";
import ThemeToggleButton from "../components/ThemeToggleButton";
import AppIcon from "../components/ui/AppIcon";
import Button from "../components/ui/Button";
import LoadingState from "../components/ui/LoadingState";
import ResponsiveDialog from "../components/ui/ResponsiveDialog";
import SkipLink from "../components/ui/SkipLink";
import { buildNavigationSections } from "../app/navigation";
import usePendingVeterinaryOrders from "../features/veterinary/orders/usePendingVeterinaryOrders";
import TopbarHeading from "./TopbarHeading";
import { getHiddenCorePaths, getPrimaryVerticalModules } from "../domain/categoryModules.mjs";
import {
  canAccessBusinessPath,
  filterNavigationSections,
  getBusinessPathOptions,
  getDefaultBusinessPath,
  getVeterinaryProfileScope,
} from "../domain/rbac.mjs";
import {
  canBusinessOperate,
  filterNavigationForBusinessVerification,
  isObservedProfileOfBusiness,
  normalizeBusinessVerificationState,
  shouldRefreshBusinessSessionForVerification,
} from "../domain/businessOperations.mjs";
import { logout } from "../services/authService";
import useBusinessCompletionStatus from "../hooks/useBusinessCompletionStatus";

const VETERINARY_ORDERS_PATH = "/clinica-veterinaria/ordenes";

function PrimaryNavigation({
  ariaLabel = "Navegación principal",
  businessCompletionStatus,
  hasPendingVeterinaryOrders,
  idPrefix,
  onNavigate,
  pathname,
  sections,
}) {
  const renderLink = (item, nested = false) => {
    const isActive = item.activeWhen
      ? item.activeWhen(pathname)
      : pathname === item.to;
    const classes = ["nav-link", nested ? "nav-link--nested" : "", isActive ? "nav-link-active" : ""]
      .filter(Boolean)
      .join(" ");
    return <NavLink
      key={item.to}
      to={item.to}
      end={!item.activeWhen}
      aria-current={isActive ? "page" : undefined}
      className={classes}
      onClick={onNavigate}
    >
      <AppIcon icon={item.icon} size={18} />
      <span className="nav-link__label">{item.label}</span>
      {item.to === VETERINARY_ORDERS_PATH && hasPendingVeterinaryOrders && (
        <span className="nav-link__order-alert">
          <AppIcon icon={CircleAlert} size={16} />
          <span className="sr-only">Hay órdenes asignadas por iniciar</span>
        </span>
      )}
      {item.to === "/empresa" && businessCompletionStatus && (
        <span
          className="nav-link__completion"
          aria-label={`Empresa ${businessCompletionStatus.percent}% completa`}
        >
          {businessCompletionStatus.percent}%
        </span>
      )}
    </NavLink>;
  };

  return (
    <nav className="sidebar-nav" aria-label={ariaLabel}>
      {sections.map((section, sectionIndex) => {
        const sectionTitleId = `${idPrefix}-nav-section-${sectionIndex}`;

        return (
          <div
            className="nav-section"
            key={section.label}
            role="group"
            aria-labelledby={sectionTitleId}
          >
            <span id={sectionTitleId} className="nav-section__title">
              {section.label}
            </span>
            {section.items.map((item) => {
              if (!item.children?.length) return renderLink(item);
              const moduleTitleId = `${idPrefix}-nav-module-${item.label.toLowerCase().replace(/\s+/g, "-")}`;
              return <div className="nav-module" key={item.to} role="group" aria-labelledby={moduleTitleId}>
                <div id={moduleTitleId} className="nav-module__label">
                  <AppIcon icon={item.icon} size={16} />
                  <span className="nav-link__label">{item.label}</span>
                </div>
                <div className="nav-module__items">
                  {item.children.map((child) => renderLink(child, true))}
                </div>
              </div>;
            })}
          </div>
        );
      })}
    </nav>
  );
}

function AppLayout({
  usuario,
  businessChanging,
  businessSession,
  negocioActivo,
  onBusinessChanged,
  onBusinessCreated,
  platformSuperadmin,
  homePath = "/",
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const [mobileNavigationOpen, setMobileNavigationOpen] = React.useState(false);
  const [mobileAccountOpen, setMobileAccountOpen] = React.useState(false);
  const [businessDrawerOpen, setBusinessDrawerOpen] = React.useState(false);
  const menuButtonRef = React.useRef(null);
  const drawerRef = React.useRef(null);
  const closeButtonRef = React.useRef(null);
  const activationRefreshRef = React.useRef("");
  const layoutMountedRef = React.useRef(true);
  const canManageBusiness = ["OWNER", "ADMIN"].includes(negocioActivo?.role);
  const businessVerified = canBusinessOperate(negocioActivo);
  const canViewVeterinaryOrders = businessVerified && getVeterinaryProfileScope(negocioActivo) !== "secretaria" && canAccessBusinessPath(
    negocioActivo, VETERINARY_ORDERS_PATH, getBusinessPathOptions(negocioActivo),
  );
  const pendingVeterinaryOrders = usePendingVeterinaryOrders(
    canViewVeterinaryOrders ? negocioActivo.id : "", usuario?.uid,
  );
  const hasPendingVeterinaryOrders = pendingVeterinaryOrders.length > 0;
  const ownerEmailVerified = negocioActivo?.ownerEmailVerified === true;
  const {
    error: businessCompletionError,
    profile: observedBusinessProfile,
    status: businessCompletionStatus,
  } = useBusinessCompletionStatus({
    businessId: negocioActivo?.id || "",
    ownerEmailVerified,
    initialProfile: negocioActivo || {},
  });
  const allowedNavigationSections = React.useMemo(
    () => {
      const navigationSections = buildNavigationSections(undefined, {
        primaryModules: getPrimaryVerticalModules(negocioActivo),
        hiddenCorePaths: getHiddenCorePaths(negocioActivo),
        veterinaryScope: getVeterinaryProfileScope(negocioActivo),
        coreSalesVisible: canAccessBusinessPath(negocioActivo, "/ventas"),
      });
      return businessVerified
        ? filterNavigationSections(
          navigationSections,
          negocioActivo,
          getBusinessPathOptions(negocioActivo)
        )
        : filterNavigationForBusinessVerification(navigationSections, negocioActivo);
    },
    [negocioActivo]
  );
  const mainNavigationSections = allowedNavigationSections.filter(
    (section) => section.label !== "Cuenta"
  );
  const accountNavigationSections = allowedNavigationSections.filter(
    (section) => section.label === "Cuenta"
  );

  React.useEffect(() => {
    layoutMountedRef.current = true;
    return () => {
      layoutMountedRef.current = false;
    };
  }, []);

  React.useEffect(() => {
    if (!mobileNavigationOpen) return undefined;

    const originalBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButtonRef.current?.focus();

    const handleDrawerKeyDown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setMobileNavigationOpen(false);
        return;
      }

      if (event.key !== "Tab" || !drawerRef.current) return;

      const focusableElements = Array.from(
        drawerRef.current.querySelectorAll(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      );

      if (focusableElements.length === 0) {
        event.preventDefault();
        return;
      }

      const firstElement = focusableElements[0];
      const lastElement = focusableElements[focusableElements.length - 1];

      if (event.shiftKey && document.activeElement === firstElement) {
        event.preventDefault();
        lastElement.focus();
      } else if (!event.shiftKey && document.activeElement === lastElement) {
        event.preventDefault();
        firstElement.focus();
      }
    };

    document.addEventListener("keydown", handleDrawerKeyDown);

    return () => {
      document.body.style.overflow = originalBodyOverflow;
      document.removeEventListener("keydown", handleDrawerKeyDown);
      window.requestAnimationFrame(() => menuButtonRef.current?.focus());
    };
  }, [mobileNavigationOpen]);

  React.useEffect(() => {
    const desktopMediaQuery = window.matchMedia("(min-width: 960px)");
    const closeDrawerOnDesktop = (event) => {
      if (event.matches) setMobileNavigationOpen(false);
    };

    desktopMediaQuery.addEventListener("change", closeDrawerOnDesktop);
    return () =>
      desktopMediaQuery.removeEventListener("change", closeDrawerOnDesktop);
  }, []);

  // El toast de cambio/creación de empresa se dispara en location.state, no
  // en el mismo tick del navigate(): ToastRouteSync limpia los toasts de
  // sileo al cambiar de ruta (App.jsx monta <ToastRouteSync /> antes que
  // <AppRoutes />, así que su efecto corre primero en el mismo commit), y
  // AppLayout no se desmonta entre rutas. Mismo patrón que ya usan
  // NewSalePage/NewPurchaseOrderPage/NewPurchasePage/PurchaseOrdersPage,
  // con una clave de state propia (businessToastTitle, no toastTitle) para
  // no cruzarse con la de esas páginas cuando quedan montadas dentro del
  // mismo <Outlet>.
  React.useEffect(() => {
    const toastTitle = location.state?.businessToastTitle;
    if (!toastTitle) return;
    sileo.success({title: toastTitle});
    navigate(location.pathname, {replace: true, state: null});
  }, [location.pathname, location.state, navigate]);

  // Mismo patrón para el toast de "Empresa verificada" (más abajo), con su
  // propia clave (verificationToastTitle/Description) en vez de reutilizar
  // businessToastTitle: ese efecto de verificación puede navegar al mismo
  // getDefaultBusinessPath(nextBusiness) que usan handleBusinessChanged/
  // handleBusinessCreated, así que una clave compartida arriesgaría que una
  // escritura de state pisara a la otra antes de leerse; además este toast
  // trae description, que el consumidor de businessToastTitle no lee.
  React.useEffect(() => {
    const toastTitle = location.state?.verificationToastTitle;
    if (!toastTitle) return;
    sileo.success({
      title: toastTitle,
      description: location.state?.verificationToastDescription,
    });
    navigate(location.pathname, {replace: true, state: null});
  }, [location.pathname, location.state, navigate]);

  React.useEffect(() => {
    const businessId = negocioActivo?.id || "";
    if (!isObservedProfileOfBusiness(observedBusinessProfile, businessId)) return undefined;

    const sessionState = normalizeBusinessVerificationState(
      negocioActivo?.verificacionEmpresa?.estado
    );
    const observedState = normalizeBusinessVerificationState(
      observedBusinessProfile?.verificacionEmpresa?.estado
    );
    if (!shouldRefreshBusinessSessionForVerification(sessionState, observedState)) {
      if (sessionState === observedState) activationRefreshRef.current = "";
      return undefined;
    }

    const refreshKey = `${businessId}:${sessionState}:${observedState}`;
    if (activationRefreshRef.current === refreshKey) return undefined;
    activationRefreshRef.current = refreshKey;
    Promise.resolve(onBusinessCreated())
      .then((session) => {
        if (!layoutMountedRef.current) return;
        const nextBusiness = session?.activeBusiness;
        if (nextBusiness?.id === businessId && canBusinessOperate(nextBusiness)) {
          navigate(getDefaultBusinessPath(nextBusiness, getBusinessPathOptions(nextBusiness)), {
            replace: true,
            state: {
              verificationToastTitle: "Empresa verificada",
              verificationToastDescription: "Los módulos operativos ya están disponibles.",
            },
          });
        }
      })
      .catch(() => {
        if (layoutMountedRef.current) activationRefreshRef.current = "";
      });
    return undefined;
  }, [navigate, negocioActivo, observedBusinessProfile, onBusinessCreated]);

  React.useEffect(() => {
    const expandedTopbarMediaQuery = window.matchMedia("(min-width: 641px)");
    const closeAccountOnExpandedTopbar = (event) => {
      if (event.matches) setMobileAccountOpen(false);
    };

    expandedTopbarMediaQuery.addEventListener(
      "change",
      closeAccountOnExpandedTopbar
    );
    return () =>
      expandedTopbarMediaQuery.removeEventListener(
        "change",
        closeAccountOnExpandedTopbar
      );
  }, []);

  const handleOpenBusinessDrawer = () => {
    if (mobileNavigationOpen) {
      setMobileNavigationOpen(false);
      window.requestAnimationFrame(() => setBusinessDrawerOpen(true));
      return;
    }
    setBusinessDrawerOpen(true);
  };

  const handleBusinessChanged = async (business) => {
    const session = await onBusinessChanged(business.id);
    const nextBusiness = session?.activeBusiness || business;
    navigate(canBusinessOperate(nextBusiness)
      ? getDefaultBusinessPath(nextBusiness, getBusinessPathOptions(nextBusiness))
      : "/empresa?seccion=verificacion", {
      state: {
        businessToastTitle: `Ahora estás trabajando en ${business.nombreComercial}`,
      },
    });
    setMobileNavigationOpen(false);
  };

  // Tras aceptar una invitación la sesión se recarga y se entra a la empresa.
  const handleInvitationAccepted = (result, invitation) =>
    handleBusinessChanged({
      id: result?.businessId || invitation.negocioId,
      nombreComercial: invitation.negocioNombre,
    });

  const handleBusinessCreated = async (business) => {
    const session = await onBusinessCreated();
    const nextBusiness = session?.activeBusiness || business;
    navigate(canBusinessOperate(nextBusiness)
      ? getDefaultBusinessPath(nextBusiness, getBusinessPathOptions(nextBusiness))
      : "/empresa?seccion=verificacion", {
      state: {
        businessToastTitle: `${business.nombreComercial} fue creado correctamente`,
      },
    });
  };

  const businessSwitcher = (
    <BusinessSwitcher
      activeBusiness={negocioActivo}
      businesses={businessSession?.businesses || []}
      onAddBusiness={businessVerified ? handleOpenBusinessDrawer : null}
      onBusinessChanged={handleBusinessChanged}
    />
  );

  return (
    <div className="app-shell">
      <SkipLink />

      <aside className="sidebar sidebar--desktop">
        <div className="sidebar__top">
          <BrandLogo variant="sidebar" showText />
          {businessSwitcher}
        </div>
        <div className="sidebar__navigation">
          <PrimaryNavigation
            businessCompletionStatus={canManageBusiness ? businessCompletionStatus : null}
            hasPendingVeterinaryOrders={hasPendingVeterinaryOrders}
            idPrefix="desktop"
            pathname={location.pathname}
            sections={mainNavigationSections}
          />
        </div>
        <div className="sidebar__footer">
          <PrimaryNavigation
            ariaLabel="Navegación de cuenta"
            idPrefix="desktop-account"
            pathname={location.pathname}
            sections={accountNavigationSections}
          />
        </div>
      </aside>

      <div className="workspace">
        <header className="topbar">
          <button
            ref={menuButtonRef}
            type="button"
            className="topbar-menu-button no-print"
            aria-label="Abrir menú de navegación"
            aria-controls="mobile-navigation"
            aria-expanded={mobileNavigationOpen}
            onClick={() => setMobileNavigationOpen(true)}
          >
            <AppIcon icon={Menu} size={21} />
          </button>

          <div className="topbar-heading">
            <TopbarHeading
              businessName={negocioActivo?.nombreComercial}
              pathname={location.pathname}
            />
            <EnvironmentNotice inline />
          </div>

          <div className="topbar-actions">
            <NotificationBell
              businessId={negocioActivo?.id}
              role={negocioActivo?.role}
              onInvitationAccepted={handleInvitationAccepted}
              pendingVeterinaryOrders={pendingVeterinaryOrders}
              onVeterinaryOrderOpen={(id) => navigate(`${VETERINARY_ORDERS_PATH}/${encodeURIComponent(id)}`)}
            />
            <ThemeToggleButton />

            <div className="topbar-user topbar-user--desktop">
              {platformSuperadmin && <Button type="button" variant="secondary" icon={ShieldCheck} onClick={() => navigate("/admin/dashboard")}>Consola de Administración</Button>}
              <Button
                type="button"
                variant="ghost-danger"
                icon={LogOut}
                className="topbar-logout-button no-print"
                aria-label="Cerrar sesión"
                title="Salir de ValoraCloud"
                onClick={() => logout()}
              >
                Salir
              </Button>
            </div>

            <button
              type="button"
              className="topbar-account-button no-print"
              aria-label="Abrir cuenta de usuario"
              aria-haspopup="dialog"
              aria-expanded={mobileAccountOpen}
              onClick={() => setMobileAccountOpen(true)}
            >
              <AppIcon icon={UserRound} size={20} />
            </button>
          </div>
        </header>

        <main
          id="main-content"
          className={businessChanging ? "page-content is-business-changing" : "page-content"}
          tabIndex="-1"
        >
          {businessChanging && (
            <LoadingState
              variant="page"
              className="business-change-status"
              label="Cambiando de negocio..."
            />
          )}
          {!businessChanging && (
            <RouteErrorBoundary homePath={homePath}>
              <Outlet context={{ businessCompletionError, businessCompletionStatus }} />
            </RouteErrorBoundary>
          )}
        </main>
      </div>

      <ResponsiveDialog
        open={mobileAccountOpen}
        onClose={() => setMobileAccountOpen(false)}
        title="Cuenta de usuario"
        eyebrow="ValoraCloud"
        size="small"
      >
        <div className="account-dialog-content">
          <div className="account-dialog-identity">
            <span className="account-dialog-label">Correo</span>
            <strong className="account-dialog-email">{usuario?.email}</strong>
          </div>
          {negocioActivo?.nombreComercial && (
            <div className="account-dialog-identity">
              <span className="account-dialog-label">Negocio activo</span>
              <strong className="account-dialog-email">
                {negocioActivo.nombreComercial}
              </strong>
            </div>
          )}
          <Button
            type="button"
            variant="secondary"
            icon={UserRound}
            onClick={() => {
              setMobileAccountOpen(false);
              navigate("/cuenta");
            }}
          >
            Editar perfil
          </Button>
          {platformSuperadmin && <Button type="button" variant="secondary" icon={ShieldCheck} onClick={() => { setMobileAccountOpen(false); navigate("/admin/dashboard"); }}>Consola de Administración</Button>}
          <Button
            type="button"
            variant="ghost-danger"
            icon={LogOut}
            onClick={() => {
              setMobileAccountOpen(false);
              logout();
            }}
          >
            Cerrar sesión
          </Button>
        </div>
      </ResponsiveDialog>

      {mobileNavigationOpen && (
        <div className="mobile-nav-layer no-print">
          <div
            className="mobile-nav-overlay"
            aria-hidden="true"
            onClick={() => setMobileNavigationOpen(false)}
          />
          <aside
            ref={drawerRef}
            id="mobile-navigation"
            className="sidebar mobile-nav-drawer"
            role="dialog"
            aria-modal="true"
            aria-labelledby="mobile-navigation-title"
          >
            <div className="sidebar__top">
              <div className="mobile-nav-drawer__header">
                <div id="mobile-navigation-title">
                  <BrandLogo variant="sidebar" showText />
                </div>
                <button
                  ref={closeButtonRef}
                  type="button"
                  className="mobile-nav-close"
                  aria-label="Cerrar menú de navegación"
                  onClick={() => setMobileNavigationOpen(false)}
                >
                  <AppIcon icon={X} size={21} />
                </button>
              </div>
              {businessSwitcher}
            </div>
            <div className="sidebar__navigation">
              <PrimaryNavigation
                businessCompletionStatus={canManageBusiness ? businessCompletionStatus : null}
                hasPendingVeterinaryOrders={hasPendingVeterinaryOrders}
                idPrefix="mobile"
                pathname={location.pathname}
                sections={mainNavigationSections}
                onNavigate={() => setMobileNavigationOpen(false)}
              />
            </div>
            <div className="sidebar__footer">
              <PrimaryNavigation
                ariaLabel="Navegación de cuenta"
                idPrefix="mobile-account"
                pathname={location.pathname}
                sections={accountNavigationSections}
                onNavigate={() => setMobileNavigationOpen(false)}
              />
            </div>
          </aside>
        </div>
      )}

      <AdditionalBusinessDrawer
        open={businessDrawerOpen}
        usuario={usuario}
        onClose={() => setBusinessDrawerOpen(false)}
        onCreated={handleBusinessCreated}
      />
    </div>
  );
}

export default AppLayout;
