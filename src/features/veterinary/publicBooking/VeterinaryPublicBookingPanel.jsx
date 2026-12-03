import React, {useEffect, useId, useState} from "react";
import {Copy, RefreshCw} from "lucide-react";
import Button from "../../../components/ui/Button";
import LoadingState from "../../../components/ui/LoadingState";
import StatusBadge from "../../../components/ui/StatusBadge";
import useBusinessFormat from "../../../hooks/useBusinessFormat";
import {formatDate} from "../../../utils/formatters";
import VeterinaryField from "../VeterinaryField";
import {manageVeterinaryBooking, publicVeterinaryBookingError} from "./veterinaryPublicBookingService";
import "./veterinary-public-booking.css";

function RequestCard({item, patients, locale, busy, onReview}) {
  const [patientId, setPatientId] = useState("");
  const {fecha, hora, profesionalNombre, nombreTutor, nombreMascota, correo, telefono, motivo} = item;
  return (
    <li className="erp-card veterinary-public-booking__group veterinary-public-booking__request">
      <div className="erp-panel-header">
        <h4 className="erp-panel-title">{nombreMascota}</h4>
        <StatusBadge variant="warning">Pendiente</StatusBadge>
      </div>
      <p className="erp-secondary-text">{formatDate(fecha, locale)} · {hora} · {profesionalNombre}</p>
      <p>{nombreTutor} · {[telefono, correo].filter(Boolean).join(" · ")}</p>
      <p>{motivo}</p>
      <VeterinaryField label={`Ficha de ${nombreMascota}`} required>
        <select className="erp-control" aria-label={`Ficha de ${nombreMascota}`} value={patientId}
          onChange={(event) => setPatientId(event.target.value)} disabled={busy}>
          <option value="">Selecciona al paciente registrado</option>
          {patients.map(({id, nombre}) => <option key={id} value={id}>{nombre}</option>)}
        </select>
      </VeterinaryField>
      <div className="erp-actions">
        <Button type="button" disabled={busy || !patientId} onClick={() => onReview("confirmar", item.id, patientId)}>
          Confirmar cita
        </Button>
        <Button type="button" variant="secondary" disabled={busy} onClick={() => onReview("rechazar", item.id)}>
          Rechazar solicitud
        </Button>
      </div>
    </li>
  );
}

export default function VeterinaryPublicBookingPanel({businessId, patients, onAppointmentConfirmed}) {
  const titleId = useId();
  const {locale} = useBusinessFormat();
  const [data, setData] = useState(null);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const activePatients = patients.filter(({estado}) => !estado || estado === "activo")
      .sort((first, second) => first.nombre.localeCompare(second.nombre, locale));

  useEffect(() => {
    let active = true;
    manageVeterinaryBooking(businessId, "consultar")
      .then((result) => { if (active) setData(result); })
      .catch((failure) => {
        if (active) setError(publicVeterinaryBookingError(failure, "No pudimos cargar la agenda pública."));
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [businessId, revision]);

  function refresh() {
    setError("");
    setLoading(true);
    setRevision((value) => value + 1);
  }

  async function save(operation, payload, message) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await manageVeterinaryBooking(businessId, operation, payload);
      setNotice(message);
      refresh();
      if (operation === "confirmar") onAppointmentConfirmed?.();
    } catch (failure) {
      setError(publicVeterinaryBookingError(failure, "No pudimos guardar el cambio."));
    } finally {
      setBusy(false);
    }
  }

  const url = data?.activo && data.token ? window.location.origin + "/agenda-veterinaria/" + data.token : "";
  return (
    <section className="erp-panel veterinary-public-booking__group" aria-labelledby={titleId}>
      <header className="erp-panel-header">
        <h2 className="erp-panel-title" id={titleId}>Agenda pública</h2>
        <Button type="button" variant="secondary" icon={RefreshCw} onClick={refresh} disabled={loading || busy}>
          Actualizar solicitudes
        </Button>
      </header>
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
      {!data && loading && <LoadingState variant="section" label="Cargando agenda pública..." />}
      {data && (
        <>
          <div className="erp-actions">
            <StatusBadge variant={data.activo ? "success" : "neutral"}>{data.activo ? "Enlace activo" : "Enlace desactivado"}</StatusBadge>
            {data.puedeConfigurar && (
              <Button type="button" variant="secondary" disabled={busy || loading} onClick={() =>
                data.activo ? save("pausar", {}, "Se pausó el enlace.") : save("activar", {}, "Enlace activado.")}>
                {data.activo ? "Pausar enlace" : "Activar enlace"}
              </Button>
            )}
          </div>
          {url && (
            <>
              <VeterinaryField label="Enlace para tutores">
                <input className="erp-control" value={url} readOnly onFocus={(event) => event.target.select()} />
              </VeterinaryField>
              <div className="erp-actions">
                <Button type="button" variant="secondary" icon={Copy} onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(url);
                    setNotice("Enlace copiado.");
                  } catch {
                    setError("Selecciona y copia el enlace en el campo de arriba.");
                  }
                }}>Copiar enlace</Button>
                <a href={url} target="_blank" rel="noopener noreferrer">Abrir agenda pública</a>
              </div>
            </>
          )}
          <h3 className="erp-panel-title">Solicitudes pendientes</h3>
          {data.solicitudes.length ? (
            <>
              <p className="erp-secondary-text">Si es la primera visita, registra al tutor y a la mascota en Pacientes antes de confirmar.</p>
              <ul className="veterinary-public-booking__requests">
                {data.solicitudes.map((item) => (
                  <RequestCard key={item.id} item={item} patients={activePatients} locale={locale} busy={busy || loading}
                    onReview={(operation, solicitudId, pacienteId) =>
                      save(operation, {solicitudId, ...(pacienteId ? {pacienteId} : {})},
                        operation === "confirmar" ? "Cita confirmada y agregada a la Agenda." : "Solicitud rechazada.")} />
                ))}
              </ul>
            </>
          ) : <p className="erp-secondary-text">No hay solicitudes pendientes.</p>}
        </>
      )}
    </section>
  );
}
