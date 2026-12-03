"use strict";

const {createHash} = require("node:crypto");
const {assertBusinessModuleEnabled} = require("./moduleAccess");
const {assignmentPayload, buildVeterinaryOrderDocument, finalizeVeterinaryWalkInOrder} = require("./veterinaryAttentionPersistence");
const {veterinaryBoxId} = require("./veterinaryBoxPersistence");
const {importVeterinaryModel} = require("./veterinaryModels");
const {assertAssignableVeterinaryProfessional, getVeterinaryProfessionalProfileRef} = require("./veterinaryProfessionalAccess");

const validId = (value) => typeof value === "string" && /^[a-zA-Z0-9_-]{1,120}$/.test(value);
const ACTIVE_ORDER_STATES = ["en_espera", "en_atencion"];
const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

function parseTriage(build, payload, HttpsError) {
  let triage;
  try {
    triage = build(payload);
  } catch (error) {
    if (!error.fieldErrors) throw error;
    throw new HttpsError("invalid-argument", Object.values(error.fieldErrors)[0], error.fieldErrors);
  }
  const {prioridad, pesoKg, temperaturaC, frecuenciaCardiaca, frecuenciaRespiratoria, observacionesTriage} = triage;
  return {prioridad, pesoKg, temperaturaC, frecuenciaCardiaca, frecuenciaRespiratoria, observacionesTriage};
}

function assertTriageGrant(actor, profile, context, HttpsError) {
  const {uid, businessId, membership} = context;
  const manager = ["OWNER", "ADMIN"].includes(actor?.rol) && !actor.profileId;
  const modules = Array.isArray(profile?.modulos) ? profile.modulos : [];
  const technician = actor?.rol === "MEMBER" && actor.profileId === membership?.profileId &&
    profile?.negocioId === businessId && profile.estado === "activo" &&
    modules.includes("veterinaria_triage") && !modules.includes("veterinaria_asignada") && !modules.includes("veterinaria_recepcion");
  if (actor?.uid !== uid || actor.negocioId !== businessId || actor.estado !== "activo" || (!manager && !technician)) {
    throw new HttpsError("permission-denied", "Tu perfil ya no puede finalizar el triage.");
  }
}

async function finishAppointmentTriage({citaId, recepcion, asignacion}, context) {
  const {businessId, businessRef, uid, db, HttpsError, FieldValue, assignedOnly,
    readTransaction = (tx, ...refs) => tx.getAll(...refs)} = context;
  if (!validId(citaId)) throw new HttpsError("invalid-argument", "Selecciona una cita válida.");
  const {buildVeterinaryTriageMutationPayload} = await importVeterinaryModel("receptionTriageModel");
  const appointmentRef = businessRef.collection("citasVeterinarias").doc(citaId);
  // Las lecturas previas determinan referencias. La transacción vuelve a validar sus valores.
  const initial = (await appointmentRef.get()).data();
  if (initial?.negocioId !== businessId) throw new HttpsError("not-found", "La cita ya no está disponible.");
  if (assignedOnly && initial.profesionalUid !== uid) {
    throw new HttpsError("permission-denied", "Solo puedes completar el triage de tus citas.");
  }
  if (!initial.atencionId && (initial.estado !== "en_espera" || !initial.recepcion?.horaLlegada)) {
    throw new HttpsError("failed-precondition", "Marca al paciente como presente antes de finalizar el triage.");
  }
  if (!validId(initial.profesionalUid)) {
    throw new HttpsError("failed-precondition", "Asigna un profesional a la cita antes de finalizar el triage.");
  }
  if (!validId(initial.pacienteId)) {
    throw new HttpsError("failed-precondition", "La cita no tiene un paciente válido.");
  }
  const boxModel = await importVeterinaryModel("boxModel");
  const assignment = assignmentPayload({...asignacion, profesionalUid: initial.profesionalUid}, HttpsError, boxModel);
  const {veterinaryBoxKey} = boxModel;
  const boxKey = veterinaryBoxKey(assignment.box);
  const boxId = veterinaryBoxId(boxKey);
  const orders = businessRef.collection("atencionesVeterinarias");
  const atencionId = "triage-" + digest(citaId);
  const orderRef = orders.doc(atencionId);
  const legacyRef = orders.doc(citaId);
  const boxRef = businessRef.collection("boxesVeterinarios").doc(boxId);
  const lockRef = businessRef.collection("reservasBoxesVeterinarios").doc(boxId);
  const patientRef = businessRef.collection("pacientesVeterinarios").doc(initial.pacienteId);
  const memberRef = db.doc("membresias/" + businessId + "__" + assignment.profesionalUid);
  const actorMembershipRef = db.doc("membresias/" + businessId + "__" + uid);
  const actorProfileRef = getVeterinaryProfessionalProfileRef(businessRef, context.membership);
  const triage = parseTriage(buildVeterinaryTriageMutationPayload, {...recepcion, citaId, pacienteId: initial.pacienteId}, HttpsError);
  const creationHash = digest({citaId, boxKey, tipoAtencion: assignment.tipoAtencion, profesionalUid: assignment.profesionalUid, triage});
  // Las órdenes nuevas reservan por documento. La consulta también encuentra boxes
  // ocupados por órdenes anteriores al uso de reservas.
  const [identity, legacyBoxes] = await Promise.all([
    db.getAll(patientRef, memberRef),
    orders.where("negocioId", "==", businessId).where("estado", "in", ACTIVE_ORDER_STATES).select("box").get(),
  ]);
  const [initialPatient, initialMember] = identity;
  const tutorId = initialPatient.get("tutorClienteId");
  const tutorRef = validId(tutorId) ? businessRef.collection("clientes").doc(tutorId) : null;
  const profileRef = getVeterinaryProfessionalProfileRef(businessRef, initialMember.data());
  const competing = legacyBoxes.docs.filter((doc) => doc.id !== atencionId && doc.id !== citaId && veterinaryBoxKey(doc.get("box")) === boxKey);
  const refs = [...new Map([appointmentRef, businessRef, orderRef, legacyRef, boxRef, lockRef, patientRef, memberRef,
    tutorRef, profileRef, actorMembershipRef, actorProfileRef, ...competing.map((doc) => doc.ref)]
    .filter(Boolean).map((ref) => [ref.path, ref])).values()];

  return db.runTransaction(async (tx) => {
    const snapshots = new Map((await readTransaction(tx, ...refs)).map((snapshot) => [snapshot.ref.path, snapshot]));
    const data = (ref) => ref ? snapshots.get(ref.path)?.data() : null;
    const business = snapshots.get(businessRef.path);
    if (business.get("estado") !== "activo" || business.get("eliminadoEn")) {
      throw new HttpsError("failed-precondition", "La empresa ya no está disponible.");
    }
    assertBusinessModuleEnabled(business, "veterinaria", HttpsError);
    if (!assignedOnly) assertTriageGrant(data(actorMembershipRef), data(actorProfileRef), context, HttpsError);
    const appointment = data(appointmentRef);
    if (appointment?.negocioId !== businessId || appointment.pacienteId !== initial.pacienteId) {
      throw new HttpsError("aborted", "La cita cambió. Vuelve a abrirla.");
    }
    if (assignedOnly && appointment.profesionalUid !== uid) {
      throw new HttpsError("aborted", "El profesional de la cita cambió. Vuelve a abrirla.");
    }
    const order = data(orderRef);
    if (appointment.atencionId === atencionId && order?.negocioId === businessId &&
        order.citaId === citaId && order.huellaCreacion === creationHash) {
      return {citaId, atencionId};
    }
    if (appointment.atencionId || order || data(legacyRef)) {
      throw new HttpsError("already-exists", "Esta cita ya tiene una orden de atención.");
    }
    if (appointment.estado !== "en_espera" || !appointment.recepcion?.horaLlegada) {
      throw new HttpsError("failed-precondition", "Marca al paciente como presente antes de finalizar el triage.");
    }
    if (appointment.profesionalUid !== assignment.profesionalUid) {
      throw new HttpsError("aborted", "El profesional de la cita cambió. Vuelve a abrirla.");
    }
    const patient = data(patientRef);
    const tutor = data(tutorRef);
    if (patient?.negocioId !== businessId || ![undefined, "activo"].includes(patient.estado) ||
        !tutorRef || patient.tutorClienteId !== tutorId || tutor?.negocioId !== businessId || tutor.estado === "archivado") {
      throw new HttpsError("failed-precondition", "La cita debe tener un paciente y un tutor activos de esta empresa.");
    }
    const membership = data(memberRef);
    const profile = profileRef && membership?.profileId === profileRef.id ? data(profileRef) : null;
    assertAssignableVeterinaryProfessional(membership, profile, {businessId, uid: assignment.profesionalUid, HttpsError});
    const box = data(boxRef);
    if (box?.negocioId !== businessId || veterinaryBoxKey(box.nombre) !== boxKey) {
      throw new HttpsError("failed-precondition", "Selecciona un box registrado en la clínica.");
    }
    if (snapshots.get(lockRef.path).exists || competing.some(({ref}) => {
      const previous = data(ref);
      return previous?.negocioId === businessId && ACTIVE_ORDER_STATES.includes(previous.estado) && veterinaryBoxKey(previous.box) === boxKey;
    })) {
      throw new HttpsError("already-exists", "El box ya está asignado a otra orden en espera o en atención.");
    }

    const stamp = FieldValue.serverTimestamp();
    const audit = {actualizadoEn: stamp, actualizadoPorUid: uid};
    const document = buildVeterinaryOrderDocument({
      atencionId, citaId, origen: "cita", pacienteId: appointment.pacienteId,
      profesionalUid: assignment.profesionalUid, profesionalNombre: appointment.profesionalNombre,
      motivoConsulta: appointment.motivo ?? "", recepcion: appointment.recepcion, triage, creationHash,
    }, {audit, businessId, uid});
    tx.create(orderRef, {...document, box: box.nombre, tipoAtencion: assignment.tipoAtencion, asignadoPorUid: uid, asignadoEn: stamp});
    tx.create(lockRef, {atencionId});
    tx.update(appointmentRef, {...audit, tutorClienteId: tutorId, triage, atencionId});
    return {citaId, atencionId};
  });
}

async function guardarRecepcionVeterinariaHandler(request, {db, HttpsError, FieldValue, requireBusinessAccess}) {
  const {
    buildVeterinaryReceptionMutationPayload,
    buildVeterinaryTriageMutationPayload,
    canStartVeterinaryReception,
  } = await importVeterinaryModel("receptionTriageModel");
  const context = await requireBusinessAccess(
      request, {db, HttpsError}, {roles: ["OWNER", "ADMIN"], requiredVerticalModule: "veterinaria"},
  );
  const {uid, businessId, businessRef} = context;
  const {citaId, recepcion, asignacion} = request.data;
  if (!validId(citaId) || !recepcion || typeof recepcion !== "object" || Array.isArray(recepcion)) {
    throw new HttpsError("invalid-argument", "Selecciona una cita y completa los datos de recepción.");
  }
  if (asignacion !== undefined) {
    if (!asignacion || typeof asignacion !== "object" || Array.isArray(asignacion)) {
      throw new HttpsError("invalid-argument", "Selecciona el box y el tipo de atención.");
    }
    return finishAppointmentTriage({citaId, recepcion, asignacion}, {...context, db, HttpsError, FieldValue});
  }
  const ref = businessRef.collection("citasVeterinarias").doc(citaId);
  return db.runTransaction(async (tx) => {
    const appointment = (await tx.get(ref)).data();
    if (!appointment || appointment.negocioId !== businessId) {
      throw new HttpsError("not-found", "La cita ya no está disponible.");
    }
    if (appointment.atencionId) {
      throw new HttpsError("failed-precondition", "Esta recepción ya tiene una orden de atención vinculada.");
    }
    if (!canStartVeterinaryReception(appointment) && appointment.estado !== "en_espera") {
      throw new HttpsError("failed-precondition", "La cita ya no admite cambios de recepción.");
    }
    if (!validId(appointment.pacienteId)) {
      throw new HttpsError("failed-precondition", "La cita no tiene un paciente válido.");
    }
    const patient = (await tx.get(businessRef.collection("pacientesVeterinarios").doc(appointment.pacienteId))).data();
    if (!patient || patient.negocioId !== businessId || !validId(patient.tutorClienteId)) {
      throw new HttpsError("failed-precondition", "El paciente debe estar asociado a un tutor de esta empresa.");
    }
    const tutor = (await tx.get(businessRef.collection("clientes").doc(patient.tutorClienteId))).data();
    if (!tutor || tutor.negocioId !== businessId || tutor.estado === "archivado") {
      throw new HttpsError("failed-precondition", "El tutor del paciente debe estar activo en esta empresa.");
    }

    let arrival;
    const payload = {...recepcion, citaId, pacienteId: appointment.pacienteId, tutorClienteId: patient.tutorClienteId};
    try {
      arrival = buildVeterinaryReceptionMutationPayload(payload);
    } catch (error) {
      if (!error.fieldErrors) throw error;
      throw new HttpsError("invalid-argument", Object.values(error.fieldErrors)[0], error.fieldErrors);
    }
    const triage = parseTriage(buildVeterinaryTriageMutationPayload, payload, HttpsError);
    const stamp = FieldValue.serverTimestamp();
    tx.update(ref, {
      estado: "en_espera",
      tutorClienteId: patient.tutorClienteId,
      recepcion: {
        horaLlegada: arrival.horaLlegada,
        observacionesRecepcion: arrival.observacionesRecepcion,
        recibidaEn: appointment.recepcion?.recibidaEn ?? stamp,
        recibidaPorUid: appointment.recepcion?.recibidaPorUid ?? uid,
      },
      triage,
      actualizadoEn: stamp,
      actualizadoPorUid: uid,
    });
    return {citaId};
  });
}

async function finishWalkInTriage({atencionId, recepcion, asignacion}, context) {
  const {buildVeterinaryTriageMutationPayload} = await importVeterinaryModel("receptionTriageModel");
  const buildTriage = (payload) => buildVeterinaryTriageMutationPayload(payload, {walkIn: true});
  return finalizeVeterinaryWalkInOrder(atencionId, asignacion, context, ({pacienteId}) =>
    parseTriage(buildTriage, {...recepcion, atencionId, pacienteId}, context.HttpsError),
  );
}

module.exports = {finishAppointmentTriage, finishWalkInTriage, guardarRecepcionVeterinariaHandler};
