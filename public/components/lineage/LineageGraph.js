/**
 * Interactive 4-Column SVG Data Lineage Graph component.
 * Columns:
 *   1. Where data is collected?
 *   2. Why is data used?
 *   3. Where is data stored? (multi-tier banking pipeline)
 *   4. Who receives the data?
 */

import { esc } from '../ui.js';
import { computeNodeTrace } from '../../services/lineageService.js';

const COL_HEADERS = [
  '1. Where data is collected?',
  '2. Why is data used?',
  '3. Where is data stored?',
  '4. Who receives the data?',
];

const NODE_W = 172;
const NODE_H = 50;
const ROW_GAP = 66;
const TOP_PAD = 42;

export function renderLineageGraph({
  graphData,
  selection,
  viewMode = 'four_col',
  traceDirection = 'both',
  granularity = 'system',
}) {
  const nodes =
    viewMode === 'system_only'
      ? graphData.nodes.filter((n) => n.nodeType !== 'activity')
      : graphData.nodes;

  // Build effective edges for rendering
  let edges = [];
  if (viewMode === 'system_only') {
    // Direct system-to-system edges from rawFlows
    edges = graphData.rawFlows.map((f) => ({
      id: f.id,
      flowId: f.id,
      from: f.sourceSystemId,
      to: f.destinationSystemId,
      kind: f.classification === 'External' ? 'external_transfer' : 'system_transfer',
      flow: {
        ...f,
        sourceName: graphData.nodes.find((n) => n.id === f.sourceSystemId)?.label || f.sourceSystemId,
        destinationName: graphData.nodes.find((n) => n.id === f.destinationSystemId)?.label || f.destinationSystemId,
        approvedPurpose: Boolean(f.purpose && f.legalBasis !== 'none'),
        consentCovered: !f.consentRequired || graphData.edges.some((e) => e.flowId === f.id && e.flow?.consentCovered),
      },
    }));
  } else {
    edges = graphData.edges;
  }

  // Group nodes into visual x-lanes
  // Col 0 -> x=16
  // Col 1 -> x=228 (omitted in system_only)
  // Col 2 tiers 0..3 -> x=446, 650, 854, 1058 (shifted left in system_only)
  // Col 3 -> x=1266
  const xMap =
    viewMode === 'system_only'
      ? {
          col0: 16,
          col2: [240, 460, 680, 900],
          col3: 1120,
          viewWidth: 1310,
          headerX: [16, null, 240, 1120],
        }
      : {
          col0: 16,
          col1: 222,
          col2: [436, 636, 836, 1036],
          col3: 1244,
          viewWidth: 1432,
          headerX: [16, 222, 436, 1244],
        };

  const lanes = new Map();
  const assignLane = (key, node) => {
    if (!lanes.has(key)) lanes.set(key, []);
    lanes.get(key).push(node);
  };

  nodes.forEach((n) => {
    if (n.column === 0) assignLane(`c0`, n);
    else if (n.column === 1) assignLane(`c1`, n);
    else if (n.column === 2) assignLane(`c2_t${Math.min(3, Math.max(0, n.tier || 0))}`, n);
    else assignLane(`c3`, n);
  });

  const maxRows = Math.max(1, ...[...lanes.values()].map((arr) => arr.length));
  const H = Math.max(360, maxRows * ROW_GAP + TOP_PAD + 24);
  const pos = {};

  lanes.forEach((arr, key) => {
    let x = xMap.col0;
    if (key === 'c1') x = xMap.col1;
    else if (key.startsWith('c2_t')) x = xMap.col2[Number(key.slice(4))];
    else if (key === 'c3') x = xMap.col3;

    const totalH = arr.length * ROW_GAP;
    const startY = TOP_PAD + (H - TOP_PAD - totalH) / 2;
    arr.forEach((n, idx) => {
      pos[n.id] = { x, y: startY + idx * ROW_GAP + (ROW_GAP - NODE_H) / 2 };
    });
  });

  // Compute selection highlight set
  let highlightNodes = null;
  let highlightEdges = null;

  if (selection?.type === 'node') {
    const trace = computeNodeTrace(edges, selection.id);
    const activeSet = new Set([selection.id]);
    if (traceDirection === 'upstream' || traceDirection === 'both') {
      trace.upstream.forEach((id) => activeSet.add(id));
    }
    if (traceDirection === 'downstream' || traceDirection === 'both') {
      trace.downstream.forEach((id) => activeSet.add(id));
    }
    highlightNodes = activeSet;
    highlightEdges = new Set(
      edges
        .filter((e) => {
          if (traceDirection === 'upstream') {
            return (trace.upstream.includes(e.from) || e.from === selection.id) &&
              (trace.upstream.includes(e.to) || e.to === selection.id) &&
              e.to !== undefined;
          }
          if (traceDirection === 'downstream') {
            return (trace.downstream.includes(e.from) || e.from === selection.id) &&
              (trace.downstream.includes(e.to) || e.to === selection.id);
          }
          return activeSet.has(e.from) && activeSet.has(e.to);
        })
        .map((e) => e.id)
    );
  } else if (selection?.type === 'flow') {
    const matching = edges.filter((e) => e.flowId === selection.flowId);
    highlightNodes = new Set(matching.flatMap((e) => [e.from, e.to]));
    highlightEdges = new Set(matching.map((e) => e.id));
  } else if (selection?.type === 'finding') {
    const fnd = graphData.findings.find((f) => f.id === selection.findingId);
    if (fnd) {
      highlightNodes = new Set(fnd.nodeIds || []);
      highlightEdges = new Set(
        edges
          .filter(
            (e) =>
              (fnd.flowId && e.flowId === fnd.flowId) ||
              (highlightNodes.has(e.from) && highlightNodes.has(e.to))
          )
          .map((e) => e.id)
      );
    }
  }

  // Column background bands
  const bands =
    viewMode === 'system_only'
      ? [
          { x: 6, w: 196, label: COL_HEADERS[0] },
          { x: 226, w: 862, label: COL_HEADERS[2] },
          { x: 1106, w: 196, label: COL_HEADERS[3] },
        ]
      : [
          { x: 6, w: 194, label: COL_HEADERS[0] },
          { x: 210, w: 196, label: COL_HEADERS[1] },
          { x: 422, w: 800, label: COL_HEADERS[2] },
          { x: 1232, w: 194, label: COL_HEADERS[3] },
        ];

  const bandSvg = bands
    .map(
      (b) => `
      <rect x="${b.x}" y="4" width="${b.w}" height="${H - 8}" rx="10" fill="var(--bg)" fill-opacity="0.45" stroke="var(--line)" stroke-dasharray="3 3"/>
      <text x="${b.x + 10}" y="22" fill="var(--mute)" font-size="11.5" font-weight="500">${esc(b.label)}</text>
    `
    )
    .join('');

  const edgeStroke = (e) => {
    const f = e.flow;
    if (!f) return 'var(--mute)';
    if (!f.approvedPurpose || f.legalBasis === 'none') return 'var(--bad)';
    if (f.verificationStatus !== 'Verified') return 'var(--warn)';
    if (f.legalBasis === 'consent') return 'var(--accent)';
    return 'var(--mute)';
  };

  const edgeSvg = edges
    .map((e) => {
      const a = pos[e.from];
      const b = pos[e.to];
      if (!a || !b) return '';

      const x1 = a.x + NODE_W;
      const y1 = a.y + NODE_H / 2;
      const x2 = b.x;
      const y2 = b.y + NODE_H / 2;
      const dx = Math.max(36, Math.abs(x2 - x1) * 0.45);
      const d =
        x2 >= x1
          ? `M${x1} ${y1} C${x1 + dx} ${y1} ${x2 - dx} ${y2} ${x2} ${y2}`
          : `M${a.x + NODE_W / 2} ${a.y + NODE_H} C${a.x + NODE_W / 2} ${a.y + NODE_H + 36} ${b.x + NODE_W / 2} ${b.y + NODE_H + 36} ${b.x + NODE_W / 2} ${b.y + NODE_H}`;

      const isGovLink = e.kind === 'governance_link';
      const isHighlighted = highlightEdges ? highlightEdges.has(e.id) : false;
      const opacity = highlightEdges ? (isHighlighted ? 0.98 : 0.1) : isGovLink ? 0.35 : 0.78;
      const f = e.flow || {};
      const width = isGovLink ? 1.3 : 1.5 + 0.35 * Math.min(5, (f.dataFields || []).length);
      const dashed = isGovLink || (f.consentRequired && !f.consentCovered) ? 'stroke-dasharray="5 4"' : '';
      const col = edgeStroke(e);

      let edgeLabel = '';
      if (!isGovLink && granularity === 'dataset' && f.sourceDataset && f.destinationDataset) {
        edgeLabel = `${f.sourceDataset} → ${f.destinationDataset}`;
      } else if (!isGovLink && granularity === 'field') {
        if (f.fieldMappings?.length) {
          edgeLabel = f.fieldMappings.slice(0, 2).map((m) => `${m.sourceField}→${m.destinationField}`).join(', ');
        } else if (f.dataFields?.length) {
          edgeLabel = f.dataFields.slice(0, 3).join(', ');
        }
      }
      const midX = (x1 + x2) / 2;
      const midY = (y1 + y2) / 2;

      return `
        <g class="lge" opacity="${opacity}">
          <path d="${d}" fill="none" stroke="${col}" stroke-width="${width}" ${dashed} marker-end="url(#lg-arrow-${col.includes('bad') ? 'bad' : col.includes('warn') ? 'warn' : col.includes('accent') ? 'acc' : 'mute'})"/>
          ${
            edgeLabel
              ? `<rect x="${midX - Math.min(115, edgeLabel.length * 3.1)}" y="${midY - 9}" width="${Math.min(230, edgeLabel.length * 6.2)}" height="16" rx="4" fill="var(--panel)" stroke="var(--line)" stroke-width="0.8"/>
                 <text x="${midX}" y="${midY + 2}" text-anchor="middle" fill="var(--ink)" font-size="9.5">${esc(edgeLabel.length > 36 ? edgeLabel.slice(0, 35) + '…' : edgeLabel)}</text>`
              : ''
          }
          <path d="${d}" fill="none" stroke="transparent" stroke-width="14" data-lgedge="${esc(e.flowId)}" style="cursor:pointer">
            <title>${esc(f.sourceName || e.from)} → ${esc(f.destinationName || e.to)} (${esc(f.verificationStatus || '')})</title>
          </path>
        </g>
      `;
    })
    .join('');

  const nodeFindingCount = (nodeId) => {
    const matches = graphData.findings.filter((f) => (f.nodeIds || []).includes(nodeId));
    if (!matches.length) return null;
    const sev = matches.some((m) => m.level === 'danger')
      ? 'bad'
      : matches.some((m) => m.level === 'warn')
        ? 'warn'
        : 'accent';
    return { count: matches.length, sev };
  };

  const nodeSvg = nodes
    .map((n) => {
      const p = pos[n.id];
      if (!p) return '';
      const isSel = selection?.type === 'node' && selection.id === n.id;
      const op = highlightNodes ? (highlightNodes.has(n.id) ? 1 : 0.16) : 1;

      let fill = 'var(--panel)';
      let stroke = 'var(--line)';
      let titleColor = 'var(--ink)';

      if (n.nodeType === 'collection') {
        fill = 'var(--ok-bg)';
        stroke = 'var(--ok)';
      } else if (n.nodeType === 'activity') {
        fill = 'var(--accent-bg)';
        stroke = n.activity?.status === 'Draft' ? 'var(--warn)' : 'var(--accent)';
        titleColor = 'var(--accent)';
      } else if (n.nodeType === 'vendor') {
        fill = 'var(--panel)';
        stroke =
          n.vendor?.risk === 'high'
            ? 'var(--bad)'
            : n.vendor?.risk === 'medium'
              ? 'var(--warn)'
              : 'var(--ok)';
      } else {
        fill = 'var(--chip)';
        stroke = n.asset?.discoveryStatus === 'Pending Sync' ? 'var(--warn)' : 'var(--line)';
      }

      const badge = nodeFindingCount(n.id);
      const labelShort = n.label.length > 22 ? n.label.slice(0, 21) + '…' : n.label;
      let subText = n.sublabel;
      if (granularity === 'dataset' && n.asset?.datasets?.length) {
        subText = `Datasets: ${n.asset.datasets.join(', ')}`;
      } else if (granularity === 'field' && n.asset?.fields?.length) {
        subText = `Fields: ${n.asset.fields.slice(0, 4).join(', ')}`;
      }
      const subShort = subText.length > 26 ? subText.slice(0, 25) + '…' : subText;

      return `
        <g class="lgn" data-lgnode="${esc(n.id)}" tabindex="0" role="button" aria-label="${esc(n.label)}" opacity="${op}" transform="translate(${p.x} ${p.y})">
          <rect width="${NODE_W}" height="${NODE_H}" rx="9" fill="${fill}" stroke="${isSel ? 'var(--accent)' : stroke}" stroke-width="${isSel ? 2.6 : 1.4}"/>
          <text x="11" y="20" fill="${titleColor}" font-size="12.5" font-weight="500">${esc(labelShort)}</text>
          <text x="11" y="37" fill="var(--mute)" font-size="10.5">${esc(subShort)}</text>
          ${
            badge
              ? `<circle cx="${NODE_W - 4}" cy="5" r="8.5" fill="var(--${badge.sev})"/>
                 <text x="${NODE_W - 4}" y="5" text-anchor="middle" dominant-baseline="central" fill="#fff" font-size="10" font-weight="500">${badge.count}</text>`
              : ''
          }
        </g>
      `;
    })
    .join('');

  const defs = `
    <defs>
      ${[
        ['acc', 'var(--accent)'],
        ['mute', 'var(--mute)'],
        ['warn', 'var(--warn)'],
        ['bad', 'var(--bad)'],
      ]
        .map(
          ([k, col]) =>
            `<marker id="lg-arrow-${k}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="${col}"/>
            </marker>`
        )
        .join('')}
    </defs>
  `;

  return `
    <svg id="lgsvg" viewBox="0 0 ${xMap.viewWidth} ${H}" style="width:100%;min-width:980px;display:block" role="group" aria-label="Interactive 4-column banking data lineage graph">
      ${defs}
      ${bandSvg}
      ${edgeSvg}
      ${nodeSvg}
      ${
        nodes.length === 0
          ? `<text x="${xMap.viewWidth / 2}" y="${H / 2}" text-anchor="middle" fill="var(--mute)" font-size="14">No data in workspace. Import JSON/CSV in "Import &amp; Mock Mode" or enable Mock Data.</text>`
          : ''
      }
    </svg>
  `;
}
