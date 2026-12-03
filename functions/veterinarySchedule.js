"use strict";

const {validateActorSnapshot, validateBusinessSnapshot} = require("./businessMemberships");
const {assertBusinessCanOperate} = require("./businessOperations");
const {resolveBaseTaxSettings} = require("./businessJurisdiction");
const {assertBusinessModuleEnabled} = require("./moduleAccess");
const {resolveVeterinaryAppointmentInstant} = require("./veterinaryAppointmentNotices");
const {importVeterinaryModel} = require("./veterinaryModels");
const {
  assertAssignableVeterinaryProfessional,
  getVeterinaryProfessionalProfileRef,
  listAssignableVeterinaryProfessionals,
  requireVeterinaryProfessionalAccess,
} = require("./veterinaryProfessionalAccess");

const EDITABLE_APPOINTMENTS = new Set(["agendada", "confirmada"]);
const validId = (value) => typeof value === "string" && /^[a-zA-Z0-9_-]{1,120}$/.test(value);

function veterinaryScheduleRefs(businessRef, profesionalUid) {
  return {
    clinicRef: businessRef.collection("configuracion").doc("veterinariaHorarios"),
    professionalRef: profesionalUid ? businessRef.collection("horariosVeterinarios").doc(profesionalUid) : null,
  };
}

function readVeterinarySchedule(snapshot) {
  if (!snapshot?.exists) return null;
  const {negocioId, dias, profesionalUid} = snapshot.data();
  const collection = snapshot.ref.parent;
  if (negocioId !== collection.parent.id ||
      (collection.id === "horariosVeterinarios" && profesionalUid !== snapshot.id) ||
      !Array.isArray(dias) || dias.length !== 7) return Array.from({length: 7}, () => []);
  return dias.map((day) => Array.isArray(day?.franjas) ? day.franjas : []);
}

function queryVeterinaryScheduleBookings(businessRef, dates) {
  const bookings = businessRef.collection("citasVeterinarias").where("negocioId", "==", businessRef.id);
  return dates.length === 1 ? bookings.where("fecha", "==", dates[0]) : bookings.where("fecha", "in", dates);
}

function assertOwner(membership, HttpsError) {
  if (membership?.rol !== "OWNER" || membership.profileId) {
    throw new HttpsError("permission-denied", "Solo el propietario puede configurar los horarios de Veterinaria.");
  }
}

async function readProfessional(db, {businessId, businessRef}, profesionalUid) {
  const memberRef = db.collection("membresias").doc(businessId + "__" + profesionalUid);
  const member = (await memberRef.get()).data();
  const profileRef = getVeterinaryProfessionalProfileRef(businessRef, member);
  const profile = profileRef ? (await profileRef.get()).data() : undefined;
  return {memberRef, member, profileRef, profile};
}

async function readScheduleSettings(db, context) {
  const {businessRef} = context;
  const {clinicRef} = veterinaryScheduleRefs(businessRef);
  const [clinic, professionals] = await Promise.all([
    clinicRef.get(), listAssignableVeterinaryProfessionals(db, context),
  ]);
  const refs = professionals.map(({uid}) => veterinaryScheduleRefs(businessRef, uid).professionalRef);
  const schedules = new Map(refs.length ? (await db.getAll(...refs)).map((item) => [item.id, readVeterinarySchedule(item)]) : []);
  return {
    clinica: readVeterinarySchedule(clinic),
    profesionales: professionals.map((professional) => ({...professional, dias: schedules.get(professional.uid) ?? null})),
  };
}

async function configurarHorariosVeterinariosHandler(request, {db, HttpsError, FieldValue, requireBusinessAccess}) {
  const context = await requireBusinessAccess(request, {db, HttpsError}, {
    roles: ["OWNER"], requiredVerticalModule: "veterinaria",
  });
  assertOwner(context.membership, HttpsError);
  const {operacion, dias, profesionalUid} = request.data;
  if (operacion === "consultar") return readScheduleSettings(db, context);
  const isProfessional = operacion === "guardarProfesional";
  if (!(operacion === "guardarClinica" || isProfessional) || (isProfessional && !validId(profesionalUid))) {
    throw new HttpsError("invalid-argument", "Selecciona el horario que quieres guardar.");
  }
  const {normalizeVeterinaryWeeklyHours, getVeterinaryRangesOutsideClinicHours} =
    await importVeterinaryModel("veterinaryScheduleModel");
  let hours;
  try {
    hours = normalizeVeterinaryWeeklyHours(dias);
  } catch (error) {
    throw new HttpsError("invalid-argument", error.message, Number.isInteger(error.day) ? {dia: error.day} : undefined);
  }
  const {businessRef, businessId, uid, membershipRef} = context;
  const {clinicRef, professionalRef} = veterinaryScheduleRefs(businessRef, isProfessional ? profesionalUid : null);
  const userRef = db.collection("usuarios").doc(uid);
  const taxRef = businessRef.collection("configuracion").doc("impuestos");
  const professional = isProfessional ? await readProfessional(db, context, profesionalUid) : null;
  if (professional) {
    assertAssignableVeterinaryProfessional(professional.member, professional.profile, {businessId, uid: profesionalUid, HttpsError});
  }
  const refs = [...new Map([businessRef, membershipRef, userRef, taxRef, professional ? clinicRef : null,
    professional?.memberRef, professional?.profileRef]
      .filter(Boolean).map((ref) => [ref.path, ref])).values()];
  await db.runTransaction(async (tx) => {
    const snapshots = new Map((await tx.getAll(...refs)).map((snapshot) => [snapshot.ref.path, snapshot]));
    const business = snapshots.get(businessRef.path);
    const actor = snapshots.get(membershipRef.path);
    assertOwner(validateActorSnapshot(actor, context, HttpsError), HttpsError);
    if (snapshots.get(userRef.path).get("estadoPlataforma") === "suspendido") {
      throw new HttpsError("permission-denied", "La cuenta de usuario está suspendida por la plataforma.");
    }
    validateBusinessSnapshot(business, HttpsError);
    assertBusinessModuleEnabled(business, "veterinaria", HttpsError);
    assertBusinessCanOperate(business.data(), resolveBaseTaxSettings(business.data(), snapshots.get(taxRef.path).data()), HttpsError);
    if (professional) {
      const member = snapshots.get(professional.memberRef.path).data();
      const profileRef = professional.profileRef && member?.profileId === professional.profileRef.id ? professional.profileRef : null;
      const profile = profileRef ? snapshots.get(profileRef.path).data() : undefined;
      assertAssignableVeterinaryProfessional(member, profile, {businessId, uid: profesionalUid, HttpsError});
      const clinicHours = readVeterinarySchedule(snapshots.get(clinicRef.path));
      if (!clinicHours) {
        throw new HttpsError("failed-precondition", "Guarda primero el horario general de la clínica.", {horarioGeneral: true});
      }
      const [outside] = getVeterinaryRangesOutsideClinicHours(hours, clinicHours);
      if (outside) {
        throw new HttpsError("failed-precondition", "El tramo del veterinario queda fuera del horario general de la clínica.", {
          horarioGeneral: true, dia: outside.day,
        });
      }
    }
    tx.set(professionalRef ?? clinicRef, {
      negocioId: businessId,
      ...(isProfessional ? {profesionalUid} : {}),
      // Firestore no acepta matrices directamente dentro de otra matriz.
      dias: hours.map((franjas) => ({franjas})),
      actualizadoPorUid: uid,
      actualizadoEn: FieldValue.serverTimestamp(),
    });
  });
  return {dias: hours};
}

async function consultarDisponibilidadOperativaVeterinaria(data, context, {db, HttpsError, now = () => new Date()}) {
  const {fecha, profesionalUid, citaId} = data;
  if ((profesionalUid && !validId(profesionalUid)) || (citaId && !validId(citaId))) {
    throw new HttpsError("invalid-argument", "Selecciona una cita y un profesional válidos.");
  }
  if (context.assignedOnly && profesionalUid && profesionalUid !== context.uid) {
    throw new HttpsError("permission-denied", "Puedes consultar la disponibilidad de tu propia agenda.");
  }
  const {businessId, businessRef, businessSnapshot} = context;
  const {clinicRef, professionalRef} = veterinaryScheduleRefs(businessRef, profesionalUid);
  const clinic = readVeterinarySchedule(await clinicRef.get());
  if (!clinic) return {configurado: false, horas: []};
  const withoutSlots = {configurado: true, horas: []};
  if (!fecha || !professionalRef) return withoutSlots;

  const {getVeterinaryScheduleSlots, getVeterinaryScheduleConflictDates, hasVeterinaryScheduleConflict, isVeterinaryScheduleDate} =
    await importVeterinaryModel("veterinaryScheduleModel");
  if (!isVeterinaryScheduleDate(fecha)) throw new HttpsError("invalid-argument", "Selecciona una fecha válida.");
  // Se reutiliza el mismo mapa que la escritura de citas sin crear una dependencia circular al cargar Functions.
  const {resolveVeterinaryAppointmentTimeZone} = require("./veterinaryAppointmentPersistence");
  const timeZone = resolveVeterinaryAppointmentTimeZone(businessSnapshot.get("paisCodigo"));
  if (!timeZone) {
    throw new HttpsError("failed-precondition", "Configura un país con zona horaria definida para la empresa.");
  }
  const [professional, schedule] = await Promise.all([readProfessional(db, context, profesionalUid), professionalRef.get()]);
  assertAssignableVeterinaryProfessional(professional.member, professional.profile, {businessId, uid: profesionalUid, HttpsError});
  const requestedAt = now();
  const slots = getVeterinaryScheduleSlots({fecha, clinica: clinic, profesional: readVeterinarySchedule(schedule)})
      .filter((hora) => {
        const start = resolveVeterinaryAppointmentInstant({fecha, hora, zonaHoraria: timeZone});
        return start && start > requestedAt;
      });
  if (!slots.length) return withoutSlots;
  const dates = getVeterinaryScheduleConflictDates({fecha, hora: slots[0]});
  const bookings = (await queryVeterinaryScheduleBookings(businessRef, dates)
      .select("fecha", "hora", "estado", "profesionalUid").get()).docs
      .map((snapshot) => ({...snapshot.data(), id: snapshot.id}));
  const ignored = bookings.find(({id, estado, profesionalUid}) => id === citaId &&
    EDITABLE_APPOINTMENTS.has(estado) && (!context.assignedOnly || profesionalUid === context.uid));
  return {
    configurado: true,
    horas: slots.filter((hora) => !hasVeterinaryScheduleConflict(bookings, {fecha, hora, profesionalUid}, ignored?.id)),
  };
}

async function consultarDisponibilidadVeterinariaHandler(request, dependencies) {
  const context = await requireVeterinaryProfessionalAccess(request, dependencies);
  return consultarDisponibilidadOperativaVeterinaria(request.data, context, dependencies);
}

module.exports = {
  configurarHorariosVeterinariosHandler,
  consultarDisponibilidadOperativaVeterinaria,
  consultarDisponibilidadVeterinariaHandler,
  queryVeterinaryScheduleBookings,
  readVeterinarySchedule,
  veterinaryScheduleRefs,
};
