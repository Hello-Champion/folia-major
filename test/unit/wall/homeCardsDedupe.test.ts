import { describe, expect, it } from 'vitest';
import { createQueueLayout } from '../../../src/components/app/lattice/wallLayout';

// test/unit/wall/homeCardsDedupe.test.ts
// 首页卡片墙去重开关：dedupe 打开时每首歌只出现一张；关掉时保持原样（平铺重复、可无限拖）。

const METRICS = { cellSize: 128, gap: 8 };
const WIDE = { left: -4000, top: -4000, right: 4000, bottom: 4000 };

describe('createQueueLayout dedupe', () => {
    it('shows each song once when dedupe is on', () => {
        const layout = createQueueLayout(10, METRICS, true);
        const posters = layout.near(WIDE, 0).posters;
        const ids = posters.map(poster => poster.queueIndex);
        expect(new Set(ids).size).toBe(ids.length);
        expect(ids.slice().sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    });

    it('keeps the repeating tiles when dedupe is off', () => {
        const layout = createQueueLayout(10, METRICS, false);
        const ids = layout.near(WIDE, 0).posters.map(poster => poster.queueIndex);
        expect(new Set(ids).size).toBeLessThan(ids.length);
    });
});
