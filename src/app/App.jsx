import React, { useCallback, useEffect, useState } from "react";
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
} from "react-router-dom";

import "../features/taller/taller.css";

import AppLayout from "../layout/AppLayout";
import EnvironmentNotice from "../components/EnvironmentNotice";
import LoadingScreen from "../components/LoadingScreen";
import NotFoundPage from "../components/NotFoundPage";
import { RouteErrorBoundary } from "../components/AppErrorBoundary";
import ToastRouteSync from "../components/ToastRouteSync";
import CompanyPage from "../pages/CompanyPage";
import ClientsPage from "../pages/ClientsPage";
import ProvidersPage from "../pages/ProvidersPage";
import AccountPage from "../pages/AccountPage";
import FinancePage from "../pages/FinancePage";
import InventoryPage from "../pages/InventoryPage";
import LoginPage from "../pages/LoginPage";
import MarketPriceReferencesPage from "../pages/MarketPriceReferencesPage";
import NewQuotePage from "../pages/NewQuotePage";
import OnboardingPage from "../pages/OnboardingPage";
import InitialBusinessActivationPage from "../pages/InitialBusinessActivationPage";
import PricingPage from "../pages/PricingPage";
import QuoteHistoryPage from "../pages/QuoteHistoryPage";
import PublicQuoteProposalPage from "../pages/PublicQuoteProposalPage";
import VeterinaryPublicBookingPage from "../features/veterinary/publicBooking/VeterinaryPublicBookingPage";
import PublicWorkshopTrackingPage from "../pages/PublicWorkshopTrackingPage";
import LegalDocumentPage from "../features/legal/LegalDocumentPage";
import LegalAcceptancePage from "../features/legal/LegalAcceptancePage";
import BusinessWaitingPage from "../features/auth/BusinessWaitingPage";
import { ACCESS_HINT } from "../domain/accessHint.mjs";
import { clearAccessHint, useAccessHint } from "../hooks/useAccessHint";
import NewPurchaseOrderPage from "../pages/NewPurchaseOrderPage";
import PurchaseOrdersPage from "../pages/PurchaseOrdersPage";
import NewPurchasePage from "../pages/NewPurchasePage";
import PurchasesPage from "../pages/PurchasesPage";
import ReceptionsPage from "../pages/ReceptionsPage";
import NewReceptionPage from "../pages/NewReceptionPage";
import NewSalePage from "../pages/NewSalePage";
import SalesPage from "../pages/SalesPage";
import StatisticsPage from "../pages/StatisticsPage";
import BusinessUnavailablePage from "../pages/BusinessUnavailablePage";
import EmployeesPage from "../pages/EmployeesPage";
import WorksPage from "../pages/WorksPage";
import VehiclesPage from "../pages/VehiclesPage";
import NewVehiclePage from "../pages/NewVehiclePage";
import VehicleDetailPage from "../pages/VehicleDetailPage";
import WorkOrdersPage from "../pages/WorkOrdersPage";
import NewWorkOrderPage from "../pages/NewWorkOrderPage";
import WorkOrderDetailPage from "../pages/WorkOrderDetailPage";
import WorkshopPlazasPage from "../pages/WorkshopPlazasPage";
import WorkshopHomePage from "../pages/WorkshopHomePage";
import VeterinaryPage from "../pages/VeterinaryPage";
import Button from "../components/ui/Button";
import { BusinessFormatProvider } from "../hooks/useBusinessFormat";
import { ThemePreferenceProvider } from "../hooks/useThemePreference";
import BusinessOperationGate from "../components/BusinessOperationGate";
import {
  subscribeToAuth,
  waitForRegistrationSetup,
} from "../services/authService";
import {
  getBusinessSession,
  setActiveBusiness,
} from "../services/businessService";
import {isPlatformRoute, resolvePlatformOnlyRedirect} from "../domain/platformAccess.mjs";
import {isKnownAppPath} from "../domain/knownRoutes.mjs";
import {resolveInitialActivationRoute} from "../domain/initialActivationNavigation.mjs";
import {
  LEGAL_ACCEPTANCE_GATE,
  resolveLegalAcceptanceGate,
} from "../domain/legalAcceptanceGate.mjs";
import {
  canBusinessOperate,
  isUnverifiedBusinessAllowedPath,
} from "../domain/businessOperations.mjs";
import {
  BUSINESS_PERMISSIONS,
  canAccessBusinessPath,
  getBusinessPathOptions,
  isKnownBusinessPath,
  getDefaultBusinessPath,
  getVeterinaryProfileScope,
  hasBusinessPermission,
} from "../domain/rbac.mjs";
import {getPlatformAccess} from "../services/platformAdminService";
import PlatformAdminLayout from "../platform/PlatformAdminLayout";
import {
  PlatformBusinessDetailPage,
  PlatformBusinessesPage,
  PlatformDashboardPage,
  PlatformUserDetailPage,
  PlatformUsersPage,
} from "../platform/PlatformAdminPages";

function BusinessSessionError({ onRetry }) {
  return (
    <main className="onboarding-screen">
      <section className="onboarding-card onboarding-card--message">
        <h1>No pudimos abrir tu espacio de trabajo</h1>
        <p>
          No fue posible comprobar el negocio asociado a tu cuenta. Revisa la
          conexión y vuelve a intentarlo.
        </p>
        <div className="onboarding-message-actions">
          <Button type="button" onClick={onRetry}>
            Reintentar
          </Button>
        </div>
      </section>
    </main>
  );
}

// Tope de espera por la aceptación legal de un registro en curso (SPEC 024,
// 5.4): una callable colgada no debe bloquear la carga de la sesión.
const REGISTRATION_SETUP_TIMEOUT_MS = 8000;

function waitForRegistrationSetupWithTimeout() {
  let timerId;
  const timeout = new Promise((resolve) => {
    timerId = setTimeout(resolve, REGISTRATION_SETUP_TIMEOUT_MS);
  });
  return Promise.race([waitForRegistrationSetup(), timeout]).finally(() =>
    clearTimeout(timerId)
  );
}

function AppRoutes({
  usuario,
  loading,
  businessLoading,
  businessError,
  businessChanging,
  businessSession,
  initialActivationBusinessId,
  initialActivationDestination,
  onBusinessChanged,
  onBusinessCreated,
  onFirstBusinessCreated,
  onInitialActivationFinished,
  onInitialActivationSettled,
  onRetry,
  platformAccess,
}) {
  const location = useLocation();
  // Pista de interfaz del ingreso (SPEC 029): solo elige entre la pantalla de
  // espera y el onboarding; no concede acceso ni se envía al backend.
  const accessHint = useAccessHint();
  const initialActivationRoute = resolveInitialActivationRoute({
    activeBusinessId: businessSession?.activeBusiness?.id || "",
    destination: initialActivationDestination,
    initialBusinessId: initialActivationBusinessId,
    pathname: `${location.pathname}${location.search}`,
  });

  useEffect(() => {
    if (initialActivationRoute.status === "settled") {
      onInitialActivationSettled();
    }
  }, [initialActivationRoute.status, onInitialActivationSettled]);

  const legalAcceptanceGate = resolveLegalAcceptanceGate(
    businessSession?.legalAcceptance
  );
  const legalAcceptanceUnknown =
    Boolean(businessSession) &&
    legalAcceptanceGate === LEGAL_ACCEPTANCE_GATE.UNKNOWN;

  useEffect(() => {
    if (legalAcceptanceUnknown) {
      console.warn(
        "La sesión no trae legalAcceptance (backend sin la SPEC 024): no se exige la aceptación legal."
      );
    }
  }, [legalAcceptanceUnknown]);

  if (/^\/propuesta\/[^/]+\/?$/.test(location.pathname)) {
    return (
      <Routes>
        <Route path="/propuesta/:token" element={<PublicQuoteProposalPage />} />
        <Route path="*" element={<PublicQuoteProposalPage />} />
      </Routes>
    );
  }

  if (/^\/agenda-veterinaria\/[^/]+\/?$/.test(location.pathname)) {
    return (
      <Routes>
        <Route path="/agenda-veterinaria/:token" element={<VeterinaryPublicBookingPage />} />
      </Routes>
    );
  }

  // Seguimiento público del Taller: el cliente entra sin sesión por enlace único o con patente + RUT en /seguimiento.
  if (/^\/seguimiento(\/(taller\/)?[^/]+)?\/?$/.test(location.pathname)) {
    return (
      <Routes>
        <Route path="*" element={<PublicWorkshopTrackingPage />} />
      </Routes>
    );
  }

  if (/^\/(privacidad|terminos)\/?$/.test(location.pathname)) {
    return (
      <Routes>
        <Route path="/privacidad" element={<LegalDocumentPage documentKey="privacidad" />} />
        <Route path="/terminos" element={<LegalDocumentPage documentKey="terminos" />} />
      </Routes>
    );
  }

  if (loading) return <LoadingScreen />;

  if (!usuario) {
    return (
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        {/* Una dirección que existe pero es privada va al ingreso; una que no existe, a la página 404. */}
        <Route
          path="*"
          element={
            isKnownAppPath(location.pathname)
              ? <Navigate to="/login" replace />
              : <NotFoundPage variant="screen" homePath="/login" homeLabel="Ir a iniciar sesión" />
          }
        />
      </Routes>
    );
  }

  if (isPlatformRoute(location.pathname)) {
    if (!platformAccess?.isSuperadmin) {
      return <Navigate to={businessSession?.needsOnboarding
        ? "/onboarding"
        : getDefaultBusinessPath(
          businessSession?.activeBusiness,
          getBusinessPathOptions(businessSession?.activeBusiness)
        )} replace />;
    }
    return <Routes>
      <Route element={<PlatformAdminLayout usuario={usuario} businessSession={businessSession} onReturnToErp={onBusinessCreated} />}>
        <Route path="/admin" element={<Navigate to="/admin/dashboard" replace />} />
        <Route path="/admin/dashboard" element={<PlatformDashboardPage />} />
        <Route path="/admin/empresas" element={<PlatformBusinessesPage />} />
        <Route path="/admin/empresas/:businessId" element={<PlatformBusinessDetailPage />} />
        <Route path="/admin/usuarios" element={<PlatformUsersPage />} />
        <Route path="/admin/usuarios/:uid" element={<PlatformUserDetailPage />} />
        <Route path="/admin/verificaciones" element={<PlatformBusinessesPage verificationOnly />} />
        <Route path="*" element={<NotFoundPage homePath="/admin/dashboard" />} />
      </Route>
    </Routes>;
  }

  if (businessLoading) return <LoadingScreen />;

  if (businessError) {
    return <BusinessSessionError onRetry={onRetry} />;
  }

  if (legalAcceptanceGate === LEGAL_ACCEPTANCE_GATE.REQUIRED) {
    return (
      <LegalAcceptancePage
        usuario={usuario}
        isUpdate={Boolean(businessSession.legalAcceptance.acceptedVersion)}
        onAccepted={onBusinessCreated}
      />
    );
  }

  if (businessSession?.accessState === "unavailable") {
    return (
      <Routes>
        <Route
          path="*"
          element={
            <BusinessUnavailablePage
              usuario={usuario}
              onRetry={onBusinessCreated}
            />
          }
        />
      </Routes>
    );
  }

  if (businessSession?.needsOnboarding) {
    // Superadmin de plataforma sin negocio: la raíz, /login, /onboarding y el comodín
    // van a la consola. `loading` (que incluye platformState.loading) ya mostró el
    // LoadingScreen antes de llegar aquí, y con platformAccess sin resolver no redirige.
    const platformOnlyPath = resolvePlatformOnlyRedirect({
      platformAccess,
      needsOnboarding: true,
      pathname: location.pathname,
    });
    if (platformOnlyPath) {
      return <Navigate to={platformOnlyPath} replace />;
    }
    if (accessHint === ACCESS_HINT.COLABORADOR) {
      return (
        <BusinessWaitingPage
          usuario={usuario}
          onRefresh={onBusinessCreated}
          onCreateOwnBusiness={clearAccessHint}
        />
      );
    }
    return (
      <Routes>
        <Route
          path="/onboarding"
          element={
            <OnboardingPage
              usuario={usuario}
              onBusinessCreated={onFirstBusinessCreated}
              onInvitationAccepted={onBusinessCreated}
            />
          }
        />
        <Route path="*" element={<Navigate to="/onboarding" replace />} />
      </Routes>
    );
  }

  const activeBusiness = businessSession?.activeBusiness;
  const businessId = activeBusiness?.id;
  const role = activeBusiness?.role;
  const businessPathOptions = getBusinessPathOptions(activeBusiness);
  const veterinaryProfileScope = getVeterinaryProfileScope(activeBusiness);
  const safeLanding = canBusinessOperate(activeBusiness)
    ? getDefaultBusinessPath(activeBusiness, businessPathOptions)
    : "/empresa?seccion=verificacion";
  if (initialActivationRoute.status === "prompt") {
    return (
      <InitialBusinessActivationPage
        business={activeBusiness}
        ownerEmailVerified={usuario?.emailVerified === true}
        onFinish={onInitialActivationFinished}
        onRefresh={onBusinessCreated}
        verifiedDestination={canBusinessOperate(activeBusiness) ? safeLanding : ""}
      />
    );
  }
  if (initialActivationRoute.status === "redirect") {
    return <Navigate to={initialActivationRoute.destination} replace />;
  }
  const unverifiedSetupAccess = !canBusinessOperate(activeBusiness) &&
    isUnverifiedBusinessAllowedPath(location.pathname);
  // Solo una ruta que existe y no se puede abrir se redirige; una que no existe
  // llega al comodín del final y muestra la página 404 dentro del layout.
  if (!["/", "/login", "/onboarding"].includes(location.pathname) &&
      isKnownBusinessPath(location.pathname, businessPathOptions) &&
      !canAccessBusinessPath(activeBusiness, location.pathname, businessPathOptions) &&
      !unverifiedSetupAccess) {
    return <Navigate to={safeLanding} replace />;
  }
  const canWriteQuotes = hasBusinessPermission(activeBusiness, BUSINESS_PERMISSIONS.QUOTES_WRITE);
  return (
    <Routes>
      <Route
        path="/login"
        element={<Navigate to={safeLanding} replace />}
      />
      <Route path="/onboarding" element={<Navigate to={safeLanding} replace />} />
      <Route path="/" element={<Navigate to={safeLanding} replace />} />
      <Route
        element={
          <AppLayout
            usuario={usuario}
            businessChanging={businessChanging}
            businessSession={businessSession}
            negocioActivo={activeBusiness}
            onBusinessChanged={onBusinessChanged}
            onBusinessCreated={onBusinessCreated}
            platformSuperadmin={platformAccess?.isSuperadmin}
            homePath={safeLanding}
          />
        }
      >
        <Route
          element={
            <BusinessOperationGate business={activeBusiness} />
          }
        >
        <Route path="/dashboard" element={<Navigate to={safeLanding} replace />} />
        <Route path="/resumen" element={<Navigate to={safeLanding} replace />} />
        <Route
          path="/finanzas"
          element={
            <FinancePage
              key={businessId}
              businessId={businessId}
              role={activeBusiness?.role}
            />
          }
        />
        <Route
          path="/reportes"
          element={
            <StatisticsPage
              key={businessId}
              businessId={businessId}
              currencyCode={activeBusiness?.monedaCodigo}
              role={activeBusiness}
            />
          }
        />
        <Route path="/estadisticas" element={<Navigate to="/reportes" replace />} />
        <Route
          path="/empresa"
          element={
            <CompanyPage
              key={`${businessId}:${activeBusiness?.verificacionEmpresa?.estado || ""}`}
              businessId={businessId}
              businessName={activeBusiness?.nombreComercial}
              businessVerified={canBusinessOperate(activeBusiness)}
              currentUserEmail={usuario?.email}
              currentUserPhone={usuario?.phoneNumber}
              currentUserUid={usuario?.uid}
              role={activeBusiness?.role}
              onBusinessDeleted={onBusinessCreated}
              onBusinessUpdated={onBusinessCreated}
            />
          }
        />
        <Route
          path="/empleados"
          element={
            <EmployeesPage
              key={businessId}
              businessId={businessId}
              businessVerified={canBusinessOperate(activeBusiness)}
              currentUserUid={usuario?.uid}
              enabledModules={businessPathOptions.enabledModules}
              role={activeBusiness?.role}
            />
          }
        />
        <Route
          path="/trabajos"
          element={
            <WorksPage
              key={businessId}
              businessId={businessId}
              currentUserUid={usuario?.uid}
              countryCode={activeBusiness?.paisCodigo}
              currencyCode={activeBusiness?.monedaCodigo}
              role={activeBusiness?.role}
            />
          }
        />
        <Route
          path="/taller"
          element={
            <WorkshopHomePage
              key={businessId}
              businessId={businessId}
              role={activeBusiness}
            />
          }
        />
        <Route
          path="/taller/ordenes"
          element={
            <WorkOrdersPage
              key={businessId}
              businessId={businessId}
              role={activeBusiness}
            />
          }
        />
        <Route
          path="/taller/ordenes/nueva"
          element={
            <NewWorkOrderPage
              key={businessId}
              businessId={businessId}
              role={activeBusiness}
            />
          }
        />
        <Route
          path="/taller/ordenes/:otId"
          element={
            <WorkOrderDetailPage
              key={businessId}
              businessId={businessId}
              role={activeBusiness}
            />
          }
        />
        <Route
          path="/taller/vehiculos"
          element={
            <VehiclesPage
              key={businessId}
              businessId={businessId}
              role={activeBusiness}
            />
          }
        />
        <Route
          path="/taller/vehiculos/nuevo"
          element={
            <NewVehiclePage
              key={businessId}
              businessId={businessId}
              role={activeBusiness}
            />
          }
        />
        <Route
          path="/taller/vehiculos/:vehiculoId"
          element={
            <VehicleDetailPage
              key={businessId}
              businessId={businessId}
              role={activeBusiness}
            />
          }
        />
        <Route
          path="/taller/plazas"
          element={
            <WorkshopPlazasPage
              key={businessId}
              businessId={businessId}
              role={activeBusiness}
            />
          }
        />
        <Route
          path="/clinica-veterinaria/*"
          element={
            <VeterinaryPage
              key={businessId}
              businessId={businessId}
              countryCode={activeBusiness?.paisCodigo}
              role={activeBusiness?.role}
              professionalUid={veterinaryProfileScope === "asignado" ? usuario.uid : undefined}
              staffScope={veterinaryProfileScope === "asignado" ? undefined : veterinaryProfileScope}
            />
          }
        />
        <Route
          path="/cuenta"
          element={
            <AccountPage
              key={usuario?.uid}
              usuario={usuario}
              legalAcceptance={businessSession?.legalAcceptance}
              onSessionRefresh={onBusinessCreated}
            />
          }
        />
        <Route
          path="/inventario"
          element={
            <InventoryPage
              key={businessId}
              businessId={businessId}
              role={activeBusiness?.role}
            />
          }
        />
        <Route
          path="/inventario/:itemId/referencias"
          element={
            <MarketPriceReferencesPage key={businessId} businessId={businessId} />
          }
        />
        <Route
          path="/valorizacion"
          element={<PricingPage key={businessId} userId={businessId} />}
        />
        <Route
          path="/clientes"
          element={
            <ClientsPage
              key={businessId}
              businessId={businessId}
              canCreateQuotes={canWriteQuotes}
              countryCode={activeBusiness?.paisCodigo}
              role={activeBusiness?.role}
            />
          }
        />
        <Route
          path="/proveedores"
          element={
            <ProvidersPage
              key={businessId}
              businessId={businessId}
              countryCode={activeBusiness?.paisCodigo}
              role={activeBusiness?.role}
            />
          }
        />
        <Route
          path="/cotizaciones"
          element={
            <QuoteHistoryPage
              key={businessId}
              userId={businessId}
              role={activeBusiness?.role}
            />
          }
        />
        <Route
  path="/cotizaciones/nueva"
  element={
    canWriteQuotes ? (
      <NewQuotePage key={businessId} userId={businessId} />
    ) : (
      <Navigate to="/cotizaciones" replace />
    )
  }
/>

<Route
  path="/cotizaciones/:quoteId/editar"
  element={
    canWriteQuotes ? (
      <NewQuotePage key={businessId} userId={businessId} />
    ) : (
      <Navigate to="/cotizaciones" replace />
    )
  }
/>
        <Route
          path="/ordenes-compra"
          element={
            <PurchaseOrdersPage
              key={businessId}
              businessId={businessId}
              role={activeBusiness?.role}
            />
          }
        />
        <Route
          path="/ordenes-compra/nueva"
          element={
            <NewPurchaseOrderPage
              key={businessId}
              businessId={businessId}
              role={activeBusiness?.role}
            />
          }
        />
        <Route
          path="/ordenes-compra/:ordenCompraId/editar"
          element={
            <NewPurchaseOrderPage
              key={businessId}
              businessId={businessId}
              role={activeBusiness?.role}
            />
          }
        />
        <Route
          path="/ordenes-compra/:ordenCompraId"
          element={
            <NewPurchaseOrderPage
              key={businessId}
              businessId={businessId}
              role={activeBusiness?.role}
            />
          }
        />
        <Route
          path="/recepciones"
          element={
            <ReceptionsPage
              key={businessId}
              businessId={businessId}
              role={activeBusiness?.role}
            />
          }
        />
        <Route
          path="/recepciones/:recepcionId/editar"
          element={
            <NewReceptionPage
              key={businessId}
              businessId={businessId}
              role={activeBusiness?.role}
            />
          }
        />
        <Route
          path="/recepciones/:recepcionId"
          element={
            <NewReceptionPage
              key={businessId}
              businessId={businessId}
              role={activeBusiness?.role}
            />
          }
        />
        <Route
          path="/compras"
          element={
            <PurchasesPage
              key={businessId}
              businessId={businessId}
              role={activeBusiness?.role}
            />
          }
        />
        <Route
          path="/compras/nueva"
          element={
            <NewPurchasePage
              key={businessId}
              businessId={businessId}
              role={activeBusiness?.role}
            />
          }
        />
        <Route
          path="/compras/:compraId/editar"
          element={
            <NewPurchasePage
              key={businessId}
              businessId={businessId}
              role={activeBusiness?.role}
            />
          }
        />
        <Route
          path="/compras/:compraId"
          element={
            <NewPurchasePage
              key={businessId}
              businessId={businessId}
              role={activeBusiness?.role}
            />
          }
        />
        <Route
          path="/ventas"
          element={
            <SalesPage
              key={businessId}
              businessId={businessId}
              role={activeBusiness?.role}
            />
          }
        />
        <Route
          path="/ventas/nueva"
          element={
            <NewSalePage
              key={businessId}
              businessId={businessId}
              role={activeBusiness?.role}
            />
          }
        />
        <Route
          path="/ventas/:ventaId/editar"
          element={
            <NewSalePage
              key={businessId}
              businessId={businessId}
              role={activeBusiness?.role}
            />
          }
        />
        <Route
          path="/ventas/:ventaId"
          element={
            <NewSalePage
              key={businessId}
              businessId={businessId}
              role={activeBusiness?.role}
            />
          }
        />
        </Route>
        <Route path="*" element={<NotFoundPage homePath={safeLanding} />} />
      </Route>
    </Routes>
  );
}

function App() {
  const [usuario, setUsuario] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [businessState, setBusinessState] = useState({
    loading: false,
    data: null,
    error: null,
  });
  const [businessChanging, setBusinessChanging] = useState(false);
  const [platformState, setPlatformState] = useState({loading: false, data: null});
  const [initialActivationBusinessId, setInitialActivationBusinessId] =
    useState("");
  const [initialActivationDestination, setInitialActivationDestination] =
    useState("");

  const refreshBusinessSession = useCallback(async () => {
    setBusinessState((current) => ({ ...current, loading: true, error: null }));
    try {
      const data = await getBusinessSession();
      setBusinessState({ loading: false, data, error: null });
      return data;
    } catch (error) {
      if (import.meta.env.DEV) {
        console.error(
          "Error obteniendo la sesión de negocio:",
          error?.code,
          error?.message
        );
      }
      setBusinessState((current) =>
        current.data
          ? { loading: false, data: current.data, error: null }
          : { loading: false, data: null, error }
      );
      throw error;
    }
  }, []);

  const changeActiveBusiness = useCallback(async (businessId) => {
    setBusinessChanging(true);
    try {
      await setActiveBusiness(businessId);
      const data = await getBusinessSession();
      setBusinessState({ loading: false, data, error: null });
      return data;
    } finally {
      setBusinessChanging(false);
    }
  }, []);

  const handleFirstBusinessCreated = useCallback(
    async (createdBusiness) => {
      const data = await refreshBusinessSession();
      const businessId = createdBusiness?.id || data?.activeBusiness?.id || "";
      setInitialActivationDestination("");
      setInitialActivationBusinessId(businessId);
      return data;
    },
    [refreshBusinessSession]
  );

  useEffect(() => {
    const unsubscribe = subscribeToAuth((user) => {
      setUsuario(user);
      setInitialActivationBusinessId("");
      setInitialActivationDestination("");
      setCargando(false);
      setPlatformState({loading: Boolean(user), data: null});
      setBusinessState({
        loading: Boolean(user),
        data: null,
        error: null,
      });
    });

    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!usuario?.uid) return;
    let active = true;
    getPlatformAccess(usuario)
      .then((data) => active && setPlatformState({loading: false, data}))
      .catch(() => active && setPlatformState({loading: false, data: {isSuperadmin: false, role: null}}));
    return () => { active = false; };
  }, [usuario]);

  useEffect(() => {
    if (!usuario?.uid) return;
    let active = true;

    setBusinessState({ loading: true, data: null, error: null });
    // Si hay un registro en curso, espera a que termine su aceptación legal
    // (con tope) para no mostrar la pantalla de aceptación a quien acaba de
    // aceptar en el registro. Si vence, el guard resuelve con la sesión.
    waitForRegistrationSetupWithTimeout()
      .then(() => (active ? getBusinessSession() : null))
      .then((data) => {
        if (active) setBusinessState({ loading: false, data, error: null });
      })
      .catch((error) => {
        if (import.meta.env.DEV) {
          console.error(
            "Error obteniendo la sesión de negocio:",
            error?.code,
            error?.message
          );
        }
        if (active) setBusinessState({ loading: false, data: null, error });
      });

    return () => {
      active = false;
    };
  }, [usuario?.uid]);

  const finishInitialActivation = useCallback((destination) => {
    setInitialActivationDestination(destination);
  }, []);

  const settleInitialActivation = useCallback(() => {
    setInitialActivationBusinessId("");
    setInitialActivationDestination("");
  }, []);

  // Ancestro común de AppLayout (topbar) y de las rutas (Mi cuenta): una sola
  // fuente de estado para la preferencia de tema.
  return (
    <ThemePreferenceProvider>
      <BrowserRouter>
        <ToastRouteSync />
        <EnvironmentNotice />
        {/* Moneda y formato regional del negocio activo (el mismo
            businessSession.activeBusiness que usa AppRoutes). */}
        <BusinessFormatProvider business={businessState.data?.activeBusiness}>
          <RouteErrorBoundary variant="screen" homePath="/">
          <AppRoutes
            usuario={usuario}
            loading={Boolean(cargando || platformState.loading)}
            businessLoading={Boolean(
              usuario && !businessState.data && !businessState.error
            )}
            businessError={businessState.error}
            businessChanging={businessChanging}
            businessSession={businessState.data}
            initialActivationBusinessId={initialActivationBusinessId}
            initialActivationDestination={initialActivationDestination}
            onBusinessChanged={changeActiveBusiness}
            onBusinessCreated={refreshBusinessSession}
            onFirstBusinessCreated={handleFirstBusinessCreated}
            onInitialActivationFinished={finishInitialActivation}
            onInitialActivationSettled={settleInitialActivation}
            onRetry={() => refreshBusinessSession().catch(() => {})}
            platformAccess={platformState.data}
          />
          </RouteErrorBoundary>
        </BusinessFormatProvider>
      </BrowserRouter>
    </ThemePreferenceProvider>
  );
}

export default App;
