import { useEffect, useRef } from 'react';
import { cancelFrame, frame } from 'motion';
import { pivotPoint, READER_BEAT, readerPose } from './readerMotion';

const settled = READER_BEAT * 0.48;
const round = (value: number) => value.toFixed(2);

export function useReaderMotion(running: boolean, still: boolean, count: number) {
  const artwork = useRef<SVGSVGElement>(null);
  const clock = useRef(settled);

  useEffect(() => {
    const svg = artwork.current;
    if (!svg) return;
    const files = [...svg.querySelectorAll('.reader-file')].map((element) => ({
      element,
      paper: element.querySelector('.reader-file__paper'),
      shadow: element.querySelector('.reader-file__shadow'),
      light: element.querySelector('.reader-file__light'),
    }));
    const arm = svg.querySelector('.reader-device__arm');
    const head = svg.querySelector('.reader-device__head');
    const beam = svg.querySelector('.reader-beam');
    const aperture = svg.querySelector('.reader-aperture');

    const paint = () => {
      const pose = readerPose(still ? settled : clock.current, count);
      const selected = pose.fileAt(pose.subject);
      const [hx, hy] = pivotPoint(600, 164, 557, 61, pose.head);
      const [lx, ly] = pivotPoint(hx, hy, 473, 82, pose.arm);
      const target = 600 + selected.x;
      files.forEach(({ element, paper, shadow, light }, i) => {
        const { x, y, tilt, lift } = pose.fileAt(i);
        element.setAttribute('transform', `translate(${round(x)} 0)`);
        paper?.setAttribute('transform', `translate(0 ${round(y)}) rotate(${round(tilt)})`);
        shadow?.setAttribute('opacity', round(0.7 - lift * 0.46));
        light?.setAttribute('opacity', round(lift * pose.light * 0.57));
      });
      arm?.setAttribute('transform', `rotate(${round(pose.arm)} 473 82)`);
      head?.setAttribute('transform', `rotate(${round(pose.head)} 557 61)`);
      beam?.setAttribute('d', `M${round(lx - 24)} ${round(ly)}H${round(lx + 24)}L${round(target + 66)} 267H${round(target - 66)}Z`);
      beam?.setAttribute('opacity', round(pose.light * 0.84));
      aperture?.setAttribute('opacity', round(0.19 + pose.light * 0.58));
    };

    paint();
    if (!running || still) return;
    const tick = ({ delta }: { delta: number }) => {
      clock.current = (clock.current + delta / 1000) % (READER_BEAT * count);
      paint();
    };
    frame.update(tick, true);
    return () => cancelFrame(tick);
  }, [count, running, still]);

  return artwork;
}
