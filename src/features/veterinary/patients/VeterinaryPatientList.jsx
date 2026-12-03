import React from "react";
import {PawPrint, Plus} from "lucide-react";
import Button from "../../../components/ui/Button";
import EmptyState from "../../../components/ui/EmptyState";
import ModuleHeader from "../../../components/ui/ModuleHeader";
import {getFiscalIdentifierLabel} from "../../../domain/fiscalIdentifier.mjs";
import VeterinarySearchField from "../VeterinarySearchField";
import {normalizeVeterinaryMicrochip} from "../domain/patientModel.mjs";
import {getVeterinaryFiscalSearchKey, normalizeVeterinarySearchText} from "../veterinarySearch.mjs";
import VeterinaryPatientDirectory from "./VeterinaryPatientDirectory";
import "../veterinary-lists.css";

export default function VeterinaryPatientList({
  businessId, patients, getTutor, onRegister, onOpenPatient, loadPhoto, search, onSearchChange,
  countryCode = "CL", fiscalSearch, matchesTutorSearch,
}) {
  const query = normalizeVeterinarySearchText(search);
  const chipQuery = normalizeVeterinaryMicrochip(search);
  const fiscalKey = getVeterinaryFiscalSearchKey(countryCode, search);
  const fiscalLabel = getFiscalIdentifierLabel(countryCode);
  const matchingTutors = new Set(fiscalSearch?.clientIds);
  const visiblePatients = patients
    .filter((patient) => {
      const tutor = getTutor(patient);
      const tutorIdentification = tutor?.identificadorFiscalNormalizado || tutor?.identificadorFiscalValor ||
        tutor?.rutNormalizado || tutor?.rut;
      return [patient.nombre, patient.especie, tutor?.nombreRazonSocial]
          .some((value) => normalizeVeterinarySearchText(value).includes(query)) ||
        (chipQuery && normalizeVeterinaryMicrochip(patient.microchip).includes(chipQuery)) ||
        matchingTutors.has(patient.tutorClienteId) ||
        matchesTutorSearch?.(tutor, search) ||
        (fiscalKey && getVeterinaryFiscalSearchKey(countryCode, tutorIdentification) === fiscalKey);
    })
    .sort((left, right) => String(left.nombre ?? "").localeCompare(String(right.nombre ?? ""), "es-CL"));

  return (
    <>
      <ModuleHeader
        className="veterinary-module-header"
        actions={<Button type="button" icon={Plus} onClick={onRegister}>Registrar paciente</Button>}
        description="Registra y consulta las fichas de los pacientes de tu clínica."
        hasData={patients.length > 0}
        icon={PawPrint}
        title="Pacientes"
      />
      {patients.length === 0 ? (
        <EmptyState
          action={{label: "Registrar paciente", icon: Plus, onClick: onRegister}}
          description="Crea la ficha del primer paciente y asóciala a su tutor."
          icon={PawPrint}
          title="Aún no hay pacientes"
        />
      ) : (
        <section className="erp-panel veterinary-list-panel">
          <VeterinarySearchField label="Buscar pacientes" placeholder={`Nombre, especie, tutor, ${fiscalLabel} o microchip`}
            fiscalLabel={fiscalLabel} value={search} onChange={onSearchChange} fiscalSearch={fiscalSearch} />
          {visiblePatients.length ? (
            <VeterinaryPatientDirectory businessId={businessId} patients={visiblePatients} getTutor={getTutor}
              onOpenPatient={onOpenPatient} loadPhoto={loadPhoto} />
          ) : !fiscalSearch?.loading && !fiscalSearch?.error && (
            <p className="erp-empty-state" role="status">No se encontraron coincidencias.</p>
          )}
        </section>
      )}
    </>
  );
}
