import {
  ASSIGNABLE_BUSINESS_ROLES,
  BUSINESS_MODULES,
  BUSINESS_ROLES,
  BUSINESS_ROLE_LABELS,
  VETERINARY_PROFILE_MODULES,
} from "./rbac.mjs";

export const BUSINESS_MEMBER_ROLES = BUSINESS_ROLES;
export const MANAGEABLE_BUSINESS_MEMBER_ROLES = ASSIGNABLE_BUSINESS_ROLES;
export const BUSINESS_MEMBER_STATUSES = Object.freeze(["activo", "inactivo"]);

export const BUSINESS_MEMBER_ROLE_LABELS = BUSINESS_ROLE_LABELS;

export const BUSINESS_MEMBER_STATUS_LABELS = Object.freeze({
  activo: "Activo",
  inactivo: "Inactivo",
});

export const VETERINARY_EMPLOYEE_PRESETS = Object.freeze([
  Object.freeze({
    nombre: "Veterinario",
    descripcion: "Atiende sus casos asignados, emite recetas y consulta las fichas y citas de sus pacientes.",
    modulos: Object.freeze([VETERINARY_PROFILE_MODULES.asignado]),
  }),
  Object.freeze({
    nombre: "Recepción veterinaria",
    descripcion: "Registra pacientes y tutores, consulta boxes, organiza la agenda y confirma ventas de atenciones y ventas directas propias.",
    modulos: Object.freeze([VETERINARY_PROFILE_MODULES.secretaria]),
  }),
  Object.freeze({
    nombre: "Técnico veterinario",
    descripcion: "Registra la recepción y los datos de triage y consulta la disponibilidad de boxes.",
    modulos: Object.freeze([VETERINARY_PROFILE_MODULES.tecnico]),
  }),
]);

function safeText(value) {
  return String(value || "").trim();
}

export function canReadBusinessMembers(role) {
  return BUSINESS_MEMBER_ROLES.includes(safeText(role).toUpperCase());
}

export function canManageBusinessMembers(role) {
  return ["OWNER", "ADMIN"].includes(safeText(role).toUpperCase());
}

export function getEmployeeProfileModules(enabledModules = []) {
  return enabledModules.includes("veterinaria")
    ? BUSINESS_MODULES
    : BUSINESS_MODULES.filter((moduleId) => !Object.values(VETERINARY_PROFILE_MODULES).includes(moduleId));
}

export function getEmployeePresetStatus(profiles, preset) {
  const normalizedName = (value) => safeText(value).replace(/\s+/g, " ").toLocaleLowerCase("es");
  const profile = profiles.find((item) => normalizedName(item.nombre) === normalizedName(preset.nombre));
  if (!profile) return "disponible";
  return profile.modulos?.length === preset.modulos.length && preset.modulos.every((moduleId) => profile.modulos.includes(moduleId))
    ? "creado"
    : "nombre_ocupado";
}

export function adaptBusinessMember(raw = {}) {
  const role = safeText(raw.rol).toUpperCase();
  const status = safeText(raw.estado).toLowerCase();
  const storedName = safeText(raw.nombre);
  return {
    uid: safeText(raw.uid),
    nombre: storedName && storedName !== "Sin nombre registrado"
      ? storedName
      : "Nombre no informado",
    correo: safeText(raw.correo) || "Sin correo disponible",
    rol: BUSINESS_MEMBER_ROLES.includes(role) ? role : "MEMBER",
    profileId: safeText(raw.profileId),
    perfilNombre: safeText(raw.perfilNombre),
    estado: BUSINESS_MEMBER_STATUSES.includes(status) ? status : "inactivo",
    fechaIncorporacion: safeText(raw.fechaIncorporacion) || null,
  };
}

export function businessMemberProfileLabel(member = {}) {
  return safeText(member.perfilNombre) ||
    BUSINESS_MEMBER_ROLE_LABELS[member.rol] || "Colaborador";
}

export function normalizeBusinessMemberEmail(value) {
  return safeText(value).toLowerCase();
}

export function isValidBusinessMemberEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeBusinessMemberEmail(value));
}
