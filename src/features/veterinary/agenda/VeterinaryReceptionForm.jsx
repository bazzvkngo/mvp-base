import React, {useState} from "react";
import Button from "../../../components/ui/Button";
import {guardarRecepcionVeterinaria} from "../data/veterinaryDataService";
import VeterinaryField from "../VeterinaryField";
import {
  getVeterinaryReceptionFieldErrors,
  getVeterinaryTriageFieldErrors,
  VETERINARY_TRIAGE_LIMITS,
  VETERINARY_TRIAGE_PRIORITIES,
} from "../domain/receptionTriageModel.mjs";

export const triageLabels = {normal: "Normal", prioritaria: "Prioritaria", urgente: "Urgente"};

// Los límites (min/max) salen de VETERINARY_TRIAGE_LIMITS, el mismo modelo que valida el backend.
const vitalFields = [
  ["pesoKg", "Peso (kg)", "any"],
  ["temperaturaC", "Temperatura (°C)", "any"],
  ["frecuenciaCardiaca", "Frecuencia cardíaca (lat/min)", "1"],
  ["frecuenciaRespiratoria", "Frecuencia respiratoria (resp/min)", "1"],
];

export default function VeterinaryReceptionForm({
  appointment, businessId, saveReception = guardarRecepcionVeterinaria, onSaved,
  requireAssignment = false, boxes, boxError = "", disabled = false, professionals,
}) {
  const [form, setForm] = useState(() => ({...appointment.recepcion, ...appointment.triage}));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const availableBoxes = boxes?.filter(({state}) => state === "libre") ?? [];
  const boxAvailable = availableBoxes.some(({nombre}) => nombre === form.box);
  const chooseProfessional = requireAssignment && Array.isArray(professionals);
  const eligibleProfessional = chooseProfessional && professionals.some(({uid}) => uid === form.profesionalUid);
  const hasProfessional = chooseProfessional ? professionals.length > 0 : Boolean(appointment.profesionalUid);
  const canSave = !disabled && (!requireAssignment || (!boxError && availableBoxes.length > 0 && hasProfessional));
  const change = ({target: {name, value}}) => {
    setSaved(false);
    setForm((current) => ({...current, [name]: value}));
    setFieldErrors((current) => ({...current, [name]: undefined}));
  };
  async function save(event) {
    event.preventDefault();
    if (saving || !canSave) return;
    const names = ["horaLlegada", "prioridad", "observacionesRecepcion", "observacionesTriage", ...vitalFields.map(([name]) => name)];
    const reception = Object.fromEntries(names.map((name) => [name, form[name] ?? ""]));
    if (requireAssignment) {
      reception.horaLlegada = appointment.recepcion?.horaLlegada ?? "";
      reception.observacionesRecepcion = appointment.recepcion?.observacionesRecepcion ?? "";
    }
    // La Function resuelve el paciente y su tutor. Aquí solo se validan los campos del formulario.
    const context = {citaId: appointment.id, pacienteId: appointment.pacienteId || "-", tutorClienteId: "-"};
    const nextErrors = {
      ...getVeterinaryReceptionFieldErrors({...reception, ...context}),
      ...getVeterinaryTriageFieldErrors({...reception, ...context}),
    };
    for (const key of Object.keys(context)) delete nextErrors[key];
    const tipoAtencion = form.tipoAtencion?.trim() ?? "";
    if (requireAssignment && !boxAvailable) nextErrors.box = "Selecciona un box disponible.";
    if (requireAssignment && !tipoAtencion) nextErrors.tipoAtencion = "Ingresa el tipo de atención.";
    if (chooseProfessional && !eligibleProfessional) nextErrors.profesionalUid = "Selecciona un profesional habilitado.";
    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;
    setSaving(true);
    setError("");
    setSaved(false);
    try {
      const assignment = requireAssignment ? {
        box: form.box, tipoAtencion, ...(chooseProfessional ? {profesionalUid: form.profesionalUid} : {}),
      } : undefined;
      const result = await saveReception(businessId, appointment.id, reception, assignment);
      setSaved(true);
      onSaved?.(result);
    } catch (failure) {
      const code = String(failure?.code || "").replace(/^functions\//, "");
      setError(["invalid-argument", "failed-precondition", "not-found", "already-exists", "aborted"].includes(code)
        ? failure.message : "No se pudo guardar la recepción. Inténtalo de nuevo.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="erp-panel">
      <h2>{requireAssignment ? "Completar triage" : "Recepción y triage"}</h2>
      {requireAssignment && <p className="erp-secondary-text">
        {chooseProfessional ? "Elige quién recibirá la orden de atención." : appointment.profesionalUid
          ? "La orden quedará asignada a " + (appointment.profesionalNombre || "quien figura como profesional a cargo") + "."
          : "Asigna un profesional en la cita para poder generar la orden."}
      </p>}
      <form className="erp-form" onSubmit={save} noValidate>
        <div className="erp-form-grid">
          <VeterinaryField label="Hora de llegada" required error={fieldErrors.horaLlegada}>
            <input className="erp-control" type="time" name="horaLlegada"
              value={(requireAssignment ? appointment.recepcion?.horaLlegada : form.horaLlegada) ?? ""}
              readOnly={requireAssignment} onChange={change} />
          </VeterinaryField>
          <VeterinaryField label="Prioridad" required error={fieldErrors.prioridad}>
            <select className="erp-control" name="prioridad" value={form.prioridad ?? ""} onChange={change}>
              <option value="">Selecciona la prioridad</option>
              {VETERINARY_TRIAGE_PRIORITIES.map((priority) => <option value={priority} key={priority}>{triageLabels[priority]}</option>)}
            </select>
          </VeterinaryField>
          {vitalFields.map(([name, label, step]) => (
            <VeterinaryField label={label} key={name} error={fieldErrors[name]}>
              <input className="erp-control" type="number" min={VETERINARY_TRIAGE_LIMITS[name].min} max={VETERINARY_TRIAGE_LIMITS[name].max} step={step} name={name} value={form[name] ?? ""} onChange={change} />
            </VeterinaryField>
          ))}
          {!requireAssignment && <VeterinaryField label="Observaciones de recepción" error={fieldErrors.observacionesRecepcion}>
            <textarea className="erp-control" name="observacionesRecepcion" maxLength={1000}
              placeholder="Anota lo que informa el tutor al llegar"
              value={form.observacionesRecepcion ?? ""} onChange={change} />
          </VeterinaryField>}
          <VeterinaryField label="Observaciones de triage" error={fieldErrors.observacionesTriage}>
            <textarea className="erp-control" name="observacionesTriage" maxLength={2000}
              placeholder="Describe los signos observados en la evaluación inicial"
              value={form.observacionesTriage ?? ""} onChange={change} />
          </VeterinaryField>
          {requireAssignment && <>
            <VeterinaryField label="Box de atención" required error={fieldErrors.box}>
              <select className="erp-control" name="box" value={boxAvailable ? form.box : ""} onChange={change}
                disabled={Boolean(boxError) || availableBoxes.length === 0}>
                <option value="">{boxes ? "Selecciona el box" : "Cargando boxes…"}</option>
                {availableBoxes.map(({nombre}) => <option key={nombre} value={nombre}>{nombre}</option>)}
              </select>
            </VeterinaryField>
            <VeterinaryField label="Tipo de atención" required error={fieldErrors.tipoAtencion}>
              <input className="erp-control" name="tipoAtencion" maxLength={100} placeholder="Ej. Consulta o control"
                value={form.tipoAtencion ?? ""} onChange={change} />
            </VeterinaryField>
            {chooseProfessional && (
              <VeterinaryField label="Profesional a cargo" required error={fieldErrors.profesionalUid}>
                <select className="erp-control" name="profesionalUid" onChange={change}
                  value={eligibleProfessional ? form.profesionalUid : ""}>
                  <option value="">Selecciona al responsable</option>
                  {professionals.map(({uid, nombre}) => <option key={uid} value={uid}>{nombre}</option>)}
                </select>
              </VeterinaryField>
            )}
          </>}
        </div>
        {requireAssignment && (boxError ? <p role="alert">{boxError}</p>
          : boxes && availableBoxes.length === 0 && <p className="erp-secondary-text">No hay boxes disponibles en este momento.</p>)}
        {chooseProfessional && !hasProfessional && <p className="erp-secondary-text">No hay profesionales habilitados para recibir la orden.</p>}
        {error && <p role="alert">{error}</p>}
        {saved && <p role="status">{requireAssignment ? "Orden de atención creada." : "Recepción y triage guardados."}</p>}
        <Button type="submit" loading={saving} disabled={!canSave}>
          {requireAssignment ? "Guardar triage y crear orden" : "Guardar recepción y triage"}
        </Button>
      </form>
    </section>
  );
}
