import React from "react";
import Button from "../../components/ui/Button";
import "./veterinary-lists.css";

export default function VeterinaryStatusFilters({label, options, value, onChange}) {
  return (
    <div className="veterinary-status-filters" role="group" aria-label={label}>
      {options.map(([status, text]) => (
        <Button key={status} type="button" variant={value === status ? "primary" : "secondary"}
          aria-pressed={value === status} onClick={() => onChange(status)}>
          {text}
        </Button>
      ))}
    </div>
  );
}
