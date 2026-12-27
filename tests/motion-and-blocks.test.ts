import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { layOutBlocks } from '../src/components/charts';
import { MoneyDisplay } from '../src/components/MoneyDisplay';
import { RollContext } from '../src/components/motion';

describe('layOutBlocks', () => {
  const values = [744700, 500000, 85000, 82800, 100];
  const boxes = layOutBlocks(values, 700, 260);

  it('gives every value an area that matches its share', () => {
    const sum = values.reduce((a, b) => a + b, 0);
    boxes.forEach((box, i) => expect(box.w * box.h).toBeCloseTo((values[i] / sum) * 700 * 260, 3));
  });

  it('stays inside the box and never overlaps', () => {
    for (const [i, a] of boxes.entries()) {
      expect(a.x + a.w).toBeLessThanOrEqual(700.001);
      expect(a.y + a.h).toBeLessThanOrEqual(260.001);
      for (const b of boxes.slice(i + 1)) {
        const apart = a.x + a.w <= b.x + 0.001 || b.x + b.w <= a.x + 0.001 || a.y + a.h <= b.y + 0.001 || b.y + b.h <= a.y + 0.001;
        expect(apart).toBe(true);
      }
    }
  });

  it('draws nothing when nothing was spent', () => {
    expect(layOutBlocks([0, 0], 700, 260).every(box => box.w === 0)).toBe(true);
  });
});

describe('rolling amounts', () => {
  const amount = React.createElement(MoneyDisplay, { amount: 12450050 });

  it('keep the whole amount as text for screen readers', () => {
    const html = renderToString(React.createElement(RollContext, { value: true }, amount));
    expect(html).toContain('<span class="sr-only">₹1,24,500.50</span>');
  });

  it('are plain text everywhere else', () => {
    expect(renderToString(amount)).toBe('<span class="num  ">₹1,24,500.50</span>');
  });
});
