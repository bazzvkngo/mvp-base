"use strict";

const {importVeterinaryModel} = require("./veterinaryModels");
const {veterinaryScheduleRefs, readVeterinarySchedule, queryVeterinaryScheduleBookings} = require("./veterinarySchedule");
const {enqueueVeterinaryAppointmentNotices, resolveVeterinaryAppointmentInstant} = require("./veterinaryAppointmentNotices");
const {
  assertAssignableVeterinaryProfessional,
  getVeterinaryProfessionalDisplayName,
  getVeterinaryProfessionalProfileRef,
} = require("./veterinaryProfessionalAccess");

const countryTimeZones = {
  CL: "America/Santiago", BO: "America/La_Paz", BR: "America/Sao_Paulo",
  PE: "America/Lima", AR: "America/Argentina/Buenos_Aires", CO: "America/Bogota",
  EC: "America/Guayaquil", PY: "America/Asuncion", UY: "America/Montevideo", MX: "America/Mexico_City",
  OTHER: null, // El catálogo usa OTHER para una jurisdicción sin ubicación definida.
};

function resolveVeterinaryAppointmentTimeZone(countryCode) {
  const code = String(countryCode ?? "").trim().toUpperCase();
  return Object.hasOwn(countryTimeZones, code) ? countryTimeZones[code] : null;
}

function requireId(value, HttpsError) {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{1,120}$/.test(value)) {
    throw new HttpsError("invalid-argument", "Selecciona una cita o paciente válido.");
  }
  return value;
}

const validProfessionalId = (uid) => typeof uid === "string" && /^[a-zA-Z0-9_-]{1,120}$/.test(uid);

function slotId({fecha, hora, profesionalUid}, configured) {
  const time = fecha + "_" + hora.replace(":", "");
  return configured && validProfessionalId(profesionalUid) ? time + "_" + profesionalUid : time;
}

function veterinaryAppointmentSlotRef(businessRef, appointment) {
  if (!appointment || !/^\d{4}-\d{2}-\d{2}$/.test(appointment.fecha) || !/^\d{2}:\d{2}$/.test(appointment.hora)) return null;
  const personalizedId = slotId(appointment, true);
  return businessRef.collection("cuposVeterinarios").doc(
      appointment.cupoId === personalizedId ? personalizedId : slotId(appointment, false),
  );
}

function overlappingProfessionalSlots(businessRef, payload, slotMinutes, dates) {
  const dayMinutes = 24 * 60;
  const [hours, minutes] = payload.hora.split(":").map(Number);
  const start = hours * 60 + minutes;
  const floor = Math.floor(start / slotMinutes) * slotMinutes;
  const starts = floor === start ? [start] : [floor, floor + slotMinutes];
  const twoDigits = (value) => String(value).padStart(2, "0");
  return starts.flatMap((value) => {
    const fecha = value < dayMinutes ? payload.fecha : dates.find((date) => date > payload.fecha);
    if (!fecha) return [];
    const minuteOfDay = value % dayMinutes;
    const hora = twoDigits(Math.floor(minuteOfDay / 60)) + ":" + twoDigits(minuteOfDay % 60);
    return [businessRef.collection("cuposVeterinarios").doc(slotId({...payload, fecha, hora}, true))];
  });
}

async function prepareAppointmentBooking(businessRef, payload, legacySlotConflict, legacyAssignment = false) {
  const {clinicRef, professionalRef} = veterinaryScheduleRefs(
      businessRef, validProfessionalId(payload.profesionalUid) ? payload.profesionalUid : undefined,
  );
  const configured = (await clinicRef.get()).exists;
  const {getVeterinaryScheduleSlots, getVeterinaryScheduleConflictDates, hasVeterinaryScheduleConflict, VETERINARY_SLOT_MINUTES} = configured
    ? await importVeterinaryModel("veterinaryScheduleModel") : {};
  const dates = getVeterinaryScheduleConflictDates?.(payload);
  const nextSlot = businessRef.collection("cuposVeterinarios").doc(slotId(payload, configured && !legacyAssignment));
  const extraSlots = configured && legacyAssignment
    ? overlappingProfessionalSlots(businessRef, payload, VETERINARY_SLOT_MINUTES, dates) : [];
  const byDate = businessRef.collection("citasVeterinarias").where("fecha", "==", payload.fecha);
  // Las citas anteriores pueden partir fuera de la cuadrícula o carecer de reserva.
  const candidates = configured
    ? (await queryVeterinaryScheduleBookings(businessRef, dates.length ? dates : [payload.fecha])
        .select("fecha", "hora", "estado").get()).docs.filter((doc) =>
      hasVeterinaryScheduleConflict([{...doc.data(), citaId: doc.id}], payload)).map((doc) => doc.ref)
    : legacyAssignment ? [] : (await byDate.where("hora", "==", payload.hora).get()).docs.map((doc) => doc.ref);
  return {
    configured, clinicRef, professionalRef, nextSlot, payload, candidates, legacyAssignment, extraSlots, getVeterinaryScheduleSlots,
    hasSlotConflict: configured ? hasVeterinaryScheduleConflict : legacySlotConflict,
    refs: [clinicRef, configured && !legacyAssignment ? professionalRef : null, nextSlot, ...extraSlots, ...candidates],
  };
}

function assertAppointmentBooking(booking, snapshots, {citaId, requestedAt, HttpsError, errorField = "hora"}) {
  const {configured, clinicRef, professionalRef, nextSlot, payload, candidates, legacyAssignment} = booking;
  const clinic = snapshots.get(clinicRef.path);
  const reject = (code, message, field = errorField) => {
    throw new HttpsError(code, message, {[field]: message});
  };
  if (clinic.exists !== configured) reject("aborted", "Cambió el horario de la clínica. Vuelve a consultar los cupos.");
  if (configured && !legacyAssignment) {
    if (!professionalRef) {
      reject("failed-precondition", "Selecciona al veterinario para consultar su horario.", errorField === "hora" ? "profesionalUid" : errorField);
    }
    if (!booking.getVeterinaryScheduleSlots({
      fecha: payload.fecha,
      clinica: readVeterinarySchedule(clinic),
      profesional: readVeterinarySchedule(snapshots.get(professionalRef.path)),
    }).includes(payload.hora)) {
      reject("failed-precondition", "El horario elegido está fuera de la disponibilidad de la clínica o del veterinario.");
    }
    if (requestedAt) {
      const start = resolveVeterinaryAppointmentInstant(payload);
      if (!start || start <= requestedAt) reject("invalid-argument", "Selecciona una hora futura válida.");
    }
  }
  const lockRefs = legacyAssignment ? booking.extraSlots : [nextSlot];
  const booked = candidates.map((candidate) => snapshots.get(candidate.path)).filter((item) => item.exists)
      .map((item) => ({...item.data(), citaId: item.id}));
  if (lockRefs.some((ref) => {
    const lock = snapshots.get(ref.path);
    return lock.exists && lock.get("citaId") !== citaId;
  }) || booking.hasSlotConflict(booked, payload, citaId)) {
    reject("already-exists", "Ya hay una cita en ese horario.");
  }
}

function writeAppointmentSlot(tx, nextSlot, citaId, {oldSlot, snapshots} = {}) {
  tx.set(nextSlot, {citaId});
  if (oldSlot && oldSlot.path !== nextSlot.path && snapshots.get(oldSlot.path).get("citaId") === citaId) tx.delete(oldSlot);
}

async function prepareVeterinaryAppointmentReassignment(businessRef, appointment, profesionalUid, legacySlotConflict) {
  const oldSlot = veterinaryAppointmentSlotRef(businessRef, appointment);
  if (!oldSlot) return null;
  if (!legacySlotConflict) {
    ({hasVeterinaryAppointmentSlotConflict: legacySlotConflict} = await importVeterinaryModel("appointmentModel"));
  }
  const {fecha, hora, cupoId} = appointment;
  const booking = await prepareAppointmentBooking(businessRef, {fecha, hora, profesionalUid},
      legacySlotConflict, oldSlot.id !== cupoId);
  return {...booking, oldSlot, previous: appointment, refs: [oldSlot, ...booking.refs]};
}

function applyVeterinaryAppointmentReassignment(tx, booking, snapshots, appointment, citaId, {HttpsError, FieldValue}) {
  if (!booking) return {};
  const {previous, oldSlot, nextSlot, configured, legacyAssignment} = booking;
  if (["fecha", "hora", "cupoId", "profesionalUid"].some((field) => previous[field] !== appointment[field])) {
    throw new HttpsError("aborted", "La cita cambió. Vuelve a abrirla.");
  }
  assertAppointmentBooking(booking, snapshots, {citaId, HttpsError, errorField: "profesionalUid"});
  if (legacyAssignment) return {};
  writeAppointmentSlot(tx, nextSlot, citaId, {oldSlot, snapshots});
  return {cupoId: configured ? nextSlot.id : FieldValue.delete()};
}

function assertAppointmentPatientAndTutor({patient, tutor, businessId, tutorId}, HttpsError) {
  if (!patient.exists || patient.get("negocioId") !== businessId ||
      !["activo", undefined].includes(patient.get("estado"))) {
    throw new HttpsError("failed-precondition", "Selecciona un paciente activo de esta empresa.");
  }
  if (patient.get("tutorClienteId") !== tutorId) {
    throw new HttpsError("aborted", "El tutor del paciente cambió. Recarga la ficha antes de volver a intentar.");
  }
  if (!tutor.exists || tutor.get("negocioId") !== businessId || tutor.get("estado") === "archivado") {
    throw new HttpsError("failed-precondition", "El paciente debe tener un tutor activo de esta empresa.");
  }
}

function arrivalHour(requestedAt, timeZone) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(requestedAt);
}

async function prepareVeterinaryControlAppointment(control, {
  businessRef, businessId, businessSnapshot, pacienteId, citaId, profesionalUid, HttpsError, requestedAt,
}) {
  const timeZone = resolveVeterinaryAppointmentTimeZone(businessSnapshot.get("paisCodigo"));
  if (!timeZone) {
    throw new HttpsError("failed-precondition", "Configura un país con zona horaria definida para la empresa.");
  }
  const patientRef = businessRef.collection("pacientesVeterinarios").doc(requireId(pacienteId, HttpsError));
  const patient = await patientRef.get();
  if (!patient.exists || patient.get("negocioId") !== businessId) {
    throw new HttpsError("failed-precondition", "Selecciona un paciente activo de esta empresa.");
  }
  const tutorId = patient.get("tutorClienteId");
  if (typeof tutorId !== "string" || !/^[a-zA-Z0-9_-]{1,120}$/.test(tutorId)) {
    throw new HttpsError("failed-precondition", "El paciente debe tener un tutor activo de esta empresa.");
  }
  const tutorRef = businessRef.collection("clientes").doc(tutorId);
  const {buildVeterinaryAppointmentMutationPayload, hasVeterinaryAppointmentSlotConflict} =
    await importVeterinaryModel("appointmentModel");
  const {fecha, hora} = control;
  let payload;
  try {
    payload = buildVeterinaryAppointmentMutationPayload(
        {fecha, hora, pacienteId, tutorClienteId: tutorId, motivo: "Control veterinario"}, {timeZone, now: requestedAt},
    );
  } catch (error) {
    if (!error.fieldErrors) throw error;
    const {fecha: controlFecha, hora: controlHora} = error.fieldErrors;
    const details = {...(controlFecha ? {controlFecha} : {}), ...(controlHora ? {controlHora} : {})};
    throw new HttpsError("invalid-argument", controlFecha || controlHora || error.message, details);
  }
  const appointment = {...payload, negocioId: businessId, zonaHoraria: timeZone, estado: "agendada"};
  const start = resolveVeterinaryAppointmentInstant(appointment);
  if (!start || start <= requestedAt) {
    const message = "Selecciona una fecha y hora futuras válidas para el control.";
    throw new HttpsError("invalid-argument", message, {controlHora: message});
  }

  const appointmentRef = businessRef.collection("citasVeterinarias").doc(citaId);
  const booking = await prepareAppointmentBooking(
      businessRef, {...appointment, profesionalUid}, hasVeterinaryAppointmentSlotConflict,
  );
  return {
    appointment, appointmentRef, booking, patientRef, tutorRef, requestedAt,
    refs: [appointmentRef, patientRef, tutorRef, businessRef, ...booking.refs].filter(Boolean),
  };
}

function assertVeterinaryControlAppointmentAvailable(control, snapshots, {businessRef, businessId, HttpsError}, professional) {
  const {appointment, appointmentRef, booking, patientRef, tutorRef} = control;
  const currentZone = resolveVeterinaryAppointmentTimeZone(snapshots.get(businessRef.path).get("paisCodigo"));
  if (currentZone !== appointment.zonaHoraria) {
    throw new HttpsError("aborted", "Cambió la zona horaria de la empresa. Vuelve a intentar agendar el control.");
  }
  if (snapshots.get(appointmentRef.path).exists) {
    throw new HttpsError("already-exists", "Ya existe una cita de control para esta atención.");
  }
  assertAppointmentPatientAndTutor({
    patient: snapshots.get(patientRef.path), tutor: snapshots.get(tutorRef.path), businessId, tutorId: tutorRef.id,
  }, HttpsError);
  if (booking.configured && professional.profesionalUid !== booking.payload.profesionalUid) {
    const message = "Asigna un veterinario activo antes de agendar el control.";
    throw new HttpsError("failed-precondition", message, {controlHora: message});
  }
  assertAppointmentBooking(booking, snapshots, {citaId: appointmentRef.id, HttpsError, errorField: "controlHora"});
}

function writeVeterinaryControlAppointment(tx, control, professional, {businessRef, uid, audit}) {
  const {appointment, appointmentRef, booking, requestedAt} = control;
  tx.create(appointmentRef, {
    ...appointment, ...professional, ...audit, creadoEn: audit.actualizadoEn, creadoPorUid: uid,
    ...(booking.configured ? {cupoId: booking.nextSlot.id} : {}),
  });
  writeAppointmentSlot(tx, booking.nextSlot, appointmentRef.id);
  enqueueVeterinaryAppointmentNotices(tx, businessRef, {citaId: appointmentRef.id, appointment, now: requestedAt});
}

async function guardarCitaVeterinariaHandler(request, {
  db, HttpsError, FieldValue, requireBusinessAccess, now = () => new Date(), preserveObservaciones = false, publicApproval,
}) {
  const {
    buildVeterinaryAppointmentMutationPayload, getTodayIsoDate,
    hasVeterinaryAppointmentSlotConflict,
  } = await importVeterinaryModel("appointmentModel");
  const {uid, businessId, businessRef, businessSnapshot} = await requireBusinessAccess(
      request, {db, HttpsError}, {roles: ["OWNER", "ADMIN"], requiredVerticalModule: "veterinaria"},
  );
  const {operacion, citaId, cita} = request.data;
  const requestedAt = now();
  const scheduleChange = ["crear", "reprogramar"].includes(operacion);
  const terminalState = {cancelar: "cancelada", ausente: "ausente"}[operacion];
  if (!scheduleChange && !["cancelar", "ausente", "presente", "asignarProfesional"].includes(operacion)) {
    throw new HttpsError("invalid-argument", "Selecciona una operación válida.");
  }
  const company = businessSnapshot.data();
  const timeZone = resolveVeterinaryAppointmentTimeZone(company.paisCodigo);
  const id = requireId(citaId, HttpsError);
  const appointments = businessRef.collection("citasVeterinarias");
  const ref = appointments.doc(id);
  // Resolve document references outside the transaction, then revalidate every
  // operational snapshot in one getAll. These reads never authorize a write.
  const initial = await ref.get();
  const initialData = initial.data();
  if (operacion !== "crear" && !initial.exists) {
    throw new HttpsError("not-found", "La cita ya no está disponible.");
  }
  const oldSlot = veterinaryAppointmentSlotRef(businessRef, initialData);
  let patientRef;
  let tutorRef;
  let patientId;
  let tutorId;
  let payload;
  let professionalMemberRef;
  let professionalProfileRef;
  let professionalPatch = {};
  if (scheduleChange && !(operacion === "crear" && initial.exists)) {
    patientId = requireId(initialData?.pacienteId ?? cita?.pacienteId, HttpsError);
    patientRef = businessRef.collection("pacientesVeterinarios").doc(patientId);
    const patient = await patientRef.get();
    if (!patient.exists || patient.get("negocioId") !== businessId) {
      throw new HttpsError("failed-precondition", "Selecciona un paciente activo de esta empresa.");
    }
    tutorId = requireId(patient.get("tutorClienteId"), HttpsError);
    tutorRef = businessRef.collection("clientes").doc(tutorId);
    try {
      if (!timeZone) throw new RangeError("Zona horaria ausente");
      payload = buildVeterinaryAppointmentMutationPayload(
          {...cita, pacienteId: patientId, tutorClienteId: tutorId,
            ...(preserveObservaciones ? {observaciones: initialData?.observaciones} : {})}, {timeZone, now: requestedAt},
      );
    } catch (error) {
      if (error instanceof RangeError) throw new HttpsError("failed-precondition", "Configura un país con zona horaria definida para la empresa.");
      if (!error.fieldErrors) throw error;
      throw new HttpsError("invalid-argument", Object.values(error.fieldErrors)[0], error.fieldErrors);
    }
  }
  const changingProfessional = operacion === "asignarProfesional";
  const suppliedProfessional = cita?.profesionalUid;
  const selectedProfessional = (changingProfessional || (payload && suppliedProfessional !== undefined))
    ? (payload && suppliedProfessional === "" ? "" : requireId(suppliedProfessional, HttpsError))
    : initialData?.profesionalUid ?? "";
  const booking = payload ? await prepareAppointmentBooking(businessRef, {
    ...payload, zonaHoraria: timeZone, profesionalUid: selectedProfessional,
  }, hasVeterinaryAppointmentSlotConflict) : null;
  const reassignment = changingProfessional && oldSlot && initialData.profesionalUid !== selectedProfessional
    ? await prepareVeterinaryAppointmentReassignment(businessRef, initialData, selectedProfessional, hasVeterinaryAppointmentSlotConflict)
    : null;
  if (changingProfessional || (payload && (suppliedProfessional !== undefined || (booking.configured && selectedProfessional)))) {
    if (payload && selectedProfessional === "") {
      professionalPatch = {profesionalUid: "", profesionalNombre: ""};
    } else {
      const professionalUid = requireId(selectedProfessional, HttpsError);
      professionalMemberRef = db.doc("membresias/" + businessId + "__" + professionalUid);
      const member = (await professionalMemberRef.get()).data();
      professionalProfileRef = getVeterinaryProfessionalProfileRef(businessRef, member);
      const profile = professionalProfileRef ? (await professionalProfileRef.get()).data() : undefined;
      assertAssignableVeterinaryProfessional(member, profile, {businessId, uid: professionalUid, HttpsError});
      professionalPatch = {
        profesionalUid: professionalUid,
        profesionalNombre: await getVeterinaryProfessionalDisplayName(db, professionalUid),
      };
    }
  }
  const refs = [...new Map([
    ref, patientRef, tutorRef, oldSlot, professionalMemberRef, professionalProfileRef, ...(booking?.refs ?? []),
    ...(reassignment?.refs ?? []), ...(publicApproval?.refs ?? []), booking ? businessRef : null,
  ]
      .filter(Boolean).map((item) => [item.path, item])).values()];
  return db.runTransaction(async (tx) => {
    const snapshots = await tx.getAll(...refs);
    const byPath = new Map(snapshots.map((item) => [item.ref.path, item]));
    const snapshot = byPath.get(ref.path);
    const existing = snapshot.data();
    if (publicApproval?.alreadyConfirmed(byPath)) return {citaId: id};
    if (operacion === "crear" && initial.exists && !snapshot.exists) {
      throw new HttpsError("aborted", "La cita cambió. Recarga la agenda antes de volver a intentar.");
    }
    if (operacion === "crear" && snapshot.exists) {
      if (!publicApproval && existing.negocioId === businessId && existing.creadoPorUid === uid) return {citaId: id};
      throw new HttpsError("already-exists", "Ya existe una cita con ese identificador.");
    }
    if (operacion !== "crear" && (!existing || existing.negocioId !== businessId)) {
      throw new HttpsError("not-found", "La cita ya no está disponible.");
    }
    if (terminalState && existing.estado === terminalState) return {citaId: id};
    if (operacion === "presente" && existing.estado === "en_espera" && existing.recepcion?.horaLlegada) {
      return {citaId: id};
    }
    const scheduled = ["agendada", "confirmada"].includes(existing?.estado);
    const waiting = existing?.estado === "en_espera";
    if (operacion === "asignarProfesional" && !waiting) {
      throw new HttpsError("failed-precondition", "Registra la llegada antes de asignar el profesional desde recepción.");
    }
    if (existing && !scheduled && !(waiting && ["cancelar", "asignarProfesional"].includes(operacion))) {
      throw new HttpsError("failed-precondition", "El estado de la cita ya no admite este cambio.");
    }

    if (operacion !== "crear" && !snapshot.updateTime.isEqual(initial.updateTime)) {
      throw new HttpsError("aborted", "La cita cambió. Recarga la agenda antes de volver a intentar.");
    }
    if (!scheduleChange && existing.atencionId) {
      throw new HttpsError("failed-precondition", "Gestiona el cambio desde la orden de atención vinculada.");
    }
    if (existing?.atencionId && professionalPatch.profesionalUid !== undefined &&
        professionalPatch.profesionalUid !== existing.profesionalUid) {
      throw new HttpsError("failed-precondition", "Modifica el responsable desde la orden de atención vinculada.");
    }
    const oldLock = oldSlot ? byPath.get(oldSlot.path) : null;
    const audit = {actualizadoEn: FieldValue.serverTimestamp(), actualizadoPorUid: uid};
    if (operacion === "ausente") {
      const startsAt = timeZone && resolveVeterinaryAppointmentInstant({...existing, zonaHoraria: timeZone});
      if (!startsAt || requestedAt < startsAt) {
        throw new HttpsError("failed-precondition", "Puedes marcar ausente desde la hora programada de la cita.");
      }
    }
    if (terminalState) {
      tx.update(ref, {...audit, estado: terminalState});
      if (oldLock?.get("citaId") === id) tx.delete(oldSlot);
      return {citaId: id};
    }
    if (operacion === "presente") {
      if (!timeZone) {
        throw new HttpsError("failed-precondition", "Configura un país con zona horaria definida para la empresa.");
      }
      if (!oldSlot || existing.fecha > getTodayIsoDate({now: requestedAt, timeZone})) {
        throw new HttpsError("failed-precondition", "Puedes registrar la llegada desde el día programado de la cita.");
      }
      tx.update(ref, {
        ...audit,
        estado: "en_espera",
        recepcion: {horaLlegada: arrivalHour(requestedAt, timeZone), recibidaEn: audit.actualizadoEn, recibidaPorUid: uid,
          observacionesRecepcion: ""},
      });
      return {citaId: id};
    }
    if (professionalMemberRef) {
      const member = byPath.get(professionalMemberRef.path).data();
      const profile = professionalProfileRef && member?.profileId === professionalProfileRef.id
        ? byPath.get(professionalProfileRef.path).data()
        : undefined;
      assertAssignableVeterinaryProfessional(member, profile, {
        businessId, uid: professionalPatch.profesionalUid, HttpsError,
      });
    }
    if (operacion === "asignarProfesional") {
      const slotPatch = applyVeterinaryAppointmentReassignment(tx, reassignment, byPath, existing, id, {HttpsError, FieldValue});
      tx.update(ref, {...audit, ...professionalPatch, ...slotPatch});
      return {citaId: id};
    }
    const patient = byPath.get(patientRef.path);
    const tutor = byPath.get(tutorRef.path);
    assertAppointmentPatientAndTutor({patient, tutor, businessId, tutorId}, HttpsError);
    if (resolveVeterinaryAppointmentTimeZone(byPath.get(businessRef.path).get("paisCodigo")) !== timeZone) {
      throw new HttpsError("aborted", "Cambió la zona horaria de la empresa. Vuelve a consultar los cupos.");
    }
    if (publicApproval && !booking.configured) {
      throw new HttpsError("failed-precondition", "Configura el horario general antes de confirmar la solicitud.");
    }
    assertAppointmentBooking(booking, byPath, {citaId: id, requestedAt, HttpsError});
    const slotPatch = booking.configured ? {cupoId: booking.nextSlot.id}
      : existing?.cupoId ? {cupoId: FieldValue.delete()} : {};
    const update = {
      ...payload, ...professionalPatch, ...slotPatch, ...audit, zonaHoraria: timeZone, estado: existing?.estado ?? "agendada",
    };
    if (operacion === "crear") {
      tx.create(ref, {...update, negocioId: businessId, creadoEn: audit.actualizadoEn, creadoPorUid: uid});
    } else {
      tx.update(ref, update);
    }
    enqueueVeterinaryAppointmentNotices(tx, businessRef, {citaId: id, previous: existing, appointment: update, now: requestedAt});
    writeAppointmentSlot(tx, booking.nextSlot, id, {oldSlot, snapshots: byPath});
    publicApproval?.complete(tx, audit, byPath);
    return {citaId: id};
  });
}

module.exports = {
  guardarCitaVeterinariaHandler, resolveVeterinaryAppointmentTimeZone,
  prepareVeterinaryControlAppointment, assertVeterinaryControlAppointmentAvailable, writeVeterinaryControlAppointment,
  veterinaryAppointmentSlotRef, prepareVeterinaryAppointmentReassignment, applyVeterinaryAppointmentReassignment,
  prepareAppointmentBooking, assertAppointmentBooking,
};
