// The reconstructed point cloud and the camera positions COLMAP found. Shows the result file as it is.
import { OrbitControls } from '@react-three/drei'
import { Canvas } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js'
import { ErrorNote, Icon } from '../components/ui'
import { SceneBoundary, webglAvailable } from './scenes'

export type Camera = { file: string; center: number[]; forward: number[] }
export type View = { center: number[]; radius: number; up: number[] }
const Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1)

function Cameras({ cameras, size, selected, onSelect }: { cameras: Camera[]; size: number; selected: string | null; onSelect: (file: string | null) => void }) {
  const cone = useMemo(() => new THREE.ConeGeometry(0.5, 1, 4).rotateX(-Math.PI / 2), [])      // tip at the camera, opening forward
  useEffect(() => () => cone.dispose(), [cone])
  return <>{cameras.map((c) => {
    const q = new THREE.Quaternion().setFromUnitVectors(Z, new THREE.Vector3(...c.forward).normalize())
    const on = c.file === selected
    return (
      <mesh key={c.file} geometry={cone} position={c.center as [number, number, number]} quaternion={q} scale={size * (on ? 1.7 : 1)} onClick={(e) => { e.stopPropagation(); onSelect(on ? null : c.file) }}>
        <meshBasicMaterial color={on ? '#f2c574' : '#2f81f7'} wireframe={!on} />
      </mesh>
    )
  })}</>
}

export default function PointCloud({ url, view, cameras, selected, onSelect }: { url: string; view: View; cameras: Camera[]; selected: string | null; onSelect: (file: string | null) => void }) {
  const [geometry, setGeometry] = useState<THREE.BufferGeometry | null>(null)
  const [loaded, setLoaded] = useState(0), [error, setError] = useState<string | null>(null)
  const [size, setSize] = useState(3), [showCameras, setShowCameras] = useState(true), [spin, setSpin] = useState(false)
  const box = useRef<HTMLDivElement>(null), controls = useRef<any>(null)
  const gl = useMemo(webglAvailable, [])
  useEffect(() => {
    let alive = true, made: THREE.BufferGeometry | null = null
    setGeometry(null); setError(null); setLoaded(0)
    new PLYLoader().load(url, (g) => { made = g; if (alive) setGeometry(g); else g.dispose() },
      (e) => { if (alive && e.total) setLoaded(Math.round((e.loaded / e.total) * 100)) },
      (e: any) => { if (alive) setError(e?.message || 'The point cloud could not be loaded.') })
    return () => { alive = false; made?.dispose() }
  }, [url])
  // The model has no fixed direction or size of its own: turn "up" upwards and fit it into the view.
  const turn = useMemo(() => new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(...view.up).normalize(), Y), [view])
  // Start on the side that was filmed. After a full walk around there is no such side.
  const start = useMemo(() => {
    const sum = new THREE.Vector3(), middle = new THREE.Vector3(...view.center)
    let far = 0
    for (const c of cameras) { const v = new THREE.Vector3(...c.center).sub(middle); far += v.length(); sum.add(v) }
    return sum.length() < 0.4 * far ? new THREE.Vector3(2.2, 1.7, 2.6) : sum.applyQuaternion(turn).setLength(3.8)
  }, [cameras, view, turn])
  if (!gl) return <div className="empty small"><Icon name="layers" /><b>3D view unavailable</b><span>This browser cannot run WebGL.</span></div>
  return (
    <div ref={box} className="rec-3d">
      <div className="stage-view">
        {error ? <ErrorNote error={error} /> : !geometry ? <div className="empty small" aria-live="polite">Loading the point cloud… {loaded}%</div> : (
          <SceneBoundary fallback={<div className="empty small">The 3D view could not be started.</div>}>
            <div className="scene studio">
              <Canvas dpr={[1, 1.5]} frameloop={spin ? 'always' : 'demand'} camera={{ position: start, fov: 40, near: 0.01, far: 200 }} onPointerMissed={() => onSelect(null)}>
                <group quaternion={turn}><group scale={1 / view.radius}><group position={view.center.map((v) => -v) as [number, number, number]}>
                  <points geometry={geometry}><pointsMaterial size={size} sizeAttenuation={false} vertexColors={geometry.hasAttribute('color')} /></points>
                  {showCameras && <Cameras cameras={cameras} size={view.radius * 0.07} selected={selected} onSelect={onSelect} />}
                </group></group></group>
                <OrbitControls ref={controls} makeDefault enableDamping dampingFactor={0.1} minDistance={0.2} maxDistance={30} autoRotate={spin} autoRotateSpeed={1.4} />
              </Canvas>
            </div>
          </SceneBoundary>
        )}
      </div>
      <div className="stage-bar">
        <label className="slider">Point size<input type="range" min={1} max={8} value={size} onChange={(e) => setSize(+e.target.value)} aria-label="Point size" /></label>
        <button className="toggle" aria-pressed={showCameras} onClick={() => setShowCameras(!showCameras)}>Cameras</button>
        <button className="toggle" aria-pressed={spin} onClick={() => setSpin(!spin)}>Spin</button>
        <button className="toggle" onClick={() => controls.current?.reset()}><Icon name="reset" style={{ width: 13, height: 13 }} />View</button>
        <button className="toggle" onClick={() => (document.fullscreenElement ? document.exitFullscreen() : box.current?.requestFullscreen())}><Icon name="expand" style={{ width: 13, height: 13 }} />Full screen</button>
        <a className="toggle" href={url} download="points.ply"><Icon name="download" style={{ width: 13, height: 13 }} />PLY</a>
      </div>
    </div>
  )
}
