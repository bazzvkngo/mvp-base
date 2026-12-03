import React, {useCallback, useEffect, useId, useRef, useState} from "react";
import {ClipboardList, RefreshCw} from "lucide-react";
import {useNavigate} from "react-router-dom";
import Button from "../../../components/ui/Button";
import EmptyState from "../../../components/ui/EmptyState";
import LoadingState from "../../../components/ui/LoadingState";
import ModuleHeader from "../../../components/ui/ModuleHeader";
import StatusBadge from "../../../components/ui/StatusBadge";
import Tabs, {TabPanel} from "../../../components/ui/Tabs";
import {operarRecepcionVeterinaria} from "../data/veterinaryDataService";
import {VeterinarySummary} from "../VeterinaryManager";
import VeterinaryBoxes, {veterinaryBoxStatuses} from "../orders/VeterinaryBoxes";
import {VeterinaryOfficeOrders} from "../orders/VeterinaryOrders";
import VeterinaryOfficeAgenda, {VeterinaryOfficeSecretaryAgenda} from "./VeterinaryOfficeAgenda";
import {OfficeClients, OfficePatientRegistry} from "./VeterinaryOfficeRecords";
import VeterinaryOfficeSales from "./VeterinaryOfficeSales";
import "../veterinary-lists.css";
import "./veterinary-office.css";

const technicianTabs = [
  {id: "agenda", label: "Agenda"},
  {id: "boxes", label: "Boxes"},
];
const secretaryTabs = [
  {id: "boxes", label: "Boxes"},
  {id: "pacientes", label: "Pacientes"},
  {id: "clientes", label: "Clientes"},
];
const base = "/clinica-veterinaria";
const receptionPath = base + "/recepcion";
const patientPath = receptionPath + "/pacientes";
const salesPath = base + "/ventas";

const visibleErrorCodes = new Set([
  "aborted", "already-exists", "invalid-argument", "failed-precondition", "not-found", "permission-denied",
]);

function OfficeBoxes({boxes}) {
  return (
    <section className="erp-panel">
      <h2 className="erp-panel-title">Boxes de atención</h2>
      {boxes.length === 0 ? <p className="erp-secondary-text">Todavía no hay boxes configurados.</p> : (
        <ul className="erp-metric-grid veterinary-office__boxes" role="list">
          {boxes.map(({nombre, state}) => {
            const status = veterinaryBoxStatuses[state];
            return (
              <li key={nombre} className="erp-metric-card">
                <h3 className="erp-panel-title">{nombre}</h3>
                <span><StatusBadge variant={status?.variant}>{status?.label ?? "Sin estado"}</StatusBadge></span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export default function VeterinaryOffice({businessId, countryCode, scope, pane = "reception", mode, receptionTab = "boxes"}) {
  const navigate = useNavigate();
  const idPrefix = useId();
  const [technicianTab, setTechnicianTab] = useState("agenda");
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [readError, setReadError] = useState("");
  const [feedback, setFeedback] = useState(null);
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const secretary = scope === "secretaria";
  const tabs = secretary ? secretaryTabs : technicianTabs;
  const tab = secretary ? receptionTab : technicianTab;
  const refresh = useCallback(() => {
    setLoading(true);
    setReadError("");
    setRevision((previous) => previous + 1);
  }, []);

  useEffect(() => {
    let current = true;
    operarRecepcionVeterinaria(businessId, "consultar")
      .then((result) => {
        if (!current) return;
        setData(result);
        setReadError("");
      })
      .catch((error) => {
        if (!current) return;
        setData(null);
        setReadError(error?.code === "functions/permission-denied"
          ? "Tu perfil ya no tiene acceso a esta recepción."
          : "No se pudieron cargar los datos de recepción.");
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => { current = false; };
  }, [businessId, revision]);

  useEffect(() => {
    // Al cambiar desde otra pestaña de la clínica, recupera las llegadas nuevas.
    function refreshWhenVisible() {
      if (document.visibilityState === "visible" && !pending.current) refresh();
    }
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => document.removeEventListener("visibilitychange", refreshWhenVisible);
  }, [refresh]);

  async function submit(operation, payload, message) {
    if (pending.current) return false;
    pending.current = true;
    setSaving(true);
    setFeedback(null);
    try {
      const result = await operarRecepcionVeterinaria(businessId, operation, payload);
      setFeedback({message: typeof message === "function" ? message(result) : message, error: false});
      refresh();
      return true;
    } catch (error) {
      const code = String(error?.code ?? "").replace(/^functions\//, "");
      setFeedback({
        message: visibleErrorCodes.has(code) ? error.message : "No se pudo guardar el cambio. Vuelve a intentarlo.",
        error: true,
      });
      return false;
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  async function createClient(cliente) {
    const client = await operarRecepcionVeterinaria(businessId, "crearCliente", {cliente, requestId: crypto.randomUUID()});
    setData((current) => current && {
      ...current, clientes: [...current.clientes.filter(({id}) => id !== client.id), client],
    });
    setFeedback({message: "Cliente registrado.", error: false});
    refresh();
    return client;
  }

  function patientCreated() {
    setFeedback({message: "Paciente registrado.", error: false});
    refresh();
  }

  function triageSaved() {
    setFeedback({message: "Triage completado. La orden quedó lista para el profesional asignado.", error: false});
    refresh();
  }

  async function saveBox(_businessId, nombre) {
    await operarRecepcionVeterinaria(businessId, "agregarBox", {nombre});
    refresh();
  }

  function changeTab(next) {
    setFeedback(null);
    if (secretary) navigate(receptionPath + "/" + next);
    else setTechnicianTab(next);
  }

  const panels = data && (secretary ? {
    boxes: <VeterinaryBoxes businessId={businessId} boxes={data.boxes} professionals={data.profesionales}
      names={new Map(data.pacientes.map(({id, nombre}) => [id, nombre]))}
      onOpenOrder={(order) => navigate(base + "/ordenes/" + encodeURIComponent(order.id))} saveBox={saveBox} />,
    pacientes: <OfficePatientRegistry businessId={businessId} countryCode={countryCode} active={tab === "pacientes"}
      clients={data.clientes} patients={data.pacientes} createClient={createClient} onPatientCreated={patientCreated}
      adding={mode === "new"} onRegister={() => navigate(patientPath + "/nuevo")} onReturnToPatients={() => navigate(patientPath)} />,
    clientes: <OfficeClients businessId={businessId} clients={data.clientes} countryCode={countryCode}
      createClient={createClient} active={tab === "clientes"} />,
  } : {
    agenda: <VeterinaryOfficeAgenda businessId={businessId} appointments={data.citas} patients={data.pacientes}
      walkIns={data.ingresosSinCita} professionals={data.profesionales}
      boxes={data.boxes} saving={saving || loading} onTriageSaved={triageSaved} />,
    boxes: <OfficeBoxes boxes={data.boxes} />,
  });
  const reception = !secretary || pane === "reception";

  return (
    <section className={pane === "agenda" || pane === "summary" ? "erp-page" : "erp-page veterinary-office"}>
      {reception && tab !== "pacientes" && <ModuleHeader className="veterinary-module-header" icon={ClipboardList} title="Recepción veterinaria"
        description={secretary ? "Gestiona los boxes, registra pacientes y consulta clientes."
          : "Completa el triage de los pacientes presentes y elige el box de atención."}
        actions={<Button type="button" icon={RefreshCw} variant="secondary" onClick={refresh} disabled={loading || saving}>
          Actualizar
        </Button>} />}
      {feedback && <p role={feedback.error ? "alert" : "status"}>{feedback.message}</p>}
      {!data && loading && <LoadingState variant="section" label="Cargando recepción veterinaria..." />}
      {!data && readError && <EmptyState title={readError} illustration="error"
        action={{label: "Reintentar", onClick: refresh}} />}
      {reception && panels && (
        <>
          <Tabs idPrefix={idPrefix} label="Herramientas de recepción" tabs={tabs} value={tab} onChange={changeTab} />
          {tabs.map(({id}) => (
            <TabPanel key={id} id={id} idPrefix={idPrefix} active={tab === id}>
              {panels[id]}
            </TabPanel>
          ))}
        </>
      )}
      {data && pane === "summary" && <VeterinarySummary appointments={data.citas} patients={data.pacientes}
        attentions={data.ordenes} reception
        serviceCount={data.resumen.servicios} pharmacyCount={data.resumen.productosFarmacia} patientsPath={patientPath} />}
      {data && pane === "agenda" && <VeterinaryOfficeSecretaryAgenda businessId={businessId} mode={mode}
        appointments={data.citas} patients={data.pacientes} professionals={data.profesionales}
        submit={submit} saving={saving || loading} onAppointmentConfirmed={refresh} />}
      {data && pane === "orders" && <VeterinaryOfficeOrders businessId={businessId} mode={mode} orders={data.ordenes}
        patients={data.pacientes} professionals={data.profesionales} boxes={data.boxes} submit={submit}
        refresh={refresh} loading={loading} />}
      {data && pane === "sales" && <VeterinaryOfficeSales businessId={businessId} active revision={revision}
        inventory={data.inventario} clients={data.clientes} submit={submit} saving={saving} adding={mode === "new"}
        onNewSale={() => navigate(salesPath + "/nueva")} onReturnToSales={() => navigate(salesPath)} />}
    </section>
  );
}
