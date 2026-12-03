import assert from "node:assert/strict";
import {createHash, randomUUID} from "node:crypto";
import {createRequire} from "node:module";
import {deleteApp, initializeApp} from "firebase/app";
import {connectFirestoreEmulator, doc, getDoc, getFirestore} from "firebase/firestore";

const {GCLOUD_PROJECT: projectId, FIRESTORE_EMULATOR_HOST: dbHost} = process.env;
if (!projectId?.startsWith("demo-") || !/^127\.0\.0\.1:\d+$/.test(dbHost)) {
  throw new Error("Ejecuta el smoke con un proyecto demo en el emulador local.");
}
const require = createRequire(new URL("../functions/package.json", import.meta.url));
const admin = require("firebase-admin");
const {HttpsError} = require("firebase-functions/v2/https");
const {requireOperationalBusinessAccess} = require("../functions/businessOnboarding");
const {
  consultarAgendaPublicaVeterinariaHandler: list,
  gestionarAgendaPublicaVeterinariaHandler: manage,
  solicitarCitaVeterinariaPublicaHandler: submit,
} = require("../functions/veterinaryPublicBooking");
const app = admin.initializeApp({projectId});
const db = admin.firestore();
const anonymousApp = initializeApp({projectId, apiKey: "demo-key"});
const anonymousDb = getFirestore(anonymousApp);
connectFirestoreEmulator(anonymousDb, "127.0.0.1", Number(dbHost.split(":")[1]));
const dependencies = {db, HttpsError, FieldValue: admin.firestore.FieldValue,
  requireBusinessAccess: requireOperationalBusinessAccess, now: () => new Date("2099-11-29T10:45:00Z")};
const suffix = randomUUID();
const businessId = "agenda-" + suffix;
const otherId = "otra-" + suffix;
const clinic = db.collection("negocios").doc(businessId);
const other = db.collection("negocios").doc(otherId);
const business = {estado: "activo", paisCodigo: "CL", modulosHabilitados: ["veterinaria"],
  nombreComercial: "Clínica ficticia", verificacionEmpresa: {estado: "VERIFICADA"}};
const staff = (uid, operacion, options = {}, target = businessId) =>
  manage({auth: {uid}, data: {businessId: target, operacion, ...options}}, dependencies);
const guest = (handler, data) => handler({rawRequest: {ip: "127.0.0.1"}, data}, dependencies);
const member = (uid, rol, profileId, tenant = businessId) => db.doc("membresias/" + tenant + "__" + uid)
    .set({negocioId: tenant, uid, rol, estado: "activo", ...(profileId ? {profileId} : {})});
const profile = (id, module) => clinic.collection("perfilesEmpleados").doc(id)
    .set({estado: "activo", negocioId: businessId, modulos: [module]});
const hours = (desde, hasta) => Array.from({length: 7}, () => ({franjas: [{desde, hasta}]}));
const professional = (uid, nombre, desde, hasta) => Promise.all([
  member(uid, "MEMBER", "vet"),
  db.doc("usuarios/" + uid).set({nombres: nombre}),
  clinic.collection("horariosVeterinarios").doc(uid).set({negocioId: businessId, profesionalUid: uid, dias: hours(desde, hasta)}),
]);
const fecha = "2099-11-29";
const contact = {nombreTutor: "Tutora ficticia", nombreMascota: "Mascota ficticia", correo: "tutora@example.test", motivo: "Control"};

try {
  await Promise.all([
    clinic.set(business), other.set({...business, nombreComercial: "Otra clínica"}),
    member("owner", "OWNER"), member("admin", "ADMIN"), member("secretary", "MEMBER", "secretaria"), member("tech", "MEMBER", "triage"),
    member("other-owner", "OWNER", undefined, otherId),
    profile("vet", "veterinaria_asignada"), profile("secretaria", "veterinaria_recepcion"), profile("triage", "veterinaria_triage"),
    clinic.collection("configuracion").doc("veterinariaHorarios").set({negocioId: businessId, dias: hours("08:00", "12:00")}),
    clinic.collection("clientes").doc("tutor").set({negocioId: businessId, estado: "activo", nombreRazonSocial: "Tutora ficticia"}),
    clinic.collection("pacientesVeterinarios").doc("mascota").set({
      negocioId: businessId, estado: "activo", tutorClienteId: "tutor", nombre: "Mascota ficticia",
    }),
    clinic.collection("citasVeterinarias").doc("ocupada").set({
      negocioId: businessId, fecha, hora: "08:00", profesionalUid: "vet-a", estado: "agendada",
    }),
    other.collection("citasVeterinarias").doc("ajena").set({
      negocioId: otherId, fecha, hora: "08:30", profesionalUid: "vet-a", estado: "agendada",
    }),
    professional("vet-a", "Veterinaria Uno", "07:00", "09:00"),
    professional("vet-b", "Veterinario Dos", "09:30", "11:00"),
    professional("vet-off", "Cuenta suspendida", "08:00", "12:00"),
  ]);
  await db.doc("usuarios/vet-off").update({estadoPlataforma: "suspendido"});
  assert.equal((await staff("owner", "consultar")).activo, false);
  await assert.rejects(staff("secretary", "activar"), {code: "permission-denied"});
  await assert.rejects(staff("admin", "activar"), {code: "permission-denied"});
  await assert.rejects(staff("tech", "consultar"), {code: "permission-denied"});
  await assert.rejects(staff("vet-a", "consultar"), {code: "permission-denied"});
  await assert.rejects(guest(list, {token: "0".repeat(32)}), {code: "not-found"});
  await staff("owner", "activar");
  const settings = await staff("secretary", "consultar");
  assert.equal(settings.activo, true);
  assert.equal(settings.puedeConfigurar, false);
  const {token} = settings;
  const schedule = await guest(list, {token, fecha});
  assert.equal(schedule.hoy, fecha);
  assert.equal(schedule.clinica, business.nombreComercial);
  const byName = new Map(schedule.profesionales.map((item) => [item.nombre, item]));
  assert.deepEqual(byName.get("Veterinaria Uno").horas, ["08:30"]);
  assert.deepEqual(byName.get("Veterinario Dos").horas, ["09:30", "10:00", "10:30"]);
  assert.equal(byName.has("Cuenta suspendida"), false);
  assert.ok(!JSON.stringify(schedule).includes("vet-a") && !JSON.stringify(schedule).includes(businessId));
  const request = {...contact, token, fecha, hora: "08:30", opcion: byName.get("Veterinaria Uno").opcion, requestId: randomUUID()};
  for (const hora of ["07:30", "08:00", "09:30"]) {
    await assert.rejects(guest(submit, {...request, requestId: randomUUID(), hora}), (error) =>
      ["invalid-argument", "failed-precondition", "already-exists"].includes(error.code));
  }
  await assert.rejects(guest(submit, {...request, correo: ""}), {code: "invalid-argument"});
  await assert.rejects(guest(submit, {...request, opcion: "0".repeat(64)}), {code: "failed-precondition"});
  assert.deepEqual(await guest(submit, request), {recibida: true});
  assert.deepEqual(await guest(submit, request), {recibida: true});
  await assert.rejects(guest(submit, {...request, nombreMascota: "Cambio"}), {code: "already-exists"});
  const second = {...request, requestId: randomUUID()};
  await guest(submit, second);
  const reviews = await staff("secretary", "consultar");
  assert.deepEqual(new Set(reviews.solicitudes.map(({id}) => id)), new Set([request.requestId, second.requestId]));
  assert.ok(reviews.solicitudes.every(({correo}) => correo === contact.correo));
  assert.equal((await clinic.collection("citasVeterinarias").get()).size, 1);
  const tokenHash = createHash("sha256").update(token).digest("hex");
  await assert.rejects(getDoc(doc(anonymousDb, "enlacesAgendaPublicaVeterinaria", tokenHash)), {code: "permission-denied"});
  await assert.rejects(getDoc(doc(anonymousDb, "negocios", businessId, "solicitudesAgendaVeterinaria", request.requestId)),
    {code: "permission-denied"});
  await assert.rejects(staff("other-owner", "confirmar", {solicitudId: request.requestId, pacienteId: "mascota"}, otherId), {code: "not-found"});
  const approvals = await Promise.allSettled([request, second].map(({requestId}) =>
    staff("secretary", "confirmar", {solicitudId: requestId, pacienteId: "mascota"})));
  assert.equal(approvals.filter(({status}) => status === "fulfilled").length, 1);
  assert.equal(approvals.find(({status}) => status === "rejected").reason.code, "already-exists");
  const winner = [request, second][approvals.findIndex(({status}) => status === "fulfilled")];
  const loser = winner === request ? second : request;
  const citaId = "publica-" + winner.requestId;
  const saved = (await clinic.collection("citasVeterinarias").doc(citaId).get()).data();
  assert.equal(saved.profesionalUid, "vet-a");
  assert.equal(saved.pacienteId, "mascota");
  assert.equal(saved.hora, "08:30");
  assert.equal(saved.creadoPorUid, "secretary");
  assert.equal((await clinic.collection("cuposVeterinarios").doc(saved.cupoId).get()).get("citaId"), citaId);
  assert.deepEqual(await staff("owner", "confirmar", {solicitudId: winner.requestId, pacienteId: "mascota"}), {citaId});
  await staff("secretary", "rechazar", {solicitudId: loser.requestId});
  assert.deepEqual((await staff("secretary", "consultar")).solicitudes, []);
  const counter = clinic.collection("agendaPublicaVeterinaria").doc("pendientes");
  assert.equal((await counter.get()).get("cantidad"), 0);
  assert.ok(!(await guest(list, {token, fecha})).profesionales.some(({nombre}) => nombre === "Veterinaria Uno"));

  const pending = clinic.collection("solicitudesAgendaVeterinaria");
  const existing = Array.from({length: 99}, () => randomUUID());
  const legacy = db.batch();
  legacy.delete(counter);
  existing.forEach((id, index) => legacy.set(pending.doc(id), {
    negocioId: businessId, estado: "pendiente", creadoEn: admin.firestore.Timestamp.fromMillis(index + 1),
    fecha: index ? fecha : "2099-12-01", hora: "09:30", ...contact,
  }));
  await legacy.commit();
  const nearLimit = [1, 2].map((index) => ({
    ...request, hora: "10:00", opcion: byName.get("Veterinario Dos").opcion,
    correo: `tutor-${index}@example.test`, requestId: randomUUID(),
  }));
  const withoutIp = (data) => submit({data}, dependencies);
  const results = await Promise.allSettled(nearLimit.map(withoutIp));
  assert.equal(results.filter(({status}) => status === "fulfilled").length, 1);
  assert.equal(results.find(({status}) => status === "rejected").reason.code, "resource-exhausted");
  const inbox = (await staff("secretary", "consultar")).solicitudes;
  assert.equal(inbox.length, 100);
  assert.deepEqual(inbox.slice(0, 99).map(({id}) => id), existing);
  const accepted = nearLimit[results.findIndex(({status}) => status === "fulfilled")];
  const blocked = nearLimit.find((item) => item !== accepted);
  await withoutIp(accepted);
  assert.equal((await counter.get()).get("cantidad"), 100);
  await staff("secretary", "rechazar", {solicitudId: accepted.requestId});
  await staff("secretary", "rechazar", {solicitudId: accepted.requestId});
  await withoutIp(blocked);
  assert.equal((await counter.get()).get("cantidad"), 100);
  const rate = clinic.collection("limitesAgendaVeterinaria");
  for (const item of nearLimit) {
    const key = createHash("sha256").update("contacto:" + item.correo).digest("hex");
    assert.equal((await rate.doc(key).get()).get("cantidad"), 1);
  }
  await staff("secretary", "rechazar", {solicitudId: blocked.requestId});

  const changedRequest = {...contact, token, fecha, hora: "09:30", opcion: byName.get("Veterinario Dos").opcion, requestId: randomUUID()};
  await guest(submit, changedRequest);
  await clinic.collection("horariosVeterinarios").doc("vet-b").update({dias: hours("10:00", "11:00")});
  await assert.rejects(staff("secretary", "confirmar", {solicitudId: changedRequest.requestId, pacienteId: "mascota"}),
    {code: "failed-precondition"});
  await staff("owner", "pausar");
  await assert.rejects(guest(list, {token, fecha}), {code: "not-found"});
  await assert.rejects(guest(submit, {...request, requestId: randomUUID()}), {code: "not-found"});
  await staff("owner", "activar");
  assert.equal((await staff("owner", "consultar")).token, token);
  await clinic.update({modulosHabilitados: []});
  await assert.rejects(guest(list, {token, fecha}), {code: "not-found"});
  console.log("VETERINARY_PUBLIC_BOOKING_SMOKE_OK");
} finally {
  await Promise.all([deleteApp(anonymousApp), app.delete()]);
}
