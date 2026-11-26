import React from 'react';

/**
 * One pill switch.
 *
 * The checkbox is only the state holder: it stays in the DOM for
 * accessibility but is not painted, and the switch colours itself from the
 * `:checked` state. That way the control can never show up as two buttons
 * (a tick box next to the pill).
 */
export default function ToggleSwitch({ checked, onChange, label, id, disabled = false }) {
  return (
    <label className="toggle-switch" htmlFor={id}>
      <input
        id={id}
        type="checkbox"
        checked={Boolean(checked)}
        onChange={(event) => onChange(event.target.checked)}
        disabled={disabled}
      />
      <span className="toggle-track">
        <span className="toggle-thumb" />
      </span>
      {label ? <span className="toggle-label">{label}</span> : null}
    </label>
  );
}
