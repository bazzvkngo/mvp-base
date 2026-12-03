"use strict";

const {createHash} = require("node:crypto");
const {resolveBaseTaxSettings} = require("./businessJurisdiction");
const {validateBusinessSnapshot} = require("./businessMemberships");
const {assertBusinessCanOperate} = require("./businessOperations");
const {crearClienteHandler} = require("./clientPersistence");
const {buildFiscalIdentifier, isValidFiscalIdentifier, normalizeChileanRut} = require("./fiscalIdentifier");
const {adaptDocumentLocalization, documentLocalizationSnapshot} = require("./localization");
const {assertBusinessModuleEnabled} = require("./moduleAccess");
const {roundMoney} = require("./money");
const {confirmarVentaHandler, crearVentaHandler} = require("./salePersistence");
const {
  guardarCitaVeterinariaHandler,
  resolveVeterinaryAppointmentTimeZone,
} = require("./veterinaryAppointmentPersistence");
const {assignVeterinaryOrder, createOrder} = require("./veterinaryAttentionPersistence");
const {createVeterinaryBox} = require("./veterinaryBoxPersistence");
const {importVeterinaryModel} = require("./veterinaryModels");
const {requestIdForAttention, VETERINARY_SALE_INTENTS} = require("./veterinaryAttentionSale");
const {guardarPacienteVeterinarioHandler} = require("./veterinaryPatientPersistence");
const {
  assertCurrentVeterinaryGrant,
  listAssignableVeterinaryProfessionals,
  requireVeterinaryProfessionalAccess,
} = require("./veterinaryProfessionalAccess");
const {finishAppointmentTriage, finishWalkInTriage, guardarRecepcionVeterinariaHandler} = require("./veterinaryReceptionPersistence");
const {consultarDisponibilidadOperativaVeterinaria} = require("./veterinarySchedule");

const SECRETARIA = "veterinaria_recepcion";
const TRIAGE = "veterinaria_triage";
const ASSIGNED_VETERINARIAN = "veterinaria_asignada";
const APPOINTMENT_QUEUE = ["en_espera"];
const PATIENT_FIELDS = [
  "tutorClienteId", "nombre", "especie", "raza", "sexo", "fechaNacimiento",
  "edadEstimada", "peso", "color", "microchip", "alergias", "antecedentes", "observaciones",
];
const PATIENT_LIST_FIELDS = ["raza", "tutorClienteId", "microchip"];
const PATIENT_DETAIL_FIELDS = [...PATIENT_LIST_FIELDS, "sexo", "color", "fechaNacimiento", "edadEstimada"];
const SCHEDULE_FIELDS = ["pacienteId", "fecha", "hora", "motivo", "profesionalUid"];
const ARRIVAL_FIELDS = ["horaLlegada", "observacionesRecepcion"];
const TRIAGE_FIELDS = [
  "prioridad", "pesoKg", "temperaturaC", "frecuenciaCardiaca", "frecuenciaRespiratoria", "observacionesTriage",
];
const APPOINTMENT_FIELDS = [...SCHEDULE_FIELDS, "estado", "profesionalNombre"];
const WALK_IN_ORIGINS = ["directa", "emergencia"];
const ACTIVE_ORDER_STATES = ["en_espera", "en_atencion"];
const ADMINISTRATIVE_ORDER_FIELDS = [
  "pacienteId", "origen", "estado", "box", "tipoAtencion", "profesionalUid", "profesionalNombre",
];
const ORDER_TRIAGE_PROJECTION = ["recepcion.horaLlegada", "recepcion.recibidaEn", "triage.prioridad", "recibidoEn", "creadoEn"];
const ORDER_ACTIVITY_FIELDS = ["iniciadaEn", "finalizadaEn", "canceladaEn"];
const ADMINISTRATIVE_ORDER_PROJECTION = [
  ...ADMINISTRATIVE_ORDER_FIELDS, "citaId", "triagePendiente", ...ORDER_TRIAGE_PROJECTION, ...ORDER_ACTIVITY_FIELDS,
];
const SECRETARIA_OPERATIONS = new Set([
  "crearPaciente", "agendar", "reprogramar", "presente", "ausente", "cancelar", "asignarProfesional", "crearCliente", "crearVenta",
  "confirmarVenta", "crearOrden", "asignarOrden", "agregarBox",
]);
const ID = /^[a-zA-Z0-9_-]{1,120}$/;
const DOCUMENT_ID = /^[a-zA-Z0-9_-]{1,160}$/;
const OFFICE_SALE_REQUEST_PREFIX = "recepcion-vet-";
const SALE_STATES = new Set(["borrador", "confirmada", "cancelada"]);
const SALE_STOCK_STATES = new Set(["completo", "no_aplica", "parcial_pendiente", "pendiente_abastecimiento", "revertido"]);
const EXTERNAL_SALE_ORIGIN_FIELDS = ["cotizacionId", "cotizacionNumero", "trabajoId"];
const ATTENTION_SALE_ORIGIN_FIELDS = ["atencionId", "origenAtencionId"];
const SALE_LIST_FIELDS = [
  "negocioId", "creadoPorUid", "numero", "clienteSnapshot.nombreRazonSocial", "clienteNombre",
  "fechaVenta", "estado", "estadoStock", "stockAplicado", "stockRevertido", "total", "moneda",
  "monedaCodigo", "locale", "numeroDocumento", "updatedAt", "createdAt",
  ...EXTERNAL_SALE_ORIGIN_FIELDS, ...ATTENTION_SALE_ORIGIN_FIELDS,
];
const SALE_SOURCE_FIELDS = ["negocioId", "ventaId", "uidUsuario", "estado", "atencionId", "cerradoPorUid"];
const SALE_SUMMARY_PROJECTION = [...new Set([...SALE_LIST_FIELDS, ...SALE_SOURCE_FIELDS])];

function subset(source, fields) {
  if (!source || typeof source !== "object" || Array.isArray(source)) return {};
  return Object.fromEntries(fields.filter((key) => Object.hasOwn(source, key) && source[key] !== undefined)
    .map((key) => [key, source[key]]));
}

function officeRole(membership, HttpsError) {
  if (membership?.rol === "MEMBER" && membership.estado === "activo" && typeof membership.profileId === "string" &&
      DOCUMENT_ID.test(membership.profileId) && Array.isArray(membership.modules) &&
      !membership.modules.includes(ASSIGNED_VETERINARIAN)) {
    if (membership.modules.includes(SECRETARIA)) return SECRETARIA;
    if (membership.modules.includes(TRIAGE)) return TRIAGE;
  }
  throw new HttpsError("permission-denied", "Tu perfil no tiene acceso a la operación veterinaria solicitada.");
}

function businessDocuments(context, collection) {
  return context.businessRef.collection(collection).where("negocioId", "==", context.businessId);
}

function snapshotItems(snapshot) {
  return snapshot.docs.map((doc) => ({...doc.data(), id: doc.id}));
}

async function lookupOfficeClientsByFiscalId(context, key, HttpsError) {
  if (typeof key !== "string" || !/^[A-Z0-9]{1,40}$/.test(key) || !/\d/.test(key)) {
    throw new HttpsError("invalid-argument", "Ingresa una identificación fiscal completa.");
  }
  const {paisCodigo, identificadorFiscalValor, identificadorFiscalNormalizado} =
    buildFiscalIdentifier(context.businessSnapshot.get("paisCodigo") || "CL", key);
  const complete = paisCodigo === "CL" ? /^\d{7,8}[\dK]$/.test(key) : isValidFiscalIdentifier(paisCodigo, key);
  if (!complete || key !== identificadorFiscalNormalizado) {
    throw new HttpsError("invalid-argument", "Ingresa una identificación fiscal completa.");
  }
  const aliases = [key, identificadorFiscalValor];
  if (paisCodigo === "CL") aliases.push(normalizeChileanRut(key));
  const values = [...new Set(aliases.flatMap((value) => [value, value.toLowerCase()]))];
  const collection = context.businessRef.collection("clientes");
  const fields = ["identificadorFiscalNormalizado", "identificadorFiscalValor", "rutNormalizado", "rut"];
  const snapshots = await Promise.all(fields.map((field) =>
    collection.where(field, "in", values).select("negocioId", "estado").get(),
  ));
  const matchingIds = snapshots.flatMap(({docs}) => docs
      .filter((doc) => doc.get("negocioId") === context.businessId && doc.get("estado") === "activo")
      .map((doc) => doc.id));
  return {clienteIds: [...new Set(matchingIds)]};
}

function patientTextFields(patient, fields) {
  return subset(patient, fields.filter((field) => typeof patient[field] === "string"));
}

function isListedPatient({nombre, estado = "activo"}) {
  return estado === "activo" && typeof nombre === "string" && Boolean(nombre.trim());
}

function patientListRow(patient, reception) {
  if (!isListedPatient(patient)) return [];
  const {id, nombre, especie} = patient;
  const summary = {id, nombre, especie: typeof especie === "string" ? especie : "", estado: "activo"};
  if (!reception) return [summary];
  return [{
    ...summary,
    ...patientTextFields(patient, PATIENT_LIST_FIELDS),
    ...(Number.isSafeInteger(patient.version) && patient.version >= 0 ? {version: patient.version} : {}),
  }];
}

async function officePatient(context, pacienteId, photoOnly, {db, HttpsError}) {
  if (typeof pacienteId !== "string" || !DOCUMENT_ID.test(pacienteId)) {
    throw new HttpsError("invalid-argument", "Selecciona un paciente válido.");
  }
  const {businessId, businessRef} = context;
  const patientRef = businessRef.collection("pacientesVeterinarios").doc(pacienteId);
  const photoRef = patientRef.collection("perfil").doc("foto");
  const fields = ["negocioId", "estado", "nombre", "imagen"];
  if (!photoOnly) fields.push("especie", "peso", ...PATIENT_DETAIL_FIELDS);
  const [patientDoc, photoDoc] = await db.getAll(patientRef, photoRef, {fieldMask: fields});
  const patient = patientDoc.data();
  if (patient?.negocioId !== businessId || !isListedPatient(patient)) {
    throw new HttpsError("not-found", "No encontramos este paciente activo.");
  }
  const imagen = photoDoc.get("imagen");
  const fotoPerfil = typeof imagen === "string" && imagen.startsWith("/9j/") ? {imagen} : null;
  if (photoOnly) return {fotoPerfil};

  const tutorId = patient.tutorClienteId;
  let tutor = null;
  if (typeof tutorId === "string" && DOCUMENT_ID.test(tutorId)) {
    const [client] = await db.getAll(businessRef.collection("clientes").doc(tutorId), {
      fieldMask: ["negocioId", "estado", "nombreRazonSocial"],
    });
    const name = client.get("nombreRazonSocial");
    if (client.get("negocioId") === businessId && client.get("estado") === "activo" && typeof name === "string" && name.trim()) {
      tutor = {id: client.id, nombre: name};
    }
  }
  return {
    paciente: {
      id: pacienteId,
      estado: "activo",
      ...patientTextFields(patient, ["nombre", "especie", ...PATIENT_DETAIL_FIELDS]),
      ...(Number.isFinite(patient.peso) || patient.peso === null ? {peso: patient.peso} : {}),
    },
    tutor,
    fotoPerfil,
  };
}

async function availableBoxes(context, orders, reception) {
  const [{buildVeterinaryBoxBoard}, boxes, activeOrders] = await Promise.all([
    importVeterinaryModel("boxModel"),
    businessDocuments(context, "boxesVeterinarios").select("nombre").get(),
    orders,
  ]);
  const catalog = snapshotItems(boxes).filter(({nombre}) => typeof nombre === "string" && nombre.trim());
  const board = buildVeterinaryBoxBoard(catalog, activeOrders);
  return reception ? board : board.map(({nombre, state}) => ({nombre, state}));
}

function canAssignOfficeOrder(order) {
  return order?.estado === "en_espera" && WALK_IN_ORIGINS.includes(order.origen) && !order.citaId &&
    order.triagePendiente !== true;
}

function orderArrival(order) {
  const received = order.recepcion?.recibidaEn ?? order.recibidoEn ?? order.creadoEn;
  const recibidoEn = typeof received?.toMillis === "function" ? received.toMillis() : received;
  const horaLlegada = order.recepcion?.horaLlegada;
  const prioridad = order.triage?.prioridad;
  return {
    recepcion: typeof horaLlegada === "string" ? {horaLlegada} : {},
    triage: typeof prioridad === "string" ? {prioridad} : {},
    ...(Number.isFinite(recibidoEn) ? {recibidoEn} : {}),
  };
}

function administrativeOrder(order) {
  const activity = Object.fromEntries(ORDER_ACTIVITY_FIELDS.flatMap((field) => {
    const stamp = order[field]?.toMillis?.() ?? order[field];
    return Number.isFinite(stamp) ? [[field, stamp]] : [];
  }));
  return {
    id: order.id,
    ...subset(order, ADMINISTRATIVE_ORDER_FIELDS.filter((field) => typeof order[field] === "string")),
    ...orderArrival(order),
    ...activity,
    triagePendiente: order.triagePendiente === true,
    puedeAsignar: canAssignOfficeOrder(order),
  };
}

async function pendingWalkInIntakes(orderQuery) {
  const snapshot = await orderQuery.where("triagePendiente", "==", true)
      .select("pacienteId", "origen", "estado", "citaId", "profesionalUid", ...ORDER_TRIAGE_PROJECTION).get();
  return snapshotItems(snapshot)
      .filter(({origen, estado, citaId, profesionalUid, recepcion}) =>
        origen === "directa" && estado === "en_espera" && !citaId && !profesionalUid && Boolean(recepcion?.horaLlegada))
      .map((order) => ({id: order.id, pacienteId: order.pacienteId, estado: order.estado, ...orderArrival(order)}));
}

async function hasActiveVeterinaryTechnician({businessId, businessRef}, db, transaction) {
  const read = (query) => transaction ? transaction.get(query) : query.get();
  const [profiles, members] = await Promise.all([
    read(businessRef.collection("perfilesEmpleados").where("modulos", "array-contains", TRIAGE)
      .select("modulos", "estado", "negocioId")),
    read(db.collection("membresias").where("negocioId", "==", businessId)
      .where("rol", "==", "MEMBER").where("estado", "==", "activo").select("uid", "profileId")),
  ]);
  const activeProfiles = new Set(snapshotItems(profiles)
      .filter(({negocioId, estado, modulos}) => negocioId === businessId && estado === "activo" &&
        !modulos.includes(SECRETARIA) && !modulos.includes(ASSIGNED_VETERINARIAN))
      .map(({id}) => id));
  return members.docs.some((member) => {
    const {uid, profileId} = member.data();
    return typeof uid === "string" && ID.test(uid) && member.id === businessId + "__" + uid &&
      typeof profileId === "string" && DOCUMENT_ID.test(profileId) && activeProfiles.has(profileId);
  });
}

async function assignedTriageQueue(context, db) {
  if (await hasActiveVeterinaryTechnician(context, db)) return {habilitado: false};
  const appointments = businessDocuments(context, "citasVeterinarias").where("estado", "==", "en_espera")
      .where("profesionalUid", "==", context.uid).select(...APPOINTMENT_FIELDS, "atencionId",
        ...ARRIVAL_FIELDS.map((field) => "recepcion." + field), ...TRIAGE_FIELDS.map((field) => "triage." + field));
  const orders = businessDocuments(context, "atencionesVeterinarias");
  const [scheduled, walkIns] = await Promise.all([appointments.get(), pendingWalkInIntakes(orders)]);
  const citas = snapshotItems(scheduled).filter(({atencionId, recepcion}) => !atencionId && recepcion?.horaLlegada)
      .map(({id, recepcion, triage, ...appointment}) => ({
        id, ...subset(appointment, APPOINTMENT_FIELDS),
        recepcion: subset(recepcion, ARRIVAL_FIELDS), triage: subset(triage, TRIAGE_FIELDS),
      }));
  const patientIds = new Set([...citas, ...walkIns].map(({pacienteId}) => pacienteId)
      .filter((id) => typeof id === "string" && ID.test(id)));
  if (!patientIds.size) return {habilitado: true, citas: [], ingresosSinCita: [], pacientes: [], boxes: []};

  const patients = context.businessRef.collection("pacientesVeterinarios");
  const [documents, boxes] = await Promise.all([
    db.getAll(...[...patientIds].map((id) => patients.doc(id)), {fieldMask: ["negocioId", "nombre", "especie", "estado"]}),
    availableBoxes(context, orders.where("estado", "in", ACTIVE_ORDER_STATES).select("box", "estado").get()
      .then(snapshotItems), false),
  ]);
  const pacientes = documents.filter((doc) => doc.get("negocioId") === context.businessId)
      .flatMap((doc) => patientListRow({...doc.data(), id: doc.id}, false));
  const availablePatients = new Set(pacientes.map(({id}) => id));
  return {
    habilitado: true,
    citas: citas.filter(({pacienteId}) => availablePatients.has(pacienteId)),
    ingresosSinCita: walkIns.filter(({pacienteId}) => availablePatients.has(pacienteId)),
    pacientes,
    boxes,
  };
}

function inventoryOption(doc) {
  if (!doc.exists) return null;
  const {nombre, descripcionItem, tipoItem, precioInterno, estado = "activo"} = doc.data();
  const label = [nombre, descripcionItem].find((value) => typeof value === "string" && value.trim());
  if (estado !== "activo" || !label || (typeof precioInterno !== "number" &&
      (typeof precioInterno !== "string" || !precioInterno.trim()))) return null;
  const precio = Number(precioInterno);
  return Number.isFinite(precio) && precio >= 0
    ? {id: doc.id, nombre: label, precio, esProducto: tipoItem !== "servicio"}
    : null;
}

async function officeData(context, role, db) {
  const reception = role === SECRETARIA;
  const appointmentQuery = businessDocuments(context, "citasVeterinarias");
  const appointmentSnapshot = reception
    ? appointmentQuery.select(...APPOINTMENT_FIELDS, "atencionId", "recepcion.horaLlegada", "zonaHoraria").get()
    : appointmentQuery.where("estado", "in", APPOINTMENT_QUEUE)
      .select(...APPOINTMENT_FIELDS, "atencionId", ...ARRIVAL_FIELDS.map((field) => "recepcion." + field),
        ...TRIAGE_FIELDS.map((field) => "triage." + field)).get();
  const orderQuery = businessDocuments(context, "atencionesVeterinarias");
  const ordersPromise = (reception
    ? orderQuery.select(...ADMINISTRATIVE_ORDER_PROJECTION).get()
    : orderQuery.where("estado", "in", ACTIVE_ORDER_STATES).select("box", "estado").get()
  ).then((snapshot) => {
    const orders = snapshotItems(snapshot);
    return reception ? orders.map(administrativeOrder) : orders;
  });
  const walkInQueue = reception ? Promise.resolve([]) : pendingWalkInIntakes(orderQuery);
  const professionalsQuery = reception ? listAssignableVeterinaryProfessionals(db, context)
    : walkInQueue.then((pending) => pending.length ? listAssignableVeterinaryProfessionals(db, context) : []);
  const [patients, appointments, ordenes, boxes, professionals, clients, inventory, inventoryModel, ingresosSinCita] = await Promise.all([
    businessDocuments(context, "pacientesVeterinarios").select("nombre", "especie", "estado",
      ...(reception ? [...PATIENT_LIST_FIELDS, "version"] : [])).get(),
    appointmentSnapshot,
    ordersPromise,
    availableBoxes(context, ordersPromise, reception),
    professionalsQuery,
    reception ? businessDocuments(context, "clientes").where("estado", "==", "activo").select("nombreRazonSocial").get() : null,
    reception ? businessDocuments(context, "inventario")
      .select("nombre", "descripcionItem", "tipoItem", "precioInterno", "estado").get() : null,
    reception ? importVeterinaryModel("inventoryPharmacyIntegrationModel") : null,
    walkInQueue,
  ]);
  const pacientes = snapshotItems(patients).flatMap((patient) => patientListRow(patient, reception));
  const citas = snapshotItems(appointments).map((appointment) => {
    const {id, atencionId, recepcion, triage, estado} = appointment;
    const scheduled = {id, ...subset(appointment, APPOINTMENT_FIELDS)};
    const atencionVinculada = Boolean(atencionId);
    if (reception) return {
      ...scheduled, atencionVinculada, horaLlegada: recepcion?.horaLlegada ?? "",
      ...subset(appointment, ["atencionId", "zonaHoraria"].filter((field) => typeof appointment[field] === "string")),
    };
    return estado === "en_espera" && !atencionVinculada ? {
      ...scheduled, atencionVinculada,
      recepcion: subset(recepcion, ARRIVAL_FIELDS), triage: subset(triage, TRIAGE_FIELDS),
    } : {...scheduled, atencionVinculada};
  });
  const result = {pacientes, citas, boxes};
  if (!reception) return {...result, profesionales: professionals, ingresosSinCita};
  const catalog = inventoryModel.buildVeterinaryInventoryCatalog(snapshotItems(inventory));
  return {
    ...result,
    profesionales: professionals,
    ordenes,
    resumen: {
      pacientes: patients.size,
      citas: citas.length,
      atenciones: ordenes.filter(({estado}) => estado === "en_atencion" || estado === "finalizada").length,
      servicios: catalog.filter(({tipoItem}) => tipoItem === "servicio").length,
      productosFarmacia: catalog.filter(({tipoItem}) => tipoItem === "producto").length,
    },
    clientes: snapshotItems(clients).flatMap(({id, nombreRazonSocial}) =>
      typeof nombreRazonSocial === "string" && nombreRazonSocial.trim() ? [{id, nombre: nombreRazonSocial}] : [],
    ),
    inventario: inventory.docs.map(inventoryOption).filter(Boolean),
  };
}

// Solo el controlador interno y su payload construido en servidor reciben la
// autorización del perfil operativo. Los callables del Core conservan sus roles.
function delegate(handler, request, context, dependencies, data, extraDependencies = {}, extraArguments = []) {
  const scoped = {auth: request.auth, data: {businessId: context.businessId, ...data}};
  return handler(scoped, {
    ...dependencies,
    ...extraDependencies,
    requireBusinessAccess(inner) {
      if (inner !== scoped) throw new dependencies.HttpsError("permission-denied", "La solicitud de recepción no está autorizada.");
      return context;
    },
  }, ...extraArguments);
}

async function createOfficeSale(request, context, dependencies) {
  const {db, HttpsError} = dependencies;
  const {clienteId, requestId, items} = request.data;
  if (typeof requestId !== "string" || !/^[a-zA-Z0-9_-]{8,120}$/.test(requestId) ||
      typeof clienteId !== "string" || !DOCUMENT_ID.test(clienteId) || !Array.isArray(items) ||
      !items.length || items.length > 200) {
    throw new HttpsError("invalid-argument", "Selecciona un cliente y los ítems de la venta.");
  }
  const ids = items.map((item) => item?.itemId);
  if (ids.some((value) => typeof value !== "string" || !DOCUMENT_ID.test(value)) ||
      new Set(ids).size !== ids.length || items.some((item) => {
        const cantidad = item?.cantidad;
        const numeric = typeof cantidad === "number" || (typeof cantidad === "string" && cantidad.trim());
        return !numeric || !Number.isFinite(Number(cantidad)) || Number(cantidad) <= 0;
      })) {
    throw new HttpsError("invalid-argument", "Selecciona ítems distintos e indica cantidades mayores que cero.");
  }
  const [snapshots, {getTodayIsoDate}] = await Promise.all([
    db.getAll(...ids.map((id) => context.businessRef.collection("inventario").doc(id))),
    importVeterinaryModel("appointmentModel"),
  ]);
  const business = context.businessSnapshot.data();
  const {montoDecimales} = documentLocalizationSnapshot(business, context.taxSettings);
  const lines = snapshots.map((doc, index) => {
    const item = inventoryOption(doc);
    if (doc.get("negocioId") !== context.businessId || !item) {
      throw new HttpsError("failed-precondition", "El ítem seleccionado no está disponible en el catálogo de la clínica.");
    }
    return {lineaId: item.id, itemId: item.id, cantidad: Number(items[index].cantidad), precioUnitario: roundMoney(item.precio, montoDecimales)};
  });
  const timeZone = resolveVeterinaryAppointmentTimeZone(business.paisCodigo) || "UTC";
  const clock = dependencies.now?.() ?? new Date();
  const serverRequestId = OFFICE_SALE_REQUEST_PREFIX +
    createHash("sha256").update(JSON.stringify([context.uid, requestId])).digest("hex");
  const {venta} = await delegate(crearVentaHandler, request, context, dependencies, {
    requestId: serverRequestId,
    venta: {clienteId, fechaVenta: getTodayIsoDate({now: clock, timeZone}), items: lines},
  }, {}, [clock]);
  return {ventaId: venta.id, numero: venta.numero, estado: venta.estado};
}

function officeSaleReceipts(context) {
  return businessDocuments(context, "saleCreateRequests")
      .where("uidUsuario", "==", context.uid);
}

function veterinarySaleIntents(context) {
  return businessDocuments(context, VETERINARY_SALE_INTENTS).where("estado", "==", "generada");
}

function directOfficeSaleSource(context, receipt) {
  const {negocioId, uidUsuario, ventaId} = receipt.data() || {};
  if (negocioId !== context.businessId || uidUsuario !== context.uid || typeof ventaId !== "string" ||
      !DOCUMENT_ID.test(ventaId) || !receipt.id.startsWith(OFFICE_SALE_REQUEST_PREFIX) ||
      !/^[a-f0-9]{64}$/.test(receipt.id.slice(OFFICE_SALE_REQUEST_PREFIX.length))) return null;
  return {origen: "directa", ventaId, autorUid: uidUsuario, refs: [receipt.ref]};
}

function clinicalOfficeSaleSource(context, intent) {
  const {negocioId, estado, atencionId, cerradoPorUid, ventaId} = intent.data() || {};
  if (negocioId !== context.businessId || estado !== "generada" || intent.id !== atencionId || !ID.test(atencionId) ||
      typeof cerradoPorUid !== "string" || !DOCUMENT_ID.test(cerradoPorUid) ||
      typeof ventaId !== "string" || !DOCUMENT_ID.test(ventaId)) return null;
  const receiptRef = context.businessRef.collection("saleCreateRequests").doc(requestIdForAttention(context.businessId, atencionId));
  return {origen: "atencion", ventaId, atencionId, autorUid: cerradoPorUid, refs: [intent.ref, receiptRef]};
}

function isCurrentOfficeSaleSource(context, ventaId, source, snapshotsByPath) {
  if (!source || source.ventaId !== ventaId) return false;
  const first = snapshotsByPath.get(source.refs[0].path);
  if (!first) return false;
  if (source.origen === "directa") {
    return directOfficeSaleSource(context, first)?.ventaId === ventaId;
  }
  const clinical = clinicalOfficeSaleSource(context, first);
  const receipt = snapshotsByPath.get(source.refs[1].path)?.data();
  return clinical?.ventaId === ventaId && clinical.autorUid === source.autorUid &&
    receipt?.negocioId === context.businessId && receipt.ventaId === ventaId && receipt.uidUsuario === source.autorUid;
}

function canReadOfficeSale(sale, {businessId}, source) {
  return Boolean(source && sale?.negocioId === businessId && sale.creadoPorUid === source.autorUid &&
    SALE_STATES.has(sale.estado) && EXTERNAL_SALE_ORIGIN_FIELDS.every((key) => !sale[key]) &&
    ATTENTION_SALE_ORIGIN_FIELDS.every((key) => !sale[key] || sale[key] === source.atencionId));
}

function saleText(value) {
  return typeof value === "string" ? value : "";
}

function saleAmount(value) {
  return Number.isFinite(value) ? value : 0;
}

function officeSaleDto(doc, source, detail = false) {
  const sale = doc.data();
  const {moneda, locale, impuestoNombre} = adaptDocumentLocalization(sale);
  const row = {
    id: doc.id,
    numero: saleText(sale.numero),
    origen: source.origen,
    clienteSnapshot: {nombreRazonSocial: saleText(sale.clienteSnapshot?.nombreRazonSocial) || saleText(sale.clienteNombre)},
    fechaVenta: saleText(sale.fechaVenta),
    estado: sale.estado,
    ...(SALE_STOCK_STATES.has(sale.estadoStock) ? {estadoStock: sale.estadoStock} : {}),
    stockAplicado: sale.stockAplicado === true,
    stockRevertido: sale.stockRevertido === true,
    total: saleAmount(sale.total),
    moneda,
    locale,
    numeroDocumento: saleText(sale.numeroDocumento),
  };
  if (!detail) return row;

  const items = Array.isArray(sale.items) ? sale.items : [];
  return {
    ...row,
    impuestoNombre,
    neto: saleAmount(sale.neto),
    iva: saleAmount(sale.iva),
    items: items.filter((item) => item && typeof item === "object" && !Array.isArray(item)).map((item) => ({
      lineaId: saleText(item.lineaId),
      nombre: saleText(item.nombre),
      cantidad: saleAmount(item.cantidad),
      precioUnitario: saleAmount(item.precioUnitario),
      totalLinea: saleAmount(item.totalLinea),
    })),
  };
}

function saleSortTime(doc) {
  const timestamp = doc.get("updatedAt") ?? doc.get("createdAt");
  return typeof timestamp?.toMillis === "function" ? timestamp.toMillis() : 0;
}

async function resolveOfficeSaleSource(context, ventaId) {
  const [receipts, intents] = await Promise.all([
    officeSaleReceipts(context).where("ventaId", "==", ventaId).select(...SALE_SOURCE_FIELDS).get(),
    veterinarySaleIntents(context).where("ventaId", "==", ventaId).select(...SALE_SOURCE_FIELDS).get(),
  ]);
  return intents.docs.map((doc) => clinicalOfficeSaleSource(context, doc)).find(Boolean) ||
    receipts.docs.map((doc) => directOfficeSaleSource(context, doc)).find(Boolean) || null;
}

async function listOfficeSales(context, db) {
  // Los recibos de Recepción y los intentos generados distinguen las ventas
  // operativas de las ventas Core ajenas a esta caja.
  const [receipts, intents] = await Promise.all([
    officeSaleReceipts(context).select(...SALE_SOURCE_FIELDS).get(),
    veterinarySaleIntents(context).select(...SALE_SOURCE_FIELDS).get(),
  ]);
  const sources = new Map();
  const sourceSnapshots = new Map();
  for (const [docs, resolve] of [[receipts.docs, directOfficeSaleSource], [intents.docs, clinicalOfficeSaleSource]]) {
    for (const doc of docs) {
      const source = resolve(context, doc);
      if (!source) continue;
      sources.set(source.ventaId, source);
      sourceSnapshots.set(doc.ref.path, doc);
    }
  }
  const refs = [...sources.values()].flatMap((source) => [
    context.businessRef.collection("ventas").doc(source.ventaId), ...source.refs.slice(1),
  ]);
  const ventaDocs = [];
  for (let index = 0; index < refs.length; index += 300) {
    const docs = await db.getAll(...refs.slice(index, index + 300), {fieldMask: SALE_SUMMARY_PROJECTION});
    for (const doc of docs) {
      if (doc.ref.parent.id === "ventas") ventaDocs.push(doc);
      else sourceSnapshots.set(doc.ref.path, doc);
    }
  }
  const ventas = ventaDocs.filter((doc) => {
    const source = sources.get(doc.id);
    return canReadOfficeSale(doc.data(), context, source) && isCurrentOfficeSaleSource(context, doc.id, source, sourceSnapshots);
  }).sort((a, b) => saleSortTime(b) - saleSortTime(a) ||
    saleText(b.get("numero")).localeCompare(saleText(a.get("numero")), "es", {numeric: true}))
      .map((doc) => officeSaleDto(doc, sources.get(doc.id)));
  return {ventas};
}

async function getOfficeSale(context, ventaId, {db, HttpsError}) {
  if (typeof ventaId !== "string" || !DOCUMENT_ID.test(ventaId)) {
    throw new HttpsError("invalid-argument", "Selecciona una venta válida.");
  }
  const source = await resolveOfficeSaleSource(context, ventaId);
  if (source) {
    const [sale, ...sourceDocs] = await db.getAll(context.businessRef.collection("ventas").doc(ventaId), ...source.refs, {
      fieldMask: [...SALE_SUMMARY_PROJECTION, "impuestoNombre", "neto", "iva", "items"],
    });
    const sourceSnapshots = new Map(sourceDocs.map((doc) => [doc.ref.path, doc]));
    if (canReadOfficeSale(sale.data(), context, source) && isCurrentOfficeSaleSource(context, ventaId, source, sourceSnapshots)) {
      return {venta: officeSaleDto(sale, source, true)};
    }
  }
  throw new HttpsError("not-found", "No encontramos esta venta de recepción.");
}

function officeWriteContext(context, {db, HttpsError, FieldValue}, requiredRole = SECRETARIA) {
  const {businessRef, businessId, uid, membershipRef} = context;
  const profileRef = businessRef.collection("perfilesEmpleados").doc(context.membership.profileId);
  const userRef = db.collection("usuarios").doc(uid);
  const taxRef = businessRef.collection("configuracion").doc("impuestos");
  return {
    ...context, db, HttpsError, FieldValue,
    async readTransaction(transaction, ...refs) {
      const grantRefs = [businessRef, membershipRef, profileRef, userRef, taxRef];
      const uniqueRefs = new Map([...grantRefs, ...refs].map((ref) => [ref.path, ref]));
      const [snapshots, technicianActive] = await Promise.all([
        transaction.getAll(...uniqueRefs.values()),
        requiredRole === ASSIGNED_VETERINARIAN && hasActiveVeterinaryTechnician(context, db, transaction),
      ]);
      const documents = new Map(snapshots.map((snapshot) => [snapshot.ref.path, snapshot]));
      const [business, actorDoc, profileDoc, user, tax] = grantRefs.map((ref) => documents.get(ref.path));
      const actor = actorDoc.data();
      const profile = profileDoc.data();
      if (actor?.uid !== uid || actor.negocioId !== businessId || actor.profileId !== profileRef.id ||
          profile?.negocioId !== businessId || profile.estado !== "activo" || user.get("estadoPlataforma") === "suspendido") {
        throw new HttpsError("permission-denied", "Tu perfil no puede realizar esta operación de recepción veterinaria.");
      }
      if (requiredRole === ASSIGNED_VETERINARIAN) {
        assertCurrentVeterinaryGrant({...context, HttpsError}, actor, profile);
      } else if (officeRole({...actor, modules: profile.modulos}, HttpsError) !== requiredRole) {
        throw new HttpsError("permission-denied", "Tu perfil no puede realizar esta operación de recepción veterinaria.");
      }
      validateBusinessSnapshot(business, HttpsError);
      assertBusinessModuleEnabled(business, "veterinaria", HttpsError);
      assertBusinessCanOperate(business.data(), resolveBaseTaxSettings(business.data(), tax.data()), HttpsError);
      if (technicianActive) {
        throw new HttpsError("failed-precondition", "La clínica tiene un Técnico veterinario activo. El triage corresponde a ese perfil.");
      }
      return refs.map((ref) => documents.get(ref.path));
    },
  };
}

async function confirmOfficeSale(request, context, dependencies) {
  const {db, HttpsError} = dependencies;
  const {ventaId, requestId} = request.data;
  if (typeof ventaId !== "string" || !DOCUMENT_ID.test(ventaId) ||
      typeof requestId !== "string" || !/^[a-zA-Z0-9_-]{8,120}$/.test(requestId)) {
    throw new HttpsError("invalid-argument", "Selecciona una venta y valida la solicitud de confirmación.");
  }
  const source = await resolveOfficeSaleSource(context, ventaId);
  if (!source) throw new HttpsError("not-found", "No encontramos esta venta de Veterinaria.");

  const {businessRef, uid} = context;
  const {readTransaction} = officeWriteContext(context, dependencies);
  const saleRef = businessRef.collection("ventas").doc(ventaId);
  const confirmationId = OFFICE_SALE_REQUEST_PREFIX +
    createHash("sha256").update(JSON.stringify([uid, requestId])).digest("hex");

  // La autorización y el movimiento de inventario se confirman en la misma transacción del Core.
  const scopedDb = {
    runTransaction: (operation) => db.runTransaction(async (transaction) => {
      const [sale, ...evidence] = await readTransaction(transaction, saleRef, ...source.refs);
      const snapshots = new Map(evidence.map((document) => [document.ref.path, document]));
      if (!canReadOfficeSale(sale.data(), context, source) || !isCurrentOfficeSaleSource(context, ventaId, source, snapshots)) {
        throw new HttpsError("not-found", "No encontramos esta venta de Veterinaria.");
      }
      if (!["borrador", "confirmada"].includes(sale.get("estado"))) {
        throw new HttpsError("failed-precondition", "La venta no puede confirmarse.");
      }
      return operation(transaction);
    }),
  };
  const {venta, idempotent} = await delegate(confirmarVentaHandler, request, context, dependencies,
    {ventaId, requestId: confirmationId}, {db: scopedDb});
  return {venta: officeSaleDto({id: ventaId, data: () => venta}, source, true), idempotent};
}

function requireOfficeOrderId(atencionId, HttpsError) {
  if (typeof atencionId !== "string" || !ID.test(atencionId)) {
    throw new HttpsError("invalid-argument", "Selecciona una orden válida.");
  }
  return atencionId;
}

function createOfficeOrder(data, context, dependencies) {
  const {HttpsError} = dependencies;
  const atencionId = requireOfficeOrderId(data.atencionId, HttpsError);
  const atencion = subset(data.atencion, ["origen", "pacienteId", "horaLlegada", "prioridad", "motivoConsulta"]);
  if (!WALK_IN_ORIGINS.includes(atencion.origen) || data.citaId != null) {
    throw new HttpsError("invalid-argument", "Selecciona un ingreso sin cita o una emergencia.");
  }
  return createOrder({atencionId, atencion}, {
    ...officeWriteContext(context, dependencies), requiresWalkInTriage: true,
  });
}

function assignOfficeOrder(data, context, dependencies) {
  const {HttpsError} = dependencies;
  const atencionId = requireOfficeOrderId(data.atencionId, HttpsError);
  const atencion = subset(data.atencion, ["box", "tipoAtencion", "profesionalUid"]);
  return assignVeterinaryOrder(atencionId, atencion, {
    ...officeWriteContext(context, dependencies),
    assertAssignmentScope(order) {
      if (!WALK_IN_ORIGINS.includes(order.origen) || order.citaId) {
        throw new HttpsError("permission-denied", "La asignación de una cita se realiza desde su flujo de recepción y triage.");
      }
      if (order.triagePendiente === true) {
        throw new HttpsError("failed-precondition", "Completa el triage del ingreso sin cita antes de asignar la orden.");
      }
      if (!canAssignOfficeOrder(order)) {
        throw new HttpsError("failed-precondition", "Solo puedes asignar una orden en espera.");
      }
    },
  });
}

async function assignedVeterinarianTriage(request, dependencies) {
  const {db, HttpsError, requireBusinessAccess} = dependencies;
  const data = request.data;
  const access = async () => {
    const context = await requireVeterinaryProfessionalAccess(request, {
      ...dependencies,
      requireBusinessAccess: (request, deps, options) =>
        requireBusinessAccess(request, deps, {...options, requiresVerifiedBusiness: true}),
    });
    if (!context.assignedOnly) {
      throw new HttpsError("permission-denied", "Esta operación es para el perfil Veterinario.");
    }
    return context;
  };
  const context = await access();
  if (data.operacion === "consultarTriageVeterinario") {
    const result = await assignedTriageQueue(context, db);
    await access();
    return result;
  }
  const {citaId, atencionId} = data;
  if ((citaId === undefined) === (atencionId === undefined)) {
    throw new HttpsError("invalid-argument", "Selecciona una cita o un ingreso sin cita para completar el triage.");
  }
  const recepcion = subset(data.recepcion, TRIAGE_FIELDS);
  const asignacion = subset(data.asignacion, ["box", "tipoAtencion"]);
  const writeContext = officeWriteContext(context, dependencies, ASSIGNED_VETERINARIAN);
  if (citaId !== undefined) return finishAppointmentTriage({citaId, recepcion, asignacion}, writeContext);
  return finishWalkInTriage({
    atencionId: requireOfficeOrderId(atencionId, HttpsError),
    recepcion,
    asignacion: {...asignacion, profesionalUid: context.uid},
  }, {
    ...writeContext,
    assignedOnly: false,
    assertAssignmentScope(order) {
      const pending = order.triagePendiente === true && order.estado === "en_espera" &&
        !order.profesionalUid && Boolean(order.recepcion?.horaLlegada);
      const ownReplay = order.profesionalUid === context.uid && Boolean(order.huellaTriageSinCita);
      if (order.origen !== "directa" || order.citaId || (!pending && !ownReplay)) {
        throw new HttpsError("permission-denied", "Este ingreso no está disponible para tu triage.");
      }
    },
  });
}

async function operarRecepcionVeterinariaHandler(request, dependencies) {
  const {db, HttpsError, requireBusinessAccess} = dependencies;
  const data = request?.data || {};
  if (data.operacion === "consultarTriageVeterinario" || data.operacion === "triageVeterinario") {
    return assignedVeterinarianTriage(request, dependencies);
  }
  const access = () => requireBusinessAccess(request, {db, HttpsError}, {
    roles: ["MEMBER"], requiredVerticalModule: "veterinaria", requiresVerifiedBusiness: true,
  });
  const context = await access();
  const role = officeRole(context.membership, HttpsError);
  const {operacion, pacienteId, requestId, citaId, fotoPerfil} = data;
  const patientLookup = operacion === "consultarPaciente" || operacion === "fotoPerfilPaciente";
  const clientLookup = operacion === "buscarClientePorIdentificacion";
  const saleLookup = operacion === "listarVentas" || operacion === "consultarVenta";
  const availabilityLookup = operacion === "consultarDisponibilidad";
  if (patientLookup && role !== SECRETARIA) {
    throw new HttpsError("permission-denied", "Tu perfil no puede consultar esta ficha administrativa.");
  }
  if (clientLookup && role !== SECRETARIA) {
    throw new HttpsError("permission-denied", "Tu perfil no puede buscar clientes por identificación.");
  }
  if (saleLookup && role !== SECRETARIA) {
    throw new HttpsError("permission-denied", "Tu perfil no puede consultar ventas de recepción.");
  }
  if (availabilityLookup && role !== SECRETARIA) {
    throw new HttpsError("permission-denied", "Tu perfil no puede consultar horarios de agenda.");
  }
  if (operacion === "consultar" || patientLookup || clientLookup || saleLookup || availabilityLookup) {
    let result;
    if (patientLookup) {
      result = await officePatient(context, pacienteId, operacion === "fotoPerfilPaciente", dependencies);
    } else if (clientLookup) {
      result = await lookupOfficeClientsByFiscalId(context, data.identificadorFiscalNormalizado, HttpsError);
    } else if (operacion === "listarVentas") {
      result = await listOfficeSales(context, db);
    } else if (operacion === "consultarVenta") {
      result = await getOfficeSale(context, data.ventaId, dependencies);
    } else if (availabilityLookup) {
      result = await consultarDisponibilidadOperativaVeterinaria(data, context, dependencies);
    } else {
      result = await officeData(context, role, db);
    }
    if (officeRole((await access()).membership, HttpsError) !== role) {
      throw new HttpsError("permission-denied", "El acceso de tu perfil cambió. Vuelve a abrir el módulo.");
    }
    return result;
  }
  if (!(role === SECRETARIA ? SECRETARIA_OPERATIONS.has(operacion) : ["triage", "triageSinCita"].includes(operacion))) {
    throw new HttpsError("permission-denied", "Tu perfil no puede realizar esta operación veterinaria.");
  }
  switch (operacion) {
    case "crearPaciente":
      return delegate(guardarPacienteVeterinarioHandler, request, context, dependencies, {
        operacion: "crear", pacienteId, requestId, fotoPerfil, paciente: subset(data.paciente, PATIENT_FIELDS),
      });
    case "agendar":
    case "reprogramar":
    case "asignarProfesional":
    case "presente":
    case "ausente":
    case "cancelar":
      return delegate(guardarCitaVeterinariaHandler, request, context, dependencies, {
        operacion: operacion === "agendar" ? "crear" : operacion,
        citaId, cita: subset(data.cita, SCHEDULE_FIELDS),
      }, {preserveObservaciones: true});
    case "triage":
      return delegate(guardarRecepcionVeterinariaHandler, request, context, dependencies, {
        citaId, recepcion: subset(data.recepcion, TRIAGE_FIELDS),
        asignacion: subset(data.asignacion, ["box", "tipoAtencion"]),
      });
    case "triageSinCita":
      return finishWalkInTriage({
        atencionId: requireOfficeOrderId(data.atencionId, HttpsError),
        recepcion: subset(data.recepcion, TRIAGE_FIELDS),
        asignacion: subset(data.asignacion, ["box", "tipoAtencion", "profesionalUid"]),
      }, officeWriteContext(context, dependencies, TRIAGE));
    case "crearCliente": {
      const {cliente} = await delegate(crearClienteHandler, request, context, dependencies, {cliente: data.cliente});
      return {id: cliente.clienteId, nombre: cliente.nombreRazonSocial};
    }
    case "crearVenta":
      return createOfficeSale(request, context, dependencies);
    case "confirmarVenta":
      return confirmOfficeSale(request, context, dependencies);
    case "crearOrden":
      return createOfficeOrder(data, context, dependencies);
    case "asignarOrden":
      return assignOfficeOrder(data, context, dependencies);
    case "agregarBox":
      return createVeterinaryBox(data.nombre, officeWriteContext(context, dependencies));
    default:
      throw new HttpsError("invalid-argument", "Selecciona una operación veterinaria válida.");
  }
}

module.exports = {operarRecepcionVeterinariaHandler};
