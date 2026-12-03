import React from "react";
import {ChevronLeft, ChevronRight} from "lucide-react";
import Button from "../../../components/ui/Button";

function moveMonth(start, offset) {
  const next = new Date(start);
  next.setUTCMonth(next.getUTCMonth() + offset);
  return next.toISOString().slice(0, 7);
}

export default function VeterinaryAgendaCalendar({month, today, selectedDay, locale, onMonthChange, onDayChange,
  minDate, disabled = false}) {
  const start = new Date(month + "-01T00:00:00Z");
  const end = new Date(start);
  end.setUTCMonth(start.getUTCMonth() + 1, 0);
  const firstWeekday = (start.getUTCDay() + 6) % 7;
  const calendarDate = (day) => Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), day);
  const monthLabel = new Intl.DateTimeFormat(locale, {month: "long", year: "numeric", timeZone: "UTC"}).format(start);
  const weekdayFormat = new Intl.DateTimeFormat(locale, {weekday: "short", timeZone: "UTC"});
  const dayFormat = new Intl.DateTimeFormat(locale, {dateStyle: "full", timeZone: "UTC"});

  return (
    <section className="veterinary-agenda-calendar" aria-label="Calendario de citas">
      <div className="veterinary-agenda-calendar__navigation">
        <Button type="button" variant="secondary" icon={ChevronLeft} aria-label="Mes anterior"
          disabled={disabled || Boolean(minDate && month <= minDate.slice(0, 7))}
          onClick={() => onMonthChange(moveMonth(start, -1))} />
        <strong aria-live="polite">{monthLabel}</strong>
        <Button type="button" variant="secondary" icon={ChevronRight} aria-label="Mes siguiente" disabled={disabled}
          onClick={() => onMonthChange(moveMonth(start, 1))} />
      </div>
      <div className="veterinary-agenda-calendar__days">
        {Array.from({length: 7}, (_, index) => (
          <span key={index} className="erp-secondary-text" aria-hidden="true">
            {weekdayFormat.format(calendarDate(1 - firstWeekday + index))}
          </span>
        ))}
        {Array.from({length: firstWeekday}, (_, index) => <span key={"blank-" + index} aria-hidden="true" />)}
        {Array.from({length: end.getUTCDate()}, (_, index) => {
          const day = index + 1;
          const value = month + "-" + String(day).padStart(2, "0");
          const isSelected = value === selectedDay;
          return (
            <Button key={value} type="button"
              variant={isSelected ? "primary" : "secondary"} aria-pressed={isSelected}
              disabled={disabled || Boolean(minDate && value < minDate)}
              aria-current={value === today ? "date" : undefined}
              aria-label={dayFormat.format(calendarDate(day))}
              onClick={() => onDayChange(value)}>
              {day}
            </Button>
          );
        })}
      </div>
    </section>
  );
}
