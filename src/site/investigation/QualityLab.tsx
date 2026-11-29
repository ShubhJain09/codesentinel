import { useEffect, useState } from 'react';
import type { QualityMode, Tier } from './quality';

export type QualityDiagnostic = {
  mode: QualityMode;
  profile: Tier;
  asset: Tier | undefined;
  pending: Tier | undefined;
  dpr: number;
  frameMs: number | undefined;
  submitMs: number | undefined;
  gpuMs: number | undefined;
  draws: number;
  triangles: number;
  frames: number;
  transferBytes: number | undefined;
  assetBytes: number | undefined;
  transferMs: number | undefined;
  decodeMs: number | undefined;
  readyMs: number | undefined;
  textureFormats: number[] | undefined;
  clips: { name: string; duration: number }[] | undefined;
  estimatedBytes: { geometry: number; textures: number } | undefined;
  timeline: number;
  geometries: number;
  textures: number;
  events: string[];
};
export type QualityHandle = {
  setQuality: (mode: QualityMode) => void;
  diagnostics: () => QualityDiagnostic;
};

export function QualityLab({ setQuality, diagnostics }: QualityHandle) {
  const [snapshot, setSnapshot] = useState(diagnostics);
  useEffect(() => {
    setSnapshot(diagnostics());
    const id = window.setInterval(() => setSnapshot(diagnostics()), 500);
    return () => clearInterval(id);
  }, [diagnostics]);
  const { mode, profile, asset, pending, dpr, frameMs, submitMs, gpuMs, draws, triangles, assetBytes, transferBytes,
    transferMs, decodeMs, readyMs, estimatedBytes, events } = snapshot;
  const ms = (value: number | undefined) => value === undefined ? '—' : value.toFixed(1) + ' ms';
  const mb = (value: number | undefined) => value === undefined ? '—' : (value / 1_000_000).toFixed(2) + ' MB';
  return (
    <details data-quality={JSON.stringify(snapshot)} style={{ position: 'fixed', bottom: '1rem', right: '1rem', maxWidth: 'min(320px, calc(100vw - 2rem))',
      zIndex: 20, color: '#F0EFED', background: '#151B20', padding: '0.55rem 0.75rem', border: '1px solid #54646f',
      borderRadius: '0.35rem', fontSize: '0.8rem', fontVariantNumeric: 'tabular-nums' }}>
      <summary style={{ cursor: 'pointer' }}>3D quality lab</summary>
      <label style={{ display: 'block', marginTop: '0.5rem' }}>Quality{' '}
        <select value={mode} onChange={event => {
          setQuality(event.target.value as QualityMode);
          setSnapshot(diagnostics());
        }}>
          <option value="auto">Auto</option>
          <option value="ultra">Ultra</option>
          <option value="balanced">Balanced</option>
          <option value="efficient">Efficient</option>
        </select>
      </label>
      <div style={{ marginTop: '0.5rem' }}>
        <div>{profile} rendering · {asset ?? 'waiting'} asset{pending ? ' · loading ' + pending : ''}</div>
        <div>{dpr.toFixed(2)}× DPR · {frameMs ? (1_000 / frameMs).toFixed(0) + ' submitted FPS' : 'still'}</div>
        <div>Frame {ms(frameMs)} · CPU submit {ms(submitMs)} · GPU {ms(gpuMs)}</div>
        <div>{draws.toLocaleString()} draws · {triangles.toLocaleString()} submitted triangles</div>
        <div>GLB {mb(assetBytes)} · transfer {mb(transferBytes)}</div>
        <div>Fetch {ms(transferMs)} · parse {ms(decodeMs)} · ready {ms(readyMs)}</div>
        <div>Character buffers {mb(estimatedBytes?.geometry)} · mips {mb(estimatedBytes?.textures)}</div>
        {events.slice(-3).map((event, index) => <div key={index}>{event}</div>)}
      </div>
    </details>
  );
}
