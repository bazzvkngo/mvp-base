import React, {useEffect, useId, useMemo, useState} from "react";
import {Plus, RefreshCw, Search} from "lucide-react";
import {useNavigate} from "react-router-dom";
import AppIcon from "../components/ui/AppIcon";
import Button from "../components/ui/Button";
import EmptyState from "../components/ui/EmptyState";
import EmptyStateIllustration from "../components/ui/EmptyStateIllustration";
import ModuleHeader from "../components/ui/ModuleHeader";
import {SkeletonCards, SkeletonRegion, SkeletonTable} from "../components/ui/Skeleton";
import {
  canManageSales,
  getSaleStatusLabel,
  getSaleStockStatusLabel,
  matchesSaleSearch,
} from "../domain/saleModel.mjs";
import {getRouteMeta} from "../app/navigation";
import {listarVentas} from "../services/saleService";
import {formatBusinessMoney, formatDate, formatMoney} from "../utils/formatters";
import "../features/sales/sales.css";
import {userErrorMessage} from "../domain/userFacingError.mjs";
import {getClientFiscalListLabel} from "../domain/countryFormCopy.mjs";
import useBusinessFormat from "../hooks/useBusinessFormat";

const MODULE = getRouteMeta("/ventas");

export function SalesHistoryPanel({
  items, loading, message, onNewSale, onOpenSale, onOpenOriginQuote, onRetry, onRefresh, refreshing = false,
  veterinaryReception = false,
}) {
  const headingId = useId();
  const Container = veterinaryReception ? "section" : "main";
  // Identificador fiscal del cliente según el país del negocio (Chile "RUT", Bolivia "CI o NIT").
  const fiscalLabel = getClientFiscalListLabel(useBusinessFormat().countryCode);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("todos");
  const [origin, setOrigin] = useState("todos");
  const canManage = Boolean(onNewSale);
  // Lista realmente vacía (cargada, sin error y sin ventas): el único botón principal vive en el
  // vacío y la cabecera no recibe acciones. Con datos, o con filtros sin resultados, se ve la lista.
  const showEmpty = !loading && !message && items.length === 0 && !veterinaryReception;
  const chips = !loading && !message ? [`${items.length} ${items.length === 1 ? "venta" : "ventas"}`] : [];

  const filtered = useMemo(() => items.filter((item) => (
    (status === "todos" || item.estado === status)
    && (origin === "todos" || (veterinaryReception
      ? (item.origen || "directa") === origin
      : (origin === "cotizacion" ? item.cotizacionId : !item.cotizacionId)))
    && matchesSaleSearch(item, search)
  )), [items, origin, search, status, veterinaryReception]);

  const saleDate = (sale) => veterinaryReception ? formatDate(sale.fechaVenta, sale.locale) : formatDate(sale.fechaVenta);
  const money = (sale) => (veterinaryReception ? formatBusinessMoney : formatMoney)(sale.total, sale.moneda, sale.locale);
  const saleOrigin = (sale) => {
    if (veterinaryReception && sale.origen === "atencion") return "Atención veterinaria";
    if (!sale.cotizacionId || !onOpenOriginQuote) return "Directa";
    return <button type="button" className="sale-history-link sale-origin-link" onClick={() => onOpenOriginQuote(sale)}>
      {sale.cotizacionNumero || "Ver cotización"}
    </button>;
  };

  return (
    <Container className="erp-page po-history sale-history">
      <ModuleHeader
        actions={canManage || onRefresh ? <>
          {onRefresh && <Button type="button" variant="secondary" icon={RefreshCw}
            onClick={onRefresh} disabled={refreshing}>Actualizar ventas</Button>}
          {canManage && <Button type="button" icon={Plus} onClick={onNewSale}>Nueva venta</Button>}
        </> : null}
        chips={chips}
        description={veterinaryReception ? "Consulta y confirma las ventas de atención y de mostrador." : "Lo que le vendes a tus clientes, directo o desde una cotización."}
        hasData={!showEmpty}
        icon={MODULE.icon}
        title={MODULE.title}
      />

      {message && <p className="po-message po-message--error" role="alert">{message}</p>}
      {message && onRetry && <div><Button type="button" variant="secondary" onClick={onRetry}>Reintentar</Button></div>}

      {showEmpty ? (
        <EmptyState
          action={canManage ? {label: "Nueva venta", icon: Plus, onClick: onNewSale} : undefined}
          description={canManage
            ? "Registra tu primera venta directa o créala desde una cotización."
            : "Tu perfil es de solo lectura; los perfiles autorizados registran las ventas."}
          icon={MODULE.icon}
          title="Aún no hay ventas"
        />
      ) : <section className="erp-panel erp-history-panel sale-history-panel" aria-labelledby={headingId}>
        <div className="erp-panel-header">
          <div>
            <h2 id={headingId} className="erp-panel-title">Ventas registradas</h2>
            <p className="erp-secondary-text">{filtered.length} {filtered.length === 1 ? "venta" : "ventas"}</p>
          </div>
        </div>

        <div className="erp-filters erp-history-filters erp-history-filters--three po-history__toolbar sale-history-filters no-print">
          <label className="erp-field erp-history-search-field sale-history-search-field">
            <span className="erp-field__label">{veterinaryReception
              ? "Buscar por número, cliente o documento" : `Buscar por número, cliente, ${fiscalLabel} o documento`}</span>
            <span className="clients-search-control">
              <AppIcon icon={Search} size={18} />
              <input className="erp-control" placeholder="Ej.: VTA-2026-0001 o cliente" value={search} onChange={(event) => setSearch(event.target.value)} />
            </span>
          </label>
          <label className="erp-field">
            <span className="erp-field__label">Estado</span>
            <select className="erp-control" value={status} onChange={(event) => setStatus(event.target.value)}><option value="todos">Todos los estados</option><option value="borrador">Preparadas</option><option value="confirmada">Confirmadas</option><option value="cancelada">Canceladas</option></select>
          </label>
          <label className="erp-field">
            <span className="erp-field__label">Origen</span>
            <select className="erp-control" value={origin} onChange={(event) => setOrigin(event.target.value)}><option value="todos">Todos los orígenes</option><option value="directa">Directas</option>{veterinaryReception ? <option value="atencion">Desde atención</option> : <option value="cotizacion">Desde cotización</option>}</select>
          </label>
        </div>

        {loading ? (
          <SkeletonRegion label="Cargando ventas...">
            <SkeletonTable className="po-history__desktop" columns={7} />
            <SkeletonCards className="po-history__cards" />
          </SkeletonRegion>
        ) : message && items.length === 0 ? null : veterinaryReception && items.length === 0 ? (
          <p className="erp-empty-state">Aún no hay ventas disponibles en recepción.</p>
        ) : filtered.length === 0 ? (
          <div className="erp-empty-state ui-empty-state">
            <EmptyStateIllustration variant="no-results" />
            <h3>No hay ventas coincidentes</h3>
            <p>Prueba con otra búsqueda, estado u origen.</p>
          </div>
        ) : (
          <>
          <section className="erp-table-region po-history__desktop">
            <table className="erp-table clients-table po-history__table sale-history-table">
              <thead><tr><th>Número</th><th>Cliente</th><th>Total</th><th>Origen</th><th>Estado</th><th>Stock</th><th>Fecha</th></tr></thead>
              <tbody>
                {filtered.map((sale) => (
                  <tr key={sale.id}>
                    <td><div className="sale-history-number"><button type="button" className="sale-history-link" onClick={() => onOpenSale(sale)}>{sale.numero}</button></div></td>
                    <td><strong className="clients-table__name">{sale.clienteSnapshot.nombreRazonSocial}</strong>{!veterinaryReception && <small className="clients-table__secondary">{sale.clienteSnapshot.rut}</small>}</td>
                    <td className="sale-history-total">{money(sale)}</td>
                    <td>{saleOrigin(sale)}</td>
                    <td><span className={`po-status po-status--${sale.estado}`}>{getSaleStatusLabel(sale.estado)}</span></td>
                    <td>{getSaleStockStatusLabel(sale.estadoStock, sale)}</td>
                    <td>{saleDate(sale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className="po-history__cards" aria-label="Ventas">
            {filtered.map((sale) => (
              <article className="erp-record-card po-history-card" key={sale.id}>
                <header>
                  <div><span className="po-history-card__label">Venta</span><button type="button" className="sale-history-link" onClick={() => onOpenSale(sale)}>{sale.numero}</button><span className="sale-history-card__date">{saleDate(sale)}</span></div>
                  <span className={`po-status po-status--${sale.estado}`}>{getSaleStatusLabel(sale.estado)}</span>
                </header>
                <div className="po-history-card__provider"><strong>{sale.clienteSnapshot.nombreRazonSocial}</strong>{!veterinaryReception && <span>{sale.clienteSnapshot.rut || `Sin ${fiscalLabel}`}</span>}</div>
                <dl><div><dt>Total</dt><dd>{money(sale)}</dd></div><div><dt>Origen</dt><dd>{saleOrigin(sale)}</dd></div><div><dt>Stock</dt><dd>{getSaleStockStatusLabel(sale.estadoStock, sale)}</dd></div><div><dt>Fecha</dt><dd>{saleDate(sale)}</dd></div></dl>
              </article>
            ))}
          </section>
          </>
        )}
      </section>}
    </Container>
  );
}

export default function SalesPage({businessId, role}) {
  const navigate = useNavigate();
  const [items, setItems] = useState([]);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const canManage = canManageSales(role);

  useEffect(() => {
    let active = true;
    setLoading(true);
    listarVentas(businessId)
      .then((values) => { if (active) setItems(values); })
      .catch((error) => { if (active) setMessage(userErrorMessage(error)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [businessId]);

  const open = (sale) => navigate(sale.estado === "borrador" && canManage ? `/ventas/${sale.id}/editar` : `/ventas/${sale.id}`);
  const openOriginQuote = (sale) => navigate("/cotizaciones", {state: {openQuoteId: sale.cotizacionId}});

  return <SalesHistoryPanel items={items} loading={loading} message={message} onOpenSale={open}
    onNewSale={canManage ? () => navigate("/ventas/nueva") : undefined} onOpenOriginQuote={openOriginQuote} />;
}
