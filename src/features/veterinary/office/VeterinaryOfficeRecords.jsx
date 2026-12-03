import React, {useEffect, useState} from "react";
import {ArrowLeft, Plus, Users} from "lucide-react";
import Button from "../../../components/ui/Button";
import EmptyState from "../../../components/ui/EmptyState";
import LoadingState from "../../../components/ui/LoadingState";
import {getFiscalIdentifierLabel} from "../../../domain/fiscalIdentifier.mjs";
import ClientFormDialog from "../../clients/ClientFormDialog";
import VeterinarySearchField from "../VeterinarySearchField";
import {operarRecepcionVeterinaria} from "../data/veterinaryDataService";
import {getVeterinaryFiscalSearchKey, normalizeVeterinarySearchText} from "../veterinarySearch.mjs";
import PatientDetail from "../patients/PatientDetail";
import VeterinaryPatientList from "../patients/VeterinaryPatientList";
import {PatientForm} from "../patients/VeterinaryPatients";

function useOfficeFiscalSearch(businessId, countryCode, search, active) {
  const key = active ? getVeterinaryFiscalSearchKey(countryCode, search) : "";
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!key) return;
    let current = true;
    const timer = window.setTimeout(() => {
      operarRecepcionVeterinaria(businessId, "buscarClientePorIdentificacion", {identificadorFiscalNormalizado: key})
          .then(({clienteIds}) => { if (current) setResult({businessId, key, clientIds: clienteIds}); })
          .catch(() => { if (current) setResult({businessId, key, error: true}); });
    }, 250);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [businessId, key]);

  if (!key) return undefined;
  return result?.businessId === businessId && result.key === key ? result : {loading: true};
}

async function saveOfficePatient(businessId, {pacienteId, paciente, requestId, fotoPerfil}) {
  const result = await operarRecepcionVeterinaria(businessId, "crearPaciente", {
    pacienteId, paciente, requestId, ...(fotoPerfil === undefined ? {} : {fotoPerfil}),
  });
  return result.pacienteId;
}

async function loadOfficePhoto(businessId, pacienteId) {
  const {fotoPerfil} = await operarRecepcionVeterinaria(businessId, "fotoPerfilPaciente", {pacienteId});
  return fotoPerfil;
}

function BackToOfficePatients({onBack}) {
  return (
    <nav aria-label="Clínica Veterinaria">
      <Button type="button" variant="secondary" icon={ArrowLeft} onClick={onBack}>
        Volver a Pacientes
      </Button>
    </nav>
  );
}

function OfficePatientDetail({businessId, pacienteId, onBack}) {
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    operarRecepcionVeterinaria(businessId, "consultarPaciente", {pacienteId})
      .then((details) => { if (active) setResult({details}); })
      .catch(() => { if (active) setResult({error: true}); });
    return () => { active = false; };
  }, [businessId, pacienteId, attempt]);

  const details = result?.details;
  return (
    <div className="veterinary-office__stack">
      <BackToOfficePatients onBack={onBack} />
      {!result ? <LoadingState variant="section" label="Cargando ficha administrativa..." />
        : result.error ? <EmptyState illustration="error" title="No se pudo abrir la ficha del paciente"
          action={{label: "Reintentar", onClick: () => {setResult(null); setAttempt((current) => current + 1);}}} />
          : <PatientDetail administrative businessId={businessId}
            patient={{...details.paciente, fotoPerfil: details.fotoPerfil}}
            tutor={details.tutor ? {nombreRazonSocial: details.tutor.nombre} : null} />}
    </div>
  );
}

export function OfficePatientRegistry({
  businessId, clients, patients, countryCode, createClient, onPatientCreated, adding, onRegister, onReturnToPatients, active,
}) {
  const [selectedId, setSelectedId] = useState("");
  const [search, setSearch] = useState("");
  const tutors = clients.map(({id, nombre}) => ({id, nombreRazonSocial: nombre, estado: "activo"}));
  const tutorById = new Map(tutors.map((tutor) => [tutor.id, tutor]));
  const fiscalSearch = useOfficeFiscalSearch(businessId, countryCode, search, active && !selectedId && !adding);

  if (selectedId) {
    return <OfficePatientDetail key={selectedId} businessId={businessId} pacienteId={selectedId} onBack={() => setSelectedId("")} />;
  }
  if (adding) {
    async function registerTutor(_businessId, payload) {
      const {id, nombre} = await createClient(payload);
      return {clienteId: id, nombreRazonSocial: nombre, estado: "activo"};
    }
    function patientSaved() {
      onReturnToPatients();
      onPatientCreated();
    }
    return (
      <div className="veterinary-office__stack">
        <BackToOfficePatients onBack={onReturnToPatients} />
        <PatientForm businessId={businessId} countryCode={countryCode} tutors={tutors}
          createTutor={registerTutor} savePatient={saveOfficePatient} onSaved={patientSaved} />
      </div>
    );
  }
  return (
    <div className="erp-page">
      <VeterinaryPatientList businessId={businessId} countryCode={countryCode} patients={patients}
        getTutor={(patient) => tutorById.get(patient.tutorClienteId)}
        search={search} onSearchChange={setSearch} onRegister={onRegister} onOpenPatient={setSelectedId}
        loadPhoto={loadOfficePhoto} fiscalSearch={fiscalSearch} />
    </div>
  );
}

export function OfficeClients({businessId, clients, countryCode, createClient, active}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const fiscalLabel = getFiscalIdentifierLabel(countryCode);
  const query = normalizeVeterinarySearchText(search);
  const fiscalSearch = useOfficeFiscalSearch(businessId, countryCode, search, active);
  const matchingIds = new Set(fiscalSearch?.clientIds);
  const visibleClients = clients.filter(({id, nombre}) =>
    normalizeVeterinarySearchText(nombre).includes(query) || matchingIds.has(id));
  return (
    <section className="erp-panel veterinary-list-panel">
      <header className="erp-panel-header">
        <h2 className="erp-panel-title">Clientes activos</h2>
        <Button type="button" icon={Plus} onClick={() => setOpen(true)}>Registrar cliente</Button>
      </header>
      <VeterinarySearchField label="Buscar clientes" placeholder={`Nombre o ${fiscalLabel}`}
        fiscalLabel={fiscalLabel} value={search} onChange={setSearch} fiscalSearch={fiscalSearch} />
      {visibleClients.length > 0 ? (
        <ul className="veterinary-record-list" role="list">
          {visibleClients.map(({id, nombre}) => <li key={id}><strong>{nombre}</strong></li>)}
        </ul>
      ) : !fiscalSearch?.loading && !fiscalSearch?.error && (
        clients.length === 0 ? <EmptyState headingLevel={3} icon={Users} title="Todavía no hay clientes registrados" />
          : <p className="erp-empty-state" role="status">No se encontraron coincidencias.</p>
      )}
      <ClientFormDialog open={open} onClose={() => setOpen(false)} onSubmit={createClient} countryCode={countryCode} />
    </section>
  );
}
