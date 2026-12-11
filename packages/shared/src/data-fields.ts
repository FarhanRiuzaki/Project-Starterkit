/** A named field that a data source makes available to an editor. */
export type DataField = {
  key: string;
  label: string;
  type: "text" | "number" | "date" | "boolean";
  sensitive: boolean;
  currencyField?: string;
};

export type DataValue = string | number | boolean | null;
