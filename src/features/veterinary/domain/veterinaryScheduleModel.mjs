export const VETERINARY_SLOT_MINUTES = 30;

const DAYS_PER_WEEK = 7;
const MINUTES_PER_DAY = 24 * 60;
const CLOSED_APPOINTMENT_STATES = new Set(["cancelada", "ausente"]);

function timeMinutes(value) {
  if (typeof value !== "string" || !/^([0-1]\d|2[0-3]):[0-5]\d$/.test(value)) return null;
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
}

function timeLabel(minutes) {
  const hours = Math.floor((minutes % MINUTES_PER_DAY) / 60);
  return [hours, minutes % 60].map((part) => String(part).padStart(2, "0")).join(":");
}

function rangeMinutes(range) {
  const desde = timeMinutes(range?.desde);
  // En "Hasta", 00:00 es la medianoche que cierra el día del tramo.
  const hasta = range?.hasta === "00:00" ? MINUTES_PER_DAY : timeMinutes(range?.hasta);
  return desde === null || hasta === null || desde >= hasta ? null : {desde, hasta};
}

function compareRangeStarts(left, right) {
  return (timeMinutes(left?.desde) ?? MINUTES_PER_DAY) - (timeMinutes(right?.desde) ?? MINUTES_PER_DAY);
}

function addPresetRanges(ranges, start, end) {
  const occupied = ranges.map(rangeMinutes).filter(Boolean);
  const next = [...ranges];
  for (let from = start; from < end; from += VETERINARY_SLOT_MINUTES) {
    const to = from + VETERINARY_SLOT_MINUTES;
    if (!occupied.some(({desde, hasta}) => desde < to && from < hasta)) {
      next.push({desde: timeLabel(from), hasta: timeLabel(to)});
    }
  }
  return next.sort(compareRangeStarts);
}

export function addVeterinarySchedulePreset(dias, preset, selectedDays) {
  const selected = new Set(selectedDays);
  return dias.map((ranges, day) => {
    if (preset === "diurno" && selected.has(day)) return addPresetRanges(ranges, 8 * 60, 20 * 60);
    if (preset !== "nocturno") return [...ranges];

    const previousDay = (day + DAYS_PER_WEEK - 1) % DAYS_PER_WEEK;
    const withMorning = selected.has(previousDay) ? addPresetRanges(ranges, 0, 8 * 60) : [...ranges];
    return selected.has(day) ? addPresetRanges(withMorning, 20 * 60, MINUTES_PER_DAY) : withMorning;
  });
}

function scheduleDay(fecha) {
  if (typeof fecha !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return null;
  const date = new Date(fecha + "T00:00:00Z");
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== fecha) return null;
  return (date.getUTCDay() + DAYS_PER_WEEK - 1) % DAYS_PER_WEEK;
}

export function isVeterinaryScheduleDate(fecha) {
  return scheduleDay(fecha) !== null;
}

function invalidHours(message, day) {
  return Object.assign(new Error(message), {day});
}

export function normalizeVeterinaryWeeklyHours(dias) {
  if (!Array.isArray(dias) || dias.length !== DAYS_PER_WEEK) {
    throw invalidHours("Configura los siete días de la semana.");
  }
  return Array.from(dias, (ranges, day) => {
    if (!Array.isArray(ranges)) throw invalidHours("Completa las franjas de este día.", day);
    const sorted = Array.from(ranges, (range) => {
      const minutes = rangeMinutes(range);
      if (!minutes) {
        throw invalidHours("La hora de cierre debe ser posterior a la de apertura.", day);
      }
      return {range: {desde: range.desde, hasta: range.hasta}, ...minutes};
    }).sort((left, right) => left.desde - right.desde);
    if (sorted.some((range, index) => index > 0 && range.desde < sorted[index - 1].hasta)) {
      throw invalidHours("Las franjas del mismo día no pueden superponerse.", day);
    }
    return sorted.map(({range}) => range);
  });
}

function contiguousRanges(ranges = []) {
  const windows = [];
  for (const range of ranges) {
    const minutes = rangeMinutes(range);
    if (!minutes) continue;
    const {desde, hasta} = minutes;
    const previous = windows.at(-1);
    if (previous && previous.hasta === desde) previous.hasta = hasta;
    else windows.push({desde, hasta});
  }
  return windows;
}

function coversRange(windows, desde, hasta) {
  return windows.some((window) => window.desde <= desde && window.hasta >= hasta);
}

export function getVeterinaryRangesOutsideClinicHours(dias, clinica) {
  return dias.flatMap((ranges, day) => {
    const clinicRanges = contiguousRanges(clinica?.[day]);
    return ranges.flatMap((range) => {
      const minutes = rangeMinutes(range);
      return minutes && !coversRange(clinicRanges, minutes.desde, minutes.hasta) ? [{day, range}] : [];
    });
  });
}

export function getVeterinaryScheduleSlots({fecha, clinica, profesional}) {
  const day = scheduleDay(fecha);
  if (day === null || !Array.isArray(clinica?.[day]) || !Array.isArray(profesional?.[day])) return [];
  const clinicRanges = contiguousRanges(clinica[day]);
  const professionalRanges = contiguousRanges(profesional[day]);
  const hours = [];
  for (let start = 0; start < MINUTES_PER_DAY; start += VETERINARY_SLOT_MINUTES) {
    const end = start + VETERINARY_SLOT_MINUTES;
    if (coversRange(clinicRanges, start, end) && coversRange(professionalRanges, start, end)) hours.push(timeLabel(start));
  }
  return hours;
}

function civilDateMinutes(fecha) {
  return isVeterinaryScheduleDate(fecha) ? Date.parse(fecha + "T00:00:00Z") / 60_000 : null;
}

function civilDateLabel(minutes) {
  const timestamp = new Date(minutes * 60_000).toISOString();
  return timestamp.length === 24 ? timestamp.slice(0, 10) : null;
}

export function getVeterinaryScheduleConflictDates({fecha, hora}) {
  const date = civilDateMinutes(fecha);
  const start = timeMinutes(hora);
  if (date === null || start === null) return [];
  const previous = start < VETERINARY_SLOT_MINUTES ? civilDateLabel(date - MINUTES_PER_DAY) : null;
  const following = start + VETERINARY_SLOT_MINUTES > MINUTES_PER_DAY ? civilDateLabel(date + MINUTES_PER_DAY) : null;
  return [fecha, previous, following].filter(Boolean);
}

function appointmentStart({fecha, hora}) {
  const day = civilDateMinutes(fecha);
  const time = timeMinutes(hora);
  return day === null || time === null ? null : day + time;
}

export function hasVeterinaryScheduleConflict(bookings, {fecha, hora, profesionalUid}, ignoredAppointmentId) {
  const start = appointmentStart({fecha, hora});
  if (start === null) return false;
  return bookings.some((booking) => {
    const id = booking.id || booking.citaId;
    if ((ignoredAppointmentId && id === ignoredAppointmentId) ||
      CLOSED_APPOINTMENT_STATES.has(booking.estado) ||
      (booking.profesionalUid && profesionalUid && booking.profesionalUid !== profesionalUid)) return false;
    const bookedStart = appointmentStart(booking);
    return bookedStart !== null && bookedStart < start + VETERINARY_SLOT_MINUTES &&
      bookedStart + VETERINARY_SLOT_MINUTES > start;
  });
}
