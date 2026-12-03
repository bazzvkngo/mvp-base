import React, {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {Archive, Clock, Columns3, Info, LayoutList, PackageOpen, Pencil, Plus, Receipt, RefreshCw, Search} from "lucide-react";
import {useLocation, useNavigate, useSearchParams} from "react-router-dom";
import AppIcon from "../components/ui/AppIcon";
import ScanProductButton from "../components/barcode/ScanProductButton";
import Button from "../components/ui/Button";
import Notice from "../components/ui/Notice";
import EmptyStateIllustration from "../components/ui/EmptyStateIllustration";
import LoadingState from "../components/ui/LoadingState";
import ResponsiveDialog from "../components/ui/ResponsiveDialog";
import {SkeletonCards, SkeletonRegion, SkeletonTable} from "../components/ui/Skeleton";
import StatusBadge from "../components/ui/StatusBadge";
import {TabPanel, Tabs} from "../components/ui/Tabs";
import WorkAccumulatedCostLabel from "../features/works/WorkAccumulatedCostLabel.jsx";
import WorkAnnulForm from "../features/works/WorkAnnulForm.jsx";
import WorkAdditionalsSection from "../features/works/WorkAdditionalsSection.jsx";
import WorkClosedProjects from "../features/works/WorkClosedProjects.jsx";
import {BalanceEmptyValue, WORK_BALANCE_HELP, WorkBalanceResult, getExcludedMaterialExpense} from "../features/works/WorkBalanceParts.jsx";
import WorkInfoTip from "../features/works/WorkInfoTip.jsx";
import {CostField, CostMoneyInput, WorkCostBreakdown, WorkCostDisclosure, WorkCostEmpty, WorkCostEntry, WorkFormError} from "../features/works/WorkCostParts.jsx";
import WorkExpenseEvidence from "../features/works/WorkExpenseEvidence.jsx";
import WorkQuickPurchase from "../features/works/WorkQuickPurchase.jsx";
import useWorkFormSubmit from "../features/works/useWorkFormSubmit.js";
import WorkQuoteSelector from "../features/works/WorkQuoteSelector.jsx";
import WorkProjectBoard from "../features/works/WorkProjectBoard.jsx";
import {WORK_CLOSED_BALANCE_LIMIT, hasWorkInventoryMaterials, WORK_EXPENSE_CATEGORIES, WORK_PRIORITIES, WORK_STATUSES, buildQuickWorkCreationPayload, buildWorkDailyCostSummary, canManageWorks, canOperateWorkTask, canViewWorkProfitability, filterWorkCostsByTaskScope, getClosedWorks, getDefaultBoardWorkId, getEligibleWorkQuoteOptions, getInventoryCurrentCost, getWorkAccumulatedCost, getWorkClosedResultKind, getWorkExpenseDocumentLabel, getWorkCostSummary, getWorkDraftErrors, getWorkHistoricalPersonIdentity, getWorkMemberIdentity, getWorkMemberOptionLabel, getWorkOperationalIndicators, getWorkPersonShort, getWorkPriorityLabel, getWorkSaleMaterials, getWorkSaleMaterialsByWork, getWorkStatusLabel, getWorkTaskProgress, humanizeWorkEvent, isWorkClosed, isWorkOperationalReadOnly, matchesWorkFilters, resolveWorkMaterialScan, WORK_COST_SCOPE_ORPHAN} from "../domain/workModel.mjs";
import {canManageSales} from "../domain/saleModel.mjs";
import {listarMiembrosNegocio} from "../services/businessMemberService.js";
import {listarClientes} from "../services/clientService.js";
import {getInventoryItems} from "../services/inventoryService.js";
import {getQuotes} from "../services/quoteService.js";
import {listarVentas} from "../services/saleService.js";
import {actualizarSubtareaTrabajo, actualizarTrabajo, agregarNotaTrabajo, agregarSubtareaTrabajo, agregarTareaTrabajo, anularAdicionalTrabajo, anularDocumentacionTareaTrabajo, anularGastoTrabajo, anularHorasHombreTrabajo, asignarTareaTrabajo, cambiarEstadoTareaTrabajo, cambiarEstadoTrabajo, cargarFichaTrabajo, crearAdicionalTrabajo, createWorkCostRequestId, createWorkRequestId, createWorkTaskRequestId, crearTrabajo, documentarTareaTrabajo, eliminarSubtareaTrabajo, eliminarTareaTrabajo, listarTrabajos, obtenerBalanceTrabajo, obtenerEnlaceEvidenciaGastoTrabajo, registrarDevolucionMaterialTrabajo, registrarGastoTrabajo, registrarHorasHombreTrabajo, registrarSalidaMaterialTrabajo, subirEvidenciaGastoTrabajo} from "../services/workService.js";
import {describeQuantity} from "../domain/quantityText.mjs";
import {formatMoney} from "../utils/formatters.js";
import "../features/works/works.css";
import useBusinessFormat from "../hooks/useBusinessFormat";

// Ayudas ⓘ del formulario de trabajo. Cada una describe lo que la pantalla hace de verdad: la prioridad es una etiqueta y un
// filtro (no ordena la lista ni el tablero) y las fechas no generan alertas de atraso.
const WORK_FORM_HELP = Object.freeze({
  cotizacion: "Al vincularla, el trabajo toma el cliente, los materiales descontados y los ingresos de la venta para calcular el balance. Una vez guardado el trabajo con cotización, no se puede cambiar.",
  cliente: "A quién se le hace el trabajo. Si hay cotización, viene de ella.",
  responsable: "Quien responde por el trabajo.",
  equipo: "Quienes participan además del responsable.",
  prioridad: "Marca qué tan importante es el trabajo. Se muestra como etiqueta si no es Normal y permite filtrar la lista.",
  fechas: "Fechas estimadas, opcionales. Se ven en la ficha y, al cerrar el trabajo, se compara el plazo planificado con la duración real.",
});

const EMPTY_WORK = Object.freeze({titulo: "", descripcion: "", clienteId: "", cotizacionId: "", responsableUid: "", participanteUids: [], estado: "pendiente", prioridad: "normal", fechaInicio: "", fechaPrevista: ""});
const NEW_CLIENT_VALUE = "__new_client__";
// Tipo de gasto con el que abre (y se reinicia) el formulario «Nuevo gasto». Operativo es directo y siempre suma al costo; Material sin documento no suma cuando el trabajo ya tiene materiales de inventario.
const DEFAULT_EXPENSE_CATEGORY = "OPERATIVO";
const EMPTY_FILE = Object.freeze({tareas: [], notas: [], historial: [], vinculos: [], cotizaciones: [], ventas: [], gastos: [], horasHombre: [], materiales: [], adicionales: []});
const WORK_DETAIL_TABS = Object.freeze([
  {id: "datos", label: "Datos"},
  {id: "comercial", label: "Comercial"},
  {id: "balance", label: "Balance"},
  {id: "notas", label: "Notas e historial"},
]);

function dateLabel(value, withTime = false) {
  if (!value) return "—";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00`) : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("es-CL", withTime ? {day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit"} : {day: "2-digit", month: "short", year: "numeric"});
}

// Datos secundarios de la página: se cargan en segundo plano, cada uno con su propio estado de carga y de error, para
// que la Lista se pinte apenas llega `listarTrabajos`. Un fallo aquí nunca tumba la Lista; solo deja sin datos a lo que
// depende de ellos (formulario, selectores, costo de la Lista), con aviso y Reintentar.
const BACKGROUND_SOURCES = Object.freeze({
  clients: Object.freeze({label: "los clientes", impact: "No podrás elegir cliente al crear o editar trabajos."}),
  members: Object.freeze({label: "los miembros del negocio", impact: "Responsables y equipo no estarán disponibles."}),
  inventory: Object.freeze({label: "el inventario", impact: "Materiales y adicionales no estarán disponibles."}),
  quotes: Object.freeze({label: "las cotizaciones", impact: "No podrás vincular una cotización."}),
  sales: Object.freeze({label: "las ventas", impact: "El costo acumulado de la Lista no se puede calcular."}),
});
// Solo OWNER/ADMIN (canManage) cargan clientes, miembros, cotizaciones y ventas; el inventario lo cargan todos.
const createSourcesState = (canManage) => Object.fromEntries(Object.keys(BACKGROUND_SOURCES).map((key) => [key, {loading: key === "inventory" || canManage, error: ""}]));

function Status({value}) {
  const variant = value === "completado" ? "success" : ["cancelado", "en_espera"].includes(value) ? "warning" : "neutral";
  return <StatusBadge variant={variant}>{getWorkStatusLabel(value)}</StatusBadge>;
}

function Priority({value}) {
  return <span className={`works-priority works-priority--${value}`}>{getWorkPriorityLabel(value)}</span>;
}

export default function WorksPage({businessId, countryCode, currencyCode, currentUserUid, role}) {
  const { locale: businessLocale } = useBusinessFormat();
  const canManage = canManageWorks(role);
  const location = useLocation();
  const navigate = useNavigate();
  const createRequestRef = useRef("");
  const [works, setWorks] = useState([]);
  const [clients, setClients] = useState([]);
  const [members, setMembers] = useState([]);
  const [quotes, setQuotes] = useState([]);
  const [sales, setSales] = useState([]);
  const [inventoryProducts, setInventoryProducts] = useState([]);
  const [catalogItems, setCatalogItems] = useState([]);
  const [sources, setSources] = useState(() => createSourcesState(canManage));
  const sourceRequestRef = useRef({});
  const {clients: clientsState, members: membersState, inventory: inventoryState, quotes: quotesState, sales: salesState} = sources;
  // `loading` es solo la carga de la lista de trabajos.
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  // Un fallo de carga nunca se muestra como vacío: lista y ficha tienen su
  // propio estado de error, separado de `error` (errores de acciones).
  const [loadError, setLoadError] = useState("");
  const [detailError, setDetailError] = useState("");
  // La vista (Lista/Tablero) y el proyecto del tablero viven en la URL
  // (?vista=tablero&proyecto=<id>), así se pueden enlazar y sobreviven a recargar.
  const [searchParams, setSearchParams] = useSearchParams();
  const view = searchParams.get("vista") === "tablero" ? "board" : searchParams.get("vista") === "cerrados" ? "closed" : "list";
  const requestedBoardWorkId = searchParams.get("proyecto") || "";
  const updateSearch = (change) => setSearchParams((current) => { const next = new URLSearchParams(current); change(next); return next; }, {replace: true});
  const setView = (next) => updateSearch((params) => { if (next === "board") params.set("vista", "tablero"); else if (next === "closed") { params.set("vista", "cerrados"); params.delete("proyecto"); } else { params.delete("vista"); params.delete("proyecto"); } });
  const selectBoardWork = (workId) => updateSearch((params) => { params.set("vista", "tablero"); params.set("proyecto", workId); });
  const [filters, setFilters] = useState({query: "", estado: "activos", prioridad: "todas", responsableUid: "todos"});
  // Estado de la Lista: "activos" (por defecto), "todos" (incluye cerrados) o un estado concreto; los cerrados
  // también se ven en la vista Cerrados.
  // Vista Cerrados: balances de los cierres más recientes, con su propio estado de carga y error.
  const [closedBalances, setClosedBalances] = useState({});
  const [closedBalancesLoading, setClosedBalancesLoading] = useState(false);
  const [closedBalancesError, setClosedBalancesError] = useState("");
  const closedBalancesRequestRef = useRef(0);
  const [formOpen, setFormOpen] = useState(false);
  const [editingWork, setEditingWork] = useState(null);
  const [draft, setDraft] = useState({...EMPTY_WORK});
  const [fieldErrors, setFieldErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [selectedWork, setSelectedWork] = useState(null);
  const [detail, setDetail] = useState({tareas: [], notas: [], historial: [], vinculos: [], cotizaciones: [], ventas: [], gastos: [], horasHombre: [], materiales: [], adicionales: [], balance: null});
  const [detailLoading, setDetailLoading] = useState(false);
  const [boardDetail, setBoardDetail] = useState(EMPTY_FILE);
  // Trabajo al que pertenece `boardDetail`: mientras no coincida con el del tablero, su costo (ventas incluidas) no se muestra.
  const [boardDetailWorkId, setBoardDetailWorkId] = useState("");
  const [boardLoading, setBoardLoading] = useState(false);
  const [boardError, setBoardError] = useState("");
  const selectedIdRef = useRef("");
  const boardIdRef = useRef("");
  const boardRequestRef = useRef(0);
  const [processing, setProcessing] = useState("");
  const [cancelWork, setCancelWork] = useState(null);
  const [pendingState, setPendingState] = useState(null);
  const [waitReason, setWaitReason] = useState("");
  const [detailTab, setDetailTab] = useState("datos");

  const applyInventory = useCallback((inventoryList) => {
    setInventoryProducts(inventoryList.filter((item) => item.estado === "activo" && item.tipoItem === "producto"));
    setCatalogItems(inventoryList.filter((item) => item.estado === "activo"));
  }, []);
  const patchSource = useCallback((key, patch) => setSources((current) => ({...current, [key]: {...current[key], ...patch}})), []);
  const backgroundSources = useMemo(() => ({
    clients: {enabled: canManage, fetch: () => listarClientes(businessId), apply: (list) => setClients(list.filter((client) => client.estado === "activo"))},
    members: {enabled: canManage, fetch: () => listarMiembrosNegocio(businessId), apply: (list) => setMembers(list.filter((member) => member.estado === "activo"))},
    inventory: {enabled: true, fetch: () => getInventoryItems(businessId), apply: applyInventory},
    quotes: {enabled: canManage, fetch: () => getQuotes(businessId), apply: setQuotes},
    sales: {enabled: canManage, fetch: () => listarVentas(businessId), apply: setSales},
  }), [applyInventory, businessId, canManage]);
  // Cada fuente se carga (y se reintenta) por separado. Un número de petición descarta respuestas viejas.
  const loadSource = useCallback(async (key) => {
    const source = backgroundSources[key];
    const requestNumber = (sourceRequestRef.current[key] || 0) + 1;
    sourceRequestRef.current[key] = requestNumber;
    if (!source.enabled) { patchSource(key, {loading: false, error: ""}); return; }
    patchSource(key, {loading: true, error: ""});
    try {
      const list = await source.fetch();
      if (requestNumber !== sourceRequestRef.current[key]) return;
      source.apply(list);
      patchSource(key, {loading: false, error: ""});
    } catch (failure) {
      if (requestNumber !== sourceRequestRef.current[key]) return;
      patchSource(key, {loading: false, error: failure?.message || `No se pudo cargar ${BACKGROUND_SOURCES[key].label}.`});
    }
  }, [backgroundSources, patchSource]);

  const load = useCallback(async () => {
    if (!businessId) return;
    setLoading(true); setError(""); setLoadError("");
    // Nada de otro negocio ni de una carga anterior queda a la vista mientras llegan los datos nuevos.
    setClients([]); setMembers([]); setQuotes([]); setSales([]); setInventoryProducts([]); setCatalogItems([]);
    Object.keys(BACKGROUND_SOURCES).forEach((key) => { loadSource(key); });
    try {
      setWorks(await listarTrabajos(businessId, {role, currentUserUid}));
    } catch (failure) {
      setLoadError(failure.message || "No se pudo cargar Proyectos y trabajos.");
    } finally { setLoading(false); }
  }, [businessId, currentUserUid, loadSource, role]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!formOpen || draft.estado !== "cancelado" || editingWork?.estado === "cancelado") return;
    if (editingWork) {
      setFormOpen(false);
      setSelectedWork(editingWork);
      setCancelWork(editingWork);
      return;
    }
    setDraft((current) => ({...current, estado: "pendiente"}));
  }, [draft.estado, editingWork, formOpen]);

  const loadDetail = useCallback(async (workId) => {
    setDetailLoading(true); setDetailError("");
    try {
      const [file, balance] = await Promise.all([
        cargarFichaTrabajo(businessId, workId, {role, currentUserUid}),
        canViewWorkProfitability(role) ? obtenerBalanceTrabajo(businessId, workId) : Promise.resolve(null),
      ]);
      setDetail({...file, balance});
    }
    catch (failure) { setDetailError(failure.message || "No se pudo cargar la ficha del trabajo."); }
    finally { setDetailLoading(false); }
  }, [businessId, currentUserUid, role]);

  // Ficha del proyecto elegido en el tablero (solo tareas, costos y vínculos; sin
  // balance). `silent` recarga tras una acción sin reemplazar el tablero por el
  // aviso de carga, para no perder lo que se está escribiendo en las tarjetas.
  const loadBoardDetail = useCallback(async (workId, {silent = false} = {}) => {
    if (!workId) return;
    const requestNumber = ++boardRequestRef.current;
    if (!silent) setBoardLoading(true);
    setBoardError("");
    try {
      const file = await cargarFichaTrabajo(businessId, workId, {role, currentUserUid});
      if (requestNumber === boardRequestRef.current) { setBoardDetail(file); setBoardDetailWorkId(workId); }
    }
    catch (failure) { if (requestNumber === boardRequestRef.current) setBoardError(failure.message || "No se pudo cargar el tablero del trabajo."); }
    finally { if (requestNumber === boardRequestRef.current) setBoardLoading(false); }
  }, [businessId, currentUserUid, role]);

  useEffect(() => {
    const requestedWorkId = String(location.state?.openWorkId || "");
    if (!requestedWorkId || loading) return;
    const requestedWork = works.find((work) => work.id === requestedWorkId);
    navigate({pathname: "/trabajos", search: location.search}, {replace: true, state: {}});
    if (requestedWork) {
      setSelectedWork(requestedWork);
      setDetailTab("datos");
      loadDetail(requestedWork.id);
    }
  }, [loadDetail, loading, location.search, location.state, navigate, works]);

  const boardWorkId = works.some((work) => work.id === requestedBoardWorkId) ? requestedBoardWorkId : getDefaultBoardWorkId(works);
  selectedIdRef.current = selectedWork?.id || "";
  boardIdRef.current = view === "board" ? boardWorkId : "";
  useEffect(() => {
    if (view === "board" && !loading && !loadError && boardWorkId) loadBoardDetail(boardWorkId);
  }, [boardWorkId, loadBoardDetail, loadError, loading, view]);

  const openDetail = (work, tab = "datos") => { setSelectedWork(work); setDetailTab(tab); loadDetail(work.id); };
  const refreshWork = async (workId) => {
    const [list, inventoryList] = await Promise.all([listarTrabajos(businessId, {role, currentUserUid}), getInventoryItems(businessId)]); setWorks(list);
    // Esta lectura es más reciente que cualquier carga de inventario en curso: la invalida y deja el inventario listo.
    sourceRequestRef.current.inventory = (sourceRequestRef.current.inventory || 0) + 1; applyInventory(inventoryList); patchSource("inventory", {loading: false, error: ""});
    const current = list.find((work) => work.id === workId);
    if (current && selectedIdRef.current === workId) setSelectedWork(current);
    await Promise.all([
      selectedIdRef.current === workId ? loadDetail(workId) : null,
      boardIdRef.current === workId ? loadBoardDetail(workId, {silent: true}) : null,
    ]);
  };
  const openWorkBoard = (work) => { setSelectedWork(null); selectBoardWork(work.id); };

  const visibleWorks = useMemo(() => works.filter((work) => matchesWorkFilters(work, {...filters, estado: ["activos", "todos"].includes(filters.estado) ? "todos" : filters.estado, incluirCerrados: filters.estado === "todos"})), [filters, works]);
  const hiddenClosedCount = ["todos", "completado", "cancelado"].includes(filters.estado) ? 0 : works.filter(isWorkClosed).length;
  const canSeeProfitability = canViewWorkProfitability(role);
  // Los 20 cierres más recientes cargan su balance en paralelo; un fallo de uno no tumba a los demás.
  const closedBalanceIds = useMemo(() => getClosedWorks(works).slice(0, WORK_CLOSED_BALANCE_LIMIT).map((work) => work.id), [works]);
  const closedBalanceKey = closedBalanceIds.join("|");
  const loadClosedBalances = useCallback(async (ids) => {
    if (!ids.length) return;
    const requestNumber = ++closedBalancesRequestRef.current;
    setClosedBalancesLoading(true); setClosedBalancesError("");
    const results = await Promise.allSettled(ids.map((id) => obtenerBalanceTrabajo(businessId, id)));
    if (requestNumber !== closedBalancesRequestRef.current) return;
    const loaded = {};
    results.forEach((result, index) => { if (result.status === "fulfilled") loaded[ids[index]] = result.value; });
    const failed = results.length - Object.keys(loaded).length;
    setClosedBalances((current) => ({...current, ...loaded}));
    setClosedBalancesError(failed ? `No se pudo cargar el balance de ${failed} trabajo${failed === 1 ? "" : "s"}.` : "");
    setClosedBalancesLoading(false);
  }, [businessId]);
  useEffect(() => {
    if (view === "closed" && canSeeProfitability && !loading && !loadError && closedBalanceKey) loadClosedBalances(closedBalanceKey.split("|"));
  }, [canSeeProfitability, closedBalanceKey, loadClosedBalances, loadError, loading, view]);
  // Lo que el formulario necesita de las fuentes secundarias: mientras cargan se muestra "Cargando…" y no se puede guardar,
  // para no crear un trabajo sin cliente, responsable o cotización solo porque esos datos aún no llegaron.
  const quotesPending = quotesState.loading || salesState.loading;
  const quotesError = quotesState.error || salesState.error;
  const formDataLoading = clientsState.loading || membersState.loading || quotesPending;
  const retryQuotes = () => { if (quotesState.error) loadSource("quotes"); if (salesState.error) loadSource("sales"); };
  const quoteOptions = useMemo(() => {
    const eligible = getEligibleWorkQuoteOptions(quotes, sales, {workId: editingWork?.id});
    if (!draft.cotizacionId || eligible.some(({quote}) => quote.id === draft.cotizacionId)) return eligible;
    const selectedQuote = quotes.find((quote) => quote.id === draft.cotizacionId);
    const selectedSale = sales.find((sale) => sale.id === selectedQuote?.ventaId);
    return selectedQuote ? [{quote: selectedQuote, sale: selectedSale}, ...eligible] : eligible;
  }, [draft.cotizacionId, editingWork?.id, quotes, sales]);
  const linkedQuoteNumber = quotes.find((quote) => quote.id === draft.cotizacionId)?.numero || "asociada";
  const commercialLinkLocked = Boolean(editingWork && (editingWork.cotizacionId || editingWork.cotizacionesVinculadas || editingWork.ventasVinculadas));
  const teamCandidates = members.filter((member) => member.uid !== draft.responsableUid);
  const updateDraft = (field, value) => { setDraft((current) => ({...current, [field]: value})); setFieldErrors((current) => ({...current, [field]: ""})); };
  // Si el formulario nuevo se abrió antes de que llegaran los miembros, el responsable por defecto (quien lo crea) se aplica
  // al llegar, salvo que la persona ya haya elegido otro.
  const responsableTouchedRef = useRef(false);
  useEffect(() => {
    if (!formOpen || editingWork || membersState.loading || responsableTouchedRef.current || !canManage) return;
    const currentMember = members.find((member) => member.uid === currentUserUid && member.estado === "activo");
    if (currentMember) setDraft((current) => current.responsableUid ? current : {...current, responsableUid: currentMember.uid});
  }, [canManage, currentUserUid, editingWork, formOpen, members, membersState.loading]);
  const selectPrincipal = (event) => {
    responsableTouchedRef.current = true;
    const responsableUid = event.target.value;
    setDraft((current) => ({...current, responsableUid, participanteUids: current.participanteUids.filter((uid) => uid !== responsableUid)}));
    setFieldErrors((current) => ({...current, responsableUid: ""}));
  };
  const openNew = () => {
    const currentMember = canManage ? members.find((member) => member.uid === currentUserUid && member.estado === "activo") : null;
    setEditingWork(null);
    responsableTouchedRef.current = false;
    setDraft(buildQuickWorkCreationPayload({...EMPTY_WORK, responsableUid: currentMember?.uid || ""}));
    setFieldErrors({});
    createRequestRef.current = createWorkRequestId();
    setFormOpen(true);
  };
  const openEdit = (work) => { if (isWorkOperationalReadOnly(work)) return; setSelectedWork(null); setEditingWork(work); setDraft({titulo: work.titulo, descripcion: work.descripcion, clienteId: work.clienteId, cotizacionId: work.cotizacionId, responsableUid: work.responsableUid, participanteUids: work.participanteUids, estado: work.estado, prioridad: work.prioridad, fechaInicio: work.fechaInicio, fechaPrevista: work.fechaPrevista}); setFieldErrors({}); setFormOpen(true); };
  const selectQuote = (cotizacionId) => {
    const option = quoteOptions.find(({quote}) => quote.id === cotizacionId);
    setDraft((current) => ({...current, cotizacionId, clienteId: option?.quote.clienteId || ""}));
    setFieldErrors((current) => ({...current, cotizacionId: "", clienteId: ""}));
  };
  const selectClient = (event) => {
    if (event.target.value === NEW_CLIENT_VALUE) {
      setFormOpen(false);
      navigate("/clientes", {state: {openCreateClient: true}});
      return;
    }
    updateDraft("clienteId", event.target.value);
  };

  const save = async (event) => {
    event.preventDefault(); const payload = editingWork ? draft : buildQuickWorkCreationPayload(draft); const errors = getWorkDraftErrors(payload); setFieldErrors(errors); if (Object.keys(errors).length) return;
    setSaving(true); setError("");
    try {
      let workId = editingWork?.id;
      if (editingWork) await actualizarTrabajo(businessId, editingWork.id, payload);
      else { const result = await crearTrabajo(businessId, payload, createRequestRef.current || createWorkRequestId()); workId = result.trabajoId; }
      setFormOpen(false); setEditingWork(null);
      const list = await listarTrabajos(businessId, {role, currentUserUid}); setWorks(list); const current = list.find((work) => work.id === workId); if (current) openDetail(current);
    } catch (saveError) { setError(saveError.message || "No se pudo guardar el trabajo."); }
    finally { setSaving(false); }
  };

  const runWorkAction = async (workId, key, action, {onError} = {}) => {
    if (!workId) return false; setProcessing(key); setError("");
    try { await action(); await refreshWork(workId); return true; }
    catch (actionError) { if (onError) onError(actionError); else setError(actionError.message || "No se pudo actualizar el trabajo."); return false; }
    finally { setProcessing(""); }
  };
  // `options.onError` deja el error dentro del formulario (diálogo) en vez del aviso de la página.
  const runDetailAction = (key, action, options) => runWorkAction(selectedWork?.id, key, action, options);
  const runBoardAction = (key, action, options) => runWorkAction(boardWorkId, key, action, options);

  const completed = selectedWork?.estado === "completado";
  const operationalReadOnly = isWorkOperationalReadOnly(selectedWork);
  // Aviso discreto (el estado no cambia solo): todas las tareas hechas y el proyecto sigue abierto.
  const allTasksDone = Boolean(selectedWork) && canManage && !operationalReadOnly && getWorkTaskProgress(selectedWork).percent >= 100;
  const saleMaterials = useMemo(() => getWorkSaleMaterials(detail.ventas), [detail.ventas]);
  const projectCost = useMemo(() => getWorkCostSummary({expenses: detail.gastos, labor: detail.horasHombre, materials: detail.materiales, saleMaterials}), [detail.gastos, detail.horasHombre, detail.materiales, saleMaterials]);
  const dailyCosts = useMemo(() => buildWorkDailyCostSummary({expenses: detail.gastos, labor: detail.horasHombre, materials: detail.materiales, saleMaterials, events: detail.historial}), [detail.gastos, detail.historial, detail.horasHombre, detail.materiales, saleMaterials]);
  // Materiales de venta de cada trabajo para el costo de la Lista, con las ventas que `load` ya trajo (sin lecturas extra).
  const saleMaterialsByWork = useMemo(() => getWorkSaleMaterialsByWork(sales), [sales]);
  const boardWork = works.find((work) => work.id === boardWorkId) || null;
  const boardReadOnly = isWorkOperationalReadOnly(boardWork);
  // El tablero está «cargando» también en el render previo a que el efecto pida la ficha (detalle vacío o de otro proyecto),
  // para no pintar un costo de otro trabajo o un $0 sin ventas. Un fallo (boardError) sale de este estado y muestra su error.
  const boardPending = boardLoading || membersState.loading || (Boolean(boardWorkId) && !boardError && boardDetailWorkId !== boardWorkId);
  const boardCurrency = boardWork?.moneda || currencyCode || "CLP";
  const boardSaleMaterials = useMemo(() => getWorkSaleMaterials(boardDetail.ventas), [boardDetail.ventas]);
  // Costo acumulado del Tablero: misma regla que la ficha (incluye los materiales de las ventas confirmadas), calculada con el detalle del tablero.
  const boardCost = useMemo(() => getWorkCostSummary({expenses: boardDetail.gastos, labor: boardDetail.horasHombre, materials: boardDetail.materiales, saleMaterials: boardSaleMaterials}), [boardDetail.gastos, boardDetail.horasHombre, boardDetail.materiales, boardSaleMaterials]);
  // Mismas Functions y mismos requestId que usaba la sección de tareas de la ficha.
  const boardActions = {
    createTask: (task, {requestId, onError} = {}) => runBoardAction("task-new", () => agregarTareaTrabajo(businessId, boardWorkId, task, requestId || createWorkTaskRequestId("task-create")), {onError}),
    // Las acciones del panel de la tarea reciben `{requestId, onError}`: requestId estable en los reintentos y el error se muestra dentro del panel.
    assignTask: (task, responsableUid, {requestId, onError} = {}) => runBoardAction(`task-assign-${task.id}`, () => asignarTareaTrabajo(businessId, boardWorkId, task.id, responsableUid, requestId || createWorkTaskRequestId("task-assign")), {onError}),
    changeTaskState: (task, estado, motivoEspera = "", {requestId, onError} = {}) => runBoardAction(`task-state-${task.id}`, () => cambiarEstadoTareaTrabajo(businessId, boardWorkId, task.id, estado, {motivoEspera, requestId: requestId || createWorkTaskRequestId(`task-${estado}`)}), {onError}),
    addSubtask: (task, titulo, {requestId, onError} = {}) => runBoardAction(`subtask-new-${task.id}`, () => agregarSubtareaTrabajo(businessId, boardWorkId, task.id, titulo, requestId || createWorkTaskRequestId("subtask-create")), {onError}),
    toggleSubtask: (task, subtask, {requestId, onError} = {}) => runBoardAction(`subtask-toggle-${subtask.id}`, () => actualizarSubtareaTrabajo(businessId, boardWorkId, task.id, subtask.id, {completada: !subtask.completada}, requestId || createWorkTaskRequestId("subtask-toggle")), {onError}),
    renameSubtask: (task, subtask, titulo, {requestId, onError} = {}) => runBoardAction(`subtask-title-${subtask.id}`, () => actualizarSubtareaTrabajo(businessId, boardWorkId, task.id, subtask.id, {titulo}, requestId || createWorkTaskRequestId("subtask-title")), {onError}),
    removeSubtask: (task, subtask, {requestId, onError} = {}) => runBoardAction(`subtask-delete-${subtask.id}`, () => eliminarSubtareaTrabajo(businessId, boardWorkId, task.id, subtask.id, requestId || createWorkTaskRequestId("subtask-delete")), {onError}),
    addDocumentation: (task, texto, {requestId, onError} = {}) => runBoardAction(`task-document-${task.id}`, () => documentarTareaTrabajo(businessId, boardWorkId, task.id, texto, requestId || createWorkTaskRequestId("task-document")), {onError}),
    // Solo propietario y administrador (el backend lo valida). Error y requestId estable: los maneja su diálogo.
    annulDocumentation: (task, entry, motivo, {requestId, onError} = {}) => runBoardAction(`task-document-annul-${entry.id}`, () => anularDocumentacionTareaTrabajo(businessId, boardWorkId, task.id, entry.id, motivo, requestId || createWorkTaskRequestId("task-document-annul")), {onError}),
    // El error lo muestra el diálogo de confirmación (onError), no el aviso de la página; el requestId es estable en los reintentos.
    removeTask: (task, {requestId, onError} = {}) => runWorkAction(boardWorkId, `task-delete-${task.id}`, () => eliminarTareaTrabajo(businessId, boardWorkId, task.id, requestId || createWorkTaskRequestId("task-delete")), {onError}),
  };
  // Formularios de costos de siempre, acotados a una tarea ("" = General), uno por pestaña
  // del diálogo de costos: Gastos, Horas hombre y Materiales.
  const renderBoardCosts = (scope, section) => section === "materiales"
    ? <MaterialsSection key={`materials-${boardWorkId}-${scope}`} businessId={businessId} canManage={canManage} countryCode={countryCode} currency={boardCurrency} currentUserUid={currentUserUid} loading={boardLoading} movements={boardDetail.materiales} processing={processing} products={inventoryProducts} productsError={Boolean(inventoryState.error)} productsLoading={inventoryState.loading} readOnly={boardReadOnly} role={role} runAction={runBoardAction} saleMaterials={boardSaleMaterials} showAmounts={canSeeProfitability} taskId={scope} tasks={boardDetail.tareas} workId={boardWorkId} />
    : <FinancialSection key={`costs-${section}-${boardWorkId}-${scope}`} businessId={businessId} canManage={canManage} currency={boardCurrency} currentUserUid={currentUserUid} expenses={boardDetail.gastos} labor={boardDetail.horasHombre} loading={boardLoading} materials={boardDetail.materiales} members={members} membersError={Boolean(membersState.error)} membersLoading={membersState.loading} part={section === "horas" ? "labor" : "expenses"} processing={processing} readOnly={boardReadOnly} role={role} runAction={runBoardAction} saleMaterials={boardSaleMaterials} showAmounts={canSeeProfitability} taskId={scope} tasks={boardDetail.tareas} workId={boardWorkId} />;
  const requestStateChange = (next) => {
    if (next === selectedWork?.estado) return;
    if (next === "cancelado") { setCancelWork(selectedWork); return; }
    const progress = getWorkTaskProgress(selectedWork);
    if (next === "en_espera" || (next === "completado" && progress.percent < 100)) {
      setWaitReason(""); setPendingState({estado: next, work: selectedWork}); return;
    }
    runDetailAction("state", () => cambiarEstadoTrabajo(businessId, selectedWork.id, next));
  };

  return <main className="erp-page works-page">
    {canManage && !loadError && <div className="erp-module-intro"><Button type="button" icon={Plus} onClick={openNew}>Nuevo trabajo</Button></div>}
    {error && <div className="works-message works-message--error" role="alert">{error}</div>}
    <section className="erp-panel works-panel" aria-label="Trabajos registrados">
      {loadError ? <LoadFailure message={loadError} onRetry={load} /> : <>
      {Object.keys(BACKGROUND_SOURCES).filter((key) => sources[key].error).map((key) => <SourceFailure key={key} message={`${sources[key].error} ${BACKGROUND_SOURCES[key].impact}`} onRetry={() => loadSource(key)} />)}
      <div className="works-toolbar"><div className="works-view-switch" role="group" aria-label="Vista"><button type="button" className={view === "list" ? "is-active" : ""} onClick={() => setView("list")}><AppIcon icon={LayoutList} size={17} />Lista</button><button type="button" className={view === "board" ? "is-active" : ""} onClick={() => setView("board")}><AppIcon icon={Columns3} size={17} />Tablero</button><button type="button" className={view === "closed" ? "is-active" : ""} onClick={() => setView("closed")}><AppIcon icon={Archive} size={17} />Cerrados</button></div>{view === "list" && <span>{visibleWorks.length} trabajo{visibleWorks.length === 1 ? "" : "s"}</span>}</div>
      {view === "list" && <div className="erp-filters works-filters"><label className="erp-field works-search"><span className="erp-field__label">Buscar por número, título o cliente</span><span className="works-search-control"><AppIcon icon={Search} size={18} /><input className="erp-control" value={filters.query} onChange={(event) => setFilters((current) => ({...current, query: event.target.value}))} /></span></label><Filter label="Estado" value={filters.estado} onChange={(value) => setFilters((current) => ({...current, estado: value}))}><option value="activos">Activos</option><option value="todos">Todos, incluidos cerrados</option>{WORK_STATUSES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</Filter><Filter label="Prioridad" value={filters.prioridad} onChange={(value) => setFilters((current) => ({...current, prioridad: value}))}><option value="todas">Todas</option>{WORK_PRIORITIES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</Filter><Filter label="Responsable principal" disabled={membersState.loading} value={filters.responsableUid} onChange={(value) => setFilters((current) => ({...current, responsableUid: value}))}><option value="todos">Todos</option>{members.map((member) => <option key={member.uid} value={member.uid}>{getWorkMemberIdentity(member)}</option>)}</Filter></div>}
      {loading ? (view === "board" ? <LoadingState variant="section" label="Cargando trabajos..." /> : <SkeletonRegion label="Cargando trabajos..."><SkeletonTable className="erp-desktop-only" columns={canManage ? 8 : 7} twoLine /><SkeletonCards className="erp-card-list erp-mobile-only" /></SkeletonRegion>) : view === "board" ? (works.length ? <WorkProjectBoard actions={boardActions} canManage={canManage} canOperate={(task) => canOperateWorkTask(task, {canManage, role, currentUserUid})} costs={{expenses: boardDetail.gastos, labor: boardDetail.horasHombre, materials: boardDetail.materiales, additionals: boardDetail.adicionales}} currency={boardCurrency} currentUserUid={currentUserUid} detail={boardDetail} error={boardError} loading={boardPending} members={members} onOpenFicha={() => boardWork && openDetail(boardWork)} onRetry={() => loadBoardDetail(boardWorkId)} onSelectWork={selectBoardWork} processing={processing} projectCost={boardCost.total} renderCosts={renderBoardCosts} showAmounts={canSeeProfitability} terminal={boardReadOnly} work={boardWork} workId={boardWorkId} works={works} /> : <WorksEmptyState hasAnyWork={false} canManage={canManage} onCreate={openNew} />) : view === "closed" ? <WorkClosedProjects balances={closedBalances} balancesError={closedBalancesError} balancesLoading={closedBalancesLoading} canViewProfitability={canSeeProfitability} onOpenWork={(work) => openDetail(work, canSeeProfitability ? "balance" : "datos")} onRetryBalances={() => loadClosedBalances(closedBalanceIds.filter((id) => !closedBalances[id]))} works={works} /> : <WorkList works={visibleWorks} hasAnyWork={works.length > 0} hiddenClosedCount={hiddenClosedCount} filtersActive={filters.query.trim() !== "" || filters.estado !== "activos" || filters.prioridad !== "todas" || filters.responsableUid !== "todos"} canManage={canManage} members={members} onCreate={openNew} onEdit={openEdit} onOpen={openDetail} costPending={salesState.loading || Boolean(salesState.error)} saleMaterialsByWork={saleMaterialsByWork} />}
      </>}
    </section>

    <ResponsiveDialog className="works-form-dialog" open={formOpen} onClose={() => !saving && setFormOpen(false)} size="large" eyebrow="Proyectos y trabajos" title={editingWork ? `Editar ${editingWork.numero}` : "Crear trabajo"} description="Registra la información y planificación inicial del trabajo." footer={<>{formDataLoading && <p className="works-form-automatic-note">Cargando clientes, responsables y cotizaciones…</p>}{!editingWork && <p className="works-form-automatic-note">El número TRB y el estado Pendiente se asignarán automáticamente.</p>}<Button type="button" variant="secondary" disabled={saving} onClick={() => setFormOpen(false)}>Cancelar</Button><Button type="submit" form="work-form" loading={saving} disabled={formDataLoading}>{saving ? "Guardando..." : editingWork ? "Guardar cambios" : "Crear trabajo"}</Button></>}>
      <form id="work-form" className="works-form" onSubmit={save}>
        <FormSection title="Información">
          <div className="works-form-grid">
            <Field className="works-field--wide" label="Nombre" required error={fieldErrors.titulo}><input autoFocus className="erp-control" maxLength="180" placeholder="Escribe un nombre breve para identificar el trabajo" value={draft.titulo} onChange={(event) => updateDraft("titulo", event.target.value)} /></Field>
            <Field className="works-field--wide" label="Cotización asociada" labelId="work-field-cotizacion" tip={WORK_FORM_HELP.cotizacion} error={fieldErrors.cotizacionId}>{quotesError && !commercialLinkLocked ? <SourceFailure message={`${quotesError} ${BACKGROUND_SOURCES.quotes.impact}`} onRetry={retryQuotes} /> : <WorkQuoteSelector currencyCode={currencyCode} disabled={commercialLinkLocked} loading={quotesPending} onChange={selectQuote} options={quoteOptions} value={draft.cotizacionId} />}</Field>
            <Field className="works-field--wide" label="Cliente" labelId="work-field-cliente" tip={WORK_FORM_HELP.cliente}><select className={`erp-control${draft.cotizacionId ? " works-control--locked" : ""}`} aria-labelledby="work-field-cliente" disabled={Boolean(draft.cotizacionId)} value={draft.clienteId} onChange={selectClient} aria-busy={clientsState.loading || undefined} aria-describedby={draft.cotizacionId ? "work-client-locked-note" : undefined}>{clientsState.loading ? <option value={draft.clienteId}>{(editingWork && draft.clienteId === editingWork.clienteId && editingWork.clienteSnapshot?.nombreRazonSocial) || "Cargando clientes…"}</option> : <><option value="">Sin cliente</option>{clientsState.error && draft.clienteId && !clients.some((client) => client.clienteId === draft.clienteId) && <option value={draft.clienteId}>{(editingWork && draft.clienteId === editingWork.clienteId && editingWork.clienteSnapshot?.nombreRazonSocial) || "Cliente actual"}</option>}{clients.map((client) => <option key={client.clienteId} value={client.clienteId}>{client.nombreRazonSocial} · {client.rut}</option>)}{!draft.cotizacionId && <option value={NEW_CLIENT_VALUE}>+ Nuevo cliente</option>}</>}</select>{clientsState.error && <SourceFailure message={`${clientsState.error} ${BACKGROUND_SOURCES.clients.impact}`} onRetry={() => loadSource("clients")} />}{draft.cotizacionId &&<small id="work-client-locked-note" className="works-form-help">Viene de la cotización {linkedQuoteNumber}{commercialLinkLocked ? " y no se puede cambiar una vez creado el trabajo." : ". Para cambiarlo, cambia o quita la cotización."}</small>}</Field>
            <Field className="works-field--wide" label="Descripción" error={fieldErrors.descripcion}><textarea className="erp-control" rows="2" maxLength="5000" placeholder="Describe el requerimiento o lo informado por el cliente" value={draft.descripcion} onChange={(event) => updateDraft("descripcion", event.target.value)} /></Field>
          </div>
        </FormSection>
        <FormSection title="Planificación">
          <div className="works-form-grid">
            <Field label="Responsable" labelId="work-field-responsable" tip={WORK_FORM_HELP.responsable}><select className="erp-control" aria-labelledby="work-field-responsable" disabled={membersState.loading} value={draft.responsableUid} onChange={selectPrincipal}>{membersState.loading ? <option value={draft.responsableUid}>Cargando miembros…</option> : <><option value="">Sin responsable</option>{membersState.error && draft.responsableUid && !members.some((member) => member.uid === draft.responsableUid) && <option value={draft.responsableUid}>{workPersonIdentity(editingWork?.responsableSnapshot, draft.responsableUid, [], "Responsable actual")}</option>}{members.map((member) => <option key={member.uid} value={member.uid}>{editingWork ? getWorkMemberIdentity(member) : getWorkMemberOptionLabel(member, currentUserUid)}</option>)}</>}</select>{membersState.error && <SourceFailure message={`${membersState.error} ${BACKGROUND_SOURCES.members.impact}`} onRetry={() => loadSource("members")} />}</Field>
            <Field label="Prioridad" labelId="work-field-prioridad" tip={WORK_FORM_HELP.prioridad} required error={fieldErrors.prioridad}><select className="erp-control" aria-labelledby="work-field-prioridad" value={draft.prioridad} onChange={(event) => updateDraft("prioridad", event.target.value)}>{WORK_PRIORITIES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></Field>
            <fieldset className="works-participants works-field--wide"><legend>Equipo<WorkInfoTip label="Qué es Equipo">{WORK_FORM_HELP.equipo}</WorkInfoTip></legend>{membersState.loading ? <p className="works-empty-line">Cargando miembros…</p> : membersState.error ? <p className="works-empty-line">No disponible: no se pudieron cargar los miembros.</p> : teamCandidates.length ? <div>{teamCandidates.map((member) => <label key={member.uid} className="ui-checkbox"><input className="ui-checkbox__input" type="checkbox" checked={draft.participanteUids.includes(member.uid)} onChange={(event) => updateDraft("participanteUids", event.target.checked ? [...draft.participanteUids, member.uid] : draft.participanteUids.filter((uid) => uid !== member.uid))} /><span className="ui-checkbox__label">{getWorkMemberIdentity(member)}</span></label>)}</div> : <p className="works-empty-line">No hay otros miembros activos en tu negocio</p>}</fieldset>
            <Field label="Inicio planificado" labelId="work-field-inicio" tip={WORK_FORM_HELP.fechas} error={fieldErrors.fechaInicio}><input className="erp-control" aria-labelledby="work-field-inicio" type="date" value={draft.fechaInicio} onChange={(event) => { updateDraft("fechaInicio", event.target.value); setFieldErrors((current) => ({...current, fechaPrevista: ""})); }} /></Field>
            <Field label="Término planificado" labelId="work-field-termino" tip={WORK_FORM_HELP.fechas} error={fieldErrors.fechaPrevista}><input className="erp-control" aria-labelledby="work-field-termino" type="date" value={draft.fechaPrevista} onChange={(event) => updateDraft("fechaPrevista", event.target.value)} /></Field>
          </div>
        </FormSection>
      </form>
    </ResponsiveDialog>

    <ResponsiveDialog className="works-detail-dialog" open={Boolean(selectedWork)} onClose={() => setSelectedWork(null)} size="large" eyebrow={selectedWork?.numero} title={selectedWork?.titulo} description="Ficha operativa e historial del trabajo.">
      <>
        {selectedWork && <div className="works-detail">
          <div className="works-detail-header">
            <div className="works-detail-actions">
              <Status value={selectedWork.estado} />
              {completed && selectedWork.fechaCompletado && <span className="works-completed-date">Completado el {dateLabel(selectedWork.fechaCompletado, true)}</span>}
              <Button type="button" variant="secondary" icon={Columns3} onClick={() => openWorkBoard(selectedWork)}>Trabajar en el tablero</Button>
              {canManage && <>
                {!operationalReadOnly && <Button type="button" variant="secondary" icon={Pencil} onClick={() => openEdit(selectedWork)}>Editar</Button>}
                {completed ? <Button type="button" variant="secondary" onClick={() => requestStateChange("en_progreso")}>Reabrir trabajo</Button> : <label className="works-status-control">
                  <span className="sr-only">Cambiar estado</span>
                  <select className="erp-control" disabled={Boolean(processing)} value="" onChange={(event) => {
                    const next = event.target.value;
                    requestStateChange(next);
                  }}>
                    <option value="" disabled>Cambiar estado</option>
                    {WORK_STATUSES.filter((item) => item.value !== "cancelado" && item.value !== selectedWork.estado).map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                  </select>
                </label>}
                {!operationalReadOnly && <Button type="button" variant="ghost-danger" disabled={Boolean(processing)} onClick={() => setCancelWork(selectedWork)}>Cancelar trabajo</Button>}
              </>}
            </div>
            <WorkSummary work={selectedWork} cost={projectCost.total} costPending={detailLoading || Boolean(detailError)} breakdown={projectCost} onOpenBalance={canSeeProfitability ? () => setDetailTab("balance") : undefined} members={members} showAmounts={canSeeProfitability} />
            {selectedWork.estado === "en_espera" && selectedWork.motivoEspera && <p className="works-wait-reason">En espera: {selectedWork.motivoEspera}</p>}
            {getWorkOperationalIndicators(selectedWork).noRecentActivity && <div className="works-message works-message--warning works-detail-alert"><span>Sin actividad reciente (3 días o más).</span>{canManage && !operationalReadOnly && <Button type="button" variant="secondary" onClick={() => setDetailTab("notas")}>Agregar nota</Button>}</div>}
            {allTasksDone && <div className="works-detail-notice"><span>Todas las tareas están hechas.</span><Button type="button" variant="secondary" disabled={Boolean(processing)} onClick={() => requestStateChange("completado")}>Marcar como completado</Button></div>}
          </div>

          {detailError ? <LoadFailure message={detailError} onRetry={() => loadDetail(selectedWork.id)} /> : <div className="works-detail-body">
          <Tabs className="works-detail-tabs" idPrefix="work-detail" label="Secciones del trabajo" onChange={setDetailTab} tabs={canSeeProfitability ? WORK_DETAIL_TABS : WORK_DETAIL_TABS.filter((tab) => tab.id !== "balance")} value={detailTab} />
          <TabPanel active={detailTab === "datos"} id="datos" idPrefix="work-detail">
            <section className="works-detail-section works-overview">
              <h3>Datos</h3>
              <dl className="works-overview-meta">
                <div className="works-overview-meta__wide"><dt>Descripción</dt><dd className={selectedWork.descripcion ? "works-overview-description" : "works-empty-line"}>{selectedWork.descripcion || "Sin descripción registrada."}</dd></div>
                <div className="works-overview-meta__wide"><dt>Equipo adicional</dt><dd className={selectedWork.participantesSnapshot?.length ? "" : "works-empty-line"}>{selectedWork.participantesSnapshot?.map((person) => workPersonIdentity(person, person.uid, members, "Integrante sin identificar")).join(", ") || "Sin integrantes"}</dd></div>
                <div><dt>Inicio planificado</dt><dd>{dateLabel(selectedWork.fechaInicio)}</dd></div>
                {completed && selectedWork.fechaCompletado && <div><dt>Completado el</dt><dd>{dateLabel(selectedWork.fechaCompletado, true)}</dd></div>}
              </dl>
            </section>
          </TabPanel>

          <TabPanel active={detailTab === "comercial"} id="comercial" idPrefix="work-detail">
            <section className="works-detail-section"><CommercialFile canManage={canManage} detail={detail} loading={detailLoading} navigate={navigate} onLinkQuote={canManage && !operationalReadOnly ? () => openEdit(selectedWork) : undefined} /></section>
            {inventoryState.loading && <LoadingState variant="inline" label="Cargando inventario…" />}
            {inventoryState.error && <SourceFailure message={`${inventoryState.error} ${BACKGROUND_SOURCES.inventory.impact}`} onRetry={() => loadSource("inventory")} />}
            <WorkAdditionalsSection
              key={`additionals-${selectedWork.id}`}
              additionals={detail.adicionales}
              canManage={canManage}
              catalogItems={catalogItems}
              currency={selectedWork.moneda || currencyCode || "CLP"}
              loading={detailLoading}
              onAnnul={(additionalId, motivo, {requestId, onError}) => runDetailAction(`additional-annul-${additionalId}`, () => anularAdicionalTrabajo(businessId, selectedWork.id, additionalId, motivo, requestId), {onError})}
              onCreate={(payload, {requestId, onError}) => runDetailAction("additional-new", () => crearAdicionalTrabajo(businessId, selectedWork.id, payload, requestId), {onError})}
              onCreateSale={canManageSales(role) ? () => navigate("/ventas/nueva", {state: {trabajoId: selectedWork.id, trabajoNumero: selectedWork.numero, trabajoTitulo: selectedWork.titulo}}) : undefined}
              processing={processing}
              readOnly={operationalReadOnly || inventoryState.loading || Boolean(inventoryState.error)}
              role={role}
              showAmounts={canSeeProfitability}
              tasks={detail.tareas}
            />
          </TabPanel>

          {canSeeProfitability && <TabPanel active={detailTab === "balance"} id="balance" idPrefix="work-detail">
            <WorkBalanceSection balance={detail.balance} loading={detailLoading} />
            <DailyCostSummary currency={selectedWork.moneda || currencyCode || "CLP"} loading={detailLoading} rows={dailyCosts} />
            {detail.ventas.some((sale) => sale.estado === "confirmada") && <SaleMaterialsGroup currency={selectedWork.moneda || currencyCode || "CLP"} loading={detailLoading} readOnly={operationalReadOnly} saleMaterials={saleMaterials} />}
          </TabPanel>}

          <TabPanel active={detailTab === "notas"} id="notas" idPrefix="work-detail">
            <DetailDisclosure key={`notes-${selectedWork.id}`} defaultOpen title="Notas del trabajo" summary={`${detail.notas.length} nota${detail.notas.length === 1 ? "" : "s"}`}>
              <section className="works-notes-section">
                {canManage && !operationalReadOnly && <NoteForm businessId={businessId} processing={processing} runAction={runDetailAction} workId={selectedWork.id} />}
                <div className="works-notes">{detail.notas.map((note) => <article key={note.id}><header><strong>{workPersonIdentity(note.autorSnapshot, note.autorUid, members, "Persona del equipo")}</strong><time>{dateLabel(note.creadoEn, true)}</time></header><p>{note.texto}</p></article>)}{!detail.notas.length && <p className="works-empty-copy">Aún no hay notas.</p>}</div>
              </section>
            </DetailDisclosure>

            <DetailDisclosure key={`history-${selectedWork.id}`} defaultOpen title="Historial del trabajo" summary={`${detail.historial.length} evento${detail.historial.length === 1 ? "" : "s"}`}>
              {detailLoading ? <LoadingState variant="section" label="Cargando historial..." /> : <ol className="works-timeline">{detail.historial.map((event) => <li key={event.id}><time>{dateLabel(event.fecha, true)}</time><p>{humanizeWorkEvent({...event, actorSnapshot: {...event.actorSnapshot, nombre: workPersonIdentity(event.actorSnapshot, "", members, "Una persona del equipo")}}, {includeAmounts: canManage})}</p>{event.tipo === "nota_agregada" && event.detalle?.texto && <blockquote>{event.detalle.texto}</blockquote>}</li>)}</ol>}
            </DetailDisclosure>
          </TabPanel>
          </div>}
        </div>}
      </>
    </ResponsiveDialog>

    <ResponsiveDialog open={Boolean(cancelWork) && !isWorkOperationalReadOnly(cancelWork)} onClose={() => !processing && setCancelWork(null)} size="small" eyebrow="Proyectos y trabajos" title="Cancelar trabajo" description="El registro y su historial se conservarán." footer={<><Button type="button" variant="secondary" disabled={Boolean(processing)} onClick={() => setCancelWork(null)}>Volver</Button><Button type="button" variant="danger" loading={Boolean(processing)} onClick={() => runDetailAction("cancel", () => cambiarEstadoTrabajo(businessId, cancelWork.id, "cancelado")).then(() => setCancelWork(null))}>{processing ? "Cancelando..." : "Cancelar trabajo"}</Button></>}><p>¿Confirmas que deseas cancelar {cancelWork?.numero}?</p></ResponsiveDialog>
    <ResponsiveDialog open={Boolean(pendingState)} onClose={() => !processing && setPendingState(null)} size="small" eyebrow="Proyectos y trabajos" title={pendingState?.estado === "en_espera" ? "Poner trabajo en espera" : "Completar con pendientes"} description={pendingState?.estado === "en_espera" ? "El motivo quedará registrado en el historial." : "El progreso real y las tareas pendientes se conservarán."} footer={<><Button type="button" variant="secondary" disabled={Boolean(processing)} onClick={() => setPendingState(null)}>Volver</Button><Button type="button" disabled={Boolean(processing) || (pendingState?.estado === "en_espera" && !waitReason.trim())} onClick={() => runDetailAction("state-confirm", () => cambiarEstadoTrabajo(businessId, pendingState.work.id, pendingState.estado, waitReason.trim())).then((success) => {if (success) { setPendingState(null); setWaitReason(""); }})}>{pendingState?.estado === "en_espera" ? "Confirmar espera" : "Completar igualmente"}</Button></>}>
      {pendingState?.estado === "en_espera" ? <Field label="Motivo de espera" required><textarea className="erp-control" rows="3" maxLength="1000" value={waitReason} onChange={(event) => setWaitReason(event.target.value)} placeholder="Ej.: esperando aprobación del cliente" /></Field> : <p>Hay tareas o subtareas pendientes. Esta acción no las completará automáticamente.</p>}
    </ResponsiveDialog>
  </main>;
}

function commercialStatusLabel(value) {
  return String(value || "borrador").replaceAll("_", " ").replace(/^./, (letter) => letter.toUpperCase());
}

function chileToday() {
  const parts = new Intl.DateTimeFormat("en", {timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit"}).formatToParts(new Date());
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${value.year}-${value.month}-${value.day}`;
}

// `part` ("expenses" | "labor") muestra solo esa mitad (una pestaña del diálogo de costos); sin él
// muestra Gastos y Horas hombre juntas, como siempre.
// `taskId` (opcional) acota la sección a una tarea ("" = costos generales del proyecto,
// WORK_COST_SCOPE_ORPHAN = costos de tareas que ya no existen, solo lectura): lista solo
// esos registros y registra con la tarea ya asociada. Sin `taskId` se comporta como siempre.
function FinancialSection({businessId, canManage, currency, currentUserUid, expenses, labor, loading, materials = [], members, membersError = false, membersLoading = false, part, processing, readOnly, role, runAction, saleMaterials = [], showAmounts = false, taskId, tasks, workId}) {
  const { locale: businessLocale } = useBusinessFormat();
  const scoped = taskId !== undefined;
  const orphanScope = taskId === WORK_COST_SCOPE_ORPHAN;
  const fixedTaskId = scoped && !orphanScope ? taskId : "";
  const [expenseDraft, setExpenseDraft] = useState({concepto: "", monto: "", categoria: DEFAULT_EXPENSE_CATEGORY, responsableDelGastoUid: "", fecha: chileToday(), observacion: "", tareaId: fixedTaskId});
  const [laborDraft, setLaborDraft] = useState({tecnicoUid: "", horas: "", costoHora: "", fecha: chileToday(), concepto: "", tareaId: fixedTaskId});
  // Un hook por formulario: requestId estable en los reintentos y el error del backend dentro del diálogo.
  const expenseForm = useWorkFormSubmit({prefix: "expense-create"});
  const laborForm = useWorkFormSubmit({prefix: "labor-create"});
  const [evidenceError, setEvidenceError] = useState("");
  const canRegister = (canManage || ["TECNICO", "MEMBER"].includes(role)) && !orphanScope;
  // Los miembros llegan en segundo plano: mientras cargan (o si fallaron) los selectores de personas quedan deshabilitados.
  const membersPending = membersLoading || membersError;
  const membersPendingLabel = membersLoading ? "Cargando miembros…" : "Miembros no disponibles";
  const scopedExpenses = filterWorkCostsByTaskScope(expenses, taskId, tasks);
  const scopedLabor = filterWorkCostsByTaskScope(labor, taskId, tasks);
  const visibleExpenses = canManage ? scopedExpenses : scopedExpenses.filter((entry) => [entry.registradoPorUid, entry.responsableDelGastoUid].includes(currentUserUid));
  const visibleLabor = canManage ? scopedLabor : scopedLabor.filter((entry) => [entry.registradoPorUid, entry.tecnicoUid].includes(currentUserUid));
  const activeExpenses = visibleExpenses.filter((entry) => entry.estado !== "anulado");
  const activeLabor = visibleLabor.filter((entry) => entry.estado !== "anulado");
  const expenseTotal = activeExpenses.reduce((sum, entry) => sum + entry.monto, 0);
  const directExpenseTotal = activeExpenses.filter((entry) => entry.clasificacionCosto === "DIRECTO").reduce((sum, entry) => sum + entry.monto, 0);
  const indirectExpenseTotal = activeExpenses.filter((entry) => entry.clasificacionCosto === "INDIRECTO").reduce((sum, entry) => sum + entry.monto, 0);
  const laborHours = activeLabor.reduce((sum, entry) => sum + entry.horas, 0);
  const laborTotal = activeLabor.reduce((sum, entry) => sum + entry.total, 0);
  // Solo visual: el total real lo calcula el servidor al registrar.
  const liveHours = Number(laborDraft.horas); const liveRate = Number(laborDraft.costoHora);
  const liveLaborTotal = liveHours > 0 && liveRate > 0 ? liveHours * liveRate : null;
  // Con materiales de inventario, el gasto de tipo Material sin documento no suma al costo; con documento (boleta o
  // factura, solo desde la compra al paso) siempre suma. Misma regla que el balance (workModel.mjs).
  const materialExpenseExcluded = expenseDraft.categoria === "MATERIAL" && hasWorkInventoryMaterials({materials, saleMaterials});
  const saveExpense = (event) => {
    event.preventDefault();
    const payload = {...expenseDraft, responsableDelGastoUid: canManage ? expenseDraft.responsableDelGastoUid : currentUserUid};
    expenseForm.submit(payload, (requestId, onError) => runAction("expense-new", () => registrarGastoTrabajo(businessId, workId, payload, requestId), {onError})).then((success) => {
      if (success) setExpenseDraft({concepto: "", monto: "", categoria: DEFAULT_EXPENSE_CATEGORY, responsableDelGastoUid: "", fecha: chileToday(), observacion: "", tareaId: fixedTaskId});
    });
  };
  const saveLabor = (event) => {
    event.preventDefault();
    const payload = {...laborDraft, tecnicoUid: canManage ? laborDraft.tecnicoUid : currentUserUid};
    laborForm.submit(payload, (requestId, onError) => runAction("labor-new", () => registrarHorasHombreTrabajo(businessId, workId, payload, requestId), {onError})).then((success) => {
      if (success) setLaborDraft({tecnicoUid: "", horas: "", costoHora: "", fecha: chileToday(), concepto: "", tareaId: fixedTaskId});
    });
  };
  // SPEC 020 ETAPA 4: la evidencia es un adjunto del gasto ya existente, no
  // un módulo nuevo. Mismo criterio de autorización que registrar el gasto
  // (canManage sin restricción; TECNICO/MEMBER sólo sobre un gasto propio),
  // más "vigente" porque un gasto anulado no admite evidencia nueva
  // (server-side ya lo exige; aquí sólo se oculta el control).
  const canAttachEvidence = (entry) => entry.estado === "vigente" && !readOnly &&
    (canManage || (["TECNICO", "MEMBER"].includes(role) && [entry.registradoPorUid, entry.responsableDelGastoUid].includes(currentUserUid)));
  const uploadEvidence = (expenseId, file) => runAction(`evidence-${expenseId}`, () => subirEvidenciaGastoTrabajo(businessId, workId, expenseId, file, createWorkCostRequestId("expense-evidence")));
  const openEvidence = (storagePath) => {
    setEvidenceError("");
    obtenerEnlaceEvidenciaGastoTrabajo(storagePath)
      .then((url) => window.open(url, "_blank", "noopener,noreferrer"))
      .catch(() => setEvidenceError("No se pudo abrir el documento. Intenta nuevamente."));
  };

  const personOf = (entry) => entry.responsableDelGastoSnapshot?.nombre || entry.responsableDelGastoSnapshot?.correo ? workPersonIdentity(entry.responsableDelGastoSnapshot, entry.responsableDelGastoUid, members, "Equipo") : workPersonIdentity(entry.registradoPorSnapshot, entry.registradoPorUid, members, "Equipo");
  const annulControl = (kind, entry, key) => <WorkCostDisclosure label="Anular" tone="danger"><WorkAnnulForm label="Motivo de anulación" onAnnul={(motivo, requestId, onError) => runAction(`${key}-annul`, () => kind === "expense" ? anularGastoTrabajo(businessId, workId, entry.id, motivo, requestId) : anularHorasHombreTrabajo(businessId, workId, entry.id, motivo, requestId), {onError})} placeholder="Ej.: monto mal digitado" prefix={kind === "expense" ? "expense-annul" : "labor-annul"} processing={processing} processingKey={`${key}-annul`} submitLabel="Confirmar anulación" /></WorkCostDisclosure>;

  return <section className={part ? "works-detail-section works-financial-file works-financial-file--tab" : "works-detail-section works-financial-file"}>
    {!part && <div className="works-section-heading"><div><h3>Costos reales</h3><span>Moneda {currency}</span></div></div>}
    {evidenceError && <div className="works-message works-message--error" role="alert">{evidenceError}</div>}
    <div className={part ? "works-financial-columns works-financial-columns--single" : "works-financial-columns"}>
      {(!part || part === "expenses") && <section><header><div><h4>Gastos</h4>{showAmounts && <strong>{formatMoney(expenseTotal, currency, businessLocale)}</strong>}</div><small>Directos e indirectos.</small></header>
        {showAmounts && activeExpenses.length > 0 && <WorkCostBreakdown categories={WORK_EXPENSE_CATEGORIES.map((category) => ({value: category.value, label: category.label, amount: activeExpenses.filter((entry) => entry.categoria === category.value).reduce((sum, entry) => sum + entry.monto, 0)}))} currency={currency} directTotal={directExpenseTotal} indirectTotal={indirectExpenseTotal} locale={businessLocale} />}
        {canRegister && !readOnly && <form className="works-cost-form" onChange={expenseForm.clearError} onSubmit={saveExpense}>
          <h5 className="works-cost-form__title">Nuevo gasto</h5>
          <CostField className="works-cost-field--wide" label="Concepto"><input className="erp-control" maxLength="240" required value={expenseDraft.concepto} onChange={(event) => setExpenseDraft((current) => ({...current, concepto: event.target.value}))} placeholder="Ej.: compra de conectores" /></CostField>
          <CostField label="Monto"><CostMoneyInput currency={currency} locale={businessLocale} min="0.01" max="999999999999.99" step="0.01" required value={expenseDraft.monto} onChange={(event) => setExpenseDraft((current) => ({...current, monto: event.target.value}))} placeholder="0" /></CostField>
          <CostField label="Tipo de gasto"><select className="erp-control" value={expenseDraft.categoria} onChange={(event) => setExpenseDraft((current) => ({...current, categoria: event.target.value}))}>{WORK_EXPENSE_CATEGORIES.map((category) => <option key={category.value} value={category.value}>{category.optionLabel}</option>)}</select></CostField>
          {materialExpenseExcluded && <div className="works-cost-field--wide works-notice-tip"><Notice className="works-notice-tip__notice" variant="info">Un gasto de tipo Material sin documento no suma al costo de este trabajo.</Notice><WorkInfoTip label="Por qué no suma este gasto">Este trabajo ya tiene materiales de inventario, así que ese gasto se deja fuera para no contar dos veces el mismo material. Si el material sale de bodega, regístralo en Materiales. Si lo compraste con boleta o factura y no pasó por bodega, usa «Registrar compra al paso» en Materiales: ese gasto, con su documento, sí suma.</WorkInfoTip></div>}
          {!scoped && <TaskCostSelect tasks={tasks} value={expenseDraft.tareaId} onChange={(tareaId) => setExpenseDraft((current) => ({...current, tareaId}))} />}
          {canManage && <CostField label="Responsable del gasto" optional><select className="erp-control" disabled={membersPending} value={expenseDraft.responsableDelGastoUid} onChange={(event) => setExpenseDraft((current) => ({...current, responsableDelGastoUid: event.target.value}))}><option value="">{membersPending ? membersPendingLabel : "Sin responsable específico"}</option>{members.map((member) => <option key={member.uid} value={member.uid}>{getWorkMemberIdentity(member)}</option>)}</select></CostField>}
          <CostField label="Fecha"><input className="erp-control" type="date" required value={expenseDraft.fecha} onChange={(event) => setExpenseDraft((current) => ({...current, fecha: event.target.value}))} /></CostField>
          <CostField className="works-cost-field--wide" label="Observación" optional><textarea className="erp-control" maxLength="4000" rows="2" value={expenseDraft.observacion} onChange={(event) => setExpenseDraft((current) => ({...current, observacion: event.target.value}))} placeholder="Detalle adicional del gasto" /></CostField>
          <WorkFormError error={expenseForm.error} noticeRef={expenseForm.noticeRef} title="No se pudo registrar el gasto" />
          <Button type="submit" loading={processing === "expense-new"} disabled={Boolean(processing) && processing !== "expense-new"}>Registrar gasto</Button>
        </form>}
        {loading ? <LoadingState variant="section" label="Cargando gastos..." /> : <><h5 className="works-cost-list__title">Gastos registrados ({activeExpenses.length})</h5><div className="works-cost-list">{visibleExpenses.map((entry) => { const key = `expense-${entry.id}`; const annulled = entry.estado === "anulado"; return <WorkCostEntry key={entry.id} amount={showAmounts ? formatMoney(entry.monto, entry.moneda || currency, businessLocale) : undefined} annulled={annulled} annulledReason={entry.motivoAnulacion} meta={`${dateLabel(entry.fecha)} · ${personOf(entry)} · ${taskLabel(tasks, entry.tareaId)}`} note={entry.observacion} tags={[WORK_EXPENSE_CATEGORIES.find((item) => item.value === entry.categoria)?.label || entry.categoria, entry.clasificacionCosto === "INDIRECTO" ? "Indirecto" : "Directo", ...(entry.tipoDocumento ? [getWorkExpenseDocumentLabel(entry)] : [])]} title={entry.concepto}><WorkExpenseEvidence annulled={annulled} canAttach={canAttachEvidence(entry)} entries={entry.evidencia || []} onOpen={openEvidence} onUpload={(file) => uploadEvidence(entry.id, file)} processing={processing === `evidence-${entry.id}`} />{canManage && !readOnly && entry.estado !== "anulado" && annulControl("expense", entry, key)}</WorkCostEntry>;})}{!visibleExpenses.length && <WorkCostEmpty icon={Receipt}>Aún no se han registrado gastos.</WorkCostEmpty>}</div></>}
      </section>}
      {(!part || part === "labor") && <section><header><div><h4>Horas</h4><strong>{laborHours} {laborHours === 1 ? "hora" : "horas"}{showAmounts ? ` · ${formatMoney(laborTotal, currency, businessLocale)}` : ""}</strong></div><small>El total se calcula al registrar.</small></header>
        {canRegister && !readOnly && <form className="works-cost-form" onChange={laborForm.clearError} onSubmit={saveLabor}>
          <h5 className="works-cost-form__title">Nuevas horas</h5>
          <CostField className="works-cost-field--wide" label="Actividad"><input className="erp-control" maxLength="240" required value={laborDraft.concepto} onChange={(event) => setLaborDraft((current) => ({...current, concepto: event.target.value}))} placeholder="Ej.: tendido de cableado" /></CostField>
          {canManage && <CostField label="Técnico"><select className="erp-control" disabled={membersPending} required value={laborDraft.tecnicoUid} onChange={(event) => setLaborDraft((current) => ({...current, tecnicoUid: event.target.value}))}><option value="">{membersPending ? membersPendingLabel : "Selecciona técnico"}</option>{members.map((member) => <option key={member.uid} value={member.uid}>{getWorkMemberIdentity(member)}</option>)}</select></CostField>}
          {!scoped && <TaskCostSelect tasks={tasks} value={laborDraft.tareaId} onChange={(tareaId) => setLaborDraft((current) => ({...current, tareaId}))} />}
          <CostField label="Horas"><input className="erp-control" type="number" min="0.01" max="1000" step="0.01" required value={laborDraft.horas} onChange={(event) => setLaborDraft((current) => ({...current, horas: event.target.value}))} placeholder="0" /></CostField>
          <CostField label="Costo por hora"><CostMoneyInput currency={currency} locale={businessLocale} min="0.01" max="999999999999.99" step="0.01" required value={laborDraft.costoHora} onChange={(event) => setLaborDraft((current) => ({...current, costoHora: event.target.value}))} placeholder="0" /></CostField>
          <CostField label="Fecha"><input className="erp-control" type="date" required value={laborDraft.fecha} onChange={(event) => setLaborDraft((current) => ({...current, fecha: event.target.value}))} /></CostField>
          {showAmounts && liveLaborTotal != null && <p className="works-cost-live-total works-cost-field--wide">{liveHours} {liveHours === 1 ? "hora" : "horas"} × {formatMoney(liveRate, currency, businessLocale)} = <strong>{formatMoney(liveLaborTotal, currency, businessLocale)}</strong><span>estimado</span></p>}
          <WorkFormError error={laborForm.error} noticeRef={laborForm.noticeRef} title="No se pudieron registrar las horas" />
          <Button type="submit" loading={processing === "labor-new"} disabled={Boolean(processing) && processing !== "labor-new"}>Registrar horas</Button>
        </form>}
        {loading ? <LoadingState variant="section" label="Cargando horas..." /> : <><h5 className="works-cost-list__title">Horas registradas ({visibleLabor.length})</h5><div className="works-cost-list">{visibleLabor.map((entry) => { const key = `labor-${entry.id}`; const annulled = entry.estado === "anulado"; return <WorkCostEntry key={entry.id} amount={showAmounts ? formatMoney(entry.total, entry.moneda || currency, businessLocale) : undefined} annulled={annulled} annulledReason={entry.motivoAnulacion} meta={`${entry.horas} ${entry.horas === 1 ? "hora" : "horas"}${showAmounts ? ` × ${formatMoney(entry.costoHora, entry.moneda || currency, businessLocale)}` : ""} · ${dateLabel(entry.fecha)} · ${workPersonIdentity(entry.tecnicoSnapshot, entry.tecnicoUid, members, "Técnico")} · ${taskLabel(tasks, entry.tareaId)}`} title={entry.concepto}>{canManage && !readOnly && entry.estado !== "anulado" && annulControl("labor", entry, key)}</WorkCostEntry>;})}{!visibleLabor.length && <WorkCostEmpty icon={Clock}>Aún no se han registrado horas.</WorkCostEmpty>}</div></>}
      </section>}
    </div>
    <p className="works-financial-note"><AppIcon icon={Info} size={14} />{readOnly ? "Costos históricos visibles: reabre el trabajo para registrar o corregir." : "Los registros no se editan: para corregir, anula el original y crea el reemplazo."}</p>
  </section>;
}

// `taskId` acota la sección igual que en FinancialSection. Los materiales de la venta no se
// asocian a tareas: en modo acotado no suman al total de la sección.
function MaterialsSection({businessId, canManage, countryCode, currency, currentUserUid, loading, movements, processing, products, productsError = false, productsLoading = false, readOnly, role, runAction, saleMaterials, showAmounts = false, taskId, tasks, workId}) {
  const { locale: businessLocale } = useBusinessFormat();
  const scoped = taskId !== undefined;
  const orphanScope = taskId === WORK_COST_SCOPE_ORPHAN;
  const fixedTaskId = scoped && !orphanScope ? taskId : "";
  const [draft, setDraft] = useState({itemId: "", cantidad: "", fecha: chileToday(), tareaId: fixedTaskId});
  const exitForm = useWorkFormSubmit({prefix: "material-exit"});
  const canConsume = (canManage || ["TECNICO", "MEMBER"].includes(role)) && !orphanScope;
  const scopedMovements = filterWorkCostsByTaskScope(movements, taskId, tasks);
  const exits = scopedMovements.filter((movement) => movement.tipo === "SALIDA_PROYECTO" && (canManage || movement.usuarioUid === currentUserUid));
  const returns = scopedMovements.filter((movement) => movement.tipo === "DEVOLUCION_PROYECTO");
  const visibleExitIds = new Set(exits.map((movement) => movement.id));
  const visibleReturns = returns.filter((movement) => visibleExitIds.has(movement.movimientoOrigenId));
  const saleValuedTotal = scoped ? 0 : saleMaterials.filter((entry) => entry.costoHistoricoDisponible).reduce((sum, entry) => sum + entry.costoTotal, 0);
  const additionalValuedTotal = exits.reduce((sum, movement) => sum + movement.costoTotal, 0) - visibleReturns.reduce((sum, movement) => sum + movement.costoTotal, 0);
  const valuedTotal = saleValuedTotal + additionalValuedTotal;
  // El inventario llega en segundo plano: mientras carga (o si falló) no se puede elegir ni escanear un producto.
  const productsPending = productsLoading || productsError;
  const selectedProduct = products.find((product) => product.id === draft.itemId);
  const currentUnitCost = selectedProduct ? getInventoryCurrentCost(selectedProduct) : null;
  const currentCostCurrency = /^[A-Z]{3}$/.test(String(selectedProduct?.costoPromedioMoneda || "").toUpperCase()) ? selectedProduct.costoPromedioMoneda.toUpperCase() : currency;
  const draftQuantity = Number(draft.cantidad);
  const estimatedCost = currentUnitCost != null && Number.isFinite(draftQuantity) && draftQuantity > 0 ? currentUnitCost * draftQuantity : null;
  const returnedFor = (movementId) => returns.filter((movement) => movement.movimientoOrigenId === movementId).reduce((sum, movement) => sum + movement.cantidad, 0);
  const saveExit = (event) => {
    event.preventDefault();
    exitForm.submit(draft, (requestId, onError) => runAction("material-exit", () => registrarSalidaMaterialTrabajo(businessId, workId, draft, requestId), {onError})).then((success) => {
      if (success) setDraft({itemId: "", cantidad: "", fecha: chileToday(), tareaId: fixedTaskId});
    });
  };
  // Compra al paso (WorkQuickPurchase): un gasto MATERIAL con documento y su adjunto, en dos pasos. `runAction` solo
  // devuelve true/false, así que el id del gasto creado se captura aquí para el segundo paso.
  const registerQuickPurchase = async (payload, {requestId, onError}) => {
    let expenseId = "";
    const done = await runAction("quick-purchase", async () => { expenseId = (await registrarGastoTrabajo(businessId, workId, payload, requestId)).gastoId || ""; }, {onError});
    return done ? expenseId : "";
  };
  const uploadQuickPurchaseDocument = (expenseId, file, {fileName, onError, requestId}) => runAction("quick-purchase-evidence", () => subirEvidenciaGastoTrabajo(businessId, workId, expenseId, file, requestId, {fileName}), {onError});
  // Lectura única: solo preselecciona; la salida se registra con "Registrar salida".
  const scanMaterial = (barcode) => {
    const result = resolveWorkMaterialScan(products, barcode, draft);
    if (result.status === "ambiguous") throw new Error("Hay más de un producto con este código.");
    if (result.status !== "found") throw new Error("Este producto no está disponible para salida.");
    exitForm.clearError();
    setDraft((current) => ({...current, itemId: result.itemId, cantidad: String(current.cantidad ?? "").trim() !== "" ? current.cantidad : result.cantidad}));
    return {key: result.itemId, label: result.product.nombre};
  };

  return <section className="works-detail-section works-financial-file works-financial-file--tab">
    <div className="works-section-heading"><div><h3>Materiales utilizados</h3><span>Salidas menos devoluciones{showAmounts ? ", a su costo" : ""}</span></div>{showAmounts && <strong>{formatMoney(Math.max(0, valuedTotal), currency, businessLocale)}</strong>}</div>
    {canConsume && !readOnly && <form className="works-cost-form works-material-form" onChange={exitForm.clearError} onSubmit={saveExit}>
      <h5 className="works-cost-form__title">Nueva salida de material</h5>
      <div className="works-material-product works-cost-field--wide"><CostField label="Producto"><select className="erp-control" disabled={productsPending} required value={draft.itemId} onChange={(event) => setDraft((current) => ({...current, itemId: event.target.value}))}>
        <option value="">{productsLoading ? "Cargando productos…" : productsError ? "Inventario no disponible" : products.length ? "Selecciona producto" : "No hay productos con stock"}</option>
        {products.map((product) => <option key={product.id} value={product.id}>{product.nombre} · stock {describeQuantity(Number(product.stock || 0), product.unidad || product.unidadStock, businessLocale)}</option>)}
      </select>{selectedProduct && <small className="works-cost-hint">Disponible: {describeQuantity(Number(selectedProduct.stock || 0), selectedProduct.unidad || selectedProduct.unidadStock, businessLocale)}</small>}</CostField><ScanProductButton continuous={false} disabled={Boolean(processing) || productsPending} onSubmit={scanMaterial} /></div>
      {!scoped && <TaskCostSelect tasks={tasks} value={draft.tareaId} onChange={(tareaId) => setDraft((current) => ({...current, tareaId}))} />}
      <CostField label="Cantidad"><input className="erp-control" type="number" min="0.01" max="999999999.99" step="0.01" required value={draft.cantidad} onChange={(event) => setDraft((current) => ({...current, cantidad: event.target.value}))} placeholder="0" /></CostField>
      <CostField label="Fecha"><input className="erp-control" type="date" required value={draft.fecha} onChange={(event) => setDraft((current) => ({...current, fecha: event.target.value}))} /></CostField>
      <WorkFormError error={exitForm.error} noticeRef={exitForm.noticeRef} title="No se pudo registrar la salida" />
      <Button type="submit" loading={processing === "material-exit"} disabled={Boolean(processing) && processing !== "material-exit"}>Registrar salida</Button>
      {showAmounts && selectedProduct && <dl className="works-material-estimate">
        <div><dt>Costo unitario vigente</dt><dd>{currentUnitCost == null ? "No disponible" : formatMoney(currentUnitCost, currentCostCurrency, businessLocale)}</dd></div>
        <div><dt>Costo estimado de esta salida</dt><dd>{estimatedCost == null ? "Ingresa una cantidad" : formatMoney(estimatedCost, currentCostCurrency, businessLocale)}</dd></div>
      </dl>}
    </form>}
    {canConsume && !readOnly && <WorkQuickPurchase countryCode={countryCode} currency={currency} fixedTaskId={fixedTaskId} locale={businessLocale} onRegister={registerQuickPurchase} onUpload={uploadQuickPurchaseDocument} processing={processing} renderTaskSelect={scoped ? undefined : (value, onChange) => <TaskCostSelect tasks={tasks} value={value} onChange={onChange} />} responsableDelGastoUid={canManage ? "" : currentUserUid} today={chileToday()} />}
    <p className="works-financial-note"><AppIcon icon={Info} size={14} />{readOnly ? "Salidas y devoluciones registradas durante el trabajo." : "Cada salida mueve inventario y congela su costo; la devolución restituye stock al mismo costo."}</p>
    {loading ? <LoadingState variant="section" label="Cargando materiales..." /> : <><h5 className="works-cost-list__title">Salidas registradas ({exits.length})</h5><div className="works-cost-list">{exits.map((exit) => {
      const returned = returnedFor(exit.id); const remaining = Math.max(0, Math.round((exit.cantidad - returned) * 100) / 100);
      return <WorkCostEntry key={exit.id} amount={showAmounts ? formatMoney(remaining === exit.cantidad ? exit.costoTotal : exit.costoUnitario * remaining, exit.moneda || currency, businessLocale) : undefined} meta={`${describeQuantity(exit.cantidad, exit.productoSnapshot?.unidad, businessLocale)}${showAmounts ? ` × ${formatMoney(exit.costoUnitario, exit.moneda || currency, businessLocale)}` : ""} · ${dateLabel(exit.fecha)} · ${workPersonIdentity(exit.usuarioSnapshot, exit.usuarioUid, [], "Equipo")} · ${taskLabel(tasks, exit.tareaId)}`} tags={[`Devuelto ${returned}`, `Pendiente ${remaining}`]} title={exit.productoSnapshot?.nombre || "Producto"}>
        {canManage && !readOnly && remaining > 0 && <WorkCostDisclosure label="Devolver"><MaterialReturnForm businessId={businessId} exit={exit} processing={processing} remaining={remaining} runAction={runAction} workId={workId} /></WorkCostDisclosure>}
      </WorkCostEntry>;
    })}{!exits.length && <WorkCostEmpty icon={PackageOpen}>Aún no se han registrado salidas.</WorkCostEmpty>}</div></>}
  </section>;
}

// Devolución de una salida de material: cantidad y fecha, requestId estable en los reintentos, error del
// backend dentro del formulario y botón con loading.
function MaterialReturnForm({businessId, exit, processing, remaining, runAction, workId}) {
  const [draft, setDraft] = useState({cantidad: "", fecha: chileToday()});
  const form = useWorkFormSubmit({prefix: "material-return"});
  const key = `material-return-${exit.id}`;
  const loading = processing === key;
  const submit = (event) => {
    event.preventDefault();
    form.submit({movimientoOrigenId: exit.id, ...draft}, (requestId, onError) => runAction(key, () => registrarDevolucionMaterialTrabajo(businessId, workId, exit.id, draft.cantidad, draft.fecha, requestId), {onError})).then((success) => {
      if (success) setDraft({cantidad: "", fecha: chileToday()});
    });
  };
  return <form className="works-annul-form works-return-form" onChange={form.clearError} onSubmit={submit}>
    <CostField label="Cantidad a devolver"><input className="erp-control" type="number" min="0.01" max={remaining} step="0.01" required value={draft.cantidad} onChange={(event) => setDraft((current) => ({...current, cantidad: event.target.value}))} placeholder="0" /></CostField>
    <CostField label="Fecha"><input className="erp-control" type="date" required value={draft.fecha} onChange={(event) => setDraft((current) => ({...current, fecha: event.target.value}))} /></CostField>
    <Button type="submit" variant="secondary" loading={loading} disabled={Boolean(processing) && !loading}>Registrar devolución</Button>
    <WorkFormError error={form.error} noticeRef={form.noticeRef} title="No se pudo registrar la devolución" />
  </form>;
}

// Nota de la ficha: error del backend dentro de la ficha y, si está vacía (o solo espacios), un mensaje bajo el campo.
// agregarNotaTrabajo no recibe requestId (el backend no lo guarda), así que aquí no hay reintento idempotente.
function NoteForm({businessId, processing, runAction, workId}) {
  const [text, setText] = useState("");
  const [fieldError, setFieldError] = useState("");
  const textareaRef = useRef(null);
  const form = useWorkFormSubmit();
  const loading = processing === "note-new";
  const submit = (event) => {
    event.preventDefault();
    const value = text.trim();
    if (!value) { setFieldError("Escribe la nota antes de agregarla."); textareaRef.current?.focus(); return; }
    form.submit(value, (_requestId, onError) => runAction("note-new", () => agregarNotaTrabajo(businessId, workId, value), {onError})).then((success) => { if (success) setText(""); });
  };
  return <form className="works-note-form" onSubmit={submit}>
    <textarea aria-describedby={fieldError ? "work-note-error" : undefined} aria-invalid={fieldError ? "true" : undefined} aria-label="Nueva nota" className="erp-control" maxLength="4000" placeholder="Agrega una actualización o antecedente relevante." ref={textareaRef} rows="2" value={text} onChange={(event) => { setText(event.target.value); setFieldError(""); form.clearError(); }} />
    {fieldError && <small className="works-field-error" id="work-note-error">{fieldError}</small>}
    <WorkFormError error={form.error} noticeRef={form.noticeRef} title="No se pudo agregar la nota" />
    <Button type="submit" loading={loading} disabled={Boolean(processing) && !loading}>Agregar nota</Button>
  </form>;
}

// Materiales de la(s) venta(s) confirmada(s) del proyecto: ya descontados del
// inventario por la Venta y valorizados con su costo histórico. Solo lectura;
// los consumos adicionales se registran desde el tablero.
function SaleMaterialsGroup({currency, loading, readOnly, saleMaterials}) {
  const { locale: businessLocale } = useBusinessFormat();
  const saleValuedTotal = saleMaterials.filter((entry) => entry.costoHistoricoDisponible).reduce((sum, entry) => sum + entry.costoTotal, 0);
  const unavailableSaleMaterialCosts = saleMaterials.filter((entry) => !entry.costoHistoricoDisponible).length;
  return <section className="works-detail-section works-material-group works-material-group--sale">
    <header><div><h3>Materiales incluidos en la venta</h3><p>{readOnly ? "Los materiales de la venta asociada ya fueron descontados del inventario y se conservan como historial." : "Los materiales de la venta asociada ya fueron descontados del inventario. Los consumos adicionales del trabajo se registran en el tablero, en la tarjeta de cada tarea o en General."}</p></div><strong>{formatMoney(saleValuedTotal, currency, businessLocale)}</strong></header>
    {loading ? <LoadingState variant="section" label="Cargando materiales de la venta..." /> : saleMaterials.length > 0 ? <div className="works-sale-materials-list">{saleMaterials.map((material) => <article key={material.id}>
      <div><small>Producto</small><strong>{material.nombre}</strong><span>{material.ventaNumero}</span></div>
      <div><small>Cantidad</small><strong>{describeQuantity(material.cantidad, material.unidad, businessLocale)}</strong></div>
      <div><small>Costo unitario histórico</small><strong>{material.costoHistoricoDisponible ? formatMoney(material.costoUnitario, material.moneda || currency, businessLocale) : "No disponible"}</strong></div>
      <div><small>Costo total</small><strong>{material.costoHistoricoDisponible ? formatMoney(material.costoTotal, material.moneda || currency, businessLocale) : "No disponible"}</strong></div>
      <div className="works-material-stock-state"><small>Inventario</small><strong>Stock ya descontado por la Venta</strong></div>
    </article>)}</div> : <p className="works-empty-copy">La venta confirmada no contiene productos físicos descontados del inventario.</p>}
    {!loading && unavailableSaleMaterialCosts > 0 && <p className="works-message works-message--warning">El costo histórico de {unavailableSaleMaterialCosts} material{unavailableSaleMaterialCosts === 1 ? "" : "es"} no está disponible.</p>}
  </section>;
}

function commercialTotal(document, locale) {
  const currency = /^[A-Z]{3}$/.test(String(document?.moneda || "")) ? document.moneda : "CLP";
  return new Intl.NumberFormat(locale, {style: "currency", currency, maximumFractionDigits: currency === "CLP" ? 0 : 2}).format(Number(document?.total || 0));
}

function CommercialFile({canManage, detail, loading, navigate, onLinkQuote}) {
  const { locale: businessLocale } = useBusinessFormat();
  return <div className="works-commercial-file">
    <div className="works-commercial-heading"><div><h4>Resumen comercial</h4><span>{detail.cotizaciones.length === 1 ? "1 cotización" : `${detail.cotizaciones.length} cotizaciones`} · {detail.ventas.length} venta{detail.ventas.length === 1 ? "" : "s"}</span></div></div>
    {loading ? <LoadingState variant="section" label="Cargando expediente..." /> : <div className="works-commercial-list">
      {detail.cotizaciones.map((quote) => {
        const relatedSale = detail.ventas.find((sale) => sale.cotizacionId === quote.id);
        const rejection = quote.motivoRechazoCliente || quote.comentarioRechazoCliente || "";
        return <article key={quote.id}><div><strong>{quote.numero || "Cotización"}</strong><span>{commercialStatusLabel(quote.estado)}{canManage ? ` · ${commercialTotal(quote, businessLocale)}` : ""}</span>{quote.estado === "rechazada" && rejection && <small>{rejection}</small>}</div><div><button type="button" onClick={() => navigate("/cotizaciones", {state: {openQuoteId: quote.id}})}>Abrir cotización</button>{relatedSale && <button type="button" onClick={() => navigate(`/ventas/${relatedSale.id}/editar`)}>Venta {relatedSale.numero}</button>}</div></article>;
      })}
      {detail.ventas.filter((sale) => !detail.cotizaciones.some((quote) => quote.id === sale.cotizacionId)).map((sale) => <article key={sale.id}><div><strong>{sale.numero || "Venta"}</strong><span>{commercialStatusLabel(sale.estado)}{canManage ? ` · ${commercialTotal(sale, businessLocale)}` : ""}</span></div><div><button type="button" onClick={() => navigate(`/ventas/${sale.id}/editar`)}>Abrir venta</button></div></article>)}
      {!detail.cotizaciones.length && !detail.ventas.length && <div className="works-commercial-empty"><p className="works-empty-copy">Este trabajo aún no tiene cotizaciones ni ventas vinculadas.</p>{onLinkQuote && <Button type="button" variant="secondary" onClick={onLinkQuote}>Vincular cotización</Button>}</div>}
    </div>}
  </div>;
}

function Filter({children, disabled = false, label, onChange, value}) { return <label className="erp-field"><span className="erp-field__label">{label}</span><select className="erp-control" disabled={disabled} value={value} onChange={(event) => onChange(event.target.value)}>{children}</select></label>; }
// Con `tip` el campo lleva un ⓘ (WorkInfoTip) junto a la etiqueta. Un botón dentro de un <label> pasaría a ser el control
// etiquetado y dejaría el campo sin nombre, así que con ayuda el campo es un grupo: la etiqueta es un <span> con `labelId` y
// el control se enlaza con aria-labelledby (lo pone quien llama) al texto de la etiqueta, sin el botón.
function Field({children, className = "", error, label, labelId, required, tip}) {
  if (!tip) return <label className={`erp-field ${className}`}><span className="erp-field__label">{label}{required ? " *" : ""}</span>{children}{error && <small className="works-field-error">{error}</small>}</label>;
  return <div className={`erp-field ${className}`} role="group" aria-labelledby={labelId}><span className="erp-field__label works-field-label"><span id={labelId}>{label}{required ? " *" : ""}</span><WorkInfoTip label={`Qué es ${label}`}>{tip}</WorkInfoTip></span>{children}{error && <small className="works-field-error">{error}</small>}</div>;
}
function FormSection({children, title}) { return <section className="works-form-section"><h3>{title}</h3>{children}</section>; }
function DetailDisclosure({children, defaultOpen = false, summary, title}) { return <details className="works-detail-disclosure" open={defaultOpen || undefined}><summary><span><strong>{title}</strong><small>{summary}</small></span></summary><div className="works-detail-disclosure__content">{children}</div></details>; }
function taskLabel(tasks, taskId) { return taskId ? tasks.find((task) => task.id === taskId)?.titulo || "Tarea no disponible" : "General"; }
function TaskCostSelect({onChange, tasks, value}) { return <CostField label="Asociado a"><select className="erp-control" value={value} onChange={(event) => onChange(event.target.value)}><option value="">General</option>{tasks.map((task) => <option key={task.id} value={task.id}>{task.titulo}</option>)}</select></CostField>; }
function workPersonIdentity(snapshot, uid, members = [], fallback = "Sin responsable principal") {
  return getWorkHistoricalPersonIdentity(snapshot, uid, members, fallback);
}

// Aviso de un dato secundario que no cargó (clientes, miembros, inventario, cotizaciones o ventas): no reemplaza a la
// Lista ni a la ficha, solo explica qué queda sin datos y permite reintentar esa carga.
function SourceFailure({message, onRetry}) {
  return <div className="works-message works-message--warning works-load-error" role="alert"><span>{message}</span><Button type="button" variant="secondary" icon={RefreshCw} onClick={onRetry}>Reintentar</Button></div>;
}

// Error de carga (lista o ficha): solo el mensaje y Reintentar. Nunca convive
// con los textos de vacío, porque esos arreglos vacíos no son datos reales.
function LoadFailure({message, onRetry}) {
  return <div className="works-message works-message--error works-load-error" role="alert"><span>{message}</span><Button type="button" variant="secondary" icon={RefreshCw} onClick={onRetry}>Reintentar</Button></div>;
}

// Vacío compartido por la Lista y el Tablero: "no hay Proyectos" frente a
// "los filtros no coinciden".
function WorksEmptyState({canManage, filtersActive = true, hasAnyWork, hiddenClosedCount = 0, onCreate}) {
  // Todos los proyectos están cerrados y la Lista solo muestra los activos: no es un error de filtros.
  const onlyClosed = hasAnyWork && hiddenClosedCount > 0 && !filtersActive;
  return (
    <div className="erp-empty-state ui-empty-state">
      <EmptyStateIllustration variant={hasAnyWork && !onlyClosed ? "no-results" : "empty-list"} />
      <h3>{onlyClosed ? "No hay trabajos activos" : hasAnyWork ? "No hay trabajos coincidentes" : "Aún no hay trabajos"}</h3>
      <p>
        {onlyClosed
          ? "Todos tus trabajos están cerrados. Elige «Todos, incluidos cerrados» en Estado o abre la vista Cerrados."
          : hasAnyWork
          ? `Prueba con otra búsqueda, estado, prioridad o responsable.${hiddenClosedCount > 0 ? " Los trabajos cerrados están ocultos." : ""}`
          : canManage
            ? "Crea el primer trabajo para organizar tareas, costos y avance del trabajo."
            : "Los perfiles autorizados pueden crear el primer trabajo."}
      </p>
      {!hasAnyWork && canManage && (
        <div className="ui-empty-state__actions">
          <Button type="button" icon={Plus} onClick={onCreate}>Nuevo trabajo</Button>
        </div>
      )}
    </div>
  );
}

// Responsable de la Lista: avatar con iniciales y nombre corto ("Camila T.", igual que las tarjetas del Tablero; el
// nombre completo va en el title), sin el correo (la ficha sí lo muestra).
function WorkPersonCell({members, snapshot, uid}) {
  const assigned = Boolean(uid || String(snapshot?.nombre || "").trim() || String(snapshot?.correo || "").trim());
  if (!assigned) return <span className="works-empty-line">Sin responsable principal</span>;
  const identity = workPersonIdentity(snapshot, uid, members);
  const person = getWorkPersonShort(identity);
  return <span className="works-person-cell" title={identity}><span className="works-person-cell__avatar" aria-hidden="true">{person.initials}</span><span className="works-person-cell__name">{person.shortName}</span></span>;
}

// La prioridad solo se muestra cuando se salió de lo normal (Baja, Alta, Urgente).
const showsPriority = (value) => Boolean(value) && value !== "normal";

function WorkProgressCell({work}) {
  const progress = getWorkTaskProgress(work);
  if (!progress.total) return <span className="works-empty-line">Sin tareas</span>;
  return <span className="works-progress-cell"><progress className="works-task-progress works-task-progress--thin" max="100" value={progress.percent} aria-label={`Avance de tareas de ${work.numero}`} /><span>{Math.round(progress.percent)}% · {progress.completed}/{progress.total} tareas</span></span>;
}

// El costo de la Lista sale de los totales guardados en el proyecto más los materiales de sus ventas confirmadas
// (getWorkAccumulatedCost con `saleMaterialsByWork`, que se arma con las ventas que la página trae en segundo plano
// para quien gestiona): no hace lecturas extra y da la misma cifra que la ficha y el Tablero. La Lista se pinta apenas
// llegan los trabajos; mientras las ventas cargan (o si fallaron) `costPending` muestra «—» en lugar de un costo sin
// ventas, igual que la ficha. Solo lo ve quien gestiona trabajos.
function WorkList({canManage, costPending = false, filtersActive, hasAnyWork, hiddenClosedCount, members = [], onCreate, onEdit, onOpen, saleMaterialsByWork = new Map(), works}) {
  const { locale: businessLocale } = useBusinessFormat();
  if (!works.length) return <WorksEmptyState canManage={canManage} filtersActive={filtersActive} hasAnyWork={hasAnyWork} hiddenClosedCount={hiddenClosedCount} onCreate={onCreate} />;
  const cost = (work) => costPending ? "—" : formatMoney(getWorkAccumulatedCost(work, {saleMaterials: saleMaterialsByWork.get(work.id) || []}), work.moneda || "CLP", businessLocale);
  return <><div className="erp-table-region erp-desktop-only"><table className="erp-table works-table"><thead><tr><th>Trabajo</th><th>Cliente</th><th>Responsable principal</th><th>Progreso</th>{canManage && <th><WorkAccumulatedCostLabel /></th>}<th>Término planificado</th><th>Estado</th><th>Acciones</th></tr></thead><tbody>{works.map((work) => <tr key={work.id}><td className="works-work-cell"><button className="works-link" type="button" onClick={() => onOpen(work)}><strong>{work.numero}</strong><span>{work.titulo}</span></button>{showsPriority(work.prioridad) && <Priority value={work.prioridad} />}</td><td>{work.clienteSnapshot?.nombreRazonSocial || "Sin cliente"}</td><td><WorkPersonCell members={members} snapshot={work.responsableSnapshot} uid={work.responsableUid} /></td><td><WorkProgressCell work={work} /></td>{canManage && <td className="works-cost-cell">{cost(work)}</td>}<td>{dateLabel(work.fechaPrevista)}</td><td><Status value={work.estado} /></td><td><div className="works-row-actions"><button className="works-row-actions__view" type="button" onClick={() => onOpen(work)}>Ver</button></div></td></tr>)}</tbody></table></div><div className="erp-card-list erp-mobile-only">{works.map((work) => <article key={work.id} className="erp-record-card"><header className="erp-record-card__header"><div><span className="works-number">{work.numero}</span><h3 className="erp-record-card__title">{work.titulo}</h3></div><Status value={work.estado} /></header><dl className="erp-meta-grid"><div className="erp-meta"><dt className="erp-meta__label">Cliente</dt><dd className="erp-meta__value">{work.clienteSnapshot?.nombreRazonSocial || "Sin cliente"}</dd></div><div className="erp-meta"><dt className="erp-meta__label">Responsable principal</dt><dd className="erp-meta__value"><WorkPersonCell members={members} snapshot={work.responsableSnapshot} uid={work.responsableUid} /></dd></div>{showsPriority(work.prioridad) && <div className="erp-meta"><dt className="erp-meta__label">Prioridad</dt><dd className="erp-meta__value"><Priority value={work.prioridad} /></dd></div>}<div className="erp-meta"><dt className="erp-meta__label">Término planificado</dt><dd className="erp-meta__value">{dateLabel(work.fechaPrevista)}</dd></div><div className="erp-meta"><dt className="erp-meta__label">Progreso</dt><dd className="erp-meta__value"><WorkProgressCell work={work} /></dd></div>{canManage && <div className="erp-meta"><dt className="erp-meta__label"><WorkAccumulatedCostLabel /></dt><dd className="erp-meta__value">{cost(work)}</dd></div>}</dl><div className="works-card-actions"><Button type="button" variant="secondary" onClick={() => onOpen(work)}>Ver ficha</Button>{canManage && !isWorkOperationalReadOnly(work) && <Button type="button" variant="secondary" onClick={() => onEdit(work)}>Editar</Button>}</div></article>)}</div></>;
}

// Tarjeta de resumen de la ficha: costo acumulado y avance destacados (mismo patrón visual que el panel de
// ganancia de Ventas, con clases propias) y los datos del trabajo debajo. `costPending` muestra "—" mientras el
// detalle carga o falló, porque el costo sale de ese detalle y un $0 sería engañoso. Este costo suma también
// los materiales de ventas confirmadas, igual que el del Tablero y el de la Lista. `breakdown` es el mismo getWorkCostSummary del que sale el total: la línea
// «Horas · Gastos · Materiales» no hace consultas nuevas.
function WorkSummary({breakdown, cost, costPending = false, members, onOpenBalance, showAmounts = false, work}) {
  const { locale: businessLocale } = useBusinessFormat();
  const progress = getWorkTaskProgress(work);
  const identity = workPersonIdentity(work.responsableSnapshot, work.responsableUid, members);
  const money = (value) => formatMoney(value, work.moneda || "CLP", businessLocale);
  return <section className="works-summary-card" aria-label="Resumen del trabajo">
    <dl className="works-summary-card__key">
      {showAmounts && <div className="works-summary-card__metric works-summary-card__metric--primary"><dt><WorkAccumulatedCostLabel /></dt><dd><strong>{costPending ? "—" : money(cost)}</strong>{!costPending && breakdown && <span className="works-summary-card__breakdown">Horas {money(breakdown.labor)} · Gastos {money(breakdown.expenses)} · Materiales {money(breakdown.materials)}</span>}{onOpenBalance && <button className="works-summary-card__link" type="button" onClick={onOpenBalance}>Ver balance completo</button>}</dd></div>}
      <div className="works-summary-card__metric"><dt>Avance de tareas</dt><dd><strong>{Math.round(progress.percent)}%</strong><span>{progress.completed}/{progress.total} tareas</span><progress className="works-task-progress" max="100" value={progress.percent} aria-label="Avance de tareas del trabajo" /></dd></div>
    </dl>
    <dl className="works-summary-card__meta">
      <div><dt>Cliente</dt><dd>{work.clienteSnapshot?.nombreRazonSocial || "Sin cliente"}</dd></div>
      <div><dt>Responsable principal</dt><dd><span className="works-person"><strong>{identity}</strong></span></dd></div>
      <div><dt>Prioridad</dt><dd><Priority value={work.prioridad} /></dd></div>
      <div><dt>Término planificado</dt><dd>{dateLabel(work.fechaPrevista)}</dd></div>
    </dl>
  </section>;
}

function DailyCostSummary({currency, loading, rows}) { const { locale: businessLocale } = useBusinessFormat(); return <section className="works-detail-section works-daily-costs"><h3>Costos por día</h3>{loading ? <LoadingState variant="section" label="Cargando costos..." /> : rows.length ? <><div className="erp-table-region"><table className="erp-table"><thead><tr><th>Fecha</th><th>Materiales</th><th>Horas</th><th>Gastos</th><th>Total</th></tr></thead><tbody>{rows.map((row) => <tr key={row.date}><td>{dateLabel(row.date)}</td><td>{formatMoney(row.materials, currency, businessLocale)}</td><td>{formatMoney(row.labor, currency, businessLocale)}</td><td>{formatMoney(row.expenses, currency, businessLocale)}</td><td><strong>{formatMoney(row.total, currency, businessLocale)}</strong></td></tr>)}</tbody></table></div>{rows.some((row) => row.materials < 0 || row.total < 0) && <p className="works-empty-copy">Un valor negativo es una devolución de material que ese día supera a las salidas.</p>}</> : <p className="works-empty-copy">Aún no hay costos fechados para resumir.</p>}</section>; }

function WorkBalanceSection({balance, loading}) {
  const { locale: businessLocale } = useBusinessFormat();
  if (loading) return <section className="works-detail-section"><h3>Balance y margen</h3><LoadingState variant="section" label="Calculando el balance..." /></section>;
  if (!balance) return null;
  const money = (value) => value == null ? "No disponible" : formatMoney(value, balance.moneda, businessLocale);
  const inconsistent = balance.estado === "INCONSISTENTE_MONEDA";
  const unavailableHistoricalCosts = Number(balance.fuentes?.materialesVentaSinCosto || 0);
  const excludedMaterialExpense = getExcludedMaterialExpense(balance);
  return <section className="works-detail-section works-balance">
    <div className="works-section-heading"><div><h3>Balance y margen</h3><span>{balance.estado === "COMPLETO" ? "Con Ventas confirmadas" : balance.estado === "PARCIAL_SIN_VENTA" ? "Balance parcial · sin Venta confirmada" : "Balance bloqueado · monedas incompatibles"}</span></div><strong>{balance.moneda}</strong></div>
    {inconsistent && <div className="works-message works-message--error" role="alert">No se mezclaron importes. Moneda base {balance.moneda}; incompatibles: {balance.monedasIncompatibles.join(", ")}.</div>}
    {!inconsistent && <><dl className="works-balance-grid works-balance-primary">
      <div><dt><span>Ingresos</span><WorkInfoTip label="Qué incluye Ingresos">{WORK_BALANCE_HELP.ingresos}</WorkInfoTip></dt><dd>{balance.valorComercial == null ? <BalanceEmptyValue reason="Aún no hay una venta confirmada." /> : money(balance.valorComercial)}</dd></div>
      <div><dt><span>Costos</span><WorkInfoTip label="Qué incluye Costos">{WORK_BALANCE_HELP.costos}</WorkInfoTip></dt><dd>{money(balance.costoTotal)}</dd></div>
      <div><dt><span>Resultado</span><WorkInfoTip label="Cómo se calcula el Resultado">{WORK_BALANCE_HELP.resultado}</WorkInfoTip></dt><dd>{getWorkClosedResultKind(balance) === "no_disponible" ? <BalanceEmptyValue reason="Requiere una venta confirmada." /> : <WorkBalanceResult balance={balance} money={money} />}</dd></div>
      <div><dt><span>Margen</span><WorkInfoTip label="Cómo se calcula el Margen">{WORK_BALANCE_HELP.margen}</WorkInfoTip></dt><dd>{balance.rentabilidadPct == null ? <BalanceEmptyValue reason={balance.valorComercial == null ? "Requiere una venta confirmada." : "Los ingresos son cero."} /> : `${balance.rentabilidadPct.toLocaleString("es-CL", {maximumFractionDigits: 2})}%`}</dd></div>
    </dl><dl className="works-balance-detail-grid">
      <div><dt>Materiales de la venta</dt><dd>{money(balance.materialesVenta)}</dd></div>
      <div><dt>Materiales adicionales</dt><dd>{money(balance.materialesAdicionales)}</dd></div>
      <div><dt>Horas</dt><dd>{money(balance.horasHombre)}</dd></div>
      <div><dt>Gastos directos</dt><dd>{money(balance.gastosDirectos)}</dd></div>
      <div><dt>Gastos indirectos</dt><dd>{money(balance.gastosIndirectos)}</dd></div>
    </dl>{excludedMaterialExpense != null && <p className="works-message works-message--warning">Hay {money(excludedMaterialExpense)} en gastos de tipo Material sin documento que no suman al balance porque el trabajo ya tiene materiales de inventario.</p>}</>}
    {inconsistent && <div className="works-balance-breakdown">{balance.desglosePorMoneda.map((entry) => <article key={entry.moneda}><strong>{entry.moneda}</strong><span>Ingresos {formatMoney(entry.valorComercial, entry.moneda, businessLocale)} · costos {formatMoney(entry.costoTotal, entry.moneda, businessLocale)}</span></article>)}</div>}
    {unavailableHistoricalCosts > 0 && <p className="works-message works-message--warning">El costo histórico de {unavailableHistoricalCosts} material{unavailableHistoricalCosts === 1 ? "" : "es"} no está disponible.</p>}
  </section>;
}
