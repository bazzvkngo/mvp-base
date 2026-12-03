import React, {useRef, useState} from "react";
import {Plus} from "lucide-react";
import Button from "../../../components/ui/Button";
import {useBusinessMoney} from "../../../hooks/useBusinessFormat";
import VeterinaryField from "../VeterinaryField";

export default function VeterinaryOfficeSale({inventory, clients, saving, submit, onSaved}) {
  const formatMoney = useBusinessMoney();
  const [items, setItems] = useState([]);
  const [itemId, setItemId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [error, setError] = useState("");
  const pendingWrite = useRef(null);
  const inventoryById = new Map(inventory.map((item) => [item.id, item]));
  const availableInventory = inventory.filter(({id}) => !items.some((line) => line.itemId === id));

  function addItem() {
    setError("");
    const cantidad = Number(quantity);
    if (!inventoryById.has(itemId) || !Number.isFinite(cantidad) || cantidad <= 0) {
      setError("Elige un ítem e ingresa una cantidad mayor que cero.");
      return;
    }
    if (items.some((line) => line.itemId === itemId)) return;
    setItems((current) => [...current, {itemId, cantidad}]);
    setItemId("");
    setQuantity("1");
  }

  async function save(event) {
    event.preventDefault();
    if (!items.length || itemId) {
      setError(itemId ? "Agrega el ítem seleccionado antes de preparar la venta." : "Agrega al menos un ítem.");
      return;
    }
    setError("");
    const clienteId = new FormData(event.currentTarget).get("clienteId");
    const payload = {clienteId, items};
    const fingerprint = JSON.stringify(payload);
    if (pendingWrite.current?.fingerprint !== fingerprint) {
      pendingWrite.current = {fingerprint, requestId: crypto.randomUUID()};
    }
    const success = await submit("crearVenta", {...payload, requestId: pendingWrite.current.requestId},
      (result) => result?.numero ? `Venta ${result.numero} preparada.` : "Venta preparada.");
    if (success) onSaved();
  }

  return (
    <section className="erp-panel">
      <h2 className="erp-panel-title">Preparar venta</h2>
      <form className="erp-form" onSubmit={save}>
        <VeterinaryField label="Cliente" required>
          <select className="erp-control" name="clienteId" required defaultValue="">
            <option value="">Selecciona un cliente</option>
            {clients.map(({id, nombre}) => <option key={id} value={id}>{nombre}</option>)}
          </select>
        </VeterinaryField>
        <div className="erp-form-grid">
          <VeterinaryField label="Ítem de inventario">
            <select className="erp-control" value={itemId} onChange={(event) => setItemId(event.target.value)} disabled={saving}>
              <option value="">Selecciona un ítem</option>
              {availableInventory.map(({id, nombre, precio}) => (
                <option key={id} value={id}>{nombre} · {formatMoney(precio)}</option>
              ))}
            </select>
          </VeterinaryField>
          <VeterinaryField label="Cantidad">
            <input className="erp-control" type="number" step="any" value={quantity} disabled={saving}
              onChange={(event) => setQuantity(event.target.value)} />
          </VeterinaryField>
        </div>
        <div className="erp-actions">
          <Button type="button" variant="secondary" icon={Plus} disabled={!itemId || saving} onClick={addItem}>Añadir ítem</Button>
        </div>
        {items.length > 0 && (
          <ul className="veterinary-record-list" role="list">
            {items.map((line) => {
              const item = inventoryById.get(line.itemId);
              const label = item?.nombre ?? "Ítem ya no disponible";
              return (
                <li key={line.itemId} className="veterinary-office__record">
                  <div>
                    <strong>{label}</strong>
                    <div className="erp-secondary-text">
                      {line.cantidad} · {item && `${formatMoney(item.precio)} por unidad`}
                    </div>
                  </div>
                  <Button type="button" variant="secondary" disabled={saving} aria-label={`Quitar ${label}`}
                    onClick={() => setItems((current) => current.filter((row) => row.itemId !== line.itemId))}>Quitar</Button>
                </li>
              );
            })}
          </ul>
        )}
        {clients.length === 0 && <p className="erp-secondary-text">Registra un cliente antes de preparar una venta.</p>}
        {inventory.length === 0 && <p className="erp-secondary-text">Todavía no hay productos o servicios disponibles para vender.</p>}
        {error && <p role="alert">{error}</p>}
        <div className="erp-actions">
          <Button type="submit" loading={saving} disabled={!items.length || !clients.length}>Preparar venta</Button>
        </div>
      </form>
    </section>
  );
}
