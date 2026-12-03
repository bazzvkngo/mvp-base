// SECRETARIA solo entra en los callables previstos: los tres de ventas (etapa 3) y los de Taller de la etapa 3b.
// Carga functions/index.js de verdad (scripts/lib/callable-gates.mjs), sustituye la compuerta requireBusinessAccess por un
// registrador y llama a cada callable —y a cada operación de los callables de Taller con operaciones— con una sesión de
// SECRETARIA. Un callable u operación nuevo que aparezca sin clasificar, o uno que admita a SECRETARIA sin estar en las listas
// de abajo (o con otra capacidad o con otros roles), hace fallar el test.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {collectCallableGates} from "./lib/callable-gates.mjs";

const require = createRequire(new URL("../functions/package.json", import.meta.url));
const {ROLES_CON_ACCESO_A_DATOS_DEL_NEGOCIO, BUSINESS_ROLES} = require("../functions/rbac.js");
const tallerAccess = require("../functions/tallerAccess.js");

// Etapa 3: ventas. Solo SECRETARIA.
const SECRETARIA_SALES = ["listarVentasSecretaria", "obtenerVentaSecretaria", "confirmarVentaSecretaria"];

// Etapa 3b: Taller. Cada entrada declara la capacidad de Taller y los roles exactos de la compuerta. La capacidad no
// es la de `manage`: SECRETARIA no gana ninguna de las capacidades de Taller que existían antes.
const CREATE_ROLES = ["OWNER", "ADMIN", "TECNICO", "SECRETARIA"];
const OPERATION_ROLES = ["OWNER", "ADMIN", "TECNICO", "MEMBER", "SECRETARIA"];
const SECRETARIA_TALLER = {
  // Crear en la recepción.
  crearOrdenTrabajo: {capability: "intake_create", roles: CREATE_ROLES},
  crearVehiculo: {capability: "intake_create", roles: CREATE_ROLES},
  listarClientesSeleccionablesTaller: {capability: "intake_create", roles: CREATE_ROLES},
  // Recepción de la OT y sus fotos.
  registrarRecepcionOrdenTrabajo: {capability: "intake", roles: OPERATION_ROLES},
  "fotosRecepcionOT#subir": {capability: "intake", roles: OPERATION_ROLES},
  "fotosRecepcionOT#leer": {capability: "intake", roles: OPERATION_ROLES},
  // Entrega: fotos, acta, contacto, enlace de seguimiento y registro de la entrega (solo esa acción de cierre).
  registrarEntregaOT: {capability: "deliver", roles: OPERATION_ROLES},
  ...Object.fromEntries(["subir", "leer", "estado", "acta", "contacto", "ingreso"]
    .map((operation) => [`entregaOT#${operation}`, {capability: "deliver", roles: OPERATION_ROLES}])),
  "seguimientoOT#enlace": {capability: "deliver", roles: OPERATION_ROLES},
};
// Cliente: solo crear (sin capacidad de Taller; la lista de roles es explícita).
const SECRETARIA_CLIENTS = {crearCliente: ["OWNER", "ADMIN", "VENTAS", "SECRETARIA"]};

// Callables que no pasan por requireBusinessAccess. Se clasifican a mano y el test exige que la lista sea exacta.
const UNGATED = {
  // Sesión y cuenta propia: no entregan datos operacionales del negocio.
  cuenta: ["getBusinessSession", "setActiveBusiness", "listarMisInvitaciones", "responderInvitacion", "getAiRateLimitStatus",
    "acceptLegalTerms", "updatePersonalProfile", "createFirstBusiness", "createAdditionalBusiness"],
  // Validan su propio rol dentro de la función y rechazan a SECRETARIA (se comprueba abajo).
  rechazanARol: ["deleteBusiness", "updateBusinessProfile"],
  // Consola de plataforma: exige ser superadmin de plataforma (se comprueba abajo que rechazan).
  plataforma: ["resolverVerificacionEmpresa", "obtenerResumenPlataforma", "listarEmpresasPlataforma", "obtenerEmpresaPlataforma",
    "obtenerDocumentoVerificacionPlataforma", "listarUsuariosPlataforma", "obtenerUsuarioPlataforma", "cambiarEstadoEmpresaPlataforma",
    "cambiarEstadoUsuarioPlataforma", "cambiarModulosEmpresaPlataforma", "restablecerContrasenaUsuarioPlataforma",
    "cambiarCorreoUsuarioPlataforma", "editarUsuarioPlataforma", "eliminarEmpresaPermanentePlataforma"],
  // Consultas públicas con token o patente + RUT: no usan la sesión.
  publicos: ["consultarSeguimientoTaller", "getPublicQuoteProposal", "respondPublicQuoteProposal", "buscarSeguimientoTaller"],
  // Agenda pública de Veterinaria: públicas a propósito, sin sesión. El negocio sale solo del token del enlace
  // (no del cliente), no admiten roles de negocio y solo tocan la agenda pública de esa clínica.
  agendaPublicaVeterinaria: ["consultarAgendaPublicaVeterinaria", "solicitarCitaVeterinariaPublica"],
};
const MUST_REJECT = new Set([...UNGATED.rechazanARol, ...UNGATED.plataforma]);

const {gated, ungated, callables} = await collectCallableGates();
assert.ok(callables.length >= 150, `Se esperaban muchos callables; hay ${callables.length}`);

// 1) Compuertas: SECRETARIA entra exactamente en las listas de arriba, con esa capacidad y esos roles.
const admitting = Object.entries(gated).filter(([, gate]) => gate.roles.includes("SECRETARIA")).map(([key]) => key).sort();
const expected = [...SECRETARIA_SALES, ...Object.keys(SECRETARIA_TALLER), ...Object.keys(SECRETARIA_CLIENTS)].sort();
assert.deepEqual(admitting, expected,
  `Callables/operaciones que admiten a SECRETARIA: ${admitting.join(", ")}. Deben ser exactamente los previstos.`);
for (const name of SECRETARIA_SALES) {
  assert.deepEqual(gated[name].roles, ["SECRETARIA"], `${name}: solo SECRETARIA`);
  assert.equal(gated[name].verified, true, `${name}: exige negocio verificado`);
}
for (const [key, {capability, roles}] of Object.entries(SECRETARIA_TALLER)) {
  assert.equal(gated[key].capability, capability, `${key}: capacidad ${capability}`);
  assert.deepEqual(gated[key].roles, roles, `${key}: roles explícitos de ${capability}`);
  assert.equal(gated[key].verified, true, `${key}: exige negocio verificado`);
  assert.equal(gated[key].module, "taller", `${key}: exige el módulo Taller`);
  assert.equal(gated[key].defaulted, false, `${key}: no usa la lista por defecto`);
}
for (const [key, roles] of Object.entries(SECRETARIA_CLIENTS)) {
  assert.deepEqual(gated[key].roles, roles, `${key}: roles explícitos`);
  assert.equal(gated[key].defaulted, false, `${key}: no usa la lista por defecto`);
  assert.equal(gated[key].verified, true, `${key}: exige negocio verificado`);
}
// Operaciones que SECRETARIA no puede llamar aunque el callable le abra otras.
for (const key of ["entregaOT#subir"]) assert.ok(gated[key], `${key} debe estar registrada`);
for (const key of ["finalizarReparacionOT", "cancelarOT", "aprobarOT", "rechazarOT", "enviarOTAprobacion", "revalidarDisponibilidadOT",
  "obtenerResumenAprobacionOT", "listarCatalogoTaller", "listarPersonasAsignablesTaller", "actualizarVehiculo", "cambiarPropietarioVehiculo",
  "obtenerEventosCierreOT", "obtenerHistorialOT", "hallazgosOT#reportar", "hallazgosOT#listar", "hallazgosOT#foto", "hallazgosOT#convertir",
  "fotosServicioOT#subir", "fotosServicioOT#leer", "crearPlazaTaller#crear", "actualizarPlazaTaller#actualizar", "activarPlazaTaller#activar",
  "inactivarPlazaTaller#inactivar", "asignarPlazaOT#asignar", "liberarPlazaOT#liberar", "registrarDiagnostico", "actualizarDiagnostico",
  "completarDiagnostico", "crearServicioOT", "actualizarServicioOT", "eliminarServicioOT", "iniciarServicioOT", "completarServicioOT",
  "reabrirServicioOT", "definirRepuestosServicioOT", "agregarProductoOT", "actualizarProductoOT", "eliminarProductoOT",
  "actualizarCliente", "archivarCliente", "reactivarCliente", "eliminarCliente", "obtenerHistorialCliente"]) {
  assert.ok(gated[key], `${key} debe seguir registrado con compuerta`);
  assert.equal(gated[key].roles.includes("SECRETARIA"), false, `${key} admite a SECRETARIA`);
}
const defaulted = Object.values(gated).filter((gate) => gate.defaulted).length;
assert.ok(defaulted >= 1, "debe haber callables con la lista por defecto");
for (const gate of Object.values(gated).filter((item) => item.defaulted)) assert.equal(gate.roles.includes("SECRETARIA"), false);
assert.deepEqual(ROLES_CON_ACCESO_A_DATOS_DEL_NEGOCIO.filter((role) => role === "SECRETARIA"), []);

// 2) Los callables sin compuerta están clasificados: ni uno de más ni uno de menos.
const classified = Object.values(UNGATED).flat();
assert.equal(new Set(classified).size, classified.length, "un callable está clasificado dos veces");
assert.deepEqual(Object.keys(ungated).sort(), [...classified].sort(),
  "Los callables sin requireBusinessAccess cambiaron: clasifica los nuevos (o retira los que ya usan la compuerta) en este test");
for (const name of MUST_REJECT) assert.notEqual(ungated[name], "resolved", `${name} no debe resolverse para SECRETARIA (${ungated[name]})`);

// 3) Capacidades de Taller: SECRETARIA solo tiene las tres nuevas; ninguna de las anteriores.
const secretaria = {rol: "SECRETARIA"};
for (const capability of ["read", "operate", "create", "approve", "manage", "costs", "inexistente", "constructor", "__proto__", "toString"]) {
  assert.equal(tallerAccess.hasTallerCapability(secretaria, capability), false, `SECRETARIA no debe tener ${capability}`);
}
for (const capability of ["intake_create", "intake", "deliver"]) {
  assert.equal(tallerAccess.hasTallerCapability(secretaria, capability), true, `SECRETARIA debe tener ${capability}`);
  // El perfil de módulos no restringe a SECRETARIA (igual que las reglas de Firestore).
  assert.equal(tallerAccess.hasTallerCapability({rol: "SECRETARIA", profileId: "p", modules: []}, capability), true);
  for (const role of BUSINESS_ROLES.filter((item) => !["OWNER", "ADMIN", "TECNICO", "MEMBER", "SECRETARIA"].includes(item))) {
    assert.equal(tallerAccess.hasTallerCapability({rol: role}, capability), false, `${role} no debe tener ${capability}`);
  }
}
// Las capacidades nuevas reproducen exactamente a las que reemplazan para los roles actuales.
for (const role of ["OWNER", "ADMIN", "TECNICO", "MEMBER", "VENTAS", "COMPRAS", "FINANZAS"]) {
  for (const extra of [{}, {profileId: "p", modules: ["taller"]}, {profileId: "p", modules: []}]) {
    const membership = {rol: role, ...extra};
    assert.equal(tallerAccess.hasTallerCapability(membership, "intake_create"), tallerAccess.hasTallerCapability(membership, "create"));
    assert.equal(tallerAccess.hasTallerCapability(membership, "intake"), tallerAccess.hasTallerCapability(membership, "operate"));
    assert.equal(tallerAccess.hasTallerCapability(membership, "deliver"), tallerAccess.hasTallerCapability(membership, "operate"));
  }
}
// Los grupos existentes siguen sin SECRETARIA.
for (const [name, roles] of Object.entries(tallerAccess).filter(([key, value]) => key.endsWith("_ROLES") && Array.isArray(value))) {
  assert.equal(roles.includes("SECRETARIA"), false, `${name} incluye SECRETARIA`);
}

console.log(`OK (b) ${Object.keys(gated).length} compuertas (callables y operaciones): SECRETARIA solo entra en ${admitting.length} previstas `
  + `(${SECRETARIA_SALES.length} de ventas, ${Object.keys(SECRETARIA_TALLER).length} de Taller, ${Object.keys(SECRETARIA_CLIENTS).length} de clientes); `
  + `${Object.keys(ungated).length} sin compuerta, todos clasificados (${Object.entries(UNGATED).map(([key, list]) => `${key}: ${list.length}`).join(", ")})`);
console.log("SECRETARIA_CALLABLES_SMOKE_OK");
process.exit(0);
