// Copyright (c) 2025 Apple Inc. Licensed under MIT License.

/**
 * Example Markers Module
 *
 * This module implements level-of-detail (LoD) markers for embedding visualizations.
 * Markers show representative examples at density peaks, with different detail levels
 * appearing at different zoom levels.
 *
 * Key behaviors:
 * - Coarse markers (high bandwidth clusters) appear when zoomed out
 * - Fine markers (low bandwidth clusters) appear when zoomed in
 * - Coarse markers PERSIST when zooming in - fine markers fill gaps between them
 * - Markers fade in/out smoothly at zoom boundaries
 * - Overlapping markers are filtered out via distance-based collision detection
 */

import type { Rectangle } from "../utils.js";
import type { DataPoint, ExampleMarker } from "./types.js";

// ============================================================================
// Constants
// ============================================================================

/** Marker size in pixels for collision detection */
const DEFAULT_MARKER_SIZE = { width: 140, height: 140 };

/** Number of scale checkpoints for collision detection */
const SCALE_CHECK_POINTS = 10;

/** Zoom multiplier between LoD levels (3x means each level starts at 3x more zoom) */
const ZOOM_PER_LEVEL = 3.0;

/** Fade zone multiplier for smooth transitions (1.33x = ~33% zoom fade) */
export const FADE_MULTIPLIER = 1.33;

// ============================================================================
// Types
// ============================================================================

/** Marker with layout metadata (used during layout computation) */
export interface ExampleMarkerWithLayout extends ExampleMarker {
  /** Priority for layout (higher = placed first, wins collisions) */
  priority: number;
  /** Minimum scale for visibility */
  minScale: number | null;
  /** Maximum scale for visibility */
  maxScale: number | null;
}

/** Input cluster data before processing */
export interface ClusterInput {
  x: number;
  y: number;
  sumDensity: number;
  bandwidth: number;
  examples: DataPoint[];
  rects: Rectangle[];
}

// ============================================================================
// Public API
// ============================================================================

/**
 * Compute marker opacity based on current zoom scale.
 * Returns 0-1 with smooth fade at boundaries.
 */
export function computeMarkerOpacity(
  scale: number,
  minScale: number,
  maxScale: number,
  fadeMultiplier: number = FADE_MULTIPLIER,
): number {
  const scaleLog = Math.log(scale);
  const minLog = Math.log(minScale);
  const maxLog = Math.log(maxScale);
  const fadeWidth = Math.log(fadeMultiplier);

  // Outside fade zone
  if (scaleLog < minLog - fadeWidth || scaleLog > maxLog + fadeWidth) return 0;
  // Inside visible zone
  if (scaleLog >= minLog && scaleLog <= maxLog) return 1;
  // Fading in (approaching minScale from below)
  if (scaleLog < minLog) return Math.max(0, (scaleLog - (minLog - fadeWidth)) / fadeWidth);
  // Fading out (leaving maxScale from above)
  return Math.max(0, (maxLog + fadeWidth - scaleLog) / fadeWidth);
}

/**
 * Assign visibility scale ranges to markers based on their bandwidth level.
 *
 * Higher bandwidth = coarser clusters = visible at lower zoom (more zoomed out).
 * Coarse markers persist when zooming in; fine markers fill in the gaps.
 */
export function computeMarkerScaleRanges(markers: ClusterInput[], normalScale: number): ExampleMarkerWithLayout[] {
  if (markers.length === 0) return [];

  // Get unique bandwidths sorted high to low (coarse to fine)
  const uniqueBandwidths = [...new Set(markers.map((m) => m.bandwidth))].sort((a, b) => b - a);
  const numLevels = uniqueBandwidths.length;

  // Map bandwidth to level index (0 = coarsest)
  const bandwidthToLevel = new Map<number, number>();
  uniqueBandwidths.forEach((bw, i) => bandwidthToLevel.set(bw, i));

  // All markers persist to max zoom
  const maxZoomScale = normalScale * 100;

  return markers.map((marker) => {
    const level = bandwidthToLevel.get(marker.bandwidth) ?? 0;

    // Compute when this level starts appearing
    // Level 0 (coarsest) starts earliest, level N-1 (finest) starts latest
    const levelStartScale =
      (normalScale * Math.pow(ZOOM_PER_LEVEL, level - (numLevels - 1) / 2)) / Math.sqrt(ZOOM_PER_LEVEL);

    return {
      x: marker.x,
      y: marker.y,
      sumDensity: marker.sumDensity,
      bandwidth: marker.bandwidth,
      examples: marker.examples,
      placement: null,
      // Coarser markers get higher priority (placed first, win collisions)
      priority: marker.sumDensity + (numLevels - level) * 1000,
      minScale: levelStartScale,
      maxScale: maxZoomScale,
    };
  });
}

/**
 * Filter markers to remove overlaps using distance-based collision detection.
 *
 * Higher priority markers are placed first and block lower priority markers
 * from occupying the same space at any shared zoom level.
 */
export function layoutExampleMarkers(
  markers: ExampleMarkerWithLayout[],
  normalScale: number,
  markerSize = DEFAULT_MARKER_SIZE,
): ExampleMarker[] {
  if (markers.length === 0) return [];

  // Sort by priority (highest first)
  const sorted = [...markers].sort((a, b) => b.priority - a.priority);

  // Scale range for collision checking
  const minScaleLog = Math.log(normalScale * 0.1);
  const maxScaleLog = Math.log(normalScale * 10);

  // Track occupied positions at each scale checkpoint
  const occupiedAtScale: Array<{ x: number; y: number }[]> = Array.from({ length: SCALE_CHECK_POINTS }, () => []);

  const result: ExampleMarker[] = [];

  for (const marker of sorted) {
    const markerMinScale = marker.minScale ?? normalScale * 0.1;
    const markerMaxScale = marker.maxScale ?? normalScale * 10;

    let canPlace = true;

    // Check collision at each scale where this marker is visible
    for (let i = 0; i < SCALE_CHECK_POINTS && canPlace; i++) {
      const scale = Math.exp(minScaleLog + (i / (SCALE_CHECK_POINTS - 1)) * (maxScaleLog - minScaleLog));

      if (scale < markerMinScale || scale > markerMaxScale) continue;

      // Minimum distance = marker size in data coordinates at this scale
      const minDist = markerSize.width / scale;

      for (const placed of occupiedAtScale[i]) {
        const dx = marker.x - placed.x;
        const dy = marker.y - placed.y;
        if (Math.sqrt(dx * dx + dy * dy) < minDist) {
          canPlace = false;
          break;
        }
      }
    }

    if (canPlace) {
      // Register this marker at all scales where it's visible
      for (let i = 0; i < SCALE_CHECK_POINTS; i++) {
        const scale = Math.exp(minScaleLog + (i / (SCALE_CHECK_POINTS - 1)) * (maxScaleLog - minScaleLog));
        if (scale >= markerMinScale && scale <= markerMaxScale) {
          occupiedAtScale[i].push({ x: marker.x, y: marker.y });
        }
      }

      result.push({
        x: marker.x,
        y: marker.y,
        sumDensity: marker.sumDensity,
        bandwidth: marker.bandwidth,
        examples: marker.examples,
        placement: { minScale: markerMinScale, maxScale: markerMaxScale },
      });
    }
  }

  return result;
}
