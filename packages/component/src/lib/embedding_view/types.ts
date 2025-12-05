// Copyright (c) 2025 Apple Inc. Licensed under MIT License.

export type DataPointID = string | number | bigint;

export interface DataPoint {
  x: number;
  y: number;
  category?: number;
  text?: string;
  identifier?: DataPointID;
  fields?: Record<string, any>;
}

export type DataField = string | { sql: string };

export interface Cache {
  get: (key: string) => Promise<any | null>;
  set: (key: string, value: any) => Promise<void>;
}

export interface Label {
  /** X coordinate. */
  x: number;
  /** Y coordinate. */
  y: number;
  /** Label text, use "\n" for a new line. */
  text: string;
  /** Label level. The label will be shown around 2^level zoom factor. */
  level?: number | null;
  /** Placement priority. */
  priority?: number | null;
}

export interface ExampleMarker {
  /** Cluster center X coordinate. */
  x: number;
  /** Cluster center Y coordinate. */
  y: number;
  /** Sum of density in the cluster (used for priority). */
  sumDensity: number;
  /** Bandwidth used to generate this cluster (affects LoD level). */
  bandwidth: number;
  /** Representative examples from this cluster. */
  examples: DataPoint[];
  /** Visibility scale range for level-of-detail. */
  placement: { minScale: number; maxScale: number } | null;
}

export interface OverlayProxy {
  location: (x: number, y: number) => { x: number; y: number };
  width: number;
  height: number;
}

type CustomComponentClass<N, P> = new (node: N, props: P) => { update?: (props: P) => void; destroy?: () => void };

export type CustomComponent<N, P> =
  | {
      class: CustomComponentClass<N, P & any>;
      props?: Record<string, any>;
    }
  | CustomComponentClass<N, P>;
