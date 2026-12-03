import React, {useEffect, useState} from "react";
import Button from "../../../components/ui/Button";
import {consultarDisponibilidadVeterinaria} from "../data/veterinaryDataService";
import VeterinaryField from "../VeterinaryField";

export function useVeterinaryAvailability({businessId, fecha = "", profesionalUid = "", citaId, reception = false, active = true}) {
  const [result, setResult] = useState(null);
  const [revision, setRevision] = useState(0);
  const key = JSON.stringify([businessId, fecha, profesionalUid, citaId, reception, revision]);
  const current = result?.key === key ? result : null;

  useEffect(() => {
    if (!active) return undefined;
    let currentRequest = true;
    consultarDisponibilidadVeterinaria(businessId, {fecha, profesionalUid, citaId}, reception)
      .then((data) => { if (currentRequest) setResult({key, data}); })
      .catch((error) => { if (currentRequest) setResult({key, error}); });
    return () => { currentRequest = false; };
  }, [active, businessId, fecha, profesionalUid, citaId, key, reception]);

  return {
    loading: active && !current,
    error: current?.error,
    configured: current?.data?.configurado === true,
    hours: current?.data?.horas ?? [],
    refresh: () => setRevision((value) => value + 1),
  };
}

export default function VeterinaryAppointmentHourField({
  availability, label = "Hora", name = "hora", fecha, profesionalUid, value = "", onChange, error, disabled,
}) {
  const {loading, error: loadError, configured, hours, refresh} = availability;
  const showSlots = configured || loading || Boolean(loadError);
  let placeholder = "Selecciona una hora";
  if (loading) placeholder = "Consultando horarios...";
  else if (loadError) placeholder = "Horarios no disponibles";
  else if (!profesionalUid) placeholder = "Selecciona primero un profesional";
  else if (!fecha) placeholder = "Selecciona primero una fecha";
  else if (hours.length === 0) placeholder = "No hay horas disponibles";

  return (
    <div>
      <VeterinaryField label={label} required error={loadError ? "No se pudieron consultar los horarios." : error}>
        {showSlots ? (
          <select className="erp-control" name={name} disabled={disabled || loading || Boolean(loadError) || hours.length === 0}
            value={hours.includes(value) ? value : ""} onChange={onChange}>
            <option value="">{placeholder}</option>
            {hours.map((hour) => <option key={hour} value={hour}>{hour}</option>)}
          </select>
        ) : (
          <input className="erp-control" type="time" name={name} value={value} onChange={onChange} disabled={disabled} />
        )}
      </VeterinaryField>
      {loadError && <Button type="button" variant="secondary" onClick={refresh}>Reintentar horarios</Button>}
    </div>
  );
}
