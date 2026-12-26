"use client";

import { useState, type InputHTMLAttributes } from "react";
import { Icon } from "./Icons";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & {
  /** The field's name as people and screen readers should hear it, e.g. "Contraseña". */
  label: string;
};

/**
 * Password field with an eye button to show what is being typed.
 * The input keeps `label` as its accessible name, so the button's own text
 * never leaks into it. The button does not take focus away from the field.
 */
export default function PasswordInput({ label, className, ...props }: Props) {
  const [visible, setVisible] = useState(false);
  return (
    <span className={`password-field ${className || ""}`.trim()}>
      <input {...props} aria-label={label} type={visible ? "text" : "password"} />
      <button
        type="button"
        className="password-toggle"
        aria-pressed={visible}
        title={visible ? "Ocultar" : "Mostrar"}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setVisible((value) => !value)}
      >
        <Icon name={visible ? "eyeOff" : "eye"} />
        <span className="sr-only">{visible ? "Ocultar" : "Mostrar"}: {label}</span>
      </button>
    </span>
  );
}
