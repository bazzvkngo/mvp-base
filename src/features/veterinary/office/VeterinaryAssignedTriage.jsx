import React, {useEffect, useState} from "react";
import {RefreshCw} from "lucide-react";
import Button from "../../../components/ui/Button";
import {operarRecepcionVeterinaria} from "../data/veterinaryDataService";
import VeterinaryOfficeAgenda from "./VeterinaryOfficeAgenda";

export default function VeterinaryAssignedTriage({businessId, professionalUid}) {
  const [queue, setQueue] = useState(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let active = true;
    let checking = false;
    async function load() {
      if (document.hidden || checking) return;
      checking = true;
      try {
        const data = await operarRecepcionVeterinaria(businessId, "consultarTriageVeterinario");
        if (active) {
          setQueue(data);
          setError("");
        }
      } catch {
        if (active) {
          setQueue(null);
          setError("No pudimos comprobar el triage pendiente.");
        }
      } finally {
        checking = false;
      }
    }
    load();
    document.addEventListener("visibilitychange", load);
    const timer = window.setInterval(load, 30000);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", load);
      window.clearInterval(timer);
    };
  }, [businessId, refresh]);

  if (!queue?.habilitado && !error && !saved) return null;
  return (
    <div className="veterinary-office__stack">
      {saved && <p role="status">Triage guardado. La orden ya está en Mis órdenes, en En espera.</p>}
      {error && <p role="alert">{error}</p>}
      <div className="erp-actions">
        <Button type="button" variant="secondary" icon={RefreshCw}
          onClick={() => {setSaved(false); setRefresh((value) => value + 1);}}>
          Actualizar triage
        </Button>
      </div>
      {queue?.habilitado && (
        <VeterinaryOfficeAgenda businessId={businessId} professionalUid={professionalUid}
          appointments={queue.citas} walkIns={queue.ingresosSinCita} patients={queue.pacientes} boxes={queue.boxes}
          onTriageSaved={() => {setSaved(true); setRefresh((value) => value + 1);}} />
      )}
    </div>
  );
}
