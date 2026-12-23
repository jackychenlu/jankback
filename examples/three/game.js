// Marble Alley: roll the marble with the arrow keys, turn the view by dragging.
// The marble sometimes jumps through a wall. It only happens on computers that stutter: a long frame moves the marble
// further than a wall is thick, and nothing looks at what it passed on the way.
import * as THREE from 'three'

const renderer = new THREE.WebGLRenderer({ antialias: true })
renderer.setPixelRatio(devicePixelRatio)
renderer.setSize(innerWidth, innerHeight)
document.body.append(renderer.domElement)

const scene = new THREE.Scene()
scene.background = new THREE.Color(0x14181d)
scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x40382e, 2.5))
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 100)
const RADIUS = 0.3
const marble = new THREE.Mesh(new THREE.SphereGeometry(RADIUS, 20, 14), new THREE.MeshStandardMaterial({ color: 0xe0a458 }))
marble.position.set(-2, RADIUS, -4)
scene.add(marble)

const alley = await (await fetch('alley.json')).json()
const paint = new THREE.MeshStandardMaterial({ color: 0x5b7a99 })
for (const [x, z, w, d] of alley.walls) {
  const wall = new THREE.Mesh(new THREE.BoxGeometry(w, 0.8, d), paint)
  wall.position.set(x, 0.4, z)
  scene.add(wall)
}
const dust = Array.from({ length: 30 }, () => { // drifts at random, only for looks
  const speck = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, 0.04), paint)
  speck.position.set(Math.random() * 6 - 3, Math.random() * 2, Math.random() * 12 - 6)
  scene.add(speck)
  return speck
})

const held = new Set()
addEventListener('keydown', (e) => held.add(e.code))
addEventListener('keyup', (e) => held.delete(e.code))
let turn = 0
addEventListener('pointermove', (e) => { if (e.buttons & 1) turn += e.movementX * 0.005 })
addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight)
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
})

const speed = new THREE.Vector2()
const hits = (x, z) => alley.walls.some(([wx, wz, w, d]) => Math.abs(x - wx) < w / 2 + RADIUS && Math.abs(z - wz) < d / 2 + RADIUS)
window.jankback?.watch('marble.x', () => marble.position.x)
window.jankback?.watch('marble.z', () => marble.position.z)

let last = performance.now()
renderer.setAnimationLoop((now) => {
  const dt = (now - last) / 1000 // the bug: no upper limit
  last = now
  speed.x += (held.has('ArrowRight') - held.has('ArrowLeft')) * 14 * dt
  speed.y += (held.has('ArrowDown') - held.has('ArrowUp')) * 14 * dt
  speed.multiplyScalar(Math.exp(-0.8 * dt))
  const { position } = marble
  if (hits(position.x + speed.x * dt, position.z)) speed.x *= -0.4
  position.x += speed.x * dt
  if (hits(position.x, position.z + speed.y * dt)) speed.y *= -0.4
  position.z += speed.y * dt
  for (const speck of dust) speck.position.y = (speck.position.y + Math.random() * 0.01) % 2
  camera.position.set(Math.sin(turn) * 9, 9, Math.cos(turn) * 9)
  camera.lookAt(0, 0, 0)
  renderer.render(scene, camera)
})
