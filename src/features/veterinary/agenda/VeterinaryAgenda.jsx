import React, {useEffect, useState} from "react";
import {ArrowLeft, CalendarDays, ClipboardList, Clock3, Link2, Plus, Settings2} from "lucide-react";
import {Link, useNavigate, useParams} from "react-router-dom";
import AppIcon from "../../../components/ui/AppIcon";
import Button from "../../../components/ui/Button";
import EmptyState from "../../../components/ui/EmptyState";
import LoadingState from "../../../components/ui/LoadingState";
import ModuleHeader from "../../../components/ui/ModuleHeader";
import StatusBadge from "../../../components/ui/StatusBadge";
import VeterinaryAgendaCalendar from "./VeterinaryAgendaCalendar";
import VeterinaryReceptionForm, {triageLabels} from "./VeterinaryReceptionForm";
import VeterinaryAppointmentHourField, {useVeterinaryAvailability} from "./VeterinaryAppointmentHourField";
import VeterinaryField from "../VeterinaryField";
import VeterinaryStatusFilters from "../VeterinaryStatusFilters";
import VeterinaryPublicBookingPanel from "../publicBooking/VeterinaryPublicBookingPanel";
import {
  getVeterinaryAppointmentStatusLabel,
  getVeterinaryScheduleDay,
  veterinaryAppointmentPath as appointmentPath,
} from "./veterinaryAppointmentPresentation.mjs";
import useBusinessFormat from "../../../hooks/useBusinessFormat";
import useVeterinaryPatientDirectory from "../useVeterinaryPatientDirectory";
import {loadAssignableProfessionals, professionalOptionLabel} from "../veterinaryProfessionalOptions";
import {formatDate} from "../../../utils/formatters";
import {getVeterinaryAppointmentFieldErrors} from "../domain/appointmentModel.mjs";
import {buildVeterinaryBoxBoard} from "../domain/boxModel.mjs";
import {canStartVeterinaryReception} from "../domain/receptionTriageModel.mjs";
import {
  guardarCitaVeterinaria,
  subscribeToVeterinaryAppointments,
  subscribeToVeterinaryAttentions,
  subscribeToVeterinaryBoxes,
} from "../data/veterinaryDataService";
import "../veterinary-lists.css";
import "./veterinary-agenda-list.css";

const base = "/clinica-veterinaria";
const appointmentFilters = [
  ["fecha", "Hoy"],
  ["agendada", "Agendadas"],
  ["en_espera", "En espera"],
  ["en_atencion", "En atención"],
  ["cancelada", "Canceladas"],
  ["ausente", "Ausentes"],
  ["finalizada", "Finalizadas"],
  ["todas", "Todas"],
];
const appointmentConfirmations = {
  ausente: {message: "Confirma que el paciente no llegó a la cita.", action: "Confirmar ausencia"},
  cancelar: {message: "¿Confirmas que quieres cancelar esta cita?", action: "Confirmar cancelación"},
};
const receptionMessages = {
  crear: "Cita agendada.",
  reprogramar: "Cita actualizada.",
  presente: "Llegada registrada. La cita quedó pendiente de triage.",
  ausente: "La cita quedó marcada como ausente.",
  cancelar: "Cita cancelada.",
  asignarProfesional: "Profesional asignado. El equipo de triage puede completar la orden.",
};
const orderPathFor = (id) => base + "/ordenes/" + encodeURIComponent(id);

function AgendaAppointmentRow({appointment, patientName, locale, showProfessional, onOpen}) {
  const {fecha, hora, estado, motivo, tipoAtencion, profesionalNombre, triage} = appointment;
  const date = fecha ? formatDate(fecha, locale) : "Sin fecha";
  const priority = estado === "en_espera" && triageLabels[triage?.prioridad];
  const context = [showProfessional && profesionalNombre, priority && ("Prioridad: " + priority)].filter(Boolean);
  return (
    <li className="veterinary-agenda-list__row">
      <div className="veterinary-agenda-list__schedule">
        <time className="veterinary-agenda-list__date" dateTime={fecha || undefined}>
          <AppIcon icon={CalendarDays} size={16} />
          <span className="sr-only">Fecha </span>{date}
        </time>
        <time className="veterinary-agenda-list__hour" dateTime={hora || undefined}>
          <AppIcon icon={Clock3} size={16} />
          <span className="sr-only">Hora </span>{hora || "Sin hora"}
        </time>
      </div>
      <div className="veterinary-agenda-list__patient">
        <strong>{patientName}</strong>
        <StatusBadge>{getVeterinaryAppointmentStatusLabel(estado)}</StatusBadge>
        {context.length > 0 && <small className="erp-secondary-text">{context.join(" · ")}</small>}
      </div>
      <div className="veterinary-agenda-list__visit">
        <div className="veterinary-agenda-list__reason">
          <p>{tipoAtencion ? "Tipo de atención" : "Motivo de consulta"}</p>
          <strong>{tipoAtencion || motivo || "Sin motivo registrado"}</strong>
          {tipoAtencion && motivo && tipoAtencion !== motivo && <small className="erp-secondary-text">{motivo}</small>}
        </div>
        <Button type="button" variant="secondary" onClick={onOpen}
          aria-label={["Ver cita de " + patientName, fecha && date, hora].filter(Boolean).join(" · ")}>
          Ver cita
        </Button>
      </div>
    </li>
  );
}

function AppointmentTriage({appointment, businessId, disabled, onSaved}) {
  const [boxCatalog, setBoxCatalog] = useState(null);
  const [orders, setOrders] = useState(null);
  const [boxError, setBoxError] = useState("");
  useEffect(() => {
    const fail = () => setBoxError("No se pudieron consultar los boxes de atención.");
    const stopBoxes = subscribeToVeterinaryBoxes(businessId, setBoxCatalog, fail);
    const stopOrders = subscribeToVeterinaryAttentions(businessId, setOrders, fail);
    return () => {
      stopBoxes();
      stopOrders();
    };
  }, [businessId]);
  const boxes = boxCatalog && orders ? buildVeterinaryBoxBoard(boxCatalog, orders) : null;
  return (
    <VeterinaryReceptionForm appointment={appointment} businessId={businessId} boxes={boxes}
      boxError={boxError} requireAssignment disabled={disabled} onSaved={onSaved} />
  );
}

function AppointmentForm({
  appointment, businessId, patients, professionals = [], professionalUid, receptionSubmit, receptionBusy,
}) {
  const {locale} = useBusinessFormat();
  const navigate = useNavigate();
  const [form, setForm] = useState(() => appointment ?? {});
  const [professionalSelection, setProfessionalSelection] = useState(undefined);
  const selectedProfessional = professionalSelection ?? appointment?.profesionalUid ?? "";
  const [newId] = useState(() => crypto.randomUUID());
  const [posting, setPosting] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState({});
  const secretary = Boolean(receptionSubmit);
  const saving = posting || receptionBusy;
  const activePatients = patients.filter((patient) => ["activo", undefined].includes(patient.estado));
  const scheduled = appointment && canStartVeterinaryReception(appointment);
  const editable = !professionalUid && (!appointment || scheduled);
  const orderPath = appointment?.atencionId && orderPathFor(appointment.atencionId);
  const linkedOrder = Boolean(orderPath || appointment?.atencionVinculada);
  const hasAttention = appointment && ["en_atencion", "finalizada"].includes(appointment.estado);
  const attentionPath = !secretary && hasAttention && (orderPath ? orderPath + "/atencion"
    : !professionalUid && appointmentPath(appointment.id) + "/atencion");
  const awaitingTriage = appointment?.estado === "en_espera" && !linkedOrder;
  const canAttend = !professionalUid && scheduled && !linkedOrder;
  const canAssign = !professionalUid && awaitingTriage;
  const canCancel = canAttend || canAssign;
  const canTriage = !secretary && canAssign && Boolean(appointment.recepcion?.horaLlegada);
  const professionalChanged = selectedProfessional !== (appointment?.profesionalUid ?? "");
  const completedWithoutAttendance = appointment && ["cancelada", "ausente"].includes(appointment.estado);
  const displayedAppointment = editable ? form : appointment;
  const availability = useVeterinaryAvailability({
    businessId, fecha: form.fecha, profesionalUid: selectedProfessional,
    citaId: appointment?.id, reception: secretary, active: editable,
  });

  const change = ({target: {name, value}}) => {
    const changeSlot = name === "fecha" && availability.configured;
    setForm((current) => ({...current, [name]: value, ...(changeSlot && {hora: ""})}));
    setFieldErrors((current) => ({...current, [name]: undefined, ...(changeSlot && {hora: undefined})}));
  };

  function changeProfessional({target: {value}}) {
    setProfessionalSelection(value);
    if (editable && availability.configured) setForm((current) => ({...current, hora: ""}));
    setFieldErrors((current) => ({...current, profesionalUid: undefined, hora: undefined}));
  }

  async function save(operation) {
    if (saving) return;
    const scheduleMutation = operation === "crear" || operation === "reprogramar";
    if (scheduleMutation) {
      if (availability.loading || availability.error) return;
      // El tutor lo deriva la Function desde el paciente; aquí solo se validan los campos del formulario.
      const nextErrors = getVeterinaryAppointmentFieldErrors({...form, tutorClienteId: "derivado-por-backend"});
      delete nextErrors.tutorClienteId;
      if (availability.configured && !selectedProfessional) {
        nextErrors.profesionalUid = "Selecciona al profesional antes de agendar.";
      }
      if (availability.configured && form.hora && !availability.hours.includes(form.hora)) {
        nextErrors.hora = "Selecciona una hora disponible para este profesional.";
      }
      setFieldErrors(nextErrors);
      if (Object.keys(nextErrors).length) return;
    }
    setPosting(true);
    setError("");
    try {
      const appointmentInput = scheduleMutation ? {
        pacienteId: form.pacienteId,
        fecha: form.fecha,
        hora: form.hora,
        motivo: form.motivo,
        ...(!secretary && {observaciones: form.observaciones ?? ""}),
        ...(professionalChanged
          ? {profesionalUid: professionalSelection} : {}),
      } : operation === "asignarProfesional" ? {profesionalUid: selectedProfessional} : {};
      const citaId = appointment?.id ?? newId;
      if (secretary) {
        const saved = await receptionSubmit(operation === "crear" ? "agendar" : operation,
          {citaId, cita: appointmentInput}, receptionMessages[operation]);
        if (!saved) {
          if (scheduleMutation) availability.refresh();
          return;
        }
      } else {
        await guardarCitaVeterinaria(businessId, citaId, operation, appointmentInput);
      }
      setConfirmation("");
      setProfessionalSelection(undefined);
      if (scheduleMutation) navigate(base + "/agenda", {replace: true});
    } catch (failure) {
      const code = String(failure?.code || "").replace(/^functions\//, "");
      if (scheduleMutation && ["already-exists", "failed-precondition", "aborted"].includes(code)) availability.refresh();
      setError(["invalid-argument", "already-exists", "failed-precondition", "not-found", "aborted"].includes(code)
        ? failure.message
        : "No se pudo guardar la cita. Revisa tus permisos o inténtalo nuevamente.");
    } finally {
      setPosting(false);
    }
  }

  return (
    <>
      <section className="erp-panel">
        <h1>{appointment ? "Cita veterinaria" : "Nueva cita veterinaria"}</h1>
        {appointment && <p>Fecha y hora: {formatDate(appointment.fecha, locale)} · {appointment.hora || "—"}</p>}
        {appointment && <p>Estado: {getVeterinaryAppointmentStatusLabel(appointment.estado)}</p>}
        {appointment?.triage?.prioridad && <p>Prioridad: {triageLabels[appointment.triage.prioridad]}</p>}
        {!appointment && !activePatients.length && <p>Registra un paciente activo antes de crear una cita.</p>}
        <form className="erp-form" noValidate onSubmit={(event) => {
          event.preventDefault();
          if (editable && !confirmation) save(appointment ? "reprogramar" : "crear");
        }}>
          {appointment ? (
            <div className="erp-field">
              <span className="erp-field__label">Paciente</span>
              {professionalUid && completedWithoutAttendance ? (
                <span>{appointment.estado === "ausente" ? "Paciente ausente" : "Cita cancelada"}</span>
              ) : secretary ? (
                <span>{patients.find((patient) => patient.id === appointment.pacienteId)?.nombre || "Paciente"}</span>
              ) : (
                <Link to={base + "/pacientes/" + encodeURIComponent(appointment.pacienteId)}>
                  {patients.find((patient) => patient.id === appointment.pacienteId)?.nombre || "Ver paciente"}
                </Link>
              )}
            </div>
          ) : (
            <VeterinaryField label="Paciente" required error={fieldErrors.pacienteId}>
              <select name="pacienteId" className="erp-control" value={form.pacienteId ?? ""} onChange={change}>
                <option value="">Selecciona un paciente</option>
                {activePatients.map((patient) => <option key={patient.id} value={patient.id}>{patient.nombre}</option>)}
              </select>
            </VeterinaryField>
          )}
          <div className="erp-form-grid">
            {(editable || canAssign) && (
              <VeterinaryField label="Profesional a cargo" required={canAssign || (editable && availability.configured)}
                error={fieldErrors.profesionalUid}>
                <select name="profesionalUid" className="erp-control" value={selectedProfessional}
                  onChange={changeProfessional}>
                  <option value="" disabled={canAssign || availability.configured}>
                    {availability.configured ? "Selecciona a un profesional" : "Sin asignar"}
                  </option>
                  {selectedProfessional && !professionals.some(({uid}) => uid === selectedProfessional) && (
                    <option value={selectedProfessional}>{appointment?.profesionalNombre || "Profesional no disponible"}</option>
                  )}
                  {professionals.map((member) => (
                    <option key={member.uid} value={member.uid}>{professionalOptionLabel(member)}</option>
                  ))}
                </select>
              </VeterinaryField>
            )}
            {editable && (
              <>
                <VeterinaryField label="Fecha" required error={fieldErrors.fecha}><input className="erp-control" name="fecha" type="date" value={form.fecha ?? ""} onChange={change} /></VeterinaryField>
                <VeterinaryAppointmentHourField availability={availability} fecha={form.fecha} profesionalUid={selectedProfessional}
                  value={form.hora} onChange={change} error={fieldErrors.hora} disabled={saving} />
              </>
            )}
            <VeterinaryField label="Motivo" required={editable} error={fieldErrors.motivo}>
              <input className="erp-control" name="motivo" maxLength={500} readOnly={!editable}
                placeholder={editable ? "Ej. Control de vacunación" : undefined}
                value={displayedAppointment?.motivo ?? ""} onChange={change} />
            </VeterinaryField>
            {!secretary && <VeterinaryField label="Observaciones" error={fieldErrors.observaciones}>
              <textarea className="erp-control" name="observaciones" maxLength={2000} readOnly={!editable}
                placeholder={editable ? "Anota indicaciones para la cita" : undefined}
                value={displayedAppointment?.observaciones ?? ""} onChange={change} />
            </VeterinaryField>}
          </div>
          {!editable && !canAssign && appointment?.profesionalNombre && <p>Profesional a cargo: {appointment.profesionalNombre}</p>}
          {error && <p role="alert">{error}</p>}
          {professionalUid && awaitingTriage && (
            <p className="erp-secondary-text">La orden de atención estará disponible cuando se complete el triage.</p>
          )}
          {secretary && awaitingTriage && appointment.horaLlegada && (
            <p className="erp-secondary-text">Llegada {appointment.horaLlegada} · Pendiente de triage</p>
          )}
          {canAssign && !confirmation && (
            <Button type="button" variant="secondary" loading={saving}
              disabled={!selectedProfessional || !professionalChanged} onClick={() => save("asignarProfesional")}>
              Guardar profesional a cargo
            </Button>
          )}
          {orderPath && (secretary || appointment.estado === "en_espera") && (
            <Button type="button" icon={ClipboardList} onClick={() => navigate(orderPath)}>Ver orden de atención</Button>
          )}
          {attentionPath && (
            <Button type="button" variant="secondary" onClick={() => navigate(attentionPath)}>
              {appointment.estado === "finalizada" ? "Ver atención" : "Continuar atención"}
            </Button>
          )}
          {editable && !confirmation && (
            <Button type="submit" loading={saving}
              disabled={(!appointment && !activePatients.length) || availability.loading || Boolean(availability.error)}>
              {appointment ? "Guardar reprogramación" : "Guardar cita"}
            </Button>
          )}
          {canAttend && !confirmation && (
            <>
              {professionalChanged && <p className="erp-secondary-text">Guarda la cita para confirmar el profesional antes de registrar la llegada.</p>}
              <Button type="button" variant="secondary" disabled={saving || professionalChanged} onClick={() => save("presente")}>Marcar presente</Button>
              <Button type="button" variant="secondary" disabled={saving} onClick={() => setConfirmation("ausente")}>Marcar ausente</Button>
            </>
          )}
          {canCancel && !confirmation && (
            <Button type="button" variant="secondary" disabled={saving} onClick={() => setConfirmation("cancelar")}>Cancelar cita</Button>
          )}
          {confirmation && canCancel && (
            <div>
              <p>{appointmentConfirmations[confirmation].message}</p>
              <Button type="button" loading={saving} onClick={() => save(confirmation)}>{appointmentConfirmations[confirmation].action}</Button>
              <Button type="button" variant="secondary" disabled={saving} onClick={() => setConfirmation("")}>Volver</Button>
            </div>
          )}
        </form>
      </section>
      {canTriage && !confirmation && (
        <AppointmentTriage appointment={appointment} businessId={businessId} disabled={professionalChanged || saving}
          onSaved={(result) => { if (result?.atencionId) navigate(orderPathFor(result.atencionId)); }} />
      )}
    </>
  );
}

export default function VeterinaryAgenda({businessId, mode, professionalUid, canConfigureSchedules = false}) {
  const {citaId} = useParams();
  const [appointments, setAppointments] = useState(null);
  const [professionals, setProfessionals] = useState(null);
  const [error, setError] = useState("");
  const {patients, error: patientError} = useVeterinaryPatientDirectory(businessId, professionalUid, appointments);
  const appointment = appointments?.find((item) => item.id === citaId);
  const loadProfessionals = !professionalUid && (mode === "new" ||
    (appointment && (canStartVeterinaryReception(appointment) || (appointment.estado === "en_espera" && !appointment.atencionId))));

  useEffect(() => {
    if (!businessId) return undefined;
    const fail = () => setError("No se pudo consultar la agenda de esta empresa.");
    return subscribeToVeterinaryAppointments(businessId, setAppointments, fail, professionalUid);
  }, [businessId, professionalUid]);

  useEffect(() => {
    if (!businessId || !loadProfessionals) return undefined;
    let active = true;
    loadAssignableProfessionals(businessId)
      .then((members) => { if (active) setProfessionals(members); })
      .catch(() => { if (active) setError("No se pudieron consultar los profesionales de la clínica."); });
    return () => { active = false; };
  }, [businessId, loadProfessionals]);

  if (!businessId) return <p role="alert">Selecciona una empresa activa.</p>;
  if (error || patientError) return <p role="alert">{error || patientError}</p>;
  if (!appointments || !patients || (loadProfessionals && !professionals)) {
    return <LoadingState variant="section" label="Cargando agenda veterinaria..." />;
  }

  return <VeterinaryAgendaView businessId={businessId} mode={mode} appointments={appointments} patients={patients}
    professionals={professionals ?? undefined} professionalUid={professionalUid} canConfigureSchedules={canConfigureSchedules} />;
}

export function VeterinaryAgendaView({
  businessId, mode = "list", appointments, patients, professionals, professionalUid, receptionSubmit, receptionBusy,
  canConfigureSchedules = false, onAppointmentConfirmed,
}) {
  const {locale} = useBusinessFormat();
  const {citaId} = useParams();
  const navigate = useNavigate();
  const [statusFilter, setStatusFilter] = useState("fecha");
  const [showPublicBooking, setShowPublicBooking] = useState(false);
  const [selectedDay, setSelectedDay] = useState("");
  const [calendarMonth, setCalendarMonth] = useState("");
  const [now, setNow] = useState(() => new Date());
  const filteringByDate = statusFilter === "fecha";
  const today = filteringByDate ? getVeterinaryScheduleDay(appointments, now) : "";
  const displayedDay = selectedDay || today;
  const appointment = appointments.find((item) => item.id === citaId);
  const names = new Map(patients.map((patient) => [patient.id, patient.nombre]));
  const visibleAppointments = appointments
    .filter(({fecha, estado}) => filteringByDate ? fecha === displayedDay : statusFilter === "todas" || estado === statusFilter)
    .sort((a, b) => (a.fecha + a.hora).localeCompare(b.fecha + b.hora));
  const scheduleAppointment = () => navigate(base + "/agenda/nueva");

  useEffect(() => {
    if (mode !== "list" || !filteringByDate) return;
    const updateToday = () => setNow(new Date());
    const timer = window.setInterval(updateToday, 60_000);
    window.addEventListener("focus", updateToday);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", updateToday);
    };
  }, [mode, filteringByDate]);

  function changeFilter(nextFilter) {
    setStatusFilter(nextFilter);
    if (nextFilter === "fecha") {
      setNow(new Date());
      setSelectedDay("");
      setCalendarMonth("");
    }
  }

  return (
    <div className="erp-page">
      {mode !== "list" && (
        <nav aria-label="Clínica Veterinaria">
          <Button type="button" variant="secondary" icon={ArrowLeft} onClick={() => navigate(base + "/agenda")}>
            Volver a la agenda
          </Button>
        </nav>
      )}
      {mode === "list" && (
        <>
          <ModuleHeader
            className="veterinary-module-header"
            actions={!professionalUid && (
              <>
                {canConfigureSchedules && <Button type="button" icon={Settings2} variant="secondary"
                  onClick={() => navigate(base + "/horarios")}>Configurar horarios</Button>}
                <Button type="button" icon={Link2} variant="secondary" aria-expanded={showPublicBooking}
                  onClick={() => setShowPublicBooking((open) => !open)}>Agenda pública</Button>
                <Button type="button" icon={Plus} onClick={scheduleAppointment}>Agendar cita</Button>
              </>
            )}
            description={professionalUid ? "Consulta las citas asignadas a tu cuenta." : "Agenda consultas y revisa las citas de tu clínica."}
            hasData={appointments.length > 0}
            icon={CalendarDays}
            title={professionalUid ? "Mis citas" : "Agenda"}
          />
          {showPublicBooking && !professionalUid && (
            <VeterinaryPublicBookingPanel key={businessId} businessId={businessId} patients={patients}
              onAppointmentConfirmed={onAppointmentConfirmed} />
          )}
          <section className="erp-panel veterinary-agenda-list-panel">
            <VeterinaryStatusFilters label="Filtrar citas" options={appointmentFilters}
              value={filteringByDate && displayedDay !== today ? "" : statusFilter} onChange={changeFilter} />
            {filteringByDate && (
              <>
                <VeterinaryAgendaCalendar locale={locale} month={calendarMonth || displayedDay.slice(0, 7)}
                  today={today} selectedDay={displayedDay} onMonthChange={setCalendarMonth}
                  onDayChange={(day) => setSelectedDay(day === today ? "" : day)} />
                <h2 className="erp-panel-title">
                  Citas del <time dateTime={displayedDay}>{formatDate(displayedDay, locale)}</time>
                </h2>
              </>
            )}
            {visibleAppointments.length > 0 ? (
              <ul className="veterinary-agenda-list" role="list" aria-label="Citas veterinarias">
                {visibleAppointments.map((item) => (
                  <AgendaAppointmentRow key={item.id} appointment={item} patientName={names.get(item.pacienteId) || "Paciente"}
                    locale={locale} showProfessional={!professionalUid} onOpen={() => navigate(appointmentPath(item.id))} />
                ))}
              </ul>
            ) : appointments.length === 0 && !filteringByDate ? (
              <EmptyState
                action={professionalUid ? undefined : {label: "Agendar cita", icon: Plus, onClick: scheduleAppointment}}
                description={professionalUid ? "Las citas asignadas a tu cuenta aparecerán aquí." : "Agenda la primera cita para un paciente registrado."}
                icon={CalendarDays}
                title="Aún no hay citas"
              />
            ) : (
              <p className="erp-secondary-text" role="status">
                {filteringByDate ? "No hay citas para esta fecha." : "No hay citas con este estado."}
              </p>
            )}
          </section>
        </>
      )}
      {mode === "new" && <AppointmentForm key="nueva" businessId={businessId} patients={patients} professionals={professionals}
        receptionSubmit={receptionSubmit} receptionBusy={receptionBusy} />}
      {mode === "detail" && (appointment
        ? <AppointmentForm key={appointment.id} businessId={businessId} appointment={appointment} patients={patients}
          professionals={professionals} professionalUid={professionalUid} receptionSubmit={receptionSubmit}
          receptionBusy={receptionBusy} />
        : <p className="erp-empty-state">Cita no encontrada.</p>)}
    </div>
  );
}
