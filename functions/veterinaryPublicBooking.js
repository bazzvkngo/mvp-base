"use strict";

const {createHash, randomBytes} = require("node:crypto");
const {resolveBaseTaxSettings} = require("./businessJurisdiction");
const {validateBusinessSnapshot} = require("./businessMemberships");
const {assertBusinessCanOperate} = require("./businessOperations");
const {normalizeContactPhone} = require("./contactFormatting");
const {assertBusinessModuleEnabled} = require("./moduleAccess");
const {
  assertAppointmentBooking,
  guardarCitaVeterinariaHandler,
  prepareAppointmentBooking,
  resolveVeterinaryAppointmentTimeZone,
} = require("./veterinaryAppointmentPersistence");
const {resolveVeterinaryAppointmentInstant} = require("./veterinaryAppointmentNotices");
const {importVeterinaryModel} = require("./veterinaryModels");
const {
  assertAssignableVeterinaryProfessional,
  getVeterinaryProfessionalProfileRef,
  listAssignableVeterinaryProfessionals,
} = require("./veterinaryProfessionalAccess");
const {queryVeterinaryScheduleBookings, readVeterinarySchedule, veterinaryScheduleRefs} = require("./veterinarySchedule");

const TOKEN = /^[A-Za-z0-9_-]{32}$/;
const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BUSINESS_ID = /^[A-Za-z0-9_-]{1,160}$/;
const ID = /^[A-Za-z0-9_-]{1,120}$/;
const HOUR = /^([01]\d|2[0-3]):[0-5]\d$/;
const ONE_HOUR_MS = 60 * 60 * 1000;
const MAX_HOURLY_REQUESTS = 20;
const MAX_PENDING_REQUESTS = 100;
const hash = (value) => createHash("sha256").update(value).digest("hex");
const professionalKey = (token, uid) => hash(token + ":" + uid);
const settingRef = (businessRef) => businessRef.collection("agendaPublicaVeterinaria").doc("enlace");
const pendingCountRef = (businessRef) => businessRef.collection("agendaPublicaVeterinaria").doc("pendientes");
const requests = (businessRef) => businessRef.collection("solicitudesAgendaVeterinaria");
const linkRef = (db, token) => db.collection("enlacesAgendaPublicaVeterinaria").doc(hash(token));
const taxRef = (businessRef) => businessRef.collection("configuracion").doc("impuestos");

function pendingRequests(businessRef) {
  return requests(businessRef).where("negocioId", "==", businessRef.id).where("estado", "==", "pendiente");
}

function releasePendingRequest(tx, counter) {
  if (counter.exists) tx.update(counter.ref, {cantidad: Math.max(0, counter.get("cantidad") - 1)});
}

function assertClinicAvailable(business, tax, HttpsError) {
  validateBusinessSnapshot(business, HttpsError);
  assertBusinessModuleEnabled(business, "veterinaria", HttpsError);
  assertBusinessCanOperate(business.data(), resolveBaseTaxSettings(business.data(), tax.data()), HttpsError);
}

function unavailable(HttpsError) {
  return new HttpsError("not-found", "El enlace de agenda de esta clínica no está disponible.");
}

function assertLink(context, link, setting, business, tax, HttpsError) {
  if (link.get("negocioId") !== context.businessId || setting.get("negocioId") !== context.businessId ||
      setting.get("token") !== context.token || setting.get("activo") !== true) throw unavailable(HttpsError);
  try {
    assertClinicAvailable(business, tax, HttpsError);
  } catch (error) {
    if (error instanceof HttpsError) throw unavailable(HttpsError);
    throw error;
  }
}

async function publicClinic(token, {db, HttpsError}) {
  if (typeof token !== "string" || !TOKEN.test(token)) throw unavailable(HttpsError);
  const link = linkRef(db, token);
  const linkDoc = await link.get();
  const businessId = linkDoc.get("negocioId");
  if (typeof businessId !== "string" || !BUSINESS_ID.test(businessId)) throw unavailable(HttpsError);
  const businessRef = db.collection("negocios").doc(businessId);
  const setting = settingRef(businessRef);
  const tax = taxRef(businessRef);
  const [configuration, business, taxSettings] = await db.getAll(setting, businessRef, tax);
  const context = {token, businessId, businessRef, link, setting, tax};
  assertLink(context, linkDoc, configuration, business, taxSettings, HttpsError);
  const country = business.get("paisCodigo");
  const timeZone = resolveVeterinaryAppointmentTimeZone(country);
  if (!timeZone) throw unavailable(HttpsError);
  const name = business.get("nombreComercial");
  return {...context, country, timeZone, name: typeof name === "string" && name.trim() ? name.trim() : "Clínica veterinaria"};
}

function validateDate(fecha, model, HttpsError) {
  if (typeof fecha !== "string" || !model.isVeterinaryScheduleDate(fecha)) {
    throw new HttpsError("invalid-argument", "Selecciona una fecha válida.");
  }
}

async function publicSlots(context, fecha, now, model, db) {
  const {businessRef, timeZone} = context;
  const {clinicRef} = veterinaryScheduleRefs(businessRef);
  const clinic = readVeterinarySchedule(await clinicRef.get());
  if (!clinic) return [];
  const professionals = await listAssignableVeterinaryProfessionals(db, context);
  if (!professionals.length) return [];
  const dates = [...new Set(["00:00", "23:59"].flatMap((hora) => model.getVeterinaryScheduleConflictDates({fecha, hora})))];
  const [schedules, users, bookings] = await Promise.all([
    db.getAll(...professionals.map(({uid}) => veterinaryScheduleRefs(businessRef, uid).professionalRef)),
    db.getAll(...professionals.map(({uid}) => db.collection("usuarios").doc(uid)), {fieldMask: ["estadoPlataforma"]}),
    queryVeterinaryScheduleBookings(businessRef, dates).select("fecha", "hora", "estado", "profesionalUid").get(),
  ]);
  const hoursByUid = new Map(schedules.map((doc) => [doc.id, readVeterinarySchedule(doc)]));
  const suspended = new Set(users.filter((doc) => doc.get("estadoPlataforma") === "suspendido").map((doc) => doc.id));
  const busy = bookings.docs.map((doc) => ({id: doc.id, ...doc.data()}));
  return professionals.flatMap(({uid, nombre}) => {
    if (suspended.has(uid)) return [];
    const horas = model.getVeterinaryScheduleSlots({fecha, clinica: clinic, profesional: hoursByUid.get(uid)})
        .filter((hora) => {
          const start = resolveVeterinaryAppointmentInstant({fecha, hora, zonaHoraria: timeZone});
          return start && start > now && !model.hasVeterinaryScheduleConflict(busy, {fecha, hora, profesionalUid: uid});
        });
    if (!horas.length) return [];
    return [{opcion: professionalKey(context.token, uid), nombre: nombre === "Profesional " + uid ? "Veterinario" : nombre, horas}];
  });
}

async function consultarAgendaPublicaVeterinariaHandler(request, dependencies) {
  const {db, HttpsError, now = () => new Date()} = dependencies;
  const {token, fecha} = request.data ?? {};
  const context = await publicClinic(token, dependencies);
  const requestedAt = now();
  const {getTodayIsoDate} = await importVeterinaryModel("appointmentModel");
  const hoy = getTodayIsoDate({now: requestedAt, timeZone: context.timeZone});
  const model = await importVeterinaryModel("veterinaryScheduleModel");
  if (fecha !== undefined) validateDate(fecha, model, HttpsError);
  const day = fecha ?? hoy;
  const profesionales = day < hoy ? [] : await publicSlots(context, day, requestedAt, model, db);
  return {clinica: context.name, paisCodigo: context.country, hoy, fecha: day, profesionales};
}

function inputText(input, name, max, HttpsError, optional = false) {
  const value = typeof input === "string" ? input.trim().replace(/\s+/g, " ") : "";
  if ((!optional && !value) || value.length > max || (input != null && typeof input !== "string")) {
    throw new HttpsError("invalid-argument", "Revisa el campo " + name + ".");
  }
  return value;
}

function requestDetails(data, country, HttpsError) {
  const nombreTutor = inputText(data.nombreTutor, "nombre del tutor", 120, HttpsError);
  const nombreMascota = inputText(data.nombreMascota, "nombre de la mascota", 100, HttpsError);
  const motivo = inputText(data.motivo, "motivo de consulta", 240, HttpsError);
  const correo = inputText(data.correo, "correo", 160, HttpsError, true).toLowerCase();
  const rawPhone = inputText(data.telefono, "teléfono", 40, HttpsError, true);
  const telefono = normalizeContactPhone(rawPhone, country);
  if ((correo && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) || (rawPhone && !telefono) || (!correo && !telefono)) {
    throw new HttpsError("invalid-argument", "Ingresa un teléfono o correo válido para que te contacten.");
  }
  return {nombreTutor, nombreMascota, motivo, correo, telefono};
}

function acknowledge(previous, digest, HttpsError) {
  if (previous.get("huellaSolicitud") !== digest) {
    throw new HttpsError("already-exists", "Ya se registró una solicitud con este identificador.");
  }
  return {recibida: true};
}

async function solicitarCitaVeterinariaPublicaHandler(request, dependencies) {
  const {db, HttpsError, FieldValue, now = () => new Date()} = dependencies;
  const data = request.data ?? {};
  const {token, fecha, hora, opcion, requestId} = data;
  if (typeof requestId !== "string" || !REQUEST_ID.test(requestId) || typeof hora !== "string" || !HOUR.test(hora) ||
      typeof opcion !== "string" || !/^[0-9a-f]{64}$/.test(opcion)) {
    throw new HttpsError("invalid-argument", "Selecciona uno de los horarios disponibles.");
  }
  const context = await publicClinic(token, dependencies);
  const {businessId, businessRef, timeZone} = context;
  const form = requestDetails(data, context.country, HttpsError);
  const model = await importVeterinaryModel("veterinaryScheduleModel");
  validateDate(fecha, model, HttpsError);
  const digest = hash(JSON.stringify({fecha, hora, opcion, ...form}));
  const requestRef = requests(businessRef).doc(requestId);
  const previous = await requestRef.get();
  if (previous.exists) return acknowledge(previous, digest, HttpsError);

  const professionals = await listAssignableVeterinaryProfessionals(db, context);
  const selected = professionals.find(({uid}) => professionalKey(token, uid) === opcion);
  if (!selected) throw new HttpsError("failed-precondition", "El veterinario ya no está disponible. Elige otro cupo.");
  const professionalUid = selected.uid;
  const memberRef = db.collection("membresias").doc(businessId + "__" + professionalUid);
  const profileRef = getVeterinaryProfessionalProfileRef(businessRef, (await memberRef.get()).data());
  const userRef = db.collection("usuarios").doc(professionalUid);
  const booking = await prepareAppointmentBooking(businessRef, {fecha, hora, zonaHoraria: timeZone, profesionalUid: professionalUid});
  const ip = request.rawRequest?.ip?.trim();
  const rateId = hash(ip ? "ip:" + ip : "contacto:" + (form.correo || form.telefono));
  const rateRef = businessRef.collection("limitesAgendaVeterinaria").doc(rateId);
  const counterRef = pendingCountRef(businessRef);
  const refs = [context.link, context.setting, businessRef, context.tax, requestRef, rateRef, counterRef,
    memberRef, profileRef, userRef, ...booking.refs].filter(Boolean);

  await db.runTransaction(async (tx) => {
    const documents = new Map((await tx.getAll(...refs)).map((snapshot) => [snapshot.ref.path, snapshot]));
    const read = (ref) => documents.get(ref.path);
    const business = read(businessRef);
    assertLink(context, read(context.link), read(context.setting), business, read(context.tax), HttpsError);
    if (read(requestRef).exists) return acknowledge(read(requestRef), digest, HttpsError);
    const member = read(memberRef).data();
    const profile = profileRef && profileRef.id === member?.profileId ? read(profileRef).data() : undefined;
    assertAssignableVeterinaryProfessional(member, profile, {businessId, uid: professionalUid, HttpsError});
    if (!booking.configured || read(userRef).get("estadoPlataforma") === "suspendido" ||
        resolveVeterinaryAppointmentTimeZone(business.get("paisCodigo")) !== timeZone) {
      throw new HttpsError("failed-precondition", "Cambió la disponibilidad. Vuelve a elegir un horario.");
    }
    const requestedAt = now();
    assertAppointmentBooking(booking, documents, {citaId: "", requestedAt, HttpsError});
    const windowStart = Math.floor(requestedAt.getTime() / ONE_HOUR_MS) * ONE_HOUR_MS;
    const rate = read(rateRef).data();
    const count = rate?.inicio === windowStart ? rate.cantidad : 0;
    if (count >= MAX_HOURLY_REQUESTS) {
      throw new HttpsError("resource-exhausted", "Hay demasiadas solicitudes recientes. Intenta más tarde o contacta a la clínica.");
    }
    const counter = read(counterRef);
    // Un enlace creado antes de tener contador puede tener solicitudes activas.
    const pending = counter.exists ? counter.get("cantidad") :
      (await tx.get(pendingRequests(businessRef).count())).data().count;
    if (pending >= MAX_PENDING_REQUESTS) {
      throw new HttpsError("resource-exhausted", "La clínica tiene demasiadas solicitudes pendientes. Intenta más tarde o contáctala directamente.");
    }
    tx.set(rateRef, {inicio: windowStart, cantidad: count + 1});
    tx.set(counterRef, {cantidad: pending + 1});
    tx.create(requestRef, {
      negocioId: businessId, fecha, hora, zonaHoraria: timeZone,
      profesionalUid: professionalUid, profesionalNombre: selected.nombre, ...form,
      estado: "pendiente", huellaSolicitud: digest, creadoEn: FieldValue.serverTimestamp(),
    });
    return null;
  });
  return {recibida: true};
}

function assertReceptionStaff(member, HttpsError) {
  if (["OWNER", "ADMIN"].includes(member?.rol) && !member.profileId) return;
  if (member?.rol === "MEMBER" && member.profileId && Array.isArray(member.modules) &&
      member.modules.includes("veterinaria_recepcion") && !member.modules.includes("veterinaria_asignada")) return;
  throw new HttpsError("permission-denied", "Tu perfil no puede gestionar las solicitudes de agenda.");
}

function staffGrant(context, {db, HttpsError}, ownerOnly = false) {
  const {businessRef, businessId, uid, membershipRef, membership} = context;
  const profileRef = getVeterinaryProfessionalProfileRef(businessRef, membership);
  const userRef = db.collection("usuarios").doc(uid);
  const tax = taxRef(businessRef);
  return {
    refs: [businessRef, membershipRef, userRef, tax, profileRef].filter(Boolean),
    assert(documents) {
      const read = (ref) => documents.get(ref.path);
      const actor = read(membershipRef).data();
      const profile = profileRef ? read(profileRef).data() : null;
      if (actor?.uid !== uid || actor.negocioId !== businessId || actor.estado !== "activo" ||
          (actor.profileId || "") !== (membership.profileId || "") ||
          read(userRef).get("estadoPlataforma") === "suspendido" ||
          (profileRef && (profile?.negocioId !== businessId || profile.estado !== "activo")) ||
          (ownerOnly && actor.rol !== "OWNER")) {
        throw new HttpsError("permission-denied", "Tu perfil ya no puede gestionar la agenda pública.");
      }
      assertReceptionStaff({...actor, modules: profile?.modulos}, HttpsError);
      assertClinicAvailable(read(businessRef), read(tax), HttpsError);
    },
  };
}

function scopedRequest(snapshot, businessId, HttpsError) {
  const item = snapshot?.data();
  if (item?.negocioId !== businessId) throw new HttpsError("not-found", "La solicitud ya no está disponible.");
  return item;
}

function assertPending(item, HttpsError) {
  if (item.estado !== "pendiente") throw new HttpsError("failed-precondition", "Esta solicitud ya fue revisada.");
}

async function gestionarAgendaPublicaVeterinariaHandler(request, dependencies) {
  const {db, HttpsError, FieldValue, requireBusinessAccess} = dependencies;
  const {operacion, solicitudId, pacienteId} = request.data ?? {};
  const context = await requireBusinessAccess(request, {db, HttpsError}, {
    roles: ["OWNER", "ADMIN", "MEMBER"], requiredVerticalModule: "veterinaria", requiresVerifiedBusiness: true,
  });
  assertReceptionStaff(context.membership, HttpsError);
  const {businessId, businessRef, uid, membership} = context;
  const config = settingRef(businessRef);
  const counter = pendingCountRef(businessRef);
  const grant = staffGrant(context, dependencies, ["activar", "pausar"].includes(operacion));
  if (operacion === "consultar") {
    const [setting, pending] = await Promise.all([config.get(), pendingRequests(businessRef)
      .orderBy("creadoEn", "asc").limit(MAX_PENDING_REQUESTS).get()]);
    const access = await db.getAll(...grant.refs);
    grant.assert(new Map(access.map((doc) => [doc.ref.path, doc])));
    const active = setting.get("negocioId") === businessId && setting.get("activo") === true;
    return {
      activo: active,
      token: active ? setting.get("token") : null,
      puedeConfigurar: membership.rol === "OWNER",
      solicitudes: pending.docs.map((doc) => {
        const {fecha, hora, profesionalNombre, nombreTutor, nombreMascota, correo, telefono, motivo} = doc.data();
        return {id: doc.id, fecha, hora, profesionalNombre, nombreTutor, nombreMascota, correo, telefono, motivo};
      }),
    };
  }
  if (operacion === "activar" || operacion === "pausar") {
    await db.runTransaction(async (tx) => {
      const documents = new Map((await tx.getAll(...grant.refs, config)).map((doc) => [doc.ref.path, doc]));
      grant.assert(documents);
      const existing = documents.get(config.path);
      if (operacion === "pausar") {
        if (existing.exists) tx.update(config, {activo: false, actualizadoEn: FieldValue.serverTimestamp(), actualizadoPorUid: uid});
        return;
      }
      const token = existing.get("token") || randomBytes(24).toString("base64url");
      if (!existing.exists) tx.create(linkRef(db, token), {negocioId: businessId});
      tx.set(config, {negocioId: businessId, token, activo: true, actualizadoEn: FieldValue.serverTimestamp(), actualizadoPorUid: uid});
    });
    return {guardada: true};
  }
  if (typeof solicitudId !== "string" || !REQUEST_ID.test(solicitudId) || !["confirmar", "rechazar"].includes(operacion)) {
    throw new HttpsError("invalid-argument", "Selecciona una solicitud válida.");
  }
  const ref = requests(businessRef).doc(solicitudId);
  if (operacion === "rechazar") {
    await db.runTransaction(async (tx) => {
      const documents = new Map((await tx.getAll(...grant.refs, ref, counter)).map((doc) => [doc.ref.path, doc]));
      grant.assert(documents);
      const item = scopedRequest(documents.get(ref.path), businessId, HttpsError);
      if (item.estado === "rechazada") return;
      assertPending(item, HttpsError);
      tx.update(ref, {estado: "rechazada", actualizadoEn: FieldValue.serverTimestamp(), actualizadoPorUid: uid});
      releasePendingRequest(tx, documents.get(counter.path));
    });
    return {guardada: true};
  }
  if (typeof pacienteId !== "string" || !ID.test(pacienteId)) {
    throw new HttpsError("invalid-argument", "Selecciona la ficha del paciente antes de confirmar.");
  }
  const initial = await ref.get();
  const item = scopedRequest(initial, businessId, HttpsError);
  const citaId = "publica-" + solicitudId;
  const professionalUserRef = db.collection("usuarios").doc(item.profesionalUid);
  const publicApproval = {
    refs: [...grant.refs, ref, professionalUserRef, counter],
    alreadyConfirmed(documents) {
      grant.assert(documents);
      const snapshot = documents.get(ref.path);
      const current = scopedRequest(snapshot, businessId, HttpsError);
      if (current.estado === "confirmada" && current.citaId === citaId && current.pacienteId === pacienteId) return true;
      assertPending(current, HttpsError);
      if (!snapshot.updateTime.isEqual(initial.updateTime)) {
        throw new HttpsError("aborted", "La solicitud cambió. Actualiza la lista y vuelve a intentarlo.");
      }
      if (documents.get(professionalUserRef.path).get("estadoPlataforma") === "suspendido") {
        throw new HttpsError("failed-precondition", "El veterinario ya no está disponible.");
      }
      return false;
    },
    complete(tx, audit, documents) {
      tx.update(ref, {...audit, estado: "confirmada", citaId, pacienteId});
      releasePendingRequest(tx, documents.get(counter.path));
    },
  };
  return guardarCitaVeterinariaHandler({auth: request.auth, data: {
    businessId, operacion: "crear", citaId,
    cita: {pacienteId, fecha: item.fecha, hora: item.hora, profesionalUid: item.profesionalUid, motivo: item.motivo},
  }}, {...dependencies, requireBusinessAccess: async () => context, publicApproval});
}

module.exports = {
  consultarAgendaPublicaVeterinariaHandler,
  solicitarCitaVeterinariaPublicaHandler,
  gestionarAgendaPublicaVeterinariaHandler,
};
