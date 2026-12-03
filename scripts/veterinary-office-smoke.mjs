import assert from "node:assert/strict";
import {createHash, randomUUID} from "node:crypto";
import {createRequire} from "node:module";
import {deleteApp, initializeApp} from "firebase/app";
import {connectAuthEmulator, getAuth, signInAnonymously} from "firebase/auth";
import {connectFirestoreEmulator, doc, getDoc, getFirestore} from "firebase/firestore";
import {veterinaryJpegBase64 as fotoPerfil} from "./fixtures/veterinaryJpeg.mjs";

const {GCLOUD_PROJECT: projectId, FIREBASE_AUTH_EMULATOR_HOST: authHost, FIRESTORE_EMULATOR_HOST: dbHost} = process.env;
if (!projectId?.startsWith("demo-") || !/^127\.0\.0\.1:\d+$/.test(authHost) || !/^127\.0\.0\.1:\d+$/.test(dbHost)) {
  throw new Error("Ejecuta el smoke con un proyecto demo en emuladores locales.");
}
const require = createRequire(new URL("../functions/package.json", import.meta.url));
const admin = require("firebase-admin");
const {HttpsError} = require("firebase-functions/v2/https");
const {requireOperationalBusinessAccess} = require("../functions/businessOnboarding");
const {crearPerfilEmpleadoHandler, listarPerfilesEmpleadosHandler} = require("../functions/employeeProfiles");
const {actualizarMembresiaNegocioHandler} = require("../functions/businessMemberships");
const {invitarMiembroNegocioHandler, invitationId, responderInvitacionHandler} = require("../functions/teamInvitations");
const {prepararPerfilesVeterinariaHandler} = require("../functions/veterinaryEmployeeProfiles");
const {operarRecepcionVeterinariaHandler} = require("../functions/veterinaryOffice");
const {guardarAtencionVeterinariaHandler} = require("../functions/veterinaryAttentionPersistence");
const {guardarPacienteVeterinarioHandler} = require("../functions/veterinaryPatientPersistence");
const {guardarBoxVeterinarioHandler, veterinaryBoxId} = require("../functions/veterinaryBoxPersistence");
const {confirmarVentaHandler} = require("../functions/salePersistence");
const adminApp = admin.initializeApp({projectId});
const db = admin.firestore();
let now = new Date("2099-11-29T12:00:00Z");
const dependencies = {db, HttpsError, auth: admin.auth(), FieldValue: admin.firestore.FieldValue,
  Timestamp: admin.firestore.Timestamp, requireBusinessAccess: requireOperationalBusinessAccess, now: () => now};
const clients = [];

async function actor(name) {
  const app = initializeApp({projectId, apiKey: "demo-key"}, name);
  clients.push(app);
  const auth = getAuth(app);
  connectAuthEmulator(auth, `http://${authHost}`, {disableWarnings: true});
  const clientDb = getFirestore(app);
  connectFirestoreEmulator(clientDb, "127.0.0.1", Number(dbHost.split(":")[1]));
  const {user: {uid}} = await signInAnonymously(auth);
  return {uid, clientDb};
}

const businessId = `oficina-${randomUUID()}`;
const foreignId = `otra-${randomUUID()}`;
const business = db.collection("negocios").doc(businessId);
const foreign = db.collection("negocios").doc(foreignId);
const businessData = {estado: "activo", paisCodigo: "CL", nombreComercial: "Clínica de prueba",
  modulosHabilitados: ["veterinaria"], verificacionEmpresa: {estado: "VERIFICADA"}};
const scope = {secretary: "veterinaria_recepcion", technician: "veterinaria_triage", veterinarian: "veterinaria_asignada"};
const member = (uid, rol, profileId = "", company = businessId) => db.doc(`membresias/${company}__${uid}`).set({
  uid, negocioId: company, estado: "activo", rol, ...(profileId ? {profileId} : {}),
});
const profile = (key) => business.collection("perfilesEmpleados").doc(key);
const call = (uid, operacion, data = {}) => operarRecepcionVeterinariaHandler({auth: {uid}, data: {businessId, operacion, ...data}}, dependencies);
const memberRequest = (uid, business, data = {}) => ({auth: {uid}, data: {businessId: business, ...data}});
const docPath = (collection, id) => business.collection(collection).doc(id);
const privateValue = "FICTICIO-DATO-CLINICO-RESERVADO-3852";

try {
  const [secretary, technician, veterinarian, outsider, owner] = await Promise.all(
    ["secretary", "technician", "veterinarian", "outsider", "owner"].map(actor),
  );
  await Promise.all([
    business.set(businessData),
    foreign.set({...businessData, paisCodigo: "BO"}),
    member(owner.uid, "OWNER"), member(outsider.uid, "ADMIN", "", foreignId),
    member(veterinarian.uid, "MEMBER", "veterinarian"),
  ]);
  const ownerRequest = memberRequest(owner.uid, businessId);
  const foreignRequest = memberRequest(outsider.uid, foreignId);
  assert.deepEqual((await listarPerfilesEmpleadosHandler(ownerRequest, dependencies)).perfiles, []);
  await assert.rejects(prepararPerfilesVeterinariaHandler(memberRequest(owner.uid, foreignId), dependencies),
    {code: "permission-denied"});
  await assert.rejects(prepararPerfilesVeterinariaHandler(memberRequest(veterinarian.uid, businessId), dependencies),
    {code: "permission-denied"});
  await foreign.update({modulosHabilitados: []});
  await assert.rejects(prepararPerfilesVeterinariaHandler(foreignRequest, dependencies), {code: "failed-precondition"});
  assert.equal((await foreign.collection("perfilesEmpleados").get()).size, 0);
  await foreign.update({modulosHabilitados: ["veterinaria"], "verificacionEmpresa.estado": "PENDIENTE"});
  await assert.rejects(prepararPerfilesVeterinariaHandler(foreignRequest, dependencies), {code: "failed-precondition"});
  assert.equal((await foreign.collection("perfilesEmpleados").get()).size, 0);
  await foreign.update({"verificacionEmpresa.estado": "VERIFICADA"});

  await prepararPerfilesVeterinariaHandler(ownerRequest, dependencies);
  const firstProfiles = (await listarPerfilesEmpleadosHandler(ownerRequest, dependencies)).perfiles;
  await prepararPerfilesVeterinariaHandler(ownerRequest, dependencies);
  assert.deepEqual((await listarPerfilesEmpleadosHandler(ownerRequest, dependencies)).perfiles, firstProfiles);
  assert.deepEqual(firstProfiles.map(({nombre, modulos}) => ({nombre, modulos})), [
    {nombre: "Recepción veterinaria", modulos: [scope.secretary]},
    {nombre: "Técnico veterinario", modulos: [scope.technician]},
  ]);
  const secretaryProfileId = firstProfiles.find(({nombre}) => nombre === "Recepción veterinaria").id;
  const technicianProfileId = firstProfiles.find(({nombre}) => nombre === "Técnico veterinario").id;

  const legacy = (await crearPerfilEmpleadoHandler(memberRequest(outsider.uid, foreignId, {
    nombre: "Secretaría", descripcion: "Creada antes de los perfiles automáticos", modulos: [scope.secretary],
  }), dependencies)).perfil;
  const custom = (await crearPerfilEmpleadoHandler(memberRequest(outsider.uid, foreignId, {
    nombre: "Técnico veterinario", modulos: ["inventario"],
  }), dependencies)).perfil;
  const formerMembership = db.doc(`membresias/${foreignId}__${secretary.uid}`);
  await member(secretary.uid, "MEMBER", legacy.id, foreignId);
  await prepararPerfilesVeterinariaHandler(foreignRequest, dependencies);
  const foreignProfiles = (await listarPerfilesEmpleadosHandler(foreignRequest, dependencies)).perfiles;
  assert.equal(foreignProfiles.length, 3);
  const renamed = foreignProfiles.find(({modulos}) => modulos.includes(scope.secretary));
  assert.equal(renamed?.id, legacy.id);
  assert.equal(renamed?.nombre, "Recepción veterinaria");
  assert.equal((await formerMembership.get()).get("profileId"), legacy.id);
  await formerMembership.delete();
  const nameIndex = (name) => foreign.collection("perfilesEmpleadosNombres").doc(createHash("sha256").update(name).digest("hex"));
  assert.equal((await nameIndex("secretaría").get()).exists, false);
  assert.equal((await nameIndex("recepción veterinaria").get()).get("profileId"), legacy.id);
  assert.deepEqual(foreignProfiles.find(({id}) => id === custom.id)?.modulos, ["inventario"]);
  assert.equal(foreignProfiles.filter(({modulos}) => modulos.includes(scope.technician)).length, 1);

  const inviteEmail = `secretaria-${randomUUID()}@example.test`;
  const invited = await dependencies.auth.createUser({email: inviteEmail, emailVerified: true});
  const invitation = await invitarMiembroNegocioHandler(memberRequest(owner.uid, businessId, {
    correo: inviteEmail, rol: "MEMBER", profileId: secretaryProfileId, requestId: randomUUID(),
  }), dependencies);
  assert.equal(invitation.ok, true);
  await responderInvitacionHandler({
    auth: {uid: invited.uid, token: {email: inviteEmail, email_verified: true}},
    data: {invitacionId: invitationId(businessId, inviteEmail), accion: "aceptar"},
  }, dependencies);
  assert.equal((await db.doc(`membresias/${businessId}__${invited.uid}`).get()).get("profileId"), secretaryProfileId);
  assert.deepEqual((await requireOperationalBusinessAccess(memberRequest(invited.uid, businessId), dependencies)).membership.modules,
    [scope.secretary]);
  await actualizarMembresiaNegocioHandler(memberRequest(owner.uid, businessId, {
    miembroUid: invited.uid, rol: "MEMBER", profileId: technicianProfileId, estado: "activo",
  }), dependencies);
  assert.deepEqual((await requireOperationalBusinessAccess(memberRequest(invited.uid, businessId), dependencies)).membership.modules,
    [scope.technician]);
  await assert.rejects(actualizarMembresiaNegocioHandler(memberRequest(owner.uid, businessId, {
    miembroUid: invited.uid, rol: "MEMBER", profileId: legacy.id, estado: "activo",
  }), dependencies), {code: "invalid-argument"});
  await Promise.all([
    member(secretary.uid, "MEMBER", secretaryProfileId), member(technician.uid, "MEMBER", technicianProfileId),
    profile("veterinarian").set({negocioId: businessId, estado: "activo", nombre: "Veterinario", modulos: [scope.veterinarian]}),
    db.doc(`usuarios/${veterinarian.uid}/cuenta/perfil`).set({nombres: "Profesional", apellidos: "Demo"}),
    docPath("clientes", "tutor-demo").set({negocioId: businessId, clienteId: "tutor-demo", tipoCliente: "persona",
      nombreRazonSocial: "Tutor demo", estado: "activo", identificadorFiscalValor: "00.000.000-0", email: privateValue}),
    docPath("pacientesVeterinarios", "paciente-demo").set({negocioId: businessId, nombre: "Paciente demo", especie: "Felina", estado: "activo",
      tutorClienteId: "tutor-demo", observaciones: privateValue, alergias: privateValue, antecedentes: privateValue}),
    docPath("pacientesVeterinarios", "paciente-archivado").set({negocioId: businessId, nombre: "Paciente archivado", estado: "archivado"}),
    foreign.collection("pacientesVeterinarios").doc("paciente-ajeno").set({negocioId: foreignId, nombre: privateValue, estado: "activo"}),
    docPath("citasVeterinarias", "cita-demo").set({negocioId: businessId, pacienteId: "paciente-demo", fecha: "2099-11-29", hora: "09:15",
      motivo: "Control", estado: "agendada", observaciones: privateValue, triage: {observacionesTriage: privateValue}}),
    docPath("boxesVeterinarios", veterinaryBoxId("box 1")).set({negocioId: businessId, nombre: "Box 1"}),
    docPath("boxesVeterinarios", veterinaryBoxId("box 2")).set({negocioId: businessId, nombre: "Box 2"}),
    docPath("atencionesVeterinarias", "clinica-privada").set({negocioId: businessId, estado: "en_atencion", box: "Box 1",
      pacienteId: "paciente-demo", profesionalUid: veterinarian.uid, diagnostico: privateValue, recetas: [privateValue]}),
    docPath("inventario", "servicio-demo").set({negocioId: businessId, estado: "activo", nombre: "Servicio demo", tipoItem: "servicio",
      costo: 923, precioInterno: 8500, descripcion: privateValue}),
  ]);

  const secretaryData = await call(secretary.uid, "consultar");
  const technicianData = await call(technician.uid, "consultar");
  assert.equal(secretaryData.pacientes.find(({id}) => id === "paciente-demo")?.nombre, "Paciente demo");
  assert.equal(secretaryData.citas.find(({id}) => id === "cita-demo")?.hora, "09:15");
  assert.deepEqual(secretaryData.resumen, {pacientes: 2, citas: 1, atenciones: 1, servicios: 1, productosFarmacia: 0});
  assert.equal(secretaryData.boxes.find(({nombre}) => nombre === "Box 1")?.state, "en_uso");
  assert.ok(secretaryData.profesionales.some(({uid}) => uid === veterinarian.uid));
  assert.equal(secretaryData.inventario.find(({id}) => id === "servicio-demo")?.precio, 8500);
  assert.deepEqual(secretaryData.clientes.find(({id}) => id === "tutor-demo"), {id: "tutor-demo", nombre: "Tutor demo"});
  assert.ok(!JSON.stringify(secretaryData.clientes).includes("00.000.000-0"));
  for (const response of [secretaryData, technicianData]) {
    assert.ok(!JSON.stringify(response).includes(privateValue), "no devuelve valores clínicos ni datos privados");
  }
  assert.doesNotMatch(JSON.stringify(secretaryData), /"costo"|"recetas"|"alergias"|"diagnostico"/);
  assert.ok(!technicianData.inventario?.length && !technicianData.clientes?.length);
  assert.equal(technicianData.ordenes, undefined);
  assert.equal(technicianData.resumen, undefined);
  await assert.rejects(call(outsider.uid, "consultar"), {code: "permission-denied"});
  await assert.rejects(call(veterinarian.uid, "consultar"), {code: "permission-denied"});
  await assert.rejects(call(secretary.uid, "consultar", {businessId: foreignId}), {code: "permission-denied"});
  const fiscalLookup = "buscarClientePorIdentificacion";
  const fiscalSearch = (identificadorFiscalNormalizado) => ({identificadorFiscalNormalizado});
  await Promise.all([
    docPath("clientes", "tutor-fiscal-actual").set({negocioId: businessId, estado: "activo",
      nombreRazonSocial: "Tutor fiscal ficticio", identificadorFiscalNormalizado: "00000001K", email: privateValue}),
    docPath("clientes", "tutor-fiscal-legado").set({negocioId: businessId, estado: "activo",
      nombreRazonSocial: "Tutor legado ficticio", rut: "00.000.002-k", telefono: privateValue}),
    docPath("clientes", "tutor-fiscal-archivado").set({negocioId: businessId, estado: "archivado", rut: "00.000.002-k"}),
    docPath("clientes", "tutor-mal-ubicado").set({negocioId: foreignId, estado: "activo", rut: "00.000.002-k"}),
    foreign.collection("clientes").doc("tutor-fiscal-externo").set({negocioId: foreignId, estado: "activo", rut: "00.000.002-k"}),
  ]);
  assert.deepEqual(await call(secretary.uid, fiscalLookup, fiscalSearch("000000000")), {clienteIds: ["tutor-demo"]});
  assert.deepEqual(await call(secretary.uid, fiscalLookup, fiscalSearch("00000001K")), {clienteIds: ["tutor-fiscal-actual"]});
  assert.deepEqual(await call(secretary.uid, fiscalLookup, fiscalSearch("00000002K")), {clienteIds: ["tutor-fiscal-legado"]});
  assert.deepEqual(await call(secretary.uid, fiscalLookup, fiscalSearch("00000003K")), {clienteIds: []});
  await assert.rejects(call(secretary.uid, fiscalLookup, fiscalSearch("0000000")), {code: "invalid-argument"});
  for (const actor of [technician, veterinarian, outsider]) {
    await assert.rejects(call(actor.uid, fiscalLookup, fiscalSearch("000000000")), {code: "permission-denied"});
  }
  await assert.rejects(call(secretary.uid, fiscalLookup, {...fiscalSearch("00000002K"), businessId: foreignId}),
    {code: "permission-denied"});
  for (const actor of [secretary, technician]) {
    await assert.rejects(getDoc(doc(actor.clientDb, "negocios", businessId, "pacientesVeterinarios", "paciente-demo")), {code: "permission-denied"});
    await assert.rejects(getDoc(doc(actor.clientDb, "negocios", businessId, "atencionesVeterinarias", "clinica-privada")), {code: "permission-denied"});
    await assert.rejects(getDoc(doc(actor.clientDb, "negocios", businessId, "citasVeterinarias", "cita-demo")), {code: "permission-denied"});
    await assert.rejects(getDoc(doc(actor.clientDb, "negocios", businessId, "clientes", "tutor-demo")), {code: "permission-denied"});
    await assert.rejects(guardarAtencionVeterinariaHandler({auth: {uid: actor.uid}, data: {
      businessId, atencionId: "clinica-privada", operacion: "emitirReceta",
    }}, dependencies), {code: "permission-denied"});
  }

  const patientData = {
    pacienteId: "paciente-nuevo",
    requestId: "request-paciente-nuevo",
    paciente: {
      nombre: "Mascota demo", tutorClienteId: "tutor-demo", especie: "Canina", raza: "Labrador retriever", sexo: "Hembra",
      color: "Dorado", fechaNacimiento: "2024-04-06", edadEstimada: "2 años", peso: 12.5,
      alergias: privateValue, antecedentes: "Registro ficticio", observaciones: "Observación de prueba", microchip: "00-ab 12",
      negocioId: foreignId, creadoPorUid: owner.uid, estado: "archivado", version: 50, operacion: "editar",
    },
  };
  await assert.rejects(call(technician.uid, "crearPaciente", patientData), {code: "permission-denied"});
  await assert.rejects(guardarPacienteVeterinarioHandler({auth: {uid: secretary.uid}, data: {
    businessId, operacion: "crear", ...patientData,
  }}, dependencies), {code: "permission-denied"});
  await assert.rejects(call(secretary.uid, "crearPaciente", {...patientData, fotoPerfil: "imagen-invalida"}),
    {code: "invalid-argument"});
  assert.equal((await docPath("pacientesVeterinarios", patientData.pacienteId).get()).exists, false);
  assert.equal((await docPath("microchipsVeterinarios", "00AB12").get()).exists, false);
  const registerPatient = () => call(secretary.uid, "crearPaciente", {...patientData, fotoPerfil, version: 50});
  assert.deepEqual(await registerPatient(), {pacienteId: patientData.pacienteId});
  assert.deepEqual(await registerPatient(), {pacienteId: patientData.pacienteId});
  const newPatient = await docPath("pacientesVeterinarios", "paciente-nuevo").get();
  assert.equal(newPatient.get("creadoPorUid"), secretary.uid);
  assert.equal(newPatient.get("negocioId"), businessId);
  assert.equal(newPatient.get("estado"), "activo");
  assert.equal(newPatient.get("version"), 1);
  assert.equal(newPatient.get("alergias"), privateValue);
  assert.equal(newPatient.get("antecedentes"), "Registro ficticio");
  assert.equal(newPatient.get("observaciones"), "Observación de prueba");
  assert.equal(newPatient.get("fechaNacimiento"), "2024-04-06");
  assert.equal(newPatient.get("peso"), 12.5);
  assert.equal(newPatient.get("microchip"), "00AB12");
  assert.equal((await docPath("microchipsVeterinarios", "00AB12").get()).get("pacienteId"), newPatient.id);
  assert.equal((await newPatient.ref.collection("perfil").doc("foto").get()).get("imagen"), fotoPerfil);
  const officePatients = (await call(secretary.uid, "consultar")).pacientes;
  const officePatient = officePatients.find(({id}) => id === newPatient.id);
  assert.deepEqual(officePatient, {
    id: newPatient.id, especie: "Canina", nombre: "Mascota demo", estado: "activo",
    raza: "Labrador retriever", tutorClienteId: "tutor-demo", microchip: "00AB12", version: 1,
  });
  assert.ok(!JSON.stringify(officePatients).includes(fotoPerfil));
  assert.ok(!officePatients.some(({id}) => ["paciente-archivado", "paciente-ajeno"].includes(id)));
  const triagePatient = (await call(technician.uid, "consultar")).pacientes.find(({id}) => id === newPatient.id);
  assert.deepEqual(triagePatient, {id: newPatient.id, especie: "Canina", nombre: "Mascota demo", estado: "activo"});
  const patientKey = {pacienteId: newPatient.id};
  assert.deepEqual(await call(secretary.uid, "fotoPerfilPaciente", patientKey), {fotoPerfil: {imagen: fotoPerfil}});
  assert.deepEqual(await call(secretary.uid, "fotoPerfilPaciente", {pacienteId: "paciente-demo"}), {fotoPerfil: null});
  const administrative = await call(secretary.uid, "consultarPaciente", patientKey);
  assert.deepEqual(administrative, {
    paciente: {
      id: newPatient.id, nombre: "Mascota demo", especie: "Canina", raza: "Labrador retriever", sexo: "Hembra",
      color: "Dorado", fechaNacimiento: "2024-04-06", edadEstimada: "2 años", peso: 12.5, microchip: "00AB12",
      tutorClienteId: "tutor-demo", estado: "activo",
    },
    tutor: {id: "tutor-demo", nombre: "Tutor demo"},
    fotoPerfil: {imagen: fotoPerfil},
  });
  for (const read of ["consultarPaciente", "fotoPerfilPaciente"]) {
    await assert.rejects(call(technician.uid, read, patientKey), {code: "permission-denied"});
    await assert.rejects(call(secretary.uid, read, {...patientKey, businessId: foreignId}), {code: "permission-denied"});
    await assert.rejects(call(secretary.uid, read, {pacienteId: "paciente-ajeno"}), {code: "not-found"});
    await assert.rejects(call(secretary.uid, read, {pacienteId: "paciente-archivado"}), {code: "not-found"});
    await assert.rejects(call(secretary.uid, read, {pacienteId: "../paciente-nuevo"}), {code: "invalid-argument"});
  }
  await assert.rejects(getDoc(doc(secretary.clientDb, newPatient.ref.path)), {code: "permission-denied"});
  await assert.rejects(getDoc(doc(secretary.clientDb, newPatient.ref.path, "perfil", "foto")), {code: "permission-denied"});
  await assert.rejects(call(secretary.uid, "crearPaciente", {...patientData, requestId: "intento-sobre-existente",
    paciente: {...patientData.paciente, nombre: "No reemplaza al paciente"}, fotoPerfil: null}), {code: "already-exists"});
  await assert.rejects(call(secretary.uid, "editarPaciente", {...patientData, fotoPerfil: null}), {code: "permission-denied"});
  assert.equal((await newPatient.ref.get()).get("nombre"), "Mascota demo");

  const appointment = {citaId: "cita-nueva", cita: {pacienteId: "paciente-nuevo", fecha: "2099-11-29", hora: "09:45",
    motivo: "Control de prueba", profesionalUid: veterinarian.uid}};
  await assert.rejects(call(technician.uid, "agendar", appointment), {code: "permission-denied"});
  await call(secretary.uid, "agendar", appointment);
  await docPath("citasVeterinarias", "cita-nueva").update({observaciones: privateValue});
  await call(secretary.uid, "reprogramar", {...appointment, cita: {...appointment.cita, hora: "10:30", observaciones: "No reemplaza"}});
  const noShow = {citaId: "cita-ausente", cita: {...appointment.cita, hora: "09:50"}};
  const canceled = {citaId: "cita-cancelada", cita: {...appointment.cita, hora: "10:55"}};
  const pending = {citaId: "cita-pendiente", cita: {...appointment.cita, hora: "11:10", profesionalUid: ""}};
  const future = {citaId: "cita-futura", cita: {...appointment.cita, fecha: "2099-11-30"}};
  for (const item of [noShow, canceled, pending, future]) await call(secretary.uid, "agendar", item);
  await assert.rejects(call(secretary.uid, "ausente", {citaId: noShow.citaId}), {code: "failed-precondition"});
  await assert.rejects(call(secretary.uid, "presente", {citaId: future.citaId}), {code: "failed-precondition"});
  await call(secretary.uid, "cancelar", {citaId: canceled.citaId});
  assert.equal((await docPath("citasVeterinarias", canceled.citaId).get()).get("estado"), "cancelada");

  now = new Date("2099-11-29T13:27:00Z");
  await call(secretary.uid, "ausente", {citaId: noShow.citaId});
  await call(secretary.uid, "ausente", {citaId: noShow.citaId});
  assert.equal((await docPath("citasVeterinarias", noShow.citaId).get()).get("estado"), "ausente");
  assert.equal((await docPath("cuposVeterinarios", "2099-11-29_0950").get()).exists, false);
  await call(secretary.uid, "agendar", {...noShow, citaId: "cupo-reutilizado"});
  await assert.rejects(call(secretary.uid, "presente", {citaId: noShow.citaId}), {code: "failed-precondition"});
  await assert.rejects(call(secretary.uid, "presente", {citaId: canceled.citaId}), {code: "failed-precondition"});

  const arrival = {citaId: appointment.citaId, recepcion: {prioridad: "normal", pesoKg: 12, frecuenciaCardiaca: 100},
    asignacion: {box: "Box 2", tipoAtencion: "Control"}};
  await assert.rejects(call(secretary.uid, "triage", arrival), {code: "permission-denied"});
  await assert.rejects(call(technician.uid, "triage", arrival), {code: "failed-precondition"});
  await assert.rejects(call(technician.uid, "presente", {citaId: appointment.citaId}), {code: "permission-denied"});
  await call(secretary.uid, "presente", {citaId: appointment.citaId});
  await call(secretary.uid, "presente", {citaId: appointment.citaId});
  const received = await docPath("citasVeterinarias", appointment.citaId).get();
  assert.equal(received.get("estado"), "en_espera");
  assert.equal(received.get("recepcion.horaLlegada"), "10:27");
  assert.equal(received.get("recepcion.recibidaPorUid"), secretary.uid);
  assert.equal(received.get("triage"), undefined);
  assert.equal(received.get("atencionId"), undefined);
  const queue = await call(technician.uid, "consultar");
  assert.ok(queue.citas.some(({id, recepcion}) => id === appointment.citaId && recepcion.horaLlegada === "10:27"));
  assert.ok(!queue.citas.some(({id}) => [noShow.citaId, canceled.citaId, future.citaId].includes(id)));

  await call(secretary.uid, "presente", {citaId: pending.citaId});
  await assert.rejects(call(technician.uid, "triage", {...arrival, citaId: pending.citaId}), {code: "failed-precondition"});
  await assert.rejects(call(secretary.uid, "asignarProfesional", {citaId: pending.citaId, cita: {profesionalUid: technician.uid}}),
    {code: "failed-precondition"});
  await call(secretary.uid, "asignarProfesional", {citaId: pending.citaId, cita: {profesionalUid: veterinarian.uid}});
  await assert.rejects(call(technician.uid, "triage", {...arrival, asignacion: {box: "Box 1", tipoAtencion: "Control"}}),
    {code: "already-exists"});
  assert.equal((await docPath("citasVeterinarias", appointment.citaId).get()).get("triage"), undefined);
  assert.equal((await docPath("citasVeterinarias", appointment.citaId).get()).get("atencionId"), undefined);

  const {atencionId} = await call(technician.uid, "triage", arrival);
  assert.ok(atencionId);
  assert.equal((await call(technician.uid, "triage", arrival)).atencionId, atencionId);
  await assert.rejects(call(technician.uid, "triage", {...arrival, citaId: pending.citaId}), {code: "already-exists"});
  await assert.rejects(call(secretary.uid, "cancelar", {citaId: appointment.citaId}), {code: "failed-precondition"});
  await assert.rejects(call(secretary.uid, "asignarProfesional", {citaId: appointment.citaId, cita: {profesionalUid: owner.uid}}),
    {code: "failed-precondition"});
  const savedAppointment = await docPath("citasVeterinarias", "cita-nueva").get();
  assert.equal(savedAppointment.get("profesionalUid"), veterinarian.uid);
  assert.equal(savedAppointment.get("hora"), "10:30");
  assert.equal(savedAppointment.get("estado"), "en_espera");
  assert.equal(savedAppointment.get("triage.pesoKg"), 12);
  assert.equal(savedAppointment.get("atencionId"), atencionId);
  assert.equal(savedAppointment.get("recepcion.recibidaPorUid"), secretary.uid);
  assert.equal(savedAppointment.get("actualizadoPorUid"), technician.uid);
  assert.equal(savedAppointment.get("observaciones"), privateValue);
  const orderRef = docPath("atencionesVeterinarias", atencionId);
  const order = await orderRef.get();
  assert.equal(order.get("citaId"), appointment.citaId);
  assert.equal(order.get("profesionalUid"), veterinarian.uid);
  assert.equal(order.get("estado"), "en_espera");
  assert.equal(order.get("box"), "Box 2");
  assert.equal(order.get("tipoAtencion"), "Control");
  assert.ok(order.get("asignadoEn"));
  assert.equal((await docPath("reservasBoxesVeterinarios", veterinaryBoxId("box 2")).get()).get("atencionId"), atencionId);
  const startOrder = (uid) => guardarAtencionVeterinariaHandler(memberRequest(uid, businessId, {
    atencionId, operacion: "iniciar",
  }), dependencies);
  await assert.rejects(startOrder(technician.uid), {code: "permission-denied"});
  await startOrder(veterinarian.uid);
  assert.equal((await orderRef.get()).get("estado"), "en_atencion");
  assert.equal((await docPath("citasVeterinarias", appointment.citaId).get()).get("estado"), "en_atencion");

  const clientData = {cliente: {tipoCliente: "persona", rut: "11.111.111-1", nombreRazonSocial: "Cliente de prueba"}};
  await assert.rejects(call(technician.uid, "crearCliente", clientData), {code: "permission-denied"});
  await call(secretary.uid, "crearCliente", clientData);
  assert.equal((await business.collection("clientes").where("nombreRazonSocial", "==", "Cliente de prueba").get()).size, 1);
  const saleData = {clienteId: "tutor-demo", requestId: "request-venta-demo", trabajoId: "trabajo-ajeno",
    items: [{itemId: "servicio-demo", cantidad: 2, precioUnitario: 1, descuentoPct: 80}]};
  assert.deepEqual(await call(secretary.uid, "listarVentas"), {ventas: []});
  await assert.rejects(call(technician.uid, "crearVenta", saleData), {code: "permission-denied"});
  const prepared = await call(secretary.uid, "crearVenta", saleData);
  assert.equal((await call(secretary.uid, "crearVenta", saleData)).ventaId, prepared.ventaId);
  const sales = await business.collection("ventas").get();
  assert.equal(sales.size, 1, "la venta se prepara una sola vez al reintentar");
  const sale = sales.docs[0].data();
  assert.equal(sale.estado, "borrador");
  assert.equal(sale.stockAplicado, false);
  assert.equal(sale.items[0].precioUnitario, 8500);
  assert.equal(sale.trabajoId, undefined);
  assert.equal(sale.creadoPorUid, secretary.uid);

  const otherSales = [
    ["venta-otra-persona", {...sale, creadoPorUid: owner.uid}],
    ["venta-core-mismo-autor", {...sale, cotizacionId: "cotizacion-privada"}],
    ["venta-clinica-mismo-autor", sale],
  ];
  await Promise.all([
    ...otherSales.map(([ventaId, stored]) => docPath("ventas", ventaId).set({...stored, ventaId})),
    docPath("saleCreateRequests", "vet-" + "1".repeat(64)).set({
      negocioId: businessId, uidUsuario: secretary.uid, ventaId: "venta-clinica-mismo-autor",
    }),
    foreign.collection("ventas").doc(prepared.ventaId).set({...sale, negocioId: foreignId}),
  ]);
  const {ventas: officeSales} = await call(secretary.uid, "listarVentas");
  assert.deepEqual(officeSales.map(({id}) => id), [prepared.ventaId]);
  const listed = officeSales[0];
  assert.equal(listed.numero, prepared.numero);
  assert.equal(listed.estado, "borrador");
  assert.equal(listed.origen, "directa");
  assert.equal(listed.total, sale.total);
  assert.equal(listed.moneda, sale.moneda);
  assert.equal(listed.fechaVenta, sale.fechaVenta);
  assert.deepEqual(listed.clienteSnapshot, {nombreRazonSocial: "Tutor demo"});
  assert.equal(listed.items, undefined);
  const saleKey = {ventaId: prepared.ventaId};
  const {venta: officeSale} = await call(secretary.uid, "consultarVenta", saleKey);
  assert.deepEqual(officeSale.clienteSnapshot, listed.clienteSnapshot);
  assert.deepEqual(officeSale.items, [{lineaId: sale.items[0].lineaId, nombre: "Servicio demo",
    cantidad: 2, precioUnitario: 8500, totalLinea: 17000}]);
  for (const value of [listed, officeSale]) {
    assert.ok(!JSON.stringify(value).includes(privateValue));
    assert.doesNotMatch(JSON.stringify(value), /"rut"|"email"|"costo"|"inventarioSnapshot"|"creadoPorUid"/);
  }
  for (const [ventaId] of otherSales) {
    await assert.rejects(call(secretary.uid, "consultarVenta", {ventaId}), {code: "not-found"});
    await assert.rejects(call(secretary.uid, "confirmarVenta", {ventaId, requestId: "venta-ajena-confirmar"}), {code: "not-found"});
  }
  await assert.rejects(call(secretary.uid, "consultarVenta", {...saleKey, businessId: foreignId}), {code: "permission-denied"});
  await assert.rejects(call(secretary.uid, "confirmarVenta", {...saleKey, businessId: foreignId, requestId: "venta-otra-empresa"}), {code: "permission-denied"});
  await assert.rejects(call(technician.uid, "consultarVenta", saleKey), {code: "permission-denied"});
  await assert.rejects(call(technician.uid, "listarVentas"), {code: "permission-denied"});
  await assert.rejects(call(technician.uid, "confirmarVenta", {...saleKey, requestId: "confirmacion-tecnico"}), {code: "permission-denied"});
  await assert.rejects(getDoc(doc(secretary.clientDb, "negocios", businessId, "ventas", prepared.ventaId)), {code: "permission-denied"});
  const confirmation = (uid) => confirmarVentaHandler(memberRequest(uid, businessId, {
    ...saleKey, requestId: "confirmacion-venta-demo",
  }), dependencies);
  await assert.rejects(confirmation(secretary.uid), {code: "permission-denied"});
  const cashierConfirmation = () => call(secretary.uid, "confirmarVenta", {...saleKey, requestId: "confirmacion-mostrador"});
  const officeConfirmed = await cashierConfirmation();
  assert.equal(officeConfirmed.venta.estado, "confirmada");
  assert.equal(officeConfirmed.venta.origen, "directa");
  assert.equal((await cashierConfirmation()).idempotent, true);
  assert.equal((await confirmation(owner.uid)).idempotent, true);
  assert.equal((await docPath("ventas", prepared.ventaId).get()).get("confirmadoPorUid"), secretary.uid);
  const {ventas: confirmed} = await call(secretary.uid, "listarVentas");
  assert.equal(confirmed[0].estado, "confirmada");
  assert.equal(confirmed[0].stockAplicado, true);

  const newBox = {nombre: "Box Mostrador"};
  const saveBox = (uid, tenant, nombre) => guardarBoxVeterinarioHandler(memberRequest(uid, tenant, {nombre}), dependencies);
  await assert.rejects(saveBox(secretary.uid, businessId, newBox.nombre), {code: "permission-denied"});
  await assert.rejects(saveBox(veterinarian.uid, businessId, newBox.nombre), {code: "permission-denied"});
  await assert.rejects(saveBox(outsider.uid, businessId, newBox.nombre), {code: "permission-denied"});
  assert.equal((await saveBox(owner.uid, businessId, "Box Propietario")).boxId, veterinaryBoxId("box propietario"));
  assert.equal((await saveBox(outsider.uid, foreignId, "Box Administrador")).boxId, veterinaryBoxId("box administrador"));
  await assert.rejects(call(technician.uid, "agregarBox", newBox), {code: "permission-denied"});
  const {boxId} = await call(secretary.uid, "agregarBox", newBox);
  assert.equal(boxId, veterinaryBoxId("box mostrador"));
  await assert.rejects(call(secretary.uid, "agregarBox", {nombre: " BOX MOSTRADOR "}), {code: "already-exists"});

  const walkIn = {atencionId: "orden-sin-cita", atencion: {origen: "directa", pacienteId: "paciente-nuevo",
    horaLlegada: "11:10", prioridad: "normal", motivoConsulta: privateValue}};
  const emergency = {atencionId: "orden-emergencia", atencion: {
    ...walkIn.atencion, origen: "emergencia", prioridad: "urgente",
  }};
  await assert.rejects(call(technician.uid, "crearOrden", walkIn), {code: "permission-denied"});
  await assert.rejects(call(secretary.uid, "crearOrden", {...walkIn, businessId: foreignId}), {code: "permission-denied"});
  await assert.rejects(call(secretary.uid, "crearOrden", {
    ...walkIn, atencion: {...walkIn.atencion, origen: "cita"},
  }), {code: "invalid-argument"});
  assert.equal((await call(secretary.uid, "crearOrden", walkIn)).atencionId, walkIn.atencionId);
  assert.equal((await call(secretary.uid, "crearOrden", walkIn)).atencionId, walkIn.atencionId);
  assert.equal((await call(secretary.uid, "crearOrden", emergency)).atencionId, emergency.atencionId);
  const emergencyOrder = docPath("atencionesVeterinarias", emergency.atencionId);
  assert.equal((await emergencyOrder.get()).get("triage.prioridad"), "urgente");
  assert.notEqual((await emergencyOrder.get()).get("triagePendiente"), true);

  const walkInRef = docPath("atencionesVeterinarias", walkIn.atencionId);
  const assignedRead = () => getDoc(doc(veterinarian.clientDb, "negocios", businessId, "atencionesVeterinarias", walkIn.atencionId));
  const pendingOrder = await walkInRef.get();
  assert.equal(pendingOrder.get("estado"), "en_espera");
  assert.equal(pendingOrder.get("triagePendiente"), true);
  assert.ok(!pendingOrder.get("profesionalUid") && !pendingOrder.get("box"));
  assert.equal((await call(secretary.uid, "consultar")).ordenes.find(({id}) => id === walkIn.atencionId).puedeAsignar, false);
  const techQueue = await call(technician.uid, "consultar");
  assert.deepEqual(techQueue.ingresosSinCita.map(({id}) => id), [walkIn.atencionId]);
  assert.equal(techQueue.ingresosSinCita[0].recepcion.horaLlegada, "11:10");
  assert.equal(techQueue.ingresosSinCita[0].triage.prioridad, "normal");
  assert.ok(!JSON.stringify(techQueue).includes(privateValue));
  assert.ok(techQueue.profesionales.some(({uid}) => uid === veterinarian.uid));
  await assert.rejects(assignedRead(), {code: "permission-denied"});

  const assignment = {atencionId: walkIn.atencionId, atencion: {
    box: newBox.nombre, tipoAtencion: "Consulta", profesionalUid: veterinarian.uid,
  }};
  await assert.rejects(call(technician.uid, "asignarOrden", assignment), {code: "permission-denied"});
  await assert.rejects(call(secretary.uid, "asignarOrden", {...assignment, atencionId}), {code: "permission-denied"});
  await assert.rejects(call(secretary.uid, "asignarOrden", assignment), {code: "failed-precondition"});
  await assert.rejects(guardarAtencionVeterinariaHandler(memberRequest(owner.uid, businessId, {
    ...assignment, operacion: "asignarOrden",
  }), dependencies), {code: "failed-precondition"});

  const walkInTriage = {atencionId: walkIn.atencionId, asignacion: assignment.atencion, recepcion: {
    prioridad: "prioritaria", pesoKg: 12, temperaturaC: 38, observacionesTriage: privateValue,
  }};
  await assert.rejects(call(secretary.uid, "triageSinCita", walkInTriage), {code: "permission-denied"});
  await assert.rejects(call(technician.uid, "triageSinCita", {...walkInTriage, businessId: foreignId}),
    {code: "permission-denied"});
  await assert.rejects(call(technician.uid, "triageSinCita", {...walkInTriage, atencionId: emergency.atencionId}),
    {code: "failed-precondition"});
  await assert.rejects(call(technician.uid, "triageSinCita", {
    ...walkInTriage, recepcion: {...walkInTriage.recepcion, pesoKg: -1},
  }), {code: "invalid-argument"});
  await assert.rejects(call(technician.uid, "triageSinCita", {
    ...walkInTriage, asignacion: {...walkInTriage.asignacion, profesionalUid: secretary.uid},
  }), {code: "failed-precondition"});
  await assert.rejects(call(technician.uid, "triageSinCita", {
    ...walkInTriage, asignacion: {...walkInTriage.asignacion, box: "Box 1"},
  }), {code: "already-exists"});
  assert.equal((await walkInRef.get()).get("triagePendiente"), true);
  assert.equal((await docPath("reservasBoxesVeterinarios", boxId).get()).exists, false);
  assert.equal((await call(technician.uid, "triageSinCita", walkInTriage)).atencionId, walkIn.atencionId);
  assert.equal((await call(technician.uid, "triageSinCita", walkInTriage)).atencionId, walkIn.atencionId);
  await assert.rejects(call(technician.uid, "triageSinCita", {
    ...walkInTriage, recepcion: {...walkInTriage.recepcion, pesoKg: 15},
  }), {code: "already-exists"});
  const triaged = await walkInRef.get();
  assert.notEqual(triaged.get("triagePendiente"), true);
  assert.equal(triaged.get("profesionalUid"), veterinarian.uid);
  assert.equal(triaged.get("triage.pesoKg"), 12);
  assert.equal(triaged.get("triage.prioridad"), "prioritaria");
  assert.equal(triaged.get("triage.observacionesTriage"), privateValue);
  assert.equal(triaged.get("box"), "Box Mostrador");
  assert.equal((await business.collection("citasVeterinarias").where("atencionId", "==", walkIn.atencionId).get()).empty, true);
  assert.equal((await assignedRead()).exists(), true);
  assert.deepEqual((await call(technician.uid, "consultar")).ingresosSinCita ?? [], []);

  await assert.rejects(call(secretary.uid, "asignarOrden", {...assignment, atencionId: emergency.atencionId}),
    {code: "already-exists"});
  assert.ok(!(await emergencyOrder.get()).get("profesionalUid"));
  const officeState = await call(secretary.uid, "consultar");
  const officeBox = officeState.boxes.find(({id}) => id === boxId);
  assert.equal(officeBox.state, "reservado");
  assert.equal(officeBox.order.profesionalUid, veterinarian.uid);
  assert.equal(officeState.ordenes.find(({id}) => id === walkIn.atencionId).puedeAsignar, true);
  assert.equal(officeState.ordenes.find(({id}) => id === atencionId).puedeAsignar, false);
  assert.equal(officeState.citas.find(({id}) => id === appointment.citaId).atencionId, atencionId);
  assert.ok(!JSON.stringify(officeState).includes(privateValue));
  const startWalkIn = (uid) => guardarAtencionVeterinariaHandler(memberRequest(uid, businessId, {
    atencionId: walkIn.atencionId, operacion: "iniciar",
  }), dependencies);
  await assert.rejects(startWalkIn(secretary.uid), {code: "permission-denied"});
  await startWalkIn(veterinarian.uid);
  await assert.rejects(call(secretary.uid, "asignarOrden", assignment), {code: "failed-precondition"});
  assert.equal((await call(secretary.uid, "consultar")).boxes.find(({id}) => id === boxId).state, "en_uso");

  const reliefIntake = {...walkIn, atencionId: "orden-relevo"};
  const otherAppointmentId = "cita-otro-profesional";
  const appointmentTriage = {...arrival, citaId: pending.citaId, asignacion: {box: "Box Relevo Cita", tipoAtencion: "Control"}};
  const walkInRelief = {
    atencionId: reliefIntake.atencionId, recepcion: {prioridad: "normal", pesoKg: 5},
    asignacion: {box: "Box Relevo Ingreso", tipoAtencion: "Consulta", profesionalUid: owner.uid},
  };
  await call(secretary.uid, "crearOrden", reliefIntake);
  await Promise.all([
    call(secretary.uid, "agregarBox", {nombre: appointmentTriage.asignacion.box}),
    call(secretary.uid, "agregarBox", {nombre: walkInRelief.asignacion.box}),
    docPath("citasVeterinarias", otherAppointmentId).set({
      negocioId: businessId, pacienteId: "paciente-demo", profesionalUid: owner.uid, estado: "en_espera",
      fecha: "2099-11-29", hora: "11:30", recepcion: {horaLlegada: "11:32"}, motivo: privateValue,
    }),
  ]);
  assert.deepEqual(await call(veterinarian.uid, "consultarTriageVeterinario"), {habilitado: false});
  assert.ok((await call(technician.uid, "consultar")).ingresosSinCita.some(({id}) => id === reliefIntake.atencionId));
  await assert.rejects(call(veterinarian.uid, "triageVeterinario", appointmentTriage), {code: "failed-precondition"});
  await assert.rejects(call(veterinarian.uid, "triageVeterinario", walkInRelief), {code: "failed-precondition"});
  await assert.rejects(call(secretary.uid, "consultarTriageVeterinario"), {code: "permission-denied"});
  await assert.rejects(call(veterinarian.uid, "consultarTriageVeterinario", {businessId: foreignId}), {code: "permission-denied"});

  const technicianMembers = [technician.uid, invited.uid].map((uid) => db.doc(`membresias/${businessId}__${uid}`));
  await Promise.all(technicianMembers.map((ref) => ref.update({estado: "inactivo"})));
  assert.equal((await profile(technicianProfileId).get()).get("estado"), "activo");
  const reliefQueue = await call(veterinarian.uid, "consultarTriageVeterinario");
  assert.equal(reliefQueue.habilitado, true);
  assert.deepEqual(reliefQueue.citas.map(({id}) => id), [pending.citaId]);
  assert.deepEqual(reliefQueue.ingresosSinCita.map(({id}) => id), [reliefIntake.atencionId]);
  assert.deepEqual(reliefQueue.pacientes.map(({id}) => id), ["paciente-nuevo"]);
  assert.ok(!JSON.stringify(reliefQueue).includes(privateValue));
  await assert.rejects(call(veterinarian.uid, "triageVeterinario", {...appointmentTriage, citaId: otherAppointmentId}),
    {code: "permission-denied"});
  await assert.rejects(call(veterinarian.uid, "triageVeterinario", {...walkInRelief, atencionId: emergency.atencionId}),
    {code: "permission-denied"});

  await technicianMembers[0].update({estado: "activo"});
  await assert.rejects(call(veterinarian.uid, "triageVeterinario", walkInRelief), {code: "failed-precondition"});
  await profile(technicianProfileId).update({estado: "inactivo"});
  assert.equal((await call(veterinarian.uid, "consultarTriageVeterinario")).habilitado, true);
  const reliefOrder = await call(veterinarian.uid, "triageVeterinario", appointmentTriage);
  assert.equal((await call(veterinarian.uid, "triageVeterinario", appointmentTriage)).atencionId, reliefOrder.atencionId);
  assert.equal((await call(veterinarian.uid, "triageVeterinario", walkInRelief)).atencionId, reliefIntake.atencionId);
  for (const [id, box] of [[reliefOrder.atencionId, appointmentTriage.asignacion.box], [reliefIntake.atencionId, walkInRelief.asignacion.box]]) {
    const savedOrder = await docPath("atencionesVeterinarias", id).get();
    assert.equal(savedOrder.get("estado"), "en_espera");
    assert.equal(savedOrder.get("profesionalUid"), veterinarian.uid);
    assert.equal(savedOrder.get("box"), box);
    await guardarAtencionVeterinariaHandler(memberRequest(veterinarian.uid, businessId, {
      atencionId: id, operacion: "iniciar",
    }), dependencies);
  }
  const completedRelief = await call(veterinarian.uid, "consultarTriageVeterinario");
  assert.deepEqual(completedRelief.citas, []);
  assert.deepEqual(completedRelief.ingresosSinCita, []);
  console.log("VETERINARY_TRIAGE_ROUTING_OK");

  await business.update({modulosHabilitados: []});
  await assert.rejects(call(secretary.uid, "consultar"), {code: "failed-precondition"});
  await business.update({modulosHabilitados: ["veterinaria"]});
  await profile(technicianProfileId).update({estado: "inactivo"});
  await assert.rejects(call(technician.uid, "consultar"), {code: "permission-denied"});
  console.log("VETERINARY_OFFICE_SMOKE_OK");
} finally {
  await Promise.all(clients.map(deleteApp));
  await adminApp.delete();
}
