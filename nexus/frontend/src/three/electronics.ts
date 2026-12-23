// The electronic devices of the sensing node, modelled in real millimetres.
//
// Same data format as the machines (assemblies.ts), so exploded view, X-ray, labels and
// selection work unchanged. Outline sizes follow the datasheets and the common breakout
// boards; internal silicon is illustrative. Not manufacturer CAD: check the real part
// before using a dimension for mechanical design.
import * as THREE from 'three'
import type { AssemblyDef, Decal, MeshDef, PartDef } from './assemblies'
import { M, finish, part } from './assemblies'
import { G, V3, around, at, box, cyl, lathe, paint, pipe, torus, tube } from './geom'

const INK = '#e9eef2', EPOXY = '#17191c'
const PITCH = 2.54

// ---- decals: silkscreen, copper traces and chip markings ----------------------------------
type Draw = (g: CanvasRenderingContext2D) => void
const textures: Record<string, THREE.CanvasTexture> = {}
/** A canvas texture whose drawing units are millimetres, origin at the centre, y towards the viewer (+Z). */
function decal(id: string, w: number, d: number, background: string, draw: Draw): Decal {
  return { id, make: () => {
    if (!textures[id]) {
      const px = Math.min(64, 2048 / Math.max(w, d))
      const c = document.createElement('canvas')
      c.width = Math.round(w * px); c.height = Math.round(d * px)
      const g = c.getContext('2d')!
      g.fillStyle = background; g.fillRect(0, 0, c.width, c.height)
      g.scale(px, px); g.translate(w / 2, d / 2)
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = g.lineCap = 'round'
      draw(g)
      const t = new THREE.CanvasTexture(c)
      t.colorSpace = THREE.SRGBColorSpace
      t.anisotropy = 8
      textures[id] = t
    }
    return textures[id]
  } }
}
const say = (g: CanvasRenderingContext2D, s: string, x: number, y: number, size: number, color = INK, turn = 0) => {
  g.save(); g.translate(x, y); g.rotate(turn); g.fillStyle = color; g.font = `600 ${size}px Arial, sans-serif`; g.fillText(s, 0, 0); g.restore()
}
/** Copper tracks: straight, 45 degrees, straight. */
const tracks = (g: CanvasRenderingContext2D, color: string, list: [number, number, number, number][], width = 0.3) => {
  g.strokeStyle = color; g.lineWidth = width
  for (const [x0, y0, x1, y1] of list) {
    const dx = x1 - x0, dy = y1 - y0, k = Math.min(Math.abs(dx), Math.abs(dy)) / 2
    g.beginPath(); g.moveTo(x0, y0)
    if (Math.abs(dx) > Math.abs(dy)) { const m = x0 + dx / 2; g.lineTo(m - Math.sign(dx) * k, y0); g.lineTo(m + Math.sign(dx) * k, y1) }
    else { const m = y0 + dy / 2; g.lineTo(x0, m - Math.sign(dy) * k); g.lineTo(x1, m + Math.sign(dy) * k) }
    g.lineTo(x1, y1); g.stroke()
  }
}
/** Flat printed face lying in the XZ plane, `y` above the origin. */
const face = (w: number, d: number, y: number, map: Decal): MeshDef => ({ ...M(at(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), 0, y, 0), 'decal'), map })

// ---- building blocks, all in millimetres ----------------------------------------------------
function outline(w: number, d: number, r: number, holes: [number, number, number][]) {
  const s = new THREE.Shape(), x = w / 2, y = d / 2
  s.moveTo(-x + r, -y); s.lineTo(x - r, -y); s.quadraticCurveTo(x, -y, x, -y + r); s.lineTo(x, y - r); s.quadraticCurveTo(x, y, x - r, y)
  s.lineTo(-x + r, y); s.quadraticCurveTo(-x, y, -x, y - r); s.lineTo(-x, -y + r); s.quadraticCurveTo(-x, -y, -x + r, -y)
  for (const [hx, hz, hr] of holes) { const h = new THREE.Path(); h.absarc(hx, -hz, hr, 0, Math.PI * 2, true); s.holes.push(h) }
  return s
}
/** Bare board: laminate with real mounting holes, plated rings and a printed top side. Top surface is y = t. */
function pcb(id: string, w: number, d: number, color: string, o: { t?: number; r?: number; holes?: [number, number, number][]; pads?: [number, number][]; draw: Draw }): MeshDef[] {
  const t = o.t ?? 1.6, holes = o.holes || []
  const shape = outline(w, d, o.r ?? 0.8, holes)
  const body = paint(new THREE.ExtrudeGeometry(shape, { depth: t, bevelEnabled: false, curveSegments: 20 }).rotateX(-Math.PI / 2), color)
  const top = new THREE.ShapeGeometry(shape, 20)
  const pos = top.attributes.position, uv = top.attributes.uv
  for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / w + 0.5, pos.getY(i) / d + 0.5)
  top.rotateX(-Math.PI / 2).translate(0, t + 0.02, 0)
  const rings = [
    ...holes.map(([x, z, r]) => at(tube(r + 0.55, r - 0.08, t + 0.1, 'y', 28), x, t / 2, z)),
    ...(o.pads || []).map(([x, z]) => at(tube(0.85, 0.45, t + 0.12, 'y', 16), x, t / 2, z)),
  ]
  const meshes: MeshDef[] = [M(body, 'mask'), { ...M(top, 'decal'), map: decal(id, w, d, color, o.draw) }]
  if (rings.length) meshes.push(M(rings, 'gold'))
  return meshes
}
/** Moulded block with chamfered edges, standing on y = 0. */
function brick(w: number, h: number, d: number, b = 0.2): G {
  const s = outline(w - 2 * b, d - 2 * b, 0.01, [])
  return new THREE.ExtrudeGeometry(s, { depth: h - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelSegments: 1, curveSegments: 2 }).rotateX(-Math.PI / 2).translate(0, b, 0)
}
const row = (n: number, pitch: number) => Array.from({ length: n }, (_, i) => (i - (n - 1) / 2) * pitch)
/** Gull-wing leads on both long sides of a small-outline package. */
const gullWings = (n: number, d: number, reach: number, h: number, pitch = 1.27, w = 0.42) => row(n, pitch).flatMap((x) => [1, -1].flatMap((s) => [
  at(box(w, 0.2, 0.55), x, h * 0.5, s * (d / 2 + 0.2)), at(box(w, h * 0.5, 0.2), x, h * 0.27, s * (d / 2 + 0.45)), at(box(w, 0.2, reach), x, 0.1, s * (d / 2 + 0.4 + reach / 2)),
]))
/** Flat no-lead pads on all four sides. */
const quadPads = (n: number, pitch: number, edge: number, w = 0.24) => row(n, pitch).flatMap((x) => [1, -1].flatMap((s) => [at(box(w, 0.2, 0.4), x, 0.1, s * edge), at(box(0.4, 0.2, w), s * edge, 0.1, x)]))
const marking = (id: string, w: number, d: number, lines: string[], size: number, bg = EPOXY, ink = '#aeb6bd') => decal(`mark:${id}`, w, d, bg, (g) => {
  lines.forEach((s, i) => say(g, s, 0, (i - (lines.length - 1) / 2) * size * 1.25, size, ink))
  g.fillStyle = ink; g.beginPath(); g.arc(-w / 2 + size * 0.7, d / 2 - size * 0.7, size * 0.25, 0, 7); g.fill()
})
const soic8 = (id: string, lines: string[]): MeshDef[] => [
  M(brick(4.9, 1.45, 3.9), 'epoxy'), M(gullWings(4, 3.9, 0.7, 1.4), 'tin'), face(4.2, 3.2, 1.47, marking(id, 4.2, 3.2, lines, 0.72)),
]
/** Pin header under a board (pins down, solder on top). */
const headerDown = (n: number): MeshDef[] => [
  M(row(n, PITCH).map((x) => at(brick(PITCH - 0.06, 2.5, 2.5, 0.35), x, -2.5, 0)), 'epoxy'),
  M(row(n, PITCH).map((x) => at(box(0.64, 11.6, 0.64), x, -3.2, 0)), 'gold'),
  M(row(n, PITCH).map((x) => at(cyl(0.95, 0.75, 'y', 14, 0.35), x, 1.95, 0)), 'tin'),
]
/** Right-angle header on a board edge, pins pointing along +X. Board top is y = 0. */
const headerSide = (n: number): MeshDef[] => [
  M(row(n, PITCH).map((z) => at(brick(2.5, 2.5, PITCH - 0.06, 0.35), 0, 0, z)), 'epoxy'),
  M(row(n, PITCH).flatMap((z) => [at(box(9, 0.64, 0.64), 3.2, 1.25, z), at(box(0.64, 3.2, 0.64), -1.6, -0.1, z)]), 'gold'),
]
/** Two-terminal chip resistors and capacitors: [x, z, kind, turned]. */
const passives = (list: [number, number, 'r' | 'c', boolean?][], k = 1): MeshDef[] => {
  const put = (g: G, x: number, z: number, t?: boolean) => at(t ? g.rotateY(Math.PI / 2) : g, x, 0, z)
  return [
    M(list.map(([x, z, kind, t]) => put(paint(at(box(1.0 * k, (kind === 'r' ? 0.5 : 0.8) * k, 0.8 * k), 0, (kind === 'r' ? 0.25 : 0.4) * k, 0), kind === 'r' ? 0x1b1d20 : 0xa98457), x, z, t)), 'mask'),
    M(list.flatMap(([x, z, kind, t]) => [-1, 1].map((s) => put(at(box(0.32 * k, (kind === 'r' ? 0.54 : 0.84) * k, 0.84 * k), s * 0.65 * k, (kind === 'r' ? 0.27 : 0.42) * k, 0), x, z, t))), 'tin'),
  ]
}
const leds = (list: [number, number, number][]): MeshDef[] => [
  M(list.map(([x, z]) => paint(at(box(2.0, 0.5, 1.25), x, 0.25, z), 0xe8e6da)), 'mask'),
  M(list.map(([x, z, c]) => paint(at(brick(1.2, 0.6, 1.15, 0.2), x, 0.45, z), c)), 'lens'),
]
const trimmer = (): MeshDef[] => [
  M(paint(brick(6.6, 4.6, 6.6, 0.3), 0x1f57b8), 'mask'),
  M(at(cyl(1.9, 0.5, 'y', 24), 0, 4.75, 0), 'brass'),
  M([paint(at(box(2.8, 0.12, 0.5), 0, 5.02, 0), 0x3a3320), paint(at(box(0.5, 0.12, 2.8), 0, 5.02, 0), 0x3a3320)], 'lens'),
]
const resistor = (bands: number[]): MeshDef[] => [
  M([paint(lathe([[0, -3.2], [0.95, -3.1], [1.15, -2.5], [0.95, -1.8], [0.95, 1.8], [1.15, 2.5], [0.95, 3.1], [0, 3.2]], 'x', 20), 0xd9c39a),
    ...bands.map((c, i) => paint(at(tube(1.2, 0.9, 0.5, 'x', 20), -2.4 + i * 1.35 + (i === bands.length - 1 ? 0.6 : 0), 0, 0), c))], 'mask'),
  M(cyl(0.3, 16, 'x', 10), 'tin'),
]

// ---- assembly helper ---------------------------------------------------------------------------
const p = (id: string, pos: V3, explode: V3, meshes: MeshDef[], o: Partial<PartDef> = {}) => ({ id, pos, explode, meshes, o })
/** Scale a millimetre model to scene units and stand it on the floor. */
function device(type: string, scale: number, list: ReturnType<typeof p>[], o: Partial<AssemblyDef> = {}): AssemblyDef {
  const s3 = (v: V3) => v.map((x) => x * scale) as V3
  const parts = list.map((q) => {
    for (const m of q.meshes) m.geo.scale(scale, scale, scale)
    return part(q.id, q.id, s3(q.pos), s3(q.explode), q.meshes, q.o)
  })
  const low = Math.min(...parts.map((q) => q.pos[1] + q.box.min.y))
  for (const q of parts) q.pos = [q.pos[0], q.pos[1] - low + 0.02, q.pos[2]]
  return finish({ type, maxRatio: 1, master: 'the target shaft', cutPlanes: [], views: { assembled: [0.45, 0.72, 0.62], exploded: [0.5, 0.42, 0.78] }, ...o, parts })
}

// ---- ESP32 DevKit V1 (30 pin) -------------------------------------------------------------------
const LEFT = ['EN', 'VP', 'VN', 'D34', 'D35', 'D32', 'D33', 'D25', 'D26', 'D27', 'D14', 'D12', 'D13', 'GND', 'VIN']
const RIGHT = ['D23', 'D22', 'TX0', 'RX0', 'D21', 'D19', 'D18', 'D5', 'TX2', 'RX2', 'D4', 'D2', 'D15', 'GND', '3V3']
function esp32() {
  const T = 1.6, X = row(15, PITCH)
  const can = decal('esp32-can', 17.4, 15.6, '#c3c8cd', (g) => {
    say(g, 'ESP32-WROOM-32', 0, -1.6, 1.55, '#4a5056'); say(g, 'Wi-Fi + BT + MCU', 0, 0.8, 0.95, '#5c6369'); say(g, '4 MB FLASH', 0, 2.4, 0.85, '#5c6369')
    g.strokeStyle = '#7a8187'; g.lineWidth = 0.12; g.strokeRect(-7.6, -6.6, 15.2, 13.2)
  })
  const module_ = pcb('esp32-module', 25.5, 18, '#101417', { t: 0.8, r: 0.3, draw: (g) => {
    g.strokeStyle = '#c9a34e'; g.lineWidth = 0.5; g.beginPath(); g.moveTo(-7.4, 6.6); g.lineTo(-12.0, 6.6)      // meandered antenna
    for (let i = 0; i < 5; i++) { const y = 6.6 - i * 2.6; g.lineTo(-12.0, y - 1.3); g.lineTo(-8.6, y - 1.3); g.lineTo(-8.6, y - 2.6); g.lineTo(-12.0, y - 2.6) }
    g.stroke(); tracks(g, '#2c353b', [[-6, -4, 4, -5], [-6, 0, 2, 2], [-5, 5, 6, 4], [3, -2, 9, -6], [2, 3, 10, 6]], 0.25)
  } })
  module_.push(M([...row(14, 1.27).flatMap((x) => [1, -1].map((s) => at(box(0.8, 0.86, 0.9), x + 3.2, 0.4, s * 8.7))), ...row(10, 1.27).map((z) => at(box(0.9, 0.86, 0.8), 12.4, 0.4, z))], 'gold'))
  return device('esp32', 0.05, [
    p('pcb', [0, 0, 0], [0, 0, 0], pcb('esp32-board', 51.5, 28.4, '#0d1114', {
      r: 1.6, holes: [[-23.6, 11.8, 1.5], [-23.6, -11.8, 1.5], [23.6, 11.8, 1.5], [23.6, -11.8, 1.5]], pads: X.flatMap((x) => [[x, 12.7], [x, -12.7]] as [number, number][]),
      draw: (g) => {
        tracks(g, '#27323a', X.flatMap((x, i) => [[x, 11.6, 4 + i * 0.5, 6.5], [x, -11.6, 4 + i * 0.5, -6.5]] as [number, number, number, number][]))
        X.forEach((x, i) => { say(g, LEFT[i], x, 10.4, 0.95, INK, -Math.PI / 2); say(g, RIGHT[i], x, -10.4, 0.95, INK, -Math.PI / 2) })
        say(g, 'EN', 20.6, 7.9, 1); say(g, 'BOOT', 20.4, -7.9, 1); say(g, 'ESP32 DEVKIT V1', 9.2, 0, 1.15)
      },
    })),
    p('module', [-13.4, T, 0], [0, 13, 0], module_),
    p('soc', [-12.6, T + 0.8, -1.8], [0, 22, 0], [M(brick(6, 0.9, 6, 0.12), 'epoxy'), M(quadPads(12, 0.45, 2.95), 'tin'), face(5.2, 5.2, 0.92, marking('soc', 5.2, 5.2, ['ESP32', 'D0WDQ6'], 0.95))]),
    p('flash', [-6.2, T + 0.8, 3.2], [7, 20, 4], [M(brick(5.2, 1.3, 5.2, 0.15), 'epoxy'), M(gullWings(4, 5.2, 0.5, 1.2), 'tin'), face(4.4, 4.4, 1.32, marking('flash', 4.4, 4.4, ['SPI', 'FLASH'], 0.85))]),
    p('crystal', [-15.6, T + 0.8, 4.4], [-7, 20, 4], [M(brick(3.2, 0.75, 2.5, 0.15), 'steel'), face(2.6, 1.9, 0.77, marking('xtal', 2.6, 1.9, ['40.000'], 0.6, '#c3c8cd', '#4a5056'))]),
    p('shield', [-10.4, T + 0.8, 0], [0, 34, 0], [M([at(box(17.6, 0.2, 15.8), 0, 2.2, 0), ...[1, -1].flatMap((s) => [at(box(17.6, 2.2, 0.2), 0, 1.1, s * 7.8), at(box(0.2, 2.2, 15.8), s * 8.7, 1.1, 0)])], 'steel'), face(17.4, 15.6, 2.32, can)], { enclosure: true }),
    p('usb', [23.2, T, 0], [13, 6, 0], [
      M([at(box(5.6, 0.25, 7.5), 0, 2.6, 0), at(box(5.6, 0.25, 6.6), 0, 0.15, 0), ...[1, -1].map((s) => at(box(5.6, 2.6, 0.25), 0, 1.35, s * 3.65)), at(box(0.25, 2.6, 7.3), -2.7, 1.35, 0)], 'steel'),
      M(at(box(4.2, 0.6, 5), -0.4, 1.5, 0), 'epoxy'), M(row(5, 0.65).map((z) => at(box(3.6, 0.1, 0.3), -0.3, 1.16, z)), 'gold'),
    ]),
    p('uart', [14.2, T, 3.8], [6, 12, 6], [M(brick(5, 0.9, 5, 0.12), 'epoxy'), M(quadPads(7, 0.5, 2.45), 'tin'), face(4.2, 4.2, 0.92, marking('uart', 4.2, 4.2, ['CP2102', 'USB-UART'], 0.75))]),
    p('regulator', [13.6, T, -4.4], [6, 12, -6], [M(brick(6.5, 1.6, 3.5, 0.2), 'epoxy'), M([...row(3, 2.3).map((x) => at(box(0.7, 0.25, 1.9), x, 0.13, 2.4)), at(box(3, 0.25, 1.9), 0, 0.13, -2.4)], 'tin'), face(5.6, 2.7, 1.62, marking('ams', 5.6, 2.7, ['AMS1117', '3.3'], 0.85))]),
    p('buttons', [20.6, T, 0], [9, 13, 0], [M([5.9, -5.9].map((z) => at(brick(4.2, 1.5, 3, 0.15), 0, 0, z)), 'steel'), M([5.9, -5.9].map((z) => at(cyl(0.8, 0.9, 'y', 18), 0, 1.8, z)), 'epoxy')]),
    p('leds', [6.4, T, 0], [0, 12, 0], leds([[0, 5.2, 0xff3b30], [0, -5.2, 0x3a7bff]])),
    p('passives', [0, T, 0], [0, 8, 0], passives([[1.4, 7.4, 'c'], [1.4, -7.4, 'c'], [9, 4.6, 'r', true], [9, -3.6, 'c', true], [18.4, 2.6, 'r', true], [18.4, -2.6, 'r', true], [4.2, 2.6, 'c'], [4.2, -2.6, 'r']])),
    p('header_a', [0, 0, 12.7], [0, -12, 7], headerDown(15)),
    p('header_b', [0, 0, -12.7], [0, -12, -7], headerDown(15)),
  ])
}

// ---- MPU-6050 on a GY-521 breakout -------------------------------------------------------------
function mpu6050() {
  const T = 1.6, X = row(8, PITCH), names = ['VCC', 'GND', 'SCL', 'SDA', 'XDA', 'XCL', 'AD0', 'INT']
  return device('mpu6050', 0.11, [
    p('pcb', [0, 0, 0], [0, 0, 0], pcb('gy521', 21.2, 16.4, '#123f8c', {
      holes: [[-8.2, -5.8, 1.5], [8.2, -5.8, 1.5]], pads: X.map((x) => [x, 6.6]),
      draw: (g) => {
        tracks(g, '#2a62bb', X.map((x) => [x, 5.6, x * 0.16, 1.8] as [number, number, number, number]), 0.24)
        X.forEach((x, i) => say(g, names[i], x, 4.7, 0.85))
        say(g, 'GY-521', 5.9, -1.9, 1.15)
        g.strokeStyle = g.fillStyle = INK; g.lineWidth = 0.16                        // axis marker, as printed on the breakout
        const arrow = (x: number, y: number, a: number) => { g.save(); g.translate(x, y); g.rotate(a); g.beginPath(); g.moveTo(0, 0); g.lineTo(2.3, 0); g.stroke(); g.beginPath(); g.moveTo(2.9, 0); g.lineTo(2.1, 0.35); g.lineTo(2.1, -0.35); g.fill(); g.restore() }
        arrow(-3.6, -4.4, 0); arrow(-3.6, -4.4, -Math.PI / 2); say(g, 'X', -0.2, -4.4, 0.9); say(g, 'Y', -4.5, -6.7, 0.9)
      },
    })),
    p('leadframe', [0, T, 0], [0, 7, 0], [M([at(box(2.7, 0.12, 2.7), 0, 0.1, 0), ...quadPads(6, 0.5, 1.85)], 'gold')]),
    p('mems', [0, T + 0.2, 0], [0, 12, 0], [M(at(box(2.3, 0.4, 2.3), 0, 0.2, 0), 'dark'), face(2.2, 2.2, 0.42, decal('mems', 2.2, 2.2, '#3b4657', (g) => {
      g.strokeStyle = '#9fb3c9'; g.lineWidth = 0.03                                    // proof masses and comb fingers, illustrative
      for (const [cx, cy] of [[-0.55, -0.55], [0.55, -0.55], [-0.55, 0.55], [0.55, 0.55]]) { g.strokeRect(cx - 0.38, cy - 0.38, 0.76, 0.76); for (let i = -5; i <= 5; i++) { g.beginPath(); g.moveTo(cx + i * 0.06, cy - 0.32); g.lineTo(cx + i * 0.06, cy + 0.32); g.stroke() } }
    }))]),
    p('package', [0, T + 0.12, 0], [0, 18, 0], [M(brick(4, 0.9, 4, 0.12), 'epoxy'), face(3.5, 3.5, 0.92, marking('mpu', 3.5, 3.5, ['MPU-6050', 'InvenSense'], 0.52))], { enclosure: true }),
    p('regulator', [-6.2, T, 0.4], [-6, 7, 0], [M(brick(2.9, 1.1, 1.6, 0.12), 'epoxy'), M([[-0.95, 1.1], [0, 1.1], [0.95, 1.1], [-0.95, -1.1], [0.95, -1.1]].map(([x, z]) => at(box(0.4, 0.2, 0.8), x, 0.1, z)), 'tin')]),
    p('led', [-7.6, T, -2.4], [-7, 8, -3], leds([[0, 0, 0x4cd964]])),
    p('pullups', [0, T, 0], [0, 6, 0], passives([[5.0, 1.6, 'r', true], [7.0, 1.6, 'r', true], [3.6, -3.4, 'c'], [-3.6, 2.4, 'c', true], [6.6, -3.6, 'r']], 0.85)),
    p('header', [0, 0, 6.6], [0, -9, 4], headerDown(8)),
  ])
}

// ---- DS18B20 in a stainless probe ----------------------------------------------------------------
/** TO-92 body lying along +X, flat face up. */
function to92(w: number, h: number, depth: number) {
  const s = new THREE.Shape(), r = w / 2
  s.moveTo(-r * 0.866, r * 0.5); s.lineTo(r * 0.866, r * 0.5); s.absarc(0, 0, r, Math.PI / 6, Math.PI * (5 / 6), true); s.closePath()
  return new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false, curveSegments: 18 }).scale(1, depth / w, 1).rotateY(Math.PI / 2)
}
function ds18b20() {
  const wire = (z: number, y: number, c: number) => paint(pipe([[0, y * 0.4, z * 0.4], [-8, y, z], [-20, y * 1.3, z * 2.6]], 0.62), c)
  return device('ds18b20', 0.03, [
    p('tube', [0, 0, 0], [48, 0, 0], [M(lathe([[2.7, -25], [3, -25], [3, -25], [3, 22.5], [2.75, 24], [1.8, 24.8], [0, 25], [0, 25], [0, 24.5], [1.6, 24.3], [2.7, 22.3], [2.7, -25]], 'x', 44), 'steel')], { cut: true, enclosure: true }),
    p('sensor', [15, 0, 0], [0, 0, 0], [M(to92(4.4, 4.7, 3.9), 'epoxy'), M([-1.27, 0, 1.27].map((z) => at(cyl(0.24, 9, 'x', 8), -4.4, 0.2, z)), 'tin')]),
    p('potting', [2, 0, 0], [-4, -11, 0], [M(paint(cyl(2.65, 24, 'x', 32), 0x4a3f35), 'mask')], { cut: true, enclosure: true }),
    p('sleeve', [-28, 0, 0], [-14, 0, 0], [M(paint(lathe([[2, -9], [2.4, -9], [2.4, -1], [3.35, 0.5], [3.35, 8], [3.05, 8], [3.05, 1], [2, -1], [2, -9]], 'x', 32), 0x191b1e), 'mask')], { cut: true }),
    p('cable', [-52, 0, 0], [-26, 0, 0], [M(paint(cyl(2, 44, 'x', 26), 0x1d1f23), 'mask')]),
    p('wires', [-74, 0, 0], [-34, 0, 0], [M([wire(1.2, 0.3, 0xd23a2e), wire(0, 0.8, 0xe8c531), wire(-1.2, 0.3, 0x2b2d31)], 'mask'), M([[3.12, 0.39], [0, 1.04], [-3.12, 0.39]].map(([z, y]) => at(cyl(0.4, 5, 'x', 10), -22, y, z)), 'copper')]),
    p('pullup', [-62, 0, 15], [-28, 0, 12], resistor([0xe8c531, 0x7a3bb0, 0xc62828, 0xc9a24a])),
  ], { cutPlanes: [{ n: [0, 0, -1], c: 0 }], views: { assembled: [0.35, 0.5, 0.8], exploded: [0.2, 0.5, 0.84] } })
}

// ---- ACS712 current sensor module ------------------------------------------------------------------
function acs712() {
  const T = 1.6
  const loop = [at(box(1.7, 0.2, 1.9), -0.95, 0, -1.4), at(box(1.7, 0.2, 1.9), 0.95, 0, -1.4), at(box(3.6, 0.2, 0.9), 0, 0, -0.1)]
  return device('acs712', 0.08, [
    p('pcb', [0, 0, 0], [0, 0, 0], pcb('acs-board', 31, 14, '#0f4a9a', {
      holes: [[-3.4, 5, 1.4], [-3.4, -5, 1.4]], pads: [[-10.6, -2.54], [-10.6, 2.54]],
      draw: (g) => {
        g.fillStyle = '#c98a3a'; g.fillRect(-14, -5.4, 9.2, 4.6); g.fillRect(-14, 0.8, 9.2, 4.6)      // wide load-current copper
        tracks(g, '#2b6cc4', [[3.4, -1.9, 12, -2.54], [3.4, 0, 12, 0], [3.4, 1.9, 12, 2.54]], 0.4)
        say(g, 'VCC', 10.4, -4.3, 1); say(g, 'OUT', 9.2, 1.0, 1); say(g, 'GND', 10.4, 4.3, 1); say(g, 'ACS712  5A', 2.1, -5.6, 1.1)
      },
    })),
    p('terminal', [-10.6, T, 0], [-9, 6, 0], [
      M([paint(brick(7.6, 10, 10.2, 0.4), 0x1d7d46), ...[2.54, -2.54].flatMap((z) => [paint(at(box(0.55, 0.12, 3), 0.4, 10.28, z), 0x3a3f45), paint(at(box(0.2, 4, 3.6), -3.75, 3.4, z), 0x0b0d0f)])], 'mask'),
      M([2.54, -2.54].map((z) => at(cyl(1.75, 0.5, 'y', 20), 0.4, 10, z)), 'steel'), M([2.54, -2.54].map((z) => at(cyl(0.55, 4, 'y', 10), 0, -1.8, z)), 'tin'),
    ]),
    p('conductor', [0.4, T + 0.45, 0], [0, 9, 0], [M(loop.map((g) => g.rotateY(Math.PI / 2)), 'copper')]),
    p('hall_die', [0.6, T + 0.72, 0], [0, 14, 0], [M(at(box(1.5, 0.25, 1.5), 0, 0.12, 0), 'dark'), face(1.4, 1.4, 0.26, decal('hall', 1.4, 1.4, '#414d5f', (g) => { g.strokeStyle = '#b8c7d8'; g.lineWidth = 0.05; g.strokeRect(-0.25, -0.25, 0.5, 0.5); g.beginPath(); g.moveTo(-0.6, 0); g.lineTo(0.6, 0); g.moveTo(0, -0.6); g.lineTo(0, 0.6); g.stroke() }))]),
    p('ic', [0.4, T, 0], [0, 20, 0], soic8('acs', ['ACS712T', 'ELC-05B']).map((m) => ({ ...m, geo: m.geo.rotateY(-Math.PI / 2) })), { enclosure: true }),
    p('led', [7, T, -4.6], [4, 9, -4], leds([[0, 0, 0xff3b30]])),
    p('passives', [0, T, 0], [3, 7, 4], passives([[5.8, 3.6, 'c', true], [7.8, 3.6, 'c', true], [4.4, -3.4, 'r', true]])),
    p('header', [13.4, T, 0], [10, 2, 0], headerSide(3)),
  ])
}

// ---- MQ-5 gas sensor module --------------------------------------------------------------------------
const comparatorParts = (x: number, z: number, potX: number, potZ: number, T: number) => [
  p('comparator', [x, T, z], [0, 11, 0], soic8('lm393', ['LM393', 'DUAL COMP'])),
  p('trimmer', [potX, T, potZ], [0, 14, 0], trimmer()),
]
function mq5() {
  const T = 1.6
  const coil = new THREE.CatmullRomCurve3(Array.from({ length: 90 }, (_, i) => { const a = i * 0.75; return new THREE.Vector3(-3.3 + i * 0.074, Math.cos(a) * 0.32, Math.sin(a) * 0.32) }))
  const mesh = [...around('y', 40, () => at(box(0.22, 7.4, 0.22), 8.3, 3.7, 0)), ...row(9, 0.85).map((y) => at(torus(8.3, 0.11, 'y', 56, 6), 0, 3.8 + y, 0)), ...[1.4, 2.8, 4.2, 5.6, 7].map((r) => at(torus(r, 0.11, 'y', 48, 6), 0, 7.5, 0)), ...around('y', 16, () => at(box(8.2, 0.2, 0.2), 4.1, 7.5, 0))]
  return device('mq5', 0.065, [
    p('pcb', [0, 0, 0], [0, 0, 0], pcb('mq-board', 34, 21, '#123f8c', {
      holes: [[-14.8, 8.3, 1.4], [-14.8, -8.3, 1.4], [14.8, 8.3, 1.4], [14.8, -8.3, 1.4]],
      draw: (g) => {
        g.strokeStyle = INK; g.lineWidth = 0.2; g.beginPath(); g.arc(-5.6, 0, 9.7, 0, 7); g.stroke()
        tracks(g, '#2a62bb', [[4, -2, 14, -3.81], [4, 0, 14, -1.27], [5, 2, 14, 1.27], [4, 4, 14, 3.81]], 0.35)
        ;['VCC', 'GND', 'DO', 'AO'].forEach((s, i) => say(g, s, 13, (i - 1.5) * PITCH, 0.95)); say(g, 'MQ-5', 9.4, -9.2, 1.4)
      },
    })),
    p('base', [-5.6, T, 0], [0, 8, 0], [M(paint(lathe([[0, 0], [8.9, 0], [8.9, 0], [8.9, 5], [8.9, 5], [7.4, 5.6], [0, 5.6]], 'y', 48), 0x6b3f22), 'mask'), M(around('y', 6, () => at(cyl(0.5, 11, 'y', 10), 4.75, 3.4, 0)), 'tin')]),
    p('element', [-5.6, T + 8.6, 0], [0, 17, 0], [M([tube(1.05, 0.5, 4, 'x', 28), paint(tube(1.2, 1.04, 2.6, 'x', 28), 0x6d7177)], 'ceramic'), M([-1.65, 1.65].map((x) => at(tube(1.16, 1.04, 0.3, 'x', 28), x)), 'gold'),
      M([-1.65, 1.65].flatMap((x) => [1, -1].map((s) => pipe([[x, 0, s * 1.1], [x * 1.5, -0.4, s * 2.6], [x * 1.45, -1.2, s * 4.1]], 0.09))), 'tin')]),
    p('heater', [-5.6, T + 8.6, 0], [0, 23, 0], [M([new THREE.TubeGeometry(coil, 360, 0.09, 6), pipe([[-3.3, 0.3, 0], [-4.2, -0.5, 0], [-4.75, -1.4, 0]], 0.1), pipe([[3.3, 0.3, 0], [4.2, -0.5, 0], [4.75, -1.4, 0]], 0.1)], 'copper')]),
    p('mesh_cap', [-5.6, T + 5, 0], [0, 32, 0], [M([...mesh, at(tube(8.9, 8.2, 1.2, 'y', 48), 0, 0.6, 0)], 'steel')], { enclosure: true }),
    ...comparatorParts(8.4, -4.6, 8.0, 4.4, T),
    p('leds', [4.7, T, 9.1], [0, 9, 5], leds([[0, 0, 0xff3b30], [3.4, 0, 0x4cd964]])),
    p('passives', [0, T, 0], [2, 7, -5], passives([[4.6, -8.6, 'r'], [6.4, -8.6, 'c'], [12.6, -7.4, 'r', true]])),
    p('header', [15.6, T, 0], [10, 2, 0], headerSide(4)),
  ], { views: { assembled: [0.5, 0.55, 0.67], exploded: [0.5, 0.36, 0.79] } })
}

// ---- LDR light sensor module ---------------------------------------------------------------------------
function ldr() {
  const T = 1.6
  const track = decal('cds', 4.8, 4.8, '#c96a2b', (g) => {
    g.strokeStyle = '#f0e0c0'; g.lineWidth = 0.22; g.beginPath(); g.moveTo(-1.6, -1.4)
    for (let i = 0; i < 6; i++) { const y = -1.4 + i * 0.56, s = i % 2 ? -1 : 1; g.lineTo(s * 1.6, y); g.lineTo(s * 1.6, y + 0.56) }
    g.stroke()
  })
  return device('ldr', 0.075, [
    p('pcb', [0, 0, 0], [0, 0, 0], pcb('ldr-board', 32, 14, '#123f8c', {
      holes: [[-6.4, 4.8, 1.4]], pads: [[-14, -1.27], [-14, 1.27]],
      draw: (g) => {
        tracks(g, '#2a62bb', [[-13, -1.27, -2, -2], [-13, 1.27, -2, 1], [3, -2, 14, -3.81], [3, 0, 14, -1.27], [5, 1, 14, 1.27], [3, 2, 14, 3.81]], 0.35)
        ;['VCC', 'GND', 'DO', 'AO'].forEach((s, i) => say(g, s, 11.0, (i - 1.5) * PITCH, 0.95)); say(g, 'LIGHT', -10, -5.4, 1.1)
      },
    })),
    p('leads', [-14, T, 0], [-5, 7, 0], [M([1.27, -1.27].map((z) => at(cyl(0.27, 9, 'y', 10), 0, 2.4, z)), 'tin')]),
    p('ldr', [-14, T + 6.6, 0], [-5, 14, 0], [M(cyl(2.5, 1.9, 'y', 40), 'ceramic'), { ...M(at(new THREE.CircleGeometry(2.4, 40).rotateX(-Math.PI / 2), 0, 0.97, 0), 'decal'), map: track }]),
    p('window', [-14, T + 7.8, 0], [-5, 20, 0], [M(cyl(2.5, 0.35, 'y', 40), 'glass')]),
    ...comparatorParts(-1.2, -1, 5.6, 0, T),
    p('leds', [-1.6, T, 4.8], [0, 9, 5], leds([[0, 0, 0xff3b30], [3.2, 0, 0x4cd964]])),
    p('passives', [0, T, 0], [0, 7, -5], passives([[-1.6, -5.4, 'r'], [1, -5.4, 'c'], [-6.4, -2.4, 'r', true]])),
    p('header', [14.4, T, 0], [10, 2, 0], headerSide(4)),
  ])
}

// ---- A3144 Hall switch with its magnet target ------------------------------------------------------------
function a3144() {
  const spin = { motion: { kind: 'rotate' as const, axis: 'z' as const, ratio: 1 } }
  return device('a3144', 0.055, [
    p('target', [0, 0, 0], [0, 0, -14], [M(paint(tube(15, 2.5, 3, 'z', 72), 0x2d3947), 'mask', spin), M(around('z', 6, () => at(cyl(1.1, 3.1, 'z', 6), 0, 6.5, 0)), 'steel', spin)]),
    p('shaft', [0, 0, -8], [0, 0, -30], [M([cyl(2.5, 26, 'z', 28), at(box(1, 1, 20), 0, 2.3, 0)], 'steel', spin)]),
    p('magnet', [0, 0, 0], [0, 0, 6], [M(at(cyl(2.5, 2, 'z', 32), 0, 11.6, 0.75), 'steel', spin), M(paint(at(cyl(1.1, 0.06, 'z', 20), 0, 11.6, 1.8), 0xd23a2e), 'mask', spin)]),
    // the branded face is the sensitive one, so it looks at the magnet
    p('hall_ic', [0, 11.6, 4.8], [0, 0, 14], [M(at(brick(4.1, 3, 1.5, 0.2), 0, -1.5, 0), 'epoxy'), { ...M(at(new THREE.PlaneGeometry(3.4, 2.3).rotateY(Math.PI), 0, 0, -0.77), 'decal'), map: marking('a3144', 3.4, 2.3, ['A3144', 'E'], 0.8) }]),
    p('leads', [0, 11.6, 4.8], [0, 7, 14], [M([-1.27, 0, 1.27].map((x) => at(box(0.42, 12.8, 0.4), x, 7.8, 0)), 'tin')]),
    p('pcb', [0, 24.2, 7], [0, 13, 14], pcb('hall-board', 18, 13, '#123f8c', {
      holes: [[-6.8, -4, 1.4], [6.8, -4, 1.4]], pads: [[-1.27, -2.2], [0, -2.2], [1.27, -2.2], [-2.54, 4.6], [0, 4.6], [2.54, 4.6]],
      draw: (g) => { tracks(g, '#2a62bb', [[-1.27, -1.4, -2.54, 3.8], [0, -1.4, 0, 3.8], [1.27, -1.4, 2.54, 3.8]], 0.35); ['5V', 'GND', 'OUT'].forEach((s, i) => say(g, s, (i - 1) * PITCH, 2.6, 0.9)); say(g, 'HALL RPM', 0, -5.2, 1.1) },
    })),
    p('pullup', [5.4, 25.8, 7], [6, 20, 14], passives([[0, 0, 'r', true]], 1.2)),
    p('header', [0, 24.2, 11.6], [0, 4, 22], headerDown(3)),
  ], { views: { assembled: [0.5, 0.3, 0.81], exploded: [0.72, 0.3, 0.62] } })
}

// ---- TF-Luna LiDAR ------------------------------------------------------------------------------------------
function tfluna() {
  const W = 35, H = 21.25
  const shell = new THREE.ExtrudeGeometry(outline(W, H, 1.6, [[-8.4, 0, 5.2], [8.4, 0, 6.4]]), { depth: 1.6, bevelEnabled: false, curveSegments: 32 }).translate(0, 0, 4.6)
  const sides = [1, -1].flatMap((s) => [at(box(W - 1, 1.4, 10.1), 0, s * (H / 2 - 0.7), -0.35), at(box(1.4, H - 1, 10.1), s * (W / 2 - 0.7), 0, -0.35)])
  const lens = (r: number) => lathe([[0, -0.8], [r, -0.8], [r, -0.8], [r, 0.2], [r * 0.85, 0.8], [r * 0.5, 1.25], [0, 1.45]], 'z', 44)
  return device('tfluna', 0.065, [
    p('housing', [0, 0, 0], [0, 0, 14], [M([shell, ...sides].map((g) => paint(g, 0x1b1d20)), 'mask'), M([at(tube(5.6, 5.1, 0.6, 'z', 40), -8.4, 0, 6.3), at(tube(6.8, 6.3, 0.6, 'z', 40), 8.4, 0, 6.3)], 'epoxy')], { enclosure: true }),
    p('tx_lens', [-8.4, 0, 4.6], [0, 0, 26], [M(lens(5), 'glass')]),
    p('rx_lens', [8.4, 0, 4.6], [0, 0, 26], [M(lens(6.2), 'glass')]),
    p('barrel', [0, 0, 0.6], [0, 0, 5], [M([at(tube(5.4, 3.4, 5.4, 'z', 36), -8.4), at(tube(6.6, 4.4, 5.4, 'z', 36), 8.4)].map((g) => paint(g, 0x3a3f45)), 'mask')]),
    p('emitter', [-8.4, 0, -2.8], [0, 0, 0], [M(box(3.2, 3.2, 0.8), 'ceramic'), M(at(box(1.2, 1.2, 0.2), 0, 0, 0.5), 'gold'), M(paint(at(box(0.7, 0.7, 0.1), 0, 0, 0.64), 0xff2a4d), 'lens')]),
    p('detector', [8.4, 0, -2.8], [0, 0, 0], [M(box(4.2, 4.2, 0.8), 'epoxy'), M(paint(at(box(2.2, 2.2, 0.12), 0, 0, 0.45), 0x3a5f8f), 'lens')]),
    p('pcb', [0, 0, -4.4], [0, 0, -8], pcb('luna-board', 32, 18.4, '#0c5a3c', { t: 1.2, draw: (g) => { tracks(g, '#1d8a60', [[-8, 0, 0, 5], [8, 0, 1, 6], [-3, -5, 3, 7], [-10, 4, -3, 7.5], [10, 4, 4, 7.5]], 0.3); say(g, 'TF-LUNA', 0, -7, 1.4) } }).map((m) => ({ ...m, geo: m.geo.rotateX(Math.PI / 2) }))),
    p('processor', [0, -0.6, -3.2], [0, 0, -4], [M(brick(5, 0.9, 5, 0.12).rotateX(Math.PI / 2), 'epoxy'), M(row(8, 0.5).flatMap((x) => [1, -1].map((s) => at(box(0.25, 0.4, 0.2), x, s * 2.5, 0.1))), 'tin')]),
    p('connector', [0, -7.4, -4.9], [0, -5, -14], [M(paint(box(9.4, 3.2, 2.4), 0xe9e4d4), 'mask'), M(row(6, 1.25).map((x) => at(box(0.35, 0.35, 2.6), x, 0, -0.2)), 'gold')]),
    p('cover', [0, 0, -5.7], [0, 0, -24], [M(paint(new THREE.ExtrudeGeometry(outline(W, H, 1.6, []), { depth: 0.6, bevelEnabled: false }).translate(0, 0, -0.6), 0x1b1d20), 'mask'), M([[-15, 8.2], [15, 8.2], [-15, -8.2], [15, -8.2]].map(([x, y]) => at(cyl(0.9, 0.3, 'z', 14), x, y, -0.7)), 'steel')]),
  ], { views: { assembled: [0.45, 0.3, 0.84], exploded: [0.8, 0.32, 0.5] } })
}

// ---- active buzzer module ---------------------------------------------------------------------------------------
function buzzer() {
  const T = 1.6
  return device('buzzer', 0.08, [
    p('pcb', [0, 0, 0], [0, 0, 0], pcb('buzzer-board', 30, 13.4, '#123f8c', {
      holes: [[-0.4, 4.6, 1.4]], draw: (g) => { g.strokeStyle = INK; g.lineWidth = 0.2; g.beginPath(); g.arc(-8.4, 0, 6.2, 0, 7); g.stroke(); tracks(g, '#2a62bb', [[-6, 1, 3, 0], [5, -1, 13, -2.54], [5, 0, 13, 0], [5, 1, 13, 2.54]], 0.35); ['I/O', 'VCC', 'GND'].forEach((s, i) => say(g, s, 9.4, (i - 1) * PITCH, 0.95)) },
    })),
    p('driver', [-8.4, T, 0], [0, 6, 0], [M(paint(at(cyl(5.2, 0.8, 'y', 40), 0, 0.6, 0), 0x0c5a3c), 'mask'), M([3.25, -3.25].map((x) => at(cyl(0.35, 5, 'y', 10), x, -1, 0)), 'tin')]),
    p('coil', [-8.4, T + 1, 0], [0, 13, 0], [M(at(tube(2.6, 1.1, 3.4, 'y', 32), 0, 1.8, 0), 'copper'), M([at(cyl(1.05, 4.2, 'y', 24), 0, 2, 0), at(tube(4.9, 3.9, 2.2, 'y', 36), 0, 1.2, 0)], 'dark')]),
    p('diaphragm', [-8.4, T + 5.9, 0], [0, 19, 0], [M([cyl(5.1, 0.12, 'y', 44), at(cyl(1.5, 0.5, 'y', 28), 0, -0.2, 0)], 'steel')]),
    p('case', [-8.4, T, 0], [0, 28, 0], [M(paint(lathe([[5.3, 0], [6, 0], [6, 0], [6, 9], [5.6, 9.5], [1.3, 9.5], [1.3, 9.5], [1.3, 8.6], [1.3, 8.6], [5.3, 8.6], [5.3, 8.6], [5.3, 0]], 'y', 52), 0x17191c), 'mask')], { enclosure: true }),
    p('transistor', [3.6, T, 0], [0, 9, 0], [M(brick(2.9, 1.1, 1.4, 0.12), 'epoxy'), M([[0.95, 1], [-0.95, 1], [0, -1]].map(([x, z]) => at(box(0.4, 0.2, 0.7), x, 0.1, z)), 'tin')]),
    p('passives', [3.6, T, 0], [0, 6, 5], passives([[0, 3.6, 'r'], [0, -3.6, 'r']])),
    p('header', [12.8, T, 0], [10, 2, 0], headerSide(3)),
  ])
}

/** Device type -> model. The keys match the device ids in backend/devices.json. */
export const ELECTRONICS: Record<string, () => AssemblyDef> = { esp32, mpu6050, ds18b20, acs712, mq5, ldr, a3144, tfluna, buzzer }
