import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { kmlColor, milesApart, parseKml, plainText, readMapFile } from './kml.js';

const KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2"><Document><name>Pit</name>
<Style id="n"><LineStyle><color>ff0000ff</color><width>4</width></LineStyle><PolyStyle><color>7f00ff00</color></PolyStyle></Style>
<StyleMap id="m"><Pair><key>highlight</key><styleUrl>#x</styleUrl></Pair><Pair><key>normal</key><styleUrl>#n</styleUrl></Pair></StyleMap>
<Folder><name>Boundary &amp; lease</name>
 <Placemark><name>Lease</name><description><![CDATA[<b>Section 12</b><br>40 ac<script>alert(1)</script>]]></description><styleUrl>#m</styleUrl>
  <Polygon><outerBoundaryIs><LinearRing><coordinates>-103.8,32.3,0 -103.7,32.3,0 -103.7,32.4,0 -103.8,32.3,0</coordinates></LinearRing></outerBoundaryIs>
  <innerBoundaryIs><LinearRing><coordinates>-103.75,32.31 -103.74,32.31 -103.74,32.32 -103.75,32.31</coordinates></LinearRing></innerBoundaryIs></Polygon></Placemark>
 <Placemark><name>Road</name><LineString><coordinates>
   -103.8, 32.3, 0
   -103.79, 32.31, 0
 </coordinates></LineString></Placemark>
</Folder>
<Folder><name>Wells</name><visibility>0</visibility>
 <Placemark><name>W-1</name><Style><IconStyle><Icon><href>http://maps.google.com/mapfiles/kml/paddle/red-circle.png</href></IconStyle></Style>
  <ExtendedData><Data name="Depth"><value>410 ft</value></Data></ExtendedData><Point><coordinates>-103.77,32.35,900</coordinates></Point></Placemark>
</Folder>
<Placemark><name>Both</name><MultiGeometry><Point><coordinates>-103.76,32.36</coordinates></Point><gx:Track><gx:coord>-103.7 32.3 1</gx:coord><gx:coord>-103.71 32.31 1</gx:coord></gx:Track></MultiGeometry></Placemark>
<GroundOverlay><name>old photo</name></GroundOverlay><Placemark><name>nothing</name></Placemark>
</Document></kml>`;

/** A one- or two-file zip, as Google Earth writes a KMZ. */
function zip(files, method = 8) {
  const parts = [], dir = [];
  let at = 0;
  for (const [name, text] of files) {
    const n = Buffer.from(name), raw = Buffer.from(text), data = method ? deflateRawSync(raw) : raw;
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(method, 8); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(method, 10); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    parts.push(h, n, data); dir.push(c, n); at += 30 + n.length + data.length;
  }
  const d = Buffer.concat(dir), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(d.length, 12); e.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, d, e]);
}

test('reads folders, pins, lines and areas with their colors and notes', () => {
  const { layers, meta } = parseKml(KML);
  assert.deepEqual(meta.layers, [
    { name: 'Boundary & lease', color: '#ff0000', on: true, count: 2 },
    { name: 'Wells', color: '#ff3b30', on: false, count: 1 },
    { name: 'Not in a folder', color: '#2f8fff', on: true, count: 2 },
  ]);
  const [lease, road] = layers[0].items;
  assert.equal(lease.t, 'area');
  assert.equal(lease.c.length, 2); // the outline and its hole
  assert.deepEqual([lease.color, lease.width, lease.fill], ['#ff0000', 4, '#00ff00']);
  assert.ok(Math.abs(lease.fillAlpha - 0.5) < 0.01);
  assert.equal(lease.text, 'Section 12\n40 ac');
  assert.deepEqual(road.c, [-103.8, 32.3, -103.79, 32.31]); // spaces after the commas
  assert.equal(layers[1].items[0].text, 'Depth: 410 ft');
  assert.deepEqual(layers[2].items.map((i) => i.t), ['point', 'line']);
  assert.deepEqual(meta.bbox, [-103.8, 32.3, -103.7, 32.4]);
  assert.match(meta.notes.join(), /1 picture laid on the ground/);
});

test('opens a KMZ, packed or not, and takes doc.kml first', async () => {
  for (const method of [8, 0]) {
    const file = new File([zip([['files/extra.kml', '<kml/>'], ['doc.kml', KML]], method)], 'Pit.kmz');
    const r = await readMapFile(file);
    assert.equal(r.zipped, true);
    assert.equal(r.meta.layers.length, 3);
  }
  assert.equal((await readMapFile(new File([KML], 'Pit.kml'))).zipped, false);
});

test('says in plain words when there is nothing to show', async () => {
  assert.throws(() => parseKml('<html><body>hi</body></html>'), /not a KML/);
  assert.throws(() => parseKml('<kml><Document/></kml>'), /no pins, lines or areas/);
  assert.throws(() => parseKml('<kml><Document><GroundOverlay/></Document></kml>'), /Nothing to show.*picture/);
  assert.throws(() => parseKml('<kml><Document><Placemark'), /cut short/);
  await assert.rejects(readMapFile(new File([zip([['a.txt', 'x']])], 'a.kmz')), /no KML inside/);
  await assert.rejects(readMapFile(new File([Buffer.from('PK broken')], 'a.kmz')), /could not be opened/);
});

test('bad coordinates are dropped, not drawn somewhere else', () => {
  const { layers } = parseKml('<kml><Placemark><LineString><coordinates>-103,32 abc 500,900 ,32 -103.1,32.1</coordinates></LineString></Placemark></kml>');
  assert.deepEqual(layers[0].items[0].c, [-103, 32, -103.1, 32.1]);
});

test('colors, text and distance', () => {
  assert.deepEqual(kmlColor('ff112233'), { color: '#332211', alpha: 1 });
  assert.equal(kmlColor('red'), null);
  assert.equal(plainText('<table><tr><td>A</td><td>1 &lt; 2</td></tr></table>'), 'A 1 < 2');
  assert.equal(milesApart([-104, 32, -103, 33], [-103.5, 32.5, -103.4, 32.6]), 0);
  assert.ok(Math.abs(milesApart([-104, 32, -104, 32], [-104, 33, -104, 33]) - 69) < 0.5);
});
