import type { CSSProperties } from 'react';

const flakes = Array.from({ length: 34 }, (_, index) => ({
  left: `${(index * 37 + 11) % 100}%`,
  delay: `${-((index * 7) % 19)}s`,
  duration: `${13 + ((index * 5) % 11)}s`,
  size: `${10 + ((index * 3) % 8)}px`,
  opacity: 0.48 + ((index * 13) % 38) / 100,
  drift: `${((index * 17) % 81) - 40}px`,
}));

export default function Snowfall() {
  return (
    <div className="snowfall-overlay snowfall-overlay-display" aria-hidden="true">
      {flakes.map((flake, index) => (
        <span
          className="snowfall-flake"
          key={index}
          style={{
            left: flake.left,
            animationDelay: flake.delay,
            animationDuration: flake.duration,
            fontSize: flake.size,
            opacity: flake.opacity,
            '--snow-drift': flake.drift,
          } as CSSProperties}
        >❄</span>
      ))}
    </div>
  );
}
