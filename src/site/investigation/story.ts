import { getRule } from '../../data/rules';
import { findingsFor, SAMPLE_PR, SAMPLE_SCANS } from '../../lib/store';

export const IDLE_DURATION = 2;
export const TAKE_DURATION = 10;
export const CYCLE_DURATION = IDLE_DURATION + TAKE_DURATION;
export const STILL_TIME = IDLE_DURATION + 7.82;

export const phaseLabels = {
  scanning: 'Scanning',
  investigating: 'Investigating',
  finding: 'Finding',
  suggestion: 'Suggested fix',
} as const;

export function phaseAt(time: number): keyof typeof phaseLabels {
  const take = time - IDLE_DURATION;
  if (take >= 7.42 && take < 9.36) return 'suggestion';
  if (take >= 6.19 && take < 7.42) return 'finding';
  if (take >= 3.55 && take < 6.19) return 'investigating';
  return 'scanning';
}

export function poseAt(time: number) {
  return time < IDLE_DURATION
    ? { clip: 'idle' as const, time }
    : { clip: 'take' as const, time: time - IDLE_DURATION };
}

export function advanceCycle(time: number, elapsed: number) {
  return (time + elapsed) % CYCLE_DURATION;
}

function smoothRamp(time: number, from: number, to: number) {
  const x = Math.min(1, Math.max(0, (time - from) / (to - from)));
  return x * x * (3 - 2 * x);
}

// The authored take locks the lens onto the notebook, recoils, then offers it forward.
export function lightingAt(time: number) {
  const take = time - IDLE_DURATION;
  const inspect = smoothRamp(take, 3.79, 5.08) * (1 - smoothRamp(take, 5.61, 6.38));
  const discovery = smoothRamp(take, 6.14, 6.68) * (1 - smoothRamp(take, 7.43, 8.13));
  const confirm = smoothRamp(take, 7.26, 7.82) * (1 - smoothRamp(take, 8.34, 9.27));
  return { inspect, discovery, confirm, handoff: smoothRamp(take, 6.15, 6.89) };
}

export const finding = findingsFor(SAMPLE_PR).find(
  ({ ruleId, filePath }) => ruleId === 'CS-003' && filePath === 'src/client/profile.js',
);
const scan = SAMPLE_SCANS.find(({ repo, pr }) => repo === SAMPLE_PR.repo && pr === SAMPLE_PR.number);

export const reportHref = scan ? `/app/scans/${scan.id}` : '/app/scans';
export const findingHref = finding ? `${reportHref}/findings/${finding.fingerprint}` : reportHref;
export const rule = finding ? getRule(finding.ruleId) : undefined;
