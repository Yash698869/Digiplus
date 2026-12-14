import { useEffect, useRef } from 'react';

export default function HeatmapCanvas({
  orderedCells,
  grid,
  className = '',
  style = undefined,
}) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !grid?.data || !orderedCells?.length) return;

    const scale = 2;
    const rows = orderedCells.length;
    const cols = grid.cols;
    const w = cols * scale;
    const h = rows * scale;
    canvas.width = w;
    canvas.height = h;

    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(w, h);
    const pixels = img.data;

    for (let displayRow = 0; displayRow < rows; displayRow += 1) {
      const srcRow = orderedCells[displayRow].index;
      const srcBase = srcRow * cols;
      const prevSrcBase = displayRow > 0 ? orderedCells[displayRow - 1].index * cols : -1;
      const nextSrcBase = displayRow < rows - 1 ? orderedCells[displayRow + 1].index * cols : -1;

      for (let col = 0; col < cols; col += 1) {
        const code = grid.data[srcBase + col];

        for (let dy = 0; dy < scale; dy += 1) {
          const py = displayRow * scale + dy;
          for (let dx = 0; dx < scale; dx += 1) {
            const px = col * scale + dx;
            const p = (py * w + px) * 4;
            let r = 220;
            let g = 232;
            let b = 227;

            if (code === 0) {
              r = 220;
              g = 232;
              b = 227;
            } else if (code === 1) {
              r = 192;
              g = 57;
              b = 43;
            } else if (code === 4) {
              r = 91;
              g = 75;
              b = 154;
            } else if (code === 5) {
              if ((px + py) % 4 < 2) {
                r = 81;
                g = 96;
                b = 107;
              } else {
                r = 255;
                g = 255;
                b = 255;
              }
            } else if (code === 2) {
              if (px % 3 === 0 && py % 3 === 0) {
                r = 141;
                g = 154;
                b = 160;
              } else {
                r = 243;
                g = 245;
                b = 244;
              }
            } else if (code === 3) {
              const leftDecomm = col > 0 && grid.data[srcBase + col - 1] === 3;
              const rightDecomm = col < cols - 1 && grid.data[srcBase + col + 1] === 3;
              const topDecomm = prevSrcBase >= 0 && grid.data[prevSrcBase + col] === 3;
              const botDecomm = nextSrcBase >= 0 && grid.data[nextSrcBase + col] === 3;
              const isEdge =
                (dx === 0 && !leftDecomm) ||
                (dx === scale - 1 && !rightDecomm) ||
                (dy === 0 && !topDecomm) ||
                (dy === scale - 1 && !botDecomm);
              if (isEdge) {
                r = 141;
                g = 154;
                b = 160;
              } else {
                r = 243;
                g = 245;
                b = 244;
              }
            }

            pixels[p] = r;
            pixels[p + 1] = g;
            pixels[p + 2] = b;
            pixels[p + 3] = 255;
          }
        }
      }
    }

    ctx.putImageData(img, 0, 0);
  }, [orderedCells, grid]);

  return <canvas ref={canvasRef} className={className} style={style} />;
}
