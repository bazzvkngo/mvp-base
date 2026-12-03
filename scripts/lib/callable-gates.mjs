// Recolecta la compuerta de acceso de TODOS los callables de functions/index.js sin emuladores.
// Carga index.js de verdad, sustituye requireBusinessAccess por un registrador y llama a cada callable. Los callables de
// Taller que validan la entrada antes del acceso se llaman con un payload mínimo por operación (PROBES), de modo que la
// compuerta se mide en cada operación y no solo en el callable.
// Lo usan secretaria-callables-smoke.mjs (clasificador) y taller-roles-unchanged-smoke.mjs (matriz de roles actuales).
import Module, {createRequire} from "node:module";

const require = createRequire(new URL("../../functions/package.json", import.meta.url));
const {ROLES_CON_ACCESO_A_DATOS_DEL_NEGOCIO} = require("../functions/rbac.js");

// Payload mínimo que supera la validación previa al acceso de cada callable de Taller con operaciones.
const BASE = {businessId: "b1", requestId: "req-12345678"};
const op = (operacion, extra = {}) => ({probe: operacion, data: {businessId: "b1", operacion, ...extra}});
export const PROBES = {
  entregaOT: ["subir", "leer", "estado", "acta", "contacto", "ingreso"].map((name) => op(name)),
  fotosRecepcionOT: ["subir", "leer"].map((name) => op(name, {zona: "delantera"})),
  fotosServicioOT: ["subir", "leer"].map((name) => op(name, {momento: "antes"})),
  hallazgosOT: ["reportar", "listar", "foto", "convertir"].map((name) => op(name)),
  seguimientoOT: [op("enlace")],
  crearPlazaTaller: [{probe: "crear", data: {businessId: "b1", requestId: "req-12345678", plaza: {nombre: "Plaza 1"}}}],
  actualizarPlazaTaller: [{probe: "actualizar", data: {businessId: "b1", plazaId: "p1", plaza: {nombre: "Plaza 1"}, expectedActualizadoEn: 1}}],
  activarPlazaTaller: [{probe: "activar", data: {businessId: "b1", plazaId: "p1", expectedActualizadoEn: 1}}],
  inactivarPlazaTaller: [{probe: "inactivar", data: {businessId: "b1", plazaId: "p1", expectedActualizadoEn: 1}}],
  asignarPlazaOT: [{probe: "asignar", data: {businessId: "b1", otId: "ot1", plazaId: "p1", expectedActualizadoEn: 1}}],
  liberarPlazaOT: [{probe: "liberar", data: {businessId: "b1", otId: "ot1", expectedActualizadoEn: 1}}],
};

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

let lastGate = null;
let lastCapability = null;
let loaded = null;

function install() {
  const originalLoad = Module._load;
  Module._load = function patchedLoad(request, ...rest) {
    const result = originalLoad.call(this, request, ...rest);
    return request === "firebase-admin/firestore" ? {...result, getFirestore: () => fakeDb} : result;
  };
  const recorder = (name) => (request, dependencies, options = {}) => {
    lastGate = {via: name, roles: [...(options.roles || ROLES_CON_ACCESO_A_DATOS_DEL_NEGOCIO)],
      defaulted: !options.roles, verified: name === "requireOperationalBusinessAccess" || options.requiresVerifiedBusiness === true,
      module: options.requiredVerticalModule || null};
    throw Object.assign(new Error("GATE"), {code: "gate-recorded"});
  };
  const onboarding = require("../functions/businessOnboarding.js");
  onboarding.requireBusinessAccess = recorder("requireBusinessAccess");
  onboarding.requireOperationalBusinessAccess = recorder("requireOperationalBusinessAccess");
  // Registra la capacidad de Taller pedida. Debe instalarse antes de cargar index.js: los handlers desestructuran la función.
  const tallerAccess = require("../functions/tallerAccess.js");
  const originalTaller = tallerAccess.requireTallerAccess;
  tallerAccess.requireTallerAccess = (request, dependencies, capability = "read") => {
    lastCapability = capability;
    return originalTaller(request, dependencies, capability);
  };
}

const quiet = {log: console.log, warn: console.warn, error: console.error, info: console.info};
const mute = () => { for (const key of Object.keys(quiet)) console[key] = () => {}; };
const unmute = () => Object.assign(console, quiet);

export async function collectCallableGates() {
  if (loaded) return loaded;
  install();
  mute();
  let index;
  try { index = require("../functions/index.js"); } finally { unmute(); }
  const callables = Object.entries(index).filter(([, fn]) => typeof fn?.run === "function" && fn.__endpoint?.callableTrigger);
  const gated = {};
  const ungated = {};
  for (const [name, fn] of callables) {
    const probes = PROBES[name] || [{probe: null, data: BASE}];
    const reached = [];
    for (const {probe, data} of probes) {
      lastGate = null;
      lastCapability = null;
      let outcome = "resolved";
      mute();
      try {
        await Promise.race([
          fn.run({auth: {uid: "u-sec"}, data, rawRequest: {}}),
          new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error("tiempo agotado"), {code: "timeout"})), 3000)),
        ]);
      } catch (error) {
        outcome = error.code || "error";
      } finally {
        unmute();
      }
      const key = probe ? `${name}#${probe}` : name;
      if (lastGate) { gated[key] = {...lastGate, capability: lastCapability}; reached.push(key); } else if (!PROBES[name]) ungated[name] = outcome;
      else ungated[key] = outcome;
    }
  }
  loaded = {index, callables: callables.map(([name]) => name), gated, ungated};
  return loaded;
}
