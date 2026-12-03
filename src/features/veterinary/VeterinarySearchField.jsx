import React, {useId} from "react";
import {Search} from "lucide-react";
import AppIcon from "../../components/ui/AppIcon";
import "./veterinary-lists.css";

export default function VeterinarySearchField({label, placeholder, fiscalLabel, value, onChange, fiscalSearch}) {
  const hintId = useId();
  return (
    <div>
      <label className="erp-field">
        <span className="erp-field__label">{label}</span>
        <span className="veterinary-search-control">
          <AppIcon icon={Search} />
          <input className="erp-control" type="search" placeholder={placeholder} aria-describedby={hintId}
            value={value} onChange={(event) => onChange(event.target.value)} />
        </span>
      </label>
      <small className="erp-secondary-text" id={hintId}>Para buscar por {fiscalLabel}, ingresa el número completo.</small>
      {fiscalSearch?.loading && <p className="erp-secondary-text" role="status">Buscando por {fiscalLabel}…</p>}
      {fiscalSearch?.error && <p role="alert">No pudimos buscar por {fiscalLabel}. Vuelve a intentarlo.</p>}
    </div>
  );
}
