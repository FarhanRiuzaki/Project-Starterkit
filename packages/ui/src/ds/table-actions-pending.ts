"use client";

import { createContext } from "react";

/** Also reaches portalled row-menu items, without importing the table into menu-only screens. */
export const TableActionsPending = createContext(false);
