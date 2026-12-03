// Ningún callable existente admite a SECRETARIA: solo los tres de ventas de la etapa 3.
// Carga functions/index.js de verdad, sustituye la compuerta requireBusinessAccess por un registrador y llama a cada
// callable con una sesión de SECRETARIA. Un callable nuevo que aparezca sin clasificar, o uno que admita a SECRETARIA
// sin estar en la lista de los tres, hace fallar el test.
import assert from "node:assert/strict";
import Module, {createRequire} from "node:module";

const require = createRequire(new URL("../functions/package.json", import.meta.url));
const {ROLES_CON_ACCESO_A_DATOS_DEL_NEGOCIO} = require("../functions/rbac.js");

const SECRETARIA_CALLABLES = ["listarVentasSecretaria", "obtenerVentaSecretaria", "confirmarVentaSecretaria"];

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
  // Taller: validan la entrada antes del acceso, que usa los roles TALLER_* (rbac-smoke comprueba que excluyen a SECRETARIA).
  taller: ["fotosRecepcionOT", "fotosServicioOT", "entregaOT", "hallazgosOT", "seguimientoOT", "crearPlazaTaller", "actualizarPlazaTaller",
    "activarPlazaTaller", "inactivarPlazaTaller", "asignarPlazaOT", "liberarPlazaOT"],
};
const MUST_REJECT = new Set([...UNGATED.rechazanARol, ...UNGATED.plataforma]);

// ---------- Base mínima: SECRETARIA activa en un negocio verificado ----------
const DOCS = {
  "usuarios/u-sec": {estadoPlataforma: "activo", negocioActivoId: "b1"},
  "membresias/b1__u-sec": {uid: "u-sec", negocioId: "b1", rol: "SECRETARIA", estado: "activo"},
  "negocios/b1": {estado: "activo", verificacionEmpresa: {estado: "VERIFICADA"}, paisCodigo: "CL", monedaCodigo: "CLP", modulosHabilitados: ["taller", "veterinaria"]},
};
const snap = (path) => {
  const data = DOCS[path];
  return {exists: data !== undefined, id: path.split("/").pop(), data: () => data, get: (field) => data?.[field], ref: docRef(path)};
};
const docRef = (path) => ({
  id: path.split("/").pop(), path, get: async () => snap(path), collection: (name) => collectionRef(`${path}/${name}`),
  set: async () => {}, update: async () => {}, delete: async () => {},
});
const collectionRef = (path) => {
  const query = {
    id: path.split("/").pop(), path, doc: (id) => docRef(`${path}/${id || "auto"}`),
    where: () => query, orderBy: () => query, limit: () => query, select: () => query, startAfter: () => query,
    get: async () => ({empty: true, size: 0, docs: [], forEach() {}}), add: async () => docRef(`${path}/auto`),
  };
  return query;
};
const fakeDb = {
  collection: collectionRef, doc: docRef, collectionGroup: collectionRef,
  getAll: async (...refs) => refs.map((ref) => snap(ref.path)),
  runTransaction: async (callback) => callback({
    get: async (ref) => (ref.get ? ref.get() : {docs: [], empty: true, size: 0}),
    getAll: async (...refs) => refs.map((ref) => snap(ref.path)), set() {}, update() {}, create() {}, delete() {},
  }),
  batch: () => ({set() {}, update() {}, delete() {}, commit: async () => {}}),
};

const originalLoad = Module._load;
Module._load = function patchedLoad(request, ...rest) {
  const loaded = originalLoad.call(this, request, ...rest);
  return request === "firebase-admin/firestore" ? {...loaded, getFirestore: () => fakeDb} : loaded;
};

let lastGate = null;
const recorder = (name) => (request, dependencies, options = {}) => {
  lastGate = {via: name, roles: options.roles || ROLES_CON_ACCESO_A_DATOS_DEL_NEGOCIO, verified: name === "requireOperationalBusinessAccess" || options.requiresVerifiedBusiness === true};
  throw Object.assign(new Error("GATE"), {code: "gate-recorded"});
};
const onboarding = require("../functions/businessOnboarding.js");
onboarding.requireBusinessAccess = recorder("requireBusinessAccess");
onboarding.requireOperationalBusinessAccess = recorder("requireOperationalBusinessAccess");

const quiet = {log: console.log, warn: console.warn, error: console.error, info: console.info};
for (const key of Object.keys(quiet)) console[key] = () => {};
let index;
try { index = require("../functions/index.js"); } finally { Object.assign(console, quiet); }

const callables = Object.entries(index).filter(([, fn]) => typeof fn?.run === "function" && fn.__endpoint?.callableTrigger);
assert.ok(callables.length >= 150, `Se esperaban muchos callables; hay ${callables.length}`);

const gated = {};
const ungated = {};
for (const [name, fn] of callables) {
  lastGate = null;
  let outcome = "resolved";
  for (const key of Object.keys(quiet)) console[key] = () => {};
  try {
    await Promise.race([
      fn.run({auth: {uid: "u-sec"}, data: {businessId: "b1", requestId: "req-12345678"}, rawRequest: {}}),
      new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error("tiempo agotado"), {code: "timeout"})), 3000)),
    ]);
  } catch (error) {
    outcome = error.code || "error";
  } finally {
    Object.assign(console, quiet);
  }
  if (lastGate) gated[name] = lastGate; else ungated[name] = outcome;
}

// 1) Los callables con compuerta: SECRETARIA entra solo en los tres nuevos, y en ellos es el único rol.
const admitting = Object.entries(gated).filter(([, gate]) => gate.roles.includes("SECRETARIA")).map(([name]) => name).sort();
assert.deepEqual(admitting, [...SECRETARIA_CALLABLES].sort(),
  `Callables que admiten a SECRETARIA: ${admitting.join(", ")}. Deben ser exactamente los tres nuevos.`);
for (const name of SECRETARIA_CALLABLES) {
  assert.deepEqual([...gated[name].roles], ["SECRETARIA"], `${name}: solo SECRETARIA`);
  assert.equal(gated[name].verified, true, `${name}: exige negocio verificado`);
}
for (const [name, gate] of Object.entries(gated)) {
  if (!SECRETARIA_CALLABLES.includes(name)) assert.equal(gate.roles.includes("SECRETARIA"), false, `${name} admite a SECRETARIA`);
}
const defaulted = Object.entries(gated).filter(([, gate]) => gate.roles === ROLES_CON_ACCESO_A_DATOS_DEL_NEGOCIO).length;
assert.ok(defaulted >= 1, "debe haber callables con la lista por defecto");

// 2) Los callables sin compuerta están clasificados: ni uno de más ni uno de menos.
const classified = Object.values(UNGATED).flat();
assert.equal(new Set(classified).size, classified.length, "un callable está clasificado dos veces");
assert.deepEqual(Object.keys(ungated).sort(), [...classified].sort(),
  "Los callables sin requireBusinessAccess cambiaron: clasifica los nuevos (o retira los que ya usan la compuerta) en este test");
// Los callables de Taller sin compuerta propia usan estos roles (requireTallerAccess).
const tallerAccess = require("../functions/tallerAccess.js");
for (const [name, roles] of Object.entries(tallerAccess).filter(([key, value]) => key.endsWith("_ROLES") && Array.isArray(value))) {
  assert.equal(roles.includes("SECRETARIA"), false, `${name} incluye SECRETARIA`);
}
for (const name of MUST_REJECT) assert.notEqual(ungated[name], "resolved", `${name} no debe resolverse para SECRETARIA (${ungated[name]})`);

console.log(`OK (b) ${Object.keys(gated).length} callables con compuerta: SECRETARIA solo entra en ${admitting.join(", ")}; `
  + `${Object.keys(ungated).length} sin compuerta, todos clasificados (${Object.entries(UNGATED).map(([key, list]) => `${key}: ${list.length}`).join(", ")})`);
console.log("SECRETARIA_CALLABLES_SMOKE_OK");
process.exit(0);
