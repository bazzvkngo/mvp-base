# Rol SECRETARIA: contrato para la interfaz

Documento de referencia para quien construya las pantallas de SECRETARIA. Describe lo que el backend ya permite hoy (commit `58cf9ff`, rama `rol-secretaria`) y lo que falta en la interfaz. Cada dato sale del código; cuando algo es una propuesta o un pendiente, se dice.

Fuentes: `src/domain/rbac.mjs`, `firestore.rules`, `functions/tallerAccess.js`, `functions/secretariaSales.js`, `functions/salePersistence.js`, `functions/workOrderPersistence.js`, `functions/workOrderDelivery.js`, `functions/workOrderDeliveryRules.js`, `functions/workOrderReceptionPhotos.js`, `functions/workOrderReceptionPhotoZones.js`, `functions/workOrderTracking.js`, `functions/vehiclePersistence.js`, `functions/clientPersistence.js`, `functions/businessOnboarding.js`.

Los nombres de campo van como en el código (`negocioId`, `clienteId`, etc.). En los parámetros de entrada de los callables, `businessId` es el identificador del negocio.

---

## 1. Qué es el rol SECRETARIA y su alcance

SECRETARIA es un rol de membresía (`membresias/{businessId}__{uid}`, campo `rol`). Se puede asignar a un miembro del negocio. Está en las listas de roles del frontend y del backend.

**Qué puede hacer (en el backend, hoy):**

- Registrar el ingreso de un vehículo: elegir o crear un cliente, crear el vehículo y crear la orden de trabajo (OT).
- Registrar la recepción de la OT (motivo, kilometraje, combustible, sensores, quién entrega el vehículo) y subir y ver las fotos de recepción.
- Gestionar la entrega: subir las fotos de entrega, ver el estado de las fotos, ver quién ingresó y quién retiró el vehículo (con su documento, solo en ciertos estados), obtener el teléfono del cliente, obtener el enlace de seguimiento y registrar la entrega.
- Ver y confirmar las ventas que se generan desde una OT, sin ver costos, ganancia ni margen.
- Leer por el SDK de Firestore clientes, vehículos, plazas, órdenes de trabajo y diagnósticos (sección 3).

**Qué no puede hacer:**

- No aprueba ni rechaza ingresos, no envía a aprobación, no finaliza la reparación, no cancela una OT.
- No crea ni cambia diagnósticos, servicios, productos ni repuestos de una OT.
- No administra plazas ni las asigna o libera.
- No edita, archiva ni elimina clientes. No edita vehículos ni cambia su propietario.
- No ve inventario, costos, ganancia, margen, compras, proveedores, finanzas, reportes ni la configuración de la empresa.
- No ve el historial interno de la OT, los servicios congelados con precios ni los hallazgos.
- No es responsable de trabajos (no se le puede asignar una OT como responsable).

El detalle de lo que se le niega y el error que recibe está en la sección 5.

**Estado actual de la interfaz:** SECRETARIA solo tiene el permiso `account.read`, así que aterriza en `/cuenta` y no ve ningún módulo. El texto de `EmployeesPage.jsx` lo dice: «Solo su cuenta por ahora». Las capacidades de arriba existen en el backend y en las reglas, pero la interfaz aún no las abre.

---

## 2. Permisos de pantalla

### 2.1 Hoy en `src/domain/rbac.mjs`

```js
SECRETARIA: [P.ACCOUNT_READ],
```

- Solo `account.read`. La ruta `/cuenta` es la única que puede abrir.
- `getDefaultBusinessPath` devuelve `/cuenta` para el rol SECRETARIA.
- No tiene `dashboard.read`, `clients.read`, `sales.read`, `taller.read` ni ningún otro.
- Las rutas de módulos verticales (`/taller`) además exigen que el módulo esté habilitado en el negocio (`negocios/{id}.modulosHabilitados`).

### 2.2 Los que faltarían (propuesta, no existe)

Nada de esto está implementado. Es una propuesta para decidir antes de abrir pantallas:

| Permiso propuesto | Para qué | Rutas / acciones que abriría |
|---|---|---|
| `taller.receive` | Ingreso y recepción: elegir o crear cliente, crear vehículo, crear OT, registrar recepción y fotos de recepción. | Pantalla de recepción de Taller. |
| `taller.deliver` | Entrega: fotos de entrega, estado, contacto, enlace de seguimiento, ver documentos de ingreso y retiro, registrar la entrega. | Pantalla de entrega de Taller. |
| Un permiso de ventas propio (nombre por definir, por ejemplo `ventas.secretaria`) | Listar, ver y confirmar las ventas generadas desde una OT. | Una pantalla nueva que use solo los tres callables de ventas. |

Puntos a decidir:

- **No reutilizar `sales.read` ni `taller.read`.** `sales.read` abre la ruta `/ventas` del Core, que lee `ventas` por el SDK y está cerrada para SECRETARIA (sección 3). `taller.read` y `taller.operate` hoy corresponden a las capacidades del backend `read` y `operate`, que SECRETARIA no tiene.
- Los nombres `taller.receive` y `taller.deliver` deben alinearse con las capacidades del backend `intake` / `intake_create` y `deliver` (ver `functions/tallerAccess.js`).
- La ruta `/taller` hoy se resuelve con un solo permiso (`taller.read`). Habrá que decidir si SECRETARIA entra por rutas propias o por una regla que admita varios permisos.
- Crear clientes: el backend lo permite, pero `clients.read` abre la pantalla completa de Clientes (editar, archivar, eliminar), acciones que le fallarían. Conviene ofrecer el alta de cliente solo dentro del flujo de recepción.
- El landing de SECRETARIA (`getDefaultBusinessPath`) tendría que cambiar a una de las pantallas nuevas.
- Los cambios de `rbac.mjs` deben pasar por `npm run test:rbac` (incluye `rbac-smoke` y `secretaria-callables-smoke`).

---

## 3. Lecturas por SDK de Firestore

Todas son de solo lectura. Toda escritura desde el SDK está denegada para SECRETARIA (y para todos los roles en estas colecciones). Las colecciones de `negocios/{businessId}` exigen que SECRETARIA sea miembro activo, que el negocio esté activo y **verificado**, y que el documento tenga `negocioId == businessId`.

### 3.1 Lecturas permitidas

| Ruta | Condición |
|---|---|
| `negocios/{businessId}/clientes/{id}` | Negocio verificado y `negocioId` igual al del negocio. Incluye clientes archivados (no filtra por `estado`). |
| `negocios/{businessId}/vehiculos/{id}` | Módulo `taller` habilitado en el negocio. |
| `negocios/{businessId}/plazasTaller/{id}` | Módulo `taller` habilitado. |
| `negocios/{businessId}/ordenesTrabajo/{otId}` | Módulo `taller` habilitado. |
| `negocios/{businessId}/ordenesTrabajo/{otId}/diagnosticos/{id}` | Módulo `taller` habilitado y `otId` del documento igual al de la ruta. |
| `negocios/{businessId}` (el documento del negocio) | Miembro activo, negocio activo y no eliminado. |
| `negocios/{businessId}/configuracion/{sectionId}` | Cualquier miembro activo de un negocio activo. **La configuración sí es legible** (por ejemplo impuestos y el ajuste de stock negativo). |
| `membresias/{id}` | Solo las propias (`uid` igual al usuario). |
| `usuarios/{uid}` y `usuarios/{uid}/config`, `usuarios/{uid}/cuenta/perfil` | Solo el propio usuario. |
| `paises`, `regiones`, `comunas`, `monedas`, `rubros`, `metadatos` | Cualquier sesión iniciada (catálogos). |

Notas:

- `ordenesTrabajo` y `vehiculos` **no** exigen el permiso `taller.read` del frontend, porque las reglas deciden por rol. Aun así, si el módulo `taller` no está habilitado en el negocio, estas lecturas se deniegan.
- Las fotos de las OT no se leen por el SDK ni por Storage (las reglas de Storage no abren esas rutas); salen por los callables `fotosRecepcionOT` y `entregaOT`, en base64.
- Las rutas antiguas bajo `usuarios/{uid}/...` (inventario, áreas, referencias, etc.) son personales y legacy; no son datos del negocio y la interfaz nueva no debe usarlas.

### 3.2 Lecturas cerradas (permission-denied)

Se deniegan por defecto todas las colecciones que no están en la lista anterior. En particular:

- **`ventas`, `movimientosInventario`, `inventario` y `servicios` NO se leen por SDK.** Hay que usar los callables de la sección 4. Lo que corresponde a cada uno:
  - `ventas`: se leen con `listarVentasSecretaria` y `obtenerVentaSecretaria`.
  - `movimientosInventario` e `inventario`: SECRETARIA no tiene acceso de ninguna forma (traen costos y stock).
  - `ordenesTrabajo/{otId}/servicios`: cerrada a propósito. Al finalizar la OT cada servicio guarda `precioUnitario` y `productos[].precioUnitario` congelados. Está pendiente de decisión (sección 7).
- Otras cerradas: `adquisicionesInventario`, `compras`, `recepciones`, `ordenesCompra`, `proveedores`, `financialMovements`, `cotizaciones` y sus eventos, `referencias`, `areas`, `categoriasInventario`, `trabajos` y todas sus subcolecciones, `negocios/{id}/config`, `negocios/{id}/empresa`, `notificaciones`, solicitudes y eventos de verificación de empresa, colecciones de Veterinaria, y `ordenesTrabajo/{otId}/historial`.
- Subcolecciones sin regla propia de la OT (`entrega`, `recepcionActa`, `seguimiento`, `hallazgos`, etc.) quedan cerradas por la regla general `{document=**}`. El acta de recepción y de entrega solo se consultan por callable.
- Todas las colecciones técnicas internas (`*Keys`, `*Requests`, contadores como `otCounters`) están cerradas.

---

## 4. Callables que SECRETARIA puede usar

Reglas comunes a todos:

- Se llaman con el SDK de Functions (`httpsCallable`), con sesión iniciada. Toda entrada incluye `businessId`.
- Todos exigen negocio **verificado** y con configuración tributaria base completa.
- Los de Taller y los de vehículos exigen además el módulo `taller` habilitado en el negocio.
- El rol se valida en el servidor con la membresía vigente. `negocioActivoId` es solo contexto de navegación.
- Los identificadores de solicitud `requestId` tienen entre 8 y 120 caracteres (`a-z`, `A-Z`, `0-9`, `_`, `-`). Reintentar con el mismo `requestId` y los mismos datos devuelve el resultado anterior; con otros datos da `already-exists`.
- Una solicitud con campos que el callable no admite se rechaza con `invalid-argument`.

Errores comunes (no se repiten abajo):

| Código | Cuándo |
|---|---|
| `unauthenticated` | «Debes iniciar sesión.» |
| `invalid-argument` | `businessId` ausente o con caracteres no válidos: «Selecciona un negocio válido.» |
| `permission-denied` | Sin membresía activa en el negocio, usuario suspendido, o rol no admitido: «No tienes acceso al negocio seleccionado.» |
| `failed-precondition` | Negocio inactivo o eliminado: «El negocio seleccionado ya no está disponible.» Módulo no habilitado: «Este módulo no está habilitado para tu empresa.» Empresa sin verificar: «Verifica tu empresa para comenzar a operar.» |

### 4.1 Ventas

Las tres respuestas se arman con una lista blanca de campos. Nunca incluyen costos, ganancia, margen, `efectosInventario` ni valor de inventario. Las fechas vienen como texto ISO, no como objetos de Firestore. Solo se ven las ventas que nacen de una OT (llevan `otId`); para cualquier otra, la venta «no existe». Estos tres callables solo admiten el rol SECRETARIA y no exigen el módulo Taller (sí negocio verificado).

#### `listarVentasSecretaria`

- **Entrada:** `{businessId}`.
- **Salida:** `{ventas, descuentoMaximoPct, diasRecientes}`.
  - `ventas`: lista de resúmenes con `id`, `numero`, `estado`, `fechaVenta`, `numeroOT`, `otId`, `cliente {clienteId, nombreRazonSocial}`, `total`, `moneda`, `montoDecimales`.
  - `descuentoMaximoPct`: tope vigente de descuento (hoy `0`).
  - `diasRecientes`: ventana de ventas confirmadas (hoy `30`).
- **Reglas:** incluye ventas en `borrador` y las `confirmada` de los últimos 30 días, solo de OT. Excluye ventas de otros estados (por ejemplo canceladas). Ordena de la más reciente a la más antigua y devuelve como máximo 200.
- **Errores:** solo los comunes.

#### `obtenerVentaSecretaria`

- **Entrada:** `{businessId, ventaId}`.
- **Salida:** `{venta, historial, descuentoMaximoPct}`.
  - `venta`: `id`, `numero`, `estado`, `fechaVenta`, `fechaDocumento`, `tipoDocumento`, `numeroDocumento`, `condicionesPago`, `observaciones`, `moneda`, `montoDecimales`, `impuestoNombre`, `otId`, `numeroOT`, `cliente`, `items`, `totales`, `auditoria`.
  - `cliente`: `clienteId`, `nombreRazonSocial`, `identificadorFiscal`, `email`, `telefono`.
  - `items[]`: `lineaId`, `codigo`, `nombre`, `unidad`, `tipoItem`, `cantidad`, `precioUnitario`, `descuentoPct`, `descuentoLinea`, `totalLinea`.
  - `totales`: `subtotal`, `descuentoItems`, `descuento`, `descuentoTotal`, `neto`, `afectaIva`, `tasaIva`, `iva`, `total`.
  - `auditoria`: `confirmadoPorUid`, `confirmadoPorPerfil {rol, profileId, profileName}`, `confirmedAt` (texto ISO), `descuentoAplicadoPor {uid, nombre, profileId, profileName, porcentaje, monto}`.
  - `historial[]`: hasta 50 eventos `{tipo, fecha, motivo}`, del más antiguo al más reciente.
- **Errores:** `invalid-argument` («La venta no es válida.») si el id no cumple el formato; `not-found` («No se encontró la venta.») si no existe, es de otro negocio o no viene de una OT.

#### `confirmarVentaSecretaria`

- **Entrada admitida (cualquier otro campo da `invalid-argument`: «La solicitud contiene campos no permitidos.»):**
  - `businessId` y `ventaId` (obligatorios) y `requestId` (obligatorio, formato de la regla común).
  - `descuentoPct` (opcional): número no negativo, con hasta 2 decimales. Es un porcentaje sobre el neto antes de IVA.
  - Campos de documento, todos opcionales y todos texto:
    - `tipoDocumento`: uno de `factura`, `boleta`, `otro`, `sin_documento`.
    - `numeroDocumento`: hasta 120 caracteres.
    - `fechaDocumento`: fecha real de calendario `AAAA-MM-DD`, o texto vacío para dejarla en blanco.
    - `condicionesPago`: hasta 2000 caracteres.
    - `observaciones`: hasta 4000 caracteres.
  - Un valor fuera de rango se rechaza con `invalid-argument` (no se recorta ni se corrige en silencio). Solo se guardan los campos que se envían.
- **Tope de descuento: hoy es 0.** `SECRETARIA_MAX_DISCOUNT_PCT = 0`. Enviar `descuentoPct: 0`, o no enviarlo, es válido y no aplica descuento. Cualquier valor mayor que 0 se rechaza con `invalid-argument`: «El descuento supera el máximo permitido para tu rol.» Un valor negativo, con más de 2 decimales o que no sea número da `invalid-argument`: «El descuento no es válido.» La interfaz debe leer el tope de `descuentoMaximoPct` (de `listarVentasSecretaria` o `obtenerVentaSecretaria`) y no ofrecer un descuento mayor; con el tope actual no debe ofrecer descuento.
- **Reglas de negocio:**
  - Solo confirma ventas generadas desde una OT. Cualquier otra da `not-found` («No se encontró la venta.»).
  - Solo en estado `borrador`. Si la venta ya está confirmada, otra solicitud nueva da `failed-precondition`: «Solo puedes confirmar ventas en borrador.» Repetir la misma solicitud (mismo `requestId`) devuelve el resultado anterior con `idempotent: true`.
  - Si se aplica un descuento (cuando el tope deje de ser 0), la venta no debe tener ya un descuento: si lo tiene, `failed-precondition`: «La venta ya tiene un descuento aplicado.» Queda registrado quién lo aplicó, con su porcentaje y monto.
  - Registra en la venta el perfil con el que confirma (`confirmadoPorPerfil`).
  - **Confirmar descuenta el stock** de las líneas de producto y escribe los movimientos de inventario. Es una operación con efecto real en inventario.
  - Si falta stock o hay un problema de costos, el mensaje de error nunca trae cantidades disponibles, costos, márgenes ni valores de inventario: «Stock insuficiente para <producto>.» o el mensaje genérico «No se pudo confirmar la venta. Avisa a un administrador.»
- **Salida:** `{venta, requestId, idempotent, productosActualizados}`. `venta` tiene la misma forma que en `obtenerVentaSecretaria` (sin `historial`). En la primera confirmación, `venta.auditoria.confirmedAt` puede venir `null` (la marca de tiempo del servidor aún no se resolvió); para verlo, volver a pedir la venta.
- **Errores relevantes:** `invalid-argument` (entrada), `not-found`, `failed-precondition` (estado, descuento, stock, costos), `already-exists` («La solicitud ya fue usada para otra venta.»).

### 4.2 Ingreso: cliente, vehículo y OT

#### `listarClientesSeleccionablesTaller`

- **Entrada:** `{businessId}`.
- **Salida:** `{clientes: [{clienteId, negocioId, nombreRazonSocial, estado}]}`. Solo clientes activos, ordenados por nombre. No trae teléfono, correo ni identificación fiscal.

#### `crearCliente`

- **Entrada:** `{businessId, cliente}`. Campos admitidos de `cliente`: `tipoCliente`, `rut`, `paisCodigo`, `identificadorFiscalTipo`, `identificadorFiscalValor`, `nombreRazonSocial`, `giro`, `email`, `telefono`, `direccion`, `regionCodigo`, `regionNombre`, `comunaCodigo`, `comunaNombre`, `personaContacto`, `notas`. Otro campo da `invalid-argument`.
- **Obligatorios:** `tipoCliente` (`persona` o `empresa`), identificación fiscal válida del país del negocio (en `identificadorFiscalValor` o `rut`) y `nombreRazonSocial`. El país lo toma el servidor del negocio, no de lo que envíe el cliente.
- **Reglas:** `giro` y `personaContacto` solo se guardan si es `empresa`. El correo, si se informa, debe ser válido. El teléfono se valida y normaliza según el país. Queda en estado `activo`.
- **Salida:** `{cliente: {clienteId, negocioId, ...campos normalizados, estado: "activo"}}`.
- **Errores:** `invalid-argument` (datos), `already-exists` («Ya existe un cliente con esta identificación fiscal en el negocio.»), `failed-precondition` si el cliente existe archivado («Ya existe un cliente archivado con esta identificación fiscal. Debes reactivarlo.»; SECRETARIA no puede reactivarlo: debe avisar a un administrador).
- Este callable es del Core: no exige el módulo Taller.

#### `crearVehiculo`

- **Entrada:** `{businessId, requestId, vehiculo}`. `vehiculo`: `clienteId`, `patente`, `vin` (opcional), `marca`, `modelo`, `anio`, `color`, `tipo`.
  - `patente`: se valida con el formato del país del negocio.
  - `anio`: entero de 4 dígitos entre 1900 y el año actual más uno.
  - `tipo`: `sedan`, `hatchback`, `suv`, `pickup`, `station_wagon`, `furgon`, `van`, `coupe`, `convertible` u `otro`.
  - `marca` y `color` solo admiten letras; `modelo` es texto libre.
- **Salida:** `{vehiculo: {vehiculoId, negocioId, clienteId, patente, vin, marca, modelo, anio, color, tipo}, sinCambios}`.
- **Errores:** `invalid-argument` (datos), `not-found` / `failed-precondition` (cliente inexistente o de otro negocio), `already-exists` («Ya existe un vehículo con esta patente en el negocio.» o con este VIN).

#### `crearOrdenTrabajo`

- **Entrada:** `{businessId, requestId, ordenTrabajo: {vehiculoId}}`. Ningún otro campo en `ordenTrabajo`.
- **Salida:** `{ordenTrabajo: {otId, negocioId, numeroOT, vehiculoId, clienteId, estado, estadoAprobacion, plazaId, moneda, recepcion, creadoPorUid, actualizadoPorUid}, sinCambios}`. La OT nace con `estado: "ingresada"`, `estadoAprobacion: "pendiente"`, `plazaId: null` y `recepcion: null`. El cliente se toma del propietario actual del vehículo. `numeroOT` tiene el formato `OT-000001`.
- **Errores:** `invalid-argument`, `not-found` («No se encontró el vehículo.»), `failed-precondition` (vehículo o propietario de otro negocio o inexistente), `already-exists` (el `requestId` se usó con otros datos).

### 4.3 Recepción

#### `registrarRecepcionOrdenTrabajo`

- **Entrada:** `{businessId, otId, recepcion}`. `recepcion`:
  - `motivoCliente`: texto obligatorio, hasta 1000 caracteres.
  - `kilometraje`: entero entre 0 y 2.000.000.
  - `nivelCombustible`: `Reserva`, `1/4`, `1/2`, `3/4` o `Lleno`.
  - `testigosEncendidos`: verdadero o falso. `testigos`: lista de sensores, que debe estar vacía si no hay sensores encendidos y tener al menos uno si los hay. Valores: `check-engine`, `abs`, `airbag`, `bateria`, `aceite`, `temperatura`, `frenos`.
  - `ingresaNombre`: quien deja el vehículo (hasta 120 caracteres).
  - `ingresaDocumento`: documento de identidad de quien lo deja (hasta 20 caracteres; RUT válido en Chile). Es obligatorio la primera vez; en una actualización puede ir vacío si ya hay uno guardado.
- **Reglas de negocio:**
  - La primera recepción solo se registra desde una OT en `ingresada` y exige las siete fotos de recepción ya subidas (seis exteriores y el tablero).
  - Después puede actualizarse mientras la OT no esté en `pendiente_entrega`, `cerrada` ni `cancelada`.
  - Al registrar la primera recepción, la OT pasa a `en_cola` (sin plaza) o `en_diagnostico` (con plaza).
  - Si los datos no cambian, devuelve `sinCambios: true` sin escribir.
  - El documento de identidad no vuelve en la respuesta; solo se indica `ingresaTieneDocumento: true`.
- **Salida:** `{ordenTrabajo: {otId, negocioId, numeroOT, vehiculoId, clienteId, estado, estadoAprobacion, plazaId, moneda, recepcion, sinCambios}}`.
- **Errores:** `invalid-argument` (datos), `not-found` (OT), `failed-precondition` («Faltan fotos de recepción: …», «La recepción solo puede registrarse desde una OT ingresada.», «Esta OT ya no permite modificar la recepción.»).

#### `fotosRecepcionOT`

- **Entrada:** `{businessId, otId, operacion, zona, imagen?, danos?}`. Campos no listados dan `invalid-argument`.
- **Zonas (`zona`):** `delantera`, `lateral-izquierdo-delantero`, `lateral-izquierdo-trasero`, `lateral-derecho-delantero`, `lateral-derecho-trasero`, `trasera` (exteriores) y `tablero`.
- **`operacion: "subir"`:**
  - `imagen`: JPEG en base64, de hasta 2 MiB. Se eliminan los metadatos (EXIF) antes de guardar.
  - `danos`: obligatorio en las seis zonas exteriores y no admitido en `tablero`. Forma: `{conDanos: boolean, marcas: [{x, y, nota}]}`. Sin daños, `marcas` va vacío. Con daños, al menos una marca (hasta 20 por zona); `x` e `y` entre 0 y 1; `nota` obligatoria, hasta 200 caracteres.
  - Cada zona se fotografía una sola vez y queda sellada con fecha y usuario. Repetir exactamente la misma foto y daños devuelve `sinCambios: true`; otra foto en la misma zona da `failed-precondition`.
  - Solo se puede subir antes de aprobar el ingreso: con la OT en `pendiente_entrega`, `cerrada` o `cancelada`, o con `estadoAprobacion` igual a `aprobada`, da `failed-precondition`: «Las fotos de recepción solo se registran antes de aprobar el ingreso.»
  - **Salida:** `{zona, sinCambios, subidaPorNombre}`.
- **`operacion: "leer"`:** devuelve `{zona, imagen}` (base64). `not-found` («La foto no está disponible.») si la zona no tiene foto. Funciona en cualquier estado de la OT.
- **Errores:** `invalid-argument` (zona, imagen o daños), `not-found` (OT o foto), `failed-precondition`.

### 4.4 Entrega

#### `entregaOT`

- **Entrada:** `{businessId, otId, operacion, zona?, imagen?}`. Una `operacion` desconocida o un campo no listado da `invalid-argument`. `zona` y `imagen` solo se usan en `subir` y `leer` (las zonas son las mismas siete de la recepción).
- **Operaciones:**

| `operacion` | En qué estado de la OT | Qué devuelve |
|---|---|---|
| `estado` | Cualquiera. | `{fotos, faltantes, entregada, receptorNombre, entregadaPorNombre, entregadaEn, conObservaciones}`. `fotos` es la lista de las siete zonas con `zona`, `etiqueta`, `completa`, `subidaPorNombre`, `subidaEn`. `faltantes` son las etiquetas de las zonas sin foto. |
| `subir` | Solo `pendiente_entrega`. Fuera de ese estado: `failed-precondition` («Las fotos de entrega se registran cuando el vehículo está pendiente de entrega.»). | `{zona, sinCambios, subidaPorNombre}`. JPEG en base64 de hasta 2 MiB, sin metadatos. Cada zona se sube una vez y queda sellada: repetir la misma foto da `sinCambios: true`; otra distinta da `failed-precondition`. No lleva daños. |
| `leer` | Cualquiera. | `{zona, imagen, subidaPorNombre, subidaEn}`. `not-found` si la zona no tiene foto. |
| `contacto` | Cualquiera. | `{nombre, telefono, telefonoInternacional}`. Teléfono del cliente de la OT (`null` si no tiene uno válido); sirve para llamar o abrir WhatsApp. |
| `ingreso` | Solo `pendiente_entrega` o `cerrada`. En otro estado: `permission-denied` («El documento de quien entregó el vehículo se consulta cuando la OT está pendiente de entrega o cerrada.»). | `{nombre, documento}` de quien dejó el vehículo. `not-found` si la recepción no lo registra. |
| `acta` | Solo `pendiente_entrega` o `cerrada`. En otro estado: `permission-denied` («El acta de entrega se consulta cuando la OT está pendiente de entrega o cerrada.»). | `{receptorNombre, receptorDocumento, observaciones, conforme, entregadaPorNombre, entregadaEn}`. `not-found` («La entrega aún no se registra.») mientras no se haya registrado la entrega, por lo que en la práctica solo responde con la OT `cerrada`. |

- Las fotos de entrega y el acta solo las toca el servidor.
- **Errores comunes del callable:** `invalid-argument` (operación, zona o imagen), `not-found` (OT, foto o acta), `failed-precondition`, `permission-denied` (estado, para `ingreso` y `acta`).

#### `registrarEntregaOT`

- **Entrada:** `{businessId, otId, requestId, expectedActualizadoEn, entrega}`. No admite `motivo` ni otros campos.
  - `expectedActualizadoEn`: entero con la fecha de última actualización de la OT en milisegundos (el valor de `actualizadoEn` de la OT que la pantalla acaba de leer). Si falta o no es entero: `invalid-argument` («Actualiza la ficha antes de continuar.»).
  - `entrega`: `{receptorNombre, receptorDocumento, observaciones?, conforme}`.
    - `receptorNombre`: obligatorio, hasta 120 caracteres.
    - `receptorDocumento`: obligatorio, hasta 20 caracteres; RUT válido en Chile.
    - `observaciones`: opcional, hasta 1000 caracteres.
    - `conforme`: debe ser exactamente `true`. Si no, `invalid-argument` («Confirma que el cliente revisó el vehículo y lo recibe.»).
- **Reglas de negocio:**
  - Solo con la OT en `pendiente_entrega`; en otro estado, `failed-precondition` («Solo se puede registrar la entrega de una OT pendiente de entrega.»).
  - Exige las siete fotos de entrega: si faltan, `failed-precondition` («Faltan fotos de entrega: …»).
  - Si la OT cambió desde que la pantalla la leyó, `aborted` («El orden de trabajo cambió en otra sesión. Actualiza la ficha antes de continuar.»).
  - Efectos: la OT pasa a `cerrada`, la plaza queda libre (y la siguiente OT aprobada que espera puede ocupar la plaza), el enlace de seguimiento del cliente se desactiva y se guarda el acta con quién retira.
  - Repetir el mismo `requestId` con los mismos datos devuelve el resultado anterior con `sinCambios: true`.
- **Salida:** `{otId, estado: "cerrada", estadoAprobacion, plazaId: null, otPromovidaId?}`. `otPromovidaId` solo aparece si otra OT pasó a ocupar la plaza.
- **Errores:** `invalid-argument`, `not-found`, `failed-precondition`, `aborted`, `already-exists` (el `requestId` se usó con otros datos).

#### `seguimientoOT`

- **Entrada:** `{businessId, otId, operacion: "enlace"}`. Cualquier otra operación o campo da `invalid-argument`.
- **Salida:** `{url, urlConsulta, activo: true}`. `url` es el enlace único del cliente a su OT (sin sesión); `urlConsulta` es la dirección pública de consulta con patente y RUT. Si el enlace ya existía, devuelve el mismo.
- **Reglas:** solo cuando la OT tiene el ingreso aprobado y está en `en_reparacion` o `pendiente_entrega`; si no, `failed-precondition` («El enlace de seguimiento se activa cuando el ingreso está aprobado y comenzó la ejecución.»). El enlace deja de funcionar al registrar la entrega o anular la OT. La vista pública no muestra montos, técnico, plaza, fotos ni datos personales.
- **Errores:** `not-found` (OT), `failed-precondition`, `aborted` (si no se pudo generar el enlace tras reintentos).

---

## 5. Lo que SECRETARIA no puede hacer y el error que recibe

Toda llamada a un callable de negocio que no admite el rol SECRETARIA termina en `permission-denied` con el mensaje «No tienes acceso al negocio seleccionado.» (las excepciones están indicadas en la tabla). La lectura por SDK de una colección cerrada también termina en `permission-denied` (el SDK de Firestore lo informa con su mensaje estándar). La interfaz **no debe ofrecer** estas acciones ni leer estos datos.

| Acción | Callable o ruta | Resultado para SECRETARIA |
|---|---|---|
| Aprobar, rechazar o enviar a aprobación un ingreso | `aprobarOT`, `rechazarOT`, `enviarOTAprobacion`, `revalidarDisponibilidadOT`, `obtenerResumenAprobacionOT` | `permission-denied` |
| Finalizar la reparación | `finalizarReparacionOT` | `permission-denied` |
| Cancelar una OT | `cancelarOT` | `permission-denied` |
| Ver historial de la OT y eventos de cierre | `obtenerHistorialOT`, `obtenerEventosCierreOT` | `permission-denied` |
| Diagnósticos (crear, editar, completar) | `registrarDiagnostico`, `actualizarDiagnostico`, `completarDiagnostico` | `permission-denied` (los diagnósticos sí se pueden leer por SDK) |
| Servicios, productos y repuestos de la OT | `crearServicioOT`, `actualizarServicioOT`, `eliminarServicioOT`, `iniciarServicioOT`, `completarServicioOT`, `reabrirServicioOT`, `definirRepuestosServicioOT`, `agregarProductoOT`, `actualizarProductoOT`, `eliminarProductoOT` | `permission-denied` |
| Fotos «antes» y «después» de un servicio | `fotosServicioOT` | `permission-denied` |
| Hallazgos de la ejecución | `hallazgosOT` (todas sus operaciones) | `permission-denied` |
| Catálogo y personas asignables de Taller | `listarCatalogoTaller`, `listarPersonasAsignablesTaller` | `permission-denied` |
| Plazas: crear, editar, activar, inactivar, asignar, liberar | `crearPlazaTaller`, `actualizarPlazaTaller`, `activarPlazaTaller`, `inactivarPlazaTaller`, `asignarPlazaOT`, `liberarPlazaOT` | `permission-denied` |
| Editar un vehículo o cambiar su propietario | `actualizarVehiculo`, `cambiarPropietarioVehiculo` | `permission-denied` |
| Editar, archivar, reactivar, eliminar un cliente o ver su historial | `actualizarCliente`, `archivarCliente`, `reactivarCliente`, `eliminarCliente`, `obtenerHistorialCliente` | `permission-denied` |
| Cualquier otra venta que no sea de una OT, o crear, editar o cancelar ventas | `crearVenta`, `cancelarVentaBorrador` y demás de Ventas | `permission-denied` |
| Inventario, compras, proveedores, finanzas, reportes, cotizaciones, proyectos | Callables y colecciones de esos módulos | `permission-denied` |
| Datos de empresa y administración del negocio | Perfil de empresa, eliminar negocio, miembros | Rechazo (`permission-denied`); `updateBusinessProfile` y `deleteBusiness` validan el rol dentro de la función, con otro mensaje |
| Consola de plataforma | Callables de plataforma | `permission-denied` con otro mensaje («Se requiere autoridad de plataforma.»); exigen ser superadministrador |

Dentro de los callables que sí admite, hay límites por estado de la OT (el error no es por rol):

- Subir fotos de recepción: solo antes de aprobar el ingreso.
- Subir fotos de entrega y registrar la entrega: solo con la OT en `pendiente_entrega`.
- Ver el documento de quien ingresó el vehículo y el acta de entrega: solo con la OT en `pendiente_entrega` o `cerrada` (`permission-denied`).
- Descuento en la confirmación de ventas: hoy ninguno (tope 0).

Datos que SECRETARIA nunca recibe: costos, ganancia, margen, valor de inventario, cantidades disponibles de stock en los errores, precios congelados de los servicios y el historial interno de las OT.

---

## 6. Notas para la interfaz

1. **No leer `ventas` por SDK.** Está cerrada. Usar `listarVentasSecretaria`, `obtenerVentaSecretaria` y `confirmarVentaSecretaria`. Tampoco leer `movimientosInventario`, `inventario` ni `servicios` por SDK.
2. **La configuración sí es legible por SDK** (`negocios/{id}/configuracion/*`, y el documento del negocio). Se puede usar, por ejemplo, para la moneda o los impuestos que se muestran. No se puede leer `negocios/{id}/config` ni `negocios/{id}/empresa`.
3. **El documento de identidad solo en `pendiente_entrega` o `cerrada`.** No llamar a `entregaOT` con `acta` o `ingreso` en otros estados: devuelve `permission-denied`. Además, `acta` solo trae datos con la OT `cerrada` (antes de entregar, `not-found`). El documento de quien deja el vehículo se informa en la recepción, pero no vuelve en ninguna respuesta de recepción.
4. **El estado de la OT sale del SDK.** La lista y la ficha se leen de `ordenesTrabajo` (lectura permitida). El campo `estado` decide qué acciones mostrar: `ingresada` (falta recepción), `en_cola` / `en_diagnostico` / `esperando_aprobacion` / `esperando_repuestos` / `en_reparacion` (en proceso, sin acciones de SECRETARIA salvo contacto, enlace y lectura de fotos), `pendiente_entrega` (fotos de entrega y registrar la entrega), `cerrada` y `cancelada` (solo consulta).
5. **Concurrencia en la entrega.** Pasar a `registrarEntregaOT` el `actualizadoEn` de la OT, en milisegundos, tal como se leyó. Si da `aborted`, recargar la OT y volver a intentar.
6. **Idempotencia.** Generar un `requestId` nuevo por cada intento de creación o confirmación y reutilizarlo en un reintento de la misma operación.
7. **Respuestas parciales.** Las respuestas de ventas son una lista blanca: un campo nuevo no aparece hasta que se agregue en el backend. Las fechas llegan como texto ISO.
8. **Módulo Taller.** Las lecturas de Taller y los callables de vehículos y OT fallan si el módulo `taller` no está habilitado. `crearCliente` y los de ventas no dependen de ese módulo.
9. **Errores.** Mostrar el mensaje que devuelve el callable (está en español y no contiene datos sensibles). Para `permission-denied` por rol o por colección cerrada, la interfaz no debería haber ofrecido la acción.
10. **Fotos.** Se envían y se reciben en base64 por callable, no por Storage. Límite de 2 MiB por foto y solo JPEG.
11. **Diseño y pruebas.** La interfaz nueva debe usar los tokens y componentes compartidos (reglas de `AGENTS.md`) y pasar los smokes de la sección 8.

---

## 7. Pendientes conocidos

Estos puntos están abiertos y no existen en el código actual salvo donde se indica:

1. **Firma de quien retira.** La entrega registra nombre, documento, observaciones y conformidad (`conforme`), pero no hay captura de firma. No existe ningún campo de firma en `registrarEntregaOT` ni en el acta.
2. **Paso «Prueba».** No existe en el flujo de la OT. Los estados actuales son `ingresada`, `en_cola`, `en_diagnostico`, `esperando_aprobacion`, `esperando_repuestos`, `en_reparacion`, `pendiente_entrega`, `cerrada` y `cancelada`; no hay un estado de prueba antes de la entrega. Queda por definir si se agrega y quién lo registra.
3. **Tope de descuento.** `SECRETARIA_MAX_DISCOUNT_PCT` vale 0: ningún descuento hasta que el dueño del negocio defina el tope. El código ya soporta un descuento porcentual sobre el neto antes de IVA con registro de quién lo aplicó; falta fijar el valor. Cuando cambie, hay que revisar los smokes de ventas y la interfaz.
4. **Servicios de la OT cerrada (`servicios`).** La subcolección `ordenesTrabajo/{otId}/servicios` está cerrada a SECRETARIA porque, al finalizar la OT, cada servicio guarda `precioUnitario` (y `productos[].precioUnitario`) congelados. Está pendiente la decisión del dueño sobre si abrirla, abrir una vista sin precios, o mantenerla cerrada. Mientras tanto, la interfaz no puede listar los servicios de una OT para SECRETARIA.
5. **Interfaz sin abrir.** Faltan los permisos de pantalla de la sección 2.2, las rutas y las pantallas.
6. **Hallazgo anotado en la etapa 3b, sin cambiar:** `cancelarOT` solo exige la capacidad `operate`, que TECNICO y MEMBER tienen. No afecta a SECRETARIA, pero se dejó anotado en `functions/workOrderPersistence.js`.

---

## 8. Cómo comprobar este contrato

Los smokes que fijan lo descrito aquí (se ejecutan desde la raíz del proyecto):

- `npm run test:rbac`: roles, permisos de pantalla y lista exacta de callables que admiten a SECRETARIA (`scripts/secretaria-callables-smoke.mjs`).
- `npm run test:rules`: lecturas permitidas y denegadas en Firestore (`scripts/secretaria-rules-smoke.mjs`; usa emuladores).
- `npm run test:secretaria-sales`: lista blanca y errores de ventas.
- `npm run test:secretaria-taller`: comportamiento de Taller con emuladores.

Si un callable nuevo admite a SECRETARIA, o una colección nueva se abre a su lectura, estos smokes fallan hasta que se actualicen a propósito, y este documento debe actualizarse con ellos.
