# Flujo de órdenes de Clínica Veterinaria

## Entradas al flujo

- Con cita. Desde **Agenda**, Recepción veterinaria puede agendar, asignar al profesional y marcar al paciente como **Presente** al llegar. Si el paciente faltó, usa **Marcar ausente** desde la hora de la cita. Si avisó que no vendrá, usa **Cancelar cita**. Las ausencias y cancelaciones liberan el horario.
- Sin cita. En **Órdenes de atención**, Recepción veterinaria selecciona **Recibir sin cita**, elige un paciente registrado e indica hora, prioridad y motivo. **Recibir y enviar a triage** registra el ingreso como **Pendiente de triage**.
- Emergencia. Selecciona **Nueva emergencia** en Órdenes de atención. Usa un paciente registrado y confirma la prioridad de recepción. El sistema la presenta primero en la cola, según la prioridad registrada y la hora de llegada.
- Solo compra. Desde **Órdenes de atención**, selecciona **Venta directa**. En Recepción veterinaria, este botón abre **Nueva venta** en el panel de **Ventas**. Una venta de mostrador no crea cita ni orden clínica.

## Desde la recepción hasta el cierre

1. Cuando la clínica tiene a alguien activo con perfil de Técnico veterinario, las citas marcadas como presentes y los ingresos sin cita de Recepción veterinaria aparecen en su lista **Triage pendiente**. Sin un técnico activo, cada Veterinario ve ahí sus propias citas y los ingresos sin cita aún sin asignar, desde **Mis órdenes**. Para una cita, Recepción veterinaria puede asignar o cambiar al profesional antes de generar la orden.
2. Quien realiza el triage registra los signos, selecciona un box disponible e indica el tipo de atención. En un ingreso sin cita, el Técnico veterinario elige al responsable. Si un Veterinario realiza el triage, la orden queda a su nombre. Al guardar se reserva el box y la orden queda en **Mis órdenes → En espera**. Propietario o Administrador también puede completar el triage de una cita. En una emergencia, la asignación se hace desde la orden.
3. El profesional asignado inicia la consulta con su cuenta. La pantalla muestra los datos de la orden y hasta tres atenciones anteriores finalizadas del paciente. La ficha conserva el historial completo y las fotos.
4. Completa el registro clínico y guarda el borrador cuando corresponda. También puedes registrar fotos y marcas.
5. Desde **Recetas veterinarias**, el profesional asignado puede ingresar los medicamentos, dosis, frecuencia, duración e indicaciones que él determine. La aplicación guarda la receta emitida, su autor y su fecha en el historial. Usa **Imprimir receta** desde la atención o el historial para abrir la hoja A4 con los datos guardados y el espacio de firma y timbre.
6. En **Servicios y productos utilizados**, registra la consulta y los medicamentos o productos efectivamente usados, con sus cantidades. Los medicamentos que solo se recetaron quedan en la receta.
7. Cierra la atención. Se libera el box y, cuando existe una cita vinculada, esta refleja el cierre. La orden finalizada aparece en el historial y genera una venta en borrador a nombre del tutor.
8. Recepción veterinaria puede abrir la venta de la atención desde **Ventas** en el menú lateral, revisar los productos y servicios y pulsar **Confirmar venta**. Los perfiles generales de Ventas también pueden confirmarla desde su panel. Los ítems se cargan con el precio de inventario al cierre. Al confirmar se descuenta el stock de los productos. Si falta stock, la venta sigue **Preparada** y la atención sigue cerrada.

## Compatibilidad y permisos de revisión

Se conservan las atenciones anteriores y sus fotos. Las nuevas órdenes usan un identificador de atención propio y la cita es opcional. La consulta debe incluir al menos un servicio o producto del catálogo para generar la venta. Las atenciones del flujo anterior que se cierran sin ítems siguen guardándose en el historial.

Propietario y Administrador gestionan la agenda, la recepción y las asignaciones. Para incorporar un veterinario, crea un perfil en **Empleados → Perfiles y permisos** y activa **Veterinaria · atenciones asignadas**. El perfil puede asignarse al invitar o desde **Usuarios con acceso**.

Con ese perfil, cada profesional dispone de **Mis citas** y **Mis órdenes**. Puede consultar la ficha y las atenciones finalizadas del paciente vinculado a una cita u orden propia, incluso cuando otro profesional lo atendió anteriormente. Las órdenes propias finalizadas siguen disponibles como referencia clínica. Una cita cancelada o ausente por sí sola no concede acceso a la ficha. Reasignar una cita u orden cambia la visibilidad al nuevo responsable.

El profesional inicia, registra y cierra las órdenes asignadas a su cuenta que ya tienen box y tipo de atención. Desde la consulta puede registrar fotos, emitir recetas y consultar el catálogo de servicios y productos para registrar su uso clínico. La creación del borrador forma parte del cierre. Los permisos de Ventas controlan quién puede revisar y confirmar el documento comercial.

En cada clínica verificada con Veterinaria habilitada, **Recepción veterinaria** y **Técnico veterinario** aparecen automáticamente en **Empleados**. El Propietario o Administrador puede elegirlos al invitar a una persona o al cambiar su perfil en **Usuarios con acceso**. Cada perfil tiene una pantalla operativa en Veterinaria.

- **Recepción veterinaria.** Su inicio es **Resumen clínico**, con las citas del día, las órdenes pendientes y la actividad clínica. **Agenda**, **Órdenes de atención**, **Recepción veterinaria** y **Ventas** están en el menú lateral. **Recepción veterinaria** reúne **Boxes**, **Pacientes** y **Clientes**. En **Pacientes → Registrar paciente** puede elegir o registrar al tutor, completar los datos y antecedentes iniciales e ingresar el microchip y una foto opcional con el formulario de cuatro pasos. En **Órdenes de atención** registra los ingresos sin cita para triage y puede asignar profesional, box y tipo de atención al registrar una emergencia.
- **Técnico veterinario.** Consulta los ingresos pendientes en **Recepción veterinaria → Agenda**, registra la prioridad y los signos, y elige box y tipo de atención. En los ingresos sin cita también elige al profesional. Puede pulsar **Actualizar** para ver llegadas nuevas mientras tiene la pantalla abierta.
- **Veterinario.** Con un Técnico veterinario activo, inicia sus atenciones desde las órdenes que le asignen. Si la clínica queda sin Técnico veterinario activo, puede abrir **Mis órdenes → Triage pendiente**, completar el triage de sus citas o tomar un ingreso sin cita y luego iniciar la atención.

Estos permisos operativos consultan los datos necesarios para cada tarea. El acceso a fichas clínicas, fotos, diagnósticos, recetas y cierre corresponde al perfil veterinario y a sus asignaciones.
En **Pacientes**, Recepción veterinaria puede buscar por nombre, especie, tutor, RUT completo o microchip. **Ver ficha** muestra los datos administrativos y la foto de perfil de la mascota. El historial y las fotos clínicas se consultan desde los perfiles clínicos autorizados.

En **Ventas**, Recepción veterinaria ve las ventas de las atenciones cerradas de su clínica y las ventas directas que ella preparó. Puede filtrar por **Origen**. **Nueva venta** abre el registro y deja la venta como **Preparada**. Al abrir el número de venta puede revisar ítems y totales y confirmar la operación. El listado muestra el nuevo estado después de la confirmación.

Valida con el equipo los tipos de atención y el formato de receta que la clínica quiera entregar. El ingreso de emergencia parte de un paciente registrado.

## Boxes de atención

Desde **Órdenes de atención → Boxes de atención**, Propietario, Administrador y Recepción veterinaria pueden agregar boxes por nombre, por ejemplo **Box 1**, **Box Cirugía** o **Box Emergencia**. Recepción veterinaria también puede crearlos desde **Recepción veterinaria → Boxes**. Los nombres distinguen espacios físicos de esa empresa y no se pueden duplicar por cambios de mayúsculas o espacios.

- **Libre.** Está disponible para asignar a una orden.
- **Reservado.** Tiene una orden en espera. El panel muestra el paciente y el profesional a cargo.
- **En uso.** El profesional ya inició la atención. El panel enlaza la orden y conserva los datos de la asignación.

Al reasignar, cancelar o cerrar una orden se libera el box anterior. El servidor impide que dos órdenes tomen el mismo box. Las órdenes antiguas conservan su nombre y, si están activas, figuran en el panel hasta que termine su asignación. Para utilizar ese nombre en una orden nueva, agrégalo al catálogo.

## Horarios de atención y cupos

El Propietario puede abrir **Agenda → Configurar horarios** y guardar el horario general y el de cada veterinario. **Tramo diurno** carga bloques de 30 minutos de 08:00 a 20:00. **Tramo nocturno** cubre desde las 20:00 hasta las 08:00 del día siguiente. Puedes cargar ambos para cubrir las 24 horas y usar **Aplicar a toda la semana** para repetirlos. Los bloques se pueden editar o quitar antes de guardar. Un día sin tramos queda cerrado.

**Ver turno nocturno** muestra primero la noche del día elegido y después la madrugada en la fecha siguiente. Por ejemplo, el turno que empieza el miércoles muestra de 20:00 a medianoche en miércoles y de 00:00 a 08:00 en jueves. Usa **Ver día completo** para consultar todos los bloques de una fecha.

Guarda el horario general antes de configurar el de los veterinarios. Cada tramo debe quedar entero dentro de la apertura de la clínica. Las plantillas avisan cuando omiten bloques fuera de horario. Si un tramo editado queda fuera o atraviesa una pausa, el formulario indica el día y bloquea el guardado. Agenda calcula los cupos usando el horario general vigente.

Una vez guardado el horario general, selecciona un profesional y una fecha al agendar o reprogramar. La lista muestra cupos de 30 minutos que caben dentro de ambos horarios, en la hora local de la clínica. Los profesionales con horario pendiente de configurar aún no tienen cupos. El control agendado al cerrar una atención usa los mismos cupos del veterinario que atendió.

Dos veterinarios pueden tener citas a la misma hora. El sistema reserva un cupo por profesional y lo libera si se cancela, se marca ausente o se reprograma la cita. Las citas anteriores a la configuración conservan sus datos y ocupan su horario mientras sigan vigentes.

## Agenda pública para tutores

La agenda pública comienza desactivada. Solo el Propietario puede activar o pausar el enlace desde **Agenda → Agenda pública**. La página abre sin cuenta y muestra, por fecha y veterinario, los cupos futuros que caben en ambos horarios y siguen disponibles.

El tutor elige una hora e ingresa su nombre, el de la mascota, el motivo y un teléfono o correo. Recepción, Propietario o Administrador revisa **Solicitudes pendientes**, vincula una ficha registrada y pulsa **Confirmar cita** o rechaza la solicitud. En una primera visita, registra al tutor y a la mascota antes de confirmar. Los datos de contacto de la solicitud sirven para comunicarse con el tutor y se conservan separados de su ficha de Cliente. Las solicitudes se muestran desde la más antigua. Cada clínica puede tener hasta 100 pendientes y libera un cupo al confirmar o rechazar una solicitud.

El cupo se reserva al confirmar. Si el horario cambió o ya se reservó, la solicitud sigue pendiente para que Recepción contacte al tutor. Al confirmar, la cita entra en la Agenda y usa el flujo de avisos habitual si el tutor tiene correo y los avisos están habilitados.

## Confirmación y recordatorio de citas por correo

Al agendar en **Agenda**, se registra una confirmación para el correo del tutor vinculado en **Clientes**. Al cambiar el horario se registra una confirmación con el nuevo horario y se actualiza el recordatorio. El aviso incluye el nombre de la clínica y de la mascota, la fecha y la hora local.

El recordatorio se envía 24 horas antes. Para citas agendadas con hasta 24 horas de anticipación se envía una hora antes, si queda más de una hora. Las citas más próximas reciben la confirmación. El sistema conserva la cita cuando falta el correo y omite los avisos de citas canceladas, ya recibidas o vencidas al procesar la cola.

### Activación para Mauricio

1. Publicar el índice de grupo de colecciones de `avisosCitasVeterinarias.procesarEn` definido en `firestore.indexes.json` y esperar a que esté disponible.
2. Verificar los secretos `RESEND_API_KEY` y `RESEND_FROM_EMAIL` del proyecto y el dominio del remitente. Definir `VETERINARY_APPOINTMENT_EMAILS_ENABLED=true` en el entorno de Functions si los avisos se deben activar en ese despliegue.
3. Desplegar `guardarCitaVeterinaria` y la Function programada `enviarAvisosCitasVeterinarias` con Cloud Scheduler habilitado. La Function procesa avisos pendientes cada minuto y omite el envío en emuladores. Al activarla, puede procesar avisos pendientes de citas futuras.
4. Para revisar la integración, ejecutar `npm run test:veterinary-appointment-notices`. Usa un proveedor simulado, y valida la confirmación, la zona horaria, el recordatorio, la reprogramación, la cancelación y los reintentos sin correos duplicados.

El canal implementado es correo. La entrega por WhatsApp requiere integrar un proveedor de mensajería.
