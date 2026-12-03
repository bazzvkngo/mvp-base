import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {deleteApp, initializeApp} from "firebase/app";
import {connectAuthEmulator, getAuth, signInAnonymously} from "firebase/auth";
import {connectFirestoreEmulator, doc, getDoc, getFirestore, setDoc} from "firebase/firestore";
import {addVeterinarySchedulePreset} from "../src/features/veterinary/domain/veterinaryScheduleModel.mjs";

const {GCLOUD_PROJECT: projectId, FIREBASE_AUTH_EMULATOR_HOST: authHost, FIRESTORE_EMULATOR_HOST: firestoreHost} = process.env;
if (!projectId?.startsWith("demo-") || !/^127\.0\.0\.1:\d+$/.test(authHost) || !/^127\.0\.0\.1:\d+$/.test(firestoreHost)) {
  throw new Error("Ejecuta el smoke en emuladores locales con un proyecto demo.");
}
const require = createRequire(new URL("../functions/package.json", import.meta.url));
const admin = require("firebase-admin");
const {HttpsError} = require("firebase-functions/v2/https");
const {requireOperationalBusinessAccess} = require("../functions/businessOnboarding");
const {guardarCitaVeterinariaHandler} = require("../functions/veterinaryAppointmentPersistence");
const {configurarHorariosVeterinariosHandler, consultarDisponibilidadVeterinariaHandler} =
  require("../functions/veterinarySchedule");

const adminApp = admin.initializeApp({projectId});
const app = initializeApp({projectId, apiKey: "demo-key"});
const auth = getAuth(app);
const clientDb = getFirestore(app);
connectAuthEmulator(auth, "http://" + authHost, {disableWarnings: true});
connectFirestoreEmulator(clientDb, "127.0.0.1", Number(firestoreHost.split(":")[1]));
const db = admin.firestore();
try {
  const {user} = await signInAnonymously(auth);
  const uid = user.uid;
  const businessId = "clinica-citas-" + uid;
  const business = db.doc("negocios/" + businessId);
  const membership = db.doc("membresias/" + businessId + "__" + uid);
  await Promise.all([
    business.set({estado: "activo", paisCodigo: "CL", verificacionEmpresa: {estado: "VERIFICADA"}, modulosHabilitados: ["veterinaria"]}),
    membership.set({uid, negocioId: businessId, estado: "activo", rol: "OWNER"}),
    business.collection("clientes").doc("tutor-demo").set({negocioId: businessId, estado: "activo"}),
    db.doc("negocios/otra-clinica/clientes/tutor-ajeno").set({negocioId: "otra-clinica", estado: "activo"}),
  ]);
  await Promise.all([
    business.collection("pacientesVeterinarios").doc("paciente-demo").set({negocioId: businessId, estado: "activo", tutorClienteId: "tutor-demo"}),
    db.doc("negocios/otra-clinica/pacientesVeterinarios/paciente-ajeno").set({negocioId: "otra-clinica", estado: "activo", tutorClienteId: "tutor-ajeno"}),
  ]);
  const citaId = "cita-demo";
  const cita = {pacienteId: "paciente-demo", fecha: "2099-11-12", hora: "10:30", motivo: "Control de prueba"};
  const save = (patch = {}, dependencyDb = db, requireBusinessAccess = requireOperationalBusinessAccess) => guardarCitaVeterinariaHandler({
    auth: {uid}, data: {businessId, citaId, cita, operacion: "crear", ...patch},
  }, {db: dependencyDb, HttpsError, FieldValue: admin.firestore.FieldValue, requireBusinessAccess});
  // El Core valida la empresa antes de que el handler resuelva su zona horaria.
  // Conservamos el acceso real y variamos solo el país que recibe el handler.
  const accessWithCountry = (country) => async (...args) => {
    const access = await requireOperationalBusinessAccess(...args);
    const businessData = {...access.businessSnapshot.data()};
    if (country === null) delete businessData.paisCodigo;
    else businessData.paisCodigo = country;
    return {...access, businessSnapshot: {data: () => businessData}};
  };
  const missingTimeZone = {
    code: "failed-precondition",
    message: "Configura un país con zona horaria definida para la empresa.",
  };
  const ref = doc(clientDb, "negocios", businessId, "citasVeterinarias", citaId);
  await assert.rejects(save({businessId: "otra-clinica"}), {code: "permission-denied"});
  await assert.rejects(save({cita: {...cita, pacienteId: "paciente-ajeno"}}), {code: "failed-precondition"});
  await assert.rejects(save({cita: {...cita, hora: "25:00"}}), {code: "invalid-argument"});
  await assert.rejects(setDoc(ref, {negocioId: businessId}), {code: "permission-denied"});

  for (const country of [null, "OTHER"]) {
    await assert.rejects(save({}, db, accessWithCountry(country)), missingTimeZone);
    assert.equal((await business.collection("citasVeterinarias").doc(citaId).get()).exists, false);
    assert.equal((await business.collection("cuposVeterinarios").get()).size, 0);
  }
  const competing = await Promise.allSettled([save(), save({citaId: "cita-competidora"})]);
  assert.equal(competing.filter(({status}) => status === "fulfilled").length, 1);
  assert.equal(competing.find(({status}) => status === "rejected").reason.code, "already-exists");
  const winner = competing.find(({status}) => status === "fulfilled").value.citaId;
  const winningRef = doc(clientDb, "negocios", businessId, "citasVeterinarias", winner);
  assert.deepEqual(await save({citaId: winner}), {citaId: winner});
  const original = (await getDoc(winningRef)).data();
  assert.equal(original.tutorClienteId, "tutor-demo");
  await membership.update({rol: "ADMIN"});
  await business.collection("citasVeterinarias").doc(winner).update({estado: "confirmada"});
  for (const country of [null, "OTHER"]) {
    await assert.rejects(
      save({citaId: winner, operacion: "reprogramar", cita: {...cita, hora: "11:30"}}, db, accessWithCountry(country)),
      missingTimeZone,
    );
    assert.equal((await getDoc(winningRef)).get("hora"), "10:30");
  }
  await save({citaId: winner, operacion: "reprogramar", cita: {...cita, hora: "11:30"}});
  const updated = (await getDoc(winningRef)).data();
  assert.equal(updated.hora, "11:30");
  assert.equal(updated.estado, "confirmada");
  assert.equal(updated.zonaHoraria, "America/Santiago");
  assert.ok(updated.creadoEn.isEqual(original.creadoEn));
  await assert.rejects(setDoc(winningRef, {estado: "cancelada"}, {merge: true}), {code: "permission-denied"});
  await save({citaId: "cita-liberada"});
  await save({citaId: winner, operacion: "cancelar"});
  await save({citaId: winner, operacion: "cancelar"});
  assert.equal((await getDoc(winningRef)).get("estado"), "cancelada");
  await assert.rejects(save({citaId: winner, operacion: "reprogramar"}), {code: "failed-precondition"});
  await save({citaId: "cita-reutilizada", cita: {...cita, hora: "11:30"}});
  // Change references after discovery and before the authoritative getAll.
  const changeBeforeTransaction = (change) => new Proxy(db, {
    get(target, key) {
      if (key === "runTransaction") return async (...args) => {
        await change();
        return target.runTransaction(...args);
      };
      const value = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const patientRef = business.collection("pacientesVeterinarios").doc("paciente-demo");
  await business.collection("clientes").doc("otro-tutor").set({negocioId: businessId, estado: "activo"});
  await assert.rejects(save({citaId: "tutor-cambio", cita: {...cita, hora: "12:30"}}, changeBeforeTransaction(
    () => patientRef.update({tutorClienteId: "otro-tutor"}),
  )), {code: "aborted"});
  assert.equal((await business.collection("citasVeterinarias").doc("tutor-cambio").get()).exists, false);
  assert.equal((await business.collection("cuposVeterinarios").doc(cita.fecha + "_1230").get()).exists, false);
  await patientRef.update({tutorClienteId: "tutor-demo"});
  const reusable = business.collection("citasVeterinarias").doc("cita-reutilizada");
  await assert.rejects(save({citaId: "cita-reutilizada", operacion: "reprogramar", cita: {...cita, hora: "12:30"}}, changeBeforeTransaction(
    () => reusable.update({estado: "confirmada"}),
  )), {code: "aborted"});
  assert.equal((await reusable.get()).get("hora"), "11:30");
  assert.equal((await business.collection("cuposVeterinarios").doc(cita.fecha + "_1130").get()).get("citaId"), "cita-reutilizada");

  const vetA = "profesional-horario-a";
  const vetB = "profesional-horario-b";
  const profileId = "veterinaria-test-horarios";
  await Promise.all([
    business.collection("perfilesEmpleados").doc(profileId).set({
      negocioId: businessId, estado: "activo", modulos: ["veterinaria_asignada"],
    }),
    ...[vetA, vetB].map((vetUid) => db.doc("membresias/" + businessId + "__" + vetUid).set({
      uid: vetUid, negocioId: businessId, estado: "activo", rol: "MEMBER", profileId,
    })),
  ]);
  const day = "2099-11-13";
  const booking = (hora, profesionalUid) => ({...cita, fecha: day, hora, profesionalUid});
  await save({citaId: "cita-antigua-asignada", cita: booking("11:15", vetA)});
  await save({citaId: "cita-antigua-sin-asignar", cita: booking("10:15")});
  await save({citaId: "cita-antigua-medianoche", cita: booking("23:45", vetB)});

  const scheduleDependencies = {db, HttpsError, FieldValue: admin.firestore.FieldValue, requireBusinessAccess: requireOperationalBusinessAccess};
  const config = (operacion, payload = {}, dependencyDb = db) => configurarHorariosVeterinariosHandler({
    auth: {uid}, data: {businessId, operacion, ...payload},
  }, {...scheduleDependencies, db: dependencyDb});
  const availability = (actor, profesionalUid, payload = {}) => consultarDisponibilidadVeterinariaHandler({
    auth: {uid: actor}, data: {businessId, fecha: day, profesionalUid, ...payload},
  }, scheduleDependencies);
  await assert.rejects(config("consultar"), {code: "permission-denied"});
  assert.deepEqual(await availability(uid, vetA), {configurado: false, horas: []});
  await membership.update({rol: "OWNER"});
  const weekday = (new Date(day + "T12:00:00Z").getUTCDay() + 6) % 7;
  const weekly = (...ranges) => Array.from({length: 7}, (_, index) => index === weekday ? ranges : []);
  const range = (desde, hasta) => ({desde, hasta});
  const clinic = weekly(range("08:00", "20:00"));
  await assert.rejects(config("guardarProfesional", {profesionalUid: vetA, dias: clinic}), {
    code: "failed-precondition", details: {horarioGeneral: true},
  });
  await assert.rejects(config("guardarClinica", {dias: weekly(range("09:00", "11:00"), range("10:00", "12:00"))}),
    {code: "invalid-argument"});
  await config("guardarClinica", {dias: clinic});
  assert.deepEqual(await availability(uid, vetA), {configurado: true, horas: []});
  const outsideClinic = {code: "failed-precondition", details: {horarioGeneral: true, dia: weekday}};
  await assert.rejects(config("guardarProfesional", {
    profesionalUid: vetA, dias: weekly(range("07:00", "12:00"), range("14:00", "20:30")),
  }), outsideClinic);
  const vetADays = weekly(range("08:00", "12:00"), range("14:00", "20:00"));
  const vetBDays = weekly(range("09:00", "19:00"));
  await config("guardarProfesional", {profesionalUid: vetA, dias: vetADays});
  await config("guardarProfesional", {profesionalUid: vetB, dias: vetBDays});
  const settings = await config("consultar");
  assert.deepEqual(settings.clinica, clinic);
  assert.deepEqual(settings.profesionales.find(({uid}) => uid === vetA).dias, vetADays);
  const availableA = (await availability(vetA, vetA)).horas;
  const availableB = (await availability(uid, vetB)).horas;
  assert.equal(availableA[0], "08:00");
  assert.equal(availableA.at(-1), "19:30");
  assert.equal(availableB[0], "09:00");
  assert.equal(availableB.at(-1), "18:30");
  assert.ok(["10:00", "10:30", "11:00", "11:30", "13:00", "20:00"].every((hour) => !availableA.includes(hour)));
  assert.ok(["11:00", "11:30", "13:00"].every((hour) => availableB.includes(hour)));
  assert.ok(["10:00", "10:30"].every((hour) => !availableB.includes(hour)));
  assert.deepEqual((await availability(uid, vetA, {fecha: "2099-11-14"})).horas, []);
  await assert.rejects(availability(vetA, vetB), {code: "permission-denied"});
  await assert.rejects(config("guardarProfesional", {
    profesionalUid: vetA, dias: weekly(range("10:30", "14:30")),
  }, changeBeforeTransaction(() => config("guardarClinica", {
    dias: weekly(range("08:00", "12:00"), range("14:00", "20:00")),
  }))), outsideClinic);
  assert.deepEqual((await config("consultar")).profesionales.find(({uid}) => uid === vetA).dias, vetADays);
  assert.ok(!(await availability(uid, vetB)).horas.includes("13:00"));
  await config("guardarClinica", {dias: clinic});

  for (const [id, input] of [
    ["fuera-horario-clinica", booking("20:00", vetA)],
    ["fuera-horario-veterinario", booking("12:30", vetA)],
    ["sin-veterinario", booking("09:30")],
    ["fuera-intervalo", booking("08:15", vetA)],
  ]) {
    await assert.rejects(save({citaId: id, cita: input}), (error) => ["failed-precondition", "invalid-argument"].includes(error.code));
  }
  await assert.rejects(save({citaId: "sobrepuesta-legacy", cita: booking("11:00", vetA)}), {code: "already-exists"});
  const availableTime = "09:30";
  const simultaneous = await Promise.allSettled([
    save({citaId: "horario-a-1", cita: booking(availableTime, vetA)}),
    save({citaId: "horario-a-2", cita: booking(availableTime, vetA)}),
    save({citaId: "horario-b", cita: booking(availableTime, vetB)}),
  ]);
  assert.equal(simultaneous[2].status, "fulfilled");
  assert.equal(simultaneous.slice(0, 2).filter(({status}) => status === "fulfilled").length, 1);
  assert.equal(simultaneous.slice(0, 2).find(({status}) => status === "rejected").reason.code, "already-exists");
  const bookedByA = simultaneous.slice(0, 2).find(({status}) => status === "fulfilled").value.citaId;
  assert.ok(!(await availability(uid, vetA)).horas.includes(availableTime));
  assert.ok((await availability(uid, vetA, {citaId: bookedByA})).horas.includes(availableTime));
  await save({citaId: bookedByA, operacion: "reprogramar", cita: booking("08:30", vetA)});
  assert.ok((await availability(uid, vetA)).horas.includes(availableTime));
  assert.ok(!(await availability(uid, vetB)).horas.includes(availableTime));
  await save({citaId: "horario-b", operacion: "cancelar"});
  assert.ok((await availability(uid, vetB)).horas.includes(availableTime));

  const nocturnalClinic = addVeterinarySchedulePreset(clinic, "nocturno", [weekday]);
  const nocturnalVet = addVeterinarySchedulePreset(vetADays, "nocturno", [weekday]);
  await config("guardarClinica", {dias: nocturnalClinic});
  await config("guardarProfesional", {profesionalUid: vetA, dias: nocturnalVet});
  await config("guardarProfesional", {profesionalUid: vetB, dias: addVeterinarySchedulePreset(vetBDays, "nocturno", [weekday])});
  const nextDate = "2099-11-14";
  assert.equal((await availability(uid, vetA)).horas.at(-1), "23:30");
  const nextMorning = await availability(uid, vetA, {fecha: nextDate});
  assert.equal(nextMorning.horas.length, 16);
  assert.equal(nextMorning.horas[0], "00:00");
  assert.equal(nextMorning.horas.at(-1), "07:30");
  await save({citaId: "turno-nocturno-salida", cita: booking("23:30", vetA)});
  await save({citaId: "turno-nocturno-madrugada", cita: {...booking("00:00", vetA), fecha: nextDate}});
  assert.ok(!(await availability(uid, vetA)).horas.includes("23:30"));
  assert.ok(!(await availability(uid, vetA, {fecha: nextDate})).horas.includes("00:00"));

  const secondVeterinarianMorning = await availability(uid, vetB, {fecha: nextDate});
  assert.ok(!secondVeterinarianMorning.horas.includes("00:00"));
  assert.ok(secondVeterinarianMorning.horas.includes("00:30"));
  const secondVeterinarianMidnight = {citaId: "turno-nocturno-segundo-veterinario", cita: {...booking("00:00", vetB), fecha: nextDate}};
  await assert.rejects(save(secondVeterinarianMidnight), {code: "already-exists"});
  await save({citaId: "turno-nocturno-salida", operacion: "cancelar"});
  await business.collection("citasVeterinarias").doc("cita-antigua-medianoche").update({estado: "en_espera"});
  await assert.rejects(save({citaId: "cita-antigua-medianoche", operacion: "asignarProfesional", cita: {profesionalUid: vetA}}),
    {code: "already-exists"});
  await save({citaId: "cita-antigua-medianoche", operacion: "cancelar"});
  assert.ok((await availability(uid, vetB, {fecha: nextDate})).horas.includes("00:00"));
  await save(secondVeterinarianMidnight);
  console.log("VETERINARY_CONFIGURED_SCHEDULE_SMOKE_OK");

  await business.update({modulosHabilitados: []});
  await assert.rejects(save(), {code: "failed-precondition"});
  await business.update({modulosHabilitados: ["veterinaria"]});
  await membership.update({rol: "TECNICO"});
  await assert.rejects(save(), {code: "permission-denied"});
  console.log("VETERINARY_APPOINTMENT_PERSISTENCE_SMOKE_OK");
} finally {
  await deleteApp(app);
  await adminApp.delete();
}
