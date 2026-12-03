"use strict";

const {createHash} = require("node:crypto");
const {validateActorSnapshot, validateBusinessSnapshot} = require("./businessMemberships");
const {assertBusinessCanOperate} = require("./businessOperations");
const {resolveBaseTaxSettings} = require("./businessJurisdiction");
const {assertBusinessModuleEnabled} = require("./moduleAccess");

const VETERINARY_PROFILES = Object.freeze([
  {
    id: "vet_preset_secretaria",
    nombre: "Recepción veterinaria",
    nombreAnterior: "Secretaría",
    descripcion: "Registra pacientes y tutores, organiza la agenda, consulta boxes y confirma ventas de atenciones y ventas directas propias.",
    modulo: "veterinaria_recepcion",
  },
  {
    id: "vet_preset_tecnico",
    nombre: "Técnico veterinario",
    descripcion: "Registra llegadas y triage y consulta la disponibilidad de boxes.",
    modulo: "veterinaria_triage",
  },
]);

// Mismo índice de nombres que usan los perfiles de Empleados.
const normalizedName = (name) => String(name || "").trim().replace(/\s+/g, " ").toLocaleLowerCase("es");
const profileNameKey = (name) => createHash("sha256").update(normalizedName(name)).digest("hex");

function candidateName(preset, nameIndex) {
  const nameQualifier = nameIndex > 1 ? `perfil de clínica ${nameIndex}` : "perfil de clínica";
  return nameIndex ? `${preset.nombre} (${nameQualifier})` : preset.nombre;
}

function profileCandidate(businessRef, preset, idIndex = 0, nameIndex = 0) {
  const name = candidateName(preset, nameIndex);
  const id = idIndex ? `${preset.id}_${idIndex + 1}` : preset.id;
  return {
    preset,
    idIndex,
    nameIndex,
    name,
    profileRef: businessRef.collection("perfilesEmpleados").doc(id),
    nameRef: businessRef.collection("perfilesEmpleadosNombres").doc(profileNameKey(name)),
  };
}

function hasExactAccess(snapshot, businessId, preset) {
  const profile = snapshot?.data();
  return Boolean(profile?.negocioId === businessId && profile.estado === "activo" &&
    Array.isArray(profile.modulos) && profile.modulos.length === 1 && profile.modulos[0] === preset.modulo);
}

function preparedProfile(id, businessId, preset, name, predefined) {
  return {
    id,
    negocioId: businessId,
    nombre: name,
    descripcion: preset.descripcion,
    modulos: [preset.modulo],
    estado: "activo",
    predefinido: predefined,
  };
}

// Conserva el ID si el nombre anterior ya estaba asignado a un perfil exclusivo de Recepción.
async function planReceptionRename(transaction, businessRef, candidate, defaultProfile, defaultReservation, legacyReservation) {
  const {preset} = candidate;
  const businessId = businessRef.id;
  const nameIndex = businessRef.collection("perfilesEmpleadosNombres");
  const defaultName = String(defaultProfile.get("nombre") ?? "");
  const generatedLegacyName = /^secretaría \(perfil de clínica(?: \d+)?\)$/.test(normalizedName(defaultName));
  const formerName = generatedLegacyName ? defaultName : preset.nombreAnterior;
  const formerReservation = generatedLegacyName ? await transaction.get(nameIndex.doc(profileNameKey(formerName))) : legacyReservation;
  const formerId = formerReservation.get("negocioId") === businessId ? formerReservation.get("profileId") : null;
  let legacy = generatedLegacyName || formerId === defaultProfile.id ? defaultProfile : null;
  if (!legacy && typeof formerId === "string" && /^[a-zA-Z0-9_-]{1,160}$/.test(formerId)) {
    legacy = await transaction.get(defaultProfile.ref.parent.doc(formerId));
  }
  if (!hasExactAccess(legacy, businessId, preset) || normalizedName(legacy.get("nombre")) !== normalizedName(formerName)) return null;

  let name = candidate.name;
  let reservation = defaultReservation;
  for (let index = 1; reservation.exists &&
      (reservation.get("negocioId") !== businessId || reservation.get("profileId") !== legacy.id); index += 1) {
    name = candidateName(preset, index);
    reservation = await transaction.get(nameIndex.doc(profileNameKey(name)));
  }
  return {
    renameRef: legacy.ref,
    nameRef: reservation.exists ? null : reservation.ref,
    formerNameRef: formerId === legacy.id ? formerReservation.ref : null,
    result: preparedProfile(legacy.id, businessId, preset, name, legacy.id.startsWith(preset.id)),
  };
}

async function prepararPerfilesVeterinariaHandler(request, {db, HttpsError, FieldValue, requireBusinessAccess}) {
  const context = await requireBusinessAccess(request, {db, HttpsError}, {
    roles: ["OWNER", "ADMIN"],
    moduleId: "empleados",
    requiresVerifiedBusiness: true,
    requiredVerticalModule: "veterinaria",
  });
  const {businessRef, membershipRef, businessId, uid} = context;
  const userRef = db.collection("usuarios").doc(uid);
  const taxRef = businessRef.collection("configuracion").doc("impuestos");
  const defaults = VETERINARY_PROFILES.map((preset) => profileCandidate(businessRef, preset));
  const [reception] = defaults;
  const legacyNameRef = reception.nameRef.parent.doc(profileNameKey(reception.preset.nombreAnterior));

  return db.runTransaction(async (transaction) => {
    const [business, actor, user, tax, legacyReservation, ...initialSnapshots] = await transaction.getAll(
      businessRef, membershipRef, userRef, taxRef, legacyNameRef,
      ...defaults.flatMap(({profileRef, nameRef}) => [profileRef, nameRef]),
    );
    validateBusinessSnapshot(business, HttpsError);
    validateActorSnapshot(actor, context, HttpsError);
    if (user.data()?.estadoPlataforma === "suspendido") {
      throw new HttpsError("permission-denied", "La cuenta de usuario está suspendida por la plataforma.");
    }
    assertBusinessModuleEnabled(business, "veterinaria", HttpsError);
    assertBusinessCanOperate(business.data(), resolveBaseTaxSettings(business.data(), tax.data()), HttpsError);

    const plans = new Map();
    const receptionRename = await planReceptionRename(transaction, businessRef, reception, initialSnapshots[0], initialSnapshots[1], legacyReservation);
    if (receptionRename) plans.set(reception.preset.id, receptionRename);
    let pending = receptionRename ? defaults.slice(1) : defaults;
    let snapshots = receptionRename ? initialSnapshots.slice(2) : initialSnapshots;

    // Solo hacen falta lecturas adicionales si ya se reservó algún nombre.
    while (pending.length) {
      const entries = pending.map((candidate, index) => ({
        ...candidate,
        profile: snapshots[index * 2],
        reservation: snapshots[index * 2 + 1],
      }));
      const legacyRefs = [...new Set(entries.flatMap(({preset, profile, reservation}) => {
        const existing = reservation.data();
        const id = existing?.profileId;
        return !hasExactAccess(profile, businessId, preset) && existing?.negocioId === businessId &&
          typeof id === "string" && /^[a-zA-Z0-9_-]{1,160}$/.test(id) && id !== profile.id ? [id] : [];
      }))];
      const legacyProfiles = new Map(legacyRefs.length ?
        (await transaction.getAll(...legacyRefs.map((id) => businessRef.collection("perfilesEmpleados").doc(id))))
          .map((snapshot) => [snapshot.id, snapshot]) : []);

      pending = [];
      for (const entry of entries) {
        const {preset, profile, reservation, name, profileRef, nameRef, idIndex, nameIndex} = entry;
        if (hasExactAccess(profile, businessId, preset)) {
          plans.set(preset.id, {result: preparedProfile(profile.id, businessId, preset, profile.data().nombre, true)});
          continue;
        }
        const legacy = legacyProfiles.get(reservation.data()?.profileId);
        if (hasExactAccess(legacy, businessId, preset) && normalizedName(legacy.data().nombre) === normalizedName(name)) {
          plans.set(preset.id, {result: preparedProfile(legacy.id, businessId, preset, legacy.data().nombre, false)});
          continue;
        }
        if (!profile.exists && !reservation.exists) {
          plans.set(preset.id, {profileRef, nameRef, result: preparedProfile(profile.id, businessId, preset, name, true)});
          continue;
        }
        pending.push(profileCandidate(businessRef, preset, idIndex + Number(profile.exists), nameIndex + Number(reservation.exists)));
      }
      if (pending.length) snapshots = await transaction.getAll(...pending.flatMap(({profileRef, nameRef}) => [profileRef, nameRef]));
    }

    const now = FieldValue.serverTimestamp();
    const profiles = VETERINARY_PROFILES.map(({id}) => {
      const {profileRef, renameRef, nameRef, formerNameRef, result} = plans.get(id);
      if (profileRef) {
        transaction.create(profileRef, {
          negocioId: businessId,
          nombre: result.nombre,
          descripcion: result.descripcion,
          modulos: result.modulos,
          estado: result.estado,
          creadoPorUid: uid,
          actualizadoPorUid: uid,
          creadoEn: now,
          actualizadoEn: now,
        });
      }
      if (renameRef) transaction.update(renameRef, {nombre: result.nombre, actualizadoPorUid: uid, actualizadoEn: now});
      if (nameRef) transaction.create(nameRef, {negocioId: businessId, profileId: result.id});
      if (formerNameRef) transaction.delete(formerNameRef);
      return result;
    });
    return {perfiles: profiles};
  });
}

module.exports = {prepararPerfilesVeterinariaHandler};
