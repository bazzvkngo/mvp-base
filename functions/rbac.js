"use strict";

const BUSINESS_ROLES = Object.freeze([
  "OWNER", "ADMIN", "VENTAS", "COMPRAS", "TECNICO", "FINANZAS", "MEMBER", "SECRETARIA",
]);
const ASSIGNABLE_BUSINESS_ROLES = Object.freeze([
  "ADMIN", "VENTAS", "COMPRAS", "TECNICO", "FINANZAS", "MEMBER", "SECRETARIA",
]);
// Roles con acceso a los datos operacionales del negocio. Es el valor por defecto de
// requireBusinessAccess cuando una llamada no declara `roles`. SECRETARIA no va aquí:
// un rol nuevo no hereda acceso por omisión; cada callable que lo admita debe listarlo.
const ROLES_CON_ACCESO_A_DATOS_DEL_NEGOCIO = Object.freeze([
  "OWNER", "ADMIN", "VENTAS", "COMPRAS", "TECNICO", "FINANZAS", "MEMBER",
]);
const BUSINESS_MODULES = Object.freeze([
  "reportes", "trabajos", "inventario", "clientes", "cotizaciones", "ventas",
  "proveedores", "ordenes_compra", "recepciones", "compras", "empresa", "empleados",
  "veterinaria_asignada", "veterinaria_recepcion", "veterinaria_triage",
]);
const OWNER_ROLES = Object.freeze(["OWNER"]);
const BUSINESS_MANAGEMENT_ROLES = Object.freeze(["OWNER", "ADMIN"]);
const SALES_WRITE_ROLES = Object.freeze(["OWNER", "ADMIN", "VENTAS"]);
const PURCHASE_WRITE_ROLES = Object.freeze(["OWNER", "ADMIN", "COMPRAS"]);
const INVENTORY_WRITE_ROLES = PURCHASE_WRITE_ROLES;
const WORK_MANAGEMENT_ROLES = BUSINESS_MANAGEMENT_ROLES;
const WORK_OPERATION_ROLES = Object.freeze(["OWNER", "ADMIN", "TECNICO", "MEMBER"]);
const FINANCE_WRITE_ROLES = Object.freeze(["OWNER", "ADMIN", "FINANZAS"]);
// SPEC 042: el balance (ingresos, resultado y margen) es solo de OWNER y FINANZAS. ADMIN sigue
// escribiendo finanzas (FINANCE_WRITE_ROLES), pero ya no lee el balance. Debe coincidir con los
// roles que tienen `profitability.read` en src/domain/rbac.mjs (lo verifica scripts/rbac-smoke.mjs).
const BALANCE_READ_ROLES = Object.freeze(["OWNER", "FINANZAS"]);

module.exports = {
  ASSIGNABLE_BUSINESS_ROLES,
  BALANCE_READ_ROLES,
  BUSINESS_MANAGEMENT_ROLES,
  BUSINESS_MODULES,
  BUSINESS_ROLES,
  FINANCE_WRITE_ROLES,
  INVENTORY_WRITE_ROLES,
  OWNER_ROLES,
  PURCHASE_WRITE_ROLES,
  ROLES_CON_ACCESO_A_DATOS_DEL_NEGOCIO,
  SALES_WRITE_ROLES,
  WORK_MANAGEMENT_ROLES,
  WORK_OPERATION_ROLES,
};
