/** 3×3 "nine-cell skyline" glyph: column heights 1 / 3 / 2. */
export default function Mark() {
  const lit = [
    [0, 0, 0],
    [0, 1, 1],
    [1, 1, 1],
  ];
  return (
    <svg className="mark" viewBox="0 0 16 16" width="22" height="22" aria-hidden>
      {lit.map((row, r) =>
        row.map((on, c) => (
          <rect key={`${r}-${c}`} x={2 + c * 4.3} y={2 + r * 4.3} width="3.4" height="3.4" className={on || (r === 0 && c === 1) ? 'on' : 'off'} />
        )),
      )}
    </svg>
  );
}
