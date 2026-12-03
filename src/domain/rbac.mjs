import {getHiddenCorePaths, getPrimaryVerticalModules} from "./categoryModules.mjs";
import {VERTICAL_MODULES, getEnabledVerticalModules} from "./verticalModules.mjs";

export const BUSINESS_ROLES = Object.freeze([
  "OWNER",
  "ADMIN",
  "VENTAS",
  "COMPRAS",
  "TECNICO",
  "FINANZAS",
  "MEMBER",
  "SECRETARIA",
]);

export const ASSIGNABLE_BUSINESS_ROLES = Object.freeze([
  "ADMIN",
  "VENTAS",
  "COMPRAS",
  "TECNICO",
  "FINANZAS",
  "MEMBER",
  "SECRETARIA",
]);

export const BUSINESS_ROLE_LABELS = Object.freeze({
  OWNER: "Propietario",
  ADMIN: "Administrador",
  VENTAS: "Ventas",
  COMPRAS: "Compras",
  TECNICO: "Técnico",
  FINANZAS: "Finanzas",
  MEMBER: "Colaborador",
  SECRETARIA: "Secretaria",
});

export const VETERINARY_PROFILE_MODULES = Object.freeze({
  asignado: "veterinaria_asignada",
  secretaria: "veterinaria_recepcion",
  tecnico: "veterinaria_triage",
});

const veterinaryProfileModules = Object.values(VETERINARY_PROFILE_MODULES);

export const BUSINESS_MODULES = Object.freeze([
  "reportes",
  "trabajos",
  "inventario",
  "clientes",
  "cotizaciones",
  "ventas",
  "proveedores",
  "ordenes_compra",
  "recepciones",
  "compras",
  "empresa",
  "empleados",
  ...veterinaryProfileModules,
]);

export const BUSINESS_MODULE_LABELS = Object.freeze({
  reportes: "Inicio / Reportes",
  trabajos: "Proyectos y trabajos",
  inventario: "Inventario",
  clientes: "Clientes",
  cotizaciones: "Cotizaciones",
  ventas: "Ventas",
  proveedores: "Proveedores",
  ordenes_compra: "Órdenes de compra",
  recepciones: "Recepciones",
  compras: "Compras",
  empresa: "Empresa",
  empleados: "Empleados",
  veterinaria_asignada: "Veterinaria · atenciones asignadas",
  veterinaria_recepcion: "Veterinaria · recepción y agenda",
  veterinaria_triage: "Veterinaria · triage",
});

export const BUSINESS_PERMISSIONS = Object.freeze({
  DASHBOARD_READ: "dashboard.read",
  CLIENTS_READ: "clients.read",
  CLIENTS_WRITE: "clients.write",
  QUOTES_READ: "quotes.read",
  QUOTES_WRITE: "quotes.write",
  SALES_READ: "sales.read",
  SALES_WRITE: "sales.write",
  PROVIDERS_READ: "providers.read",
  PROVIDERS_WRITE: "providers.write",
  PURCHASES_READ: "purchases.read",
  PURCHASES_WRITE: "purchases.write",
  INVENTORY_READ: "inventory.read",
  INVENTORY_WRITE: "inventory.write",
  INVENTORY_COSTS_READ: "inventory.costs.read",
  WORKS_READ: "works.read",
  WORKS_MANAGE: "works.manage",
  WORKS_OPERATE: "works.operate",
  TALLER_READ: "taller.read",
  TALLER_OPERATE: "taller.operate",
  TALLER_CREATE: "taller.create",
  TALLER_MANAGE: "taller.manage",
  REPORTS_READ: "reports.read",
  PROFITABILITY_READ: "profitability.read",
  FINANCE_READ: "finance.read",
  FINANCE_WRITE: "finance.write",
  REFERENCES_READ: "references.read",
  REFERENCES_WRITE: "references.write",
  PRICING_READ: "pricing.read",
  COMPANY_READ: "company.read",
  COMPANY_WRITE: "company.write",
  MEMBERS_READ: "members.read",
  MEMBERS_MANAGE: "members.manage",
  VETERINARIA_READ: "veterinaria.read",
  ACCOUNT_READ: "account.read",
});

const P = BUSINESS_PERMISSIONS;
const ALL_PERMISSIONS = Object.freeze(Object.values(P));
// Reservado al propietario (y FINANZAS, en el caso de la rentabilidad): ADMIN hereda todo lo demás,
// incluidos los permisos que se agreguen en el futuro. SPEC 042: ADMIN no ve ganancia, margen ni balance.
const ADMIN_EXCLUDED_PERMISSIONS = Object.freeze([P.MEMBERS_MANAGE, P.PROFITABILITY_READ]);
const permissionsByRole = Object.freeze({
  OWNER: ALL_PERMISSIONS,
  ADMIN: ALL_PERMISSIONS.filter((permission) => !ADMIN_EXCLUDED_PERMISSIONS.includes(permission)),
  VENTAS: [P.DASHBOARD_READ, P.CLIENTS_READ, P.CLIENTS_WRITE, P.QUOTES_READ,
    P.QUOTES_WRITE, P.SALES_READ, P.SALES_WRITE, P.INVENTORY_READ,
    P.REFERENCES_READ, P.PRICING_READ, P.ACCOUNT_READ],
  COMPRAS: [P.DASHBOARD_READ, P.PROVIDERS_READ, P.PROVIDERS_WRITE,
    P.PURCHASES_READ, P.PURCHASES_WRITE, P.INVENTORY_READ, P.INVENTORY_WRITE,
    P.INVENTORY_COSTS_READ, P.REFERENCES_READ, P.ACCOUNT_READ],
  TECNICO: [P.DASHBOARD_READ, P.INVENTORY_READ, P.INVENTORY_COSTS_READ,
    P.WORKS_READ, P.WORKS_OPERATE, P.TALLER_READ, P.TALLER_OPERATE,
    P.TALLER_CREATE, P.ACCOUNT_READ],
  FINANZAS: [P.DASHBOARD_READ, P.SALES_READ, P.PURCHASES_READ, P.INVENTORY_READ,
    P.INVENTORY_COSTS_READ, P.REPORTS_READ, P.PROFITABILITY_READ,
    P.FINANCE_READ, P.FINANCE_WRITE, P.ACCOUNT_READ],
  // MEMBER conserva permisos legacy y suma lectura/operación de Taller, sin administración.
  MEMBER: [P.DASHBOARD_READ, P.CLIENTS_READ, P.QUOTES_READ, P.SALES_READ,
    P.PROVIDERS_READ, P.PURCHASES_READ, P.INVENTORY_READ, P.INVENTORY_COSTS_READ,
    P.WORKS_READ, P.WORKS_OPERATE, P.TALLER_READ, P.TALLER_OPERATE,
    P.REPORTS_READ, P.FINANCE_READ,
    P.REFERENCES_READ, P.PRICING_READ, P.COMPANY_READ, P.MEMBERS_READ,
    P.ACCOUNT_READ],
  // SECRETARIA: sin permisos de módulos por ahora; solo su cuenta (aterriza en /cuenta). El servidor
  // ya le permite leer clientes y el Taller, pero la interfaz aún no se abre.
  SECRETARIA: [P.ACCOUNT_READ],
});

const permissionsByModule = Object.freeze({
  reportes: [P.DASHBOARD_READ, P.REPORTS_READ, P.CLIENTS_READ, P.QUOTES_READ,
    P.SALES_READ, P.PROVIDERS_READ, P.PURCHASES_READ, P.INVENTORY_READ,
    P.WORKS_READ, P.FINANCE_READ],
  trabajos: [P.DASHBOARD_READ, P.WORKS_READ, P.WORKS_OPERATE],
  inventario: [P.DASHBOARD_READ, P.INVENTORY_READ],
  clientes: [P.DASHBOARD_READ, P.CLIENTS_READ],
  cotizaciones: [P.DASHBOARD_READ, P.QUOTES_READ, P.INVENTORY_READ,
    P.CLIENTS_READ, P.REFERENCES_READ, P.PRICING_READ],
  ventas: [P.DASHBOARD_READ, P.SALES_READ],
  proveedores: [P.DASHBOARD_READ, P.PROVIDERS_READ],
  ordenes_compra: [P.DASHBOARD_READ, P.PURCHASES_READ, P.PROVIDERS_READ,
    P.INVENTORY_READ],
  recepciones: [P.DASHBOARD_READ, P.PURCHASES_READ, P.INVENTORY_READ],
  compras: [P.DASHBOARD_READ, P.PURCHASES_READ, P.INVENTORY_READ],
  empresa: [P.DASHBOARD_READ, P.COMPANY_READ],
  empleados: [P.DASHBOARD_READ, P.MEMBERS_READ],
  veterinaria_asignada: [P.VETERINARIA_READ],
});

const modulePaths = Object.freeze({
  reportes: "/reportes",
  trabajos: "/trabajos",
  inventario: "/inventario",
  clientes: "/clientes",
  cotizaciones: "/cotizaciones",
  ventas: "/ventas",
  proveedores: "/proveedores",
  ordenes_compra: "/ordenes-compra",
  recepciones: "/recepciones",
  compras: "/compras",
  empresa: "/empresa",
  empleados: "/empleados",
  veterinaria_asignada: "/clinica-veterinaria",
  veterinaria_recepcion: "/clinica-veterinaria",
  veterinaria_triage: "/clinica-veterinaria",
});

const routePermissions = Object.freeze([
  [/^\/(dashboard|resumen)\/?$/, P.DASHBOARD_READ],
  [/^\/clientes(?:\/|$)/, P.CLIENTS_READ],
  [/^\/cotizaciones(?:\/|$)/, P.QUOTES_READ],
  [/^\/ventas(?:\/|$)/, P.SALES_READ],
  [/^\/proveedores(?:\/|$)/, P.PROVIDERS_READ],
  [/^\/(ordenes-compra|recepciones|compras)(?:\/|$)/, P.PURCHASES_READ],
  [/^\/inventario(?:\/|$)/, P.INVENTORY_READ],
  [/^\/trabajos(?:\/|$)/, P.WORKS_READ],
  [/^\/taller(?:\/|$)/, P.TALLER_READ],
  [/^\/(reportes|estadisticas)(?:\/|$)/, P.REPORTS_READ],
  [/^\/finanzas(?:\/|$)/, P.FINANCE_READ],
  [/^\/valorizacion(?:\/|$)/, P.PRICING_READ],
  [/^\/empresa(?:\/|$)/, P.COMPANY_READ],
  [/^\/empleados(?:\/|$)/, P.MEMBERS_READ],
  [/^\/clinica-veterinaria(?:\/|$)/, P.VETERINARIA_READ],
  [/^\/cuenta(?:\/|$)/, P.ACCOUNT_READ],
]);

const routeModules = Object.freeze([
  [/^\/(dashboard|resumen)\/?$/, "reportes"],
  [/^\/clientes(?:\/|$)/, "clientes"],
  [/^\/cotizaciones(?:\/|$)/, "cotizaciones"],
  [/^\/ventas(?:\/|$)/, "ventas"],
  [/^\/proveedores(?:\/|$)/, "proveedores"],
  [/^\/ordenes-compra(?:\/|$)/, "ordenes_compra"],
  [/^\/recepciones(?:\/|$)/, "recepciones"],
  [/^\/compras(?:\/|$)/, "compras"],
  [/^\/inventario(?:\/|$)/, "inventario"],
  [/^\/trabajos(?:\/|$)/, "trabajos"],
  [/^\/(reportes|estadisticas)(?:\/|$)/, "reportes"],
  [/^\/empresa(?:\/|$)/, "empresa"],
  [/^\/empleados(?:\/|$)/, "empleados"],
  [/^\/clinica-veterinaria(?:\/|$)/, "veterinaria_asignada"],
]);

export function normalizeBusinessRole(role) {
  return String(role || "").trim().toUpperCase();
}

export function isBusinessRole(role) {
  return BUSINESS_ROLES.includes(normalizeBusinessRole(role));
}

function normalizeBusinessAccess(access) {
  if (typeof access === "string") return {role: normalizeBusinessRole(access), modules: null};
  const role = normalizeBusinessRole(access?.role || access?.rol);
  const profileId = String(access?.profileId || access?.perfilId || "").trim();
  const modules = profileId
    ? [...new Set((access?.modules || access?.modulos || [])
      .map((moduleId) => String(moduleId || "").trim())
      .filter((moduleId) => BUSINESS_MODULES.includes(moduleId) &&
        (role === "MEMBER" || !veterinaryProfileModules.includes(moduleId))))]
    : null;
  return {role, modules};
}

function veterinaryProfileScope({role, modules}) {
  if (role !== "MEMBER" || !modules) return null;
  return Object.entries(VETERINARY_PROFILE_MODULES).find(([, moduleId]) => modules.includes(moduleId))?.[0] ?? null;
}

export function getVeterinaryProfileScope(access) {
  return veterinaryProfileScope(normalizeBusinessAccess(access));
}

export function hasBusinessPermission(access, permission) {
  const normalized = normalizeBusinessAccess(access);
  if (!normalized.modules) {
    return (permissionsByRole[normalized.role] || []).includes(permission);
  }
  if (permission === P.ACCOUNT_READ) return true;
  return normalized.modules.some((moduleId) =>
    (permissionsByModule[moduleId] || []).includes(permission)
  );
}

// Módulos verticales: una ruta bajo el basePath de un módulo del registro exige
// que el negocio lo tenga habilitado, además del permiso normal. Sin la opción
// enabledModules, o con acceso en string, quedan denegadas. Las rutas del Core
// no pasan por esta comprobación.
function findVerticalModule(pathname, registry) {
  return registry.find(({basePath}) =>
    typeof basePath === "string" && basePath.length > 1 && basePath.startsWith("/") &&
    (pathname === basePath || pathname.startsWith(`${basePath}/`))
  );
}

function isVerticalPathEnabled(access, pathname, {enabledModules, registry = VERTICAL_MODULES} = {}) {
  const vertical = findVerticalModule(pathname, registry);
  if (!vertical) return true;
  return typeof access !== "string" &&
    Array.isArray(enabledModules) &&
    enabledModules.includes(vertical.id);
}

// Opciones de acceso a rutas para el negocio activo de la sesión: los módulos
// verticales habilitados vienen de negocios/{businessId}.modulosHabilitados.
export function getBusinessPathOptions(business) {
  return {enabledModules: getEnabledVerticalModules(business)};
}

// ¿La ruta existe en la aplicación (Core o módulo vertical)? Distingue una ruta
// sin permiso (se redirige al inicio) de una ruta que no existe (página 404).
export function isKnownBusinessPath(pathname, {registry = VERTICAL_MODULES} = {}) {
  return Boolean(findVerticalModule(pathname, registry)) ||
    routePermissions.some(([pattern]) => pattern.test(pathname));
}

export function canAccessBusinessPath(access, pathname, options = {}) {
  if (!isVerticalPathEnabled(access, pathname, options)) return false;
  const normalized = normalizeBusinessAccess(access);
  if (normalized.modules) {
    if (/^\/cuenta(?:\/|$)/.test(pathname)) return true;
    const moduleMatch = routeModules.find(([pattern]) => pattern.test(pathname));
    if (moduleMatch?.[1] === VETERINARY_PROFILE_MODULES.asignado) {
      const scope = veterinaryProfileScope(normalized);
      if (scope === "asignado") return true;
      if (scope === "secretaria") {
        return [
          /^\/clinica-veterinaria\/?$/,
          /^\/clinica-veterinaria\/(agenda(?:\/nueva)?|ventas(?:\/nueva)?)\/?$/,
          /^\/clinica-veterinaria\/recepcion(?:\/(boxes|clientes|pacientes(?:\/nuevo)?))?\/?$/,
          /^\/clinica-veterinaria\/(citas\/[^/]+|ordenes(?:\/[^/]+)?)\/?$/,
        ].some((pathPattern) => pathPattern.test(pathname));
      }
      return scope === "tecnico" && /^\/clinica-veterinaria\/?$/.test(pathname);
    }
    return Boolean(moduleMatch && normalized.modules.includes(moduleMatch[1]));
  }
  const match = routePermissions.find(([pattern]) => pattern.test(pathname));
  return Boolean(match && hasBusinessPermission(normalized.role, match[1]));
}

function resolveDefaultBusinessPath(access) {
  const normalized = normalizeBusinessAccess(access);
  if (normalized.modules) {
    const firstModule = BUSINESS_MODULES.find((moduleId) => normalized.modules.includes(moduleId));
    return modulePaths[firstModule] || "/cuenta";
  }
  const normalizedRole = normalized.role;
  if (["OWNER", "ADMIN", "FINANZAS"].includes(normalizedRole)) return "/reportes";
  if (normalizedRole === "VENTAS") return "/cotizaciones";
  if (normalizedRole === "COMPRAS") return "/ordenes-compra";
  if (normalizedRole === "TECNICO") return "/trabajos";
  // SECRETARIA aún no tiene módulos: aterriza en su cuenta.
  if (normalizedRole === "SECRETARIA") return "/cuenta";
  return "/cotizaciones";
}

// Aterrizaje cuando el inicio del rol es una ruta que el rubro oculta del menú (SPEC 038: hoy,
// el TECNICO de Taller y Veterinaria aterrizaría en /trabajos). Primero el módulo del rubro
// (Taller: /taller), luego Inventario; solo se elige una ruta que el rol puede abrir según
// canAccessBusinessPath. Si ninguna, /cuenta. `access` es el negocio activo (trae rubroCodigo
// y modulosHabilitados); con un rol en string no hay rubro y no se llega aquí.
function resolveVisibleLanding(access, hiddenPaths, options) {
  const enabledModules = options.enabledModules ?? getEnabledVerticalModules(access);
  const pathOptions = {...options, enabledModules};
  const moduleBasePaths = getPrimaryVerticalModules(access)
    .map((id) => VERTICAL_MODULES.find((module) => module.id === id)?.basePath)
    .filter(Boolean);
  const candidate = [...moduleBasePaths, "/inventario"].find((path) =>
    !hiddenPaths.includes(path) && canAccessBusinessPath(access, path, pathOptions)
  );
  return candidate || "/cuenta";
}

export function getDefaultBusinessPath(access, options = {}) {
  const landing = resolveDefaultBusinessPath(access);
  const hiddenPaths = getHiddenCorePaths(access);
  if (hiddenPaths.includes(landing)) return resolveVisibleLanding(access, hiddenPaths, options);
  return isVerticalPathEnabled(access, landing, options) ? landing : "/cuenta";
}

export function filterNavigationSections(sections, access, options = {}) {
  const veterinaryScope = getVeterinaryProfileScope(access);
  const filterItem = (item) => {
    if (!canAccessBusinessPath(access, item.to, options)) return null;
    if (item.requiredPermission && !hasBusinessPermission(access, item.requiredPermission)) return null;
    if (!Array.isArray(item.children)) {
      return item.veterinaryStaffLabel && veterinaryScope === "tecnico"
        ? {...item, label: item.veterinaryStaffLabel, title: item.veterinaryStaffLabel}
        : item;
    }
    const children = item.children.map(filterItem).filter(Boolean);
    return children.length ? {...item, children} : null;
  };
  return sections
    .map((section) => ({
      ...section,
      items: section.items.map(filterItem).filter(Boolean),
    }))
    .filter((section) => section.items.length > 0);
}
