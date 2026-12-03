import React, {useEffect, useRef, useState} from "react";
import {CalendarDays, CheckCircle2, PawPrint} from "lucide-react";
import {Link, useParams} from "react-router-dom";
import Button from "../../../components/ui/Button";
import EmptyState from "../../../components/ui/EmptyState";
import LoadingState from "../../../components/ui/LoadingState";
import ModuleHeader from "../../../components/ui/ModuleHeader";
import {getDefaultLocaleForCountry} from "../../../domain/businessCatalog.js";
import {formatDate} from "../../../utils/formatters";
import VeterinaryField from "../VeterinaryField";
import VeterinaryAgendaCalendar from "../agenda/VeterinaryAgendaCalendar";
import {
  loadPublicVeterinarySlots, publicVeterinaryBookingError, requestPublicVeterinaryAppointment,
} from "./veterinaryPublicBookingService";
import "./veterinary-public-booking.css";

const emptyContact = {nombreTutor: "", nombreMascota: "", correo: "", telefono: "", motivo: ""};

function PublicBookingForm({token}) {
  const requestId = useRef("");
  const [date, setDate] = useState("");
  const [month, setMonth] = useState("");
  const [slots, setSlots] = useState(null);
  const [readError, setReadError] = useState("");
  const [revision, setRevision] = useState(0);
  const [option, setOption] = useState("");
  const [hour, setHour] = useState("");
  const [contact, setContact] = useState(emptyContact);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [sendError, setSendError] = useState("");

  useEffect(() => {
    let active = true;
    loadPublicVeterinarySlots(token, date)
      .then((result) => {
        if (active) setSlots({...result, query: date, revision});
      })
      .catch((error) => {
        if (active) setReadError(publicVeterinaryBookingError(error, "No pudimos cargar los horarios. Intenta nuevamente."));
      });
    return () => { active = false; };
  }, [token, date, revision]);

  const selectedDate = date || slots?.fecha || "";
  const current = slots?.query === date && slots.revision === revision ? slots : null;
  const selectedProfessional = current?.profesionales.find((item) => item.opcion === option);
  function retry() {
    setReadError("");
    setRevision((value) => value + 1);
  }
  function changeDate(day) {
    requestId.current = "";
    setOption("");
    setHour("");
    setReadError("");
    setSendError("");
    setDate(day);
  }
  function changeContact(event) {
    const {name, value} = event.target;
    requestId.current = "";
    setContact((previous) => ({...previous, [name]: value}));
    setSendError("");
  }
  async function submit(event) {
    event.preventDefault();
    if (sending || !selectedProfessional?.horas.includes(hour)) return;
    if (!contact.correo.trim() && !contact.telefono.trim()) {
      setSendError("Ingresa un teléfono o un correo para que la clínica pueda contactarte.");
      return;
    }
    if (!requestId.current) requestId.current = crypto.randomUUID();
    setSending(true);
    setSendError("");
    try {
      await requestPublicVeterinaryAppointment(token, {
        ...contact, fecha: selectedDate, hora: hour, opcion: option, requestId: requestId.current,
      });
      setSent(true);
    } catch (error) {
      setSendError(publicVeterinaryBookingError(error, "No pudimos enviar tu solicitud. Vuelve a intentarlo."));
      if (["functions/already-exists", "functions/failed-precondition"].includes(error?.code)) {
        setHour("");
        retry();
      }
    } finally {
      setSending(false);
    }
  }

  if (!slots) return readError
    ? <EmptyState title={readError} illustration="error" action={{label: "Reintentar", onClick: retry}} />
    : <LoadingState variant="section" label="Cargando agenda de la clínica..." />;
  if (sent) return (
    <section className="erp-panel">
      <EmptyState icon={CheckCircle2} title="Solicitud enviada"
        description={`Recepción de ${slots.clinica} revisará tu solicitud y te contactará para confirmar la hora.`} />
    </section>
  );
  const locale = getDefaultLocaleForCountry(slots.paisCodigo);
  return (
    <>
      <ModuleHeader title={slots.clinica} icon={PawPrint}
        description="Solicita una hora para tu mascota. La clínica te contactará para confirmar el cupo." />
      <form className="erp-panel erp-form veterinary-public-booking__form" onSubmit={submit}>
        <div className="veterinary-public-booking__group">
          <h2 className="erp-panel-title"><CalendarDays aria-hidden="true" /> Elige una hora</h2>
          <VeterinaryAgendaCalendar locale={locale} month={month || selectedDate.slice(0, 7)} today={slots.hoy}
            minDate={slots.hoy} selectedDay={selectedDate} onMonthChange={setMonth} onDayChange={changeDate} disabled={sending} />
          <p className="erp-secondary-text">Fecha seleccionada <time dateTime={selectedDate}>{formatDate(selectedDate, locale)}</time></p>
          {readError ? (
            <div>
              <p role="alert">{readError}</p>
              <Button type="button" variant="secondary" onClick={retry}>Reintentar</Button>
            </div>
          ) : !current ? <LoadingState variant="section" label="Consultando cupos..." /> : current.profesionales.length ? (
            <div className="erp-form-grid">
              <VeterinaryField label="Veterinario" required>
                <select className="erp-control" value={option} disabled={sending} required onChange={(event) => {
                  requestId.current = "";
                  setOption(event.target.value);
                  setHour("");
                  setSendError("");
                }}>
                  <option value="">Selecciona un veterinario</option>
                  {current.profesionales.map((item) => <option key={item.opcion} value={item.opcion}>{item.nombre}</option>)}
                </select>
              </VeterinaryField>
              <VeterinaryField label="Hora" required>
                <select className="erp-control" value={hour} required disabled={!selectedProfessional || sending}
                  onChange={(event) => {requestId.current = ""; setHour(event.target.value); setSendError("");}}>
                  <option value="">Selecciona una hora</option>
                  {selectedProfessional?.horas.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
              </VeterinaryField>
            </div>
          ) : <p className="erp-secondary-text" role="status">No hay horas disponibles. Elige otra fecha.</p>}
        </div>
        {selectedProfessional && hour && (
          <div className="veterinary-public-booking__group">
            <h2 className="erp-panel-title">Datos de contacto</h2>
            <div className="erp-form-grid">
              <VeterinaryField label="Nombre del tutor" required>
                <input className="erp-control" name="nombreTutor" autoComplete="name" required maxLength={120}
                  value={contact.nombreTutor} onChange={changeContact} disabled={sending} />
              </VeterinaryField>
              <VeterinaryField label="Nombre de la mascota" required>
                <input className="erp-control" name="nombreMascota" required maxLength={100}
                  value={contact.nombreMascota} onChange={changeContact} disabled={sending} />
              </VeterinaryField>
              <VeterinaryField label="Teléfono">
                <input type="tel" className="erp-control" name="telefono" autoComplete="tel" maxLength={40}
                  value={contact.telefono} onChange={changeContact} disabled={sending} />
              </VeterinaryField>
              <VeterinaryField label="Correo electrónico">
                <input type="email" className="erp-control" name="correo" autoComplete="email" maxLength={160}
                  value={contact.correo} onChange={changeContact} disabled={sending} />
              </VeterinaryField>
            </div>
            <p className="erp-secondary-text">Puedes dejar un teléfono, un correo o ambos.</p>
            <VeterinaryField label="Motivo de consulta" required>
              <textarea className="erp-control" name="motivo" required rows={3} maxLength={240}
                value={contact.motivo} onChange={changeContact} disabled={sending} />
            </VeterinaryField>
            <div className="erp-actions">
              <Button type="submit" loading={sending}>Enviar solicitud</Button>
            </div>
          </div>
        )}
        {sendError && <p role="alert">{sendError}</p>}
      </form>
    </>
  );
}

export default function VeterinaryPublicBookingPage() {
  const {token} = useParams();
  return (
    <main className="veterinary-public-booking">
      <PublicBookingForm key={token} token={token} />
      <footer>
        <Link to="/privacidad" target="_blank" rel="noopener noreferrer">Política de privacidad</Link>
      </footer>
    </main>
  );
}
