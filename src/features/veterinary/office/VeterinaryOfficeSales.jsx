import React, {useEffect, useRef, useState} from "react";
import {ArrowLeft, ReceiptText} from "lucide-react";
import Button from "../../../components/ui/Button";
import EmptyState from "../../../components/ui/EmptyState";
import LoadingState from "../../../components/ui/LoadingState";
import ModuleHeader from "../../../components/ui/ModuleHeader";
import ResponsiveDialog from "../../../components/ui/ResponsiveDialog";
import {getSaleStatusLabel, getSaleStockStatusLabel, shouldReconcileSaleConfirmation} from "../../../domain/saleModel.mjs";
import useVisiblePolling from "../../../hooks/useVisiblePolling";
import {SalesHistoryPanel} from "../../../pages/SalesPage";
import {createSaleRequestId} from "../../../services/saleService";
import {formatBusinessMoney, formatDate, formatNumber} from "../../../utils/formatters";
import {operarRecepcionVeterinaria} from "../data/veterinaryDataService";
import VeterinaryOfficeSale from "./VeterinaryOfficeSale";

const SALES_REFRESH_INTERVAL_MS = 20_000;

function saleReadError(error, fallback) {
  const code = String(error?.code ?? "").replace(/^functions\//, "");
  return ["permission-denied", "not-found", "failed-precondition"].includes(code) ? error.message : fallback;
}

function OfficeSaleDetail({active, businessId, saleId, revision}) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [confirmationError, setConfirmationError] = useState("");
  const [confirmedHere, setConfirmedHere] = useState(false);
  const confirmationRequestId = useRef("");
  const confirmationPending = useRef(false);

  useEffect(() => {
    if (!active || confirming) return undefined;
    let current = true;
    operarRecepcionVeterinaria(businessId, "consultarVenta", {ventaId: saleId})
      .then(({venta}) => { if (current && !confirmationPending.current) setResult({venta}); })
      .catch((error) => {
        if (current && !confirmationPending.current) setResult({error: saleReadError(error, "No se pudo consultar la venta.")});
      });
    return () => { current = false; };
  }, [active, attempt, businessId, confirming, revision, saleId]);

  function closeDialog() {
    if (confirmationPending.current) return;
    setDialogOpen(false);
    setConfirmationError("");
  }

  function applyConfirmation(venta) {
    setResult({venta});
    setDialogOpen(false);
    setConfirmedHere(true);
  }

  async function confirm() {
    if (confirmationPending.current || result?.venta?.estado !== "borrador") return;
    confirmationPending.current = true;
    confirmationRequestId.current ||= createSaleRequestId("sale-confirm");
    setConfirming(true);
    setConfirmationError("");
    try {
      const {venta} = await operarRecepcionVeterinaria(businessId, "confirmarVenta", {
        ventaId: saleId,
        requestId: confirmationRequestId.current,
      });
      applyConfirmation(venta);
    } catch (error) {
      if (shouldReconcileSaleConfirmation(error)) {
        const authoritative = await operarRecepcionVeterinaria(businessId, "consultarVenta", {ventaId: saleId})
          .catch(() => null);
        if (authoritative?.venta?.estado === "confirmada") {
          applyConfirmation(authoritative.venta);
          return;
        }
      }
      setConfirmationError(saleReadError(error, "No se pudo confirmar la venta. Intenta nuevamente."));
    } finally {
      confirmationPending.current = false;
      setConfirming(false);
    }
  }

  if (!result) return <LoadingState variant="section" label="Cargando venta..." />;
  if (result.error) {
    return <EmptyState title={result.error} illustration="error" action={{
      label: "Reintentar",
      onClick: () => { setResult(null); setAttempt((current) => current + 1); },
    }} />;
  }

  const sale = result.venta;
  const canConfirm = sale.estado === "borrador";
  const money = (value) => formatBusinessMoney(value, sale.moneda, sale.locale);
  return (
    <div className="veterinary-office__stack">
      <ModuleHeader icon={ReceiptText} title={sale.numero || "Venta"}
        description={[sale.clienteSnapshot.nombreRazonSocial, formatDate(sale.fechaVenta, sale.locale)].filter(Boolean).join(" · ")}
        chips={[getSaleStatusLabel(sale.estado), getSaleStockStatusLabel(sale.estadoStock, sale)]}
        actions={canConfirm && <Button type="button" onClick={() => setDialogOpen(true)}>Confirmar venta</Button>} />
      {confirmedHere && sale.estado === "confirmada" && <p role="status">Venta confirmada.</p>}
      <section className="erp-panel veterinary-office__stack">
        <h2 className="erp-panel-title">Productos y servicios</h2>
        {sale.items.length === 0 ? <p>La venta no tiene ítems.</p> : (
          <div className="erp-table-region">
            <table className="erp-table">
              <thead><tr><th>Ítem</th><th>Cantidad</th><th>Precio unitario</th><th>Total</th></tr></thead>
              <tbody>{sale.items.map((item) => (
                <tr key={item.lineaId}>
                  <td>{item.nombre}</td><td>{formatNumber(item.cantidad, sale.locale)}</td>
                  <td>{money(item.precioUnitario)}</td><td>{money(item.totalLinea)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </section>
      <section className="erp-panel">
        <h2 className="erp-panel-title">Totales</h2>
        <div className="po-summary__amounts">
          <div><span>Neto</span><strong>{money(sale.neto)}</strong></div>
          <div><span>{sale.impuestoNombre || "IVA"}</span><strong>{money(sale.iva)}</strong></div>
          <div className="po-summary__total"><span>Total</span><strong>{money(sale.total)}</strong></div>
        </div>
      </section>
      <ResponsiveDialog open={active && dialogOpen && canConfirm} onClose={closeDialog} size="small"
        eyebrow="Venta preparada" title="Confirmar venta"
        description="Al confirmar se registrará la venta y se descontará el stock de los productos correspondientes."
        footer={<>
          <Button type="button" variant="secondary" disabled={confirming} onClick={closeDialog}>Volver</Button>
          <Button type="button" loading={confirming} onClick={confirm}>Confirmar venta</Button>
        </>}>
        <p className="sale-dialog-copy">Total de la venta <strong>{money(sale.total)}</strong></p>
        {confirmationError && <p className="po-message po-message--error" role="alert">{confirmationError}</p>}
      </ResponsiveDialog>
    </div>
  );
}

export default function VeterinaryOfficeSales({
  businessId, active, revision, clients, inventory, saving, submit, adding, onNewSale, onReturnToSales,
}) {
  const [saleId, setSaleId] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [history, setHistory] = useState({items: [], loading: true, message: "", refreshing: false});
  const showHistory = !adding && !saleId;

  function refreshHistory() {
    if (!history.refreshing) setAttempt((current) => current + 1);
  }

  useVisiblePolling(refreshHistory, {enabled: active && showHistory, intervalMs: SALES_REFRESH_INTERVAL_MS});

  useEffect(() => {
    if (!active || !showHistory) return undefined;
    let current = true;
    setHistory((previous) => ({...previous, message: "", refreshing: true}));
    operarRecepcionVeterinaria(businessId, "listarVentas")
      .then(({ventas}) => { if (current) setHistory({items: ventas, loading: false, message: "", refreshing: false}); })
      .catch((error) => {
        if (current) setHistory({
          items: [], loading: false, message: saleReadError(error, "No se pudieron consultar las ventas."), refreshing: false,
        });
      });
    return () => { current = false; };
  }, [active, attempt, businessId, revision, showHistory]);

  function returnToSales() {
    setSaleId("");
    if (adding) onReturnToSales();
  }

  return (
    <>
      <div hidden={!showHistory}>
        <SalesHistoryPanel veterinaryReception {...history} onNewSale={onNewSale}
          onOpenSale={(sale) => setSaleId(sale.id)} onRetry={refreshHistory} onRefresh={refreshHistory} />
      </div>
      {!showHistory && (
        <div className="veterinary-office__stack">
          <div><Button type="button" variant="secondary" icon={ArrowLeft} onClick={returnToSales} disabled={saving}>Volver a Ventas</Button></div>
          {adding
            ? <VeterinaryOfficeSale inventory={inventory} clients={clients} saving={saving} submit={submit} onSaved={returnToSales} />
            : <OfficeSaleDetail key={saleId} businessId={businessId} active={active} saleId={saleId} revision={revision} />}
        </div>
      )}
    </>
  );
}
