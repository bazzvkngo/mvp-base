import {httpsCallable} from "firebase/functions";
import {getFirebaseFunctions} from "../../../firebase/firebaseConfig";
import {assertClientWriteAllowed} from "../../../config/firebaseEnvironment.mjs";

async function call(name, data) {
  const result = await httpsCallable(getFirebaseFunctions(), name)(data);
  return result.data;
}

export function loadPublicVeterinarySlots(token, fecha) {
  return call("consultarAgendaPublicaVeterinaria", {token, ...(fecha ? {fecha} : {})});
}

export function requestPublicVeterinaryAppointment(token, data) {
  assertClientWriteAllowed("solicitar hora veterinaria");
  return call("solicitarCitaVeterinariaPublica", {...data, token});
}

export function manageVeterinaryBooking(businessId, operacion, data = {}) {
  if (operacion !== "consultar") assertClientWriteAllowed("gestionar la agenda pública veterinaria");
  return call("gestionarAgendaPublicaVeterinaria", {...data, businessId, operacion});
}

export function publicVeterinaryBookingError(error, fallback) {
  const code = String(error?.code || "").replace(/^functions\//, "");
  return ["aborted", "already-exists", "failed-precondition", "invalid-argument", "not-found",
    "permission-denied", "resource-exhausted"].includes(code) ? error.message || fallback : fallback;
}
