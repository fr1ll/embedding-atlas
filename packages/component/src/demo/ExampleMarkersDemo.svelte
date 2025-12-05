<!-- Copyright (c) 2025 Apple Inc. Licensed under MIT License. -->
<script lang="ts">
  import { coordinator, wasmConnector } from "@uwdata/mosaic-core";
  import * as vg from "@uwdata/vgplot";

  import EmbeddingViewMosaic from "../lib/embedding_view/EmbeddingViewMosaic.svelte";
  import type { ExampleMarker } from "../lib/embedding_view/types.js";

  let datasetType: "images" | "text" = $state("images");
  let mode: "points" | "density" = $state("density");
  let colorScheme: "light" | "dark" = $state("light");
  let exampleMarkersEnabled: boolean = $state(true);
  let exampleMarkersCount: number = $state(1);
  let ready = $state(false);
  let loadingStatus = $state("");
  let pointCount = $state(0);

  let vgPlotContainer: HTMLDivElement;
  let brush: any = $state.raw(null);

  const tooltip = vg.Selection.single({ empty: true });
  const selection = vg.Selection.single({ empty: true });

  let viewportState: any | null = $state.raw(null);
  let db: any = null;

  let initDatabase = (async () => {
    const wasm = await wasmConnector();
    coordinator().databaseConnector(wasm);
    return await wasm.getDuckDB();
  })();

  async function loadImageDataset(duckdb: any) {
    loadingStatus = "Loading image dataset with t-SNE coordinates...";

    const response = await fetch('datasets/1200-imgs-test-2d.parquet');
    const buffer = await response.arrayBuffer();
    await duckdb.registerFileBuffer('data.parquet', new Uint8Array(buffer));

    await coordinator().exec(`
      CREATE TABLE data_table AS
      SELECT
        uuid as id,
        x::FLOAT as x,
        y::FLOAT as y,
        image_filename as text,
        '/images/' || image_filename as image_url,
        weather,
        quality,
        source
      FROM read_parquet('data.parquet')
    `);
  }

  async function loadTextDataset(duckdb: any) {
    loadingStatus = "Generating text dataset...";

    // Generate synthetic text dataset with clusters
    const categories = [
      { name: "Technology", words: ["software", "computer", "algorithm", "data", "network", "system", "code", "digital", "cloud", "AI"] },
      { name: "Nature", words: ["forest", "ocean", "mountain", "river", "wildlife", "ecosystem", "climate", "weather", "plants", "animals"] },
      { name: "Food", words: ["recipe", "cooking", "ingredients", "cuisine", "restaurant", "flavor", "nutrition", "organic", "fresh", "delicious"] },
      { name: "Sports", words: ["football", "basketball", "tennis", "swimming", "running", "competition", "athlete", "training", "championship", "team"] },
      { name: "Music", words: ["melody", "rhythm", "concert", "instrument", "song", "album", "artist", "genre", "performance", "harmony"] },
    ];

    const numPoints = 2000;
    const data = [];

    for (let i = 0; i < numPoints; i++) {
      const catIdx = Math.floor(Math.random() * categories.length);
      const cat = categories[catIdx];

      // Generate position in cluster
      const angle = Math.random() * Math.PI * 2;
      const radius = Math.random() * 0.4 + 0.1;
      const clusterX = Math.cos(catIdx * Math.PI * 2 / categories.length) * 3;
      const clusterY = Math.sin(catIdx * Math.PI * 2 / categories.length) * 3;

      // Generate text from category words
      const numWords = Math.floor(Math.random() * 4) + 3;
      const words = [];
      for (let j = 0; j < numWords; j++) {
        words.push(cat.words[Math.floor(Math.random() * cat.words.length)]);
      }
      const text = `${cat.name}: ${words.join(", ")}`;

      data.push({
        id: `text-${i}`,
        x: clusterX + Math.cos(angle) * radius,
        y: clusterY + Math.sin(angle) * radius,
        text: text,
        category: catIdx,
        category_name: cat.name,
      });
    }

    await duckdb.registerFileText("text_data.json", JSON.stringify(data));
    await coordinator().exec(`
      CREATE TABLE data_table AS
      SELECT * FROM read_json_auto('text_data.json')
    `);
  }

  async function initialize() {
    loadingStatus = "Loading DuckDB...";
    db = await initDatabase;
    ready = false;
    viewportState = null;

    vgPlotContainer.replaceChildren();
    coordinator().clear();
    await coordinator().exec(`DROP TABLE IF EXISTS data_table`);

    try {
      if (datasetType === "images") {
        await loadImageDataset(db);
      } else {
        await loadTextDataset(db);
      }

      let r = await coordinator().query("SELECT COUNT(*) AS count FROM data_table");
      pointCount = r.get(0).count;
      loadingStatus = `Loaded ${pointCount} ${datasetType === "images" ? "images" : "text samples"}`;
    } catch (e) {
      console.error("Failed to load dataset:", e);
      loadingStatus = "Failed to load dataset: " + e;
      return;
    }

    brush = vg.Selection.crossfilter();
    ready = true;
  }

  $effect(() => {
    initialize();
  });

  // Re-initialize when dataset type changes
  function switchDataset(type: "images" | "text") {
    if (type !== datasetType) {
      datasetType = type;
      initialize();
    }
  }

  // Custom image marker renderer
  class ImageMarkerRenderer {
    container: HTMLElement;

    constructor(target: HTMLElement, props: { marker: ExampleMarker; colorScheme: "light" | "dark" }) {
      this.container = document.createElement("div");
      this.update(props);
      target.appendChild(this.container);
    }

    update(props: { marker: ExampleMarker; colorScheme: "light" | "dark" }) {
      const { marker, colorScheme } = props;
      const example = marker.examples[0];
      if (!example) return;

      const isDark = colorScheme === "dark";
      const imageUrl = example.fields?.image_url || '';

      this.container.style.cssText = `
        background: ${isDark ? "rgba(30, 41, 59, 0.95)" : "rgba(255, 255, 255, 0.95)"};
        border: 2px solid ${isDark ? "#475569" : "#3b82f6"};
        border-radius: 8px;
        padding: 4px;
        box-shadow: 0 4px 12px rgba(0,0,0,0.25);
        cursor: pointer;
        transition: transform 0.15s ease, box-shadow 0.15s ease;
      `;

      this.container.innerHTML = `
        <img
          src="${imageUrl}"
          alt="${example.text || 'Image'}"
          style="
            width: 80px;
            height: 80px;
            object-fit: cover;
            border-radius: 4px;
            display: block;
          "
          onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';"
        />
        <div style="
          display: none;
          width: 80px;
          height: 80px;
          align-items: center;
          justify-content: center;
          background: ${isDark ? '#1e293b' : '#f1f5f9'};
          color: ${isDark ? '#94a3b8' : '#64748b'};
          font-size: 10px;
          border-radius: 4px;
        ">No image</div>
        ${marker.examples.length > 1 ? `
          <div style="
            position: absolute;
            top: -6px;
            right: -6px;
            background: #3b82f6;
            color: white;
            font-size: 10px;
            font-weight: bold;
            padding: 2px 6px;
            border-radius: 10px;
            box-shadow: 0 1px 3px rgba(0,0,0,0.3);
          ">+${marker.examples.length - 1}</div>
        ` : ''}
      `;

      // Add hover effect
      this.container.onmouseenter = () => {
        this.container.style.transform = 'scale(1.1)';
        this.container.style.boxShadow = '0 6px 20px rgba(0,0,0,0.35)';
        this.container.style.zIndex = '100';
      };
      this.container.onmouseleave = () => {
        this.container.style.transform = 'scale(1)';
        this.container.style.boxShadow = '0 4px 12px rgba(0,0,0,0.25)';
        this.container.style.zIndex = '';
      };
    }

    destroy() {
      this.container.remove();
    }
  }

  // Text marker renderer for text dataset
  class TextMarkerRenderer {
    container: HTMLElement;

    constructor(target: HTMLElement, props: { marker: ExampleMarker; colorScheme: "light" | "dark" }) {
      this.container = document.createElement("div");
      this.update(props);
      target.appendChild(this.container);
    }

    update(props: { marker: ExampleMarker; colorScheme: "light" | "dark" }) {
      const { marker, colorScheme } = props;
      const example = marker.examples[0];
      if (!example) return;

      const isDark = colorScheme === "dark";
      const text = example.text || '';
      const truncated = text.length > 60 ? text.slice(0, 57) + '...' : text;

      this.container.style.cssText = `
        background: ${isDark ? "rgba(30, 41, 59, 0.95)" : "rgba(255, 255, 255, 0.95)"};
        border: 2px solid ${isDark ? "#475569" : "#10b981"};
        border-radius: 8px;
        padding: 8px 10px;
        max-width: 160px;
        box-shadow: 0 4px 12px rgba(0,0,0,0.25);
        cursor: pointer;
        font-size: 11px;
        line-height: 1.4;
        color: ${isDark ? "#e2e8f0" : "#1e293b"};
        transition: transform 0.15s ease, box-shadow 0.15s ease;
      `;

      this.container.innerHTML = `
        <div style="word-wrap: break-word; overflow-wrap: break-word;">${this.escapeHtml(truncated)}</div>
        ${marker.examples.length > 1 ? `
          <div style="
            margin-top: 4px;
            padding-top: 4px;
            border-top: 1px solid ${isDark ? '#475569' : '#e2e8f0'};
            font-size: 10px;
            color: ${isDark ? '#94a3b8' : '#64748b'};
          ">+${marker.examples.length - 1} more</div>
        ` : ''}
      `;

      this.container.onmouseenter = () => {
        this.container.style.transform = 'scale(1.05)';
        this.container.style.boxShadow = '0 6px 20px rgba(0,0,0,0.35)';
        this.container.style.zIndex = '100';
      };
      this.container.onmouseleave = () => {
        this.container.style.transform = 'scale(1)';
        this.container.style.boxShadow = '0 4px 12px rgba(0,0,0,0.25)';
        this.container.style.zIndex = '';
      };
    }

    escapeHtml(text: string): string {
      const div = document.createElement("div");
      div.textContent = text;
      return div.innerHTML;
    }

    destroy() {
      this.container.remove();
    }
  }

  const imageMarker = { class: ImageMarkerRenderer };
  const textMarker = { class: TextMarkerRenderer };

  let customExampleMarker = $derived(datasetType === "images" ? imageMarker : textMarker);
</script>

<div>
  <h2>{datasetType === "images" ? "🖼️" : "📝"} Example Markers (Level-of-Detail) Demo</h2>
  <p style="color: #666; margin-bottom: 16px;">
    Showing <strong>{pointCount}</strong> {datasetType === "images" ? "street view images" : "text samples"}.
    Zoom in/out to see different examples appear at density peaks.
  </p>

  <div style="margin-bottom:8px;display:flex;align-items:center;gap:12px;flex-wrap:wrap">
    <label style="display:flex;align-items:center;gap:4px">
      Dataset:
      <select value={datasetType} onchange={(e) => switchDataset(e.currentTarget.value as "images" | "text")}>
        <option value="images">🖼️ Images (1.2K)</option>
        <option value="text">📝 Text (2K)</option>
      </select>
    </label>

    <label style="display:flex;align-items:center;gap:4px">
      Mode:
      <select bind:value={mode}>
        <option value="points">Points</option>
        <option value="density">Density</option>
      </select>
    </label>

    <label style="display:flex;align-items:center;gap:4px">
      Color Scheme:
      <select bind:value={colorScheme}>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </select>
    </label>

    <label style="display:flex;align-items:center;gap:4px">
      <input type="checkbox" bind:checked={exampleMarkersEnabled} />
      Show Markers
    </label>

    <label style="display:flex;align-items:center;gap:4px">
      Per marker:
      <input type="number" bind:value={exampleMarkersCount} min={1} max={5} style="width:50px" />
    </label>
  </div>

  <div style="display:flex;gap:16px">
    <div>
      {#if ready}
        <div style:border="1px solid #ccc" style:border-radius="8px" style:overflow="hidden">
          <EmbeddingViewMosaic
            config={{
              mode: mode,
              colorScheme: colorScheme,
              exampleMarkersEnabled: exampleMarkersEnabled,
              exampleMarkersCount: exampleMarkersCount,
              exampleMarkersDensityThreshold: 0.01,
            }}
            width={900}
            height={750}
            table="data_table"
            x="x"
            y="y"
            text="text"
            additionalFields={datasetType === "images"
              ? { image_url: "image_url", weather: "weather", quality: "quality" }
              : { category_name: "category_name" }}
            category={datasetType === "text" ? "category" : undefined}
            tooltip={tooltip}
            selection={selection}
            viewportState={viewportState}
            onViewportState={(v) => (viewportState = v)}
            filter={brush}
            customExampleMarker={customExampleMarker}
          />
        </div>
      {/if}
    </div>
    <div style="min-width:320px">
      <h3 style="margin-top:0">Instructions</h3>
      <div style="padding:12px;background:#f5f5f5;border-radius:6px;margin-bottom:16px">
        <ul style="margin:0;padding-left:20px;line-height:1.8">
          <li><strong>Zoom</strong> with scroll wheel</li>
          <li><strong>Pan</strong> by dragging</li>
          <li><strong>Click</strong> markers to select</li>
          <li>Markers fade in/out based on zoom level</li>
        </ul>
      </div>

      <h3>Selected {datasetType === "images" ? "Images" : "Text"}</h3>
      <div bind:this={vgPlotContainer}></div>
    </div>
  </div>

  {#if !ready}
    <div style="padding:40px;text-align:center;color:#666;font-size:16px">
      {loadingStatus}
    </div>
  {/if}
</div>
