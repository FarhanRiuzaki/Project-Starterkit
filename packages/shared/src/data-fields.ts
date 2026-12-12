/** A named field that a data source makes available to an editor. */
export type DataField = {
  key: string;
  label: string;
  type: "text" | "number" | "date" | "boolean";
  sensitive: boolean;
  currencyField?: string;
  /** Exact money arrives as a string. The provider declares the currency and its minor-unit scale. */
  money?: { currency: string; exponent: number };
};

export type DataValue = string | number | boolean | null;
