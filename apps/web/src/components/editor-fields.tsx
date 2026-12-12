import { useId, type Ref } from "react";
import { Field } from "@starterkit/ui/ds";
import { Input } from "@starterkit/ui/ui/input";
import { Select } from "@starterkit/ui/ui/select";

export function TextField({
  label,
  value,
  onChange,
  maxLength,
  note,
  error,
  inputRef,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  maxLength?: number;
  note?: string;
  error?: string;
  inputRef?: Ref<HTMLInputElement>;
}) {
  const id = useId();
  return (
    <Field label={label} id={id} note={note} error={error}>
      <Input ref={inputRef} id={id} value={value} maxLength={maxLength} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
}

export function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (v: T) => void;
}) {
  const id = useId();
  return (
    <Field label={label} id={id}>
      <Select id={id} value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map(([key, name]) => (
          <option key={key} value={key}>
            {name}
          </option>
        ))}
      </Select>
    </Field>
  );
}
