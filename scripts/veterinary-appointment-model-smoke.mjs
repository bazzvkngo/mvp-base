import assert
  from "node:assert/strict";

import {
  buildVeterinaryAppointmentMutationPayload,
  getVeterinaryAppointmentFieldErrors,
  hasVeterinaryAppointmentSlotConflict,
} from "../src/features/veterinary/domain/appointmentModel.mjs";
import {
  getVeterinaryAppointmentsForDay,
  getVeterinaryScheduleDay,
} from "../src/features/veterinary/agenda/veterinaryAppointmentPresentation.mjs";
import {
  addVeterinarySchedulePreset,
  getVeterinaryScheduleSlots,
  getVeterinaryRangesOutsideClinicHours,
  normalizeVeterinaryWeeklyHours,
} from "../src/features/veterinary/domain/veterinaryScheduleModel.mjs";


function getFutureDate(
  daysToAdd = 1
) {
  const date =
    new Date();

  date.setDate(
    date.getDate() +
      daysToAdd
  );

  const year =
    date.getFullYear();

  const month =
    String(
      date.getMonth() + 1
    ).padStart(
      2,
      "0"
    );

  const day =
    String(
      date.getDate()
    ).padStart(
      2,
      "0"
    );

  return `${year}-${month}-${day}`;
}


const futureDate =
  getFutureDate(2);


/*
 * 1. Reserva válida
 */

const validPayload =
  buildVeterinaryAppointmentMutationPayload({
    pacienteId:
      "paciente-001",

    tutorClienteId:
      "cliente-001",

    fecha:
      futureDate,

    hora:
      "10:30",

    motivo:
      "  Control   general  ",

    observaciones:
      "Paciente llega para control.",


    /*
     * Estos campos NO
     * deben entrar al payload.
     */

    negocioId:
      "NEGOCIO-FALSO",

    businessId:
      "BUSINESS-FALSO",

    estado:
      "completada",

    creadoPorUid:
      "UID-FALSO",
  });


assert.equal(
  validPayload.pacienteId,
  "paciente-001"
);


assert.equal(
  validPayload.tutorClienteId,
  "cliente-001"
);


assert.equal(
  validPayload.fecha,
  futureDate
);


assert.equal(
  validPayload.hora,
  "10:30"
);


assert.equal(
  validPayload.motivo,
  "Control general"
);


assert.equal(
  "businessId" in
    validPayload,
  false
);


assert.equal(
  "negocioId" in
    validPayload,
  false
);


assert.equal(
  "estado" in
    validPayload,
  false
);


assert.equal(
  "creadoPorUid" in
    validPayload,
  false
);


/*
 * 2. Campos obligatorios
 */

const requiredErrors =
  getVeterinaryAppointmentFieldErrors({
    pacienteId: "",
    tutorClienteId: "",
    fecha: "",
    hora: "",
    motivo: "",
  });


assert.ok(
  requiredErrors.pacienteId
);


assert.ok(
  requiredErrors.tutorClienteId
);


assert.ok(
  requiredErrors.fecha
);


assert.ok(
  requiredErrors.hora
);


assert.ok(
  requiredErrors.motivo
);


/*
 * 3. Hora inválida
 */

const invalidTimeErrors =
  getVeterinaryAppointmentFieldErrors({
    pacienteId:
      "paciente-001",

    tutorClienteId:
      "cliente-001",

    fecha:
      futureDate,

    hora:
      "27:90",

    motivo:
      "Control",
  });


assert.ok(
  invalidTimeErrors.hora
);


/*
 * 4. Fecha pasada
 */

const yesterday =
  getFutureDate(-1);


const pastDateErrors =
  getVeterinaryAppointmentFieldErrors({
    pacienteId:
      "paciente-001",

    tutorClienteId:
      "cliente-001",

    fecha:
      yesterday,

    hora:
      "09:00",

    motivo:
      "Control",
  });


assert.ok(
  pastDateErrors.fecha
);


/*
 * 5. Conflicto de horario
 */

const appointments = [
  {
    citaId:
      "cita-001",

    fecha:
      futureDate,

    hora:
      "10:30",

    estado:
      "agendada",
  },
];


assert.equal(
  hasVeterinaryAppointmentSlotConflict(
    appointments,
    {
      fecha:
        futureDate,

      hora:
        "10:30",
    }
  ),
  true
);


/*
 * 6. Horario disponible
 */

assert.equal(
  hasVeterinaryAppointmentSlotConflict(
    appointments,
    {
      fecha:
        futureDate,

      hora:
        "11:30",
    }
  ),
  false
);


/*
 * 7. Una cita cancelada
 * no bloquea el horario.
 */

assert.equal(
  hasVeterinaryAppointmentSlotConflict(
    [
      {
        citaId:
          "cita-cancelada",

        fecha:
          futureDate,

        hora:
          "12:00",

        estado:
          "cancelada",
      },
    ],

    {
      fecha:
        futureDate,

      hora:
        "12:00",
    }
  ),
  false
);


const localDate = {pacienteId: "p", tutorClienteId: "t", fecha: "2026-11-15", hora: "23:30", motivo: "Demo"};
const instant = new Date("2026-11-16T01:30:00Z");
assert.equal(getVeterinaryAppointmentFieldErrors(localDate, {now: instant, timeZone: "America/Santiago"}).fecha, undefined);
assert.ok(getVeterinaryAppointmentFieldErrors(localDate, {now: instant, timeZone: "UTC"}).fecha);

const schedule = [
  {id: "cancelada", fecha: "2026-11-15", hora: "09:00", estado: "cancelada"},
  {id: "ausente", fecha: "2026-11-15", hora: "10:00", estado: "ausente"},
  {id: "tarde", fecha: "2026-11-15", hora: "16:30", estado: "confirmada", zonaHoraria: "America/Santiago"},
  {id: "mañana", fecha: "2026-11-16", hora: "08:00", estado: "agendada"},
  {id: "temprano", fecha: "2026-11-15", hora: "08:30", estado: "finalizada"},
];
const scheduleDay = getVeterinaryScheduleDay(schedule, instant);
assert.equal(scheduleDay, "2026-11-15");
assert.deepEqual(getVeterinaryAppointmentsForDay(schedule, scheduleDay).map(({id}) => id), ["temprano", "tarde"]);
assert.deepEqual(getVeterinaryAppointmentsForDay(schedule, "2026-11-17"), []);
assert.equal(getVeterinaryScheduleDay(schedule, new Date("2026-11-16T04:01:00Z")), "2026-11-16");
assert.equal(hasVeterinaryAppointmentSlotConflict(schedule, {fecha: "2026-11-15", hora: "10:00"}), false);

const weekdays = [0, 1, 2, 3, 4, 5, 6];
const emptyWeek = weekdays.map(() => []);
const dailyRanges = addVeterinarySchedulePreset(emptyWeek, "diurno", [0]);
assert.equal(dailyRanges[0].length, 24);
assert.deepEqual(dailyRanges[0][0], {desde: "08:00", hasta: "08:30"});
assert.deepEqual(dailyRanges[0].at(-1), {desde: "19:30", hasta: "20:00"});
assert.deepEqual(dailyRanges[1], []);
assert.notEqual(dailyRanges[1], dailyRanges[2]);
assert.deepEqual(emptyWeek, weekdays.map(() => []));

const sundayNight = addVeterinarySchedulePreset(emptyWeek, "nocturno", [6]);
assert.equal(sundayNight[6].length, 8);
assert.equal(sundayNight[0].length, 16);
assert.deepEqual(sundayNight[6].at(-1), {desde: "23:30", hasta: "00:00"});
assert.deepEqual(sundayNight[0][0], {desde: "00:00", hasta: "00:30"});
assert.deepEqual(sundayNight[0].at(-1), {desde: "07:30", hasta: "08:00"});
assert.deepEqual(normalizeVeterinaryWeeklyHours(sundayNight), sundayNight);
assert.deepEqual(addVeterinarySchedulePreset(sundayNight, "nocturno", [6]), sundayNight);

const customWeek = weekdays.map((day) => day === 6 ? [{desde: "22:15", hasta: "23:00"}] : []);
const filledNight = addVeterinarySchedulePreset(customWeek, "nocturno", [6]);
assert.ok(filledNight[6].some(({desde, hasta}) => desde === "22:15" && hasta === "23:00"));
assert.ok(filledNight[6].every(({desde}) => !["22:00", "22:30"].includes(desde)));
assert.deepEqual(normalizeVeterinaryWeeklyHours(filledNight), filledNight);

const openingHours = [
  [{desde: "08:00", hasta: "10:00"}, {desde: "10:00", hasta: "12:00"}, {desde: "13:00", hasta: "16:00"}],
  [], [{desde: "20:00", hasta: "00:00"}], [{desde: "00:00", hasta: "08:00"}], [], [], [],
];
const partialOpening = {desde: "07:30", hasta: "08:30"};
const crossesBreak = {desde: "11:30", hasta: "13:30"};
const closedDay = {desde: "08:00", hasta: "09:00"};
const afterNight = {desde: "07:30", hasta: "08:30"};
const professionalHours = [
  [partialOpening, {desde: "09:30", hasta: "10:30"}, crossesBreak],
  [closedDay], [{desde: "23:30", hasta: "00:00"}], [afterNight], [], [], [],
];
assert.deepEqual(getVeterinaryRangesOutsideClinicHours(professionalHours, openingHours), [
  {day: 0, range: partialOpening}, {day: 0, range: crossesBreak}, {day: 1, range: closedDay}, {day: 3, range: afterNight},
]);

const allDay = addVeterinarySchedulePreset(
  addVeterinarySchedulePreset(emptyWeek, "diurno", weekdays), "nocturno", weekdays,
);
const midnightSlots = getVeterinaryScheduleSlots({fecha: "2026-11-16", clinica: allDay, profesional: allDay});
assert.equal(midnightSlots.length, 48);
assert.equal(midnightSlots[0], "00:00");
assert.equal(midnightSlots.at(-1), "23:30");
assert.throws(() => normalizeVeterinaryWeeklyHours(
  weekdays.map((day) => day === 6 ? [{desde: "22:00", hasta: "00:00"}, {desde: "23:30", hasta: "00:00"}] : []),
), {day: 6, message: "Las franjas del mismo día no pueden superponerse."});

console.log("OK veterinary-appointment-model-smoke");
