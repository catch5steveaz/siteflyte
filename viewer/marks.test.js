import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isLineKind, isMark, kindColor, listLabel, mapLabel, markerText, spotScale, spotSvg } from './marks.js';

test('markers and lines show names; measurements show numbers', () => {
  assert.equal(mapLabel({ n: 4, kind: 'Marker', name: 'NW Corner', label: 'Marker' }), 'NW Corner');
  assert.equal(mapLabel({ n: 4, kind: 'Marker', name: '', label: 'Marker' }), 'Marker 4');
  assert.equal(mapLabel({ n: 5, kind: 'Line', name: '', label: '20.00 ft' }), '');
  assert.equal(mapLabel({ n: 1, kind: 'Distance', name: 'Fence', label: '20.00 ft' }), '1  Fence · 20.00 ft');
  assert.equal(listLabel({ n: 5, kind: 'Line', name: 'West side', label: '20.00 ft' }), '5  West side: 20.00 ft');
  assert.equal(listLabel({ n: 2, kind: 'Volume', name: '', label: 'Volume · 9 yd³ cut' }), '2  Volume: 9 yd³ cut');
});

test('kinds and colors', () => {
  assert.deepEqual(['Distance', 'Line', 'Marker', 'Area'].map(isLineKind), [true, true, false, false]);
  assert.deepEqual(['Distance', 'Line', 'Marker'].map(isMark), [false, true, true]);
  assert.equal(kindColor('Area', '#ffcc00'), '#ffcc00');
  assert.notEqual(kindColor('Marker', '#ffcc00'), '#ffcc00');
});

test('a marker says where it is', () => {
  assert.match(markerText([727391.071, 390353.59], [-103.732674, 32.071738], 'ft'), /727391\.07 ft[^]*32\.071738[^]*-103\.732674/);
});

test('photo and panorama spots differ, and shrink from far off', () => {
  assert.notEqual(spotSvg('photo'), spotSvg('pano'));
  assert.ok(!/undefined/.test(decodeURIComponent(spotSvg('photo') + spotSvg('pano'))));
  assert.ok(spotScale(2, false) < spotScale(0.7, false) && spotScale(0.7, false) < spotScale(0.1, false));
  assert.ok(spotScale(0.1, true) > spotScale(0.1, false));
});
