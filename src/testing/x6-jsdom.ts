// SVG geometry jsdom lacks, which X6 needs to redraw an edge when its node moves.
const identity = (): Record<string, unknown> => {
  const matrix: Record<string, unknown> = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  for (const name of ['rotate', 'translate', 'scale', 'inverse', 'multiply']) {
    matrix[name] = () => matrix;
  }
  return matrix;
};
for (const [prototype, name] of [
  [SVGElement.prototype, 'getCTM'],
  [SVGElement.prototype, 'getScreenCTM'],
  [SVGSVGElement.prototype, 'createSVGMatrix'],
] as const) {
  Object.defineProperty(prototype, name, { value: identity, configurable: true });
}
Object.defineProperty(SVGSVGElement.prototype, 'createSVGPoint', {
  value: () => ({
    x: 0,
    y: 0,
    matrixTransform() {
      return this;
    },
  }),
  configurable: true,
});
