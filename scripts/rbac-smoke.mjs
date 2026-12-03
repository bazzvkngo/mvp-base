import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {
  ASSIGNABLE_BUSINESS_ROLES,
  BUSINESS_PERMISSIONS,
  BUSINESS_MODULES,
  BUSINESS_ROLES,
  canAccessBusinessPath,
  filterNavigationSections,
  getBusinessPathOptions,
  getDefaultBusinessPath,
  getVeterinaryProfileScope,
  hasBusinessPermission,
  normalizeBusinessRole,
} from "../src/domain/rbac.mjs";

const require = createRequire(import.meta.url);
const backendRbac = require("../functions/rbac.js");
const tallerRbac = require("../functions/tallerAccess.js");
const {crearVentaHandler} = require("../functions/salePersistence.js");
const {crearCompraHandler} = require("../functions/purchasePersistence.js");
const {obtenerBalanceTrabajoHandler} = require("../functions/workBalance.js");

assert.deepEqual(ASSIGNABLE_BUSINESS_ROLES, ["ADMIN", "VENTAS", "COMPRAS", "TECNICO", "FINANZAS", "MEMBER", "SECRETARIA"]);
assert.ok(BUSINESS_ROLES.includes("MEMBER"));
assert.ok(ASSIGNABLE_BUSINESS_ROLES.includes("MEMBER"));
assert.ok(!BUSINESS_ROLES.includes("PLATFORM_SUPERADMIN"));
assert.deepEqual(backendRbac.BUSINESS_ROLES, BUSINESS_ROLES);
assert.deepEqual(backendRbac.ASSIGNABLE_BUSINESS_ROLES, ASSIGNABLE_BUSINESS_ROLES);
assert.equal(Object.hasOwn(backendRbac, "TALLER_MANAGEMENT_ROLES"), false);
assert.equal(Object.hasOwn(backendRbac, "TALLER_CREATION_ROLES"), false);
assert.deepEqual(tallerRbac.TALLER_MANAGEMENT_ROLES, ["OWNER", "ADMIN"]);
assert.deepEqual(tallerRbac.TALLER_CREATION_ROLES, ["OWNER", "ADMIN", "TECNICO"]);
console.log("OK RBAC: perfiles predefinidos compatibles y Colaborador asignable");

// SECRETARIA (etapa 1): existe como rol y se puede invitar, pero no tiene acceso a datos del negocio.
{
  const {BUSINESS_ROLE_LABELS} = await import("../src/domain/rbac.mjs");
  const legacyRoles = ["OWNER", "ADMIN", "VENTAS", "COMPRAS", "TECNICO", "FINANZAS", "MEMBER"];
  assert.ok(BUSINESS_ROLES.includes("SECRETARIA") && ASSIGNABLE_BUSINESS_ROLES.includes("SECRETARIA"));
  assert.equal(BUSINESS_ROLE_LABELS.SECRETARIA, "Secretaria");
  assert.equal(normalizeBusinessRole(" secretaria "), "SECRETARIA");
  // Solo su cuenta: ningún otro permiso, ni de lectura ni de escritura ni de costos (tampoco el inicio).
  const granted = Object.values(BUSINESS_PERMISSIONS).filter((permission) => hasBusinessPermission("SECRETARIA", permission)).sort();
  assert.deepEqual(granted, [BUSINESS_PERMISSIONS.ACCOUNT_READ]);
  assert.equal(hasBusinessPermission("SECRETARIA", BUSINESS_PERMISSIONS.DASHBOARD_READ), false);
  for (const path of ["/clientes", "/cotizaciones", "/ventas", "/inventario", "/compras", "/trabajos", "/reportes", "/finanzas", "/empleados", "/empresa", "/taller"]) {
    assert.equal(canAccessBusinessPath("SECRETARIA", path), false, `SECRETARIA no debe abrir ${path}`);
  }
  assert.equal(getDefaultBusinessPath("SECRETARIA"), "/cuenta");
  // Ningún grupo *_ROLES del backend (escritura, balance, taller, valor por defecto de acceso a datos) la incluye.
  const groups = Object.entries(backendRbac).filter(([name, value]) =>
    name.endsWith("_ROLES") && !["BUSINESS_ROLES", "ASSIGNABLE_BUSINESS_ROLES"].includes(name) && Array.isArray(value));
  assert.ok(groups.length >= 8, "debe haber grupos *_ROLES que revisar");
  for (const [name, roles] of groups) assert.equal(roles.includes("SECRETARIA"), false, `${name} no debe incluir SECRETARIA`);
  for (const [name, roles] of Object.entries(tallerRbac).filter(([key, value]) => key.endsWith("_ROLES") && Array.isArray(value))) {
    assert.equal(roles.includes("SECRETARIA"), false, `taller ${name} no debe incluir SECRETARIA`);
  }
  // El valor por defecto de requireBusinessAccess es una lista explícita de los 7 roles actuales.
  assert.deepEqual(backendRbac.ROLES_CON_ACCESO_A_DATOS_DEL_NEGOCIO, legacyRoles);
  assert.equal(backendRbac.ROLES_CON_ACCESO_A_DATOS_DEL_NEGOCIO.includes("SECRETARIA"), false, "SECRETARIA no puede estar en el acceso por defecto a datos del negocio");
  // Una llamada sin lista de roles rechaza a SECRETARIA y sigue admitiendo a los roles actuales.
  const {requireBusinessAccess, setActiveBusinessHandler} = require("../functions/businessOnboarding.js");
  class FakeHttpsError extends Error {constructor(code, message) {super(message); this.code = code;}}
  const fakeDb = (rol) => {
    const docs = {
      "usuarios/u1": {},
      "negocios/b1": {estado: "activo"},
      "membresias/b1__u1": {uid: "u1", negocioId: "b1", estado: "activo", rol},
    };
    const snapshot = (path) => ({id: path.split("/").pop(), exists: path in docs, data: () => docs[path]});
    const reference = (path) => ({
      get: async () => snapshot(path),
      set: async (value) => { docs[path] = {...(docs[path] || {}), ...value}; },
      collection: (name) => ({doc: (id) => reference(`${path}/${name}/${id}`)}),
    });
    return {collection: (name) => ({doc: (id) => reference(`${name}/${id}`)}), docs};
  };
  const request = {auth: {uid: "u1"}, data: {businessId: "b1"}};
  const callWithoutRoles = (rol) => requireBusinessAccess(request, {db: fakeDb(rol), HttpsError: FakeHttpsError});
  await assert.rejects(() => callWithoutRoles("SECRETARIA"), (error) => error.code === "permission-denied");
  for (const role of legacyRoles) assert.equal((await callWithoutRoles(role)).membership.rol, role);
  // Con roles explícitos que la listan (como setActiveBusinessHandler) sí pasa: solo fija el negocio activo.
  const explicit = await requireBusinessAccess(request, {db: fakeDb("SECRETARIA"), HttpsError: FakeHttpsError}, {roles: BUSINESS_ROLES});
  assert.equal(explicit.membership.rol, "SECRETARIA");
  const activeDb = fakeDb("SECRETARIA");
  const activeResult = await setActiveBusinessHandler(request, {db: activeDb, HttpsError: FakeHttpsError, FieldValue: {serverTimestamp: () => "ts"}}).catch((error) => error);
  assert.notEqual(activeResult?.code, "permission-denied", "SECRETARIA debe poder fijar el negocio activo");
  assert.equal(activeDb.docs["usuarios/u1"].negocioActivoId, "b1");
}
console.log("OK RBAC: SECRETARIA sin acceso a datos y valor por defecto de requireBusinessAccess sin ella");

const P = BUSINESS_PERMISSIONS;
assert.deepEqual(
  tallerRbac.INVENTORY_COSTS_READ_ROLES,
  BUSINESS_ROLES.filter((role) => hasBusinessPermission(role, P.INVENTORY_COSTS_READ))
);
assert.deepEqual(
  tallerRbac.PRICING_READ_ROLES,
  BUSINESS_ROLES.filter((role) => hasBusinessPermission(role, P.PRICING_READ))
);
const {hasTallerCapability, requireTallerAccess} = tallerRbac;
const workshopCapabilities = {read: P.TALLER_READ, operate: P.TALLER_OPERATE,
  create: P.TALLER_CREATE, approve: P.TALLER_MANAGE, manage: P.TALLER_MANAGE};
for (const role of BUSINESS_ROLES) {
  for (const [capability, permission] of Object.entries(workshopCapabilities)) {
    assert.equal(hasTallerCapability({rol: role}, capability), hasBusinessPermission(role, permission),
      `${role}: ${capability} debe coincidir entre UI y backend`);
  }
  assert.equal(
    hasTallerCapability({rol: role}, "costs"),
    hasBusinessPermission(role, P.TALLER_READ) && hasBusinessPermission(role, P.INVENTORY_COSTS_READ),
    `${role}: costs debe derivar de INVENTORY_COSTS_READ para roles con acceso a Taller`
  );
}
assert.equal(hasBusinessPermission("VENTAS", P.SALES_WRITE), true);
assert.equal(hasBusinessPermission("VENTAS", P.PURCHASES_READ), false);
assert.equal(hasBusinessPermission("COMPRAS", P.PURCHASES_WRITE), true);
assert.equal(hasBusinessPermission("COMPRAS", P.SALES_READ), false);
assert.equal(hasBusinessPermission("TECNICO", P.WORKS_OPERATE), true);
assert.equal(hasBusinessPermission("TECNICO", P.PROFITABILITY_READ), false);
// Decisión de Bruno: el técnico ve costos de inventario, y nada más que eso.
assert.equal(hasBusinessPermission("TECNICO", P.INVENTORY_COSTS_READ), true);
for (const permission of [P.INVENTORY_WRITE, P.PURCHASES_READ, P.PURCHASES_WRITE, P.SALES_READ, P.FINANCE_READ, P.REPORTS_READ, P.PRICING_READ]) {
  assert.equal(hasBusinessPermission("TECNICO", permission), false, `TECNICO no debe tener ${permission}`);
}
assert.equal(hasBusinessPermission("VENTAS", P.INVENTORY_COSTS_READ), false, "VENTAS sigue sin costos de inventario");
assert.equal(canAccessBusinessPath("TECNICO", "/inventario"), true);
assert.equal(canAccessBusinessPath("TECNICO", "/compras"), false);
assert.equal(canAccessBusinessPath("TECNICO", "/ordenes-compra"), false);
assert.equal(canAccessBusinessPath("TECNICO", "/ventas"), false);
// Un perfil por módulos no hereda el permiso del rol.
assert.equal(hasBusinessPermission({role: "TECNICO", profileId: "p", modules: ["inventario"]}, P.INVENTORY_COSTS_READ), false);
// El historial de adquisiciones de la ficha de Inventario sigue la regla de
// adquisicionesInventario: la lista de roles se lee de firestore.rules y debe
// coincidir con quienes tienen PURCHASES_READ, que es lo que usa la interfaz.
const rulesSource = readFileSync(new URL("../firestore.rules", import.meta.url), "utf8");
const acquisitionRead = rulesSource.match(/match \/adquisicionesInventario\/\{adquisicionId\} \{\s*allow read: if hasBusinessModuleAccess\(businessId, \[([^\]]*)\]/);
assert.ok(acquisitionRead, "no se encontró la regla de lectura de adquisicionesInventario");
const acquisitionRoles = [...acquisitionRead[1].matchAll(/"([A-Z]+)"/g)].map((match) => match[1]).sort();
assert.deepEqual(BUSINESS_ROLES.filter((role) => hasBusinessPermission(role, P.PURCHASES_READ)).sort(), acquisitionRoles);
assert.equal(acquisitionRoles.includes("TECNICO"), false);
const inventorySource = readFileSync(new URL("../src/features/inventory/InventoryManager.jsx", import.meta.url), "utf8");
assert.match(inventorySource, /const canReadAcquisitions = showAmounts && canReadCosts && hasBusinessPermission\(role, BUSINESS_PERMISSIONS\.PURCHASES_READ\)/);
assert.match(inventorySource, /if \(!businessId \|\| !canReadAcquisitions \|\|/, "sin permiso no se consulta adquisiciones");
assert.match(inventorySource, /showAmounts=\{showAmounts\} showCosts=\{canReadCosts\} showAcquisitions=\{canReadAcquisitions\}/);
assert.match(inventorySource, /\{showAmounts && showAcquisitions && adapted\.tipoItem === "producto" && <AcquisitionHistory/);
assert.match(inventorySource, /\{showCosts && <Detail label="Costo promedio neto"/, "los costos de la ficha siguen declarados, y la sección entera solo se dibuja con showAmounts");
// Decisión de producto: en Proyectos y trabajos solo OWNER, ADMIN y FINANZAS ven montos; en Inventario no los ven TECNICO ni MEMBER (OWNER, ADMIN, FINANZAS, VENTAS y COMPRAS siguen igual). Es un filtro de pantalla: los permisos de arriba no cambian.
{
  const {canViewWorkBalance, canViewWorkCosts} = await import("../src/domain/workModel.mjs");
  // SPEC 042: costos operativos de Trabajos (OWNER, ADMIN, FINANZAS) y balance/ganancia (solo OWNER y FINANZAS).
  assert.deepEqual(BUSINESS_ROLES.filter((role) => canViewWorkCosts(role)).sort(), ["ADMIN", "FINANZAS", "OWNER"]);
  assert.deepEqual(BUSINESS_ROLES.filter((role) => canViewWorkBalance(role)).sort(), ["FINANZAS", "OWNER"]);
  assert.equal(canViewWorkCosts("TECNICO"), false);
  assert.equal(canViewWorkBalance("TECNICO"), false);
  assert.match(inventorySource, /const showAmounts = !\["TECNICO", "MEMBER"\]\.includes\(normalizeBusinessRole\(role\)\);/, "Inventario: TECNICO y MEMBER no ven montos");
  assert.equal(/canViewWorkProfitability|canViewWorkCosts|canViewWorkBalance/.test(inventorySource), false, "Inventario ya no depende de la regla de Proyectos y trabajos");
  // Solo cuentan los roles que abren Inventario (INVENTORY_READ); SECRETARIA no entra.
  const inventoryAmountRoles = BUSINESS_ROLES.filter((role) => hasBusinessPermission(role, P.INVENTORY_READ) && !["TECNICO", "MEMBER"].includes(normalizeBusinessRole(role))).sort();
  assert.deepEqual(inventoryAmountRoles, ["ADMIN", "COMPRAS", "FINANZAS", "OWNER", "VENTAS"], "Inventario muestra montos a OWNER, ADMIN, FINANZAS, VENTAS y COMPRAS");
}
assert.equal(/\{showCosts && adapted\.tipoItem === "producto" && <AcquisitionHistory/.test(inventorySource), false);
assert.equal(hasBusinessPermission("TECNICO", P.INVENTORY_COSTS_READ) && !hasBusinessPermission("TECNICO", P.PURCHASES_READ), true, "TECNICO ve costos pero no el historial");
assert.equal(hasBusinessPermission("FINANZAS", P.PROFITABILITY_READ), true);
// SPEC 042: ADMIN no ve ganancia, margen ni balance; OWNER y FINANZAS sí. ADMIN conserva todo lo demás.
{
  const profitabilityRoles = BUSINESS_ROLES.filter((role) => hasBusinessPermission(role, P.PROFITABILITY_READ)).sort();
  assert.deepEqual(profitabilityRoles, ["FINANZAS", "OWNER"], "profitability.read: solo OWNER y FINANZAS");
  assert.equal(hasBusinessPermission("OWNER", P.PROFITABILITY_READ), true);
  assert.equal(hasBusinessPermission("ADMIN", P.PROFITABILITY_READ), false);
  assert.equal(hasBusinessPermission({role: "ADMIN"}, P.PROFITABILITY_READ), false, "también con el negocio activo como objeto");
  assert.deepEqual(
    Object.values(P).filter((permission) => hasBusinessPermission("ADMIN", permission)),
    Object.values(P).filter((permission) => ![P.MEMBERS_MANAGE, P.PROFITABILITY_READ].includes(permission)),
    "ADMIN tiene todos los permisos salvo members.manage y profitability.read"
  );
  assert.deepEqual(
    Object.values(P).filter((permission) => hasBusinessPermission("OWNER", permission)),
    Object.values(P),
    "OWNER conserva todos los permisos"
  );
  for (const permission of [P.SALES_READ, P.SALES_WRITE, P.QUOTES_WRITE, P.PRICING_READ, P.INVENTORY_COSTS_READ,
    P.PURCHASES_READ, P.WORKS_READ, P.WORKS_MANAGE, P.REPORTS_READ, P.FINANCE_READ, P.FINANCE_WRITE]) {
    assert.equal(hasBusinessPermission("ADMIN", permission), true, `ADMIN conserva ${permission}`);
  }
  assert.equal(canAccessBusinessPath("ADMIN", "/reportes"), true, "ADMIN sigue abriendo Reportes (Ventas y Compras)");
  assert.equal(canAccessBusinessPath("ADMIN", "/ventas"), true);
  assert.equal(canAccessBusinessPath("ADMIN", "/trabajos"), true);
  // Paridad con el backend: la callable del balance acepta exactamente a quienes tienen profitability.read.
  assert.deepEqual([...backendRbac.BALANCE_READ_ROLES].sort(), profitabilityRoles, "BALANCE_READ_ROLES coincide con profitability.read");
  assert.equal(backendRbac.BALANCE_READ_ROLES.includes("ADMIN"), false);
  assert.equal(backendRbac.FINANCE_WRITE_ROLES.includes("ADMIN"), true, "ADMIN sigue escribiendo finanzas");
}
assert.equal(hasBusinessPermission("FINANZAS", P.COMPANY_WRITE), false);
assert.equal(hasBusinessPermission("MEMBER", P.CLIENTS_READ), true);
assert.equal(hasBusinessPermission("MEMBER", P.CLIENTS_WRITE), false);

let tallerAccessOptions;
const tallerContext = {membership: {rol: "OWNER"}};
const resolvedTallerContext = await requireTallerAccess(
  {auth: {uid: "owner"}, data: {businessId: "business"}},
  {
    db: {},
    HttpsError: class HttpsError extends Error {},
    requireBusinessAccess: async (_request, _dependencies, options) => {
      tallerAccessOptions = options;
      return tallerContext;
    },
  },
  "read"
);
assert.equal(resolvedTallerContext, tallerContext);
assert.equal(tallerAccessOptions.requiredVerticalModule, "taller");
assert.equal(tallerAccessOptions.requiresVerifiedBusiness, true);
assert.equal(Object.hasOwn(tallerAccessOptions, "moduleId"), false);
console.log("OK RBAC: matriz mínima por dominio y compatibilidad MEMBER");

assert.equal(canAccessBusinessPath("VENTAS", "/ventas/nueva"), true);
assert.equal(canAccessBusinessPath("VENTAS", "/compras"), false);
assert.equal(canAccessBusinessPath("COMPRAS", "/ordenes-compra/nueva"), true);
assert.equal(canAccessBusinessPath("COMPRAS", "/ventas"), false);
assert.equal(canAccessBusinessPath("TECNICO", "/trabajos"), true);
const tallerEnabled = {enabledModules: ["taller"]};
assert.equal(canAccessBusinessPath({role: "TECNICO"}, "/taller/ordenes"), false);
assert.equal(canAccessBusinessPath({role: "TECNICO"}, "/taller/ordenes", tallerEnabled), true);
assert.equal(canAccessBusinessPath({role: "VENTAS"}, "/taller/ordenes", tallerEnabled), false);
assert.equal(canAccessBusinessPath("TECNICO", "/reportes"), false);
assert.equal(canAccessBusinessPath("FINANZAS", "/reportes"), true);
assert.equal(canAccessBusinessPath("FINANZAS", "/empresa"), false);
assert.equal(getDefaultBusinessPath("OWNER"), "/reportes");
assert.equal(getDefaultBusinessPath("ADMIN"), "/reportes");
assert.equal(getDefaultBusinessPath("FINANZAS"), "/reportes");
assert.equal(getDefaultBusinessPath("VENTAS"), "/cotizaciones");
assert.equal(getDefaultBusinessPath("COMPRAS"), "/ordenes-compra");
assert.equal(getDefaultBusinessPath("TECNICO"), "/trabajos");
assert.equal(getDefaultBusinessPath("MEMBER"), "/cotizaciones");
for (const role of BUSINESS_ROLES) {
  assert.equal(canAccessBusinessPath(role, getDefaultBusinessPath(role)), true);
}
console.log("OK RBAC: rutas y redirecciones seguras por rol");

const customAccess = {role: "MEMBER", profileId: "profile-1", modules: ["clientes", "ventas"]};
assert.deepEqual(BUSINESS_MODULES.slice(0, 3), ["reportes", "trabajos", "inventario"]);
assert.equal(canAccessBusinessPath(customAccess, "/clientes"), true);
assert.equal(canAccessBusinessPath(customAccess, "/ventas/venta-1"), true);
assert.equal(canAccessBusinessPath(customAccess, "/cotizaciones"), false);
assert.equal(canAccessBusinessPath(customAccess, "/cuenta"), true);
assert.equal(hasBusinessPermission(customAccess, P.CLIENTS_READ), true);
assert.equal(hasBusinessPermission(customAccess, P.CLIENTS_WRITE), false);
assert.equal(getDefaultBusinessPath(customAccess), "/clientes");
assert.equal(getDefaultBusinessPath({role: "MEMBER", profileId: "empty", modules: []}), "/cuenta");
console.log("OK RBAC: perfil personalizado limita módulos y resuelve landing determinista");

// Módulos verticales (SPEC 031). El registro real nace vacío; aquí se inyecta un
// registro de prueba. Su basePath solapa a propósito con /clientes para probar
// la regla completa: el módulo habilitado Y el permiso normal de la ruta
// (clients.read). Las rutas del Core no cambian con el registro vacío.
const testRegistry = Object.freeze([{id: "prueba", label: "Prueba", basePath: "/clientes"}]);
const withModule = {enabledModules: ["prueba"], registry: testRegistry};
const withoutModule = {enabledModules: [], registry: testRegistry};
assert.equal(canAccessBusinessPath({role: "VENTAS"}, "/clientes", {registry: testRegistry}), false, "sin enabledModules queda denegada");
assert.equal(canAccessBusinessPath({role: "VENTAS"}, "/clientes", withoutModule), false, "modulo no habilitado");
assert.equal(canAccessBusinessPath({role: "VENTAS"}, "/clientes", {enabledModules: ["otro"], registry: testRegistry}), false);
assert.equal(canAccessBusinessPath({role: "VENTAS"}, "/clientes", withModule), true, "habilitado mas permiso");
assert.equal(canAccessBusinessPath({role: "VENTAS"}, "/clientes/cliente-1", withModule), true);
assert.equal(canAccessBusinessPath({role: "TECNICO"}, "/clientes", withModule), false, "habilitado pero sin permiso");
assert.equal(canAccessBusinessPath("VENTAS", "/clientes", withModule), false, "acceso en string: vertical denegada");
// Un vertical sin permiso propio en rbac queda denegado aunque este habilitado, y
// los perfiles por modulos nunca lo incluyen.
const isolatedRegistry = Object.freeze([{id: "aislado", label: "Aislado", basePath: "/modulo-aislado"}]);
const isolatedEnabled = {enabledModules: ["aislado"], registry: isolatedRegistry};
assert.equal(canAccessBusinessPath({role: "OWNER"}, "/modulo-aislado", isolatedEnabled), false, "sin permiso en rbac");
assert.equal(canAccessBusinessPath({role: "MEMBER", profileId: "p", modules: ["clientes", "ventas"]}, "/modulo-aislado/x", isolatedEnabled), false, "los perfiles por modulos no incluyen verticales");
assert.equal(canAccessBusinessPath({role: "VENTAS"}, "/ventas", withoutModule), true, "rutas del Core no cambian");
assert.equal(canAccessBusinessPath("VENTAS", "/ventas"), true);
assert.equal(canAccessBusinessPath({role: "OWNER"}, "/reportes", withoutModule), true);
// getDefaultBusinessPath nunca aterriza en un vertical deshabilitado.
const landingRegistry = Object.freeze([{id: "aterrizaje", label: "Aterrizaje", basePath: "/reportes"}]);
assert.equal(getDefaultBusinessPath({role: "OWNER"}, {enabledModules: [], registry: landingRegistry}), "/cuenta");
assert.equal(getDefaultBusinessPath({role: "OWNER"}, {registry: landingRegistry}), "/cuenta");
assert.equal(getDefaultBusinessPath("OWNER", {enabledModules: ["aterrizaje"], registry: landingRegistry}), "/cuenta");
assert.equal(getDefaultBusinessPath({role: "OWNER"}, {enabledModules: ["aterrizaje"], registry: landingRegistry}), "/reportes");
assert.equal(getDefaultBusinessPath({role: "VENTAS"}, {registry: landingRegistry}), "/cotizaciones");
// Menú: el ítem vertical solo aparece habilitado.
const verticalMenu = [{label: "Modulos", items: [{
  to: "/clientes",
  children: [
    {to: "/clientes/listado"},
    {to: "/clientes/administracion", requiredPermission: P.CLIENTS_WRITE},
  ],
}, {to: "/ventas"}]}];
const menuTargets = (options) => filterNavigationSections(verticalMenu, {role: "OWNER"}, options).flatMap((section) => section.items.map((item) => item.to));
assert.deepEqual(menuTargets(withoutModule), ["/ventas"]);
assert.deepEqual(menuTargets(withModule), ["/clientes", "/ventas"]);
const ownerNestedTargets = filterNavigationSections(verticalMenu, {role: "OWNER"}, withModule)[0].items[0].children.map((item) => item.to);
const technicianNestedTargets = filterNavigationSections(verticalMenu, {role: "TECNICO"}, withModule);
assert.deepEqual(ownerNestedTargets, ["/clientes/listado", "/clientes/administracion"]);
assert.deepEqual(technicianNestedTargets, [], "sin acceso al padre no se filtran hijos aislados");
const readOnlyNestedTargets = filterNavigationSections(verticalMenu, {role: "VENTAS"}, withModule)[0].items[0].children.map((item) => item.to);
assert.deepEqual(readOnlyNestedTargets, ["/clientes/listado", "/clientes/administracion"], "VENTAS conserva clients.write");
const memberNestedTargets = filterNavigationSections(verticalMenu, {role: "MEMBER"}, withModule)[0].items[0].children.map((item) => item.to);
assert.deepEqual(memberNestedTargets, ["/clientes/listado"], "requiredPermission oculta acciones de administración");
const tallerMenu = [{label: "Módulos", items: [{
  to: "/taller",
  children: [
    {to: "/taller/ordenes"},
    {to: "/taller/vehiculos"},
    {to: "/taller/plazas", requiredPermission: P.TALLER_MANAGE},
  ],
}]}];
const tallerMenuOptions = getBusinessPathOptions({modulosHabilitados: ["taller"]});
const tallerTargetsFor = (role) => filterNavigationSections(tallerMenu, {role}, tallerMenuOptions)[0]
  .items[0].children.map((item) => item.to);
assert.deepEqual(tallerTargetsFor("OWNER"), ["/taller/ordenes", "/taller/vehiculos", "/taller/plazas"]);
assert.deepEqual(tallerTargetsFor("ADMIN"), ["/taller/ordenes", "/taller/vehiculos", "/taller/plazas"]);
assert.deepEqual(tallerTargetsFor("TECNICO"), ["/taller/ordenes", "/taller/vehiculos"]);
assert.deepEqual(tallerTargetsFor("MEMBER"), ["/taller/ordenes", "/taller/vehiculos"]);
// Con el registro real, las opciones conservan solo los verticales conocidos
// que vienen habilitados en la sesion.
assert.deepEqual(getBusinessPathOptions({modulosHabilitados: ["taller"]}), {enabledModules: ["taller"]});
assert.deepEqual(getBusinessPathOptions(undefined), {enabledModules: []});
assert.equal(canAccessBusinessPath({role: "OWNER"}, "/clientes", getBusinessPathOptions({role: "OWNER"})), true);
// Ningun vertical entra en BUSINESS_MODULES.
for (const entry of testRegistry) assert.equal(BUSINESS_MODULES.includes(entry.id), false);
assert.equal(BUSINESS_MODULES.includes("taller"), false);
assert.equal(BUSINESS_MODULES.includes("veterinaria"), false);
// Veterinaria: la ruta exige modulo habilitado y permiso clinico.
const veterinaryDisabled = getBusinessPathOptions({
  role: "OWNER",
  modulosHabilitados: [],
});
const veterinaryEnabled = getBusinessPathOptions({
  role: "OWNER",
  modulosHabilitados: ["veterinaria"],
});

assert.equal(
  canAccessBusinessPath({role: "OWNER"}, "/clinica-veterinaria", veterinaryDisabled),
  false,
  "OWNER no accede con veterinaria deshabilitada"
);
assert.equal(
  canAccessBusinessPath({role: "ADMIN"}, "/clinica-veterinaria", veterinaryDisabled),
  false,
  "ADMIN no accede con veterinaria deshabilitada"
);
assert.equal(
  canAccessBusinessPath({role: "OWNER"}, "/clinica-veterinaria", veterinaryEnabled),
  true,
  "OWNER accede con veterinaria habilitada"
);
assert.equal(
  canAccessBusinessPath({role: "ADMIN"}, "/clinica-veterinaria/pacientes", veterinaryEnabled),
  true,
  "ADMIN accede a rutas internas con veterinaria habilitada"
);
assert.equal(
  canAccessBusinessPath({role: "TECNICO"}, "/clinica-veterinaria", veterinaryEnabled),
  false,
  "TECNICO no tiene permiso clinico"
);
assert.equal(
  canAccessBusinessPath({role: "MEMBER"}, "/clinica-veterinaria", veterinaryEnabled),
  false,
  "MEMBER no tiene permiso clinico"
);

for (const role of ["VENTAS", "COMPRAS", "FINANZAS"]) {
  assert.equal(
    canAccessBusinessPath({role}, "/clinica-veterinaria", veterinaryEnabled),
    false,
    `${role} no tiene permiso clinico`
  );
}
const veterinaryMember = {role: "MEMBER", profileId: "p", modules: ["clientes", "ventas"]};
const veterinaryMenu = [{label: "Módulos", items: [
  {to: "/clientes"},
  {to: "/clinica-veterinaria"},
]}];
const visibleVeterinaryTargets = (access, options) =>
  filterNavigationSections(veterinaryMenu, access, options)
    .flatMap((section) => section.items.map((item) => item.to));

assert.equal(canAccessBusinessPath(veterinaryMember, "/clinica-veterinaria", veterinaryEnabled), false);
assert.deepEqual(visibleVeterinaryTargets(veterinaryMember, veterinaryEnabled), ["/clientes"]);
const assignedVeterinarian = {role: "MEMBER", profileId: "veterinario", modules: ["veterinaria_asignada"]};
assert.equal(canAccessBusinessPath(assignedVeterinarian, "/clinica-veterinaria/agenda", veterinaryEnabled), true);
assert.equal(canAccessBusinessPath(assignedVeterinarian, "/clinica-veterinaria", veterinaryDisabled), false);
assert.equal(canAccessBusinessPath(assignedVeterinarian, "/empleados", veterinaryEnabled), false);
assert.equal(canAccessBusinessPath(assignedVeterinarian, "/inventario", veterinaryEnabled), false);
assert.equal(getDefaultBusinessPath(assignedVeterinarian, veterinaryEnabled), "/clinica-veterinaria");
assert.deepEqual(visibleVeterinaryTargets(assignedVeterinarian, veterinaryEnabled), ["/clinica-veterinaria"]);
assert.deepEqual(visibleVeterinaryTargets(assignedVeterinarian, veterinaryDisabled), []);
assert.equal(canAccessBusinessPath({...assignedVeterinarian, role: "TECNICO"}, "/clinica-veterinaria", veterinaryEnabled), false);
for (const [moduleId, scope] of [["veterinaria_recepcion", "secretaria"], ["veterinaria_triage", "tecnico"]]) {
  const staff = {role: "MEMBER", profileId: scope, modules: [moduleId]};
  assert.equal(getVeterinaryProfileScope(staff), scope);
  assert.equal(getVeterinaryProfileScope({...staff, profileId: ""}), null);
  assert.equal(getVeterinaryProfileScope({...staff, modules: [...staff.modules, "veterinaria_asignada"]}), "asignado");
  assert.equal(canAccessBusinessPath(staff, "/clinica-veterinaria", veterinaryEnabled), true);
  assert.equal(getDefaultBusinessPath(staff, veterinaryEnabled), "/clinica-veterinaria");
  assert.equal(canAccessBusinessPath(staff, "/clinica-veterinaria", veterinaryDisabled), false);
  for (const path of ["/clinica-veterinaria/pacientes/uno", "/clinica-veterinaria/ordenes/uno/atencion", "/clientes", "/ventas", "/empleados"]) {
    assert.equal(canAccessBusinessPath(staff, path, veterinaryEnabled), false, `${scope}: ${path}`);
  }
  for (const path of [
    "/clinica-veterinaria/agenda", "/clinica-veterinaria/agenda/nueva", "/clinica-veterinaria/citas/uno",
    "/clinica-veterinaria/ordenes", "/clinica-veterinaria/ordenes/recepcion", "/clinica-veterinaria/ordenes/emergencia",
    "/clinica-veterinaria/ordenes/uno", "/clinica-veterinaria/recepcion/boxes", "/clinica-veterinaria/recepcion/clientes",
    "/clinica-veterinaria/recepcion/pacientes/nuevo", "/clinica-veterinaria/ventas", "/clinica-veterinaria/ventas/nueva",
  ]) {
    assert.equal(canAccessBusinessPath(staff, path, veterinaryEnabled), scope === "secretaria", `${scope}: ${path}`);
    assert.equal(canAccessBusinessPath(staff, path, veterinaryDisabled), false, `${scope} sin módulo: ${path}`);
  }
}
assert.deepEqual(visibleVeterinaryTargets({role: "ADMIN"}, veterinaryDisabled), ["/clientes"]);
assert.deepEqual(visibleVeterinaryTargets({role: "ADMIN"}, veterinaryEnabled), ["/clientes", "/clinica-veterinaria"]);
for (const role of ["VENTAS", "TECNICO"]) {
  assert.ok(!visibleVeterinaryTargets({role}, veterinaryEnabled).includes("/clinica-veterinaria"));
}
console.log("OK RBAC: Veterinaria exige módulo habilitado y permiso clínico en ruta y menú");
console.log("OK RBAC: rutas verticales exigen modulo habilitado ademas del permiso");

function rejectingDependencies(role) {
  return {
    db: {},
    HttpsError: class HttpsError extends Error {},
    requireBusinessAccess: async (_request, _dependencies, {roles = []} = {}) => {
      if (!roles.includes(role)) {
        const error = new Error("denied");
        error.code = "permission-denied";
        throw error;
      }
      throw new Error("La prueba esperaba rechazo antes de validar payload.");
    },
  };
}

await assert.rejects(
  crearCompraHandler({data: {businessId: "business"}}, rejectingDependencies("VENTAS")),
  (error) => error.code === "permission-denied"
);
await assert.rejects(
  crearVentaHandler({data: {businessId: "business"}}, rejectingDependencies("COMPRAS")),
  (error) => error.code === "permission-denied"
);
for (const role of ["TECNICO", "ADMIN", "MEMBER", "VENTAS", "COMPRAS"]) {
  await assert.rejects(
    obtenerBalanceTrabajoHandler({data: {businessId: "business"}}, rejectingDependencies(role)),
    (error) => error.code === "permission-denied",
    `obtenerBalanceTrabajo debe rechazar a ${role}`
  );
}
console.log("OK RBAC: Functions rechazan cruces VENTAS/COMPRAS y el balance para ADMIN, MEMBER y TECNICO");

console.log("RBAC_SMOKE_OK");
