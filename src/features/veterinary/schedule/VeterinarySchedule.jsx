import React, {useEffect, useId, useState} from "react";
import {ArrowLeft, CalendarClock, Moon, Plus, Sun, X} from "lucide-react";
import {useNavigate} from "react-router-dom";
import Button from "../../../components/ui/Button";
import EmptyState from "../../../components/ui/EmptyState";
import LoadingState from "../../../components/ui/LoadingState";
import ModuleHeader from "../../../components/ui/ModuleHeader";
import Notice from "../../../components/ui/Notice";
import Tabs, {TabPanel} from "../../../components/ui/Tabs";
import {configurarHorariosVeterinarios} from "../data/veterinaryDataService";
import {addVeterinarySchedulePreset, getVeterinaryRangesOutsideClinicHours} from "../domain/veterinaryScheduleModel.mjs";
import VeterinaryField from "../VeterinaryField";
import "./veterinary-schedule.css";

const WEEKDAYS = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
const scheduleTabs = [
  {id: "clinica", label: "Horario general"},
  {id: "profesionales", label: "Horarios de veterinarios"},
];
const agendaPath = "/clinica-veterinaria/agenda";
const nightStarts = "20:00";
const nightEnds = "08:00";

const includesEvening = ({desde, hasta}) => !desde || !hasta || desde >= nightStarts || hasta === "00:00" || hasta > nightStarts;
const includesMorning = ({desde, hasta}) => !desde || !hasta || desde < nightEnds;

function scheduleError(error, fallback) {
  const code = String(error?.code ?? "").replace(/^functions\//, "");
  return ["aborted", "invalid-argument", "failed-precondition", "permission-denied"].includes(code)
    ? error.message : fallback;
}

function WeeklyHoursEditor({initialDays, clinicDays, closedLabel, saveLabel, successMessage, onSave}) {
  const [days, setDays] = useState(() => initialDays ?? WEEKDAYS.map(() => []));
  const [selectedDay, setSelectedDay] = useState(0);
  const [wholeWeek, setWholeWeek] = useState(false);
  const [nightView, setNightView] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [presetWarning, setPresetWarning] = useState("");
  const day = WEEKDAYS[selectedDay];
  const nextDay = (selectedDay + 1) % WEEKDAYS.length;
  const outside = clinicDays ? getVeterinaryRangesOutsideClinicHours(days, clinicDays)[0] : null;

  function editDay(dayIndex, update) {
    setDays((current) => current.map((ranges, index) => index === dayIndex ? update(ranges) : ranges));
    setError("");
    setNotice("");
    setPresetWarning("");
  }

  function addRange() {
    editDay(selectedDay, (ranges) => {
      const first = clinicDays?.[selectedDay]?.[0] ?? {desde: "08:00", hasta: "20:00"};
      return [...ranges, ranges.length === 0 ? first : {desde: "", hasta: ""}];
    });
  }

  function addPreset(preset) {
    const targetDays = wholeWeek ? WEEKDAYS.map((_, index) => index) : [selectedDay];
    const proposed = addVeterinarySchedulePreset(days, preset, targetDays);
    const unavailable = clinicDays ? getVeterinaryRangesOutsideClinicHours(proposed, clinicDays)
      .filter(({day, range}) => !days[day].includes(range)) : [];
    const omitted = new Set(unavailable.map(({range}) => range));
    setDays(omitted.size ? proposed.map((ranges) => ranges.filter((range) => !omitted.has(range))) : proposed);
    setNightView(preset === "nocturno");
    setError("");
    setNotice("");
    setPresetWarning(omitted.size ? "Se omitieron los tramos fuera del horario general de la clínica." : "");
  }

  async function save(event) {
    event.preventDefault();
    if (saving || outside) return;
    setSaving(true);
    setError("");
    setNotice("");
    setPresetWarning("");
    try {
      const normalized = await onSave(days);
      setDays(normalized);
      setNotice(successMessage);
    } catch (failure) {
      const invalidDay = failure?.details?.dia;
      if (Number.isInteger(invalidDay) && WEEKDAYS[invalidDay]) {
        setSelectedDay(invalidDay);
        setNightView(false);
      }
      setError(scheduleError(failure, "No se pudo guardar el horario. Vuelve a intentarlo."));
    } finally {
      setSaving(false);
    }
  }

  function dayFields(dayIndex, title, includes) {
    const name = WEEKDAYS[dayIndex];
    const clinicClosed = clinicDays?.[dayIndex]?.length === 0;
    const rows = days[dayIndex].map((range, index) => ({range, index}))
      .filter(({range}) => !includes || includes(range));
    return (
      <fieldset className="veterinary-schedule-day" disabled={saving} key={name}>
        <legend>{title}</legend>
        {rows.length === 0 && <p className="erp-secondary-text">
          {clinicClosed ? "La clínica está cerrada este día." : nightView ? "Sin tramos de atención en este turno." : closedLabel}
        </p>}
        {rows.map(({range, index}, rowIndex) => (
          <div className="veterinary-schedule-range" key={index}>
            {["desde", "hasta"].map((field) => {
              const label = field === "desde" ? "Desde" : "Hasta";
              return (
                <VeterinaryField key={field} label={label} required>
                  <input aria-label={`${label}, ${name}, tramo ${rowIndex + 1}`} className="erp-control" type="time"
                    value={range[field]} required onChange={({target}) => {
                      const time = target.value;
                      editDay(dayIndex, (slots) => slots.map((slot, slotIndex) => slotIndex === index
                        ? {...slot, [field]: time} : slot));
                    }} />
                </VeterinaryField>
              );
            })}
            <Button type="button" variant="secondary" icon={X} aria-label={`Quitar tramo ${rowIndex + 1} del ${name.toLowerCase()}`}
              onClick={() => editDay(dayIndex, (slots) => slots.filter((_, slotIndex) => slotIndex !== index))}>
              Quitar
            </Button>
          </div>
        ))}
        {!nightView && (
          <Button type="button" variant="secondary" icon={Plus} aria-label={`Agregar tramo al ${name.toLowerCase()}`}
            disabled={clinicClosed} onClick={addRange}>Agregar tramo</Button>
        )}
      </fieldset>
    );
  }

  return (
    <form className="veterinary-schedule-editor" onSubmit={save}>
      <div className="erp-form-grid">
        <VeterinaryField label="Día de atención">
          <select className="erp-control" value={selectedDay} disabled={saving}
            onChange={({target}) => setSelectedDay(Number(target.value))}>
            {WEEKDAYS.map((day, index) => <option key={day} value={index}>{day}</option>)}
          </select>
        </VeterinaryField>
        <label className="ui-checkbox">
          <input className="ui-checkbox__input" type="checkbox" checked={wholeWeek} disabled={saving}
            onChange={({target}) => setWholeWeek(target.checked)} />
          <span className="ui-checkbox__label">Aplicar a toda la semana</span>
        </label>
      </div>
      <div className="erp-actions">
        <Button type="button" variant="secondary" icon={Sun} disabled={saving} onClick={() => addPreset("diurno")}>Tramo diurno</Button>
        <Button type="button" variant="secondary" icon={Moon} disabled={saving} onClick={() => addPreset("nocturno")}>Tramo nocturno</Button>
        <Button type="submit" loading={saving} disabled={Boolean(outside)}>{saveLabel}</Button>
      </div>
      <p className="erp-secondary-text">Diurno de 08:00 a 20:00. Nocturno de 20:00 a 08:00 del día siguiente.</p>
      <div className="erp-actions">
        <Button type="button" variant="secondary" disabled={saving} onClick={() => setNightView((current) => !current)}>
          {nightView ? "Ver día completo" : "Ver turno nocturno"}
        </Button>
      </div>
      {error && !outside && <p role="alert">{error}</p>}
      {outside && (
        <Notice variant="error" actions={
          <Button type="button" variant="secondary" onClick={() => {setSelectedDay(outside.day); setNightView(false);}}>
            Revisar tramo
          </Button>
        }>
          El tramo del {WEEKDAYS[outside.day].toLowerCase()} de {outside.range.desde} a {outside.range.hasta} queda
          fuera del horario general de la clínica. Ajústalo o quítalo para guardar.
        </Notice>
      )}
      {presetWarning && <Notice variant="warning" role="alert">{presetWarning}</Notice>}
      {notice && <p role="status">{notice}</p>}
      {nightView ? (
        <>
          {dayFields(selectedDay, day + " · 20:00 a medianoche", includesEvening)}
          {dayFields(nextDay, WEEKDAYS[nextDay] + " · Medianoche a 08:00", includesMorning)}
        </>
      ) : dayFields(selectedDay, day)}
    </form>
  );
}

export default function VeterinarySchedule({businessId}) {
  const navigate = useNavigate();
  const tabsId = useId();
  const [tab, setTab] = useState("clinica");
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [revision, setRevision] = useState(0);
  const [professionalUid, setProfessionalUid] = useState("");

  useEffect(() => {
    let active = true;
    configurarHorariosVeterinarios(businessId, "consultar")
      .then((config) => { if (active) setData(config); })
      .catch((failure) => {
        if (active) setLoadError(scheduleError(failure, "No se pudieron cargar los horarios de atención."));
      });
    return () => { active = false; };
  }, [businessId, revision]);

  const selectedProfessional = data?.profesionales.find(({uid}) => uid === professionalUid);

  async function saveClinic(dias) {
    const saved = await configurarHorariosVeterinarios(businessId, "guardarClinica", {dias});
    setData((current) => ({...current, clinica: saved.dias}));
    return saved.dias;
  }

  async function saveProfessional(dias) {
    try {
      const saved = await configurarHorariosVeterinarios(businessId, "guardarProfesional", {profesionalUid: professionalUid, dias});
      setData((current) => ({...current, profesionales: current.profesionales.map((professional) =>
        professional.uid === professionalUid ? {...professional, dias: saved.dias} : professional)}));
      return saved.dias;
    } catch (failure) {
      if (failure?.details?.horarioGeneral) setRevision((value) => value + 1);
      throw failure;
    }
  }

  return (
    <div className="erp-page">
      <nav aria-label="Agenda veterinaria">
        <Button type="button" icon={ArrowLeft} variant="secondary" onClick={() => navigate(agendaPath)}>
          Volver a la agenda
        </Button>
      </nav>
      <ModuleHeader className="veterinary-module-header" icon={CalendarClock} title="Horarios de atención"
        description="Define cuándo abre la clínica y en qué horarios atiende cada veterinario." />
      {!data && !loadError && <LoadingState variant="section" label="Cargando horarios de atención..." />}
      {loadError && <EmptyState title={loadError} illustration="error"
        action={{label: "Reintentar", onClick: () => {setLoadError(""); setRevision((value) => value + 1);}}} />}
      {data && (
        <>
          <Tabs idPrefix={tabsId} label="Horarios de atención" tabs={scheduleTabs} value={tab} onChange={setTab} />
          <TabPanel idPrefix={tabsId} id="clinica" active={tab === "clinica"}>
            <section className="erp-panel veterinary-schedule-panel" aria-labelledby={tabsId + "-general"}>
              <div>
                <h2 className="erp-panel-title" id={tabsId + "-general"}>Horario general</h2>
                <p className="erp-secondary-text">
                  {data.clinica ? "Los días sin tramos quedan cerrados." : "Agrega los tramos y guarda para activar el horario general."}
                </p>
              </div>
              <WeeklyHoursEditor initialDays={data.clinica} closedLabel="Cerrado"
                saveLabel="Guardar horario general" successMessage="Horario general guardado." onSave={saveClinic} />
            </section>
          </TabPanel>
          <TabPanel idPrefix={tabsId} id="profesionales" active={tab === "profesionales"}>
            <section className="erp-panel veterinary-schedule-panel" aria-labelledby={tabsId + "-profesionales"}>
              <div>
                <h2 className="erp-panel-title" id={tabsId + "-profesionales"}>Horarios de veterinarios</h2>
                <p className="erp-secondary-text">Agenda ofrece cupos de 30 minutos dentro de ambos horarios.</p>
              </div>
              {data.profesionales.length > 0 ? (
                <>
                  <VeterinaryField label="Veterinario">
                    <select className="erp-control" value={professionalUid} onChange={({target}) => setProfessionalUid(target.value)}>
                      <option value="">Selecciona al veterinario</option>
                      {data.profesionales.map(({uid, nombre}) => <option key={uid} value={uid}>{nombre}</option>)}
                    </select>
                  </VeterinaryField>
                  {selectedProfessional && (data.clinica ? (
                    <WeeklyHoursEditor key={professionalUid} initialDays={selectedProfessional.dias}
                      clinicDays={data.clinica} closedLabel="No atiende" saveLabel="Guardar horario del veterinario"
                      successMessage="Horario del veterinario guardado." onSave={saveProfessional} />
                  ) : (
                    <Notice variant="warning" role="alert">Guarda primero el horario general de la clínica.</Notice>
                  ))}
                </>
              ) : <p className="erp-secondary-text">Todavía no hay veterinarios habilitados para recibir citas.</p>}
            </section>
          </TabPanel>
        </>
      )}
    </div>
  );
}
