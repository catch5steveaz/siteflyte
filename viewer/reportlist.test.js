import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayOf, reportUrl, sizeOf, typeOf } from './reportlist.js';

test('report rows in words', () => {
  assert.deepEqual([typeOf('a b.PDF'), typeOf('x.xlsx'), typeOf('x.dxf')], ['PDF', 'Excel', 'DXF']);
  assert.deepEqual([sizeOf(300), sizeOf(5e5), sizeOf(2.34e6)], ['1 KB', '500 KB', '2.3 MB']);
  assert.equal(dayOf('2026-10-13'), 'October 13, 2026');
  assert.equal(reportUrl('/c/t/gft4/data', { id: 'i', fileName: 'Plant #4 50%.pdf' }), '/c/t/gft4/data/reports/i/Plant%20%234%2050%25.pdf');
});
