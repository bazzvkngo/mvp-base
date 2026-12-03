import assert from "node:assert/strict";
import fs from "node:fs";
import {
  adaptBusinessMember,
  businessMemberProfileLabel,
  canManageBusinessMembers,
  canReadBusinessMembers,
  getEmployeeProfileModules,
  MANAGEABLE_BUSINESS_MEMBER_ROLES,
  isValidBusinessMemberEmail,
  normalizeBusinessMemberEmail,
} from "../src/domain/businessMemberModel.mjs";
import {BUSINESS_MODULES, VETERINARY_PROFILE_MODULES} from "../src/domain/rbac.mjs";

assert.equal(canReadBusinessMembers("OWNER"), true);
assert.equal(canReadBusinessMembers("ADMIN"), true);
assert.equal(canReadBusinessMembers("MEMBER"), true);
assert.equal(canReadBusinessMembers("VENTAS"), true);
assert.equal(canReadBusinessMembers("COMPRAS"), true);
assert.equal(canReadBusinessMembers("TECNICO"), true);
assert.equal(canReadBusinessMembers("FINANZAS"), true);
assert.equal(canReadBusinessMembers("UNKNOWN"), false);
assert.equal(canManageBusinessMembers("OWNER"), true);
assert.equal(canManageBusinessMembers("ADMIN"), true);
assert.equal(canManageBusinessMembers("MEMBER"), false);
console.log("OK miembros modelo: perfiles predefinidos y Colaborador son contratos reconocidos");

assert.equal(normalizeBusinessMemberEmail(" Persona@Empresa.CL "), "persona@empresa.cl");
assert.equal(isValidBusinessMemberEmail("persona@empresa.cl"), true);
assert.equal(isValidBusinessMemberEmail("correo-incompleto"), false);
const adapted = adaptBusinessMember({
  uid: "member-1",
  nombre: "Persona Ejemplo",
  correo: "persona@example.test",
  rol: "ADMIN",
  estado: "activo",
  fechaIncorporacion: "2026-08-07T12:00:00.000Z",
  profileId: "profile-1",
  perfilNombre: "Supervisor comercial",
  telefonoPersonal: "+56 9 1111 2222",
  numeroDocumento: "12.345.678-5",
});
assert.deepEqual(Object.keys(adapted).sort(), [
  "correo",
  "estado",
  "fechaIncorporacion",
  "nombre",
  "perfilNombre",
  "profileId",
  "rol",
  "uid",
]);
assert.equal(adapted.telefonoPersonal, undefined);
assert.equal(adapted.numeroDocumento, undefined);
assert.equal(businessMemberProfileLabel(adapted), "Supervisor comercial");
assert.equal(adaptBusinessMember({nombre: "Sin nombre registrado"}).nombre, "Nombre no informado");
assert.equal(adaptBusinessMember({nombre: ""}).nombre, "Nombre no informado");
console.log("OK miembros modelo: DTO mínimo y correo exacto normalizado");

const backendSource = fs.readFileSync("functions/businessMemberships.js", "utf8");
const rulesSource = fs.readFileSync("firestore.rules", "utf8");
const pageSource = fs.readFileSync("src/pages/EmployeesPage.jsx", "utf8");
const rbacSource = fs.readFileSync("src/domain/rbac.mjs", "utf8");
const navigationSource = fs.readFileSync("src/app/navigation.js", "utf8");
const invitationsSource = fs.readFileSync("functions/teamInvitations.js", "utf8");
// Desactivar un acceso y eliminar un perfil confirman con un diálogo de la app, no con confirm() nativo.
assert.doesNotMatch(pageSource, /(?:window|globalThis)\.confirm\(/, "Empleados no usa confirm() nativo");
assert.match(pageSource, /setPendingAction\(\{type: "deactivate", member\}\)/, "desactivar abre el diálogo");
assert.match(pageSource, /setPendingAction\(\{type: "deleteProfile", profile\}\)/, "eliminar perfil abre el diálogo");
assert.match(pageSource, /¿Desactivar el acceso de \$\{pendingAction \? memberName\(pendingAction\.member\) : ""\}\?/, "mismo texto de desactivar");
assert.match(pageSource, /¿Eliminar el perfil \$\{pendingAction\?\.profile\?\.nombre \?\? ""\}\?/, "mismo texto de eliminar perfil");
assert.match(pageSource, /if \(estado === "inactivo"\) \{ setPendingAction/, "solo desactivar pide confirmación; reactivar sigue directo");
// SPEC 032: el alta pasa por invitación; ya no hay búsqueda de cuentas por correo.
assert.doesNotMatch(backendSource, /getUserByEmail/);
assert.doesNotMatch(invitationsSource, /getUserByEmail/);
assert.doesNotMatch(backendSource, /asociarUsuarioExistente/);
assert.match(invitationsSource, /authUser\.disabled/);
assert.match(invitationsSource, /authUser\.emailVerified !== true/);
assert.match(invitationsSource, /roles: \["OWNER", "ADMIN"\]/);
assert.match(invitationsSource, /createMembershipForUser\(/);
assert.match(backendSource, /async function createMembershipForUser/);
assert.match(backendSource, /target\.rol === "OWNER"/);
assert.match(backendSource, /transaction\.create\(targetRef/);
assert.doesNotMatch(backendSource, /transaction\.delete/);
assert.match(
  rulesSource,
  /match \/membresias\/\{membershipId\}[\s\S]*allow create, update, delete: if false;/
);
assert.match(pageSource, /canManageBusinessMembers/);
assert.match(pageSource, /Perfiles y permisos/);
assert.match(pageSource, /Perfiles del sistema/);
assert.match(pageSource, /Perfiles personalizados/);
assert.match(pageSource, /Perfil protegido/);
assert.match(pageSource, /Acceso a módulos/);
assert.match(pageSource, /Seleccionar todos/);
assert.match(pageSource, /Limpiar/);
assert.match(rbacSource, /trabajos: "Proyectos y trabajos"/);
assert.doesNotMatch(pageSource, /Perfil estándar de ValoraCloud/);
assert.doesNotMatch(pageSource, /legacy/i);
assert.match(navigationSource, /to: "\/empleados"/);
console.log("OK miembros integración estática: backend autoritativo, Rules y UI responsive");

// Empleados E1: tabla sin columna Correo, "Solo lectura" para el propietario y sin tabla vacía si falla la carga.
const cssSource = fs.readFileSync("src/features/employees/employees.css", "utf8");
assert.doesNotMatch(pageSource, /<th>Correo<\/th>/, "la tabla de miembros ya no tiene columna Correo");
assert.match(pageSource, /<th>Nombre<\/th><th>Perfil<\/th>/, "el correo se muestra bajo el nombre, no en columna propia");
assert.match(pageSource, /employees-person__email/, "el correo va como segunda línea bajo el nombre");
assert.match(pageSource, /email\.toLowerCase\(\) === memberName\(member\)\.toLowerCase\(\) \? "" : email/, "el correo no se repite cuando coincide con el nombre");
assert.match(pageSource, /member\.rol === "OWNER"\) return <span className="employees-readonly-label">Solo lectura<\/span>/, "el propietario muestra Solo lectura en Acciones");
assert.match(pageSource, /<SkeletonTable columns=\{canManage \? 5 : 4\} \/>/, "el esqueleto tiene una columna menos");
assert.match(pageSource, /loadError && members\.length === 0 \? null :/, "si falla la carga sin miembros no se dibuja la tabla");
assert.match(pageSource, /\{!loadError && <span className="employees-count">/, "con error de carga se oculta el contador");
for (const cssClass of ["employees-person__name", "employees-person__email", "employees-readonly-label"]) {
  assert.match(cssSource, new RegExp(`\\.${cssClass}\\b`), `employees.css define .${cssClass}`);
}
const e1Css = cssSource.slice(cssSource.indexOf(".employees-person__name"), cssSource.indexOf(".employees-profiles {"));
assert.doesNotMatch(e1Css, /#[0-9a-fA-F]{3,8}\b|rgb\(|hsl\(|\d+px/, "los estilos nuevos usan solo tokens");
console.log("OK Empleados E1: sin columna Correo, Solo lectura del propietario y error de carga sin tabla vacía");

// Empleados E2: cabecera ModuleHeader con "Invitar usuario" como acción, sin la fila flotante.
// La ruta (título, descripción, ícono y título propio) se comprueba sobre navigation.js; module-header-smoke la renderiza.
const employeesNav = navigationSource.match(/to: "\/empleados",[\s\S]*?\n      \},/)?.[0] || "";
assert.match(employeesNav, /title: "Empleados"/);
assert.match(employeesNav, /icon: UsersRound/, "la ruta trae ícono");
assert.match(employeesNav, /description: "[^"\n]{10,90}\."/, "la ruta trae una descripción corta");
assert.match(navigationSource, /PAGE_HEADING_ROUTES = Object\.freeze\([\s\S]*?"\/empleados",[\s\S]*?\]\)/, "la barra superior no repite el título (un solo h1)");
assert.match(pageSource, /const MODULE = getRouteMeta\("\/empleados"\);/, "ícono, título y descripción salen de navigation.js");
assert.equal((pageSource.match(/<ModuleHeader\b/g) || []).length, 2, "ModuleHeader con y sin permiso de lectura");
assert.match(pageSource, /icon=\{MODULE\.icon\}[\s\S]*?title=\{MODULE\.title\}/);
assert.doesNotMatch(pageSource, /erp-module-intro/, "ya no usa la fila alineada a la derecha");
assert.doesNotMatch(pageSource, /<h1\b/, "el h1 lo dibuja ModuleHeader");
assert.match(pageSource, /actions=\{canManage && tab === "employees" \? <Button[^\n]*>Invitar usuario<\/Button> : null\}/, "Invitar usuario va en la cabecera, solo con permiso de administrar y en la pestaña Empleados");
assert.equal((pageSource.match(/>Invitar usuario<\/Button>/g) || []).length, 1, "un solo botón Invitar usuario");
assert.match(pageSource, /role="tablist"/, "las pestañas siguen en la página");
assert.match(pageSource, /setTab\("profiles"\)/);
assert.match(pageSource, /className="employees-count">\{members\.length\}/, "se conserva el contador de personas");
assert.match(pageSource, /className="employees-notice">Puedes consultar esta sección/, "se conserva el aviso de solo consulta");
console.log("OK Empleados E2: ModuleHeader con Invitar usuario en la cabecera, ruta con título propio y pestañas, contador y aviso conservados");

// Empleados E3: Perfiles y permisos como tablas compactas (una fila por perfil), sin tarjetas ni insignia repetida.
const profilesPanel = pageSource.slice(pageSource.indexOf("function ProfileRowActions("), pageSource.indexOf("export default function EmployeesPage"));
assert.doesNotMatch(profilesPanel, /employees-profile-card|employees-profile-grid|employees-module-list|<article/, "ya no hay tarjetas de perfiles");
assert.doesNotMatch(profilesPanel, /<StatusBadge/, "sin insignia repetida por perfil");
assert.equal((profilesPanel.match(/<table\b/g) || []).length, 2, "una tabla para los del sistema y otra para los personalizados");
assert.equal((profilesPanel.match(/<th>Qué puede ver<\/th>/g) || []).length, 2, "columnas Perfil y Qué puede ver en ambas tablas");
assert.match(profilesPanel, /\{canManage && <th className="clients-actions-column">Acciones<\/th>\}/, "Acciones solo en personalizados y solo con permiso de administrar");
assert.match(profilesPanel, /role="img" aria-label="Perfil protegido"/, "un candado pequeño con texto accesible por fila del sistema");
assert.equal((pageSource.match(/Son perfiles fijos y no se pueden modificar\./g) || []).length, 1, "una sola nota breve de protección");
assert.match(profilesPanel, /PREDEFINED_PROFILE_DESCRIPTIONS\[role\]\}>\{PREDEFINED_PROFILE_DESCRIPTIONS\[role\]\}/, "descripción completa en title y truncada en pantalla");
assert.doesNotMatch(profilesPanel, /<h2[^>]*>Perfiles y permisos<\/h2>/, "sin encabezado repetido de Perfiles y permisos");
assert.equal((profilesPanel.match(/<h2\b/g) || []).length, 2, "un encabezado por sección");
assert.match(profilesPanel, /aria-label=\{`Editar perfil \$\{profile\.nombre\}`\}[\s\S]*?aria-label=\{`Eliminar perfil \$\{profile\.nombre\}`\}/, "editar y eliminar como íconos con texto accesible");
assert.match(profilesPanel, /\{canManage && <Button type="button" icon=\{ShieldCheck\} onClick=\{onCreate\}>Crear perfil<\/Button>\}/, "Crear perfil se conserva, solo con permiso");
assert.match(profilesPanel, /\{canManage && <td className="clients-actions-column"><ProfileRowActions/, "las acciones por fila solo con permiso");
assert.match(profilesPanel, /Aún no hay perfiles personalizados\./, "vacío en una sola línea");
assert.match(profilesPanel, /const showCustom = !\(loadFailed && profiles\.length === 0\);/, "con error de carga no se muestra el falso vacío");
assert.match(pageSource, /loadFailed=\{Boolean\(loadError\)\}/, "la página informa el error al panel");
assert.match(pageSource, /<SkeletonRegion label="Cargando perfiles\.\.\."><SkeletonTable columns=\{2\} rows=\{5\} twoLine \/>/, "esqueleto con forma de tabla");
assert.match(cssSource, /\.employees-row-icons button[\s\S]*?height: 44px/, "íconos de 44 px en táctil");
assert.match(cssSource, /@media \(pointer: coarse\)/);
const e3Start = cssSource.indexOf(".employees-profiles {");
const e3Css = cssSource.slice(e3Start, cssSource.indexOf("@media (pointer: coarse)", e3Start)); // el único px permitido es el de 44 px táctil, ya comprobado arriba
assert.ok(e3Css.length > 200, "se encontró el bloque de estilos nuevos");
assert.doesNotMatch(e3Css, /#[0-9a-fA-F]{3,8}\b|rgb\(|hsl\(|(?<![\d.])(?!1px\b)\d+px|var\(--color-(brand|dark)-/, "los estilos nuevos usan solo tokens semánticos (solo se admite el borde de 1px)");
console.log("OK Empleados E3: perfiles en tablas compactas, candado por fila, acciones con permiso, vacío y error sin falso vacío");

// Empleados E4: diálogo de perfil con los módulos agrupados como el menú.
const groupsSource = pageSource.slice(pageSource.indexOf("const MODULE_GROUPS"), pageSource.indexOf("const groupedModules"));
const groupedIds = [...groupsSource.matchAll(/modules: \[([^\]]*)\]/g)].flatMap((match) => [...match[1].matchAll(/"([a-z_]+)"/g)].map((item) => item[1]));
assert.deepEqual([...groupedIds].sort(), [...BUSINESS_MODULES].sort(), "los grupos cubren los módulos disponibles, sin repetir ni omitir");
for (const label of ["Inicio", "Comercial", "Operación", "Abastecimiento", "Gestión"]) {
  assert.match(groupsSource, new RegExp(`label: "${label}"`), `grupo ${label} como en el menú`);
}
assert.match(pageSource, /rest\.length \? \[\{id: "otros"/, "un módulo nuevo sin grupo cae en Otros y no queda oculto");
assert.match(pageSource, /role="group" aria-labelledby=\{`employees-modules-\$\{group\.id\}`\}/, "cada grupo es un role=group con título accesible");
assert.match(pageSource, /className="ui-checkbox employees-module-option"><input className="ui-checkbox__input employees-module-option__input" type="checkbox"/, "casilla dentro de la etiqueta clicable, con la clase compartida ui-checkbox");
const modulesWithoutVeterinary = BUSINESS_MODULES.filter((id) => !Object.values(VETERINARY_PROFILE_MODULES).includes(id));
assert.deepEqual(getEmployeeProfileModules(), modulesWithoutVeterinary);
assert.deepEqual(getEmployeeProfileModules(["taller"]), modulesWithoutVeterinary);
assert.deepEqual(getEmployeeProfileModules(["veterinaria"]), BUSINESS_MODULES);
const appSource = fs.readFileSync("src/app/App.jsx", "utf8");
assert.match(appSource, /<EmployeesPage[^>]+enabledModules=\{businessPathOptions\.enabledModules\}/, "Empleados usa los módulos del negocio activo");
assert.match(pageSource, /groupedModules\(availableModules\)/, "se dibujan los módulos disponibles para el negocio");
assert.match(pageSource, /modulos: \[\.\.\.availableModules\]/, "Seleccionar todos incluye los módulos visibles");
assert.match(pageSource, /\{selectedModules\.length\}<\/strong> \/ \{availableModules\.length\} seleccionados/, "contador de módulos seleccionados y disponibles");
assert.match(pageSource, /const modulos = \[\.\.\.selectedModules, \.\.\.hiddenModules\]/, "editar conserva permisos anteriores aunque estén ocultos");
assert.match(pageSource, />Limpiar<\/Button>/, "Limpiar se conserva");
assert.match(pageSource, /description="Elige los módulos a los que tendrá acceso\."/, "descripción del diálogo más corta");
const modulesCss = cssSource.slice(cssSource.indexOf(".employees-modules-grid {"), cssSource.indexOf(".employees-actions small"));
assert.match(modulesCss, /\.employees-module-option[\s\S]*?@media \(pointer: coarse\)[\s\S]*?min-height: 44px/, "filas de 44 px en táctil");
assert.doesNotMatch(modulesCss, /#[0-9a-fA-F]{3,8}\b|rgb\(|hsl\(|var\(--color-(brand|dark)-/, "casillas con tokens semánticos, claro y oscuro");
console.log("OK Empleados E4: módulos agrupados como el menú, casillas clicables de 44 px táctil y guardado intacto");

// Empleados E8: textos de apoyo de Perfiles y permisos (ciertos según ProfileOptions) y avisos con tokens que tienen variante oscura.
assert.match(pageSource, /Son perfiles fijos y no se pueden modificar\. Los asignas al invitar a alguien o desde la pestaña Empleados \(Propietario no se asigna y Administrador solo lo asigna el propietario\)\./, "apoyo de perfiles del sistema");
assert.match(pageSource, /Crea perfiles propios y asígnalos igual que los del sistema\./, "apoyo de perfiles personalizados");
assert.doesNotMatch(pageSource, /Dan acceso a los módulos completos que elijas/, "texto anterior de personalizados retirado");
// Lo que afirman los textos: el selector de "Invitar usuario" y el de Acciones usan ProfileOptions con los perfiles personalizados;
// Propietario no es asignable y Administrador solo lo ofrece el propietario.
assert.equal((pageSource.match(/<ProfileOptions profiles=\{(?:profiles|assignableCustomProfiles)\} [^>]*actorRole=\{(?:role|actorRole)\}/g) || []).length, 2, "ProfileOptions en Invitar usuario y en Acciones");
assert.match(pageSource, /<optgroup label="Perfiles personalizados">\s*\{profiles\.map/, "ProfileOptions lista los perfiles personalizados");
assert.match(pageSource, /\.filter\(\(item\) => actorRole === "OWNER" \|\| item !== "ADMIN"\)/, "Administrador solo lo asigna el propietario");
assert.ok(!MANAGEABLE_BUSINESS_MEMBER_ROLES.includes("OWNER"), "Propietario no es un perfil asignable");
const noticeStart = cssSource.indexOf(".employees-notice,");
const noticeRule = cssSource.slice(noticeStart, cssSource.indexOf("}", noticeStart));
assert.match(noticeRule, /background: var\(--color-surface-brand\);/, "aviso con fondo de marca que cambia en oscuro");
assert.match(noticeRule, /color: var\(--color-text-brand\);/, "aviso con texto de marca que cambia en oscuro");
assert.match(noticeRule, /border: 1px solid var\(--color-text-brand-accent\);/, "borde de marca con variante oscura");
assert.doesNotMatch(noticeRule, /var\(--color-(brand|dark)-\d+\)/, "el aviso ya no usa brand-* ni dark-*");
const noticeErrorRule = cssSource.slice(cssSource.indexOf(".employees-message--error {"), cssSource.indexOf("}", cssSource.indexOf(".employees-message--error {")));
assert.match(noticeErrorRule, /background: var\(--color-danger-50\);[\s\S]*border-color: var\(--color-danger-200\);/, "el aviso de error conserva sus tokens de peligro");
assert.ok(cssSource.indexOf(".employees-message--error,") > noticeStart, "el color de error se declara después del aviso base y gana la cascada");
// Caracteres de control: un \b mal escrito se vuelve un retroceso (0x08) y deja la aserción vacía.
assert.ok(!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(fs.readFileSync("scripts/business-members-model-smoke.mjs", "utf8")), "este smoke no contiene caracteres de control");
console.log("OK Empleados E8: apoyos de Perfiles y permisos verificados contra ProfileOptions y avisos con tokens semánticos");

console.log("BUSINESS_MEMBERS_MODEL_SMOKE_OK");
