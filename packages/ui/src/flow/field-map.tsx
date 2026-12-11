"use client";

import { lazy, Suspense } from "react";
import { MappingList } from "../ds/mapping-list";
import { Notice } from "../ds/notice";
import { isChunkError } from "../lib/chunk-error";
import type { FieldMapProps } from "../lib/field-map";

function UnavailableCanvas(props: FieldMapProps) {
  return <div className="grid gap-list"><Notice tone="warn" live>The canvas couldn&apos;t load. Use the mapping list below.</Notice>
    <MappingList {...props} /></div>;
}

const Canvas = lazy(() => import("./field-map-canvas").catch((error: unknown) => {
  if (!isChunkError(error)) throw error;
  return { default: UnavailableCanvas };
}));

export function FieldMap(props: FieldMapProps) {
  return <Suspense fallback={<Notice tone="progress" live>Loading mapping canvas…</Notice>}><Canvas {...props} /></Suspense>;
}
