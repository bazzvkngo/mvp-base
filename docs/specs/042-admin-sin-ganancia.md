# SPEC 042: ADMIN no ve ganancia, margen ni balance

Estado: **implementada en la rama `admin-sin-ganancia` (2026-12-03), sin commit ni despliegue.** Cambia permisos de pantalla (`src/domain/rbac.mjs`, `src/domain/workModel.mjs`) y la lista de roles de la callable `obtenerBalanceTrabajo` (`functions/rbac.js`). No cambia `firestore.rules`, datos ni membresías. `AGENTS.md` sigue siendo la autoridad en seguridad y arquitectura multiempresa.

Lecturas previas: `AGENTS.md`, SPEC 016 (visión post-demo), SPEC 017 (margen comercial de Ventas), SPEC 018 (Reportes V4), SPEC 019 (Proyectos V3), SPEC 022 y 025 (Reportes).

## 1. Decisión de producto

La ganancia, el margen, el costo de compra de las ventas y el balance de Trabajos son información del dueño del negocio. Solo los ven **OWNER y FINANZAS**.

ADMIN conserva todo lo demás: precios, totales, IVA, descuentos, ventas completas, y en Trabajos los gastos, las horas hombre, los materiales a costo y el costo acumulado. Inventario, Cotizaciones y Valorización quedan como están (incluido el costo base que hoy muestran).

## 2. Qué sustituye

Esta SPEC sustituye **únicamente** estos puntos, en lo que dicen de ADMIN:

- **SPEC 017**, sección del panel de ganancia de Ventas ("OWNER, ADMIN, FINANZAS o perfil personalizado que lo incluya"): el panel lo ven quienes tienen `profitability.read`, que ahora son OWNER y FINANZAS.
- **SPEC 018**, sección de permisos: "OWNER, ADMIN y FINANZAS poseen `profitability.read`" pasa a "OWNER y FINANZAS". "`obtenerBalanceTrabajo` revalida en backend los roles OWNER, ADMIN y FINANZAS" pasa a "OWNER y FINANZAS".
- **SPEC 019**, el punto 4 del alcance (`BALANCE_READ_ROLES`/`canViewWorkProfitability`) y el criterio 9 ("OWNER/ADMIN siguen viendo `WorkBalanceSection`"): `canViewWorkProfitability` se divide en `canViewWorkCosts` y `canViewWorkBalance` (sección 4) y `WorkBalanceSection` la ven OWNER y FINANZAS.
- **SPEC 025**, "Permisos: la ganancia exige `PROFITABILITY_READ` (backend: OWNER, ADMIN o FINANZAS)": pasa a "OWNER o FINANZAS".

La SPEC 009 y la SPEC 022 no nombran a ADMIN: dicen que la ganancia exige `profitability.read`. Siguen valiendo tal cual; lo que cambia es quién tiene ese permiso.

Todo lo demás de esas SPEC sigue vigente.

## 3. Permisos

- **Frontend** (`src/domain/rbac.mjs`): ADMIN se define como todos los permisos menos una lista de exclusión explícita, `ADMIN_EXCLUDED_PERMISSIONS = [MEMBERS_MANAGE, PROFITABILITY_READ]`. ADMIN sigue heredando los permisos que se agreguen en el futuro. OWNER recibe todos y FINANZAS conserva `PROFITABILITY_READ` en su lista.
- **Backend** (`functions/rbac.js`): `BALANCE_READ_ROLES` deja de ser un alias de `FINANCE_WRITE_ROLES` y pasa a `["OWNER", "FINANZAS"]`. `FINANCE_WRITE_ROLES` no cambia: ADMIN sigue escribiendo finanzas. `scripts/rbac-smoke.mjs` verifica que `BALANCE_READ_ROLES` coincida con los roles que tienen `profitability.read` en el frontend.
- Los perfiles personalizados no cambian: ningún módulo incluía `profitability.read`.

## 4. Trabajos: costos y balance por separado

`canViewWorkProfitability` se reemplaza por dos funciones en `src/domain/workModel.mjs`:

- `canViewWorkCosts(role)`: OWNER, ADMIN y FINANZAS (igual que antes). Gobierna los montos de gastos, horas, materiales a costo, costo acumulado, costo asignado y precio de adicionales.
- `canViewWorkBalance(role)`: se deriva de `profitability.read`, es decir OWNER y FINANZAS. Gobierna la carga de `obtenerBalanceTrabajo`, la pestaña Balance de la ficha, el botón que la abre, y la columna y los balances de la vista Cerrados.

En `WorksPage.jsx`, `canSeeCosts` alimenta los `showAmounts` (Materiales, Gastos y horas, tablero, resumen y Adicionales) y `canSeeBalance` alimenta lo demás. ADMIN no necesita la callable para ver costos: el costo acumulado sale de las listas de gastos, horas y materiales.

## 5. Qué deja de ver ADMIN

- Panel "Ganancia en productos" del detalle de una venta.
- Pestaña **Ganancia** de Reportes, y las tarjetas de ganancia y proyectos del Resumen mensual.
- Rentabilidad V4 (margen comercial agregado y rentabilidad de Proyectos).
- Pestaña **Balance** de la ficha de un trabajo y la columna Balance de la vista Cerrados.

La descripción del perfil ADMIN en Empleados lo indica.

## 6. Limitación conocida (Fase 2, pendiente)

Esta regla es **de pantalla y de la callable del balance**. No es una barrera de datos. ADMIN conserva lectura directa por Firestore de lo que necesita para sus tareas:

- `ventas`, cuyos documentos incluyen `efectosInventario` con el costo unitario y total congelados.
- `movimientosInventario` y `adquisicionesInventario`.
- Los gastos, horas y materiales de Trabajos.

Un ADMIN con conocimientos técnicos podría reconstruir la ganancia con el SDK aunque la interfaz no se la muestre. Cerrarlo exige que ADMIN lea Ventas por callables con lista blanca de campos, como ya hace `functions/secretariaSales.js` para SECRETARIA. Eso es una etapa aparte (**Fase 2**, pendiente de decisión del dueño) y no se abre aquí. No se modifica `firestore.rules`.

## 7. Orden de despliegue

1. **Primero Hosting** (el frontend). El frontend nuevo ya no pide `obtenerBalanceTrabajo` a ADMIN.
2. **Después Functions** (`obtenerBalanceTrabajo` con los roles nuevos).

Si se invierte el orden, un frontend antiguo seguiría pidiendo el balance a ADMIN y la callable respondería `permission-denied`. En `loadDetail` esa llamada va dentro de un `Promise.all` con la carga de la ficha, así que **la ficha completa del trabajo no cargaría** para ADMIN hasta que se publique el frontend. Las sesiones abiertas de ADMIN con el frontend antiguo necesitan recargar la página.

## 8. Pruebas

- `scripts/rbac-smoke.mjs`: ADMIN sin `profitability.read`; OWNER y FINANZAS con él; ADMIN con todo lo demás salvo `members.manage`; la callable rechaza a ADMIN; paridad entre `functions/rbac.js` y `rbac.mjs`; costos de Trabajos `[ADMIN, FINANZAS, OWNER]` y balance `[FINANZAS, OWNER]`.
- `scripts/work-balance-smoke.mjs`, `work-quote-selector-smoke.mjs`, `works-model-smoke.mjs`, `report-model-smoke.mjs`, `work-project-board-smoke.mjs`, `sale-commercial-margin-ui-smoke.mjs` y `report-profitability-v4-stage3-ui-smoke.mjs`: actualizados o ampliados para el nuevo reparto.
