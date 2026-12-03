"use strict";

// Ventas para SECRETARIA: ve y confirma las ventas generadas desde una OT sin acceder a costos, ganancia ni margen.
// Toda respuesta se arma con una LISTA BLANCA de campos (nunca se filtra el documento de la venta), y SECRETARIA no se
// agrega a ningún callable existente: estos tres son los únicos que la admiten.
const {adaptDocumentLocalization} = require("./localization");
const {mulRound, sanitizeDecimals, sumMoney} = require("./money");
const {
  calculateSaleTotals,
  confirmarVentaHandler,
  saleDocumentFieldsInput,
} = require("./salePersistence");

const SECRETARIA_SALES_ROLES = Object.freeze(["SECRETARIA"]);
// Tope del descuento (porcentaje sobre el neto antes de IVA) que SECRETARIA puede aplicar al confirmar.
// Valor inicial 0: ningún descuento hasta que el cliente defina el tope.
const SECRETARIA_MAX_DISCOUNT_PCT = 0;
// Ventas confirmadas "recientes" que muestra el listado, y límites de lectura (sin índices nuevos).
const SECRETARIA_RECENT_SALES_DAYS = 30;
const MAX_DRAFT_SALES_READ = 300;
const MAX_CONFIRMED_SALES_READ = 500;
const MAX_LISTED_SALES = 200;
const MAX_SALE_EVENTS = 50;

// Lista blanca de salida: lo único que sale. Un campo nuevo en la venta NO aparece hasta que se agregue aquí.
const SECRETARIA_SALE_WHITELIST = Object.freeze({
  venta: Object.freeze(["id", "numero", "estado", "fechaVenta", "fechaDocumento", "tipoDocumento", "numeroDocumento",
    "condicionesPago", "observaciones", "moneda", "montoDecimales", "impuestoNombre", "otId", "numeroOT",
    "cliente", "items", "totales", "auditoria"]),
  cliente: Object.freeze(["clienteId", "nombreRazonSocial", "identificadorFiscal", "email", "telefono"]),
  item: Object.freeze(["lineaId", "codigo", "nombre", "unidad", "tipoItem", "cantidad", "precioUnitario",
    "descuentoPct", "descuentoLinea", "totalLinea"]),
  totales: Object.freeze(["subtotal", "descuentoItems", "descuento", "descuentoTotal", "neto", "afectaIva", "tasaIva",
    "iva", "total"]),
  auditoria: Object.freeze(["confirmadoPorUid", "confirmadoPorPerfil", "confirmedAt", "descuentoAplicadoPor"]),
  perfil: Object.freeze(["rol", "profileId", "profileName"]),
  descuentoAplicadoPor: Object.freeze(["uid", "nombre", "profileId", "profileName", "porcentaje", "monto"]),
  evento: Object.freeze(["tipo", "fecha", "motivo"]),
  resumen: Object.freeze(["id", "numero", "estado", "fechaVenta", "numeroOT", "otId", "cliente", "total", "moneda",
    "montoDecimales"]),
  resumenCliente: Object.freeze(["clienteId", "nombreRazonSocial"]),
});

const CONFIRM_INPUT_KEYS = Object.freeze(["businessId", "ventaId", "requestId", "descuentoPct", "tipoDocumento",
  "numeroDocumento", "fechaDocumento", "condicionesPago", "observaciones"]);
const GENERIC_CONFIRM_ERROR = "No se pudo confirmar la venta. Avisa a un administrador.";
// Palabras que delatan costos, ganancia o margen: un mensaje de error que las contenga no se entrega tal cual.
const COST_WORDS = /cost|margen|ganancia|utilidad|promedio|valor\s*(de\s*)?inventario|efectos?\s*(de\s*)?inventario/i;

function fail(HttpsError, code, message) { throw new HttpsError(code, message); }
const str = (value, max = 4000) => (typeof value === "string" ? value.slice(0, max) : "");
const num = (value) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
function pick(source, keys, build) {
  const out = {};
  for (const key of keys) out[key] = build[key](source);
  return out;
}
function isoDate(value) {
  if (!value) return null;
  const millis = typeof value.toMillis === "function" ? value.toMillis() : value instanceof Date ? value.getTime() : null;
  return Number.isFinite(millis) ? new Date(millis).toISOString() : null;
}

function toClient(snapshot = {}) {
  return pick(snapshot, SECRETARIA_SALE_WHITELIST.cliente, {
    clienteId: (c) => str(c.clienteId, 160),
    nombreRazonSocial: (c) => str(c.nombreRazonSocial, 240),
    identificadorFiscal: (c) => str(c.identificadorFiscalValor || c.identificadorFiscalNormalizado || c.rut, 60),
    email: (c) => str(c.email, 240),
    telefono: (c) => str(c.telefono, 100),
  });
}
function toItem(line = {}) {
  return pick(line, SECRETARIA_SALE_WHITELIST.item, {
    lineaId: (l) => str(l.lineaId, 160), codigo: (l) => str(l.codigo, 100), nombre: (l) => str(l.nombre, 240),
    unidad: (l) => str(l.unidad, 80), tipoItem: (l) => str(l.tipoItem, 20), cantidad: (l) => num(l.cantidad),
    precioUnitario: (l) => num(l.precioUnitario), descuentoPct: (l) => num(l.descuentoPct),
    descuentoLinea: (l) => num(l.descuentoLinea), totalLinea: (l) => num(l.totalLinea),
  });
}
function toTotals(sale = {}) {
  return pick(sale, SECRETARIA_SALE_WHITELIST.totales, {
    subtotal: (s) => num(s.subtotal), descuentoItems: (s) => num(s.descuentoItems), descuento: (s) => num(s.descuento),
    descuentoTotal: (s) => num(s.descuentoTotal), neto: (s) => num(s.neto), afectaIva: (s) => s.afectaIva !== false,
    tasaIva: (s) => num(s.tasaIva), iva: (s) => num(s.iva), total: (s) => num(s.total),
  });
}
function toProfile(profile) {
  if (!profile || typeof profile !== "object") return null;
  return pick(profile, SECRETARIA_SALE_WHITELIST.perfil, {
    rol: (p) => str(p.rol, 40), profileId: (p) => str(p.profileId, 160), profileName: (p) => str(p.profileName, 80),
  });
}
function toDiscountActor(actor) {
  if (!actor || typeof actor !== "object") return null;
  return pick(actor, SECRETARIA_SALE_WHITELIST.descuentoAplicadoPor, {
    uid: (a) => str(a.uid, 160), nombre: (a) => str(a.nombre, 200), profileId: (a) => str(a.profileId, 160),
    profileName: (a) => str(a.profileName, 80), porcentaje: (a) => num(a.porcentaje), monto: (a) => num(a.monto),
  });
}

function toSecretariaSale(sale = {}, id = "") {
  const out = pick(sale, SECRETARIA_SALE_WHITELIST.venta.filter((key) => !["id", "cliente", "items", "totales", "auditoria"].includes(key)), {
    numero: (s) => str(s.numero, 40), estado: (s) => str(s.estado, 20), fechaVenta: (s) => str(s.fechaVenta, 10),
    fechaDocumento: (s) => str(s.fechaDocumento, 10), tipoDocumento: (s) => str(s.tipoDocumento, 20),
    numeroDocumento: (s) => str(s.numeroDocumento, 120), condicionesPago: (s) => str(s.condicionesPago, 2000),
    observaciones: (s) => str(s.observaciones, 4000), moneda: (s) => str(s.moneda, 3),
    montoDecimales: (s) => num(s.montoDecimales), impuestoNombre: (s) => str(s.impuestoNombre, 40),
    otId: (s) => str(s.otId, 160), numeroOT: (s) => str(s.numeroOT, 40),
  });
  return {
    id: str(id || sale.ventaId, 160),
    ...out,
    cliente: toClient(sale.clienteSnapshot),
    items: (Array.isArray(sale.items) ? sale.items : []).map(toItem),
    totales: toTotals(sale),
    auditoria: pick(sale, SECRETARIA_SALE_WHITELIST.auditoria, {
      confirmadoPorUid: (s) => str(s.confirmadoPorUid, 160), confirmadoPorPerfil: (s) => toProfile(s.confirmadoPorPerfil),
      confirmedAt: (s) => isoDate(s.confirmedAt), descuentoAplicadoPor: (s) => toDiscountActor(s.descuentoAplicadoPor),
    }),
  };
}
function toSummary(sale = {}, id = "") {
  return pick(sale, SECRETARIA_SALE_WHITELIST.resumen, {
    id: () => str(id || sale.ventaId, 160), numero: (s) => str(s.numero, 40), estado: (s) => str(s.estado, 20),
    fechaVenta: (s) => str(s.fechaVenta, 10), numeroOT: (s) => str(s.numeroOT, 40), otId: (s) => str(s.otId, 160),
    cliente: (s) => pick(s.clienteSnapshot || {}, SECRETARIA_SALE_WHITELIST.resumenCliente, {
      clienteId: (c) => str(c.clienteId, 160), nombreRazonSocial: (c) => str(c.nombreRazonSocial, 240),
    }),
    total: (s) => num(s.total), moneda: (s) => str(s.moneda, 3), montoDecimales: (s) => num(s.montoDecimales),
  });
}
function toEvent(event = {}) {
  return pick(event, SECRETARIA_SALE_WHITELIST.evento, {
    tipo: (e) => str(e.tipo, 60), fecha: (e) => isoDate(e.creadoEn), motivo: (e) => str(e.motivo, 500),
  });
}

function secretariaAccess(request, dependencies) {
  return dependencies.requireBusinessAccess(request, {db: dependencies.db, HttpsError: dependencies.HttpsError},
    {roles: SECRETARIA_SALES_ROLES, requiresVerifiedBusiness: true});
}
function saleId(value, HttpsError) {
  const result = String(value ?? "").trim();
  if (!/^[a-zA-Z0-9_.:-]{1,160}$/.test(result)) fail(HttpsError, "invalid-argument", "La venta no es válida.");
  return result;
}
// Solo cuentan las ventas que genera una OT (llevan otId); para el resto la venta "no existe" para SECRETARIA.
function assertOrderSale(sale, businessId, HttpsError) {
  if (!sale || sale.negocioId !== businessId || !str(sale.otId, 160)) fail(HttpsError, "not-found", "No se encontró la venta.");
}

async function listarVentasSecretariaHandler(request, dependencies, clock = new Date()) {
  const {businessRef, businessId} = await secretariaAccess(request, dependencies);
  const since = new Date(clock.getTime() - SECRETARIA_RECENT_SALES_DAYS * 24 * 60 * 60 * 1000);
  const [drafts, confirmed] = await Promise.all([
    businessRef.collection("ventas").where("estado", "==", "borrador").limit(MAX_DRAFT_SALES_READ).get(),
    businessRef.collection("ventas").where("confirmedAt", ">=", since).orderBy("confirmedAt", "desc").limit(MAX_CONFIRMED_SALES_READ).get(),
  ]);
  const seen = new Set();
  const rows = [];
  for (const snapshot of [...drafts.docs, ...confirmed.docs]) {
    const sale = snapshot.data() || {};
    if (seen.has(snapshot.id) || sale.negocioId !== businessId || !str(sale.otId, 160)) continue;
    if (sale.estado !== "borrador" && sale.estado !== "confirmada") continue;
    seen.add(snapshot.id);
    rows.push({sort: Math.max(isoMillis(sale.confirmedAt), isoMillis(sale.createdAt)), summary: toSummary(sale, snapshot.id)});
  }
  rows.sort((left, right) => right.sort - left.sort);
  return {ventas: rows.slice(0, MAX_LISTED_SALES).map((row) => row.summary), descuentoMaximoPct: SECRETARIA_MAX_DISCOUNT_PCT,
    diasRecientes: SECRETARIA_RECENT_SALES_DAYS};
}
function isoMillis(value) { return typeof value?.toMillis === "function" ? value.toMillis() : 0; }

async function obtenerVentaSecretariaHandler(request, dependencies) {
  const {HttpsError} = dependencies;
  const {businessRef, businessId} = await secretariaAccess(request, dependencies);
  const ventaId = saleId(request?.data?.ventaId, HttpsError);
  const saleRef = businessRef.collection("ventas").doc(ventaId);
  const snapshot = await saleRef.get();
  const sale = snapshot.exists ? snapshot.data() || {} : null;
  assertOrderSale(sale, businessId, HttpsError);
  const events = await saleRef.collection("eventos").orderBy("creadoEn", "asc").limit(MAX_SALE_EVENTS).get();
  return {
    venta: toSecretariaSale(sale, ventaId),
    historial: events.docs.map((event) => toEvent(event.data() || {})),
    descuentoMaximoPct: SECRETARIA_MAX_DISCOUNT_PCT,
  };
}

function validateConfirmInput(data, HttpsError, maxDiscountPct) {
  if (!data || typeof data !== "object" || Array.isArray(data)) fail(HttpsError, "invalid-argument", "La solicitud no es válida.");
  if (Object.keys(data).some((key) => !CONFIRM_INPUT_KEYS.includes(key))) {
    fail(HttpsError, "invalid-argument", "La solicitud contiene campos no permitidos.");
  }
  const documentFields = saleDocumentFieldsInput(data, HttpsError);
  let discountPct = 0;
  if (data.descuentoPct !== undefined) {
    const value = data.descuentoPct;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || Math.round(value * 100) / 100 !== value) {
      fail(HttpsError, "invalid-argument", "El descuento no es válido.");
    }
    if (value > maxDiscountPct) fail(HttpsError, "invalid-argument", "El descuento supera el máximo permitido para tu rol.");
    discountPct = value;
  }
  return {documentFields, discountPct};
}

// Un mensaje del flujo de confirmación nunca llega con costos, montos ni detalles. Mantiene el código del error.
function safeConfirmError(error, HttpsError) {
  if (!error || typeof error.code !== "string" || typeof error.message !== "string") return error;
  let message = error.message.replace(/^(Stock insuficiente para .*?)\. Disponible: .*$/, "$1.");
  if (COST_WORDS.test(message)) message = GENERIC_CONFIRM_ERROR;
  return new HttpsError(error.code, message);
}

async function confirmarVentaSecretariaHandler(request, dependencies) {
  const {HttpsError} = dependencies;
  if (!request?.auth?.uid) fail(HttpsError, "unauthenticated", "Debes iniciar sesión.");
  // Nada de líneas, precios ni efectos: solo la lista de entrada de abajo, validada antes de leer o escribir.
  // El tope sale de la constante; `dependencies.maxDiscountPct` solo existe para las pruebas (index.js nunca lo define).
  const maxDiscountPct = dependencies.maxDiscountPct ?? SECRETARIA_MAX_DISCOUNT_PCT;
  const {documentFields, discountPct} = validateConfirmInput(request.data, HttpsError, maxDiscountPct);
  const businessId = String(request.data.businessId ?? "");
  const options = {
    roles: SECRETARIA_SALES_ROLES,
    inspectSale: (sale, {replay}) => {
      assertOrderSale(sale, businessId, HttpsError);
      if (!replay && sale.estado !== "borrador") fail(HttpsError, "failed-precondition", "Solo puedes confirmar ventas en borrador.");
    },
    prepareSale: (sale, context) => {
      const membership = context.membership || {};
      const profile = {rol: "SECRETARIA", profileId: str(membership.profileId, 160), profileName: str(membership.profileName, 80)};
      const patch = {...documentFields, confirmadoPorPerfil: profile};
      if (discountPct > 0) {
        if (num(sale.descuento) > 0) fail(HttpsError, "failed-precondition", "La venta ya tiene un descuento aplicado.");
        const decimals = sanitizeDecimals(adaptDocumentLocalization(sale).montoDecimales);
        const base = sumMoney([num(sale.subtotal), -num(sale.descuentoItems)], decimals);
        const amount = mulRound(base, discountPct, decimals, 100);
        Object.assign(patch, calculateSaleTotals(sale.items || [], HttpsError, {
          descuentoGeneral: amount, afectaIva: sale.afectaIva !== false,
          tasaIva: adaptDocumentLocalization(sale).tasaIva, decimals,
        }), {
          descuentoAplicadoPor: {uid: context.uid, nombre: str(membership.nombre || membership.correo, 200) || "Persona del equipo",
            profileId: profile.profileId, profileName: profile.profileName, porcentaje: discountPct, monto: amount},
        });
      }
      return patch;
    },
    mapResponse: (response) => ({
      venta: toSecretariaSale(response.venta, response.venta?.id),
      requestId: str(response.requestId, 120), idempotent: response.idempotent === true,
      productosActualizados: num(response.productosActualizados),
    }),
  };
  try {
    return await confirmarVentaHandler(request, dependencies, options);
  } catch (error) {
    throw safeConfirmError(error, HttpsError);
  }
}

module.exports = {
  CONFIRM_INPUT_KEYS,
  SECRETARIA_MAX_DISCOUNT_PCT,
  SECRETARIA_RECENT_SALES_DAYS,
  SECRETARIA_SALES_ROLES,
  SECRETARIA_SALE_WHITELIST,
  confirmarVentaSecretariaHandler,
  listarVentasSecretariaHandler,
  obtenerVentaSecretariaHandler,
  toSecretariaSale,
};
