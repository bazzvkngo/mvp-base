import React, {useState} from "react";
import {CalendarDays} from "lucide-react";
import Button from "../../../components/ui/Button";
import EmptyState from "../../../components/ui/EmptyState";
import StatusBadge from "../../../components/ui/StatusBadge";
import useBusinessFormat from "../../../hooks/useBusinessFormat";
import {formatDate} from "../../../utils/formatters";
import {VeterinaryAgendaView} from "../agenda/VeterinaryAgenda";
import VeterinaryReceptionForm from "../agenda/VeterinaryReceptionForm";
import {operarRecepcionVeterinaria} from "../data/veterinaryDataService";
import "./veterinary-office.css";

const saveOfficeTriage = (businessId, id, recepcion, asignacion) =>
  operarRecepcionVeterinaria(businessId, "triage", {citaId: id, recepcion, asignacion});

function saveWalkInTriage(businessId, atencionId, reception, asignacion) {
  const {prioridad, pesoKg, temperaturaC, frecuenciaCardiaca, frecuenciaRespiratoria, observacionesTriage} = reception;
  return operarRecepcionVeterinaria(businessId, "triageSinCita", {
    atencionId,
    recepcion: {prioridad, pesoKg, temperaturaC, frecuenciaCardiaca, frecuenciaRespiratoria, observacionesTriage},
    asignacion,
  });
}

function isWaitingForTriage(appointment) {
  return appointment.estado === "en_espera" && !appointment.atencionVinculada &&
    Boolean(appointment.recepcion?.horaLlegada);
}

export function VeterinaryOfficeSecretaryAgenda({
  businessId, mode, appointments, patients, professionals, saving, submit, onAppointmentConfirmed,
}) {
  return <VeterinaryAgendaView businessId={businessId} mode={mode} appointments={appointments} patients={patients}
    professionals={professionals} receptionSubmit={submit} receptionBusy={saving} onAppointmentConfirmed={onAppointmentConfirmed} />;
}

export default function VeterinaryOfficeAgenda({
  appointments, businessId, patients, boxes, saving, onTriageSaved, walkIns = [], professionals = [], professionalUid,
}) {
  const {locale} = useBusinessFormat();
  const [selectedKey, setSelectedKey] = useState("");
  const waitingAppointments = appointments.filter(isWaitingForTriage).sort((first, second) =>
    (first.fecha ?? "").localeCompare(second.fecha ?? "") || (first.hora ?? "").localeCompare(second.hora ?? ""));
  const waiting = [
    ...waitingAppointments.map((record) => ({key: "cita:" + record.id, record, walkIn: false})),
    ...[...walkIns].sort((first, second) => (first.recibidoEn ?? 0) - (second.recibidoEn ?? 0))
      .map((record) => ({key: "sin-cita:" + record.id, record, walkIn: true})),
  ];
  const selected = waiting.find(({key}) => key === selectedKey);
  const patientNames = new Map(patients.map(({id, nombre}) => [id, nombre]));
  const patientName = (record) => patientNames.get(record.pacienteId) ?? "Paciente";

  if (selected) {
    const {key, record, walkIn} = selected;
    const appointment = professionalUid ? {...record, profesionalUid: professionalUid, profesionalNombre: "tu cuenta"} : record;
    const saveReception = professionalUid ? (businessId, id, recepcion, asignacion) =>
      operarRecepcionVeterinaria(businessId, "triageVeterinario", {
        [walkIn ? "atencionId" : "citaId"]: id, recepcion, asignacion,
      }) : walkIn ? saveWalkInTriage : saveOfficeTriage;
    return (
      <div className="veterinary-office__stack">
        <div className="erp-actions">
          <Button type="button" variant="secondary" onClick={() => setSelectedKey("")}>
            {walkIn || professionalUid ? "Volver a triage pendiente" : "Volver a la agenda"}
          </Button>
        </div>
        <p>{patientName(record)} {walkIn && <StatusBadge>Sin cita</StatusBadge>}</p>
        <VeterinaryReceptionForm key={key} businessId={businessId} appointment={appointment}
          boxes={boxes} requireAssignment professionals={walkIn && !professionalUid ? professionals : undefined}
          disabled={saving || (!walkIn && !record.profesionalUid)} saveReception={saveReception}
          onSaved={() => {setSelectedKey(""); onTriageSaved();}} />
      </div>
    );
  }

  return (
    <section className="erp-panel veterinary-office__stack">
      <div className="erp-panel-header">
        <h2 className="erp-panel-title">Triage pendiente</h2>
      </div>
      {waiting.length === 0 ? (
        <EmptyState headingLevel={3} icon={CalendarDays} title="No hay pacientes pendientes de triage"
          description="Aquí aparecerán los pacientes que recepción marque como presentes o reciba sin cita." />
      ) : (
        <ul className="veterinary-record-list" role="list">
          {waiting.map(({key, record, walkIn}) => {
            const patient = patientName(record);
            const date = formatDate(walkIn ? record.recibidoEn : record.fecha, locale);
            const arrivalTime = record.recepcion.horaLlegada;
            return (
              <li key={key} className="veterinary-office__record">
                <div>
                  <strong>{patient} </strong>
                  <StatusBadge variant={walkIn ? "neutral" : "success"}>{walkIn ? "Sin cita" : "Presente"}</StatusBadge>
                  {!walkIn && (
                    <>
                      <div className="erp-secondary-text">{date} · {record.hora}</div>
                      <div className="erp-secondary-text">
                        {record.motivo} · {record.profesionalNombre || "Sin profesional asignado"}
                      </div>
                    </>
                  )}
                  <div className="erp-secondary-text">Llegada {arrivalTime} · Pendiente de triage</div>
                </div>
                <Button type="button" variant="secondary" disabled={saving}
                  aria-label={`Completar triage de ${patient} el ${date} a las ${walkIn ? arrivalTime : record.hora}`}
                  onClick={() => setSelectedKey(key)}>
                  Completar triage
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
