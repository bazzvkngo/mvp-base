// Los roles actuales no cambian: compara la matriz rol × capacidad y rol × callable/operación contra una foto tomada del código
// ANTES de la etapa 3b (scripts/fixtures/taller-gate-matrix.golden.json). SECRETARIA puede ganar acceso solo en las capacidades
// nuevas; en todo lo demás (y para los otros siete roles) la matriz debe quedar idéntica.
// Regenerar la foto (solo con autorización, cuando un cambio de roles sea intencional): node scripts/taller-roles-unchanged-smoke.mjs --write
import assert from "node:assert/strict";
import {readFileSync, writeFileSync} from "node:fs";
import {createRequire} from "node:module";
import {collectCallableGates} from "./lib/callable-gates.mjs";

const require = createRequire(new URL("../functions/package.json", import.meta.url));
const {BUSINESS_ROLES} = require("../functions/rbac.js");
const {hasTallerCapability} = require("../functions/tallerAccess.js");

const GOLDEN_URL = new URL("./fixtures/taller-gate-matrix.golden.json", import.meta.url);
// Capacidades que existían antes de la etapa 3b. Las nuevas (intake_create, intake, deliver) no entran en la foto.
const OLD_CAPABILITIES = ["read", "operate", "create", "approve", "manage", "costs", "inexistente"];
const NEW_CAPABILITIES = new Set(["intake_create", "intake", "deliver"]);
const SHAPES = {
  sinPerfil: {},
  perfilConTaller: {profileId: "perfil-1", modules: ["taller"]},
  perfilSinTaller: {profileId: "perfil-1", modules: ["inventario"]},
};

function capabilityMatrix() {
  const matrix = {};
  for (const role of BUSINESS_ROLES) {
    for (const [shape, extra] of Object.entries(SHAPES)) {
      for (const capability of OLD_CAPABILITIES) {
        matrix[`${role}|${shape}|${capability}`] = hasTallerCapability({rol: role, ...extra}, capability);
      }
    }
  }
  return matrix;
}

const {gated, ungated} = await collectCallableGates();
function gateMatrix() {
  const matrix = {};
  for (const [key, gate] of Object.entries(gated)) {
    matrix[key] = {
      capability: gate.capability, verified: gate.verified, module: gate.module,
      roles: Object.fromEntries(BUSINESS_ROLES.map((role) => [role, gate.roles.includes(role)])),
    };
  }
  return {gates: matrix, ungated: Object.keys(ungated).sort()};
}

const current = {capacidades: capabilityMatrix(), ...gateMatrix()};
if (process.argv.includes("--write")) {
  writeFileSync(GOLDEN_URL, `${JSON.stringify(current, null, 1)}\n`);
  console.log(`Foto escrita: ${Object.keys(current.capacidades).length} capacidades, ${Object.keys(current.gates).length} compuertas`);
  process.exit(0);
}
const golden = JSON.parse(readFileSync(GOLDEN_URL, "utf8"));

// 1) Capacidades existentes: idénticas para todos los roles (SECRETARIA incluida: sigue en false).
assert.deepEqual(current.capacidades, golden.capacidades, "hasTallerCapability cambió para una capacidad existente");

// 2) Compuertas: mismas claves, mismos roles (SECRETARIA aparte), mismo negocio verificado y módulo vertical.
assert.deepEqual(Object.keys(current.gates).sort(), Object.keys(golden.gates).sort(), "cambió el conjunto de callables/operaciones con compuerta");
assert.deepEqual(current.ungated, golden.ungated, "cambió el conjunto de callables sin compuerta");
for (const [key, before] of Object.entries(golden.gates)) {
  const now = current.gates[key];
  assert.equal(now.verified, before.verified, `${key}: cambió la exigencia de negocio verificado`);
  assert.equal(now.module, before.module, `${key}: cambió el módulo vertical exigido`);
  assert.ok(now.capability === before.capability || NEW_CAPABILITIES.has(now.capability),
    `${key}: la capacidad pasó de ${before.capability} a ${now.capability}, que no es una de las nuevas`);
  for (const role of BUSINESS_ROLES.filter((item) => item !== "SECRETARIA")) {
    assert.equal(now.roles[role], before.roles[role], `${key}: cambió el acceso de ${role} (${before.roles[role]} → ${now.roles[role]})`);
  }
  // SECRETARIA solo gana acceso con una capacidad nueva; sin ella, sigue como estaba.
  if (now.roles.SECRETARIA !== before.roles.SECRETARIA) {
    assert.ok(NEW_CAPABILITIES.has(now.capability) || key.startsWith("crearCliente"),
      `${key}: SECRETARIA ganó acceso sin una capacidad nueva`);
  }
}
console.log(`OK roles actuales sin cambios: ${Object.keys(golden.capacidades).length} combinaciones rol × forma × capacidad y ${Object.keys(golden.gates).length} compuertas × 8 roles`);
console.log("TALLER_ROLES_UNCHANGED_SMOKE_OK");
process.exit(0);
