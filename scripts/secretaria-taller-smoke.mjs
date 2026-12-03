import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {CLEAN_JPEG} from "./work-order-jpeg-fixture.mjs";
import {completeDeliveryPhotos} from "./work-order-delivery-fixtures.mjs";
import {completeReceptionPhotos} from "./work-order-photo-fixtures.mjs";

// SECRETARIA en el Taller (etapa 3b), con emuladores (Auth, Firestore y Storage), llamando a los handlers reales:
//  - puede crear cliente, vehículo y OT; registrar la recepción y subir sus fotos; registrar la entrega (fotos, acta, contacto,
//    enlace de seguimiento) y leer el acta y el ingreso solo con la OT en «pendiente de entrega» o «cerrada»;
//  - NO puede aprobar, finalizar, cancelar, reabrir, reportar hallazgos, administrar ni asignar plazas, operar los trabajos
//    ni ver costos; ninguna respuesta suya lleva campos de precio o costo;
//  - los roles actuales siguen igual (TECNICO y MEMBER no ven nunca el documento de identidad).
// Ejecutar: npx firebase emulators:exec --project demo-valora-taller --only auth,firestore,storage "node scripts/secretaria-taller-smoke.mjs"
const {GCLOUD_PROJECT: projectId, FIREBASE_AUTH_EMULATOR_HOST: authHost, FIRESTORE_EMULATOR_HOST: firestoreHost,
  FIREBASE_STORAGE_EMULATOR_HOST: storageHost} = process.env;
if (!projectId?.startsWith("demo-") || ![authHost, firestoreHost, storageHost].every((host) => /^127\.0\.0\.1:\d+$/.test(host || ""))) {
  throw new Error("Ejecuta el smoke en emuladores locales (auth, firestore, storage) con un proyecto demo.");
}
const require = createRequire(new URL("../functions/package.json", import.meta.url));
const admin = require("firebase-admin");
const {HttpsError} = require("firebase-functions/v2/https");
const {requireOperationalBusinessAccess} = require("../functions/businessOnboarding");
const {requireTallerAccess, assertFreshTallerAccess} = require("../functions/tallerAccess");
const wo = require("../functions/workOrderPersistence");
const vehicles = require("../functions/vehiclePersistence");
const clients = {...require("../functions/clientPersistence"), ...require("../functions/clientDeletion"), ...require("../functions/clientHistory")};
const plazas = require("../functions/workOrderPlazas");
const {entregaOTHandler} = require("../functions/workOrderDelivery");
const {fotosRecepcionOTHandler} = require("../functions/workOrderReceptionPhotos");
const {fotosServicioOTHandler} = require("../functions/workOrderServicePhotos");
const {hallazgosOTHandler} = require("../functions/workOrderFindings");
const {seguimientoOTHandler} = require("../functions/workOrderTracking");

const storageBucket = `${projectId}.appspot.com`;
const adminApp = admin.initializeApp({projectId, storageBucket});
const db = admin.firestore();
const bucket = admin.storage().bucket();
const deps = {db, bucket, HttpsError, FieldValue: admin.firestore.FieldValue, auth: admin.auth(),
  requireBusinessAccess: requireOperationalBusinessAccess};

const businessId = "taller-secretaria";
const otherBusinessId = "taller-secretaria-ajeno";
const U = {owner: "s-owner", admin: "s-admin", tecResp: "s-tec-resp", tecOther: "s-tec-otro", member: "s-member", memberPerfil: "s-member-perfil",
  ventas: "s-ventas", finanzas: "s-finanzas", compras: "s-compras", secretaria: "s-secretaria", secretariaPerfil: "s-secretaria-perfil",
  outsider: "s-ajena"};
const ROLE_OF = {owner: "OWNER", admin: "ADMIN", tecResp: "TECNICO", tecOther: "TECNICO", member: "MEMBER", memberPerfil: "MEMBER",
  ventas: "VENTAS", finanzas: "FINANZAS", compras: "COMPRAS", secretaria: "SECRETARIA", secretariaPerfil: "SECRETARIA"};
let counter = 0;
const rid = () => `sec-${Date.now()}-${++counter}`;
const b64 = (bytes) => bytes.toString("base64");
const base = `negocios/${businessId}`;
const REQUEST = (uid, data) => ({auth: {uid}, data: {businessId, ...data}});

// Ninguna respuesta de SECRETARIA lleva campos de precio, costo, margen, total, monto ni stock.
const COST_KEY = /(precio|costo|margen|ganancia|total|monto|stock|descuento)/i;
const responses = [];
function assertNoCosts(value, path = "respuesta") {
  if (Array.isArray(value)) return value.forEach((item, index) => assertNoCosts(item, `${path}[${index}]`));
  if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      assert.equal(COST_KEY.test(key), false, `${path}.${key}: campo de costo o precio en una respuesta de SECRETARIA`);
      assertNoCosts(item, `${path}.${key}`);
    }
  }
}
const asSecretaria = async (label, promise) => {
  const result = await promise;
  assertNoCosts(result, label);
  responses.push(label);
  return result;
};
const denied = (label, promise, code = "permission-denied") => assert.rejects(promise, {code}, label);
const outcome = async (promise) => { try { await promise; return "ok"; } catch (error) { return error.code || "error"; } };

try {
  await Promise.all(Object.values(U).map((uid) => admin.auth().createUser({uid, email: `${uid}@example.test`}).catch((error) => {
    if (error.code !== "auth/uid-already-exists") throw error;
  })));
  const business = {estado: "activo", paisCodigo: "CL", monedaCodigo: "CLP", contratoJurisdiccionalVersion: 1,
    verificacionEmpresa: {estado: "VERIFICADA"}, modulosHabilitados: ["taller"]};
  const membership = (uid, negocioId, rol, extra = {}) => db.doc(`membresias/${negocioId}__${uid}`)
    .set({uid, negocioId, estado: "activo", rol, ...extra});
  await Promise.all([
    db.doc(`negocios/${businessId}`).set(business), db.doc(`negocios/${otherBusinessId}`).set(business),
    ...Object.entries(ROLE_OF).map(([key, rol]) => membership(U[key], businessId, rol,
      key === "memberPerfil" ? {profileId: "perfil-taller"} : key === "secretariaPerfil" ? {profileId: "perfil-sin-taller"} : {})),
    membership(U.outsider, otherBusinessId, "SECRETARIA"),
    db.doc(`${base}/perfilesEmpleados/perfil-taller`).set({negocioId: businessId, estado: "activo", modulos: ["taller"]}),
    // Un perfil sin el módulo Taller no restringe a SECRETARIA: su acceso es por rol, como en las reglas de Firestore.
    db.doc(`${base}/perfilesEmpleados/perfil-sin-taller`).set({negocioId: businessId, estado: "activo", modulos: ["clientes"]}),
    db.doc(`${base}/clientes/cliente-demo`).set({negocioId: businessId, clienteId: "cliente-demo", nombreRazonSocial: "María Pérez",
      telefono: "+56 9 6123 4587", estado: "activo"}),
  ]);

  // ------------------------------------------------------------------------------------------------ 1) Crear
  const clientPayload = (rut, nombre) => ({tipoCliente: "persona", rut, nombreRazonSocial: nombre, giro: "", email: "", telefono: "+56 9 1234 5678",
    direccion: "Av. Principal 123", regionCodigo: "13", regionNombre: "Metropolitana de Santiago", comunaCodigo: "13101",
    comunaNombre: "Santiago", personaContacto: "", notas: ""});
  const createdClient = (await asSecretaria("crearCliente", clients.crearClienteHandler(
    REQUEST(U.secretaria, {cliente: clientPayload("11.111.111-1", "Cliente Secretaria")}), deps))).cliente;
  assert.ok(createdClient.clienteId);
  const storedClient = (await db.doc(`${base}/clientes/${createdClient.clienteId}`).get()).data();
  assert.equal(storedClient.creadoPorUid, U.secretaria);
  assert.equal(storedClient.estado, "activo");
  await denied("cliente duplicado", clients.crearClienteHandler(REQUEST(U.secretaria, {cliente: clientPayload("11.111.111-1", "Otro")}), deps), "already-exists");
  await denied("campo no admitido", clients.crearClienteHandler(REQUEST(U.secretaria,
    {cliente: {...clientPayload("22.222.222-2", "Con extra"), estado: "archivado"}}), deps), "invalid-argument");
  // Solo crear: no edita, archiva, reactiva ni elimina.
  for (const [name, handler] of [["actualizarCliente", clients.actualizarClienteHandler], ["archivarCliente", clients.archivarClienteHandler],
    ["reactivarCliente", clients.reactivarClienteHandler], ["eliminarCliente", clients.eliminarClienteHandler]]) {
    await denied(name, handler(REQUEST(U.secretaria, {clienteId: createdClient.clienteId, cliente: clientPayload("11.111.111-1", "Cambio"),
      requestId: rid(), expectedActualizadoEn: 1, confirmacion: "Cliente Secretaria"}), deps));
  }
  await denied("historial del cliente", clients.obtenerHistorialClienteHandler(REQUEST(U.secretaria, {clienteId: createdClient.clienteId}),
    {...deps, requireBusinessAccess: require("../functions/businessOnboarding").requireBusinessAccess}));
  assert.equal((await db.doc(`${base}/clientes/${createdClient.clienteId}`).get()).data().nombreRazonSocial, "Cliente Secretaria");
  // Los roles que no podían crear clientes siguen sin poder (TECNICO, MEMBER, FINANZAS, COMPRAS).
  for (const key of ["tecResp", "member", "finanzas", "compras"]) {
    await denied(`${key} no crea clientes`, clients.crearClienteHandler(REQUEST(U[key], {cliente: clientPayload("33.333.333-3", "No")}), deps));
  }
  await clients.crearClienteHandler(REQUEST(U.ventas, {cliente: clientPayload("44.444.444-4", "Ventas crea")}), deps);
  await clients.crearClienteHandler(REQUEST(U.owner, {cliente: clientPayload("55.555.555-5", "Owner crea")}), deps);
  await denied("otro negocio", clients.crearClienteHandler(REQUEST(U.outsider, {cliente: clientPayload("66.666.666-6", "Ajena")}), deps));
  console.log("OK clientes: SECRETARIA solo crea (no edita, archiva, reactiva, elimina ni ve historial)");

  const selectable = await asSecretaria("listarClientesSeleccionablesTaller", vehicles.listarClientesSeleccionablesTallerHandler(REQUEST(U.secretaria, {}), deps));
  assert.ok(selectable.clientes.length >= 2);
  for (const client of selectable.clientes) assert.deepEqual(Object.keys(client).sort(), ["clienteId", "estado", "negocioId", "nombreRazonSocial"]);
  const vehiclePayload = (overrides = {}) => ({clienteId: createdClient.clienteId, patente: "AB-CD 12", vin: "", marca: "Toyota", modelo: "Corolla",
    anio: 2021, color: "Azul", tipo: "sedan", ...overrides});
  const vehicle = (await asSecretaria("crearVehiculo", vehicles.crearVehiculoHandler(
    REQUEST(U.secretaria, {requestId: rid(), vehiculo: vehiclePayload()}), deps))).vehiculo;
  assert.equal(vehicle.patente, "ABCD12");
  assert.equal((await db.doc(`${base}/vehiculos/${vehicle.vehiculoId}`).get()).data().creadoPorUid, U.secretaria);
  await denied("actualizarVehiculo", vehicles.actualizarVehiculoHandler(REQUEST(U.secretaria, {vehiculoId: vehicle.vehiculoId, requestId: rid(),
    vehiculo: {patente: "AB-CD 12", vin: "", marca: "Toyota", modelo: "Otro", anio: 2021, color: "Azul", tipo: "sedan"}, expectedActualizadoEn: 1}), deps));
  await denied("cambiarPropietarioVehiculo", vehicles.cambiarPropietarioVehiculoHandler(REQUEST(U.secretaria, {vehiculoId: vehicle.vehiculoId,
    clienteId: "cliente-demo", requestId: rid(), expectedActualizadoEn: 1}), deps));
  // MEMBER, VENTAS y FINANZAS siguen sin poder crear vehículos.
  for (const key of ["member", "ventas", "finanzas"]) {
    await denied(`${key} no crea vehículos`, vehicles.crearVehiculoHandler(REQUEST(U[key], {requestId: rid(), vehiculo: vehiclePayload({patente: "ZZ-ZZ 99"})}), deps));
  }
  const orderRequest = rid();
  const createdOrder = await asSecretaria("crearOrdenTrabajo", wo.crearOrdenTrabajoHandler(
    REQUEST(U.secretaria, {requestId: orderRequest, ordenTrabajo: {vehiculoId: vehicle.vehiculoId}}), deps));
  const otId = createdOrder.ordenTrabajo.otId;
  assert.equal(createdOrder.ordenTrabajo.estado, "ingresada");
  assert.equal(createdOrder.sinCambios, false);
  assert.equal((await wo.crearOrdenTrabajoHandler(REQUEST(U.secretaria, {requestId: orderRequest, ordenTrabajo: {vehiculoId: vehicle.vehiculoId}}), deps)).sinCambios, true);
  assert.equal((await db.doc(`${base}/ordenesTrabajo/${otId}`).get()).data().creadoPorUid, U.secretaria);
  for (const key of ["member", "ventas", "finanzas", "compras"]) {
    await denied(`${key} no crea OT`, wo.crearOrdenTrabajoHandler(REQUEST(U[key], {requestId: rid(), ordenTrabajo: {vehiculoId: vehicle.vehiculoId}}), deps));
  }
  await denied("otro negocio no crea OT", wo.crearOrdenTrabajoHandler(REQUEST(U.outsider, {requestId: rid(), ordenTrabajo: {vehiculoId: vehicle.vehiculoId}}), deps));
  assert.equal((await wo.crearOrdenTrabajoHandler(REQUEST(U.tecResp, {requestId: rid(), ordenTrabajo: {vehiculoId: vehicle.vehiculoId}}), deps)).ordenTrabajo.estado, "ingresada");
  // SECRETARIA con un perfil sin el módulo Taller: el acceso es por rol.
  await asSecretaria("crearOrdenTrabajo(perfil)", wo.crearOrdenTrabajoHandler(
    REQUEST(U.secretariaPerfil, {requestId: rid(), ordenTrabajo: {vehiculoId: vehicle.vehiculoId}}), deps));
  console.log("OK crear: SECRETARIA crea vehículo y OT; MEMBER, VENTAS y FINANZAS siguen sin poder");

  // ------------------------------------------------------------------------------------------------ 2) Recepción
  const orderRef = db.doc(`${base}/ordenesTrabajo/${otId}`);
  const photo = (zona, danos) => fotosRecepcionOTHandler({auth: {uid: U.secretaria}, data: {businessId, otId, operacion: "subir", zona, imagen: b64(CLEAN_JPEG),
    ...(danos ? {danos} : {})}}, deps);
  assert.equal((await asSecretaria("fotosRecepcionOT#subir", photo("tablero"))).zona, "tablero");
  assert.equal((await asSecretaria("fotosRecepcionOT#subir(daños)", photo("delantera", {conDanos: true, marcas: [{x: 0.5, y: 0.5, nota: "Rayón"}]}))).zona, "delantera");
  const read = await fotosRecepcionOTHandler({auth: {uid: U.secretaria}, data: {businessId, otId, operacion: "leer", zona: "tablero"}}, deps);
  assert.equal(read.imagen, b64(CLEAN_JPEG));
  for (const key of ["ventas", "finanzas", "compras"]) {
    await denied(`${key} no sube fotos de recepción`, fotosRecepcionOTHandler({auth: {uid: U[key]}, data: {businessId, otId, operacion: "subir", zona: "trasera",
      imagen: b64(CLEAN_JPEG), danos: {conDanos: false}}}, deps));
  }
  await completeReceptionPhotos(orderRef);
  const reception = {motivoCliente: "Ruido al frenar", kilometraje: 45000, nivelCombustible: "1/2", testigosEncendidos: false, testigos: [],
    ingresaNombre: "Juan Soto", ingresaDocumento: "12.345.678-5"};
  const received = await asSecretaria("registrarRecepcionOrdenTrabajo", wo.registrarRecepcionOrdenTrabajoHandler(
    REQUEST(U.secretaria, {otId, recepcion: reception}), deps));
  assert.equal(received.ordenTrabajo.recepcion.ingresaTieneDocumento, true);
  assert.ok(!JSON.stringify(received).includes("12.345.678"), "la recepción no devuelve el documento");
  assert.ok(!JSON.stringify((await orderRef.get()).data()).includes("12.345.678"), "la OT no guarda el documento");
  assert.equal((await orderRef.collection("recepcionActa").doc("persona").get()).data().documento, "12.345.678-5");
  for (const key of ["ventas", "finanzas", "compras"]) {
    await denied(`${key} no registra la recepción`, wo.registrarRecepcionOrdenTrabajoHandler(REQUEST(U[key], {otId, recepcion: reception}), deps));
  }
  await denied("otro negocio no registra la recepción", wo.registrarRecepcionOrdenTrabajoHandler(REQUEST(U.outsider, {otId, recepcion: reception}), deps));
  console.log("OK recepción: SECRETARIA sube fotos y registra la recepción; el documento queda solo en el servidor");

  // ------------------------------------------------------------------------------------------------ 3) Documento de identidad
  // Una OT por estado, todas con acta de entrega y persona de ingreso; el documento de identidad se pide por rol, operación y estado.
  const STATES = ["ingresada", "en_cola", "en_diagnostico", "esperando_aprobacion", "esperando_repuestos", "en_reparacion", "pendiente_entrega", "cerrada", "cancelada"];
  const orders = {};
  for (const estado of STATES) {
    const id = `ot-${estado}`;
    const ref = db.doc(`${base}/ordenesTrabajo/${id}`);
    await ref.set({otId: id, negocioId: businessId, numeroOT: `OT-${estado}`, estado, estadoAprobacion: estado === "ingresada" ? "pendiente" : "aprobada",
      recepcion: {motivoCliente: "x"}, clienteId: "cliente-demo", vehiculoId: vehicle.vehiculoId, responsableUid: U.tecResp, plazaId: null,
      actualizadoEn: new Date()});
    await ref.collection("entrega").doc("acta").set({negocioId: businessId, otId: id, receptorNombre: "Pedro Rojas", receptorDocumento: "11.111.111-1",
      observaciones: "", conforme: true, entregadaPorUid: U.owner, entregadaPorNombre: "Owner", entregadaEn: new Date(), fotos: {}});
    await ref.collection("recepcionActa").doc("persona").set({negocioId: businessId, otId: id, nombre: "Juan Soto", documento: "12.345.678-5"});
    orders[estado] = id;
  }
  const identityOp = (key, operacion, estado) => entregaOTHandler({auth: {uid: U[key]}, data: {businessId, otId: orders[estado], operacion}}, deps);
  const VISIBLE_TO_SECRETARIA = new Set(["pendiente_entrega", "cerrada"]);
  for (const operacion of ["acta", "ingreso"]) {
    const DOC = operacion === "acta" ? "11.111.111-1" : "12.345.678-5";
    for (const estado of STATES) {
      for (const key of Object.keys(U).filter((item) => item !== "outsider")) {
        const result = await outcome(identityOp(key, operacion, estado));
        const role = ROLE_OF[key];
        const expected = ["OWNER", "ADMIN"].includes(role) || (role === "SECRETARIA" && VISIBLE_TO_SECRETARIA.has(estado)) ? "ok" : "permission-denied";
        assert.equal(result, expected, `${operacion} · ${key} (${role}) · ${estado}: ${result}, se esperaba ${expected}`);
      }
      assert.equal(await outcome(identityOp("outsider", operacion, estado)), "permission-denied", `${operacion} · otro negocio · ${estado}`);
    }
    const seen = await asSecretaria(`entregaOT#${operacion}`, identityOp("secretaria", operacion, "pendiente_entrega"));
    assert.ok(JSON.stringify(seen).includes(DOC));
    // El documento no sale por ninguna otra operación de lectura.
    for (const key of ["tecResp", "tecOther", "member", "memberPerfil"]) {
      for (const estado of ["pendiente_entrega", "cerrada"]) {
        for (const other of ["estado", "contacto"]) {
          const value = await entregaOTHandler({auth: {uid: U[key]}, data: {businessId, otId: orders[estado], operacion: other}}, deps).catch((error) => error.code);
          assert.ok(!JSON.stringify(value).includes(DOC), `${other} no debe exponer el documento a ${key}`);
        }
      }
    }
  }
  console.log(`OK documento de identidad: ${2 * STATES.length * 11} combinaciones operación × estado × rol; SECRETARIA solo en pendiente_entrega y cerrada; TECNICO y MEMBER nunca`);

  // ------------------------------------------------------------------------------------------------ 4) Entrega
  const target = orders.pendiente_entrega;
  const targetRef = db.doc(`${base}/ordenesTrabajo/${target}`);
  const deliveryOp = (key, operacion, extra = {}, id = target) => entregaOTHandler({auth: {uid: U[key]}, data: {businessId, otId: id, operacion, ...extra}}, deps);
  // Contacto: SECRETARIA no es la responsable de la OT, pero puede contactar al cliente para la entrega.
  const contact = await asSecretaria("entregaOT#contacto", deliveryOp("secretaria", "contacto"));
  assert.deepEqual(contact, {nombre: "María Pérez", telefono: "+56 9 6123 4587", telefonoInternacional: "56961234587"});
  await denied("otro técnico no contacta", deliveryOp("tecOther", "contacto"));
  await denied("ventas no contacta", deliveryOp("ventas", "contacto"));
  assert.equal((await deliveryOp("tecResp", "contacto")).nombre, "María Pérez");
  // Fotos de entrega: SECRETARIA sube sin ser la responsable, y solo con la OT pendiente de entrega.
  await asSecretaria("entregaOT#subir", deliveryOp("secretaria", "subir", {zona: "delantera", imagen: b64(CLEAN_JPEG)}));
  await denied("subir fuera de pendiente_entrega", deliveryOp("secretaria", "subir", {zona: "delantera", imagen: b64(CLEAN_JPEG)}, orders.en_reparacion), "failed-precondition");
  await denied("subir con la OT cerrada", deliveryOp("secretaria", "subir", {zona: "trasera", imagen: b64(CLEAN_JPEG)}, orders.cerrada), "failed-precondition");
  await denied("otro técnico no sube", deliveryOp("tecOther", "subir", {zona: "trasera", imagen: b64(CLEAN_JPEG)}), "permission-denied");
  await denied("ventas no sube", deliveryOp("ventas", "subir", {zona: "trasera", imagen: b64(CLEAN_JPEG)}));
  await asSecretaria("entregaOT#estado", deliveryOp("secretaria", "estado"));
  assert.equal((await asSecretaria("entregaOT#leer", deliveryOp("secretaria", "leer", {zona: "delantera"}))).imagen, b64(CLEAN_JPEG));
  await completeDeliveryPhotos(targetRef);
  // Enlace de seguimiento (OT en ejecución).
  const link = await asSecretaria("seguimientoOT#enlace", seguimientoOTHandler(
    {auth: {uid: U.secretaria}, data: {businessId, otId: orders.en_reparacion, operacion: "enlace"}}, deps));
  assert.equal(link.activo, true);
  await denied("ventas no pide el enlace", seguimientoOTHandler({auth: {uid: U.ventas}, data: {businessId, otId: orders.en_reparacion, operacion: "enlace"}}, deps));

  // Registrar la entrega: SECRETARIA sí; las demás acciones de cierre y la aprobación, no.
  const revision = async (id) => (await db.doc(`${base}/ordenesTrabajo/${id}`).get()).data().actualizadoEn.toMillis();
  const closure = async (handler, key, id, extra = {}) => handler(REQUEST(U[key], {otId: id, requestId: rid(), expectedActualizadoEn: await revision(id), ...extra}), deps);
  const delivery = {entrega: {receptorNombre: "Pedro Rojas", receptorDocumento: "11.111.111-1", observaciones: "", conforme: true}};
  const stateOf = async (id) => (await db.doc(`${base}/ordenesTrabajo/${id}`).get()).data().estado;
  for (const [handler, label] of [[wo.finalizarReparacionOTHandler, "finalizar"], [wo.cancelarOTHandler, "cancelar"]]) {
    for (const estado of ["en_reparacion", "ingresada", "pendiente_entrega"]) {
      await denied(`${label} · SECRETARIA · ${estado}`, closure(handler, "secretaria", orders[estado]));
      assert.equal(await stateOf(orders[estado]), estado, `${label} no debe cambiar la OT`);
    }
  }
  await denied("registrarEntrega de otro negocio", closure(wo.registrarEntregaOTHandler, "outsider", target, delivery));
  await denied("registrarEntrega · ventas", closure(wo.registrarEntregaOTHandler, "ventas", target, delivery));
  await denied("registrarEntrega · finanzas", closure(wo.registrarEntregaOTHandler, "finanzas", target, delivery));
  await denied("entrega fuera de estado", closure(wo.registrarEntregaOTHandler, "secretaria", orders.en_reparacion, delivery), "failed-precondition");
  await denied("entrega sin datos del receptor", closure(wo.registrarEntregaOTHandler, "secretaria", target), "invalid-argument");
  const entregaRequest = REQUEST(U.secretaria, {otId: target, requestId: rid(), expectedActualizadoEn: await revision(target), ...delivery});
  const closed = await asSecretaria("registrarEntregaOT", wo.registrarEntregaOTHandler(entregaRequest, deps));
  assert.equal(closed.estado, "cerrada");
  assert.deepEqual(Object.keys(closed).sort(), ["estado", "estadoAprobacion", "otId", "plazaId"], "el resultado de la entrega no lleva ventas ni montos");
  assert.equal((await wo.registrarEntregaOTHandler(entregaRequest, deps)).sinCambios, true, "idempotente");
  const acta = (await targetRef.collection("entrega").doc("acta").get()).data();
  assert.equal(acta.entregadaPorUid, U.secretaria);
  assert.equal(acta.receptorDocumento, "11.111.111-1");
  assert.equal(await stateOf(target), "cerrada");
  // Los roles que hoy pueden registrar la entrega (TECNICO, MEMBER) siguen pudiendo; el resto de acciones no se tocó.
  for (const key of ["tecOther", "member"]) {
    const id = `ot-entrega-${key}`;
    await db.doc(`${base}/ordenesTrabajo/${id}`).set({otId: id, negocioId: businessId, numeroOT: id, estado: "pendiente_entrega", estadoAprobacion: "aprobada",
      recepcion: {motivoCliente: "x"}, clienteId: "cliente-demo", vehiculoId: vehicle.vehiculoId, plazaId: null, actualizadoEn: new Date()});
    await completeDeliveryPhotos(db.doc(`${base}/ordenesTrabajo/${id}`));
    assert.equal((await closure(wo.registrarEntregaOTHandler, key, id, delivery)).estado, "cerrada", `${key} sigue pudiendo registrar la entrega`);
  }
  // Hallazgo (no se cambia en 3b): hoy TECNICO y MEMBER pueden cancelar una OT en estados previos a la reparación.
  const toCancel = "ot-cancela-tecnico";
  await db.doc(`${base}/ordenesTrabajo/${toCancel}`).set({otId: toCancel, negocioId: businessId, numeroOT: toCancel, estado: "ingresada", estadoAprobacion: "pendiente",
    recepcion: null, clienteId: "cliente-demo", vehiculoId: vehicle.vehiculoId, plazaId: null, actualizadoEn: new Date()});
  assert.equal((await closure(wo.cancelarOTHandler, "tecOther", toCancel)).estado, "cancelada", "hallazgo: TECNICO cancela hoy y no se cambia");
  console.log("OK entrega: SECRETARIA sube fotos, contacta, pide el enlace y registra la entrega; no finaliza ni cancela");

  // ------------------------------------------------------------------------------------------------ 5) Lo que SECRETARIA no puede
  const awaiting = orders.esperando_aprobacion;
  const approvalInput = async () => ({otId: awaiting, requestId: rid(), expectedActualizadoEn: await revision(awaiting)});
  const NOT_ALLOWED = {
    aprobarOT: async () => wo.aprobarOTHandler(REQUEST(U.secretaria, {...(await approvalInput()), responsableUid: U.tecResp}), deps),
    rechazarOT: async () => wo.rechazarOTHandler(REQUEST(U.secretaria, {...(await approvalInput()), motivo: "No"}), deps),
    enviarOTAprobacion: async () => wo.enviarOTAprobacionHandler(REQUEST(U.secretaria, await approvalInput()), deps),
    revalidarDisponibilidadOT: async () => wo.revalidarDisponibilidadOTHandler(REQUEST(U.secretaria, await approvalInput()), deps),
    obtenerResumenAprobacionOT: async () => wo.obtenerResumenAprobacionOTHandler(REQUEST(U.secretaria, {otId: awaiting}), deps),
    listarCatalogoTaller: async () => wo.listarCatalogoTallerHandler(REQUEST(U.secretaria, {}), deps),
    listarPersonasAsignablesTaller: async () => wo.listarPersonasAsignablesTallerHandler(REQUEST(U.secretaria, {}), deps),
    obtenerEventosCierreOT: async () => wo.obtenerEventosCierreOTHandler(REQUEST(U.secretaria, {otId: awaiting}), deps),
    obtenerHistorialOT: async () => wo.obtenerHistorialOTHandler(REQUEST(U.secretaria, {otId: awaiting}), deps),
    registrarDiagnostico: async () => wo.registrarDiagnosticoHandler(REQUEST(U.secretaria, {otId: awaiting, requestId: rid(), diagnostico: {descripcion: "x"}}), deps),
    crearServicioOT: async () => wo.crearServicioOTHandler(REQUEST(U.secretaria, {otId: awaiting, requestId: rid(), servicio: {itemId: "x"}}), deps),
    iniciarServicioOT: async () => wo.iniciarServicioOTHandler(REQUEST(U.secretaria, {otId: orders.en_reparacion, servicioOtId: "s1", requestId: rid(), expectedActualizadoEn: 1}), deps),
    completarServicioOT: async () => wo.completarServicioOTHandler(REQUEST(U.secretaria, {otId: orders.en_reparacion, servicioOtId: "s1", requestId: rid(), expectedActualizadoEn: 1}), deps),
    reabrirServicioOT: async () => wo.reabrirServicioOTHandler(REQUEST(U.secretaria, {otId: orders.en_reparacion, servicioOtId: "s1", requestId: rid(), expectedActualizadoEn: 1}), deps),
    agregarProductoOT: async () => wo.agregarProductoOTHandler(REQUEST(U.secretaria, {otId: orders.en_reparacion, servicioOtId: "s1", requestId: rid(), producto: {itemId: "p", cantidad: 1}}), deps),
    definirRepuestosServicioOT: async () => wo.definirRepuestosServicioOTHandler(REQUEST(U.secretaria, {otId: orders.en_reparacion, servicioOtId: "s1", requestId: rid(), modo: "ninguno"}), deps),
    "hallazgosOT#reportar": async () => hallazgosOTHandler({auth: {uid: U.secretaria}, data: {businessId, otId: orders.en_reparacion, operacion: "reportar"}}, deps),
    "hallazgosOT#listar": async () => hallazgosOTHandler({auth: {uid: U.secretaria}, data: {businessId, otId: orders.en_reparacion, operacion: "listar"}}, deps),
    "hallazgosOT#foto": async () => hallazgosOTHandler({auth: {uid: U.secretaria}, data: {businessId, otId: orders.en_reparacion, operacion: "foto"}}, deps),
    "hallazgosOT#convertir": async () => hallazgosOTHandler({auth: {uid: U.secretaria}, data: {businessId, otId: orders.en_reparacion, operacion: "convertir"}}, deps),
    "fotosServicioOT#subir": async () => fotosServicioOTHandler({auth: {uid: U.secretaria}, data: {businessId, otId: orders.en_reparacion, servicioOtId: "s1", operacion: "subir", momento: "antes"}}, deps),
    "fotosServicioOT#leer": async () => fotosServicioOTHandler({auth: {uid: U.secretaria}, data: {businessId, otId: orders.en_reparacion, servicioOtId: "s1", operacion: "leer", momento: "antes"}}, deps),
    crearPlazaTaller: async () => plazas.crearPlazaTallerHandler(REQUEST(U.secretaria, {requestId: rid(), plaza: {nombre: "Plaza X"}}), deps),
    actualizarPlazaTaller: async () => plazas.actualizarPlazaTallerHandler(REQUEST(U.secretaria, {plazaId: "p1", plaza: {nombre: "Y"}, expectedActualizadoEn: 1}), deps),
    activarPlazaTaller: async () => plazas.activarPlazaTallerHandler(REQUEST(U.secretaria, {plazaId: "p1", expectedActualizadoEn: 1}), deps),
    inactivarPlazaTaller: async () => plazas.inactivarPlazaTallerHandler(REQUEST(U.secretaria, {plazaId: "p1", expectedActualizadoEn: 1}), deps),
    asignarPlazaOT: async () => plazas.asignarPlazaOTHandler(REQUEST(U.secretaria, {otId: orders.en_cola, plazaId: "p1", expectedActualizadoEn: 1}), deps),
    liberarPlazaOT: async () => plazas.liberarPlazaOTHandler(REQUEST(U.secretaria, {otId: orders.en_cola, expectedActualizadoEn: 1}), deps),
  };
  const before = (await orderRef.get()).data().estado;
  for (const [name, run] of Object.entries(NOT_ALLOWED)) await denied(`SECRETARIA no puede ${name}`, run());
  assert.equal((await db.doc(`${base}/ordenesTrabajo/${awaiting}`).get()).data().estado, "esperando_aprobacion");
  assert.equal((await orderRef.get()).data().estado, before);
  assert.equal((await db.collection(`${base}/plazasTaller`).get()).size, 0, "SECRETARIA no crea plazas");
  assert.equal((await db.collection(`${base}/ventas`).get()).size, 0, "SECRETARIA no genera ventas");
  console.log(`OK límites: ${Object.keys(NOT_ALLOWED).length} operaciones de Taller rechazadas para SECRETARIA (aprobar, finalizar, cancelar, reabrir, hallazgos, plazas, trabajos, costos)`);

  // ------------------------------------------------------------------------------------------------ 6) Revalidación en la transacción
  // La membresía se vuelve a leer dentro de la transacción: un cambio de rol, un estado inactivo o una suspensión cortan el acceso.
  const membershipRef = db.doc(`membresias/${businessId}__${U.secretaria}`);
  const context = await requireTallerAccess(REQUEST(U.secretaria, {}), deps, "deliver");
  const fresh = (capability = "deliver") => db.runTransaction((transaction) => assertFreshTallerAccess(transaction, context, deps, capability));
  assert.equal((await fresh()).rol, "SECRETARIA");
  await denied("capacidad vieja", fresh("operate"));
  await denied("capacidad vieja (manage)", fresh("manage"));
  await membershipRef.update({rol: "VENTAS"});
  await denied("rol cambiado", fresh());
  await membershipRef.update({rol: "SECRETARIA", estado: "inactivo"});
  await denied("membresía inactiva", fresh());
  await membershipRef.update({estado: "activo"});
  await db.doc(`usuarios/${U.secretaria}`).set({estadoPlataforma: "suspendido"});
  await denied("cuenta suspendida", fresh());
  await db.doc(`usuarios/${U.secretaria}`).set({estadoPlataforma: "activo"});
  assert.equal((await fresh()).rol, "SECRETARIA");
  console.log("OK revalidación: cambio de rol, membresía inactiva y cuenta suspendida cortan el acceso");

  console.log(`SECRETARIA_TALLER_SMOKE_OK: ${responses.length} respuestas de SECRETARIA sin campos de costo`);
} finally {
  await adminApp.delete();
}
