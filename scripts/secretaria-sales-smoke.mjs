// Ventas para SECRETARIA (etapa 3): ve y confirma ventas generadas desde una OT sin acceder jamás a costos,
// ganancia ni margen. Usa los handlers reales y la compuerta real de acceso sobre una base en memoria con
// transacciones (sin emulador).
import assert from "node:assert/strict";
import {createRequire} from "node:module";

const require = createRequire(new URL("../functions/package.json", import.meta.url));
const {requireOperationalBusinessAccess} = require("../functions/businessOnboarding.js");
const sales = require("../functions/salePersistence.js");
const secretaria = require("../functions/secretariaSales.js");
const {INVENTORY_ECONOMIC_MODEL_VERSION} = require("../functions/inventoryAcquisition.js");

class HttpsError extends Error {
  constructor(code, message, details) { super(message); this.code = code; this.details = details; }
}

// ---------- Base en memoria con transacciones ----------
const NOW = Date.parse("2026-12-03T15:00:00Z");
const TS = (millis) => ({__ts: true, toMillis: () => millis, toDate: () => new Date(millis)});
const SENTINEL = {__sentinel: "serverTimestamp"};
const FieldValue = {serverTimestamp: () => SENTINEL, delete: () => undefined};
const isTs = (value) => value && value.__ts === true;
const materialize = (value) => {
  if (value === SENTINEL) return TS(NOW);
  if (isTs(value) || value instanceof Date || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(materialize);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, materialize(item)]));
};
const clone = (value) => {
  if (isTs(value) || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(clone);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clone(item)]));
};
const millisOf = (value) => (isTs(value) ? value.toMillis() : value instanceof Date ? value.getTime() : value);

function createDb(initial = {}) {
  const store = new Map(Object.entries(initial).map(([path, data]) => [path, clone(data)]));
  const writes = [];
  const snapshotOf = (path) => {
    const data = store.has(path) ? clone(store.get(path)) : undefined;
    return {id: path.split("/").pop(), exists: data !== undefined, data: () => (data === undefined ? undefined : clone(data)), ref: docRef(path)};
  };
  const docRef = (path) => ({
    id: path.split("/").pop(), path,
    get: async () => snapshotOf(path),
    collection: (name) => collectionRef(`${path}/${name}`),
  });
  const collectionRef = (path) => {
    const spec = {filters: [], order: null, max: Infinity};
    const query = {
      doc: (id) => docRef(`${path}/${id}`),
      where: (field, op, value) => { spec.filters.push({field, op, value}); return query; },
      orderBy: (field, dir = "asc") => { spec.order = {field, dir}; return query; },
      limit: (count) => { spec.max = count; return query; },
      get: async () => {
        let rows = [...store.keys()].filter((key) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes("/"))
          .map((key) => snapshotOf(key));
        for (const {field, op, value} of spec.filters) {
          rows = rows.filter((row) => {
            const actual = millisOf(row.data()?.[field]);
            const expected = millisOf(value);
            if (op === "==") return actual === expected;
            if (op === ">=") return actual !== undefined && actual !== null && actual >= expected;
            throw new Error(`Operador no soportado en el fake: ${op}`);
          });
        }
        if (spec.order) {
          const sign = spec.order.dir === "desc" ? -1 : 1;
          rows.sort((left, right) => sign * ((millisOf(left.data()?.[spec.order.field]) ?? 0) - (millisOf(right.data()?.[spec.order.field]) ?? 0)));
        }
        rows = rows.slice(0, spec.max);
        return {docs: rows, empty: rows.length === 0, size: rows.length};
      },
    };
    return query;
  };
  const apply = (operations) => {
    for (const operation of operations) {
      writes.push({op: operation.op, path: operation.path});
      if (operation.op === "delete") store.delete(operation.path);
      else if (operation.op === "update") store.set(operation.path, {...store.get(operation.path), ...materialize(operation.data)});
      else store.set(operation.path, materialize(operation.data));
    }
  };
  return {
    store, writes,
    collection: (name) => collectionRef(name),
    runTransaction: async (callback) => {
      const operations = [];
      const transaction = {
        get: async (ref) => snapshotOf(ref.path),
        getAll: async (...refs) => refs.map((ref) => snapshotOf(ref.path)),
        set: (ref, data) => operations.push({op: "set", path: ref.path, data}),
        create: (ref, data) => {
          if (store.has(ref.path)) throw new Error(`create sobre existente: ${ref.path}`);
          operations.push({op: "create", path: ref.path, data});
        },
        update: (ref, data) => {
          if (!store.has(ref.path)) throw new Error(`update sobre inexistente: ${ref.path}`);
          operations.push({op: "update", path: ref.path, data});
        },
        delete: (ref) => operations.push({op: "delete", path: ref.path}),
      };
      const result = await callback(transaction);
      apply(operations);
      return result;
    },
  };
}

// ---------- Datos de prueba ----------
const B = "negocio-1";
const OTHER = "negocio-2";
const COST = 7321;
const COST_TOTAL = 14642;
const VALUE = 73210;
const MARGIN = 4455;
const PROFIT = 8899;
const SECRET_NUMBERS = [COST, COST_TOTAL, VALUE, MARGIN, PROFIT];
const FORBIDDEN_KEY = /cost|margen|ganancia|utilidad|promedio|valorinventario|efectosinventario|inventariosnapshot/i;

const users = {sec: "u-sec", secProfile: "u-sec-perfil", own: "u-own", adm: "u-adm", ven: "u-ven", tec: "u-tec", out: "u-out"};
const roleOf = {sec: "SECRETARIA", secProfile: "SECRETARIA", own: "OWNER", adm: "ADMIN", ven: "VENTAS", tec: "TECNICO"};

function businessDocs(id) {
  const docs = {
    [`negocios/${id}`]: {estado: "activo", verificacionEmpresa: {estado: "VERIFICADA"}, paisCodigo: "CL", monedaCodigo: "CLP", modulosHabilitados: ["taller"]},
    [`negocios/${id}/configuracion/impuestos`]: {paisCodigo: "CL", monedaCodigo: "CLP", tasaIva: 0.19, impuestoNombre: "IVA"},
    [`negocios/${id}/clientes/cliente-1`]: {negocioId: id, clienteId: "cliente-1", estado: "activo", nombreRazonSocial: "Cliente Uno SpA"},
    [`negocios/${id}/inventario/item-prod`]: {
      negocioId: id, estado: "activo", tipoItem: "producto", nombre: "Filtro", codigoInterno: "PRD-1", unidad: "unidad",
      stock: 10, costoBase: COST, costoPromedio: COST, costoPromedioMoneda: "CLP", valorInventario: VALUE, valorInventarioMoneda: "CLP",
      modeloCostoInventarioVersion: INVENTORY_ECONOMIC_MODEL_VERSION, modeloInventarioVersion: 2,
    },
    [`negocios/${id}/inventario/item-serv`]: {negocioId: id, estado: "activo", tipoItem: "servicio", nombre: "Mano de obra", codigoInterno: "SRV-1", unidad: "hora", modeloInventarioVersion: 2},
    [`negocios/${id}/inventario/item-sin-costo`]: {negocioId: id, estado: "activo", tipoItem: "producto", nombre: "Pieza sin costo", codigoInterno: "PRD-9", unidad: "unidad", stock: 5, modeloInventarioVersion: 2},
    [`negocios/${id}/perfilesEmpleados/perfil-recepcion`]: {negocioId: id, estado: "activo", nombre: "Recepción", modulos: []},
  };
  for (const [key, uid] of Object.entries(users)) {
    docs[`usuarios/${uid}`] = {estadoPlataforma: "activo"};
    if (key === "out") continue;
    docs[`membresias/${id}__${uid}`] = {
      uid, negocioId: id, rol: roleOf[key], estado: "activo", nombre: `Persona ${key}`, correo: `${key}@ejemplo.cl`,
      ...(key === "secProfile" ? {profileId: "perfil-recepcion"} : {}),
    };
  }
  return docs;
}

const saleItem = (lineaId, itemId, tipoItem, cantidad, precioUnitario, extra = {}) => ({
  ...sales.storedSaleLine({lineaId, itemId, cantidad, precioUnitario, descuentoPct: 0},
    {inventarioId: itemId, codigoInterno: tipoItem === "producto" ? "PRD-1" : "SRV-1", nombre: tipoItem === "producto" ? "Filtro" : "Mano de obra",
      descripcion: "", tipoItem, unidad: tipoItem === "producto" ? "unidad" : "hora", modeloInventarioVersion: 2}, HttpsError),
  ...extra,
});
function saleDoc(id, overrides = {}) {
  const items = overrides.items || [saleItem("l-1", "item-prod", "producto", 2, 15000), saleItem("l-2", "item-serv", "servicio", 1, 20000)];
  return {
    modeloVentaVersion: 1, ventaId: id, negocioId: B, numero: `VTA-2026-${id}`, anio: 2026, correlativo: 1, estado: "borrador",
    paisCodigo: "CL", moneda: "CLP", locale: "es-CL", impuestoNombre: "IVA",
    empresaSnapshot: {razonSocial: "Taller Ejemplo"},
    clienteId: "cliente-1", clienteSnapshot: {clienteId: "cliente-1", nombreRazonSocial: "Cliente Uno SpA", identificadorFiscalValor: "12.345.678-5", email: "cliente@ejemplo.cl", telefono: "+56911111111", direccion: "Calle 1", costoInterno: COST},
    otId: "ot-1", numeroOT: "OT-0001",
    ...sales.calculateSaleTotals(items, HttpsError, {descuentoGeneral: 0, afectaIva: true, tasaIva: 0.19, decimals: 0}),
    items,
    fechaVenta: "2026-12-02", fechaDocumento: "", tipoDocumento: "sin_documento", numeroDocumento: "", condicionesPago: "", observaciones: "Generada al finalizar la orden de trabajo OT-0001.",
    stockAplicado: false, stockAplicadoAt: null, creadoPorUid: users.own, actualizadoPorUid: users.own, createdAt: TS(NOW - 3600_000), updatedAt: TS(NOW - 3600_000),
    ...overrides,
  };
}
// Venta con costos guardados en todas partes (confirmada), para probar que nada de eso sale.
function trappedConfirmedSale(id = "v-trampa") {
  const items = [saleItem("l-1", "item-prod", "producto", 2, 15000, {costoUnitario: COST, margen: MARGIN, inventarioSnapshot: {costoPromedio: COST, valorInventario: VALUE, nombre: "Filtro", tipoItem: "producto"}})];
  return saleDoc(id, {
    estado: "confirmada", items, ...sales.calculateSaleTotals(items, HttpsError, {descuentoGeneral: 0, afectaIva: true, tasaIva: 0.19, decimals: 0}),
    stockAplicado: true, confirmadoPorUid: users.ven, confirmedAt: TS(NOW - 86_400_000),
    efectosInventario: [{itemId: "item-prod", costoUnitario: COST, costoTotal: COST_TOTAL, costoPromedio: COST, valorInventario: VALUE, costoHistoricoDisponible: true}],
    margen: MARGIN, ganancia: PROFIT, costoTotal: COST_TOTAL, campoNuevoDeLaVenta: "no debe salir", costoVenta: COST_TOTAL,
  });
}

function world(extra = {}) {
  return createDb({
    ...businessDocs(B), ...businessDocs(OTHER),
    [`negocios/${B}/ventas/v-ot`]: saleDoc("v-ot"),
    ...extra,
  });
}
const depsFor = (db, extra = {}) => ({db, FieldValue, HttpsError, requireBusinessAccess: requireOperationalBusinessAccess, ...extra});
const req = (who, data) => ({auth: {uid: users[who]}, data: {businessId: B, ...data}});
const rid = (() => { let n = 0; return () => `req-${String(++n).padStart(8, "0")}`; })();
async function rejection(promise) { try { await promise; } catch (error) { return error; } assert.fail("Se esperaba un error"); }

// Recorre una respuesta o error: sin claves de costo y sin ninguno de los montos secretos.
function assertClean(value, label) {
  const keys = [];
  const walk = (node) => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === "object") for (const [key, item] of Object.entries(node)) { keys.push(key); walk(item); }
  };
  walk(value);
  for (const key of keys) assert.doesNotMatch(key, FORBIDDEN_KEY, `${label}: aparece la clave ${key}`);
  const text = JSON.stringify(value);
  for (const secret of SECRET_NUMBERS) assert.equal(new RegExp(`(?<![0-9])${secret}(?![0-9])`).test(text), false, `${label}: aparece el monto ${secret}`);
}
const errorView = (error) => ({code: error.code, message: error.message, details: error.details});

// ---------- 0. Lista blanca exacta ----------
{
  const expected = {
    venta: ["id", "numero", "estado", "fechaVenta", "fechaDocumento", "tipoDocumento", "numeroDocumento", "condicionesPago", "observaciones",
      "moneda", "montoDecimales", "impuestoNombre", "otId", "numeroOT", "cliente", "items", "totales", "auditoria"],
    cliente: ["clienteId", "nombreRazonSocial", "identificadorFiscal", "email", "telefono"],
    item: ["lineaId", "codigo", "nombre", "unidad", "tipoItem", "cantidad", "precioUnitario", "descuentoPct", "descuentoLinea", "totalLinea"],
    totales: ["subtotal", "descuentoItems", "descuento", "descuentoTotal", "neto", "afectaIva", "tasaIva", "iva", "total"],
    auditoria: ["confirmadoPorUid", "confirmadoPorPerfil", "confirmedAt", "descuentoAplicadoPor"],
    perfil: ["rol", "profileId", "profileName"],
    descuentoAplicadoPor: ["uid", "nombre", "profileId", "profileName", "porcentaje", "monto"],
    evento: ["tipo", "fecha", "motivo"],
    resumen: ["id", "numero", "estado", "fechaVenta", "numeroOT", "otId", "cliente", "total", "moneda", "montoDecimales"],
    resumenCliente: ["clienteId", "nombreRazonSocial"],
  };
  assert.deepEqual(JSON.parse(JSON.stringify(secretaria.SECRETARIA_SALE_WHITELIST)), expected, "La lista blanca de salida cambió: revisar y actualizar este test");
  assert.deepEqual(secretaria.CONFIRM_INPUT_KEYS,
    ["businessId", "ventaId", "requestId", "descuentoPct", "tipoDocumento", "numeroDocumento", "fechaDocumento", "condicionesPago", "observaciones"]);

  const db = world({[`negocios/${B}/ventas/v-trampa`]: trappedConfirmedSale()});
  db.store.get(`negocios/${B}/ventas/v-trampa`).items[0].campoNuevoEnLinea = "no debe salir";
  const detail = await secretaria.obtenerVentaSecretariaHandler(req("sec", {ventaId: "v-trampa"}), depsFor(db));
  assert.deepEqual(Object.keys(detail).sort(), ["descuentoMaximoPct", "historial", "venta"]);
  assert.deepEqual(Object.keys(detail.venta).sort(), [...expected.venta].sort());
  assert.deepEqual(Object.keys(detail.venta.cliente).sort(), [...expected.cliente].sort());
  assert.deepEqual(Object.keys(detail.venta.items[0]).sort(), [...expected.item].sort());
  assert.deepEqual(Object.keys(detail.venta.totales).sort(), [...expected.totales].sort());
  assert.deepEqual(Object.keys(detail.venta.auditoria).sort(), [...expected.auditoria].sort());
  assert.equal(JSON.stringify(detail).includes("no debe salir"), false, "Un campo nuevo de la venta apareció solo");
  assert.equal(JSON.stringify(detail).includes("Calle 1"), false, "La dirección del cliente no está en la lista blanca");
  assert.equal(detail.venta.cliente.identificadorFiscal, "12.345.678-5");
  assert.equal(detail.venta.items[0].precioUnitario, 15000);
  assert.equal(detail.descuentoMaximoPct, 0);
  console.log("OK lista blanca: salida exacta y un campo nuevo no aparece solo");

  // (a) Nada de costos, ni anidados, aunque la venta los tenga guardados.
  assert.ok(db.store.get(`negocios/${B}/ventas/v-trampa`).efectosInventario[0].costoUnitario === COST, "la venta de prueba debe tener costos guardados");
  assertClean(detail, "detalle");
  const list = await secretaria.listarVentasSecretariaHandler(req("sec", {}), depsFor(db), new Date(NOW));
  assert.deepEqual(Object.keys(list).sort(), ["descuentoMaximoPct", "diasRecientes", "ventas"]);
  assert.deepEqual(list.ventas.map((row) => row.id).sort(), ["v-ot", "v-trampa"]);
  for (const row of list.ventas) {
    assert.deepEqual(Object.keys(row).sort(), [...expected.resumen].sort());
    assert.deepEqual(Object.keys(row.cliente).sort(), [...expected.resumenCliente].sort());
  }
  assertClean(list, "listado");
  console.log("OK (a) listado y detalle: sin efectosInventario, costos, margen ni ganancia (ni anidados)");
}

// ---------- Listado: borradores y confirmadas recientes de OT ----------
{
  const db = world({
    [`negocios/${B}/ventas/v-vieja`]: {...trappedConfirmedSale("v-vieja"), confirmedAt: TS(NOW - 31 * 86_400_000)},
    [`negocios/${B}/ventas/v-directa`]: saleDoc("v-directa", {otId: undefined, numeroOT: undefined}),
    [`negocios/${B}/ventas/v-cotizacion`]: saleDoc("v-cotizacion", {otId: undefined, numeroOT: undefined, cotizacionId: "c-1"}),
    [`negocios/${B}/ventas/v-reciente`]: trappedConfirmedSale("v-reciente"),
    [`negocios/${B}/ventas/v-cancelada`]: {...trappedConfirmedSale("v-cancelada"), estado: "cancelada"},
    [`negocios/${OTHER}/ventas/v-otro`]: {...saleDoc("v-otro"), negocioId: OTHER},
  });
  const list = await secretaria.listarVentasSecretariaHandler(req("sec", {}), depsFor(db), new Date(NOW));
  assert.deepEqual(list.ventas.map((row) => row.id).sort(), ["v-ot", "v-reciente"], "solo borradores de OT y confirmadas de OT de los últimos 30 días");
  assert.equal(secretaria.SECRETARIA_RECENT_SALES_DAYS, 30);
  console.log("OK listado: borradores de OT y confirmadas de los últimos 30 días; nada de otros orígenes ni de otro negocio");
}

// ---------- Confirmación: flujo completo (a)(g) ----------
{
  const db = world();
  const secretariaDeps = depsFor(db);
  const requestId = rid();
  const response = await secretaria.confirmarVentaSecretariaHandler(req("secProfile", {ventaId: "v-ot", requestId}), secretariaDeps);
  assert.deepEqual(Object.keys(response).sort(), ["idempotent", "productosActualizados", "requestId", "venta"]);
  assert.equal(response.venta.estado, "confirmada");
  assert.equal(response.idempotent, false);
  assert.equal(response.productosActualizados, 1);
  assertClean(response, "confirmación");

  // La confirmación real corrió: stock descontado y movimiento con costos guardados (que no salen).
  const stored = db.store.get(`negocios/${B}/ventas/v-ot`);
  assert.equal(stored.estado, "confirmada");
  assert.equal(stored.stockAplicado, true);
  assert.equal(db.store.get(`negocios/${B}/inventario/item-prod`).stock, 8);
  const movement = db.store.get(`negocios/${B}/movimientosInventario/v-ot__l-1`);
  assert.equal(movement.cantidad, 2);
  assert.equal(movement.costoUnitario, COST, "el movimiento conserva el costo (solo el backend lo ve)");
  assert.equal(stored.efectosInventario[0].costoUnitario, COST);
  // (g) Queda registrado quién y con qué perfil.
  assert.equal(stored.confirmadoPorUid, users.secProfile);
  assert.deepEqual(stored.confirmadoPorPerfil, {rol: "SECRETARIA", profileId: "perfil-recepcion", profileName: "Recepción"});
  assert.equal(db.store.get(`negocios/${B}/saleConfirmRequests/${requestId}`).uidUsuario, users.secProfile);
  assert.equal(response.venta.auditoria.confirmadoPorUid, users.secProfile);
  assert.deepEqual(response.venta.auditoria.confirmadoPorPerfil, {rol: "SECRETARIA", profileId: "perfil-recepcion", profileName: "Recepción"});
  assert.equal(response.venta.auditoria.descuentoAplicadoPor, null);
  console.log("OK confirmación: descuenta stock con la lógica existente y deja actor y perfil");

  // Un reintento con el mismo requestId no descuenta dos veces y responde también con la lista blanca.
  const writesBefore = db.writes.length;
  const retry = await secretaria.confirmarVentaSecretariaHandler(req("secProfile", {ventaId: "v-ot", requestId}), secretariaDeps);
  assert.equal(retry.idempotent, true);
  assert.equal(db.store.get(`negocios/${B}/inventario/item-prod`).stock, 8);
  assert.equal(db.writes.length, writesBefore, "el reintento no escribe");
  assertClean(retry, "reintento");

  // (e) Una venta ya confirmada no se confirma de nuevo con otro requestId.
  const again = await rejection(secretaria.confirmarVentaSecretariaHandler(req("sec", {ventaId: "v-ot", requestId: rid()}), secretariaDeps));
  assert.equal(again.code, "failed-precondition");
  assert.equal(db.store.get(`negocios/${B}/inventario/item-prod`).stock, 8);
  console.log("OK confirmación: reintento idempotente y sin segunda confirmación");
}

// ---------- (e) Solo borradores de OT ----------
{
  const db = world({
    [`negocios/${B}/ventas/v-directa`]: saleDoc("v-directa", {otId: undefined, numeroOT: undefined}),
    [`negocios/${B}/ventas/v-cotizacion`]: saleDoc("v-cotizacion", {otId: undefined, numeroOT: undefined, cotizacionId: "c-1"}),
    [`negocios/${B}/ventas/v-cancelada`]: {...saleDoc("v-cancelada"), estado: "cancelada"},
    [`negocios/${B}/ventas/v-confirmada`]: trappedConfirmedSale("v-confirmada"),
  });
  const deps = depsFor(db);
  const before = JSON.stringify([...db.store.entries()]);
  for (const [ventaId, code] of [["v-directa", "not-found"], ["v-cotizacion", "not-found"], ["v-cancelada", "failed-precondition"],
    ["v-confirmada", "failed-precondition"], ["no-existe", "not-found"]]) {
    const error = await rejection(secretaria.confirmarVentaSecretariaHandler(req("sec", {ventaId, requestId: rid()}), deps));
    assert.equal(error.code, code, `${ventaId}: ${error.code}`);
    const detail = await rejection(secretaria.obtenerVentaSecretariaHandler(req("sec", {ventaId}), deps)).catch(() => null);
    if (ventaId === "v-directa" || ventaId === "v-cotizacion" || ventaId === "no-existe") assert.equal(detail?.code, "not-found");
  }
  assert.equal(JSON.stringify([...db.store.entries()]), before, "las ventas rechazadas no cambian nada");
  console.log("OK (e) solo se confirman borradores generados desde una OT");
}

// ---------- (d) Descuento ----------
{
  // Con el tope inicial (0) cualquier descuento se rechaza y no se escribe nada.
  assert.equal(secretaria.SECRETARIA_MAX_DISCOUNT_PCT, 0);
  const db = world();
  const before = JSON.stringify([...db.store.entries()]);
  for (const value of [1, 0.01, 100]) {
    const error = await rejection(secretaria.confirmarVentaSecretariaHandler(req("sec", {ventaId: "v-ot", requestId: rid(), descuentoPct: value}), depsFor(db)));
    assert.equal(error.code, "invalid-argument");
  }
  assert.equal(JSON.stringify([...db.store.entries()]), before);
  assert.equal(db.writes.length, 0);
  // Un 0 explícito es válido y no cambia los totales.
  const zero = await secretaria.confirmarVentaSecretariaHandler(req("sec", {ventaId: "v-ot", requestId: rid(), descuentoPct: 0}), depsFor(db));
  assert.equal(zero.venta.totales.descuento, 0);
  assert.equal(zero.venta.auditoria.descuentoAplicadoPor, null);

  // Con un tope mayor (solo en el test) el descuento se aplica sobre el neto antes de IVA y queda el actor.
  const capped = world();
  const deps = depsFor(capped, {maxDiscountPct: 10});
  const base = capped.store.get(`negocios/${B}/ventas/v-ot`);
  for (const bad of [10.01, -1, "5", NaN, Infinity, 5.123]) {
    const error = await rejection(secretaria.confirmarVentaSecretariaHandler(req("sec", {ventaId: "v-ot", requestId: rid(), descuentoPct: bad}), deps));
    assert.equal(error.code, "invalid-argument", `descuentoPct ${String(bad)}`);
  }
  assert.equal(capped.writes.length, 0, "los descuentos rechazados no escriben nada");
  const applied = await secretaria.confirmarVentaSecretariaHandler(req("secProfile", {ventaId: "v-ot", requestId: rid(), descuentoPct: 10}), deps);
  const expectedDiscount = Math.round(base.neto * 0.10);
  assert.equal(applied.venta.totales.descuento, expectedDiscount);
  assert.equal(applied.venta.totales.neto, base.neto - expectedDiscount);
  assert.equal(applied.venta.totales.iva, Math.round((base.neto - expectedDiscount) * 0.19));
  assert.equal(applied.venta.totales.total, applied.venta.totales.neto + applied.venta.totales.iva);
  assert.deepEqual(applied.venta.auditoria.descuentoAplicadoPor, {uid: users.secProfile, nombre: "Persona secProfile", profileId: "perfil-recepcion", profileName: "Recepción", porcentaje: 10, monto: expectedDiscount});
  assert.deepEqual(capped.store.get(`negocios/${B}/ventas/v-ot`).descuentoAplicadoPor, applied.venta.auditoria.descuentoAplicadoPor);
  assert.equal(capped.store.get(`negocios/${B}/ventas/v-ot`).total, applied.venta.totales.total);
  // Líneas y precios intactos.
  assert.deepEqual(capped.store.get(`negocios/${B}/ventas/v-ot`).items.map((item) => [item.lineaId, item.precioUnitario, item.cantidad]), base.items.map((item) => [item.lineaId, item.precioUnitario, item.cantidad]));
  assertClean(applied, "confirmación con descuento");

  // Un descuento ya puesto por el equipo no se pisa.
  const staff = world({[`negocios/${B}/ventas/v-ot`]: {...saleDoc("v-ot"), ...sales.calculateSaleTotals(saleDoc("v-ot").items, HttpsError, {descuentoGeneral: 1000, afectaIva: true, tasaIva: 0.19, decimals: 0})}});
  const conflict = await rejection(secretaria.confirmarVentaSecretariaHandler(req("sec", {ventaId: "v-ot", requestId: rid(), descuentoPct: 5}), depsFor(staff, {maxDiscountPct: 10})));
  assert.equal(conflict.code, "failed-precondition");
  assert.equal(staff.writes.length, 0);
  console.log("OK (d) descuento: sobre el tope rechazado sin escribir, aplicado sobre el neto con actor y perfil, sin pisar el del equipo");
}

// ---------- Campos de entrada permitidos ----------
{
  const db = world();
  const deps = depsFor(db);
  const before = JSON.stringify([...db.store.entries()]);
  for (const extra of [{items: []}, {lineas: []}, {precioUnitario: 1}, {precios: {}}, {efectosInventario: []}, {estado: "confirmada"}, {total: 1}, {descuento: 5},
    {clienteId: "x"}, {trabajoId: "x"}, {venta: {}}, {costoUnitario: 1}, {stockAplicado: true}, {otId: "x"}]) {
    const error = await rejection(secretaria.confirmarVentaSecretariaHandler(req("sec", {ventaId: "v-ot", requestId: rid(), ...extra}), deps));
    assert.equal(error.code, "invalid-argument", JSON.stringify(extra));
    assert.equal(error.message, "La solicitud contiene campos no permitidos.");
  }
  for (const bad of [{tipoDocumento: "pagare"}, {tipoDocumento: 1}, {tipoDocumento: "FACTURA"}, {fechaDocumento: "02-12-2026"}, {fechaDocumento: "2026-12-021"}, {fechaDocumento: 20261202},
    // Fechas imposibles (validador estricto de calendario, sin truncar): día o mes inexistente, 29 de febrero sin año bisiesto.
    {fechaDocumento: "2026-02-31"}, {fechaDocumento: "2026-04-31"}, {fechaDocumento: "2026-13-01"}, {fechaDocumento: "2026-00-10"}, {fechaDocumento: "2026-12-00"},
    {fechaDocumento: "2025-02-29"}, {fechaDocumento: "0000-01-01"}, {fechaDocumento: "2026-1-5"}, {fechaDocumento: "2026-12-02T00:00"},
    {numeroDocumento: "x".repeat(121)}, {numeroDocumento: 5}, {condicionesPago: "x".repeat(2001)}, {observaciones: "x".repeat(4001)}, {observaciones: {a: 1}}, {condicionesPago: null}]) {
    const error = await rejection(secretaria.confirmarVentaSecretariaHandler(req("sec", {ventaId: "v-ot", requestId: rid(), ...bad}), deps));
    assert.equal(error.code, "invalid-argument", JSON.stringify(bad));
  }
  assert.equal(JSON.stringify([...db.store.entries()]), before);
  assert.equal(db.writes.length, 0);
  // Mismos límites que actualizarVentaBorrador (input()).
  assert.deepEqual({...sales.SALE_DOCUMENT_TEXT_LIMITS}, {numeroDocumento: 120, condicionesPago: 2000, observaciones: 4000});
  assert.deepEqual([...sales.SALE_DOCUMENT_TYPES].sort(), ["boleta", "factura", "otro", "sin_documento"]);
  const normalized = sales.normalizeSaleInput({clienteId: "c", fechaVenta: "2026-12-02", items: [{itemId: "i", cantidad: 1, precioUnitario: 1}], numeroDocumento: "x".repeat(500)}, HttpsError);
  assert.equal(normalized.numeroDocumento.length, 120, "input() de actualizarVentaBorrador sigue usando el mismo límite");
  // El validador compartido date() de input() NO se tocó (decisión del dueño): sigue aceptando lo que aceptaba. El estricto es solo de SECRETARIA.
  assert.equal(sales.normalizeSaleInput({clienteId: "c", fechaVenta: "2026-02-31", items: [{itemId: "i", cantidad: 1, precioUnitario: 1}]}, HttpsError).fechaVenta, "2026-02-31");
  // Validador estricto de saleDocumentFieldsInput: fecha real de calendario, aceptada tal cual (bisiesto incluido); vacía borra el campo.
  for (const valid of ["2026-12-03", "2024-02-29", "2026-01-31", "2000-02-29", "9999-12-31"]) {
    assert.deepEqual(sales.saleDocumentFieldsInput({fechaDocumento: valid}, HttpsError), {fechaDocumento: valid}, valid);
  }
  assert.deepEqual(sales.saleDocumentFieldsInput({fechaDocumento: ""}, HttpsError), {fechaDocumento: ""});
  for (const impossible of ["2026-02-31", "2026-12-021", "2100-02-29", "2026-06-31", "2026-02-30"]) {
    assert.throws(() => sales.saleDocumentFieldsInput({fechaDocumento: impossible}, HttpsError), {code: "invalid-argument"}, impossible);
  }

  const ok = await secretaria.confirmarVentaSecretariaHandler(req("sec", {ventaId: "v-ot", requestId: rid(), tipoDocumento: "factura", numeroDocumento: " F-123 ",
    fechaDocumento: "2026-12-03", condicionesPago: "Pago a 30 días", observaciones: "Entregar en recepción"}), deps);
  assert.equal(ok.venta.tipoDocumento, "factura");
  assert.equal(ok.venta.numeroDocumento, "F-123");
  assert.equal(ok.venta.fechaDocumento, "2026-12-03");
  assert.equal(ok.venta.condicionesPago, "Pago a 30 días");
  assert.equal(ok.venta.observaciones, "Entregar en recepción");
  const stored = db.store.get(`negocios/${B}/ventas/v-ot`);
  assert.equal(stored.tipoDocumento, "factura");
  assert.equal(stored.numeroDocumento, "F-123");
  // Sin campos de documento, el borrador conserva los suyos.
  const plain = world();
  const kept = await secretaria.confirmarVentaSecretariaHandler(req("sec", {ventaId: "v-ot", requestId: rid()}), depsFor(plain));
  assert.equal(kept.venta.tipoDocumento, "sin_documento");
  assert.equal(kept.venta.observaciones, "Generada al finalizar la orden de trabajo OT-0001.");
  console.log("OK entrada: solo ventaId, requestId, descuentoPct y los cinco campos de documento, con las validaciones de actualizarVentaBorrador");
}

// ---------- (b) SECRETARIA denegada en lo existente; (f) otro negocio ----------
{
  const db = world({[`negocios/${B}/ventas/v-trampa`]: trappedConfirmedSale()});
  const deps = depsFor(db);
  const before = JSON.stringify([...db.store.entries()]);
  const venta = {clienteId: "cliente-1", fechaVenta: "2026-12-02", items: [{lineaId: "l-1", itemId: "item-serv", cantidad: 1, precioUnitario: 1}]};
  const attempts = {
    crearVenta: () => sales.crearVentaHandler(req("sec", {requestId: rid(), venta}), deps),
    crearVentaDesdeCotizacion: () => sales.crearVentaDesdeCotizacionHandler(req("sec", {requestId: rid(), cotizacionId: "c-1"}), deps),
    actualizarVentaBorrador: () => sales.actualizarVentaBorradorHandler(req("sec", {ventaId: "v-ot", venta}), deps),
    confirmarVenta: () => sales.confirmarVentaHandler(req("sec", {ventaId: "v-ot", requestId: rid()}), deps),
    cancelarVentaBorrador: () => sales.cancelarVentaBorradorHandler(req("sec", {ventaId: "v-trampa", requestId: rid(), motivo: "prueba"}), deps),
  };
  for (const [name, attempt] of Object.entries(attempts)) {
    const error = await rejection(attempt());
    assert.equal(error.code, "permission-denied", name);
    assertClean(errorView(error), `${name} (error)`);
  }
  assert.equal(JSON.stringify([...db.store.entries()]), before);
  console.log("OK (b) SECRETARIA recibe permission-denied en los callables de ventas existentes (que devuelven costos)");

  // Los tres nuevos solo admiten SECRETARIA: los demás roles no entran por aquí.
  for (const who of ["own", "adm", "ven", "tec", "out"]) {
    for (const call of [
      () => secretaria.listarVentasSecretariaHandler(req(who, {}), deps, new Date(NOW)),
      () => secretaria.obtenerVentaSecretariaHandler(req(who, {ventaId: "v-ot"}), deps),
      () => secretaria.confirmarVentaSecretariaHandler(req(who, {ventaId: "v-ot", requestId: rid()}), deps),
    ]) assert.equal((await rejection(call())).code, "permission-denied", who);
  }
  // (f) Otro negocio: SECRETARIA no es miembro; y un id de venta de otro negocio no existe en el suyo.
  const foreign = (data) => ({auth: {uid: users.sec}, data: {businessId: OTHER, ...data}});
  const other = world({[`negocios/${OTHER}/ventas/v-otro`]: {...saleDoc("v-otro"), negocioId: OTHER}});
  other.store.delete(`membresias/${OTHER}__${users.sec}`);
  for (const call of [
    () => secretaria.listarVentasSecretariaHandler(foreign({}), depsFor(other), new Date(NOW)),
    () => secretaria.obtenerVentaSecretariaHandler(foreign({ventaId: "v-otro"}), depsFor(other)),
    () => secretaria.confirmarVentaSecretariaHandler(foreign({ventaId: "v-otro", requestId: rid()}), depsFor(other)),
  ]) assert.equal((await rejection(call())).code, "permission-denied");
  const cross = world({[`negocios/${OTHER}/ventas/v-otro`]: {...saleDoc("v-otro"), negocioId: OTHER}});
  assert.equal((await rejection(secretaria.obtenerVentaSecretariaHandler(req("sec", {ventaId: "v-otro"}), depsFor(cross)))).code, "not-found");
  assert.equal((await rejection(secretaria.confirmarVentaSecretariaHandler(req("sec", {ventaId: "v-otro", requestId: rid()}), depsFor(cross)))).code, "not-found");
  const mislabeled = world({[`negocios/${B}/ventas/v-mal`]: {...saleDoc("v-mal"), negocioId: OTHER}});
  assert.equal((await rejection(secretaria.obtenerVentaSecretariaHandler(req("sec", {ventaId: "v-mal"}), depsFor(mislabeled)))).code, "not-found");
  assert.equal((await rejection(secretaria.confirmarVentaSecretariaHandler(req("sec", {ventaId: "v-mal", requestId: rid()}), depsFor(mislabeled)))).code, "permission-denied");
  const list = await secretaria.listarVentasSecretariaHandler(req("sec", {}), depsFor(mislabeled), new Date(NOW));
  assert.equal(list.ventas.some((row) => row.id === "v-mal"), false);
  console.log("OK (f) otro negocio denegado en listado, detalle y confirmación");
}

// ---------- (c) Los roles actuales siguen igual ----------
{
  for (const who of ["own", "adm", "ven"]) {
    const db = world();
    const requestId = rid();
    const response = await sales.confirmarVentaHandler(req(who, {ventaId: "v-ot", requestId}), depsFor(db));
    assert.deepEqual(Object.keys(response).sort(), ["idempotent", "productosActualizados", "requestId", "venta"], who);
    assert.equal(response.idempotent, false);
    assert.equal(response.productosActualizados, 1);
    assert.equal(response.venta.estado, "confirmada");
    assert.equal(response.venta.confirmedAt, null);
    assert.equal(response.venta.efectosInventario[0].costoUnitario, COST, "la respuesta existente conserva efectosInventario con costos");
    assert.equal(response.venta.efectosInventario[0].costoTotal, COST_TOTAL);
    assert.equal(response.venta.confirmadoPorUid, users[who]);
    assert.equal(Object.hasOwn(response.venta, "confirmadoPorPerfil"), false, "sin options no se agregan campos");
    assert.equal(Object.hasOwn(response.venta, "descuentoAplicadoPor"), false);
    assert.equal(db.store.get(`negocios/${B}/inventario/item-prod`).stock, 8);
    const replay = await sales.confirmarVentaHandler(req(who, {ventaId: "v-ot", requestId}), depsFor(db));
    assert.equal(replay.idempotent, true);
    assert.equal(replay.venta.efectosInventario[0].costoUnitario, COST);
    // Un tercero sigue sin poder reutilizar el requestId.
  }
  // Las demás operaciones del equipo siguen funcionando con el mismo rol.
  const db = world();
  const updated = await sales.actualizarVentaBorradorHandler(req("ven", {ventaId: "v-ot", venta: {clienteId: "cliente-1", fechaVenta: "2026-12-02", items: [{lineaId: "l-1", itemId: "item-prod", cantidad: 2, precioUnitario: 15000}, {lineaId: "l-2", itemId: "item-serv", cantidad: 1, precioUnitario: 20000}], descuento: 500}}), depsFor(db));
  assert.equal(updated.venta.descuento, 500);
  console.log("OK (c) OWNER, ADMIN y VENTAS: confirmarVenta y actualizarVentaBorrador responden y escriben como antes");
}

// ---------- Errores sin costos ni montos (3) ----------
{
  const noCostSale = (id) => saleDoc(id, {items: [{...saleItem("l-1", "item-sin-costo", "producto", 1, 9999)}]});
  const scarceItem = {...businessDocs(B)[`negocios/${B}/inventario/item-prod`], stock: 1, valorInventario: COST};
  const db = world({
    [`negocios/${B}/ventas/v-sin-costo`]: noCostSale("v-sin-costo"),
    [`negocios/${B}/ventas/v-poco-stock`]: saleDoc("v-poco-stock", {items: [saleItem("l-1", "item-prod", "producto", 2, 15000)]}),
    [`negocios/${B}/inventario/item-prod`]: scarceItem,
    [`negocios/${B}/ventas/v-trampa`]: trappedConfirmedSale(),
    [`negocios/${B}/ventas/v-directa`]: saleDoc("v-directa", {otId: undefined, numeroOT: undefined}),
  });
  db.store.get(`negocios/${B}/inventario/item-sin-costo`).costoBase = undefined;
  const deps = depsFor(db);
  const errors = [];
  const run = async (label, promise) => { const error = await rejection(promise); errors.push({label, error}); return error; };

  const noCost = await run("producto sin costo", secretaria.confirmarVentaSecretariaHandler(req("sec", {ventaId: "v-sin-costo", requestId: rid()}), deps));
  assert.equal(noCost.code, "failed-precondition", `producto sin costo: ${noCost.code} ${noCost.message}`);
  assert.equal(noCost.message, "No se pudo confirmar la venta. Avisa a un administrador.");
  // El mismo caso con el callable existente sí trae el mensaje de costo (la prueba es significativa).
  const original = await rejection(sales.confirmarVentaHandler(req("own", {ventaId: "v-sin-costo", requestId: rid()}), deps));
  assert.match(original.message, /costo/i);

  const stock = await run("stock insuficiente", secretaria.confirmarVentaSecretariaHandler(req("sec", {ventaId: "v-poco-stock", requestId: rid()}), deps));
  assert.equal(stock.code, "failed-precondition");
  assert.match(stock.message, /^Stock insuficiente para Filtro\.$/);
  await run("venta de otro origen", secretaria.confirmarVentaSecretariaHandler(req("sec", {ventaId: "v-directa", requestId: rid()}), deps));
  await run("ya confirmada", secretaria.confirmarVentaSecretariaHandler(req("sec", {ventaId: "v-trampa", requestId: rid()}), deps));
  await run("campo no permitido", secretaria.confirmarVentaSecretariaHandler(req("sec", {ventaId: "v-ot", requestId: rid(), efectosInventario: [{costoUnitario: COST}]}), deps));
  await run("descuento sobre el tope", secretaria.confirmarVentaSecretariaHandler(req("sec", {ventaId: "v-ot", requestId: rid(), descuentoPct: 50}), deps));
  await run("tipoDocumento inválido", secretaria.confirmarVentaSecretariaHandler(req("sec", {ventaId: "v-ot", requestId: rid(), tipoDocumento: `x${COST}`}), deps));
  await run("ventaId inválido", secretaria.confirmarVentaSecretariaHandler(req("sec", {ventaId: "../x", requestId: rid()}), deps));
  await run("requestId inválido", secretaria.confirmarVentaSecretariaHandler(req("sec", {ventaId: "v-ot", requestId: "1"}), deps));
  await run("sin sesión", secretaria.confirmarVentaSecretariaHandler({data: {businessId: B}}, deps));
  await run("rol equivocado (confirmar)", secretaria.confirmarVentaSecretariaHandler(req("ven", {ventaId: "v-ot", requestId: rid()}), deps));
  await run("inexistente (detalle)", secretaria.obtenerVentaSecretariaHandler(req("sec", {ventaId: "no-existe"}), deps));
  await run("otro origen (detalle)", secretaria.obtenerVentaSecretariaHandler(req("sec", {ventaId: "v-directa"}), deps));
  await run("ventaId inválido (detalle)", secretaria.obtenerVentaSecretariaHandler(req("sec", {ventaId: ""}), deps));
  await run("rol equivocado (detalle)", secretaria.obtenerVentaSecretariaHandler(req("own", {ventaId: "v-ot"}), deps));
  await run("rol equivocado (listado)", secretaria.listarVentasSecretariaHandler(req("adm", {}), deps));
  await run("negocio inválido (listado)", secretaria.listarVentasSecretariaHandler({auth: {uid: users.sec}, data: {businessId: "../x"}}, deps));
  assert.ok(errors.length >= 17);
  for (const {label, error} of errors) {
    assert.equal(error.details, undefined, `${label}: details`);
    assertClean(errorView(error), `error «${label}»`);
    assert.doesNotMatch(error.message, /cost|margen|ganancia|promedio|inventario|valor/i, `${label}: ${error.message}`);
    assert.doesNotMatch(error.message, /\d{3,}/, `${label}: un monto o cifra en el mensaje: ${error.message}`);
  }
  console.log(`OK errores: ${errors.length} errores de los tres callables sin message ni details con campos de costo ni montos (incluido el producto sin costo)`);
}

console.log("SECRETARIA_SALES_SMOKE_OK");
